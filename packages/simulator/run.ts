import { MemoryStore } from '../db/memory.ts'
import { Dispatcher } from '../core/dispatch.ts'
import { example, type Example } from './scenarios.ts'

// Isolated in-memory store. Sample cases never touch PostgreSQL or place calls.
export async function simulate(name: Example) {
  let time = Date.UTC(2026, 11, 14, 10, 13)
  const store = new MemoryStore(() => time)
  try {
    const scope = await store.create()
    const desk = new Dispatcher(store)
    const ticket = await desk.report(scope, example(name))
    const end = time + 30_000
    for (let step = 0; step < 50; step++) {
      const due = await store.nextDue()
      if (!due || due > end) break
      time = due
      if (!(await desk.tick())) throw Error('A simulation must never use telephony')
    }
    return { ticket: await store.ticket(scope, ticket.id), events: await store.events(scope) }
  } finally {
    await store.close()
  }
}
