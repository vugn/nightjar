import { type Dispatcher, updateText } from './dispatch.ts'
import { callbacks, digest, type Form } from './security.ts'
import { uid, type CallLeg, type CallRecord, type CallRole, type Store } from '../db/interface.ts'
import { initial, turn, toReport, type Access, type Intake, type Patch } from './intake.ts'
import type { Env } from './env.ts'
import { limits, triage } from '../triage/index.ts'
import { Conflict } from '../dispatch/state.ts'

export type Leg = CallLeg
export const roles = ['report', 'resident', 'technician', 'manager'] as const
export type Role = CallRole
export type Call = CallRecord
export const doneStatuses = ['completed', 'busy', 'no-answer', 'canceled', 'failed']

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
        if (!(await s.quota('caller:' + hash, 3))) return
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
        data: initial(),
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

  async advance(sid: string, phrase: string, patch?: Patch) {
    return this.store.write(async () => {
      const call = await this.get(sid)
      if (!call || call.ended || !(await this.store.scope(call.scope))) throw new Conflict('Call ended.')
      await this.store.lockScope(call.scope)
      const previous = await this.read(sid)
      // A delegated utterance cannot give permission to dial anyone. Only signed keypad callbacks can advance here.
      if (['done', 'consent', 'tech'].includes(previous.phase)) return previous
      let next = turn(previous, phrase.slice(0, 1000), await this.access(call), patch)
      if (next.turns > 22 && next.phase !== 'done')
        next = {
          ...next,
          reply:
            next.language === 'es'
              ? 'Use el teclado para terminar su aviso.'
              : 'Please use the keypad to finish your report.',
        }
      return this.record(call, next)
    })
  }

  async record(call: Call, state: Intake) {
    const s = this.store
    return s.write(async () => {
      await s.lockScope(call.scope)
      const existing = await this.get(call.sid)
      if (!existing || existing.ended) throw new Conflict('Call ended.')
      if (existing.ticket) return this.read(call.sid)
      let ticket: string | null = null
      if (state.phase === 'done') {
        const t = await this.desk.report(call.scope, toReport(state, call.sid))
        ticket = t.id
        if (t.triage.severity !== 'P0') {
          const suffix =
            state.language === 'es' ? ' Su referencia es ' + t.ref + '.' : ' Your reference is ' + t.ref + '.'
          if (t.reports > 1)
            state.reply =
              (state.language === 'es' ? 'Ya existe un aviso. ' : 'Report linked. ') +
              updateText(t, s.clock())
          state.reply += suffix
        }
        if (state.blocked)
          await s.log(call.scope, t, 'guard.blocked', 'Access or policy override request blocked.', 'policy')
        await s.log(call.scope, t, 'voice.intake', 'Voice intake via ' + existing.provider + '.', 'twilio')
      }
      await s.updateCallDataAndTicket(call.sid, state, ticket)
      return state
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
          await this.record(c, {
            ...state,
            phase: 'done',
            misses: limits.followUps,
            consent: false,
            tech: false,
            review: true,
          })
        } else if (decision.severity === 'P0') {
          await this.record(c, { ...state, phase: 'done', consent: false, tech: false })
        } else {
          // No guessed unit and no unconsented contact. Keep the partial intake for manual review.
          await this.store.updateCallDataAndTicket(sid, { ...state, review: true }, c.ticket)
        }
      }
      await this.store.updateCallStatus(sid, 'completed', this.store.clock())
    })
  }
}
