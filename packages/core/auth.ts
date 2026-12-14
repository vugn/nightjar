import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { nextCookies } from 'better-auth/next-js'
import { hashPassword } from 'better-auth/crypto'
import type { Dispatcher } from './dispatch.ts'
import type { Env } from './env.ts'
import { digest } from './security.ts'
import { active } from '../dispatch/state.ts'
import type { PgStore } from '../db/pg.ts'
import * as schema from '../db/schema.ts'

export type DemoRole = 'admin' | 'resident' | 'technician'

export type DemoAccount = {
  id: string
  email: string
  password: string
  name: string
  role: DemoRole
  unit?: string
  staffId?: string
  label: string
  summary: string
}

export const DEMO_ACCOUNTS: readonly DemoAccount[] = [
  {
    id: 'demo-admin',
    email: 'admin@nightjar.demo',
    password: 'NightjarDemo2026!',
    name: 'Dana Reed',
    role: 'admin',
    staffId: 'dana',
    label: 'Property Manager (Admin)',
    summary: 'Full dispatch switchboard, manager escalations, morning brief, and editable on-call roster.',
  },
  {
    id: 'demo-resident',
    email: 'resident@nightjar.demo',
    password: 'NightjarDemo2026!',
    name: 'Maya Lin',
    role: 'resident',
    unit: '3B',
    label: 'Resident (Unit 3B)',
    summary: 'Unit 3B call history, live AI intake phone, safety guidance, and confirmed ETA callbacks.',
  },
  {
    id: 'demo-tech',
    email: 'tech@nightjar.demo',
    password: 'NightjarDemo2026!',
    name: 'Jordan Lee',
    role: 'technician',
    staffId: 'jordan',
    label: 'On-Call Technician',
    summary: 'Incoming job offers with ringing phone UI, keypad ETA confirmation, and completed shift jobs.',
  },
] as const

export function createAuth(env: Env, store: PgStore) {
  const secret =
    env.BETTER_AUTH_SECRET || digest(env.TWILIO_AUTH_TOKEN || 'nightjar-local-dev', 'better-auth-secret')
  const baseURL = env.PUBLIC_URL || 'http://127.0.0.1:3000'
  return betterAuth({
    appName: 'Nightjar',
    secret,
    baseURL,
    trustedOrigins: (req) => {
      const list = new Set<string>([
        baseURL,
        'http://127.0.0.1:3000',
        'http://localhost:3000',
        'http://127.0.0.1:4186',
        'http://localhost:4186',
        'http://localhost:80',
      ])
      if (env.PUBLIC_URL) list.add(env.PUBLIC_URL)
      const origin = req?.headers.get('origin')
      if (!env.PUBLIC_URL && origin && /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(origin)) {
        list.add(origin)
      }
      return [...list]
    },
    database: drizzleAdapter(store.db, {
      provider: 'pg',
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
      },
    }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
    },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 120,
      customRules: {
        '/sign-in/email': { window: 60, max: 120 },
      },
    },
    user: {
      additionalFields: {
        role: { type: 'string', required: false, defaultValue: 'resident', input: false },
        unit: { type: 'string', required: false, input: false },
        staffId: { type: 'string', required: false, input: false },
      },
    },
    advanced: {
      useSecureCookies: Boolean(env.PUBLIC_URL),
    },
    plugins: [nextCookies()],
  })
}

export type NightjarAuth = ReturnType<typeof createAuth>

export async function seedDemoUsers(store: PgStore) {
  const passwordHash = await hashPassword('NightjarDemo2026!')
  await store.write(async () => {
    for (const demo of DEMO_ACCOUNTS) {
      await store
        .db.insert(schema.user)
        .values({
          id: demo.id,
          name: demo.name,
          email: demo.email,
          emailVerified: true,
          role: demo.role,
          unit: demo.unit ?? null,
          staffId: demo.staffId ?? null,
        })
        .onConflictDoNothing()
      await store
        .db.insert(schema.account)
        .values({
          id: 'cred-' + demo.id,
          accountId: demo.id,
          providerId: 'credential',
          userId: demo.id,
          password: passwordHash,
        })
        .onConflictDoNothing()
    }
  })
}

async function logSampleDialogue(
  store: PgStore,
  scope: string,
  ticketId: string,
  lines: readonly [string, string][],
) {
  const t = await store.ticket(scope, ticketId)
  const base = store.clock() - lines.length * 4000
  for (let i = 0; i < lines.length; i++) {
    const [speaker, text] = lines[i]!
    await store.log(scope, t, 'transcript.line', text, 'simulated', { speaker, at: base + i * 4000 })
  }
}

async function archiveToPriorShift(store: PgStore, scope: string, ticketId: string) {
  const t = await store.ticket(scope, ticketId)
  const dayMs = 86_400_000
  t.created -= dayMs
  t.roundStarted -= dayMs
  if (t.accepted) t.accepted -= dayMs
  if (t.eta) t.eta -= dayMs
  t.attempts = t.attempts.map((a) => ({
    ...a,
    at: a.at - dayMs,
    ...(a.ended ? { ended: a.ended - dayMs } : {}),
  }))
  await store.save(scope, t)
}

export async function seedRoleWorkspace(
  store: PgStore,
  desk: Dispatcher,
  scope: string,
  role: DemoRole,
) {
  if ((await store.tickets(scope)).length > 0) return

  if (role === 'admin') {
    const routine = await desk.report(scope, {
      unit: '2A',
      language: 'en',
      channel: 'guided',
      consent: false,
      facts: { category: 'appliance', water_active: false },
    })
    await archiveToPriorShift(store, scope, routine.id)
    await logSampleDialogue(store, scope, routine.id, [
      ['Nora', "Maple Court demo. I'm Nora, an AI assistant. What's going on?"],
      ['Resident', 'My dishwasher in 2A is not draining, no water on the floor.'],
      ['Nora', routine.triage.sayVerbatim.en + ' Request queued for 8 AM.'],
    ])

    let escalated = await desk.report(scope, {
      unit: '1B',
      language: 'en',
      channel: 'guided',
      consent: true,
      playTech: true,
      facts: {
        category: 'water',
        water_active: true,
        water_source: 'pipe',
        water_near_electrical: false,
        water_spreading: true,
        affects_other_units: false,
      },
    })
    for (const outcome of ['NO_ANSWER', 'DECLINED', 'DECLINED'] as const) {
      const offer = active(escalated)
      if (offer) escalated = await desk.decide(scope, escalated.id, offer.id, outcome)
    }
    const mgr = active(escalated)
    if (mgr) escalated = await desk.decide(scope, escalated.id, mgr.id, 'ACCEPTED')
    await store.deleteTicketJobs(escalated.id)
    await archiveToPriorShift(store, scope, escalated.id)
    await logSampleDialogue(store, scope, escalated.id, [
      ['Nora', "Maple Court demo. I'm Nora, an AI assistant. What's going on?"],
      ['Resident', 'There is a pipe leak spreading on the bathroom floor in 1B.'],
      ['Nora', escalated.triage.sayVerbatim.en + ' Starting dispatch now.'],
      ['Nora · Dispatch', 'Alex did not answer, Priya and Jordan declined. Escalated to Dana Reed.'],
    ])

    let activeLeak = await desk.report(scope, {
      unit: '3B',
      language: 'en',
      channel: 'guided',
      consent: true,
      playTech: true,
      facts: { category: 'water', water_active: true, water_near_electrical: true },
    })
    for (const [outcome, eta] of [
      ['NO_ANSWER', undefined],
      ['DECLINED', undefined],
      ['ACCEPTED', 27],
    ] as const) {
      const offer = active(activeLeak)
      if (offer) activeLeak = await desk.decide(scope, activeLeak.id, offer.id, outcome, eta)
    }
    await desk.action(scope, activeLeak.id, 'arrived')
    await desk.action(scope, activeLeak.id, 'resolve')
    await store.deleteTicketJobs(activeLeak.id)
    const updatedLeak = await store.ticket(scope, activeLeak.id)
    updatedLeak.callback = 'delivered'
    await store.save(scope, updatedLeak)
    await archiveToPriorShift(store, scope, updatedLeak.id)
    await logSampleDialogue(store, scope, updatedLeak.id, [
      ['Nora', "Maple Court demo. I'm Nora, an AI assistant. What's going on?"],
      ['Resident', 'Water is coming through the ceiling near a light in 3B.'],
      ['Nora', updatedLeak.triage.sayVerbatim.en + ' Dispatch confirmed.'],
      ['Jordan', 'Accepted job. Estimated arrival in 27 minutes.'],
    ])
    await store.log(
      scope,
      updatedLeak,
      'callback.delivered',
      'Jordan accepted the job. Estimated arrival in 27 minutes.',
      'simulated',
    )
    return
  }

  if (role === 'resident') {
    const routine = await desk.report(scope, {
      unit: '3B',
      language: 'en',
      channel: 'guided',
      consent: false,
      facts: { category: 'appliance', water_active: false },
    })
    await archiveToPriorShift(store, scope, routine.id)
    await logSampleDialogue(store, scope, routine.id, [
      ['Nora', "Maple Court demo. I'm Nora, an AI assistant. What's going on?"],
      ['Resident', 'The dishwasher in 3B stopped draining, water is staying inside.'],
      ['Nora', routine.triage.sayVerbatim.en + ' Morning team will inspect at 8 AM.'],
    ])

    let activeLeak = await desk.report(scope, {
      unit: '3B',
      language: 'en',
      channel: 'guided',
      consent: true,
      playTech: true,
      facts: { category: 'water', water_active: true, water_near_electrical: true },
    })
    for (const [outcome, eta] of [
      ['NO_ANSWER', undefined],
      ['DECLINED', undefined],
      ['ACCEPTED', 27],
    ] as const) {
      const offer = active(activeLeak)
      if (offer) activeLeak = await desk.decide(scope, activeLeak.id, offer.id, outcome, eta)
    }
    await desk.action(scope, activeLeak.id, 'arrived')
    await desk.action(scope, activeLeak.id, 'resolve')
    await store.deleteTicketJobs(activeLeak.id)
    const updatedLeak = await store.ticket(scope, activeLeak.id)
    updatedLeak.callback = 'delivered'
    await store.save(scope, updatedLeak)
    await archiveToPriorShift(store, scope, updatedLeak.id)
    await logSampleDialogue(store, scope, updatedLeak.id, [
      ['Nora', "Maple Court demo. I'm Nora, an AI assistant. What's going on?"],
      ['Resident', 'Water is leaking through the ceiling by a light switch in 3B.'],
      ['Nora', updatedLeak.triage.sayVerbatim.en],
      ['Jordan', 'Accepted job with 27 min ETA.'],
    ])
    await store.log(
      scope,
      updatedLeak,
      'callback.delivered',
      'Jordan accepted the job. Estimated arrival in 27 minutes.',
      'simulated',
    )
    return
  }

  // Technician (Jordan Lee): 1 resolved history job + 1 incoming live offer ready to answer.
  let doneJob = await desk.report(scope, {
    unit: '2A',
    language: 'en',
    channel: 'guided',
    consent: true,
    playTech: true,
    facts: {
      category: 'water',
      water_active: true,
      water_near_electrical: false,
      water_source: 'pipe',
      water_spreading: true,
    },
  })
  for (const [outcome, eta] of [
    ['NO_ANSWER', undefined],
    ['DECLINED', undefined],
    ['ACCEPTED', 20],
  ] as const) {
    const offer = active(doneJob)
    if (offer) doneJob = await desk.decide(scope, doneJob.id, offer.id, outcome, eta)
  }
  await desk.action(scope, doneJob.id, 'arrived')
  await desk.action(scope, doneJob.id, 'resolve')
  await store.deleteTicketJobs(doneJob.id)
  await archiveToPriorShift(store, scope, doneJob.id)
  await logSampleDialogue(store, scope, doneJob.id, [
    ['Nora', "Maple Court demo. I'm Nora, an AI assistant. What's going on?"],
    ['Resident', 'Pipe under the bathroom sink in 2A is leaking onto the floor.'],
    ['Jordan', 'Confirmed arrival and repaired pipe coupling in Unit 2A.'],
  ])

  let incoming = await desk.report(scope, {
    unit: '3B',
    language: 'en',
    channel: 'guided',
    consent: true,
    playTech: true,
    facts: { category: 'water', water_active: true, water_near_electrical: true },
  })
  for (let i = 0; i < 4; i++) {
    const offer = active(incoming)
    if (!offer || offer.staff.id === 'jordan') break
    incoming = await desk.decide(
      scope,
      incoming.id,
      offer.id,
      offer.staff.id === 'alex' ? 'NO_ANSWER' : 'DECLINED',
    )
  }
  await store.deleteTicketJobs(incoming.id)
  const offered = await store.ticket(scope, incoming.id)
  const current = active(offered)
  if (current) {
    current.status = 'OFFERED'
    current.deadline = store.clock() + 45_000
    await store.schedule(scope, offered, 'timeout', current.id + ':offer', 45_000)
    await store.save(scope, offered)
    await store.log(
      scope,
      offered,
      'offer.presented',
      'Water leak at 42 Elm Street, unit 3B. Water near electricity. Can you take the job?',
      'simulated',
    )
    await logSampleDialogue(store, scope, offered.id, [
      ['Nora', "Maple Court demo. I'm Nora, an AI assistant. What's going on?"],
      ['Resident', 'Water is coming through the ceiling near an outlet in 3B.'],
      ['Nora', offered.triage.sayVerbatim.en + ' Starting dispatch now.'],
      ['Nora · Dispatch', 'Ringing Jordan Lee for Unit 3B P1 Ceiling leak.'],
    ])
  }
}
