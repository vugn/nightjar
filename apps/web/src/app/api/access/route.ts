import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { judgeToken, validJudgeCode } from '../../../../../../packages/core/security.ts'
import {
  Forbidden,
  enforceRateLimit,
  guardRequest,
  handleError,
  ipKey,
  requireScope,
  setJudgeCookie,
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
    await enforceRateLimit(rt.store, 'judge:' + key, 10, 600_000)
    const scope = await requireScope(req, rt.store)
    const { code } = z.strictObject({ code: z.string().trim().min(1).max(128) }).parse(await req.json())
    if (!rt.env.JUDGE_ACCESS_CODE) {
      return NextResponse.json({ unlocked: true })
    }
    if (!validJudgeCode(rt.env, code)) {
      throw new Forbidden('Invalid judge access code.')
    }
    const res = NextResponse.json({ unlocked: true })
    setJudgeCookie(res, judgeToken(rt.env, scope), rt.env)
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
    const res = NextResponse.json({ unlocked: false })
    setJudgeCookie(res, '', rt.env)
    return res
  } catch (err) {
    return handleError(err)
  }
}
