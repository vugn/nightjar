import { type Dispatcher, updateText } from './dispatch.ts'
import { callbacks, digest, type Form } from './security.ts'
import { uid, type CallLeg, type CallRecord, type CallRole, type Store } from '../db/interface.ts'
import { greeting, initial, turn, toReport, type Access, type Intake, type Patch, type TranscriptLine } from './intake.ts'
import type { Env } from './env.ts'
import { limits, triage } from '../triage/index.ts'
import { Conflict } from '../dispatch/state.ts'

export type Leg = CallLeg
export const roles = ['report', 'resident', 'technician', 'manager'] as const
export type Role = CallRole
export type Call = CallRecord
export const doneStatuses = ['completed', 'busy', 'no-answer', 'canceled', 'failed']

export function appendTranscriptLine(
  lines: TranscriptLine[] | undefined,
  speaker: string,
  text: string,
  at: number,
): TranscriptLine[] {
  const clean = text.trim()
  const base = lines ? [...lines] : []
  if (!clean) return base
  const prev = base.at(-1)
  if (prev && prev.speaker === speaker && prev.text === clean) return base
  base.push({ speaker, text: clean, at })
  return base
}

// A Live acknowledgement ("Mm-hmm", "Got it") can land between the caller's line and the real reply.
// Questions are real prompts, never acknowledgements.
const isAck = (l: TranscriptLine) =>
  l.speaker === 'Nora' && !l.text.includes('?') && l.text.replace(/[^\p{L}\d]+/gu, ' ').trim().split(' ').length <= 3

// Merge a delegated caller turn into the provider transcript without duplicating the caller's line.
export function mergeLiveTurn(lines: TranscriptLine[], spoken: string, at: number, final: boolean) {
  let end = lines.length
  while (end > 0 && isAck(lines[end - 1]!)) end--
  // On hand-off the socket closes mid-acknowledgement; drop the cut-off fragment.
  const kept = final ? lines.slice(0, end) : [...lines]
  const last = lines[end - 1]
  if (last?.speaker === 'Resident') {
    kept[end - 1] = { ...last, text: spoken }
    return kept
  }
  return appendTranscriptLine(kept, 'Resident', spoken, at)
}

export class Calls {
  env: Env
  store: Store
  desk: Dispatcher
  constructor(env: Env, desk: Dispatcher) {
    this.env = env
    this.desk = desk
    this.store = desk.store
  }

  get(sid: string) {
    return this.store.getCall(sid)
  }

  identity(sid: string) {
    return this.store.getCallerRole(sid)
  }

  async start(form: Form) {
    const e = this.env,
      s = this.store
    return s.write(async () => {
      const sid = form.CallSid!
      const prior = await this.get(sid)
      if (prior) return prior.leg === 'inbound' && !prior.ended ? prior : undefined
      const client = /^client:nj_([0-9a-f]{40})$/.exec(form.From ?? '')
      const from = form.From ?? 'anonymous'
      let scope: string
      if (client) {
        const session = await s.findSandboxByTarget(from)
        const row = session && (await s.scope(session.id))
        if (!row || row.target !== from || !(await s.quota('client:' + row.id, 5))) return
        scope = row.id
      } else {
        if (form.To !== e.TWILIO_PHONE_NUMBER || from.startsWith('client:')) return
        const hash = digest(e.TWILIO_AUTH_TOKEN, from)
        if (!(await s.quota('caller:' + hash, 10))) return
        const trusted =
          e.PSTN_TEST_NUMBERS.includes(from) &&
          ['US', 'CA'].includes(form.FromCountry ?? form.CallerCountry ?? '')
        const recent = trusted ? await s.findRecentTrustedSandbox(hash, from) : undefined
        scope = recent ? recent.id : await s.create(hash)
        // Only a previously approved, exact test caller can be dialled back. Never use arbitrary form fields.
        if (trusted) await s.setSandboxTarget(scope, from, true)
      }
      const role = (client && roles.find((r) => r === form.DeskRole)) || 'report'
      await s.insertCall({
        sid,
        scope,
        leg: 'inbound',
        token: uid(),
        provider: 'pending',
        started: s.clock(),
        status: 'in-progress',
        data: { ...initial(), transcript: [] },
      })
      const peer = /^\+[1-9]\d{7,14}$/.test(from) ? digest(e.TWILIO_AUTH_TOKEN, 'peer:' + from) : null
      await s.insertCallerRole(sid, peer, role)
      return this.get(sid)
    })
  }

  async access(call: Call): Promise<Access> {
    const session = await this.store.scope(call.scope)
    const allowed = !!(
      session?.target &&
      session.can_call &&
      !session.muted &&
      (await callbacks(this.env, this.store))
    )
    const browser = !!session?.target?.startsWith('client:')
    return {
      callback: allowed,
      technician: allowed && (!browser || !!session?.as_tech),
      autoTech: browser && !!session?.as_tech,
      askName: true,
    }
  }

  async mute(scope: string) {
    const s = this.store
    await s.write(async () => {
      await s.lockScope(scope)
      await s.muteSandbox(scope)
      for (const t of await s.tickets(scope)) {
        if (t.channel !== 'voice' || !(t.consent || t.playTech)) continue
        t.consent = false
        t.playTech = false
        if (t.callback === 'pending') t.callback = 'paused'
        await s.deleteTicketJobs(t.id, ['callback', 'dial', 'check'])
        await s.log(scope, t, 'consent.revoked', 'Caller stopped return calls in this session.', 'twilio')
        await s.save(scope, t)
      }
    })
  }

  async read(sid: string): Promise<Intake> {
    const call = await this.get(sid)
    if (!call || call.leg !== 'inbound' || !call.data) throw new Conflict('No active intake.')
    return call.data as Intake
  }

  async seedGreeting(sid: string) {
    return this.store.write(async () => {
      const call = await this.get(sid)
      if (!call || call.ended || call.ticket || !call.data) return
      const state = call.data as Intake
      if (state.transcript?.length) return
      await this.store.updateCallDataAndTicket(
        sid,
        { ...state, transcript: [{ speaker: 'Nora', text: greeting[state.language], at: call.started }] },
        call.ticket,
      )
    })
  }

  async syncLiveTranscript(sid: string, lines: TranscriptLine[]) {
    return this.store.write(async () => {
      const call = await this.get(sid)
      if (!call || call.ended || call.ticket || !call.data || !(await this.store.scope(call.scope))) return
      const state = call.data as Intake
      if (['done', 'consent', 'tech'].includes(state.phase)) return
      if (state.transcript && lines.length < state.transcript.length) return
      const same =
        state.transcript?.length === lines.length &&
        state.transcript.every((l, i) => l.speaker === lines[i]?.speaker && l.text === lines[i]?.text)
      if (same) return
      await this.store.updateCallDataAndTicket(sid, { ...state, transcript: lines }, call.ticket)
    })
  }

  async advance(sid: string, phrase: string, patch?: Patch, opts?: { deferReply?: boolean }) {
    return this.store.write(async () => {
      const call = await this.get(sid)
      if (!call || call.ended || !(await this.store.scope(call.scope))) throw new Conflict('Call ended.')
      await this.store.lockScope(call.scope)
      const previous = await this.read(sid)
      // A delegated utterance cannot give permission to dial anyone. Only signed keypad callbacks can advance here.
      if (['done', 'consent', 'tech'].includes(previous.phase)) return previous
      const now = this.store.clock()
      const spoken = phrase.slice(0, 1000)
      let next = turn(previous, spoken, await this.access(call), patch)
      if (next.turns > 22 && next.phase !== 'done')
        next = {
          ...next,
          reply:
            next.language === 'es'
              ? 'Use el teclado para terminar su aviso.'
              : 'Please use the keypad to finish your report.',
        }
      const seeded = previous.transcript?.length
        ? previous.transcript
        : opts?.deferReply
          ? []
          : [{ speaker: 'Nora', text: previous.reply, at: call.started }]
      const cleanSpoken = spoken.trim()
      const transcript =
        opts?.deferReply && cleanSpoken
          ? mergeLiveTurn(seeded, cleanSpoken, now, ['done', 'consent', 'tech'].includes(next.phase))
          : appendTranscriptLine(seeded, 'Resident', spoken, now)
      const appendReply =
        !['consent', 'tech'].includes(next.phase) && (!opts?.deferReply || next.phase === 'done')
      return this.record(call, { ...next, transcript }, appendReply)
    })
  }

  async record(call: Call, state: Intake, appendReply = true) {
    const s = this.store
    return s.write(async () => {
      await s.lockScope(call.scope)
      const existing = await this.get(call.sid)
      if (!existing || existing.ended) throw new Conflict('Call ended.')
      if (existing.ticket) return this.read(call.sid)
      let next = { ...state }
      let ticket: string | null = null
      let created: Awaited<ReturnType<Dispatcher['report']>> | undefined
      if (next.phase === 'done') {
        const t = await this.desk.report(call.scope, toReport(next, call.sid))
        created = t
        ticket = t.id
        if (t.triage.severity !== 'P0') {
          const suffix =
            next.language === 'es' ? ' Su referencia es ' + t.ref + '.' : ' Your reference is ' + t.ref + '.'
          if (t.reports > 1)
            next.reply =
              (next.language === 'es' ? 'Ya existe un aviso. ' : 'Report linked. ') +
              updateText(t, s.clock())
          next.reply += suffix
        }
      }
      const base =
        next.transcript ?? [{ speaker: 'Nora', text: greeting[next.language], at: existing.started }]
      const transcript = appendReply
        ? appendTranscriptLine(base, 'Nora', next.reply, s.clock())
        : [...base]
      next = { ...next, transcript }
      if (created) {
        for (const line of transcript) {
          await s.log(call.scope, created, 'transcript.line', line.text, 'twilio', {
            speaker: line.speaker,
            at: line.at,
            leg: 'inbound',
          })
        }
        if (next.blocked)
          await s.log(call.scope, created, 'guard.blocked', 'Access or policy override request blocked.', 'policy')
        await s.log(call.scope, created, 'voice.intake', 'Voice intake via ' + existing.provider + '.', 'twilio')
      }
      await s.updateCallDataAndTicket(call.sid, next, ticket)
      return next
    })
  }

  async finish(sid: string) {
    await this.store.write(async () => {
      const c = await this.get(sid)
      if (!c || c.leg !== 'inbound' || c.ended) return
      await this.store.lockScope(c.scope)
      const state = await this.read(sid)
      if (state.phase !== 'done' && state.turns && (await this.store.scope(c.scope))) {
        const decision = triage(state.facts, limits.followUps)
        if (state.confirmed && state.unit && decision.severity !== 'P0') {
          await this.record(
            c,
            {
              ...state,
              phase: 'done',
              misses: limits.followUps,
              consent: false,
              tech: false,
              review: true,
            },
            false,
          )
        } else if (decision.severity === 'P0') {
          await this.record(c, { ...state, phase: 'done', consent: false, tech: false }, false)
        } else {
          // No guessed unit and no unconsented contact. Keep the partial intake for manual review.
          await this.store.updateCallDataAndTicket(sid, { ...state, review: true }, c.ticket)
        }
      }
      await this.store.updateCallStatus(sid, 'completed', this.store.clock())
    })
  }
}
