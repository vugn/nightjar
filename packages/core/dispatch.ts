import {
  active,
  Conflict,
  holdsJob,
  move,
  type Attempt,
  type Outcome,
  type Scenario,
  type Ticket,
} from '../dispatch/state.ts'
import { rank, roster, shiftDay, skillFor, type Duties } from '../dispatch/roster.ts'
import { limits, triage } from '../triage/index.ts'
import { describeIssue, type Facts } from '../triage/facts.ts'
import type { Language } from '../scripts/index.ts'
import { uid, type Job, type Store } from '../db/interface.ts'
import { isLive } from './devices.ts'

export type Report = {
  unit: string
  residentName?: string
  facts: Facts
  language: Language
  channel: Scenario
  consent: boolean
  playTech?: boolean
  unanswered?: number
  sourceCall?: string
  human?: boolean
  linkedLeak?: string
}
export type ManagerDecision = 'VENDOR' | 'RETRY'
export type Decision = Outcome | ManagerDecision
export const minute = 60_000
const eligibleForMerge = [
  'DISPATCHING',
  'EN_ROUTE',
  'ARRIVAL_CHECK',
  'ESCALATED_MANAGER',
  'MANAGER_HANDLING',
  'DEFERRED_TO_MORNING',
  'UNCOVERED',
]
const demoOutcome = (t: Ticket, a: Attempt): Outcome => {
  if (t.channel === 'uncovered') return 'NO_ANSWER'
  if (t.pool === 'manager' || t.pool === 'vendor') return 'ACCEPTED'
  if (a.staff.id === 'alex') return 'NO_ANSWER'
  if (t.channel === 'escalation' || a.staff.id === 'priya') return 'DECLINED'
  // A guided night has to reach Jordan, who is played by the visitor.
  return t.channel === 'guided' ? 'NO_ANSWER' : 'ACCEPTED'
}

export function brief(t: Ticket) {
  const f = t.triage.inputs
  return (
    describeIssue(f) +
    (t.residentName ? ' reported by ' + t.residentName : '') +
    ' at ' +
    roster.address +
    ', unit ' +
    t.unit +
    '. ' +
    (f.water_near_electrical ? 'Water near electricity. ' : '') +
    (t.language === 'es' ? 'The resident speaks Spanish. ' : '') +
    'Can you take the job?'
  )
}

export function updateText(t: Ticket, now: number) {
  const who = t.staff.find((s) => s.id === t.assignee)
  const name = who?.tier === 'vendor' ? who.name : who?.name.split(' ')[0]
  const minutes = t.eta && Math.ceil((t.eta - now) / minute)
  if (!name) return t.language === 'es' ? 'Nadie ha confirmado todavía.' : 'No one has confirmed yet.'
  if (t.language === 'es')
    return (
      name +
      ' aceptó el trabajo.' +
      (minutes && minutes > 0 ? ' Llegará en unos ' + minutes + ' minutos.' : '')
    )
  return (
    name +
    ' accepted the job.' +
    (minutes && minutes > 0 ? ' Estimated arrival in ' + minutes + ' minutes.' : '')
  )
}

export class Dispatcher {
  store: Store
  constructor(store: Store) {
    this.store = store
  }

  async report(scope: string, input: Report) {
    const s = this.store
    return s.write(async () => {
      await s.lockScope(scope)
      const sandbox = await s.scope(scope)
      if (!sandbox) throw new Conflict('Session expired.')
      const now = s.clock()
      const decision = triage(input.facts, input.unanswered)
      const p0 = decision.severity === 'P0'
      if (!p0 && (!roster.units.includes(input.unit) || decision.requiredFollowUps.length))
        throw new Conflict('Confirm the unit and safety questions first.')
      const all = await s.tickets(scope)
      const hold = all.find(
        (t) =>
          t.triage.severity === 'P0' &&
          t.unit === input.unit &&
          (t.channel === 'voice') === (input.channel === 'voice'),
      )
      const managerOnly = !!input.human || !!hold || decision.matchedRules.includes('R12')
      const same = all.find((t) => {
        const current = t.triage.inputs
        const source = input.facts.water_source
        const compatibleSource =
          !source ||
          !current.water_source ||
          current.water_source === 'unknown' ||
          source === 'unknown' ||
          source === current.water_source
        // Nearby units alone are not proof that two leaks share a cause.
        const linked =
          input.linkedLeak === t.id &&
          current.category === 'water' &&
          input.facts.affects_other_units === true &&
          t.unit.slice(1) === input.unit.slice(1) &&
          Math.abs(Number(t.unit[0]) - Number(input.unit[0])) === 1
        const sameLocation = t.unit === input.unit || t.relatedUnits?.includes(input.unit)
        return (
          (linked || (sameLocation && compatibleSource && !input.linkedLeak)) &&
          eligibleForMerge.includes(t.state) &&
          current.category === input.facts.category &&
          now - t.created <= limits.mergeMinutes * minute &&
          t.triage.severity !== 'P0' &&
          (t.channel === 'voice') === (input.channel === 'voice')
        )
      })
      if (same && !p0) {
        same.reports++
        if (!same.residentName && input.residentName) same.residentName = input.residentName
        if (managerOnly) same.managerOnly = true
        if (!input.linkedLeak && !input.consent && same.consent) {
          same.consent = false
          if (same.callback === 'pending') same.callback = 'paused'
          await s.deletePendingResidentJobs(same.id)
          await s.log(
            scope,
            same,
            'consent.revoked',
            'Resident updates stopped on a repeat report.',
            input.channel === 'voice' ? 'twilio' : 'participant',
          )
        }
        if (same.unit !== input.unit)
          same.relatedUnits = [...new Set([...(same.relatedUnits ?? []), input.unit])]
        await s.log(
          scope,
          same,
          'report.merged',
          input.linkedLeak
            ? 'Neighbor in ' +
                input.unit +
                ' confirmed the same leak affecting ' +
                same.unit +
                '. One dispatch retained.'
            : 'Same location and issue within ' + limits.mergeMinutes + ' minutes. No duplicate dispatch.',
          input.linkedLeak ? 'simulated' : input.channel === 'voice' ? 'twilio' : 'participant',
          decision,
        )
        if (hold && input.linkedLeak && ['EN_ROUTE', 'DISPATCHING', 'ARRIVAL_CHECK'].includes(same.state)) {
          await this.stop(scope, same, 'Linked location on safety hold for ticket #' + hold.ref)
          same.supersededBy = hold.ref
          await s.save(scope, same)
          return same
        }
        const upgrade =
          decision.severity < same.triage.severity ||
          (decision.dispatchNow && !same.triage.dispatchNow) ||
          (decision.scriptId === 'WATER_ELECTRICAL' && same.triage.scriptId !== 'WATER_ELECTRICAL')
        if (upgrade) {
          same.triage = decision
          await s.log(
            scope,
            same,
            'triage.upgraded',
            'Updated to ' + decision.severity + '. ' + decision.reasons.join(' '),
            'policy',
            decision,
          )
          if (same.state === 'DEFERRED_TO_MORNING' && decision.dispatchNow) {
            same.roundStarted = now
            same.consent = input.consent
            same.playTech = input.playTech ?? false
            same.sourceCall = input.sourceCall
            if (same.managerOnly) await this.escalate(scope, same)
            else {
              move(same, 'DISPATCHING')
              await this.nextOffer(scope, same)
            }
          }
        }
        if (same.managerReview) same.managerReview = await this.review(scope, same, same.managerReview.token)
        await s.save(scope, same)
        return same
      }
      const t: Ticket = {
        id: uid(),
        ref: (all[0]?.ref ?? 1041) + 1,
        created: now,
        updated: now,
        language: input.language,
        channel: input.channel,
        unit: input.unit || 'Unconfirmed',
        ...(input.residentName ? { residentName: input.residentName } : {}),
        reports: 1,
        consent: !p0 && input.consent,
        playTech: !p0 && !!input.playTech,
        managerOnly,
        triage: decision,
        state: 'TRIAGED',
        staff: sandbox.custom_staff?.length ? sandbox.custom_staff : roster.staff,
        ranking: [],
        attempts: [],
        pool: 'team',
        round: 0,
        roundStarted: now,
        sourceCall: input.sourceCall,
      }
      await s.save(scope, t)
      await s.log(
        scope,
        t,
        'report.opened',
        describeIssue(input.facts) + ' · ' + t.unit + ' · ' + roster.property,
        t.channel === 'voice' ? 'twilio' : 'participant',
      )
      await s.log(
        scope,
        t,
        'triage.decided',
        decision.severity + ' · ' + decision.reasons.join(' '),
        'policy',
        decision,
      )
      await s.log(scope, t, 'script.selected', decision.sayVerbatim[t.language], 'policy')
      if (p0) {
        // A new life-safety signal supersedes any maintenance offer for this location.
        for (const old of all.filter(
          (x) =>
            (x.unit === input.unit || x.relatedUnits?.includes(input.unit)) &&
            [
              'DISPATCHING',
              'EN_ROUTE',
              'ARRIVAL_CHECK',
              'ESCALATED_MANAGER',
              'MANAGER_HANDLING',
              'UNCOVERED',
            ].includes(x.state) &&
            x.triage.severity !== 'P0' &&
            (x.channel === 'voice') === (t.channel === 'voice'),
        )) {
          await this.stop(scope, old, 'Safety hold for ticket #' + t.ref)
          old.supersededBy = t.ref
          await s.save(scope, old)
        }
        move(t, 'SAFETY_ADVISED')
        t.pool = 'manager'
        await s.log(
          scope,
          t,
          'safety.hold',
          'Life safety locked. No technician dispatch. No emergency calls placed.',
          'policy',
        )
        await s.log(scope, t, 'safety.notice', 'On-call team notified to stay clear.', 'simulated')
        await this.nextOffer(scope, t)
      } else if (decision.dispatchNow) {
        await s.log(
          scope,
          t,
          'consent',
          t.consent ? 'Resident agreed to an AI callback.' : 'Resident callbacks off.',
          input.channel === 'voice' ? 'twilio' : 'participant',
          { callback: t.consent, technician: t.playTech },
        )
        if (hold)
          await s.log(
            scope,
            t,
            'safety.hold',
            'Manager review only. No clearance for ticket #' + hold.ref + '.',
            'policy',
          )
        if (managerOnly) await this.escalate(scope, t)
        else {
          move(t, 'DISPATCHING')
          await this.nextOffer(scope, t)
        }
      } else {
        move(t, 'DEFERRED_TO_MORNING')
        if (input.human)
          await s.log(scope, t, 'office.message', 'Resident requested a person. Follow up at 8 AM.', 'policy')
        await s.log(scope, t, 'deferred', 'Queued for 8 AM local time. No calls placed.', 'policy')
      }
      await s.save(scope, t)
      return t
    })
  }

  private async duties(scope: string, t: Ticket) {
    const now = this.store.clock()
    const tonight = shiftDay(now)
    const duty: Duties = {}
    const sandbox = await this.store.scope(scope)
    if (sandbox?.duty_overrides) {
      for (const [id, override] of Object.entries(sandbox.duty_overrides)) {
        if (override?.onShift !== undefined) duty[id] = { onShift: override.onShift }
      }
    }
    // Like their reports, live calls and demo nights never mix: one must not use up the other's team.
    const others = (await this.store.tickets(scope)).filter(
      (x) => x.id !== t.id && (x.channel === 'voice') === (t.channel === 'voice'),
    )
    for (const item of [...others, t]) {
      for (const a of item.attempts) {
        duty[a.staff.id] ??= {}
        const d = duty[a.staff.id]!
        const sameNight = shiftDay(a.at) === tonight
        if (active(item)?.id === a.id || (item.assignee === a.staff.id && holdsJob(item))) d.busy = true
        if (sameNight && a.status === 'OPT_OUT') d.optedOut = true
        // A guided night can be replayed, so it starts with a rested team every time.
        if (item.channel === 'guided') continue
        if (!['FAILED', 'NO_ANSWER', 'BUSY', 'MACHINE_DETECTED', 'SUPERSEDED'].includes(a.status)) {
          if (sameNight) d.tonight = (d.tonight ?? 0) + 1
          d.recent = (d.recent ?? 0) + 1
          d.last = Math.max(a.at, d.last ?? 0)
        }
      }
    }
    return duty
  }

  private async nextOffer(scope: string, t: Ticket) {
    const s = this.store
    if (active(t)) throw new Conflict('There is an active offer.')
    const now = s.clock()
    const ranking = rank(t.staff, await this.duties(scope, t), skillFor(t.triage.inputs), t.pool)
    t.ranking = ranking
    const tried = t.attempts.filter((a) => a.round === t.round)
    const candidate = ranking.find((c) => c.eligible && !tried.some((a) => a.staff.id === c.staff.id))
    const timedOut = t.pool === 'team' && now - t.roundStarted >= limits.maxDispatchMinutes * minute
    if (!candidate || timedOut) {
      if (t.pool !== 'manager') await this.escalate(scope, t)
      else await this.uncovered(scope, t)
      return
    }
    const staff = candidate.staff
    const onDevice =
      t.channel === 'voice' &&
      t.pool === 'team' &&
      (await s.listDevices(scope)).some((d) => d.staff === staff.id && isLive(d, now))
    const interactive =
      onDevice || (staff.id === 'jordan' && (t.channel === 'guided' || (t.channel === 'voice' && t.playTech)))
    const a: Attempt = {
      id: uid(),
      staff,
      status: 'RINGING',
      at: now,
      simulated: !interactive,
      reason: candidate.reason,
      round: t.round,
      pool: t.pool,
    }
    t.attempts.push(a)
    await s.log(scope, t, 'offer.queued', staff.name + ' · ' + a.reason, 'policy', ranking)
    if (interactive && t.channel === 'voice') await s.schedule(scope, t, 'dial', a.id, 1500)
    else await s.schedule(scope, t, 'step', a.id, interactive ? 950 : staff.id === 'alex' ? 3200 : 2250)
    await s.schedule(scope, t, 'timeout', a.id, (limits.ringSeconds + limits.decisionSeconds + 10) * 1000)
  }

  private async escalate(scope: string, t: Ticket) {
    move(t, 'ESCALATED_MANAGER')
    t.pool = 'manager'
    await this.store.log(scope, t, 'manager.escalated', this.managerBrief(t), 'policy')
    await this.nextOffer(scope, t)
  }

  private managerBrief(t: Ticket) {
    const attempts = t.attempts.filter((a) => a.round === t.round && a.pool !== 'manager')
    const prior = t.attempts.findLast(
      (a) => a.round < t.round && a.pool !== 'manager' && a.status === 'ACCEPTED',
    )
    return (
      'Ticket ' +
      t.ref +
      '. ' +
      describeIssue(t.triage.inputs) +
      ' at ' +
      roster.address +
      ', unit ' +
      t.unit +
      '. ' +
      (t.triage.inputs.water_near_electrical ? 'Water near electricity. ' : '') +
      (t.language === 'es' ? 'Resident speaks Spanish. ' : '') +
      (prior ? prior.staff.name + ' is no longer assigned. ' : '') +
      (attempts.length
        ? attempts
            .map((a) => a.staff.name.split(' ')[0] + ' ' + a.status.toLowerCase().replaceAll('_', ' '))
            .join(', ') + '.'
        : 'Manager review requested.')
    )
  }

  private async review(scope: string, t: Ticket, token: string) {
    const allowed = !t.managerOnly && t.triage.severity !== 'P0' && !t.triage.matchedRules.includes('R12')
    const vendor = allowed
      ? rank(t.staff, await this.duties(scope, t), skillFor(t.triage.inputs), 'vendor').find(
          (c) => c.eligible && !t.attempts.some((a) => a.round === t.round && a.staff.id === c.staff.id),
        )?.staff.name
      : undefined
    return {
      token,
      summary: this.managerBrief(t),
      vendor,
      retryMinutes: allowed && t.round < limits.retryLimit ? limits.retryMinutes : undefined,
    }
  }

  async manage(scope: string, id: string, token: string, decision: ManagerDecision) {
    const s = this.store
    return s.write(async () => {
      await s.lockScope(scope)
      const t = await s.ticket(scope, id)
      const review = t.managerReview
      if (
        t.state !== 'MANAGER_HANDLING' ||
        !review ||
        review.token !== token ||
        t.managerOnly ||
        t.triage.severity === 'P0'
      )
        throw new Conflict('Manager review is no longer available.')
      const current = await this.review(scope, t, token)
      const source = t.channel === 'voice' ? 'twilio' : 'participant'
      delete t.managerReview
      if (decision === 'VENDOR') {
        if (!review.vendor || current.vendor !== review.vendor)
          throw new Conflict('Vendor is no longer available.')
        await s.log(
          scope,
          t,
          'manager.vendor',
          'Manager approved ' + review.vendor + ' at the simulated after-hours rate.',
          source,
        )
        t.pool = 'vendor'
        move(t, 'DISPATCHING')
        await this.nextOffer(scope, t)
      } else {
        if (!review.retryMinutes || !current.retryMinutes) throw new Conflict('Retry limit reached.')
        await s.log(
          scope,
          t,
          'manager.retry',
          'Manager requested a new search in ' + limits.retryMinutes + ' minutes.',
          source,
        )
        await this.uncovered(scope, t)
      }
      await s.save(scope, t)
      return t
    })
  }

  private async uncovered(scope: string, t: Ticket) {
    move(t, 'UNCOVERED')
    await this.store.log(scope, t, 'uncovered', 'No confirmation. Human follow-up needed.', 'policy')
    await this.scheduleCallback(scope, t)
    if (t.round < limits.retryLimit) {
      await this.store.schedule(scope, t, 'retry', String(t.round), limits.retryMinutes * minute)
      await this.store.log(
        scope,
        t,
        'retry.queued',
        'Next search in ' + limits.retryMinutes + ' minutes.',
        'system',
      )
    }
  }

  async decide(scope: string, id: string, token: string, decision: Decision, eta?: number) {
    const s = this.store
    return s.write(async () => {
      await s.lockScope(scope)
      const t = await s.ticket(scope, id)
      const a = active(t)
      if (!a || a.id !== token) throw new Conflict('This offer has already closed.')
      if (eta != null && (!Number.isInteger(eta) || eta < 1 || eta > limits.maxEtaMinutes))
        throw new Conflict('Invalid ETA.')
      if (decision === 'VENDOR' || decision === 'RETRY') {
        if (t.state !== 'ESCALATED_MANAGER') throw new Conflict('Manager approval required.')
        a.status = 'ACCEPTED'
      } else a.status = decision
      a.ended = s.clock()
      await s.log(
        scope,
        t,
        'offer.' + decision.toLowerCase(),
        a.staff.name +
          ' · ' +
          decision.toLowerCase().replaceAll('_', ' ') +
          (eta ? ' · ' + eta + ' min' : ''),
        a.simulated ? 'simulated' : t.channel === 'voice' ? 'twilio' : 'participant',
      )
      if (a.status !== 'ACCEPTED') await this.nextOffer(scope, t)
      else if (t.pool === 'manager') {
        move(t, t.state === 'SAFETY_ADVISED' ? 'MANAGER_NOTIFIED' : 'MANAGER_HANDLING')
        if (t.state === 'MANAGER_HANDLING') t.managerReview = await this.review(scope, t, a.id)
        await s.log(
          scope,
          t,
          'manager.acknowledged',
          a.staff.name + ' acknowledged ticket #' + t.ref + '.',
          a.simulated ? 'simulated' : 'twilio',
        )
      } else {
        move(t, 'EN_ROUTE')
        t.assignee = a.staff.id
        t.accepted = s.clock()
        if (eta) t.eta = t.accepted + eta * minute
        await this.scheduleCallback(scope, t)
        await s.schedule(
          scope,
          t,
          'arrival',
          a.id,
          ((eta ?? limits.unknownEtaMinutes) + limits.arrivalBufferMinutes) * minute,
        )
      }
      await s.save(scope, t)
      if (decision === 'VENDOR' || decision === 'RETRY') return this.manage(scope, id, token, decision)
      return t
    })
  }

  private async scheduleCallback(scope: string, t: Ticket) {
    if (!t.consent || t.triage.severity === 'P0') return
    t.callback = 'pending'
    await this.store.schedule(scope, t, 'callback', String(t.round), t.channel === 'voice' ? 4500 : 1800)
    await this.store.log(scope, t, 'callback.queued', 'Callback queued for the resident.', 'policy')
  }

  private async stop(scope: string, t: Ticket, reason: string) {
    if (t.triage.severity === 'P0') throw new Conflict('A life-safety notice cannot be cancelled.')
    const a = active(t)
    if (a) {
      a.status = 'SUPERSEDED'
      a.ended = this.store.clock()
    }
    move(t, 'CANCELLED')
    delete t.managerReview
    await this.store.deleteTicketJobs(t.id)
    delete t.callback
    await this.store.log(scope, t, 'cancelled', reason, 'policy')
  }

  async action(
    scope: string,
    id: string,
    action: 'arrived' | 'late' | 'cancel' | 'resolve' | 'check' | 'withdraw',
  ) {
    const s = this.store
    return s.write(async () => {
      await s.lockScope(scope)
      const t = await s.ticket(scope, id)
      if (action === 'arrived') {
        move(t, 'ARRIVED')
        await s.log(scope, t, 'arrived', 'Arrival confirmed.', t.channel === 'voice' ? 'twilio' : 'participant')
        await s.deleteTicketJobs(id)
        if (t.callback === 'pending') delete t.callback
      } else if (action === 'resolve') {
        move(t, 'RESOLVED')
        delete t.managerReview
        await s.log(scope, t, 'resolved', 'Work complete.', 'participant')
      } else if (action === 'cancel') await this.stop(scope, t, 'Resident cancelled this request.')
      else if (action === 'check') {
        move(t, 'ARRIVAL_CHECK')
        await s.log(
          scope,
          t,
          'arrival.check',
          'Has the technician arrived?',
          t.channel === 'voice' ? 'system' : 'simulated',
        )
        if (t.channel === 'voice' && t.consent) await s.schedule(scope, t, 'check', String(t.round), 0)
        await s.schedule(scope, t, 'confirm', String(t.round), 2 * minute)
      } else {
        if (!['EN_ROUTE', 'ARRIVAL_CHECK'].includes(t.state)) throw new Conflict('No accepted job.')
        const prior = t.assignee
        t.staff = t.staff.filter((p) => p.id !== prior)
        delete t.assignee
        delete t.eta
        delete t.accepted
        delete t.callback
        if (action === 'withdraw')
          await s.log(
            scope,
            t,
            'offer.withdrawn',
            'Technician gave up the job. Looking for another technician.',
            'twilio',
          )
        else
          await s.log(
            scope,
            t,
            'arrival.missed',
            'Arrival unconfirmed. Manager alerted. Looking for another technician.',
            'simulated',
          )
        await this.retry(scope, t)
      }
      await s.save(scope, t)
      return t
    })
  }

  private async retry(scope: string, t: Ticket) {
    t.round++
    t.roundStarted = this.store.clock()
    const safety = t.triage.severity === 'P0'
    if (!safety && (t.managerOnly || t.triage.matchedRules.includes('R12'))) {
      await this.escalate(scope, t)
      return
    }
    t.pool = safety ? 'manager' : 'team'
    move(t, safety ? 'SAFETY_ADVISED' : 'DISPATCHING')
    await this.nextOffer(scope, t)
  }

  // The timer and every resulting state change commit together, including the next timer.
  async tick(): Promise<boolean> {
    const s = this.store
    let claimed: Job | undefined
    try {
      return await s.write(async () => {
        const job = await s.claimNext(['step', 'timeout', 'callback', 'arrival', 'retry', 'confirm'])
        if (!job) return false
        claimed = job
        if (!(await s.scope(job.scope))) return true
        await this.process(job)
        return true
      })
    } catch (error) {
      if (claimed) await s.defer(claimed).catch(() => {})
      throw error
    }
  }

  private async process({ scope, ticket, action, token }: Job) {
    const s = this.store
    const t = await s.ticket(scope, ticket)
    const a = active(t)
    if (action === 'step' && a?.id === token) {
      if (a.simulated) {
        const outcome = demoOutcome(t, a)
        await this.decide(
          scope,
          t.id,
          token,
          outcome,
          outcome === 'ACCEPTED' && a.pool !== 'manager' ? 35 : undefined,
        )
      } else {
        a.status = 'OFFERED'
        await s.log(scope, t, 'offer.presented', brief(t), 'simulated')
        a.deadline = await s.schedule(scope, t, 'timeout', token + ':offer', limits.decisionSeconds * 1000)
        await s.save(scope, t)
      }
    } else if (action === 'timeout' && a && a.id === token.split(':')[0])
      await this.decide(scope, t.id, a.id, 'TIMEOUT')
    else if (action === 'callback' && token === String(t.round) && t.callback === 'pending' && t.consent) {
      if (t.channel === 'voice') await s.schedule(scope, t, 'dial', 'callback:' + token, 0)
      else {
        t.callback = 'delivered'
        await s.log(scope, t, 'callback.delivered', updateText(t, s.clock()), 'simulated')
        await s.save(scope, t)
      }
    } else if (action === 'arrival' && t.state === 'EN_ROUTE' && t.attempts.at(-1)?.id === token)
      await this.action(scope, t.id, 'check')
    else if (action === 'confirm' && t.state === 'ARRIVAL_CHECK' && String(t.round) === token) {
      // Silence, voicemail, or no consent is not proof that a technician missed the job.
      await s.log(
        scope,
        t,
        'arrival.unconfirmed',
        'No arrival response. Manager review requested. Assignment retained.',
        'simulated',
      )
    } else if (action === 'retry' && t.state === 'UNCOVERED' && String(t.round) === token) {
      await this.retry(scope, t)
      await s.save(scope, t)
    }
  }
}
