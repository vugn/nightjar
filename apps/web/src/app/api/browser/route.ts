import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { browserOn } from '../../../../../../packages/core/env.ts'
import { browserToken, renewalKey, verifyTurnstile } from '../../../../../../packages/core/security.ts'
import { uid } from '../../../../../../packages/db/interface.ts'
import { Conflict } from '../../../../../../packages/dispatch/state.ts'
import {
  enforceRateLimit,
  guardRequest,
  handleError,
  ipKey,
  requireJudgeAccess,
  requireScope,
} from '../../../lib/http.ts'
import { getRuntime } from '../../../lib/runtime.ts'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const rt = await getRuntime()
  const blocked = guardRequest(req, rt)
  if (blocked) return blocked
  try {
    const key = ipKey(req, rt)
    await enforceRateLimit(rt.store, 'api:' + key, 240)
    const scope = await requireScope(req, rt.store)
    requireJudgeAccess(req, rt, scope)
    if (!browserOn(rt.env))
      return NextResponse.json({ error: 'Browser calling is offline.' }, { status: 503 })
    const { proof, tech } = z.strictObject({ proof: z.string(), tech: z.boolean() }).parse(await req.json())
    await enforceRateLimit(rt.store, 'token:' + key, 10, 3_600_000)
    if (!(await verifyTurnstile(rt.env, proof)))
      return NextResponse.json({ error: 'Please repeat the verification.' }, { status: 403 })
    const row = await rt.store.scope(scope)
    if (!row) throw new Conflict('Session expired.')
    if ((await rt.store.hasLinkedPhone(scope)) || (row.target && !row.target.startsWith('client:')))
      throw new Conflict('This session is linked to a phone. Clear it before using browser voice.')
    await rt.store.deletePhoneLink(scope)
    if (!row.target) await enforceRateLimit(rt.store, 'live:' + key, 5, 86_400_000)
    const identity = row.target?.slice(7) ?? 'nj_' + uid()
    await rt.store.setSandboxTarget(scope, 'client:' + identity, true, tech)
    const until = Math.min(rt.store.clock() + 270 * 60_000, row.expires)
    return NextResponse.json({
      token: browserToken(rt.env, identity),
      until,
      key: renewalKey(rt.env, scope, 'client:' + identity, until),
    })
  } catch (err) {
    return handleError(err)
  }
}
