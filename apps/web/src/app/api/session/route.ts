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
  isJudgeUnlocked,
  requireScope,
  setJudgeCookie,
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
      await enforceRateLimit(rt.store, 'local:' + key, rt.env.VOICE_MODE === 'off' ? 60 : 15, 3_600_000)
      id = await rt.store.create(key)
      created = true
    }
    const [data, config] = await Promise.all([snapshot(rt.store, id), buildMeta(rt.env, rt.store)])
    const res = NextResponse.json({
      data,
      config,
      samples: rt.samples,
      judgeUnlocked: isJudgeUnlocked(req, rt, id),
    })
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
    await enforceRateLimit(rt.store, 'api:' + ipKey(req, rt), 240)
    const id = await requireScope(req, rt.store)
    await rt.store.write(async () => {
      await rt.store.lockScope(id)
      if (await rt.store.hasActiveCall(id, rt.store.clock() - limits.callSeconds * 1000))
        throw new Conflict('End your active call before clearing this session.')
      await rt.store.deleteSandbox(id)
    })
    const res = NextResponse.json({ ok: true })
    setSessionCookie(res, '', rt.env)
    setJudgeCookie(res, '', rt.env)
    return res
  } catch (err) {
    return handleError(err)
  }
}
