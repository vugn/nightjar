import { createServer } from 'node:http'
import type { Store } from '../../../packages/db/interface.ts'
import type { Env } from '../../../packages/core/env.ts'
import { Dispatcher } from '../../../packages/core/dispatch.ts'
import { Calls, doneStatuses } from '../../../packages/core/calls.ts'
import { carrier, Outbound, type Carrier } from '../../../packages/core/outbound.ts'
import { limits, ruleVersion } from '../../../packages/triage/index.ts'

export type WorkerOptions = {
  env: Env
  store: Store
  provider?: Carrier
  pollMs?: number
}

export function createWorker({ env, store, provider, pollMs = 250 }: WorkerOptions) {
  const desk = new Dispatcher(store)
  const calls = new Calls(env, desk)
  const api = env.VOICE_MODE === 'off' ? undefined : (provider ?? carrier(env))
  const outbound = api ? new Outbound(calls, api) : undefined

  const pending = new Set<Promise<unknown>>()
  const stopping = new Set<string>()
  const nextStop = new Map<string, number>()

  let heartbeat = store.clock()
  let lastSweep = 0
  let lastSync = -Infinity
  let lastHeartbeatWrite = -Infinity
  let running = false
  let cancelling = false
  let closed = false

  function watch(task: Promise<unknown>) {
    pending.add(task)
    void task.catch(() => console.warn('Worker background task failed')).finally(() => pending.delete(task))
  }

  async function reconcile() {
    if (!api || !outbound) return
    const now = store.clock()
    const rows = await store.listCallsForReconcile(now)
    for (const row of rows) {
      try {
        const expired = now - row.started >= limits.callSeconds * 1000
        if (!row.sid.startsWith('CA')) {
          if (!row.ended && expired) {
            await store.write(async () => {
              await store.lockScope(row.scope)
              await outbound.status(row, { CallStatus: 'failed' })
            })
          }
          continue
        }
        const res = await api.inspect(row.sid)
        if (!row.ended && expired && !doneStatuses.includes(res.status)) await api.stop(row.sid)
        await store.write(async () => {
          const c = await calls.get(row.sid)
          if (!c) return
          await store.lockScope(c.scope)
          if (doneStatuses.includes(res.status) && !c.ended) {
            if (c.leg === 'inbound') await calls.finish(c.sid)
            else await outbound.status(c, { CallStatus: res.status, CallDuration: res.duration })
          }
          if (res.price != null && Number.isFinite(Number(res.price))) {
            await store.updateCallPricing(
              c.sid,
              Math.abs(Number(res.price)),
              res.priceUnit,
              Number(res.duration) || 0,
            )
          }
        })
      } catch {
        console.warn('Could not reconcile a voice leg')
      }
    }
  }

  async function cancelSuperseded() {
    if (!api || cancelling) return
    cancelling = true
    try {
      const now = store.clock()
      for (const [sid, when] of nextStop) if (when <= now) nextStop.delete(sid)
      const open = await store.listOpenTechCalls()
      for (const c of open) {
        if (!c.ticket || stopping.has(c.sid) || nextStop.has(c.sid)) continue
        const t = await store.ticket(c.scope, c.ticket)
        const a = t.attempts.find((x) => x.id === c.token)
        if (!a || !['SUPERSEDED', 'TIMEOUT'].includes(a.status)) continue
        stopping.add(c.sid)
        nextStop.set(c.sid, now + 30_000)
        void api
          .stop(c.sid)
          .catch(() => console.warn('Could not stop expired offer'))
          .finally(() => stopping.delete(c.sid))
      }
    } finally {
      cancelling = false
    }
  }

  async function pauseOfflineTelephonyJob(): Promise<boolean> {
    let claimed: Awaited<ReturnType<Store['claimNext']>>
    try {
      return await store.write(async () => {
        const j = await store.claimNext(['dial', 'check'])
        if (!j) return false
        claimed = j
        if (!(await store.scope(j.scope))) return true
        const t = await store.ticket(j.scope, j.ticket)
        if (t.callback === 'pending') {
          t.callback = 'paused'
          await store.save(j.scope, t)
        }
        await store.log(j.scope, t, 'call.paused', 'Phone integration offline.', 'system')
        return true
      })
    } catch (error) {
      if (claimed) await store.defer(claimed).catch(() => {})
      throw error
    }
  }

  async function tick() {
    if (running || closed) return
    running = true
    try {
      for (let i = 0; i < 32; i++) {
        if (closed) break
        const didDispatch = await desk.tick()
        if (didDispatch) continue
        const didVoice = outbound ? await outbound.run() : await pauseOfflineTelephonyJob()
        if (!didVoice) break
      }
      const now = store.clock()
      if (now - lastSweep >= 60_000) {
        await store.purge()
        lastSweep = now
      }
      if (api && now - lastSync >= 30_000 && !pending.size) {
        lastSync = now
        watch(reconcile())
      }
      if (api) watch(cancelSuperseded())
      if (now - lastHeartbeatWrite >= 2000) {
        lastHeartbeatWrite = now
        await store.setSetting('worker_heartbeat', String(now))
      }
      heartbeat = now
    } catch (error) {
      console.error('Worker tick failed:', error instanceof Error ? error.message : 'unknown')
    } finally {
      running = false
    }
  }

  const timer = setInterval(() => void tick(), pollMs)
  timer.unref()

  async function health() {
    const dbOk = await store.ping()
    const fresh = store.clock() - heartbeat < 6000
    const stalled = dbOk ? await store.stalled() : -1
    return {
      ok: dbOk && fresh && stalled === 0,
      service: 'worker',
      voice: env.VOICE_MODE,
      rules: ruleVersion,
      stalled,
    }
  }

  function startHealthServer(host: string, port: number) {
    const server = createServer((req, res) => {
      if (req.url !== '/health') {
        res.writeHead(404).end()
        return
      }
      void health()
        .then((status) => {
          res.writeHead(status.ok ? 200 : 503, { 'content-type': 'application/json' })
          res.end(JSON.stringify(status))
        })
        .catch(() => {
          res.writeHead(503, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ ok: false, service: 'worker' }))
        })
    })
    server.listen(port, host)
    return server
  }

  async function stop() {
    closed = true
    clearInterval(timer)
    while (running) await new Promise((r) => setTimeout(r, 20))
    await Promise.allSettled(pending)
  }

  return { desk, calls, outbound, tick, reconcile, cancelSuperseded, health, startHealthServer, stop }
}
