import twilio from 'twilio'
import WebSocket from 'ws'
import { voiceOrigin, type Env } from './env.ts'
import { uid } from '../db/interface.ts'

// The synthetic SID is never registered or dialed. This event cannot advance any call.
export async function signedHttp(e: Env) {
  const url = voiceOrigin(e) + '/voice/status'
  const form = {
    AccountSid: e.TWILIO_ACCOUNT_SID,
    CallSid: 'CA' + uid().slice(0, 32),
    CallStatus: 'initiated',
  }
  const result = await fetch(url, {
    method: 'POST',
    body: new URLSearchParams(form),
    redirect: 'error',
    headers: { 'x-twilio-signature': twilio.getExpectedTwilioSignature(e.TWILIO_AUTH_TOKEN, url, form) },
    signal: AbortSignal.timeout(8000),
  })
  return result.ok && (await result.text()).includes('<Hangup')
}

// A valid WebSocket signature must upgrade. An unissued stream ID must then be refused before audio starts.
export function signedUpgrade(e: Env) {
  const url = voiceOrigin(e) + '/voice/socket/' + uid()
  return new Promise<boolean>((resolve) => {
    const ws = new WebSocket(url.replace(/^http/, 'ws'), {
      handshakeTimeout: 7000,
      followRedirects: false,
      headers: { 'x-twilio-signature': twilio.getExpectedTwilioSignature(e.TWILIO_AUTH_TOKEN, url, {}) },
    })
    const deadline = setTimeout(() => {
      ws.terminate()
      resolve(false)
    }, 8500)
    ws.on('error', () => {
      clearTimeout(deadline)
      resolve(false)
    })
    ws.once('close', (code) => {
      clearTimeout(deadline)
      resolve(code === 1008)
    })
  })
}
