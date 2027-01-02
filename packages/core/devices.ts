import { type Device, uid } from '../db/interface.ts'
import { roster } from '../dispatch/roster.ts'
import { active, Conflict, type Ticket } from '../dispatch/state.ts'
import { describeIssue } from '../triage/facts.ts'
import type { Calls } from './calls.ts'
import { digest } from './security.ts'

// A phone that stops checking in is treated as gone and its role goes back to the simulation.
const awayAfter = 25_000
export const isLive = (d: Device, now: number) => !!d.target && now - d.seen < awayAfter

/** What the technician is being asked on the call right now, so a screen can offer the matching buttons. */
export type Expects = 'decision' | 'eta' | 'confirm'
type Line = { speaker: string; text: string; at: number; expects?: Expects }

const secret = (calls: Calls, key: string) => digest(calls.env.TWILIO_AUTH_TOKEN, 'device:' + key)
export const findDevice = (calls: Calls, key: string) => calls.store.findDevice(secret(calls, key))

// The key opens one role in one session. It never reveals the session itself.
export async function inviteDevice(calls: Calls, scope: string, staff: string) {
  const s = calls.store
  return s.write(async () => {
    await s.lockScope(scope)
    const row = await s.scope(scope)
    if (!row) throw new Conflict('Session expired.')
    const person = (row.custom_staff ?? roster.staff).find((p) => p.id === staff)
    if (person?.tier !== 'primary' && person?.tier !== 'backup')
      throw new Conflict('Choose someone from the on-call team.')
    const key = uid()
    await s.inviteDevice(scope, staff, secret(calls, key))
    return key
  })
}

// Only calls this device really answered or is being offered. Simulated work never shows up here.
function ownTicket(tickets: Ticket[], staff: string) {
  const last = (t: Ticket) => t.attempts.findLast((a) => a.staff.id === staff && !a.simulated)
  return (
    tickets.find((t) => t.channel === 'voice' && active(t)?.id === (last(t)?.id ?? '')) ??
    tickets.find(
      (t) =>
        t.channel === 'voice' &&
        t.assignee === staff &&
        last(t)?.status === 'ACCEPTED' &&
        ['EN_ROUTE', 'ARRIVAL_CHECK', 'ARRIVED'].includes(t.state),
    )
  )
}

export async function deviceView(calls: Calls, device: Device) {
  const s = calls.store
  const row = await s.scope(device.scope)
  const person = (row?.custom_staff ?? roster.staff).find((p) => p.id === device.staff)
  if (!row || !person) return
  const tickets = await s.tickets(device.scope)
  const own = ownTicket(tickets, device.staff)
  const searching = tickets.find((t) => t.channel === 'voice' && t.state === 'DISPATCHING')
  const attempt = own?.attempts.findLast((a) => a.staff.id === device.staff)
  const offered = !!own && active(own)?.id === attempt?.id
  const lines: Line[] = []
  if (offered)
    for (const e of await s.events(device.scope)) {
      const d = e.detail as { speaker?: string; leg?: string; expects?: Expects } | undefined
      if (e.ticket === own.id && e.kind === 'transcript.line' && d?.leg === 'tech' && e.at >= attempt!.at)
        lines.push({ speaker: d.speaker ?? 'Nora', text: e.text, at: e.at, expects: d.expects })
    }
  return {
    staff: { id: person.id, name: person.name, tier: person.tier },
    property: roster.property,
    address: roster.address,
    phase: own ? (offered ? ('offer' as const) : ('job' as const)) : ('standby' as const),
    calling: (searching && active(searching)?.staff.name.split(' ')[0]) ?? null,
    job: own
      ? {
          ref: own.ref,
          unit: own.unit,
          issue: describeIssue(own.triage.inputs),
          resident: own.residentName ?? null,
          state: own.state,
          accepted: own.accepted ?? null,
          eta: own.eta ?? null,
        }
      : null,
    lines,
  }
}
export type DeviceView = NonNullable<Awaited<ReturnType<typeof deviceView>>>

export async function deviceAction(calls: Calls, device: Device, action: 'decline' | 'arrived' | 'withdraw') {
  const { store: s, desk } = calls
  return s.write(async () => {
    await s.lockScope(device.scope)
    const t = ownTicket(await s.tickets(device.scope), device.staff)
    const offer = t && active(t)
    if (action === 'decline') {
      if (!t || !offer || offer.staff.id !== device.staff)
        throw new Conflict('This offer has already closed.')
      await desk.decide(device.scope, t.id, offer.id, 'DECLINED')
    } else {
      if (!t || t.assignee !== device.staff) throw new Conflict('You have no open job.')
      await desk.action(device.scope, t.id, action)
    }
  })
}
