import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { browserOn } from '../../../../../../../packages/core/env.ts'
import { browserToken, callbacks, validRenewal } from '../../../../../../../packages/core/security.ts'
import {
  enforceRateLimit,
  guardRequest,
  handleError,
  ipKey,
  requireJudgeAccess,
  requireScope,
} from '../../../../lib/http.ts'
import { getRuntime } from '../../../../lib/runtime.ts'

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
    const row = await rt.store.scope(scope)
    await enforceRateLimit(rt.store, 'refresh:' + scope, 3)
    const { until, key } = z
      .strictObject({ until: z.int(), key: z.string().length(64) })
      .parse(await req.json())
    const valid =
      browserOn(rt.env) &&
      row?.target?.startsWith('client:') &&
      !row.muted &&
      (await callbacks(rt.env, rt.store)) &&
      validRenewal(rt.env, scope, row.target, until, key, rt.store.clock())
    if (!valid || !row?.target)
      return NextResponse.json({ error: 'Registration expired.' }, { status: 403 })
    const expected = (await rt.store.tickets(scope)).some(
      (t) =>
        t.channel === 'voice' &&
        (t.consent || t.playTech) &&
        ['DISPATCHING', 'ARRIVAL_CHECK', 'EN_ROUTE', 'UNCOVERED'].includes(t.state),
    )
    return NextResponse.json({ token: expected ? browserToken(rt.env, row.target.slice(7)) : null })
  } catch (err) {
    return handleError(err)
  }
}
