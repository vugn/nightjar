import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { roles } from '../../../../../../packages/core/calls.ts'
import { issueCode } from '../../../../../../packages/core/pair.ts'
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
    await enforceRateLimit(rt.store, 'api:' + ipKey(req, rt), 240)
    const scope = await requireScope(req, rt.store)
    requireJudgeAccess(req, rt, scope)
    if (rt.env.VOICE_MODE === 'off')
      return NextResponse.json({ error: 'Phone calling is offline.' }, { status: 503 })
    await enforceRateLimit(rt.store, 'pair:' + ipKey(req, rt), 5, 3_600_000)
    const rawBody = await req.json().catch(() => ({}))
    const { role } = z.strictObject({ role: z.enum(roles).default('report') }).parse(rawBody ?? {})
    return NextResponse.json(await issueCode(rt.calls, scope, role))
  } catch (err) {
    return handleError(err)
  }
}
