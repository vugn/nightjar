import { type NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { safeId } from '../../../../../../../packages/core/commands.ts'
import { deviceAction, deviceView, findDevice, isLive } from '../../../../../../../packages/core/devices.ts'
import { browserOn } from '../../../../../../../packages/core/env.ts'
import { browserToken } from '../../../../../../../packages/core/security.ts'
import { uid } from '../../../../../../../packages/db/interface.ts'
import { enforceRateLimit, guardRequest, handleError, ipKey } from '../../../../lib/http.ts'
import { getRuntime } from '../../../../lib/runtime.ts'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const body = z.strictObject({
  // True once Twilio has registered this browser, so the role only counts as real when it can ring.
  ready: z.boolean(),
  token: z.boolean().optional(),
  action: z.enum(['decline', 'arrived', 'withdraw']).optional(),
})

// The key in the link is this device's only credential. It reaches one role, never the session behind it.
export async function POST(req: NextRequest, context: { params: Promise<{ key: string }> }) {
  const rt = await getRuntime()
  const blocked = guardRequest(req, rt)
  if (blocked) return blocked
  try {
    await enforceRateLimit(rt.store, 'join:' + ipKey(req, rt), 600)
    const key = safeId.parse((await context.params).key)
    const input = body.parse(await req.json())
    const ended = () =>
      NextResponse.json({ error: 'This link has ended. Ask for a new one.' }, { status: 410 })
    const device = await findDevice(rt.calls, key)
    if (!device) return ended()
    let token: string | undefined
    if (input.token) {
      if (!browserOn(rt.env))
        return NextResponse.json({ error: 'Phone calling is offline.' }, { status: 503 })
      await enforceRateLimit(rt.store, 'ring:' + key, 30, 3_600_000)
      device.target ??= 'client:nj_' + uid()
      await rt.store.updateDevice(device.scope, device.staff, { target: device.target })
      token = browserToken(rt.env, device.target.slice(7), false)
    }
    if (input.action) await deviceAction(rt.calls, device, input.action)
    const now = rt.store.clock()
    if (input.ready && device.target && (now - device.seen > 5000 || !isLive(device, now)))
      await rt.store.updateDevice(device.scope, device.staff, { seen: now })
    const view = await deviceView(rt.calls, device)
    return view ? NextResponse.json({ view, token }) : ended()
  } catch (err) {
    return handleError(err)
  }
}
