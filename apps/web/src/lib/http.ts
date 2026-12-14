import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { Conflict } from '../../../../packages/dispatch/state.ts'
import { Limited } from '../../../../packages/core/commands.ts'
import { digest, validJudgeToken } from '../../../../packages/core/security.ts'
import type { Env } from '../../../../packages/core/env.ts'
import type { Store } from '../../../../packages/db/interface.ts'
import type { NightjarRuntime } from './runtime.ts'

export class Forbidden extends Error {}

export function clientIp(req: NextRequest, e: Env): string {
  const xff = req.headers.get('x-forwarded-for')
  const xri = req.headers.get('x-real-ip')
  if (e.TRUST_ONE_PROXY === 'true') {
    if (xri) return xri.trim()
    if (xff) {
      const parts = xff
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean)
      return parts.at(-1) || '127.0.0.1'
    }
  } else if (e.TRUST_LOOPBACK_PROXY === 'true' && xff) {
    const parts = xff
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
    return parts.at(-1) || '127.0.0.1'
  }
  return xri?.trim() || '127.0.0.1'
}

export function ipKey(req: NextRequest, runtime: NightjarRuntime) {
  return digest(runtime.env.TWILIO_AUTH_TOKEN || runtime.randomSalt, clientIp(req, runtime.env))
}

export function expectedOrigin(req: NextRequest, e: Env) {
  if (e.PUBLIC_URL) return e.PUBLIC_URL
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host') || '127.0.0.1:3000'
  const proto =
    req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() ||
    (req.nextUrl.protocol.replace(':', '') || 'http')
  return proto + '://' + host
}

export function guardRequest(req: NextRequest, runtime: NightjarRuntime): NextResponse | null {
  const origin = req.headers.get('origin')
  const expected = expectedOrigin(req, runtime.env)
  if ((origin && origin !== expected) || req.headers.get('sec-fetch-site') === 'cross-site') {
    return NextResponse.json({ error: 'Invalid origin.' }, { status: 403 })
  }
  if (req.method !== 'GET' && req.headers.get('x-nightjar') !== '1') {
    return NextResponse.json({ error: 'Invalid client.' }, { status: 403 })
  }
  return null
}

export async function enforceRateLimit(s: Store, key: string, max: number, ms = 60_000) {
  if (!(await s.quota(key, max, ms))) throw new Limited()
}

export async function getSessionScope(req: NextRequest, s: Store) {
  const id = req.cookies.get('nightjar')?.value
  if (!id || !/^[a-f0-9]{40}$/.test(id)) return undefined
  return s.scope(id)
}

export async function requireScope(req: NextRequest, s: Store) {
  const row = await getSessionScope(req, s)
  if (!row) throw new Conflict('Session expired. Reload to start again.')
  return row.id
}

export function isJudgeUnlocked(req: NextRequest, rt: NightjarRuntime, scope: string) {
  return validJudgeToken(rt.env, scope, req.cookies.get('nightjar_judge')?.value)
}

export function requireJudgeAccess(req: NextRequest, rt: NightjarRuntime, scope: string) {
  if (!isJudgeUnlocked(req, rt, scope)) {
    throw new Forbidden('Enter the judge access code to start a live Twilio call.')
  }
}

export function setSessionCookie(res: NextResponse, id: string, e: Env) {
  res.cookies.set('nightjar', id, {
    path: '/',
    httpOnly: true,
    sameSite: 'strict',
    maxAge: id ? 86400 : 0,
    secure: Boolean(e.PUBLIC_URL),
  })
}

export function setJudgeCookie(res: NextResponse, token: string, e: Env) {
  res.cookies.set('nightjar_judge', token, {
    path: '/',
    httpOnly: true,
    sameSite: 'strict',
    maxAge: token ? 86400 : 0,
    secure: Boolean(e.PUBLIC_URL),
  })
}

export function handleError(err: unknown) {
  const invalid = err instanceof z.ZodError || err instanceof SyntaxError
  const status = invalid
    ? 400
    : err instanceof Forbidden
      ? 403
      : err instanceof Conflict
        ? 409
        : err instanceof Limited
          ? 429
          : 500
  if (status === 500) console.error('API request failed:', err instanceof Error ? err.message : err)
  return NextResponse.json(
    {
      error: invalid
        ? 'Check the submitted values.'
        : err instanceof Forbidden || err instanceof Conflict
          ? err.message
          : status === 429
            ? 'Demo limit reached. Please try again later.'
            : 'Something went wrong. Try again.',
    },
    { status },
  )
}
