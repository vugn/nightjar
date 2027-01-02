import { NextRequest, NextResponse } from 'next/server'
import { buildMeta } from '../../../../../../packages/core/commands.ts'
import { snapshot } from '../../../../../../packages/core/snapshot.ts'
import { Conflict } from '../../../../../../packages/dispatch/state.ts'
import { limits } from '../../../../../../packages/triage/index.ts'
import {
  enforceRateLimit,
  getSessionScope,
  guardRequest,
  handleError,
  ipKey,
  requireScope,
  setSessionCookie,
} from '../../../lib/http.ts'
import { getRuntime } from '../../../lib/runtime.ts'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const rt = await getRuntime()
  const blocked = guardRequest(req, rt)
  if (blocked) return blocked
  try {
    const key = ipKey(req, rt)
    await enforceRateLimit(rt.store, 'api:' + key, 240)
    let id = (await getSessionScope(req, rt.store))?.id
    let created = false
    if (!id) {
      await enforceRateLimit(rt.store, 'local:' + key, 60, 3_600_000)
      id = await rt.store.create(key)
      created = true
    }
    const [data, config] = await Promise.all([snapshot(rt.store, id), buildMeta(rt.env, rt.store)])
    const res = NextResponse.json({ data, config, samples: rt.samples })
    if (created) setSessionCookie(res, id, rt.env)
    return res
  } catch (err) {
    return handleError(err)
  }
}

export async function DELETE(req: NextRequest) {
  const rt = await getRuntime()
  const blocked = guardRequest(req, rt)
  if (blocked) return blocked
  try {
    const key = ipKey(req, rt)
    await enforceRateLimit(rt.store, 'api:' + key, 240)
    const id = await requireScope(req, rt.store)
    const keepTeam = req.nextUrl.searchParams.get('keep') === 'team'
    const next = await rt.store.write(async () => {
      await rt.store.lockScope(id)
      if (await rt.store.hasActiveCall(id, rt.store.clock() - limits.callSeconds * 1000))
        throw new Conflict('End your active call before clearing this session.')
      let fresh = ''
      if (keepTeam) {
        // Another take with the same people: their phones stay connected, every report and call is erased.
        const row = await rt.store.scope(id)
        fresh = await rt.store.create(key)
        await rt.store.setSandboxRoster(fresh, row?.custom_staff ?? null, row?.duty_overrides ?? null)
        await rt.store.moveDevices(id, fresh)
      }
      await rt.store.deleteSandbox(id)
      return fresh
    })
    const res = NextResponse.json({ ok: true })
    setSessionCookie(res, next, rt.env)
    return res
  } catch (err) {
    return handleError(err)
  }
}
