import { type NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { inviteDevice } from '../../../../../../packages/core/devices.ts'
import { browserOn } from '../../../../../../packages/core/env.ts'
import { enforceRateLimit, guardRequest, handleError, ipKey, requireScope } from '../../../lib/http.ts'
import { getRuntime } from '../../../lib/runtime.ts'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const staff = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/)

export async function POST(req: NextRequest) {
  const rt = await getRuntime()
  const blocked = guardRequest(req, rt)
  if (blocked) return blocked
  try {
    const ip = ipKey(req, rt)
    await enforceRateLimit(rt.store, 'api:' + ip, 240)
    const scope = await requireScope(req, rt.store)
    if (!browserOn(rt.env)) return NextResponse.json({ error: 'Phone calling is offline.' }, { status: 503 })
    await enforceRateLimit(rt.store, 'invite:' + ip, 40, 3_600_000)
    const input = z.strictObject({ staff }).parse(await req.json())
    return NextResponse.json({ key: await inviteDevice(rt.calls, scope, input.staff) })
  } catch (err) {
    return handleError(err)
  }
}

export async function DELETE(req: NextRequest) {
  const rt = await getRuntime()
  const blocked = guardRequest(req, rt)
  if (blocked) return blocked
  try {
    await enforceRateLimit(rt.store, 'api:' + ipKey(req, rt), 240)
    const scope = await requireScope(req, rt.store)
    await rt.store.removeDevice(scope, staff.parse(req.nextUrl.searchParams.get('staff')))
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleError(err)
  }
}
