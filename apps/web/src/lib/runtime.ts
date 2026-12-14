import { environment, requireDatabaseUrl, type Env } from '../../../../packages/core/env.ts'
import { Dispatcher } from '../../../../packages/core/dispatch.ts'
import { Calls } from '../../../../packages/core/calls.ts'
import { uid } from '../../../../packages/db/interface.ts'
import { PgEventHub, PgStore } from '../../../../packages/db/pg.ts'
import { createAuth, seedDemoUsers, type NightjarAuth } from '../../../../packages/core/auth.ts'
import { simulate } from '../../../../packages/simulator/run.ts'
import { scenarios, type Example } from '../../../../packages/simulator/scenarios.ts'

export type SampleMap = Record<Example, Awaited<ReturnType<typeof simulate>>>

export type NightjarRuntime = {
  env: Env
  store: PgStore
  hub: PgEventHub
  desk: Dispatcher
  calls: Calls
  auth: NightjarAuth
  samples: SampleMap
  randomSalt: string
  sseListeners: number
}

const g = globalThis as typeof globalThis & {
  __nightjarInit?: Promise<NightjarRuntime>
  __nightjarRuntime?: NightjarRuntime
}

async function boot(): Promise<NightjarRuntime> {
  process.env.TAC_ANALYTICS_DISABLED = 'true'
  process.env.TWILIO_LOG_LEVEL = 'silent'
  const env = environment()
  const dbUrl = requireDatabaseUrl(env)
  const store = new PgStore(dbUrl, {
    schema: process.env.NIGHTJAR_PG_SCHEMA || undefined,
  })
  await store.migrate()
  await seedDemoUsers(store)
  const hub = new PgEventHub(dbUrl)
  await hub.start()
  const desk = new Dispatcher(store)
  const calls = new Calls(env, desk)
  const auth = createAuth(env, store)
  const entries = await Promise.all(scenarios.map(async (key) => [key, await simulate(key)] as const))
  const samples = Object.fromEntries(entries) as SampleMap
  const runtime: NightjarRuntime = {
    env,
    store,
    hub,
    desk,
    calls,
    auth,
    samples,
    randomSalt: uid(),
    sseListeners: 0,
  }
  g.__nightjarRuntime = runtime
  return runtime
}

export async function getRuntime(): Promise<NightjarRuntime> {
  if (g.__nightjarRuntime) return g.__nightjarRuntime
  if (!g.__nightjarInit) {
    g.__nightjarInit = boot().catch((err) => {
      g.__nightjarInit = undefined
      throw err
    })
  }
  return g.__nightjarInit
}
