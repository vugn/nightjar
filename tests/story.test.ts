import { afterEach, expect, it } from 'vitest'
import { headline, heard, holds, lastCall, outcome, script, skipped } from '../apps/web/src/lib/story.ts'
import { direct } from '../apps/web/src/scene/direct.ts'
import { minute, type Report } from '../packages/core/dispatch.ts'
import { snapshot } from '../packages/core/snapshot.ts'
import { roster } from '../packages/dispatch/roster.ts'
import { active } from '../packages/dispatch/state.ts'
import { setup } from './helpers.ts'

let cleanup: (() => Promise<void>) | undefined
afterEach(() => cleanup?.())

/** A real dispatcher, and what the page would show at any moment. */
async function night(report: Partial<Report> = {}) {
  const s = await setup()
  cleanup = s.cleanup
  const { id } = await s.open(report)
  const look = async () => {
    const data = await snapshot(s.store, s.scope)
    const ticket = data.tickets.find((t) => t.id === id)!
    const lines = script(data, ticket)
    return {
      data,
      ticket,
      lines,
      title: headline(data, ticket).title,
      steps: lines.filter((l) => l.step).map((l) => l.text),
      said: (staff: string) => outcome(lastCall(ticket, staff), ticket),
      scene: direct({ ticket }),
    }
  }
  const answer = async (eta: number) =>
    s.dispatcher.decide(s.scope, id, active(await s.ticket(id))!.id, 'ACCEPTED', eta)
  return { ...s, id, look, answer }
}

it('tells the night from the events the dispatcher really writes', async () => {
  const { id, scope, dispatcher, advance, look, answer } = await night()
  await advance(7000)
  let now = await look()
  expect(now.title).toBe('Calling Jordan.')
  expect(now.steps).toEqual([
    'Calling Alex.',
    'Alex doesn’t pick up.',
    'Calling Priya.',
    'Priya can’t make it.',
    'Calling Jordan.',
  ])
  expect(['alex', 'priya', 'jordan'].map(now.said)).toEqual(['No answer', 'Said no', 'Ringing'])
  expect(now.scene).toMatchObject({
    view: 'city',
    nora: 'jordan',
    awake: true,
    cast: { alex: 'missed', priya: 'declined', jordan: 'ringing' },
    drive: null,
  })
  // Once the change has been seen from above, the camera goes to the house.
  expect(direct({ ticket: now.ticket, settled: true }).view).toBe('jordan')

  await answer(27)
  await advance(2000)
  now = await look()
  expect(now.title).toBe('Jordan will be there in 27 minutes.')
  expect(now.steps.at(-1)).toBe('Jordan is coming, 27 minutes out.')
  expect(now.said('jordan')).toBe('Coming in 27 min')
  expect(now.lines.at(-1)).toMatchObject({
    speaker: 'Nora',
    call: 'callback',
    text: expect.stringContaining('27 minutes'),
  })
  expect(now.scene).toMatchObject({
    view: 'road',
    drive: { who: 'jordan', from: now.ticket.accepted, to: now.ticket.eta },
  })
  expect(direct({ ticket: now.ticket, telling: true, settled: true })).toMatchObject({
    view: 'room',
    nora: '3B',
    talking: true,
  })

  await advance(45 * minute)
  expect((await look()).title).toBe('Did Jordan show up? Nora is checking.')
  await dispatcher.action(scope, id, 'arrived')
  now = await look()
  expect(now.title).toBe('Jordan is at the door.')
  expect(now.said('jordan')).toBe('Took the job, 27 min')
  // The van is parked, however early it came.
  expect(now.scene).toMatchObject({ view: 'arrival', drive: { to: now.ticket.accepted! + 1 } })
})

it('gives no credit to a technician who never came', async () => {
  const { id, scope, dispatcher, advance, look, answer } = await night()
  await advance(7000)
  await answer(15)
  await advance(30 * minute)
  await dispatcher.action(scope, id, 'late')
  const now = await look()
  expect(holds(now.ticket, lastCall(now.ticket, 'jordan'))).toBe(false)
  expect(now.said('jordan')).toBe('Didn’t make it')
  expect(now.scene.cast?.jordan).toBe('idle')
  expect(now.scene.drive).toBeNull()
})

it('hands the job to the manager when the whole team is out', async () => {
  const { advance, look } = await night({ channel: 'escalation', unit: '2C' })
  await advance(30_000)
  const now = await look()
  expect(now.title).toBe('No technician took it, so the manager has it.')
  expect(now.steps.slice(-2)).toEqual(['Calling Dana.', 'Dana takes it from here.'])
  expect(['jordan', 'dana'].map(now.said)).toEqual(['Said no', 'Took it over'])
  // Only 3B is furnished, so any other apartment is a lit window.
  expect(now.scene).toMatchObject({ awake: false, lit: ['2C'] })
  expect(direct({ intake: { unit: '2C' }, off: ['priya'] })).toMatchObject({
    view: 'records',
    talking: true,
    cast: { priya: 'off' },
  })
  expect(direct({ intake: {} })).toMatchObject({ view: 'room', awake: true })
  expect(direct({})).toMatchObject({ view: 'front', nora: 'tower' })
})

it('shows what Nora understood, including a plain no', () => {
  const intake = { phase: 'intake', language: 'es', reply: '', unit: '3B', residentName: 'Maya Lin' } as const
  const facts = {
    category: 'water',
    water_source: 'ceiling',
    water_active: true,
    water_near_electrical: false,
  } as const
  expect(heard({ ...intake, facts } as unknown as Parameters<typeof heard>[0])).toEqual([
    ['Problem', 'Ceiling leak'],
    ['Still running', 'Yes'],
    ['Close to electricity', 'No'],
    ['Apartment', '3B'],
    ['Caller', 'Maya Lin'],
    ['Language', 'Spanish'],
  ])
})

it('says why somebody was passed over', async () => {
  const { store, scope, open } = await night({ channel: 'voice', playTech: true })
  const team = roster.staff.map((p) => (p.id === 'priya' ? { ...p, skills: ['general' as const] } : p))
  await store.setSandboxRoster(scope, team, null)
  const second = await open({ channel: 'voice', unit: '1A' })
  const why = (staff: string) => skipped(second, staff)
  expect(['alex', 'priya', 'jordan'].map(why)).toEqual(['On another job', 'No plumbing skills', ''])
})

it('plays the guided night again and again without tiring anyone for a real call', async () => {
  const { id, scope, dispatcher, advance, answer, open, ticket } = await night()
  const statuses = async (ticketId: string) =>
    (await ticket(ticketId)).attempts.map((a) => a.staff.id + ' ' + a.status)
  await advance(7000)
  await answer(27)
  await dispatcher.action(scope, id, 'arrived')
  await dispatcher.action(scope, id, 'resolve')
  for (let take = 0; take < 3; take++) {
    const again = await open()
    await advance(7000)
    expect(await statuses(again.id)).toEqual(['alex NO_ANSWER', 'priya DECLINED', 'jordan OFFERED'])
    await dispatcher.action(scope, again.id, 'cancel')
  }
  const call = await open({ channel: 'voice', playTech: true })
  await advance(7000)
  expect((await statuses(call.id)).at(-1)).toMatch(/^jordan /)
})
