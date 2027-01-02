import twilio from 'twilio'
import type { CallInstance, CallListInstanceCreateOptions } from 'twilio/lib/rest/api/v2010/account/call.js'
import { active, type Ticket, type Outcome } from '../dispatch/state.ts'
import { limits } from '../triage/index.ts'
import { type Call, type Calls, doneStatuses, type Leg } from './calls.ts'
import { brief, updateText, minute } from './dispatch.ts'
import { callbacks, sign, verify, type Form } from './security.ts'
import { uid, type Job } from '../db/interface.ts'
import { goodbye, voice } from './inbound.ts'
import { answer } from './intake.ts'
import { voiceOrigin, type Env } from './env.ts'
import { goodbyeSpeech, speak, type SpeechCache } from './tts.ts'
import type { Expects } from './devices.ts'

export type Carrier = {
  create: (options: CallListInstanceCreateOptions) => Promise<{ sid: string }>
  inspect: (sid: string) => Promise<Pick<CallInstance, 'status' | 'duration' | 'price' | 'priceUnit'>>
  stop: (sid: string) => Promise<unknown>
}

export function carrier(e: Env): Carrier {
  const client = twilio(e.TWILIO_ACCOUNT_SID, e.TWILIO_AUTH_TOKEN, { timeout: 8000, autoRetry: false })
  return {
    create: (options) => client.calls.create(options),
    inspect: (sid) => client.calls(sid).fetch(),
    stop: (sid) => client.calls(sid).update({ status: 'completed' }),
  }
}

const ones =
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(
    ' ',
  )
const tens = 'zero ten twenty thirty forty fifty sixty seventy eighty ninety'.split(' ')

// Keypad digits or speech such as "27", "about 25 minutes", "twenty five" or "an hour and a half".
export function minutes(text: string) {
  const s = text
    .toLowerCase()
    .replace(/[a-z]+/g, (word) => {
      const one = ones.indexOf(word)
      const ten = tens.indexOf(word)
      return one >= 0 ? String(one) : ten >= 0 ? String(ten * 10) : word
    })
    .replace(/\b([2-9])0[ -]([1-9])\b/g, '$1$2')
    .replace(/\b(?:(?:1|a) )?hundred(?: and)?(?: (\d+))?/, (_, rest) => String(100 + Number(rest ?? 0)))
    .replace(/ and a half hours?/, ' hours 30')
    .replace(/\bhalf (?:an? )?hour/, '30 minutes')
    .replace(/\bquarter (?:of )?an hour/, '15 minutes')
    .replace(/(?<!\d[ -]?)\b(?:an? )?hour\b/, '1 hour')
    .replace(/ and a half\b/, ' 30')
  const hours = /(\d+(?:\.\d+)?)[ -]?(?:hours?|hrs?)\b(?:,? (?:and )?(\d+)\b(?! ?h))?/.exec(s)
  if (hours) return Math.round(Number(hours[1]) * 60) + Number(hours[2] ?? 0)
  const plain = /\b(\d{1,3})\b/.exec(s)
  return plain ? Number(plain[1]) : undefined
}

const outcome: Record<string, Outcome> = {
  'no-answer': 'NO_ANSWER',
  busy: 'BUSY',
  failed: 'FAILED',
  canceled: 'FAILED',
  completed: 'HUNG_UP',
}
const order = ['queued', 'initiated', 'ringing', 'in-progress']
const answering = (c: Call) => typeof c.data === 'string' && c.data.startsWith('accepted')

export class Outbound {
  calls: Calls
  api: Carrier
  speech?: SpeechCache
  constructor(calls: Calls, api: Carrier, speech?: SpeechCache) {
    this.calls = calls
    this.api = api
    this.speech = speech
  }

  // Reserve quota and a durable, unique intent BEFORE touching the carrier. An ambiguous timeout is never redialled.
  private async claim(job: Job) {
    const { store: s, env: e, desk } = this.calls
    const { scope, token } = job
    const row = await s.scope(scope)
    if (!row) return
    const t = await s.ticket(scope, job.ticket)
    const leg: Leg = job.action === 'check' ? 'arrival' : token.startsWith('callback:') ? 'callback' : 'tech'
    const a = active(t)
    if (leg === 'tech' && (a?.id !== token || a.simulated)) return
    if (leg === 'callback' && (t.callback !== 'pending' || token !== 'callback:' + t.round || !t.consent))
      return
    if (leg === 'arrival' && (t.state !== 'ARRIVAL_CHECK' || !t.consent || token !== String(t.round))) return
    const device =
      leg === 'tech'
        ? (await s.listDevices(scope)).find((d) => d.staff === a!.staff.id && d.target)
        : undefined
    // Without a device of their own, a technician is the caller, and only if the caller agreed to play one.
    const to = device?.target ?? (leg !== 'tech' || t.playTech ? row.target : null)
    const isBrowser = to && /^client:nj_[a-f0-9]{40}$/.test(to)
    const allowed =
      to &&
      (isBrowser || e.PSTN_TEST_NUMBERS.includes(to)) &&
      (device || (row.can_call && !row.muted)) &&
      (await callbacks(e, s))
    // A device rings while the resident is still on the line.
    const busy = !device && (await s.hasActiveCall(scope, s.clock() - limits.callSeconds * 1000))
    if (allowed && (busy || !(await s.quota('cps', 1, 1000)))) {
      await s.schedule(scope, t, job.action, token, 1100)
      return
    }
    if (
      !allowed ||
      !to ||
      !(await s.quota('out:' + scope, 12)) ||
      !(await s.quota('global:out', e.MAX_OUTBOUND_DAILY))
    ) {
      await s.log(scope, t, 'call.paused', 'Callback controls or the call budget blocked this call.', 'policy')
      if (leg === 'tech') await desk.decide(scope, t.id, token, 'FAILED')
      if (leg === 'callback') {
        t.callback = 'paused'
        await s.save(scope, t)
      }
      return
    }
    const id = uid()
    const signed = sign(e, id, s.clock() + 10 * minute)
    await s.insertCall({
      sid: id,
      scope,
      ticket: t.id,
      leg,
      token,
      provider: device ? 'device' : 'twiml',
      started: s.clock(),
      status: 'queued',
      link: id,
    })
    const base = voiceOrigin(e) + '/voice/out/' + signed
    const options: CallListInstanceCreateOptions = {
      to,
      from: e.TWILIO_PHONE_NUMBER,
      url: base + '/answer',
      method: 'POST',
      statusCallback: base + '/status',
      statusCallbackMethod: 'POST',
      statusCallbackEvent: ['initiated', 'ringing', 'answered', 'completed'],
      timeout: limits.ringSeconds,
      timeLimit: leg === 'tech' ? limits.decisionSeconds + 10 : limits.callSeconds,
      ...(!isBrowser ? { machineDetection: 'Enable', machineDetectionTimeout: 10 } : {}),
    }
    return { id, options }
  }

  async run(): Promise<boolean> {
    const s = this.calls.store
    let claimed: Job | undefined
    let request: { id: string; options: CallListInstanceCreateOptions } | undefined
    try {
      const result = await s.write(async () => {
        const j = await s.claimNext(['dial', 'check'])
        if (!j) return { found: false as const }
        claimed = j
        return { found: true as const, req: await this.claim(j) }
      })
      if (!result.found) return false
      request = result.req
    } catch (error) {
      if (claimed) await s.defer(claimed).catch(() => {})
      throw error
    }
    if (!request) return true
    const { id, options } = request
    try {
      const { sid } = await this.api.create(options)
      await s.updateCallSidByLink(id, sid, id)
    } catch {
      // A signed callback may have bound the CallSid already, even if the REST response was lost.
      await s.write(async () => {
        const c = await this.calls.get(id)
        if (c) {
          await s.lockScope(c.scope)
          await this.status(c, { CallStatus: 'failed' })
        }
      })
    }
    return true
  }

  async webhook(signed: string, page: string, form: Form) {
    const { store: s, env: e } = this.calls
    const id = verify(e, signed, s.clock())
    if (!id) return
    return s.write(async () => {
      const c = await s.getCallByLink(id)
      if (!c || !c.ticket || (c.sid !== id && c.sid !== form.CallSid)) return
      await s.lockScope(c.scope)
      if (c.sid === id) {
        c.sid = form.CallSid!
        await s.updateCallSidByLink(id, c.sid)
      }
      if (page === 'status') {
        await this.status(c, form)
        return goodbye()
      }
      if (c.ended) return goodbye()
      return s.once(c.scope, 'gather:' + id + ':' + page, () =>
        this.gather(c, page, form, voiceOrigin(e) + '/voice/out/' + signed + '/'),
      )
    })
  }

  private async response(c: Call, t: Ticket, decision: Outcome, eta?: number) {
    if (active(t)?.id === c.token) await this.calls.desk.decide(c.scope, t.id, c.token, decision, eta)
  }

  private async gather(c: Call, page: string, form: Form, base: string) {
    const { store: s, desk, env } = this.calls
    const t = await s.ticket(c.scope, c.ticket!)
    const row = await s.scope(c.scope)
    const device = c.provider === 'device'
    if (!row || (row.muted && !device) || !(await callbacks(env, s))) return goodbye()
    const user = (form.Digits || form.SpeechResult || '').trim()
    const spanish = t.language === 'es' && c.leg !== 'tech'
    const lang = spanish ? 'es' : 'en'
    const say = (en: string, es: string) => (spanish ? es : en)
    const logTurn = (speaker: string, text: string, expects?: Expects) =>
      s.log(c.scope, t, 'transcript.line', text, 'twilio', { speaker, at: s.clock(), leg: c.leg, expects })
    const announce = say(
      "Hi, I'm Nora, the Harborview Lofts AI demo assistant. ",
      'Hola, soy Nora, la asistente de IA de Harborview Lofts. ',
    )
    const ask = async (next: string, text: string, multi = false) => {
      const v = voice()
      const g = v.gather({
        input: ['dtmf', 'speech'],
        speechTimeout: 'auto',
        timeout: multi ? 10 : 7,
        numDigits: multi ? undefined : 1,
        finishOnKey: '#',
        actionOnEmptyResult: true,
        action: base + next,
        method: 'POST',
        language: spanish ? 'es-US' : 'en-US',
      })
      await speak(g, env, text, lang, s.clock(), this.speech)
      return v.toString()
    }
    const endSpeech = (text: string) => goodbyeSpeech(env, text, lang, s.clock(), this.speech)
    if (page === 'answer' && /^(machine|fax)/.test(form.AnsweredBy ?? '')) {
      await s.updateCallDataAndTicket(c.sid, 'machine', c.ticket)
      if (c.leg === 'tech') await this.response(c, t, 'MACHINE_DETECTED')
      return endSpeech(announce + say('You can call the demo line again.', 'Puede llamar otra vez a la línea de prueba.'))
    }
    if (page === 'answer' && !device && !row.target?.startsWith('client:') && form.AnsweredBy !== 'human')
      return await ask(
        'human',
        announce + say('Press one or say yes to continue.', 'Pulse uno o diga sí para continuar.'),
      )
    if (page === 'human' && answer(user) !== true) return goodbye()
    const first = page === 'answer' || page === 'human'
    const intro = page === 'answer' ? announce : ''
    if (c.leg === 'callback') {
      if (!first || !t.consent || t.callback !== 'pending' || c.token !== 'callback:' + t.round)
        return goodbye()
      const callerFirst = t.residentName?.split(' ')[0]
      const greetingName = callerFirst
        ? say('Hi ' + callerFirst + '. ', 'Hola ' + callerFirst + '. ')
        : ''
      const spokenUpdate = say('Ticket ', 'Aviso ') + t.ref + '. ' + greetingName + updateText(t, s.clock())
      await s.updateCallDataAndTicket(c.sid, 'update', c.ticket)
      await logTurn('Nora · Callback', spokenUpdate)
      await s.log(c.scope, t, 'callback.sent', updateText(t, s.clock()), 'twilio')
      return endSpeech(intro + spokenUpdate)
    }
    if (c.leg === 'arrival') {
      if (!t.consent || t.state !== 'ARRIVAL_CHECK' || c.token !== String(t.round)) return goodbye()
      if (first) {
        const prompt = say(
          'Has the technician arrived? Press 1 for yes, 2 for no.',
          '¿Ya llegó el técnico? Pulse 1 para sí o 2 para no.',
        )
        await logTurn('Nora · Arrival check', prompt)
        return await ask('arrived', intro + prompt)
      }
      if (page === 'arrived' && answer(user) != null) {
        await logTurn(
          'Resident',
          answer(user)
            ? say('Yes, the technician arrived.', 'Sí, ya llegó el técnico.')
            : say('No, the technician has not arrived.', 'No, el técnico no ha llegado.'),
        )
        await desk.action(c.scope, t.id, answer(user) ? 'arrived' : 'late')
      }
      return endSpeech(say('Thank you.', 'Gracias.'))
    }
    const a = active(t)
    if (a?.id !== c.token) {
      await logTurn('Nora · Dispatch', 'This offer has already closed.')
      return endSpeech('This offer has already closed.')
    }
    const techName = a.staff.name.split(' ')[0] ?? 'Technician'
    if (first) {
      a.status = 'OFFERED'
      a.answered = s.clock()
      await s.save(c.scope, t)
      await s.schedule(c.scope, t, 'timeout', a.id + ':offer', limits.decisionSeconds * 1000)
      const offer = intro + brief(t) + ' Say yes or press 1 to accept, 2 to decline, or 9 to stop these calls.'
      await logTurn('Nora · Dispatch', offer, 'decision')
      return await ask('decision', offer)
    }
    // Only the offer itself mentions 9; at the ETA prompt "9" or "90" is a number of minutes.
    if (page === 'decision' && /^(9|stop|do not call|don.t call)\b/i.test(user)) {
      await logTurn(techName, 'Opted out of calls (pressed 9).')
      if (device) await s.removeDevice(c.scope, a.staff.id)
      else await this.calls.mute(c.scope)
      await this.response(c, t, 'OPT_OUT')
      return endSpeech(device ? 'Calls are off for this phone.' : 'Calls are off for this session.')
    }
    if (page === 'decision') {
      if (answer(user) !== true) {
        await logTurn(techName, user ? (user === '2' ? 'Declined job (pressed 2).' : user) : 'No response.')
        await logTurn('Nora · Dispatch', 'Thanks. I’ll move on to the next person.')
        await this.response(c, t, user ? 'DECLINED' : 'TIMEOUT')
        return endSpeech('Thanks. I’ll move on to the next person.')
      }
      await s.updateCallDataAndTicket(c.sid, 'accepted', c.ticket)
      // The job is taken, so the offer clock stops. Ending the call records the acceptance even without an ETA.
      await s.deleteTicketJobs(t.id, ['timeout'])
      await logTurn(techName, user === '1' ? 'Accepted job (pressed 1).' : user)
      const prompt = 'How many minutes until you arrive? Say a number, or type it and press pound.'
      await logTurn('Nora · Dispatch', prompt, 'eta')
      return await ask('eta', prompt, true)
    }
    if (!answering(c)) return goodbye()
    if (page === 'eta' || page === 'retry') {
      const eta = minutes(user)
      if (eta && eta <= limits.maxEtaMinutes) {
        await s.updateCallDataAndTicket(c.sid, 'accepted:' + eta, c.ticket)
        await logTurn(techName, eta + ' minutes.')
        await logTurn(
          'Nora · Dispatch',
          eta + ' minutes to ' + t.unit + '. Press one to confirm or two to correct.',
          'confirm',
        )
        return await ask(
          page === 'eta' ? 'confirm' : 'confirm2',
          eta + ' minutes to ' + t.unit + '. Press one to confirm or two to correct.',
        )
      }
      if (page === 'eta') {
        if (user) await logTurn(techName, user)
        const prompt = 'Sorry, I didn’t catch that. Enter minutes from 1 to 240, followed by pound.'
        await logTurn('Nora · Dispatch', prompt, 'eta')
        return await ask('retry', prompt, true)
      }
    }
    const eta = page.startsWith('confirm') && user === '1' ? Number(String(c.data).split(':')[1]) : undefined
    if (page === 'confirm' && user === '2') {
      await logTurn(techName, 'Requested to correct ETA (pressed 2).')
      const prompt = 'Enter minutes from 1 to 240, followed by pound.'
      await logTurn('Nora · Dispatch', prompt, 'eta')
      return await ask('retry', prompt, true)
    }
    await logTurn(techName, eta ? 'Confirmed ' + eta + ' minutes ETA.' : 'Accepted job.')
    await logTurn('Nora · Dispatch', eta ? 'Thank you. Your arrival time is confirmed.' : 'Thank you.')
    await this.response(c, t, 'ACCEPTED', eta)
    return endSpeech(eta ? 'Thank you. Your arrival time is confirmed.' : 'Thank you.')
  }

  async status(c: Call, form: Form) {
    const { store: s, env } = this.calls
    const state = form.CallStatus ?? 'failed'
    const seq = Number(form.SequenceNumber)
    const ended = doneStatuses.includes(state)
    const older = Number.isFinite(seq) ? seq <= c.sequence : order.indexOf(state) <= order.indexOf(c.status)
    if (c.ended || (!ended && older)) return
    const nextSequence = Number.isFinite(seq) ? seq : c.sequence
    await s.updateCallSequenceAndStatus(c.sid, nextSequence, state, ended ? s.clock() : null)
    if (!ended || !c.ticket || !(await s.scope(c.scope))) return
    const t = await s.ticket(c.scope, c.ticket)
    if (c.leg === 'tech') {
      const a = active(t)
      if (a?.id === c.token) {
        // Tapping "decline" on a browser phone reaches Twilio as a busy line.
        const missed = c.provider === 'device' && state === 'busy' ? 'DECLINED' : (outcome[state] ?? 'FAILED')
        await this.response(c, t, answering(c) ? 'ACCEPTED' : missed)
      }
      return
    }
    if (c.leg === 'callback' && t.callback === 'pending' && c.token === 'callback:' + t.round) {
      const delivered = c.data === 'update'
      t.callback = delivered ? 'delivered' : 'missed'
      await s.log(
        c.scope,
        t,
        delivered ? 'callback.delivered' : 'callback.missed',
        delivered ? updateText(t, s.clock()) : 'Resident update call did not connect.',
        'twilio',
      )
      await s.save(c.scope, t)
    }
    if (form.CallDuration && env.VOICE_MODE !== 'off') {
      await s.updateCallPricing(c.sid, c.price ?? 0, c.currency, Number(form.CallDuration) || 0)
    }
  }
}
