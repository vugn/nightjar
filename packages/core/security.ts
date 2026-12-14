import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import twilio from 'twilio'
import { voiceOrigin, type Env } from './env.ts'
import type { Store } from '../db/interface.ts'

export type Form = Record<string, string>
export const sidValid = (sid?: string) => !!sid && /^CA[a-f\d]{32}$/i.test(sid)
export const digest = (key: string, value: string) => createHmac('sha256', key).update(value).digest('hex')

export function validate(e: Env, url: string, header: string | string[] | undefined, body?: Form) {
  if (e.VOICE_MODE === 'off' || !header || typeof header !== 'string') return false
  if (
    body &&
    ((url !== '/voice/usage' && !sidValid(body.CallSid)) || body.AccountSid !== e.TWILIO_ACCOUNT_SID)
  )
    return false
  const path = voiceOrigin(e) + url
  const urls = body
    ? [path]
    : [path, path + '/', path.replace('https:', 'wss:'), path.replace('https:', 'wss:') + '/']
  return urls.some((u) => twilio.validateRequest(e.TWILIO_AUTH_TOKEN, header, u, body ?? {}))
}

export function sign(e: Env, id: string, expires: number) {
  const mac = Buffer.from(digest(e.TWILIO_AUTH_TOKEN, 'outbound:' + id + ':' + expires), 'hex')
  return id + '.' + expires + '.' + mac.toString('base64url')
}

export function verify(e: Env, token: string, now: number) {
  const [id, exp] = token.split('.')
  if (!id || !/^[0-9a-f]{40}$/.test(id) || !exp || !/^\d{13}$/.test(exp) || Number(exp) <= now) return
  const expected = Buffer.from(sign(e, id, Number(exp)))
  if (expected.length === Buffer.byteLength(token) && timingSafeEqual(expected, Buffer.from(token))) return id
}

export async function paused(s: Store) {
  return (await s.getSetting('pause')) === '1'
}

export async function callbacks(e: Env, s: Store) {
  return e.VOICE_MODE !== 'off' && e.DEMO_CALLBACKS_ENABLED === 'true' && !(await paused(s))
}

export async function verifyTurnstile(e: Env, token: string) {
  if (!token || token.length > 2048 || !e.TURNSTILE_SECRET_KEY) return false
  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: new URLSearchParams({ secret: e.TURNSTILE_SECRET_KEY, response: token }),
      signal: AbortSignal.timeout(4000),
    })
    const data = (await response.json()) as { success: boolean; hostname: string; action: string }
    return (
      response.ok &&
      data.success &&
      data.hostname === new URL(e.PUBLIC_URL).hostname &&
      data.action === 'call'
    )
  } catch {
    return false
  }
}

export function browserToken(e: Env, identity: string) {
  const Token = twilio.jwt.AccessToken
  const token = new Token(e.TWILIO_ACCOUNT_SID, e.TWILIO_API_KEY, e.TWILIO_API_SECRET, { identity, ttl: 900 })
  token.addGrant(
    new Token.VoiceGrant({ outgoingApplicationSid: e.TWILIO_TWIML_APP_SID, incomingAllow: true }),
  )
  return token.toJwt()
}

// A verified browser may keep its own registration alive for the ETA + arrival check.
export function renewalKey(e: Env, scope: string, target: string, until: number) {
  return digest(e.TWILIO_AUTH_TOKEN, ['refresh', scope, target, until].join(':'))
}

export function validRenewal(e: Env, scope: string, target: string, until: number, key: string, now: number) {
  return (
    now < until &&
    /^[a-f0-9]{64}$/.test(key) &&
    timingSafeEqual(Buffer.from(key), Buffer.from(renewalKey(e, scope, target, until)))
  )
}

export function judgeToken(e: Env, scope: string) {
  return digest(e.JUDGE_ACCESS_CODE + ':' + (e.TWILIO_AUTH_TOKEN || 'nightjar'), 'judge:' + scope)
}

export function validJudgeCode(e: Env, candidate: string) {
  if (!e.JUDGE_ACCESS_CODE) return true
  const expected = createHash('sha256').update(e.JUDGE_ACCESS_CODE).digest()
  const actual = createHash('sha256').update(candidate).digest()
  return timingSafeEqual(expected, actual)
}

export function validJudgeToken(e: Env, scope: string, token: string | undefined) {
  if (!e.JUDGE_ACCESS_CODE) return true
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return false
  return timingSafeEqual(Buffer.from(token), Buffer.from(judgeToken(e, scope)))
}
