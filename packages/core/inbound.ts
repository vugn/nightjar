import twilio from 'twilio'
import type { RawData, WebSocket } from 'ws'
import { uid } from '../db/interface.ts'
import { appendTranscriptLine, type Calls, type Call } from './calls.ts'
import { answer, bareReply, extract, greeting, type Intake } from './intake.ts'
import { limits, triage } from '../triage/index.ts'
import { classify, liveChannel } from './models.ts'
import { paused, type Form } from './security.ts'
import type { Facts } from '../triage/facts.ts'
import { copy, type Copy } from '../scripts/index.ts'
import { voiceOrigin } from './env.ts'
import { goodbyeSpeech, sayOptions, speak, type SpeechCache } from './tts.ts'
import { updateText } from './dispatch.ts'
import { active, type Ticket } from '../dispatch/state.ts'

export const voice = () => new twilio.twiml.VoiceResponse()
export const english = sayOptions('en')

export function goodbye(text?: string, language: 'en' | 'es' = 'en') {
  const r = voice()
  if (text) r.say(sayOptions(language), text)
  r.hangup()
  return r.toString()
}

const safeExit = copy(
  'This is a maintenance demo only. If anyone is in immediate danger, call 911 from a safe place.',
  'Esta es una demostración de mantenimiento. Si hay peligro inmediato, llame al 911 desde un lugar seguro.',
)
const logged = copy('Your demo report is logged.', 'He registrado su aviso de prueba.')
const holdIntro = copy(
  'Stay on the line. I’m calling the on-call team now.',
  'No cuelgue. Estoy llamando al equipo de guardia.',
)
const switchLanguage = 'Para español, marque 8.'

// Each offer in this round as spoken progress: who is being called, then how it ended.
// Acceptance is left to updateText so the ETA is read exactly once.
export function holdLines(t: Ticket) {
  const es = t.language === 'es'
  const lines: string[] = []
  for (const a of t.attempts.filter((x) => x.round === t.round)) {
    const name = a.staff.name.split(' ')[0]
    lines.push(es ? 'Llamando a ' + name + '.' : 'Calling ' + name + '.')
    if (a.answered) lines.push(es ? name + ' contestó. Un momento.' : name + ' picked up. One moment.')
    if (['RINGING', 'OFFERED', 'ACCEPTED', 'SUPERSEDED'].includes(a.status)) continue
    const declined = a.status === 'DECLINED' || a.status === 'OPT_OUT'
    lines.push(
      es
        ? name + (declined ? ' no puede ir.' : ' no contestó.')
        : name + (declined ? ' can’t take it.' : ' didn’t answer.'),
    )
  }
  return lines
}
const keypadPrompts: Record<string, Copy> = {
  issue: copy(
    "I'm Nora, an AI assistant on the Harborview Lofts demo line. For an active leak, press 1. Gas odor, 2. Smoke or fire, 3. Carbon monoxide alarm, 4. Sparks or burning smell, 5. Routine appliance issue, 6. Immediate danger, 9.",
    'Soy Nora, asistente de IA en la línea de prueba de Harborview Lofts. Si hay una fuga de agua, marque 1. Olor a gas, 2. Humo o fuego, 3. Alarma de monóxido de carbono, 4. Chispas u olor a quemado, 5. Problema de electrodoméstico sin fuga, 6. Peligro inmediato, 9.',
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
    'This demo is for unit 3 B at 214 Pine Street. Press 1 to confirm or 2 to end.',
    'Esta prueba es para el apartamento 3 B en el 214 de la calle Pine. Marque 1 para confirmar o 2 para terminar.',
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

export const STATIC_SPEECH_PROMPTS: readonly { text: string; language: 'en' | 'es' }[] = [
  { text: keypadPrompts.consent!.en, language: 'en' },
  { text: keypadPrompts.consent!.es, language: 'es' },
  { text: keypadPrompts.tech!.en, language: 'en' },
  { text: keypadPrompts.tech!.es, language: 'es' },
  { text: logged.en, language: 'en' },
  { text: logged.es, language: 'es' },
  { text: safeExit.en, language: 'en' },
  { text: safeExit.es, language: 'es' },
]

type Pending = { sid: string; mode: string; expires: number }
type Frame = {
  type?: string
  event?: string
  callSid?: string
  start?: { callSid: string }
  last?: boolean
  voicePrompt?: string
  digit?: string
  description?: string
}

export class Inbound {
  calls: Calls
  speech?: SpeechCache
  pending = new Map<string, Pending>()
  active = new Set<WebSocket>()

  constructor(calls: Calls, speech?: SpeechCache) {
    this.calls = calls
    this.speech = speech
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
      await this.calls.seedGreeting(call.sid)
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
    const now = this.calls.store.clock()
    if (state.phase === 'done') {
      // Deliver the last line (including every P0 script) from static TwiML, outside the model.
      // Returning <Say><Hangup> only starts playback. Keep the line busy until the carrier confirms completion.
      await this.calls.store.updateCallFinishing(c.sid)
      const held = await this.calls.get(c.sid)
      const t = held?.ticket ? await this.calls.store.ticket(held.scope, held.ticket) : undefined
      // A caller we may not dial back stays on this call and hears the dispatch instead.
      if (held && t?.channel === 'voice' && t.state === 'DISPATCHING' && !t.consent && !t.playTech)
        return this.hold(held, 0, 0, state.reply + ' ' + holdIntro[t.language])
      return goodbyeSpeech(this.calls.env, state.reply, state.language, now, this.speech)
    }
    if (c.ended || now - c.started >= (limits.callSeconds - 10) * 1000)
      return goodbyeSpeech(this.calls.env, safeExit[state.language], state.language, now, this.speech)
    if (state.phase === 'consent' || state.phase === 'tech') return this.menu(c, state.phase)
    return this.connect(c, provider === 'gpt-live' && state.turns <= 22 ? 'relay' : 'ivr')
  }

  async hold(c: Call, seen: number, loop: number, prefix = ''): Promise<string> {
    const { store, env } = this.calls
    if (c.ended || !c.ticket) return goodbye()
    const now = store.clock()
    const t = await store.ticket(c.scope, c.ticket)
    const es = t.language === 'es'
    const events = holdLines(t)
    const say = [prefix, ...events.slice(seen)].filter(Boolean)
    const late = loop >= 90 || now - c.started >= (limits.callSeconds - 15) * 1000
    if (t.state !== 'DISPATCHING' || late) {
      say.push(
        t.state === 'EN_ROUTE'
          ? updateText(t, now)
          : es
            ? 'El gerente de guardia ya tiene su aviso.'
            : 'The on-call manager has your report now.',
        es ? 'Gracias por llamar. Adiós.' : 'Thanks for calling. Goodbye.',
      )
      return goodbyeSpeech(env, say.join(' '), t.language, now, this.speech)
    }
    // A person can take a while to answer. Dead air makes callers hang up.
    const waiting = active(t)
    if (!say.length && waiting && loop % 6 === 5) {
      const name = waiting.staff.name.split(' ')[0]
      say.push(
        waiting.answered
          ? es
            ? 'Sigo hablando con ' + name + '.'
            : 'I’m still with ' + name + '.'
          : es
            ? 'Sigo llamando a ' + name + '.'
            : 'Still calling ' + name + '.',
      )
    }
    const r = voice()
    if (say.length) await speak(r, env, say.join(' '), t.language, now, this.speech)
    r.pause({ length: 2 })
    r.redirect({ method: 'POST' }, voiceOrigin(env) + '/voice/hold/' + events.length + '/' + (loop + 1))
    return r.toString()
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
    // No lang: the session speaks whatever language the text is in. A fixed tag needs its own <Language> voice.
    const send = (token: string) => {
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'text', token, last: true }))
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
        console.warn('ConversationRelay error', c.sid, f.description?.slice(0, 400))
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
      const understood =
        answer(text) != null || local.unit || (local.facts.category && local.facts.category !== 'other')
      let patch: Awaited<ReturnType<typeof classify>> | undefined
      if (!safety && !bareReply(text) && f.type === 'prompt') {
        try {
          patch = await classify(env, text, state, ctrl.signal)
          errors = 0
        } catch {
          if (ctrl.signal.aborted) return
          // In a model outage, stay on the line while the local parser still follows the caller.
          if (!understood && ++errors >= 2) {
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
      send(next.reply)
    }
    ws.on('message', (raw) => void handle(raw).catch(() => ws.close()))
  }

  private async menu(c: Call, page = 'issue', retry = 0) {
    const state = await this.calls.read(c.sid)
    const lang = state.language
    const now = this.calls.store.clock()
    const prompt = keypadPrompts[page]?.[lang]
    if (!prompt || retry > 1 || now - c.started > (limits.callSeconds - 20) * 1000)
      return goodbyeSpeech(this.calls.env, safeExit[lang], lang, now, this.speech)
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
    const offerSpanish = page === 'issue' && lang === 'en'
    if (offerSpanish) await speak(gather, this.calls.env, switchLanguage, 'es', now, this.speech)
    const combined = [script, prompt].filter(Boolean).join(' ')
    await speak(gather, this.calls.env, combined, lang, now, this.speech)
    const initialIvr =
      page === 'issue' &&
      retry === 0 &&
      state.turns === 0 &&
      (state.transcript?.length ?? 0) <= 1 &&
      (!state.transcript?.length || state.transcript[0]?.text === greeting.en)
    await this.calls.record(c, {
      ...state,
      ...(initialIvr ? { transcript: [] } : {}),
      phase: page === 'unit' ? 'confirm' : state.phase,
      reply: [offerSpanish && switchLanguage, script, prompt].filter(Boolean).join(' '),
    })
    return r.toString()
  }

  async keypad(c: Call, page: string, retry: number, form: Form) {
    const state = await this.calls.read(c.sid)
    const now = this.calls.store.clock()
    if (state.phase === 'done') return goodbyeSpeech(this.calls.env, state.reply, state.language, now, this.speech)
    if (page === 'issue-es') {
      if (state.language !== 'es') return goodbye()
      page = 'issue'
    }
    if ((page === 'consent' || page === 'tech') && (state.phase !== page || !state.confirmed))
      return goodbye()
    const d = form.Digits ?? ''
    const note = (en: string, es: string) =>
      appendTranscriptLine(state.transcript, 'Resident', state.language === 'es' ? es : en, now)
    const repeat = () => this.menu(c, page, retry + 1)
    const save = async (next: Intake, nextPage: string) => {
      await this.calls.record(c, next, false)
      return this.menu(c, nextPage)
    }
    const complete = async (next: Intake) => {
      const final = await this.calls.record(c, { ...next, phase: 'done' })
      return this.finish({ ...c, data: final }, 'ivr')
    }
    const access = await this.calls.access(c)
    if (page === 'issue') {
      if (d === '8' && state.language === 'en')
        return save(
          { ...state, language: 'es', transcript: note('Switched to Spanish (pressed 8).', 'Seleccionó español (marcó 8).') },
          'issue',
        )
      const options: Record<string, Facts> = {
        '1': { category: 'water', water_active: true },
        '2': { category: 'gas_smell' },
        '3': { category: 'smoke_fire' },
        '4': { category: 'co_alarm' },
        '5': { category: 'electrical', sparks_or_burning_smell: true },
        '6': { category: 'appliance', water_active: false },
        '9': { immediate_danger: true },
      }
      const labels: Record<string, [string, string]> = {
        '1': ['Reported an active leak (pressed 1).', 'Reportó una fuga de agua (marcó 1).'],
        '2': ['Reported a gas odor (pressed 2).', 'Reportó olor a gas (marcó 2).'],
        '3': ['Reported smoke or fire (pressed 3).', 'Reportó humo o fuego (marcó 3).'],
        '4': ['Reported a carbon monoxide alarm (pressed 4).', 'Reportó alarma de monóxido de carbono (marcó 4).'],
        '5': ['Reported sparks or burning smell (pressed 5).', 'Reportó chispas u olor a quemado (marcó 5).'],
        '6': ['Reported an appliance issue (pressed 6).', 'Reportó un problema de electrodoméstico (marcó 6).'],
        '9': ['Reported immediate danger (pressed 9).', 'Reportó peligro inmediato (marcó 9).'],
      }
      const facts = options[d]
      if (!facts) return repeat()
      const t = triage(facts)
      const next: Intake = {
        ...state,
        facts,
        turns: state.turns + 1,
        reply: t.sayVerbatim[state.language],
        transcript: note(...labels[d]!),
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
      const sourceLabels: Record<string, [string, string]> = {
        '1': ['Source: ceiling (pressed 1).', 'Origen: techo (marcó 1).'],
        '2': ['Source: pipe (pressed 2).', 'Origen: tubería (marcó 2).'],
        '3': ['Source: fixture (pressed 3).', 'Origen: grifo o sanitario (marcó 3).'],
        '4': ['Source: appliance (pressed 4).', 'Origen: electrodoméstico (marcó 4).'],
        '5': ['Source unknown (pressed 5).', 'Origen desconocido (marcó 5).'],
      }
      if (!sources[d]) return repeat()
      state.facts.water_source = sources[d]
      state.transcript = note(...sourceLabels[d]!)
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
      state.transcript = note(
        d === '1' ? 'Yes, near electrical (pressed 1).' : 'No, not near electrical (pressed 2).',
        d === '1' ? 'Sí, cerca de electricidad (marcó 1).' : 'No, lejos de electricidad (marcó 2).',
      )
      return save(state, d === '1' ? 'unit' : 'source')
    }
    if (page === 'spread') {
      state.facts.water_spreading = d === '1'
      state.transcript = note(
        d === '1' ? 'Yes, water is spreading (pressed 1).' : 'No, not spreading (pressed 2).',
        d === '1' ? 'Sí, el agua se extiende (marcó 1).' : 'No, no se extiende (marcó 2).',
      )
      return save(state, d === '1' ? 'unit' : 'shared')
    }
    if (page === 'shared') {
      state.facts.affects_other_units = d === '1'
      state.transcript = note(
        d === '1' ? 'Yes, affects other units (pressed 1).' : 'No, single unit (pressed 2).',
        d === '1' ? 'Sí, afecta a otras unidades (marcó 1).' : 'No, solo un apartamento (marcó 2).',
      )
      if (state.facts.water_source === 'unknown' && d === '2') {
        state.misses = limits.followUps
        state.review = true
      }
      return save(state, 'unit')
    }
    if (page === 'unit') {
      if (d !== '1') return goodbyeSpeech(this.calls.env, safeExit[state.language], state.language, now, this.speech)
      state.confirmed = true
      state.transcript = note('Confirmed unit 3B (pressed 1).', 'Confirmó el apartamento 3B (marcó 1).')
      state.reply = logged[state.language]
      if (!triage(state.facts, state.misses).dispatchNow) return complete(state)
      if (access.callback) return save({ ...state, phase: 'consent' }, 'consent')
    } else if (page === 'consent') {
      state.consent = d === '1' && access.callback
      state.transcript = note(
        d === '1' ? 'Agreed to AI callback updates (pressed 1).' : 'Declined callback updates (pressed 2).',
        d === '1' ? 'Aceptó llamadas de actualización (marcó 1).' : 'Rechazó llamadas de actualización (marcó 2).',
      )
      if (access.technician && !access.autoTech) return save({ ...state, phase: 'tech' }, 'tech')
    } else if (page === 'tech') {
      state.tech = d === '1' && access.technician
      state.transcript = note(
        d === '1' ? 'Agreed to take the technician call (pressed 1).' : 'Declined the technician role (pressed 2).',
        d === '1' ? 'Aceptó recibir la llamada de técnico (marcó 1).' : 'Rechazó la llamada de técnico (marcó 2).',
      )
    } else return goodbyeSpeech(this.calls.env, safeExit[state.language], state.language, now, this.speech)
    if (access.autoTech && access.technician) state.tech = true
    return complete({ ...state, reply: logged[state.language] })
  }
}
