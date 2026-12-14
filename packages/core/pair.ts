import { randomInt } from 'node:crypto'
import { Conflict } from '../dispatch/state.ts'
import type { Calls, Call, Role } from './calls.ts'
import { digest, type Form } from './security.ts'
import { voice, english } from './inbound.ts'
import { voiceOrigin } from './env.ts'

const hash = (calls: Calls, code: string) => digest(calls.env.TWILIO_AUTH_TOKEN, 'link:' + code)

export async function issueCode(calls: Calls, scope: string, role: Role = 'report') {
  const s = calls.store
  return s.write(async () => {
    await s.lockScope(scope)
    const viewer = await s.scope(scope)
    const existingLink = await s.getPhoneLinkByScope(scope)
    const oldSid = existingLink?.sid ?? null
    if (!viewer || viewer.target?.startsWith('client:'))
      throw new Conflict('Use a fresh session to link a phone.')
    if (oldSid) {
      if (role === 'report') throw new Conflict('Choose a return role for this phone.')
      if (!(await calls.identity(oldSid))?.peer)
        throw new Conflict('A return call requires a visible caller ID.')
      if (await s.hasActiveCall(scope)) throw new Conflict('Finish the current call first.')
      await s.setNextCallerRole(oldSid, role)
    } else if (role !== 'report' || viewer.target || (await s.hasAnyCall(scope))) {
      throw new Conflict('Link a new report before using a return role.')
    }
    const code = String(randomInt(100_000_000)).padStart(8, '0')
    const expires = Math.min(viewer.expires, s.clock() + 300_000)
    await s.upsertPhoneLink(scope, hash(calls, code), expires)
    return { code, expires }
  })
}

// Ordinary calls go straight to Nora. Only add a keypad prompt while someone is waiting for a link.
export async function offerLink(calls: Calls, form: Form) {
  const s = calls.store
  if (form.From?.startsWith('client:') || !(await s.hasPendingPhoneLink())) return
  const xml = voice()
  xml
    .gather({
      input: ['dtmf'],
      numDigits: 8,
      timeout: 3,
      actionOnEmptyResult: true,
      action: voiceOrigin(calls.env) + '/voice/pair',
      method: 'POST',
    })
    .say(
      english,
      'To show this demo call on your own screen, enter your eight digit web code. Otherwise stay on the line.',
    )
  return xml.toString()
}

// Only the new inbound leg moves. A code authorizes viewing, never dialing, and brings no prior history with it.
export async function attachPhone(calls: Calls, c: Call, code?: string) {
  const s = calls.store
  if (
    !code ||
    !/^\d{8}$/.test(code) ||
    (await calls.read(c.sid)).turns ||
    (await s.hasReceipt(c.scope, 'pair:' + c.sid))
  )
    return c
  const original = await s.scope(c.scope)
  if (!original || original.target?.startsWith('client:')) return c
  const link = await s.findPhoneLinkBySecret(hash(calls, code))
  if (!link || link.scope === c.scope) return c
  const viewer = await s.scope(link.scope)
  if (!viewer) return c
  await s.lockScope(link.scope)
  if (link.sid) {
    const first = await calls.identity(link.sid)
    if (!first?.peer || first.peer !== (await calls.identity(c.sid))?.peer || !first.next_role) return c
    await s.updateCallerRole(c.sid, first.next_role)
    await s.setNextCallerRole(link.sid, null)
    await s.consumePhoneLink(link.scope)
  } else {
    if (viewer.target || (await s.hasAnyCall(link.scope))) return c
    await s.consumePhoneLink(link.scope, c.sid)
    await s.updateSandboxPhoneLink(link.scope, original.target, original.can_call, original.muted)
  }
  await s.updateCallScope(c.sid, link.scope)
  await s.moveReceiptScope(c.scope, link.scope, 'in:' + c.sid)
  if (!(await s.hasAnyCall(c.scope)) && !(await s.tickets(c.scope)).length) await s.deleteSandbox(c.scope)
  return { ...c, scope: link.scope }
}
