import { active, type Ticket } from '../dispatch/state.ts'
import { roster, type Staff } from '../dispatch/roster.ts'
import type { DutyOverride, Store } from '../db/interface.ts'
import type { Intake } from './intake.ts'
import { handoff } from './brief.ts'
import { isLive } from './devices.ts'

export async function snapshot(s: Store, scope: string) {
  const [tickets, events, row, calls, inProgressData, linked, devices] = await Promise.all([
    s.tickets(scope).then((list) => list.map(({ sourceCall: _, ...t }) => t)),
    s.events(scope),
    s.scope(scope),
    s.listCallsForSnapshot(scope),
    s.getActiveInboundData(scope),
    s.hasLinkedPhone(scope),
    s.listDevices(scope),
  ])
  const draft = (row?.draft as Intake | null) ?? null
  const { summary: brief, lines } = handoff(tickets)
  return {
    tickets,
    events,
    calls,
    draft,
    linked,
    brief,
    lines,
    expires: row?.expires ?? 0,
    intake: (inProgressData as Intake | null) ?? null,
    summary: summary(tickets),
    staff: (row?.custom_staff as Staff[] | null) ?? roster.staff,
    dutyOverrides: (row?.duty_overrides as Record<string, DutyOverride> | null) ?? {},
    devices: devices.map((d) => ({ staff: d.staff, joined: !!d.target, live: isLive(d, s.clock()) })),
  }
}

export type Snapshot = Awaited<ReturnType<typeof snapshot>>

export function summary(tickets: Ticket[]) {
  const emergencies = tickets.filter((t) => t.triage.severity === 'P1')
  return {
    avoided: tickets.filter((t) => t.state === 'DEFERRED_TO_MORNING' && !t.attempts.length).length,
    covered: emergencies.filter((t) => t.accepted).length,
    emergencies: emergencies.length,
    managers: tickets.filter((t) => t.attempts.some((a) => a.pool === 'manager')).length,
    pending: tickets.filter((t) => active(t)).length,
  }
}
