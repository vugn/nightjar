import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { executeCommand, requestSchema } from '../../../../../../packages/core/commands.ts'
import {
  enforceRateLimit,
  guardRequest,
  handleError,
  ipKey,
  requireAuth,
  requireScope,
  setEmptyCookie,
} from '../../../lib/http.ts'
import { getRuntime } from '../../../lib/runtime.ts'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const rt = await getRuntime()
  const blocked = guardRequest(req, rt)
  if (blocked) return blocked
  try {
    const user = await requireAuth(req, rt)
    await enforceRateLimit(rt.store, 'api:' + ipKey(req, rt), 240)
    const scope = await requireScope(req, rt.store, user.id)
    const body = await req.json()
    const action = requestSchema.parse(body)
    const key = z.string().regex(/^[\w-]{10,64}$/).parse(req.headers.get('idempotency-key'))
    const result = await executeCommand(rt.store, rt.desk, scope, action, key)
    const res = NextResponse.json(result)
    setEmptyCookie(res, false, rt.env)
    return res
  } catch (err) {
    return handleError(err)
  }
}
