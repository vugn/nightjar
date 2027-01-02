// What the scene should show. Pages write to it, the renderer reads it, and nothing here loads three.js.
export const people = ['alex', 'priya', 'jordan'] as const
export type Person = (typeof people)[number]
export const isPerson = (id: string | undefined): id is Person =>
  (people as readonly string[]).includes(id ?? '')

export type Cast = 'idle' | 'off' | 'ringing' | 'talking' | 'missed' | 'declined' | 'going'
export type View = 'front' | 'records' | 'room' | 'city' | 'road' | 'tower' | 'arrival' | Person
export type SceneState = {
  view: View
  /** While scrolling, the view that follows and how far along we are. */
  next: View | null
  mix: number
  /** 0 is 2 AM, 1 is morning. */
  tod: number
  /** Where Nora is: resting, with the resident, or on the phone with someone. */
  nora: 'tower' | '3B' | Person
  talking: boolean
  /** Someone in 3B is awake and on the phone. */
  awake: boolean
  cast: Record<Person, Cast>
  drive: { who: Person; from: number; to: number } | null
  /** Apartments with an open record. */
  lit: readonly string[]
}

export const quiet: SceneState = {
  view: 'front',
  next: null,
  mix: 0,
  tod: 0,
  nora: 'tower',
  talking: false,
  awake: false,
  cast: { alex: 'idle', priya: 'idle', jordan: 'idle' },
  drive: null,
  lit: [],
}

let state = quiet
const listeners = new Set<() => void>()
export const getScene = () => state
export function setScene(patch: Partial<SceneState>) {
  state = { ...state, ...patch }
  for (const f of listeners) f()
}
export function onScene(f: () => void) {
  listeners.add(f)
  return () => void listeners.delete(f)
}

export type Anchor = Person | '3B' | 'van' | 'nora'
/** Elements that follow a point in the scene. The renderer moves them, so React never re-renders for motion. */
export const labels = new Map<Anchor, HTMLElement>()
