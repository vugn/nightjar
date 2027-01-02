import { active, type Ticket } from '../../../../packages/dispatch/state.ts'
import { type Cast, isPerson, type Person, people, type SceneState, type View } from './store.ts'

const open = [
  'DISPATCHING',
  'EN_ROUTE',
  'ARRIVAL_CHECK',
  'MANAGER_NOTIFIED',
  'ESCALATED_MANAGER',
  'MANAGER_HANDLING',
]

type Shown = Omit<Ticket, 'sourceCall'>

/** What each technician's house shows, from the calls that were really made. */
export function castOf(t: Shown | undefined, off: readonly string[] = []) {
  const cast = Object.fromEntries(people.map((p) => [p, off.includes(p) ? 'off' : 'idle'])) as Record<
    Person,
    Cast
  >
  for (const a of t?.attempts ?? []) {
    if (!isPerson(a.staff.id)) continue
    cast[a.staff.id] =
      a.status === 'RINGING' || (a.status === 'OFFERED' && !a.answered && !a.simulated)
        ? 'ringing'
        : a.status === 'OFFERED'
          ? 'talking'
          : a.status === 'ACCEPTED'
            ? t!.assignee === a.staff.id
              ? 'going'
              : 'idle'
            : a.status === 'DECLINED'
              ? 'declined'
              : a.status === 'SUPERSEDED'
                ? 'idle'
                : 'missed'
  }
  return cast
}

/** Turns the state of a call into what the scene shows, so nothing out there moves without a reason in here. */
export function direct(input: {
  ticket?: Shown
  /** The report is still being taken. */
  intake?: { unit?: string } | null
  /** Nora is giving the resident the news. */
  telling?: boolean
  /** The camera has watched the last change from above for long enough. */
  settled?: boolean
  off?: readonly string[]
}): Partial<SceneState> {
  const { ticket: t, intake, telling, settled, off } = input
  const unit = intake ? intake.unit : t?.unit
  // Only 3B is furnished. Any other apartment is shown from the street, with its window lit.
  const home = !unit || unit === '3B' || unit === 'Unconfirmed'
  const here: View = home ? 'room' : 'records'
  const base = {
    cast: castOf(t, off),
    awake: home && (!!intake || !!telling || (!!t && open.includes(t.state))),
    lit: unit && !home ? [unit] : [],
    drive: null,
  }
  if (intake) return { ...base, view: here, nora: '3B', talking: true }
  if (!t) return { ...base, view: 'front', nora: 'tower' }
  const moving = { ...base, drive: drive(t) }
  const on = active(t)
  if (on && isPerson(on.staff.id))
    return {
      ...base,
      view: settled ? on.staff.id : 'city',
      nora: on.staff.id,
      talking: base.cast[on.staff.id] === 'talking',
    }
  if (telling && settled) return { ...moving, view: here, nora: '3B', talking: true }
  if (t.state === 'EN_ROUTE') return { ...moving, view: moving.drive ? 'road' : 'city', nora: 'tower' }
  if (['ARRIVAL_CHECK', 'ARRIVED', 'RESOLVED'].includes(t.state))
    return { ...moving, view: 'arrival', nora: 'tower' }
  return { ...base, view: open.includes(t.state) ? 'city' : 'front', nora: 'tower' }
}

function drive(t: Shown): SceneState['drive'] {
  if (!t.accepted || !t.eta || !isPerson(t.assignee)) return null
  const there = t.state === 'ARRIVED' || t.state === 'RESOLVED'
  return { who: t.assignee, from: t.accepted, to: there ? t.accepted + 1 : t.eta }
}
