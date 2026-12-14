import { NextResponse } from 'next/server'
import { ruleVersion } from '../../../../../packages/triage/index.ts'
import { getRuntime } from '../../lib/runtime.ts'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const rt = await getRuntime()
    const dbOk = await rt.store.ping()
    const stalled = dbOk ? await rt.store.stalled() : -1
    const beatRaw = dbOk ? await rt.store.getSetting('worker_heartbeat') : undefined
    const beat = beatRaw ? Number(beatRaw) : NaN
    const workerFresh = Number.isFinite(beat) && rt.store.clock() - beat < 15_000
    const workerOk = rt.env.REQUIRE_WORKER_HEARTBEAT === 'false' || workerFresh
    const ok = dbOk && stalled === 0 && workerOk
    return NextResponse.json(
      { ok, service: 'web', voice: rt.env.VOICE_MODE, rules: ruleVersion, workerOk },
      { status: ok ? 200 : 503 },
    )
  } catch {
    return NextResponse.json({ ok: false, service: 'web' }, { status: 503 })
  }
}
