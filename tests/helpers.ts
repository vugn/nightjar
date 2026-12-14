import { randomBytes } from 'node:crypto'
import { PgStore } from '../packages/db/pg.ts'
import { Dispatcher, type Report } from '../packages/core/dispatch.ts'

export const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ||
  process.env.DATABASE_URL ||
  'postgresql://nightjar:nightjar@127.0.0.1:5432/nightjar'

export const leak: Report = {
  facts: { category: 'water', water_active: true, water_source: 'ceiling', water_near_electrical: true },
  unit: '3B',
  channel: 'guided',
  language: 'en',
  consent: true,
}

export async function createTestStore(clock?: () => number) {
  const schema = 'test_' + randomBytes(6).toString('hex')
  const store = new PgStore(TEST_DB_URL, { clock, schema })
  await store.migrate()
  return {
    store,
    schema,
    cleanup: async () => {
      await store.dropSchema().catch(() => {})
      await store.close()
    },
  }
}

export async function setup() {
  let now = Date.UTC(2026, 11, 14, 10, 13)
  const { store, schema, cleanup } = await createTestStore(() => now)
  const scope = await store.create()
  const dispatcher = new Dispatcher(store)

  async function advance(ms: number) {
    const until = now + ms
    for (let i = 0; i < 200; i++) {
      const due = await store.nextDue()
      if (!due || due > until) break
      now = Math.max(now, due)
      if (!(await dispatcher.tick())) break
    }
    now = until
  }

  return {
    store,
    schema,
    scope,
    dispatcher,
    advance,
    cleanup,
    getNow: () => now,
    setNow: (next: number) => {
      now = next
    },
    open: (report: Partial<Report> = {}) => dispatcher.report(scope, { ...leak, ...report }),
    ticket: (id: string) => store.ticket(scope, id),
  }
}
