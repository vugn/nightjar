import { NextRequest, NextResponse } from 'next/server'
import { replay } from '../../../../../../../packages/core/brief.ts'
import { safeId } from '../../../../../../../packages/core/commands.ts'
import { enforceRateLimit, guardRequest, handleError, ipKey, requireAuth, requireScope } from '../../../../lib/http.ts'
import { getRuntime } from '../../../../lib/runtime.ts'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const rt = await getRuntime()
  const blocked = guardRequest(req, rt)
  if (blocked) return blocked
  try {
    const user = await requireAuth(req, rt)
    await enforceRateLimit(rt.store, 'api:' + ipKey(req, rt), 240)
    const scope = await requireScope(req, rt.store, user.id)
    const { id } = await context.params
    const t = await rt.store.ticket(scope, safeId.parse(id))
    return NextResponse.json({ result: replay(t) })
  } catch (err) {
    return handleError(err)
  }
}
