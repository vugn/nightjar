import { randomBytes } from 'node:crypto'
import { limits } from '../packages/triage/index.ts'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { NextRequest } from 'next/server'
import { environment } from '../packages/core/env.ts'
import { bareReply, extract, initial, turn } from '../packages/core/intake.ts'
import { snapshot } from '../packages/core/snapshot.ts'
import { day, uid } from '../packages/db/interface.ts'
import { PgEventHub } from '../packages/db/pg.ts'
import { Conflict, active } from '../packages/dispatch/state.ts'
import { fixtures, evaluate } from '../packages/simulator/eval.ts'
import { createWorker } from '../apps/worker/src/worker.ts'
import { createTestStore, leak, setup, TEST_DB_URL } from './helpers.ts'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const fn of cleanups.splice(0)) await fn()
})

async function trackedSetup() {
  const ctx = await setup()
  cleanups.push(ctx.cleanup)
  return ctx
}

const webSchema = 'web_test_' + randomBytes(6).toString('hex')
let webRuntime: Awaited<ReturnType<typeof import('../apps/web/src/lib/runtime.ts').getRuntime>>
let sessionRoute: typeof import('../apps/web/src/app/api/session/route.ts')
let commandRoute: typeof import('../apps/web/src/app/api/command/route.ts')
let briefRoute: typeof import('../apps/web/src/app/api/brief/route.ts')
let replayRoute: typeof import('../apps/web/src/app/api/replay/[id]/route.ts')
let eventsRoute: typeof import('../apps/web/src/app/api/events/route.ts')
let browserRoute: typeof import('../apps/web/src/app/api/browser/route.ts')
let healthRoute: typeof import('../apps/web/src/app/health/route.ts')
let devicesRoute: typeof import('../apps/web/src/app/api/devices/route.ts')
let joinRoute: typeof import('../apps/web/src/app/api/join/[key]/route.ts')
let rosterRoute: typeof import('../apps/web/src/app/api/roster/route.ts')

beforeAll(async () => {
  process.env.DATABASE_URL = TEST_DB_URL
  process.env.NIGHTJAR_PG_SCHEMA = webSchema
  process.env.VOICE_MODE = 'off'
  process.env.REQUIRE_WORKER_HEARTBEAT = 'false'
  const rtMod = await import('../apps/web/src/lib/runtime.ts')
  webRuntime = await rtMod.getRuntime()
  sessionRoute = await import('../apps/web/src/app/api/session/route.ts')
  commandRoute = await import('../apps/web/src/app/api/command/route.ts')
  briefRoute = await import('../apps/web/src/app/api/brief/route.ts')
  replayRoute = await import('../apps/web/src/app/api/replay/[id]/route.ts')
  eventsRoute = await import('../apps/web/src/app/api/events/route.ts')
  browserRoute = await import('../apps/web/src/app/api/browser/route.ts')
  healthRoute = await import('../apps/web/src/app/health/route.ts')
  devicesRoute = await import('../apps/web/src/app/api/devices/route.ts')
  joinRoute = await import('../apps/web/src/app/api/join/[key]/route.ts')
  rosterRoute = await import('../apps/web/src/app/api/roster/route.ts')
})

afterAll(async () => {
  if (webRuntime) {
    await webRuntime.hub.close()
    await webRuntime.store.dropSchema().catch(() => {})
    await webRuntime.store.close()
  }
})

it.each(fixtures)('enforces conversation contract for $label', async (f) =>
  expect((await evaluate(f)).pass).toBe(true),
)

it('retains the more dangerous signal across model and local extraction', () => {
  const result = turn(
    initial(),
    'water is leaking',
    { callback: false, technician: false },
    { facts: { category: 'gas_smell' } },
  )
  expect(result.phase).toBe('done')
  expect(result.reply).toContain('911')
})

it('keeps an explicit electrical warning over a negative reply and a negative model guess', () => {
  const access = { callback: true, technician: true }
  const outage = turn(initial(), 'No power in the building.', access)
  expect(outage.asked).toBe('sparks_or_burning_smell')
  const result = turn(outage, 'No sparks, but I smell burning.', access, {
    facts: { sparks_or_burning_smell: false },
  })
  expect(result).toMatchObject({
    phase: 'done',
    facts: { sparks_or_burning_smell: true },
    consent: false,
    tech: false,
  })
})

it('catches a spoken emergency without mistaking a denial for one', () => {
  const ends = (text: string, state = initial()) =>
    turn(state, text, { callback: true, technician: true }).phase === 'done'
  for (const text of [
    'He is not breathing.',
    'My husband was electrocuted.',
    'There is a burning odor in the kitchen.',
    'Someone is trying to break into my apartment.',
    'No puede respirar.',
    'Está inconsciente.',
    'Not hurt but unconscious',
    'I don’t see anything smoke is everywhere',
    'No a fire is in the kitchen',
  ])
    expect(ends(text), text).toBe(true)
  for (const text of [
    'Nobody is hurt, water is leaking.',
    'No one got hurt, just a leak.',
    'Nadie está herido, hay una fuga de agua.',
    'I don’t smell any gas.',
    'The key broke in the lock.',
  ])
    expect(ends(text), text).toBe(false)
  const outage = turn(initial(), 'No power in my unit.', { callback: true, technician: true })
  expect(outage.asked).toBe('sparks_or_burning_smell')
  for (const text of ['No, I don’t see any sparks', 'No, I don’t smell anything burning', 'No sparks'])
    expect(ends(text, outage), text).toBe(false)
})

it('reads a spoken unit but not a time or an ordinary word', () => {
  for (const [text, unit] of [
    ['It’s 2 a.m. and water is coming into 3B', '3B'],
    ['three bee', '3B'],
    ['unit one A please', '1A'],
    ['3-c', '3C'],
    ['It’s 2 a.m. and my sink is leaking', undefined],
    ['yes, that is the one I told you about', undefined],
    ['de dos a tres horas', undefined],
  ] as const)
    expect(extract(text, initial()).unit, text).toBe(unit)
})

it('treats only a plain yes, no or unit as a bare reply', () => {
  for (const text of ['Yes, please.', 'No, it’s not.', 'I’m in 3 B', 'Sí, gracias']) expect(bareReply(text), text).toBe(true)
  for (const text of ['He is not okay', 'No, he has a knife', 'Yes and smoke']) expect(bareReply(text), text).toBe(false)
})

it('requires an explicit link before merging a different unit and tracks a later hazard', async () => {
  const { dispatcher, open, advance, scope, ticket } = await trackedSetup()
  const first = await open()
  const second = await dispatcher.report(scope, {
    ...leak,
    unit: '2B',
    linkedLeak: first.id,
    facts: { ...leak.facts, affects_other_units: true },
  })
  expect(second.id).toBe(first.id)
  expect(second.relatedUnits).toEqual(['2B'])
  expect(second.attempts).toHaveLength(1)
  await advance(7000)
  const hazard = await open({ unit: '2B', facts: { category: 'co_alarm' } })
  expect((await ticket(first.id)).state).toBe('CANCELLED')
  await expect(dispatcher.action(scope, hazard.id, 'cancel')).rejects.toThrow(Conflict)
})

it('keeps a pipe leak and a distinct ceiling leak separate at one address', async () => {
  const { open } = await trackedSetup()
  const a = await open()
  const b = await open({ facts: { ...leak.facts, water_source: 'pipe' } })
  expect(a.id).not.toBe(b.id)
})

it('promotes a worsening report and dispatches exactly once', async () => {
  const { open, ticket } = await trackedSetup()
  const { id } = await open({ facts: { category: 'water', water_active: false } })
  expect((await ticket(id)).state).toBe('DEFERRED_TO_MORNING')
  expect((await open()).id).toBe(id)
  expect((await open()).attempts).toHaveLength(1)
  expect((await ticket(id)).state).toBe('DISPATCHING')
})

it('does not retry forever when both managers are unreachable', async () => {
  const { open, advance, ticket, store } = await trackedSetup()
  const { id } = await open({ channel: 'uncovered' })
  await advance(day / 2)
  expect((await ticket(id)).state).toBe('UNCOVERED')
  expect((await ticket(id)).round).toBe(4)
  expect((await store.pool.query('SELECT count(*)::int AS n FROM jobs')).rows[0]).toEqual({ n: 0 })
})

it('requires a manager to authorize an external vendor', async () => {
  const { open, dispatcher, scope, ticket, advance } = await trackedSetup()
  const t = await open({ channel: 'escalation' })
  await expect(dispatcher.decide(scope, t.id, active(t)!.id, 'VENDOR')).rejects.toThrow(Conflict)
  await advance(8000)
  const manager = active(await ticket(t.id))!
  expect(manager.pool).toBe('manager')
  const next = await dispatcher.decide(scope, t.id, manager.id, 'VENDOR')
  expect(active(next)?.pool).toBe('vendor')
  await advance(3000)
  expect((await ticket(t.id)).assignee).toBe('acme')
})

it('excludes the missing worker on redispatch', async () => {
  const { open, dispatcher, scope, ticket, advance } = await trackedSetup()
  const { id } = await open({ channel: 'automatic' })
  await advance(12000)
  await dispatcher.action(scope, id, 'check')
  await dispatcher.action(scope, id, 'late')
  await advance(30000)
  const result = await ticket(id)
  expect(result.state).toBe('MANAGER_HANDLING')
  expect(result.attempts.filter((a) => a.staff.id === 'jordan')).toHaveLength(1)
})

it('keeps caller information out of the session snapshot', async () => {
  const { store, scope, open } = await trackedSetup()
  await store.setSandboxTarget(scope, '+12025550123', false)
  await open({ sourceCall: 'CAsecret', channel: 'voice' })
  expect(JSON.stringify(await snapshot(store, scope))).not.toMatch(/12025550123|CAsecret/)
})

it('resets fixed-window limits and rolls back failed transactions', async () => {
  let time = 0
  const { store: s, cleanup } = await createTestStore(() => time)
  cleanups.push(cleanup)
  expect(await s.quota('global', 1, 1000)).toBe(true)
  expect(await s.quota('global', 1, 1000)).toBe(false)
  time = 1000
  expect(await s.quota('global', 1, 1000)).toBe(true)
  await expect(
    s.write(async () => {
      await s.create()
      throw Error('rollback')
    }),
  ).rejects.toThrow('rollback')
  expect((await s.pool.query('SELECT id FROM sandboxes')).rows).toEqual([])
})

it('fails closed on partial live settings without echoing keys', () => {
  expect(() => environment({ VOICE_MODE: 'gpt-live', TWILIO_AUTH_TOKEN: 'partial' })).toThrow(
    'TWILIO_AUTH_TOKEN',
  )
  expect(() => environment({ VOICE_MODE: 'ivr', PUBLIC_URL: 'http://insecure.invalid' })).toThrow('HTTPS')
  expect(() => environment({ VOICE_MODE: 'relay', PSTN_TEST_NUMBERS: '+447123456778' })).toThrow(
    'PSTN_TEST_NUMBERS',
  )
})

it('delivers PostgreSQL LISTEN/NOTIFY events across separate database connections only after commit', async () => {
  const { store, cleanup } = await createTestStore()
  cleanups.push(cleanup)
  const scope = await store.create()
  const hub = new PgEventHub(TEST_DB_URL)
  cleanups.push(() => hub.close())
  await hub.start()
  const notified: number[] = []
  const unsub = hub.subscribe(scope, () => notified.push(Date.now()))
  cleanups.push(async () => unsub())

  await expect(
    store.write(async () => {
      await store.setDraft(scope, { aborted: true })
      throw Error('abort_before_commit')
    }),
  ).rejects.toThrow('abort_before_commit')
  await new Promise((r) => setTimeout(r, 80))
  expect(notified).toHaveLength(0)

  await store.write(async () => {
    await store.setDraft(scope, { committed: true })
  })
  await expect.poll(() => notified.length).toBeGreaterThanOrEqual(1)
})

const scopeOf = (cookie: string) => cookie.match(/nightjar=([a-f0-9]{40})/)![1]!

async function createWebSession() {
  const res = await sessionRoute.GET(new NextRequest('http://localhost:80/api/session'))
  expect(res.status).toBe(200)
  const rawCookie = res.cookies.get('nightjar')?.value
  expect(rawCookie).toMatch(/^[a-f0-9]{40}$/)
  return 'nightjar=' + rawCookie
}

function postCommand(cookie: string, payload: unknown, key = uid(), origin = 'http://localhost:80') {
  return commandRoute.POST(
    new NextRequest('http://localhost:80/api/command', {
      method: 'POST',
      headers: {
        cookie,
        'x-nightjar': '1',
        'idempotency-key': key,
        origin,
        host: 'localhost:80',
        'content-type': 'application/json',
      },
      body: JSON.stringify(payload),
    }),
  )
}

it('separates three simultaneous guests and replays idempotent commands', async () => {
  const guests = await Promise.all([createWebSession(), createWebSession(), createWebSession()])
  const req = { kind: 'demo', scenario: 'leak', guided: true }
  const result = await Promise.all(guests.map((cookie) => postCommand(cookie, req, 'same_command_key')))
  expect(result.every((r) => r.status === 200)).toBe(true)
  const payloads = await Promise.all(result.map((r) => r.json()))
  const ids = payloads.map((p) => p.id as string)
  expect(new Set(ids).size).toBe(3)
  const replayed = await postCommand(guests[0]!, req, 'same_command_key')
  expect((await replayed.json()).data.tickets).toHaveLength(1)
  expect((await postCommand(guests[1]!, { kind: 'action', action: 'cancel', id: ids[0] })).status).toBe(409)
  const guest3Session = await sessionRoute.GET(
    new NextRequest('http://localhost:80/api/session', { headers: { cookie: guests[2]! } }),
  )
  expect(await guest3Session.text()).not.toContain(ids[0]!)
})

it('blocks cross-site commands, destination injection, and offline telephony', async () => {
  const cookie = await createWebSession()
  const cmd = { kind: 'demo', scenario: 'routine', guided: true }
  expect((await postCommand(cookie, cmd, uid(), 'https://elsewhere.invalid')).status).toBe(403)
  expect((await postCommand(cookie, { ...cmd, to: '+12025550123' })).status).toBe(400)
  expect(
    (await postCommand(cookie, { kind: 'respond', id: uid(), token: uid(), accept: true, eta: 0 })).status,
  ).toBe(400)
  const browserRes = await browserRoute.POST(
    new NextRequest('http://localhost:80/api/browser', {
      method: 'POST',
      headers: { cookie, 'x-nightjar': '1', host: 'localhost:80' },
      body: JSON.stringify({ proof: 'x', tech: false }),
    }),
  )
  expect(browserRes.status).toBe(503)
})

it('refuses stale turns and deletes all session data', async () => {
  const cookie = await createWebSession()
  await postCommand(cookie, { kind: 'start', language: 'en' })
  const cmd = { kind: 'turn', text: 'I smell gas', index: 0 }
  expect((await postCommand(cookie, cmd)).status).toBe(200)
  expect((await postCommand(cookie, cmd)).status).toBe(409)
  const delRes = await sessionRoute.DELETE(
    new NextRequest('http://localhost:80/api/session', {
      method: 'DELETE',
      headers: { cookie, 'x-nightjar': '1', host: 'localhost:80' },
    }),
  )
  expect(delRes.status).toBe(200)
  expect((await postCommand(cookie, cmd)).status).toBe(409)
})

it.each([
  'Yes, no',
  'yes but maybe later',
  'yes if you must',
  'not sure',
  'Si, pero no',
  'no sé',
  'yes, actually never call me',
  'yeah I guess',
  'Right now I can’t',
])('does not grant consent on %s', (text) => {
  const state = turn(
    { ...initial(), phase: 'consent', confirmed: true, unit: '3B', facts: leak.facts },
    text,
    { callback: true, technician: false },
  )
  expect(state.consent).not.toBe(true)
})

it('takes a routine request for a human as an office message', async () => {
  const { open, store, scope } = await trackedSetup()
  const t = await open({ facts: { category: 'noise' }, human: true, consent: false })
  expect(t.state).toBe('DEFERRED_TO_MORNING')
  expect(t.attempts).toHaveLength(0)
  expect((await store.events(scope)).map((e) => e.kind)).toContain('office.message')
})

it('blocks session deletion during an active voice leg', async () => {
  const cookie = await createWebSession()
  const scope = scopeOf(cookie)
  const s = webRuntime.store
  await s.insertCall({
    sid: uid(),
    scope,
    leg: 'inbound',
    token: uid(),
    provider: 'relay',
    started: s.clock(),
    status: 'in-progress',
  })
  const remove = () =>
    sessionRoute.DELETE(
      new NextRequest('http://localhost:80/api/session', {
        method: 'DELETE',
        headers: { cookie, 'x-nightjar': '1', host: 'localhost:80' },
      }),
    )
  expect((await remove()).status).toBe(409)
  expect(await s.scope(scope)).toBeDefined()
  await s.pool.query('UPDATE calls SET ended = $1 WHERE scope = $2', [s.clock(), scope])
  expect((await remove()).status).toBe(200)
  expect(await s.scope(scope)).toBeUndefined()
})

it('rechecks stored decisions without writing events and exports a scoped handoff', async () => {
  const cookie = await createWebSession()
  const other = await createWebSession()
  const create = async (scenario: string) =>
    (await (await postCommand(cookie, { kind: 'demo', scenario, guided: false })).json()).id as string
  const id = await create('routine')
  const hazard = await create('gas')
  const get = (path: string, where = cookie) =>
    sessionRoute.GET(new NextRequest('http://localhost:80' + path, { headers: { cookie: where } }))
  const before = (await (await get('/api/session')).json()).data.events
  const replayCall = (where = cookie) =>
    replayRoute.GET(new NextRequest('http://localhost:80/api/replay/' + id, { headers: { cookie: where } }), {
      params: Promise.resolve({ id }),
    })
  expect((await (await replayCall()).json()).result.equal).toBe(true)
  expect((await (await get('/api/session')).json()).data.events).toEqual(before)
  expect((await replayCall(other)).status).toBe(409)
  const reportRes = await briefRoute.GET(
    new NextRequest('http://localhost:80/api/brief', { headers: { cookie } }),
  )
  const reportText = await reportRes.text()
  expect(reportRes.headers.get('content-disposition')).toContain('attachment')
  expect(reportRes.headers.get('cache-control')).toContain('no-store')
  expect(reportText).toContain('1 life safety')
  expect(reportText.indexOf('P0')).toBeLessThan(reportText.indexOf('P3'))
  for (const internal of [id, hazard, cookie]) expect(reportText).not.toContain(internal)
  const otherReport = await (
    await briefRoute.GET(new NextRequest('http://localhost:80/api/brief', { headers: { cookie: other } }))
  ).text()
  expect(otherReport).not.toContain('Gas odor')
  const scope = scopeOf(cookie)
  const store = webRuntime.store
  const t = await store.ticket(scope, id)
  t.triage.inputs.gas_smell = true
  await store.save(scope, t)
  expect((await (await replayCall()).json()).result).toMatchObject({ equal: false, severity: 'P0' })
})

it('does not release an assigned worker on silence or when no callback was authorized', async () => {
  const { open, ticket, store, scope, advance } = await trackedSetup()
  const { id } = await open({ channel: 'automatic', consent: false })
  await advance(60 * 60 * 1000)
  expect(await ticket(id)).toMatchObject({ state: 'ARRIVAL_CHECK', assignee: 'jordan', round: 0 })
  expect((await store.events(scope)).filter((e) => e.kind === 'arrival.unconfirmed')).toHaveLength(1)
})

it('a repeat refusal cancels a pending callback without duplicating an offer', async () => {
  const { open, ticket, advance } = await trackedSetup()
  const t = await open({ channel: 'automatic' })
  await advance(8000)
  expect((await ticket(t.id)).callback).toBe('pending')
  expect((await open({ consent: false, channel: 'automatic' })).id).toBe(t.id)
  await advance(5000)
  const updated = await ticket(t.id)
  expect(updated).toMatchObject({ callback: 'paused', consent: false, reports: 2 })
  expect(updated.attempts).toHaveLength(3)
})

it('backs off a broken timer, still runs the next session and alerts on stalled work', async () => {
  let now = Date.now()
  const { store: s, cleanup } = await createTestStore(() => now)
  cleanups.push(cleanup)
  const worker = createWorker({ env: environment({}), store: s, pollMs: 60_000 })
  cleanups.push(() => worker.stop())
  const { desk } = worker
  const first = await s.create(),
    second = await s.create()
  const broken = await desk.report(first, leak),
    healthy = await desk.report(second, leak)
  await s.pool.query(`
    CREATE OR REPLACE FUNCTION fail_once() RETURNS TRIGGER AS $$
    BEGIN
      IF OLD.ref = 1042 AND OLD.scope = '${first}' THEN
        RAISE EXCEPTION 'test error';
      END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;
    CREATE TRIGGER fail_once BEFORE UPDATE ON tickets FOR EACH ROW EXECUTE FUNCTION fail_once();
  `)
  for (const ms of [3300, 1100, 2100]) {
    now += ms
    await worker.tick()
  }
  expect(await s.stalled()).toBe(1)
  expect((await s.ticket(first, broken.id)).attempts).toHaveLength(1)
  expect((await s.ticket(second, healthy.id)).attempts.length).toBeGreaterThan(1)
  expect((await worker.health()).ok).toBe(false)
  await s.pool.query('DROP TRIGGER fail_once ON tickets; DROP FUNCTION fail_once();')
  expect(await s.resumeTimers()).toBe(1)
  await worker.tick()
  expect((await s.ticket(first, broken.id)).attempts).toHaveLength(2)
  expect((await worker.health()).ok).toBe(true)
})

it('keeps a large switchboard stream open and delivers the next change without a reconnect', async () => {
  const cookie = await createWebSession()
  const scope = scopeOf(cookie)
  const t = await webRuntime.desk.report(scope, leak)
  await webRuntime.store.log(scope, t, 'large', 'Long audit trail', 'system', 'x'.repeat(200_000))
  const ac = new AbortController()
  const res = await eventsRoute.GET(
    new NextRequest('http://localhost:80/api/events', { headers: { cookie }, signal: ac.signal }),
  )
  expect(res.status).toBe(200)
  const reader = res.body!.getReader()
  const utf8 = new TextDecoder()
  const next = async () => {
    let frame = ''
    while (!frame.includes('\n\n')) {
      const { value, done } = await reader.read()
      if (done) throw Error('Stream closed before the next change')
      frame += utf8.decode(value, { stream: true })
    }
    return JSON.parse(frame.slice(6)).data.events.at(-1).kind
  }
  try {
    expect(await next()).toBe('large')
    await webRuntime.store.log(scope, t, 'next', 'Follow-up', 'system')
    expect(await next()).toBe('next')
  } finally {
    ac.abort()
    await reader.cancel().catch(() => {})
  }
})

it('uses the persisted offer deadline even when a late response beats the worker tick', async () => {
  const s = webRuntime.store
  const origClock = s.clock
  let now = Date.now()
  s.clock = () => now
  try {
    await s.pool.query('DELETE FROM jobs')
    const cookie = await createWebSession()
    const scope = scopeOf(cookie)
    const { id } = await webRuntime.desk.report(scope, leak)
    for (const ms of [3300, 2300, 1300]) {
      now += ms
      await webRuntime.desk.tick()
    }
    const a = active(await s.ticket(scope, id))!
    expect(a.status).toBe('OFFERED')
    expect(a.deadline).toBe(now + limits.decisionSeconds * 1000)
    now = a.deadline!
    const res = await postCommand(cookie, { kind: 'respond', id, token: a.id, accept: true, eta: 20 })
    expect(res.status).toBe(409)
    await webRuntime.desk.tick()
    const updated = await s.ticket(scope, id)
    expect(updated.attempts.find((o) => o.id === a.id)?.status).toBe('TIMEOUT')
    expect(updated.assignee).toBeUndefined()
    expect((await healthRoute.GET()).status).toBe(200)
  } finally {
    s.clock = origClock
  }
})

it('isolates editable per-sandbox roster changes', async () => {
  const [guestA, guestB] = await Promise.all([createWebSession(), createWebSession()])
  const addRes = await rosterRoute.POST(
    new NextRequest('http://localhost:80/api/roster', {
      method: 'POST',
      headers: {
        cookie: guestA,
        'x-nightjar': '1',
        origin: 'http://localhost:80',
        host: 'localhost:80',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Samir Patel',
        tier: 'primary',
        skills: ['plumbing', 'general'],
        limit: 3,
        consent: true,
      }),
    }),
  )
  expect(addRes.status).toBe(200)
  const patchRes = await rosterRoute.PATCH(
    new NextRequest('http://localhost:80/api/roster', {
      method: 'PATCH',
      headers: {
        cookie: guestA,
        'x-nightjar': '1',
        origin: 'http://localhost:80',
        host: 'localhost:80',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ id: 'alex', onShift: false }),
    }),
  )
  expect(patchRes.status).toBe(200)

  const customTicket = await webRuntime.desk.report(scopeOf(guestA), leak)
  expect(customTicket.attempts[0]?.staff.name).toBe('Samir Patel')

  // Guest B's sandbox roster stays untouched by Guest A
  const guestBTicket = await webRuntime.desk.report(scopeOf(guestB), leak)
  expect(guestBTicket.attempts[0]?.staff.name).toBe('Alex Park')

  const resetRes = await rosterRoute.DELETE(
    new NextRequest('http://localhost:80/api/roster', {
      method: 'DELETE',
      headers: {
        cookie: guestA,
        'x-nightjar': '1',
        origin: 'http://localhost:80',
        host: 'localhost:80',
      },
    }),
  )
  expect(resetRes.status).toBe(200)
  expect((await resetRes.json()).staff.some((s: { name: string }) => s.name === 'Samir Patel')).toBe(false)
})

it('lets a second phone join one role through its link without touching the session behind it', async () => {
  const headers = { 'x-nightjar': '1', origin: 'http://localhost:80', host: 'localhost:80' }
  const host = await createWebSession()
  const invite = (cookie: string, staff: string) =>
    devicesRoute.POST(
      new NextRequest('http://localhost:80/api/devices', {
        method: 'POST',
        headers: { ...headers, cookie },
        body: JSON.stringify({ staff }),
      }),
    )
  const join = (key: string, body: object, extra = {}) =>
    joinRoute.POST(
      new NextRequest('http://localhost:80/api/join/' + key, {
        method: 'POST',
        headers: { ...headers, ...extra },
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ key }) },
    )
  const reset = (cookie: string, query = '') =>
    sessionRoute.DELETE(
      new NextRequest('http://localhost:80/api/session' + query, {
        method: 'DELETE',
        headers: { ...headers, cookie },
      }),
    )
  const devices = async (cookie: string) => (await snapshot(webRuntime.store, scopeOf(cookie))).devices
  expect((await invite(host, 'alex')).status).toBe(503)

  const saved = { ...webRuntime.env }
  Object.assign(webRuntime.env, {
    VOICE_MODE: 'ivr',
    TWILIO_ACCOUNT_SID: 'AC' + '1'.repeat(32),
    TWILIO_AUTH_TOKEN: 'x'.repeat(32),
    TWILIO_API_KEY: 'SK' + '1'.repeat(32),
    TWILIO_API_SECRET: 'test',
    TWILIO_TWIML_APP_SID: 'AP' + '1'.repeat(32),
  })
  try {
    const res = await invite(host, 'alex')
    expect(res.status).toBe(200)
    const { key } = (await res.json()) as { key: string }
    expect(await devices(host)).toEqual([{ staff: 'alex', joined: false, live: false }])

    expect((await join('f'.repeat(40), { ready: false })).status).toBe(410)
    expect((await join(key, { ready: true }, { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    // Opening the link does not make the role real. Only a registered phone does.
    const opened = await (await join(key, { ready: true })).json()
    expect(opened.view).toMatchObject({ staff: { name: 'Alex Park' }, phase: 'standby' })
    expect((await devices(host))[0]!.live).toBe(false)
    const ready = await (await join(key, { ready: false, token: true })).json()
    expect(ready.token).toMatch(/^eyJ/)
    await join(key, { ready: true })
    expect(await devices(host)).toEqual([{ staff: 'alex', joined: true, live: true }])
    expect(JSON.stringify([opened, ready])).not.toContain(scopeOf(host))

    await webRuntime.desk.report(scopeOf(host), leak)
    const kept = await reset(host, '?keep=team')
    const next = 'nightjar=' + kept.cookies.get('nightjar')!.value
    expect(scopeOf(next)).not.toBe(scopeOf(host))
    expect(await webRuntime.store.scope(scopeOf(host))).toBeUndefined()
    expect(await webRuntime.store.tickets(scopeOf(next))).toEqual([])
    expect((await devices(next))[0]).toMatchObject({ staff: 'alex', live: true })
    expect((await join(key, { ready: true })).status).toBe(200)

    expect((await reset(next)).cookies.get('nightjar')!.value).toBe('')
    expect((await join(key, { ready: true })).status).toBe(410)
  } finally {
    Object.assign(webRuntime.env, saved)
  }
})

it('takes a stray word for a name only after asking for one', () => {
  const heard = (text: string, name: string, phase?: 'name') =>
    turn({ ...initial(), ...(phase ? { phase } : {}) }, text, { callback: true, technician: true }, { facts: {}, name })
      .residentName
  expect(heard('Parkview', 'Parkview')).toBeUndefined()
  expect(heard('Parkview', 'Parkview', 'name')).toBe('Parkview')
  expect(heard('This is Maya Lin', 'Maya Lin')).toBe('Maya Lin')
  expect(heard('Maya Lin here, my ceiling is leaking', 'Maya Lin')).toBe('Maya Lin')
})
