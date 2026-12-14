import twilio from 'twilio'
import type { RawData, WebSocket } from 'ws'
import { uid } from '../db/interface.ts'
import type { Calls, Call } from './calls.ts'
import { answer, extract, greeting, type Intake } from './intake.ts'
import { limits, triage } from '../triage/index.ts'
import { classify, liveChannel } from './models.ts'
import { paused, type Form } from './security.ts'
import type { Facts } from '../triage/facts.ts'
import { copy, type Copy } from '../scripts/index.ts'
import { voiceOrigin } from './env.ts'

export const voice = () => new twilio.twiml.VoiceResponse()
export const english = { language: 'en-US' as const }

export function goodbye(text?: string, language: 'en' | 'es' = 'en') {
  const r = voice()
  if (text) r.say({ language: language === 'es' ? 'es-US' : 'en-US' }, text)
  r.hangup()
  return r.toString()
}

const safeExit = copy(
  'This is a maintenance demo only. If anyone is in immediate danger, call 911 from a safe place.',
  'Esta es una demostración de mantenimiento. Si hay peligro inmediato, llame al 911 desde un lugar seguro.',
)
const logged = copy('Your demo report is logged.', 'He registrado su aviso de prueba.')
const switchLanguage = 'Para español, marque 8.'
const keypadPrompts: Record<string, Copy> = {
  issue: copy(
    "I'm Nora, an AI assistant on the Maple Court demo line. For an active leak, press 1. Gas odor, 2. Smoke or fire, 3. Carbon monoxide alarm, 4. Sparks or burning smell, 5. Routine appliance issue, 6. Immediate danger, 9.",
    'Soy Nora, asistente de IA en la línea de prueba de Maple Court. Si hay una fuga de agua, marque 1. Olor a gas, 2. Humo o fuego, 3. Alarma de monóxido de carbono, 4. Chispas u olor a quemado, 5. Problema de electrodoméstico sin fuga, 6. Peligro inmediato, 9.',
  ),
  electric: copy(
    'Stay away from water and electrical equipment. Is the leak near anything electrical? Press 1 for yes, 2 for no.',
    'Aléjese del agua y de los equipos eléctricos. ¿Está la fuga cerca de algo eléctrico? Marque 1 para sí o 2 para no.',
  ),
  source: copy(
    'Is the water coming from the ceiling? Press 1 for ceiling, 2 for a pipe, 3 for a fixture, 4 for an appliance, 5 if unsure.',
    '¿De dónde viene el agua? Marque 1 para el techo, 2 para una tubería, 3 para un grifo o sanitario, 4 para un electrodoméstico o 5 si no sabe.',
  ),
  spread: copy(
    'Is the water spreading? Press 1 for yes or 2 for no.',
    '¿Se está extendiendo el agua? Marque 1 para sí o 2 para no.',
  ),
  shared: copy(
    'Are other apartments or shared areas affected? Press 1 for yes or 2 for no.',
    '¿Afecta a otros apartamentos o zonas comunes? Marque 1 para sí o 2 para no.',
  ),
  unit: copy(
    'This demo is for unit 3 B at 42 Elm Street. Press 1 to confirm or 2 to end.',
    'Esta prueba es para el apartamento 3 B en el 42 de la calle Elm. Marque 1 para confirmar o 2 para terminar.',
  ),
  consent: copy(
    'May I call back with an AI update and check on arrival? Press 1 for yes or 2 for no.',
    '¿Puedo llamarle con una actualización de IA y confirmar la llegada? Marque 1 para sí o 2 para no.',
  ),
  tech: copy(
    'May I also call you as the on-call technician in this demo? Press 1 for yes or 2 for no.',
    '¿Puedo llamarle también como técnico de guardia de prueba? Marque 1 para sí o 2 para no.',
  ),
}

type Pending = { sid: string; mode: string; expires: number }
type Frame = {
  type?: string
  event?: string
  callSid?: string
  start?: { callSid: string }
  last?: boolean
  voicePrompt?: string
  digit?: string
}

export class Inbound {
  calls: Calls
  pending = new Map<string, Pending>()
  active = new Set<WebSocket>()

  constructor(calls: Calls) {
    this.calls = calls
  }

  cleanup() {
    for (const [key, v] of this.pending) if (v.expires <= this.calls.store.clock()) this.pending.delete(key)
  }

  close() {
    for (const socket of this.active) socket.terminate()
    this.pending.clear()
  }

  async connect(call: Call, fallback?: 'ivr' | 'relay'): Promise<string> {
    const { env, store } = this.calls
    let mode = fallback ?? env.VOICE_MODE
    if (mode === 'off' || (await paused(store))) mode = 'ivr'
    // Reserve once inside the signed request transaction, after the optional phone link.
    // A Relay fallback shares its original intake. Desk calls and keypad calls use no AI slot.
    if (!fallback && mode !== 'ivr') {
      const live = await store.countActiveAiCalls(store.clock() - limits.callSeconds * 1000)
      if (live >= env.MAX_LIVE_SESSIONS || !(await store.quota('global:ai', env.MAX_AI_CALLS_DAILY)))
        mode = 'ivr'
    }
    await store.updateCallProvider(call.sid, mode)
    if (mode === 'ivr') return this.menu(call)
    const token = uid()
    this.pending.set(token, { sid: call.sid, mode, expires: store.clock() + 45_000 })
    const reply = voice()
    const base = voiceOrigin(env)
    const url = base.replace('https:', 'wss:') + '/voice/socket/' + token
    const connect = reply.connect({ action: base + '/voice/finish/' + mode, method: 'POST' })
    if (mode === 'gpt-live') connect.stream({ url })
    else {
      const state = await this.calls.read(call.sid)
      connect.conversationRelay({
        url,
        language: 'multi',
        transcriptionProvider: 'Deepgram',
        ttsProvider: 'ElevenLabs',
        voice: '21m00Tcm4TlvDq8ikWAM-v4',
        dtmfDetection: true,
        interruptible: 'any',
        reportInputDuringAgentSpeech: true,
        welcomeGreeting: state.turns ? state.reply : greeting.en,
        welcomeGreetingInterruptible: 'speech',
      })
    }
    return reply.toString()
  }

  async finish(c: Call, provider: string): Promise<string> {
    const state = await this.calls.read(c.sid)
    if (state.phase === 'done') {
      // Deliver the last line (including every P0 script) from static TwiML, outside the model.
      // Returning <Say><Hangup> only starts playback. Keep the line busy until the carrier confirms completion.
      await this.calls.store.updateCallFinishing(c.sid)
      return goodbye(state.reply, state.language)
    }
    if (c.ended || this.calls.store.clock() - c.started >= (limits.callSeconds - 10) * 1000)
      return goodbye(safeExit[state.language], state.language)
    if (state.phase === 'consent' || state.phase === 'tech') return this.menu(c, state.phase)
    return this.connect(c, provider === 'gpt-live' && state.turns <= 22 ? 'relay' : 'ivr')
  }

  // The URL is single use, expires quickly, and must also match the signed setup's CallSid.
  async attach(ws: WebSocket, key: string) {
    const entry = this.pending.get(key)
    this.pending.delete(key)
    const { store } = this.calls
    if (!entry || entry.expires <= store.clock()) {
      ws.close(1008)
      return
    }
    ws.pause()
    this.active.add(ws)
    let timer: NodeJS.Timeout | undefined
    let channel: Awaited<ReturnType<typeof liveChannel>> | undefined
    ws.once('close', () => {
      this.active.delete(ws)
      clearTimeout(timer)
      channel?.detach()
      if (channel) setTimeout(() => channel?.close(), 2500).unref()
    })
    ws.on('error', () => ws.close())

    const { sid, mode } = entry
    const call = await this.calls.get(sid)
    if (!call || call.ended || call.provider !== mode || ws.readyState !== 1) {
      ws.close(1008)
      return
    }
    const remaining = () => call.started + limits.callSeconds * 1000 - store.clock()
    const deadline = (ms: number) => {
      clearTimeout(timer)
      timer = setTimeout(() => ws.close(), Math.max(1, Math.min(remaining(), ms)))
      timer.unref()
    }
    deadline(8000)
    const first = (raw: RawData) => {
      try {
        const frame = JSON.parse(raw.toString()) as Frame
        if (mode === 'gpt-live' && frame.event === 'connected') return
        const actual =
          mode === 'gpt-live'
            ? frame.event === 'start' && frame.start?.callSid
            : frame.type === 'setup' && frame.callSid
        if (actual !== sid) {
          ws.close(1008)
          return
        }
        ws.off('message', first)
        deadline(remaining())
        if (mode === 'relay') this.relay(ws, call)
        else {
          ws.pause()
          void liveChannel(this.calls, sid, () => ws.close())
            .then((live) => {
              channel = live
              if (ws.readyState !== 1) {
                void live.close()
                return
              }
              live.channel.handleWebSocketConnection(ws)
              ws.emit('message', raw, false)
              ws.resume()
            })
            .catch(() => ws.close())
        }
      } catch {
        ws.close(1008)
      }
    }
    ws.on('message', first)
    ws.resume()
  }

  private relay(ws: WebSocket, c: Call) {
    const { env } = this.calls
    let pending: AbortController | undefined
    let errors = 0
    let silent = 0
    let language = (c.data as Intake | null)?.language ?? 'en'
    const send = (token: string, lang: string) => {
      if (ws.readyState === 1)
        ws.send(JSON.stringify({ type: 'text', token, last: true, lang: lang === 'es' ? 'es-US' : 'en-US' }))
    }
    const quiet = () => {
      if (++silent > 2) {
        ws.close()
        return
      }
      send(
        language === 'es'
          ? '¿Sigue ahí? Para usar el teclado, marque cero.'
          : 'Are you still there? You can press zero for the keypad.',
        language,
      )
    }
    const timer = setInterval(quiet, 18_000)
    ws.once('close', () => {
      clearInterval(timer)
      pending?.abort()
    })
    const handle = async (raw: RawData) => {
      const f = JSON.parse(raw.toString()) as Frame
      if (f.type === 'error') {
        ws.close()
        return
      }
      if (f.type === 'interrupt') {
        pending?.abort()
        return
      }
      if (f.type === 'dtmf' && f.digit === '0') {
        ws.close()
        return
      }
      if (f.type !== 'dtmf' && (f.type !== 'prompt' || f.last === false)) return
      const text = (f.type === 'dtmf' ? f.digit : f.voicePrompt)?.trim().slice(0, 1000)
      if (!text) return
      silent = 0
      timer.refresh()
      pending?.abort()
      const ctrl = new AbortController()
      pending = ctrl
      const state = await this.calls.read(c.sid)
      const local = extract(text, state)
      const safety = triage(local.facts).severity === 'P0'
      const simple =
        answer(text) != null || local.unit || (local.facts.category && local.facts.category !== 'other')
      let patch: Awaited<ReturnType<typeof classify>> | undefined
      if (!safety && !simple && f.type === 'prompt') {
        try {
          patch = await classify(env, text, state, ctrl.signal)
          errors = 0
        } catch {
          if (ctrl.signal.aborted) return
          if (++errors >= 2) {
            ws.close()
            return
          }
        }
      }
      if (ctrl.signal.aborted || ws.readyState !== 1) return
      const next = await this.calls.advance(c.sid, text, patch)
      language = next.language
      if (['done', 'consent', 'tech'].includes(next.phase) || next.turns > 22) {
        ws.close()
        return
      }
      send(next.reply, next.language)
    }
    ws.on('message', (raw) => void handle(raw).catch(() => ws.close()))
  }

  private async menu(c: Call, page = 'issue', retry = 0) {
    const state = await this.calls.read(c.sid)
    const lang = state.language
    const prompt = keypadPrompts[page]?.[lang]
    if (!prompt || retry > 1 || this.calls.store.clock() - c.started > (limits.callSeconds - 20) * 1000)
      return goodbye(safeExit[lang], lang)
    // One receipt per CallSid and URL. Give Spanish selection its own idempotency key.
    const action = page === 'issue' && lang === 'es' ? 'issue-es' : page
    const r = voice()
    const gather = r.gather({
      input: ['dtmf'],
      numDigits: 1,
      timeout: 6,
      actionOnEmptyResult: true,
      action: voiceOrigin(this.calls.env) + '/voice/ivr/' + action + '/' + retry,
      method: 'POST',
    })
    const script =
      page === 'unit' && state.facts.category ? triage(state.facts, state.misses).sayVerbatim[lang] : ''
    const options = lang === 'es' ? { language: 'es-US' as const } : english
    const offerSpanish = page === 'issue' && lang === 'en'
    if (offerSpanish) gather.say({ language: 'es-US' }, switchLanguage)
    if (script) gather.say(options, script)
    gather.say(options, prompt)
    await this.calls.record(c, {
      ...state,
      phase: page === 'unit' ? 'confirm' : state.phase,
      reply: [offerSpanish && switchLanguage, script, prompt].filter(Boolean).join(' '),
    })
    return r.toString()
  }

  async keypad(c: Call, page: string, retry: number, form: Form) {
    const state = await this.calls.read(c.sid)
    if (state.phase === 'done') return goodbye(state.reply, state.language)
    if (page === 'issue-es') {
      if (state.language !== 'es') return goodbye()
      page = 'issue'
    }
    if ((page === 'consent' || page === 'tech') && (state.phase !== page || !state.confirmed))
      return goodbye()
    const d = form.Digits ?? ''
    const repeat = () => this.menu(c, page, retry + 1)
    const save = async (next: Intake, nextPage: string) => {
      await this.calls.record(c, next)
      return this.menu(c, nextPage)
    }
    const complete = async (next: Intake) => {
      const final = await this.calls.record(c, { ...next, phase: 'done' })
      return this.finish({ ...c, data: final }, 'ivr')
    }
    const access = await this.calls.access(c)
    if (page === 'issue') {
      if (d === '8' && state.language === 'en') return save({ ...state, language: 'es' }, 'issue')
      const options: Record<string, Facts> = {
        '1': { category: 'water', water_active: true },
        '2': { category: 'gas_smell' },
        '3': { category: 'smoke_fire' },
        '4': { category: 'co_alarm' },
        '5': { category: 'electrical', sparks_or_burning_smell: true },
        '6': { category: 'appliance', water_active: false },
        '9': { immediate_danger: true },
      }
      const facts = options[d]
      if (!facts) return repeat()
      const t = triage(facts)
      const next = {
        ...state,
        facts,
        turns: state.turns + 1,
        reply: t.sayVerbatim[state.language],
      }
      if (t.severity === 'P0') return complete({ ...next, consent: false, tech: false })
      return save(
        {
          ...next,
          unit: '3B',
          confirmed: false,
          phase: d === '1' ? 'facts' : 'unit',
          misses: 0,
          consent: undefined,
          tech: undefined,
        },
        d === '1' ? 'electric' : 'unit',
      )
    }
    if (page === 'source') {
      const sources: Record<string, Facts['water_source']> = {
        '1': 'ceiling',
        '2': 'pipe',
        '3': 'fixture',
        '4': 'appliance',
        '5': 'unknown',
      }
      if (!sources[d]) return repeat()
      state.facts.water_source = sources[d]
      return save(state, d === '1' ? 'unit' : 'spread')
    }
    if (!['1', '2'].includes(d)) {
      if (retry === 1 && (page === 'consent' || page === 'tech'))
        return complete({
          ...state,
          consent: false,
          tech: false,
          reply:
            state.language === 'es'
              ? 'Aviso registrado. No habrá llamadas.'
              : 'Report logged. Return calls are off.',
        })
      return repeat()
    }
    if (page === 'electric') {
      state.facts.water_near_electrical = d === '1'
      return save(state, d === '1' ? 'unit' : 'source')
    }
    if (page === 'spread') {
      state.facts.water_spreading = d === '1'
      return save(state, d === '1' ? 'unit' : 'shared')
    }
    if (page === 'shared') {
      state.facts.affects_other_units = d === '1'
      if (state.facts.water_source === 'unknown' && d === '2') {
        state.misses = limits.followUps
        state.review = true
      }
      return save(state, 'unit')
    }
    if (page === 'unit') {
      if (d !== '1') return goodbye(safeExit[state.language], state.language)
      state.confirmed = true
      state.reply = logged[state.language]
      if (!triage(state.facts, state.misses).dispatchNow) return complete(state)
      if (access.callback) return save({ ...state, phase: 'consent' }, 'consent')
    } else if (page === 'consent') {
      state.consent = d === '1' && access.callback
      if (access.technician && !access.autoTech) return save({ ...state, phase: 'tech' }, 'tech')
    } else if (page === 'tech') state.tech = d === '1' && access.technician
    else return goodbye(safeExit[state.language], state.language)
    if (access.autoTech && access.technician) state.tech = true
    return complete({ ...state, reply: logged[state.language] })
  }
}
