import { NextRequest } from 'next/server'
import { downloadBrief } from '../../../../../../packages/core/brief.ts'
import { enforceRateLimit, guardRequest, handleError, ipKey, requireAuth, requireScope } from '../../../lib/http.ts'
import { getRuntime } from '../../../lib/runtime.ts'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const rt = await getRuntime()
  const blocked = guardRequest(req, rt)
  if (blocked) return blocked
  try {
    const user = await requireAuth(req, rt)
    await enforceRateLimit(rt.store, 'api:' + ipKey(req, rt), 240)
    const scope = await requireScope(req, rt.store, user.id)
    const text = downloadBrief(await rt.store.tickets(scope), rt.store.clock())
    return new Response(text, {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': 'attachment; filename="nightjar-morning.txt"',
        'Cache-Control': 'no-store',
      },
    })
  } catch (err) {
    return handleError(err)
  }
}
