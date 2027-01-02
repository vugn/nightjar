import type { Expects } from '../../../../packages/core/devices.ts'
import type { Snapshot } from '../../../../packages/core/snapshot.ts'
import { type Attempt, active } from '../../../../packages/dispatch/state.ts'
import { describeIssue, type Slot } from '../../../../packages/triage/facts.ts'

type Entry = Snapshot['tickets'][number]

export type Line = {
  id: string
  speaker: string
  text: string
  /** Which call this belongs to. Steps between calls have none. */
  call?: string
  /** A dispatch step such as a missed call, rather than something somebody said. */
  step?: boolean
  /** Words still arriving from the call. */
  streaming?: boolean
  /** Arrives as one finished sentence, so it is shown at speaking pace. */
  paced?: boolean
  expects?: Expects
}
export const isNora = (speaker: string) => speaker.startsWith('Nora')

type Said = { speaker?: string; leg?: string; expects?: Expects }

/** One step of the search for a technician, named after the event the dispatcher records. */
export function offerStep(what: string, who: string, eta?: string) {
  const name = first(who)
  const steps: Record<string, string> = {
    queued: 'Calling ' + name + '.',
    // Only managers accept without giving a time.
    accepted:
      name + (eta ? ' is coming, ' + eta.replace(' min', ' minutes') + ' out.' : ' takes it from here.'),
    declined: name + ' can’t make it.',
    no_answer: name + ' doesn’t pick up.',
    timeout: name + ' doesn’t pick up.',
    machine_detected: name + '’s voicemail picks up.',
    busy: name + ' is on another call.',
    hung_up: name + ' hangs up.',
    opt_out: name + ' asks not to be called again.',
  }
  return steps[what] ?? name + ' can’t be reached.'
}

/** Everything said and done on a call, in order: the live intake, every technician call and the callback. */
export function script(data: Snapshot, ticket?: Entry): Line[] {
  const saved: Line[] = []
  let inbound = false
  let calledBack = false
  for (const e of ticket ? data.events : []) {
    if (e.ticket !== ticket!.id) continue
    const step = (text: string) => saved.push({ id: 'e' + e.id, speaker: 'Nightjar', text, step: true })
    if (e.kind === 'transcript.line') {
      const d = (e.detail ?? {}) as Said
      const leg = d.leg ?? 'inbound'
      const speaker = d.speaker || 'Nora'
      inbound ||= leg === 'inbound'
      calledBack ||= leg === 'callback'
      saved.push({
        id: 'e' + e.id,
        speaker,
        text: e.text,
        call: leg,
        paced: leg !== 'inbound' && isNora(speaker),
        expects: d.expects,
      })
    } else if (e.kind === 'offer.withdrawn') step(e.text)
    else if (e.kind.startsWith('offer.') && e.kind !== 'offer.presented') {
      const [who = '', , eta] = e.text.split(' · ')
      step(offerStep(e.kind.slice(6), who, eta))
    } else if (e.kind === 'call.paused')
      step('Return call skipped: this session reached its demo call limit.')
    else if (e.kind === 'manager.escalated')
      step('No technician confirmed, so the on-call manager has the ticket.')
    else if (e.kind === 'callback.delivered' && !calledBack) {
      calledBack = true
      saved.push({ id: 'e' + e.id, speaker: 'Nora', text: e.text, call: 'callback', paced: true })
    }
  }
  if (!data.intake) return saved
  const keypad =
    data.calls.some((c) => c.leg === 'inbound' && c.ended === null && c.provider === 'ivr') ||
    ['consent', 'tech'].includes(data.intake.phase)
  const spoken = data.intake.transcript ?? []
  const live = spoken.map(
    (l, i): Line => ({
      id: 'l' + i + '-' + l.at,
      speaker: l.speaker,
      text: l.text,
      call: 'inbound',
      streaming: i === spoken.length - 1 && !keypad,
      paced: keypad && isNora(l.speaker),
    }),
  )
  return inbound ? [...saved, ...live] : [...live, ...saved]
}

const noticed: Partial<Record<Slot, string>> = {
  water_active: 'Still running',
  water_near_electrical: 'Close to electricity',
  water_spreading: 'Spreading',
  affects_other_units: 'Reaches other units',
  gas_smell: 'Smell of gas',
  smoke_or_fire: 'Smoke or fire',
  co_alarm_sounding: 'Carbon monoxide alarm',
  injury: 'Somebody is hurt',
  immediate_danger: 'In danger right now',
  sparks_or_burning_smell: 'Sparks or a burning smell',
  heat_out: 'Heating is out',
  vulnerable_occupants: 'Somebody vulnerable at home',
}
/** What Nora has understood so far, in the order people ask about it. */
export function heard({
  facts,
  unit,
  residentName,
  language,
}: NonNullable<Snapshot['intake']>): [string, string][] {
  const rows: [string, string][] = []
  if (Object.keys(facts).length) rows.push(['Problem', describeIssue(facts)])
  for (const [slot, label] of Object.entries(noticed))
    if (typeof facts[slot as Slot] === 'boolean') rows.push([label, facts[slot as Slot] ? 'Yes' : 'No'])
  if (facts.indoor_temp_f !== undefined) rows.push(['Indoors', facts.indoor_temp_f + '°F'])
  if (facts.outdoor_temp_f !== undefined) rows.push(['Outdoors', facts.outdoor_temp_f + '°F'])
  if (unit) rows.push(['Apartment', unit])
  if (residentName) rows.push(['Caller', residentName])
  if (language === 'es') rows.push(['Language', 'Spanish'])
  return rows
}

function first(name: string) {
  return name.split(' ')[0]!
}
export const lastCall = (ticket: Entry, staff: string) =>
  ticket.attempts.findLast((a) => a.staff.id === staff)

/** Said yes and still has the job. Technicians can give one back or not arrive, a manager owns what they take over. */
export const holds = (ticket: Entry, a?: Attempt) =>
  a?.status === 'ACCEPTED' && (a.pool === 'manager' || ticket.assignee === a.staff.id)

/** Why Nora didn't call someone, from the ranking the dispatcher saved with the ticket. */
export function skipped(ticket: Entry, staff: string) {
  const why = ticket.ranking.find((c) => c.staff.id === staff)?.reason ?? ''
  const skill = /Missing (\w+) skill/.exec(why)?.[1]
  if (skill) return 'No ' + skill.replace('hvac', 'HVAC') + ' skills'
  if (why.includes('Already on')) return 'On another job'
  return why.includes('Nightly limit') ? 'Called enough tonight' : ''
}

/** One attempt in plain words, from the point of view of someone watching the team. */
export function outcome(a: Attempt | undefined, ticket?: Entry): string {
  if (!a) return 'Standing by'
  if (a.status === 'RINGING') return 'Ringing'
  if (a.status === 'OFFERED') return a.answered || a.simulated ? 'Talking to Nora' : 'Ringing'
  if (a.status === 'ACCEPTED') {
    if (a.pool === 'manager') return 'Took it over'
    if (ticket && !holds(ticket, a)) return 'Didn’t make it'
    const minutes = ticket?.eta && ticket.accepted ? Math.round((ticket.eta - ticket.accepted) / 60000) : 0
    const coming = ticket && ['EN_ROUTE', 'ARRIVAL_CHECK'].includes(ticket.state)
    return minutes ? (coming ? 'Coming in ' : 'Took the job, ') + minutes + ' min' : 'Took the job'
  }
  const words: Partial<Record<Attempt['status'], string>> = {
    NO_ANSWER: 'No answer',
    TIMEOUT: 'No answer',
    DECLINED: 'Said no',
    MACHINE_DETECTED: 'Voicemail',
    BUSY: 'Line busy',
    OPT_OUT: 'Opted out of calls',
    SUPERSEDED: 'Not needed',
  }
  return words[a.status] ?? 'Call dropped'
}

/** What is happening right now, as one sentence a visitor understands without knowing the product. */
export function headline(data: Snapshot, ticket?: Entry): { title: string; note: string } {
  if (data.intake) {
    const who = data.intake.residentName
      ? first(data.intake.residentName)
      : data.intake.unit
        ? 'unit ' + data.intake.unit
        : 'the resident'
    return { title: 'Nora is on the phone with ' + who + '.', note: '' }
  }
  if (!ticket)
    return data.linked
      ? {
          title: 'Your call is on this screen.',
          note: 'Tell Nora what is wrong. Everything she hears and decides shows up here.',
        }
      : { title: 'Call Nora.', note: '' }
  const about =
    describeIssue(ticket.triage.inputs) +
    ' in ' +
    ticket.unit +
    '. ' +
    ticket.triage.severity +
    ', decided by rule ' +
    ticket.triage.matchedRules[0] +
    '.'
  const on = active(ticket)
  const who = ticket.staff.find((s) => s.id === ticket.assignee)
  const name = who ? first(who.name) : 'The technician'
  const minutes = ticket.eta && ticket.accepted ? Math.round((ticket.eta - ticket.accepted) / 60000) : 0
  switch (ticket.state) {
    case 'DISPATCHING':
    case 'TRIAGED':
      return {
        title: on
          ? outcome(on) === 'Ringing'
            ? 'Calling ' + first(on.staff.name) + '.'
            : first(on.staff.name) + ' picked up.'
          : 'Nora is finding someone.',
        note: about,
      }
    case 'EN_ROUTE':
      return { title: name + ' will be there in ' + (minutes || 'a few') + ' minutes.', note: about }
    case 'ARRIVAL_CHECK':
      return { title: 'Did ' + name + ' show up? Nora is checking.', note: about }
    case 'ARRIVED':
      return { title: name + ' is at the door.', note: about }
    case 'RESOLVED':
      return { title: name + ' finished the job.', note: about }
    case 'DEFERRED_TO_MORNING':
      return { title: 'This one can wait until 8 AM.', note: about + ' Nobody gets woken up.' }
    case 'SAFETY_ADVISED':
      return {
        title: 'Nora told the caller to get out and call 911.',
        note: about + ' No technician is sent into danger.',
      }
    case 'CANCELLED':
      return { title: 'The resident cancelled this report.', note: about }
    case 'UNCOVERED':
      return {
        title: 'Nobody could take it tonight.',
        note: about + ' It is the first line of the morning brief.',
      }
    default:
      return { title: 'No technician took it, so the manager has it.', note: about }
  }
}
