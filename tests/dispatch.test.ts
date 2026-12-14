import { afterEach, expect, it } from 'vitest'
import { rank, roster, shiftDay, type Duty } from '../packages/dispatch/roster.ts'
import { active, Conflict, move, transitions, type State, type Ticket } from '../packages/dispatch/state.ts'
import { minute, Dispatcher } from '../packages/core/dispatch.ts'
import { day } from '../packages/db/interface.ts'
import { PgStore } from '../packages/db/pg.ts'
import { createTestStore, setup, TEST_DB_URL } from './helpers.ts'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const fn of cleanups.splice(0)) await fn()
})

async function trackedSetup() {
  const ctx = await setup()
  cleanups.push(ctx.cleanup)
  return ctx
}

const exclusions: [Duty, string][] = [
  [{ busy: true }, 'Already'],
  [{ onShift: false }, 'Off shift'],
  [{ optedOut: true }, 'Opted'],
  [{ invalid: true }, 'Invalid'],
  [{ tonight: 2 }, 'limit'],
]
it.each(roster.staff.flatMap((p) => exclusions.map(([duty, reason]) => ({ p, duty, reason }))))(
  'filters $p.id for $reason',
  ({ p, duty, reason }) => {
    const result = rank([{ ...p, limit: 2 }], { [p.id]: duty }, 'plumbing')[0]!
    expect(result.eligible).toBe(false)
    expect(result.reason).toContain(reason)
  },
)
it.each(roster.staff.flatMap((p) => p.skills.map((skill) => ({ p, skill }))))(
  'never calls $p.id without consent for $skill',
  ({ p, skill }) => {
    expect(rank([{ ...p, consent: false }], {}, skill)[0]?.reason).toContain('consent')
  },
)
it.each(['plumbing', 'general', 'electrical', 'hvac', 'locksmith'] as const)(
  'reserves manager and vendor for escalation, %s',
  (skill) => {
    expect(
      rank(roster.staff, {}, skill)
        .filter((x) => x.eligible)
        .every((c) => ['primary', 'backup'].includes(c.staff.tier)),
    ).toBe(true)
    expect(
      rank(roster.staff, {}, skill, 'manager')
        .filter((x) => x.eligible)
        .map((x) => x.staff.id),
    ).toEqual(['dana', 'sam'])
  },
)
it.each([
  [1, 2, 5, 1, 'priya'],
  [5, 4, 1, 4, 'jordan'],
  [2, 2, 1, 2, 'priya'],
  [2, 2, 5, 4, 'jordan'],
  [0, 0, 0, 0, 'priya'],
] as const)('sorts wakeups %i,%i then last %i,%i → %s', (p, j, pl, jl, name) => {
  const result = rank(
    roster.staff,
    { alex: { recent: 40 }, priya: { recent: p, last: pl }, jordan: { recent: j, last: jl } },
    'plumbing',
  )
  expect(result[0]?.staff.id).toBe('alex')
  expect(result[1]?.staff.id).toBe(name)
})
it('keeps one night across midnight and daylight saving changes', () => {
  expect(shiftDay(Date.parse('2026-11-01T09:30:00Z'))).toBe('2026-10-31')
  expect(shiftDay(Date.parse('2026-11-01T08:30:00Z'))).toBe('2026-10-31')
})
const states = Object.keys(transitions) as State[]
it.each(states)('allows only declared transitions from %s', (state) => {
  for (const next of states) {
    const t = { state } as Ticket
    if ((transitions[state] as readonly State[]).includes(next)) {
      move(t, next)
      expect(t.state).toBe(next)
    } else expect(() => move(t, next)).toThrow(Conflict)
  }
})

it('dispatches serially, commits exactly one acceptance, calls back and checks arrival', async () => {
  const { open, advance, store, scope, dispatcher, ticket } = await trackedSetup()
  const { id } = await open()
  await advance(7000)
  const t = await ticket(id)
  expect(t.attempts.map((a) => a.status)).toEqual(['NO_ANSWER', 'DECLINED', 'OFFERED'])
  const respond = () => dispatcher.decide(scope, id, active(t)!.id, 'ACCEPTED', 35)
  expect((await respond()).callback).toBe('pending')
  await expect(respond()).rejects.toThrow(Conflict)
  await advance(2000)
  expect((await ticket(id)).callback).toBe('delivered')
  expect((await store.events(scope)).filter((e) => e.kind === 'callback.delivered')).toHaveLength(1)
  await advance(50 * minute)
  expect((await ticket(id)).state).toBe('ARRIVAL_CHECK')
  await dispatcher.action(scope, id, 'arrived')
  await advance(day)
  expect((await ticket(id)).state).toBe('ARRIVED')
})

it('isolates simultaneous offers, merges the same report and skips the active technician', async () => {
  const { open, store, scope } = await trackedSetup()
  const first = await open()
  expect((await open()).reports).toBe(2)
  const second = await open({ unit: '3C' })
  expect(await store.tickets(scope)).toHaveLength(2)
  expect(active(second)?.staff.id).not.toEqual(active(first)?.staff.id)
  expect(second.ranking.find((c) => c.staff.id === 'alex')?.reason).toContain('Already')
})

it('holds dispatch on a later P0 signal, including after dispatch was accepted', async () => {
  const { open, advance, ticket } = await trackedSetup()
  const { id } = await open({ channel: 'automatic' })
  await advance(8000)
  const p0 = await open({ facts: { category: 'gas_smell' } })
  await advance(minute)
  expect((await ticket(id)).state).toBe('CANCELLED')
  expect((await ticket(id)).callback).toBeUndefined()
  expect((await ticket(p0.id)).state).toBe('MANAGER_NOTIFIED')
  expect((await ticket(p0.id)).attempts.every((a) => a.pool === 'manager')).toBe(true)
})

it.each(['uncovered', 'escalation', 'automatic'] as const)(
  'handles %s without breaking consent',
  async (channel) => {
    const { open, advance, ticket } = await trackedSetup()
    const { id } = await open({ channel, consent: false })
    await advance(30_000)
    expect((await ticket(id)).state).toBe(
      { uncovered: 'UNCOVERED', escalation: 'MANAGER_HANDLING', automatic: 'EN_ROUTE' }[channel],
    )
    expect((await ticket(id)).callback).toBeUndefined()
  },
)

it('preserves timers across a restart and rejects a stale acceptance from a second connection', async () => {
  const { store, schema, scope, open } = await trackedSetup()
  const { id } = await open()
  let now = store.clock()
  await store.close()
  const a = new PgStore(TEST_DB_URL, { clock: () => now, schema })
  const b = new PgStore(TEST_DB_URL, { clock: () => now, schema })
  cleanups.push(async () => {
    await b.close()
    await a.close()
  })
  const desk = new Dispatcher(a)
  now += 3400
  await desk.tick()
  const offer = active(await b.ticket(scope, id))!
  expect(offer.staff.id).toBe('priya')
  await desk.decide(scope, id, offer.id, 'ACCEPTED', 25)
  await expect(new Dispatcher(b).decide(scope, id, offer.id, 'ACCEPTED', 20)).rejects.toThrow(Conflict)
  expect((await b.ticket(scope, id)).eta).toBe(now + 25 * minute)
})

it('expires data including receipts, with no partial deletion of audit history', async () => {
  const { open, advance, store, scope } = await trackedSetup()
  await open()
  await expect(store.pool.query('DELETE FROM events')).rejects.toThrow()
  await expect(store.pool.query("UPDATE events SET text='tampered'")).rejects.toThrow()
  await advance(day)
  await store.purge()
  expect(await store.events(scope)).toEqual([])
  expect(await store.tickets(scope)).toEqual([])
})

it('binds a vendor approval to the acknowledged escalation and rechecks availability', async () => {
  const { open, ticket, dispatcher, advance, scope, store } = await trackedSetup()
  const a = await open({ channel: 'escalation' }),
    b = await open({ channel: 'escalation', unit: '2B' })
  await advance(20000)
  const first = (await ticket(a.id)).managerReview!,
    second = (await ticket(b.id)).managerReview!
  expect(first.summary).toContain('Water near electricity')
  expect(first.vendor).toBe('Acme Plumbing')
  expect(second.vendor).toBe('Acme Plumbing')
  const approve = (id: string, token: string) => dispatcher.manage(scope, id, token, 'VENDOR')
  await expect(approve(a.id, second.token)).rejects.toThrow(Conflict)
  await approve(a.id, first.token)
  await expect(approve(a.id, first.token)).rejects.toThrow(Conflict)
  await expect(approve(b.id, second.token)).rejects.toThrow(Conflict)
  await advance(5000)
  expect(await ticket(a.id)).toMatchObject({ assignee: 'acme', callback: 'delivered' })
  expect((await ticket(b.id)).state).toBe('MANAGER_HANDLING')
  expect((await store.events(scope)).filter((e) => e.kind === 'manager.vendor')).toHaveLength(1)
})

it('requires a new manager decision after a delayed retry', async () => {
  const { open, ticket, dispatcher, advance, scope } = await trackedSetup()
  const { id } = await open({ channel: 'escalation', consent: false })
  await advance(15000)
  const first = (await ticket(id)).managerReview!
  await dispatcher.manage(scope, id, first.token, 'RETRY')
  await advance(15 * minute - 1)
  expect((await ticket(id)).round).toBe(0)
  await advance(18000)
  expect((await ticket(id)).round).toBe(1)
  expect((await ticket(id)).managerReview?.token).toBeTruthy()
  await expect(dispatcher.manage(scope, id, first.token, 'VENDOR')).rejects.toThrow(Conflict)
  expect((await ticket(id)).callback).toBeUndefined()
})

it('holds later work at a location under P0 and voids pending manager approvals', async () => {
  const { open, ticket, dispatcher, advance, scope } = await trackedSetup()
  const first = await open({ channel: 'escalation' })
  await advance(14000)
  const token = (await ticket(first.id)).managerReview!.token
  await open({ facts: { category: 'gas_smell' } })
  expect((await ticket(first.id)).state).toBe('CANCELLED')
  await expect(dispatcher.manage(scope, first.id, token, 'VENDOR')).rejects.toThrow(Conflict)
  const follow = await open({ channel: 'automatic' })
  await advance(12000)
  const t = await ticket(follow.id)
  expect(t.managerOnly).toBe(true)
  expect(t.attempts.every((a) => a.pool === 'manager')).toBe(true)
  expect(t.managerReview?.vendor).toBeUndefined()
  expect((await open({ channel: 'voice' })).pool).toBe('team')
})

it('retains manager-only routing on every unattended outage retry', async () => {
  const { open, ticket, advance } = await trackedSetup()
  const { id } = await open({
    channel: 'uncovered',
    facts: { category: 'power_out', power_scope: 'building', sparks_or_burning_smell: false },
  })
  await advance(120 * minute)
  expect((await ticket(id)).attempts.every((a) => a.pool === 'manager')).toBe(true)
  expect((await ticket(id)).state).toBe('UNCOVERED')
})

it('stops an assignment when a linked neighbor is under a safety hold', async () => {
  const { open, advance, ticket } = await trackedSetup()
  await open({ unit: '2B', facts: { category: 'gas_smell' } })
  const leak = await open({ channel: 'automatic' })
  await advance(10000)
  expect((await ticket(leak.id)).state).toBe('EN_ROUTE')
  const linked = await open({
    unit: '2B',
    linkedLeak: leak.id,
    facts: { ...leak.triage.inputs, affects_other_units: true },
  })
  expect(linked.state).toBe('CANCELLED')
  await advance(90 * minute)
  expect((await ticket(leak.id)).state).toBe('CANCELLED')
})

it('claims distinct jobs concurrently across two workers without duplicate processing', async () => {
  let now = Date.UTC(2026, 11, 14, 10, 13)
  const first = await createTestStore(() => now)
  cleanups.push(first.cleanup)
  const secondStore = new PgStore(TEST_DB_URL, { clock: () => now, schema: first.schema })
  cleanups.push(() => secondStore.close())
  const deskA = new Dispatcher(first.store)
  const deskB = new Dispatcher(secondStore)
  const s1 = await first.store.create()
  const s2 = await first.store.create()
  const t1 = await deskA.report(s1, {
    facts: { category: 'water', water_active: true, water_source: 'ceiling', water_near_electrical: true },
    unit: '3B',
    channel: 'automatic',
    language: 'en',
    consent: true,
  })
  const t2 = await deskB.report(s2, {
    facts: { category: 'water', water_active: true, water_source: 'ceiling', water_near_electrical: true },
    unit: '2B',
    channel: 'automatic',
    language: 'en',
    consent: true,
  })
  now += 4000
  const [ranA, ranB] = await Promise.all([deskA.tick(), deskB.tick()])
  expect(ranA && ranB).toBe(true)
  expect((await first.store.ticket(s1, t1.id)).attempts).toHaveLength(2)
  expect((await secondStore.ticket(s2, t2.id)).attempts).toHaveLength(2)
})
