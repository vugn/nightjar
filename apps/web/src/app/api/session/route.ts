import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { seedRoleWorkspace } from '../../../../../../packages/core/auth.ts'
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
  requireAuth,
  requireScope,
  setEmptyCookie,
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
    const user = await requireAuth(req, rt)
    const key = ipKey(req, rt)
    await enforceRateLimit(rt.store, 'api:' + key, 240)
    let id = (await getSessionScope(req, rt.store, user.id))?.id
    let created = false
    const keepEmpty = req.cookies.get('nightjar_empty')?.value === '1'
    if (!id) {
      await enforceRateLimit(rt.store, 'local:' + key, rt.env.VOICE_MODE === 'off' ? 60 : 15, 3_600_000)
      id = await rt.store.create(key, user.id)
      created = true
      if (!keepEmpty) {
        await seedRoleWorkspace(rt.store, rt.desk, id, user.role)
      }
    }
    const [data, config] = await Promise.all([snapshot(rt.store, id), buildMeta(rt.env, rt.store)])
    const res = NextResponse.json({ user, data, config, samples: rt.samples })
    if (created) setSessionCookie(res, id, rt.env)
    return res
  } catch (err) {
    return handleError(err)
  }
}

export async function POST(req: NextRequest) {
  const rt = await getRuntime()
  const blocked = guardRequest(req, rt)
  if (blocked) return blocked
  try {
    const user = await requireAuth(req, rt)
    const key = ipKey(req, rt)
    await enforceRateLimit(rt.store, 'api:' + key, 240)
    const body = z.strictObject({ action: z.literal('reseed') }).parse(await req.json())
    let id = (await getSessionScope(req, rt.store, user.id))?.id
    let created = false
    if (!id) {
      id = await rt.store.create(key, user.id)
      created = true
    }
    if (body.action === 'reseed') {
      await seedRoleWorkspace(rt.store, rt.desk, id, user.role)
    }
    const [data, config] = await Promise.all([snapshot(rt.store, id), buildMeta(rt.env, rt.store)])
    const res = NextResponse.json({ user, data, config, samples: rt.samples })
    if (created) setSessionCookie(res, id, rt.env)
    setEmptyCookie(res, false, rt.env)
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
    const user = await requireAuth(req, rt)
    await enforceRateLimit(rt.store, 'api:' + ipKey(req, rt), 240)
    const id = await requireScope(req, rt.store, user.id)
    await rt.store.write(async () => {
      await rt.store.lockScope(id)
      if (await rt.store.hasActiveCall(id, rt.store.clock() - limits.callSeconds * 1000))
        throw new Conflict('End your active call before clearing this session.')
      await rt.store.deleteSandbox(id)
    })
    const res = NextResponse.json({ ok: true })
    setSessionCookie(res, '', rt.env)
    setEmptyCookie(res, true, rt.env)
    return res
  } catch (err) {
    return handleError(err)
  }
}
