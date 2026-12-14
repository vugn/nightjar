import { describeIssue } from '../triage/facts.ts'
import { triage } from '../triage/index.ts'
import { roster } from '../dispatch/roster.ts'
import type { Ticket, State } from '../dispatch/state.ts'

const next: Record<State, string> = {
  TRIAGED: 'Review the report.',
  SAFETY_ADVISED: 'Safety hold. Manager response pending.',
  MANAGER_NOTIFIED: 'Safety hold. Simulated manager acknowledged. Clearance unverified.',
  DISPATCHING: 'Waiting for a technician.',
  EN_ROUTE: 'Check arrival.',
  ESCALATED_MANAGER: 'Awaiting manager response.',
  MANAGER_HANDLING: 'Simulated manager is handling this.',
  DEFERRED_TO_MORNING: 'Office follow-up at 8 AM.',
  UNCOVERED: 'Uncovered. Contact the manager.',
  ARRIVAL_CHECK: 'Arrival unconfirmed. Check with the resident.',
  ARRIVED: 'On site. Confirm completion.',
  RESOLVED: 'Resolved.',
  CANCELLED: 'Cancelled.',
}

const date = new Intl.DateTimeFormat('en-US', {
  timeZone: roster.timezone,
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZoneName: 'short',
})

export function handoff(tickets: Ticket[]) {
  const sorted = tickets
    .slice()
    .sort((a, b) => a.triage.severity.localeCompare(b.triage.severity) || a.created - b.created)
  const count = (state: State) => tickets.filter((t) => t.state === state).length
  const p0 = tickets.filter((t) => t.triage.severity === 'P0').length
  const summary =
    tickets.length +
    ' ticket' +
    (tickets.length === 1 ? '' : 's') +
    ' in this session. ' +
    p0 +
    ' life safety, ' +
    count('UNCOVERED') +
    ' uncovered, ' +
    count('DEFERRED_TO_MORNING') +
    ' for the office.'
  const lines = sorted.map((t) => {
    const assignee = t.staff.find((member) => member.id === t.assignee)
    const eta =
      t.eta && ['EN_ROUTE', 'ARRIVAL_CHECK'].includes(t.state) ? ' ETA ' + date.format(t.eta) + '.' : ''
    const unit = t.unit === 'Unconfirmed' ? 'Location unconfirmed' : 'Unit ' + t.unit
    return (
      '#' +
      t.ref +
      ' · ' +
      t.triage.severity +
      ' · ' +
      unit +
      ' · ' +
      describeIssue(t.triage.inputs) +
      '. ' +
      next[t.state] +
      (assignee ? ' Assigned to ' + assignee.name + '.' : '') +
      eta +
      (t.reports > 1 ? ' ' + t.reports + ' linked reports.' : '') +
      (t.triage.needsHumanReview ? ' Human review required.' : '') +
      (t.callback === 'missed' || t.callback === 'paused' ? ' Resident update incomplete.' : '')
    )
  })
  return { summary, lines, sorted }
}

// Emit only fields from a public ticket allowlist. No free-text caller input, routing identifiers or phone numbers.
export function downloadBrief(tickets: Ticket[], now: number) {
  const { summary, lines, sorted } = handoff(tickets)
  return [
    'Nightjar / ' + roster.property + ' / Morning brief',
    date.format(now),
    'Fictional demo. All staff roles are simulated or played by the tester.',
    '',
    summary,
    '',
    ...sorted.flatMap((t, i) => [
      lines[i],
      'Opened ' +
        date.format(t.created) +
        ' · ' +
        (t.channel === 'voice' ? 'Twilio' : 'Simulation') +
        ' · ' +
        t.triage.matchedRules.join(', ') +
        ' · Policy ' +
        t.triage.ruleVersion,
      '',
    ]),
  ].join('\n')
}

export function replay(t: Ticket) {
  try {
    const result = triage(t.triage.inputs, t.triage.unanswered)
    const equal =
      result.severity === t.triage.severity &&
      result.scriptId === t.triage.scriptId &&
      result.dispatchNow === t.triage.dispatchNow &&
      result.matchedRules.join() === t.triage.matchedRules.join() &&
      result.sayVerbatim[t.language] === t.triage.sayVerbatim[t.language] &&
      result.needsHumanReview === t.triage.needsHumanReview
    return { equal, version: result.ruleVersion, severity: result.severity }
  } catch {
    return null
  }
}
