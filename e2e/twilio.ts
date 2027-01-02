import { randomBytes } from 'node:crypto'
import { type BrowserContext, type Page, request } from '@playwright/test'
import twilio from 'twilio'
import type { Carrier } from '../packages/core/outbound.ts'

type Options = Parameters<Carrier['create']>[0]
type Line = { page: Page; ring: (on: boolean) => Promise<void> }

const plain = (xml: string) =>
  xml
    .replaceAll('&apos;', "'")
    .replaceAll('&quot;', '"')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Replaces @twilio/voice-sdk in the page. Every event goes to the stand-in below. */
function sdk() {
  type Wire = (id: string, event: string, data?: string) => Promise<void>
  const w = window as unknown as {
    nightjarWire: Wire
    nightjarRing: Record<string, (on: boolean) => void>
    __nightjarVoiceSdk: unknown
  }
  w.nightjarRing = {}
  class Call extends EventTarget {
    id: string
    constructor(id: string) {
      super()
      this.id = id
    }
    on(name: string, fn: EventListener) {
      this.addEventListener(name, fn)
    }
    say(name: string) {
      this.dispatchEvent(new Event(name))
    }
    status() {
      return 'open'
    }
    accept() {
      void w.nightjarWire(this.id, 'accept')
      this.say('accept')
    }
    reject() {
      void w.nightjarWire(this.id, 'reject')
      this.say('reject')
    }
    disconnect() {
      void w.nightjarWire(this.id, 'hangup')
      this.say('disconnect')
    }
    mute(on: boolean) {
      document.body.dataset.muted = String(on)
    }
    sendDigits(digits: string) {
      void w.nightjarWire(this.id, 'digits', digits)
    }
  }
  class Device {
    id: string
    call?: Call
    hear: Record<string, (c?: Call) => void> = {}
    constructor(token: string) {
      this.id = JSON.parse(
        atob(token.split('.')[1]!.replaceAll('-', '+').replaceAll('_', '/')),
      ).grants.identity
    }
    on(name: string, fn: (c?: Call) => void) {
      this.hear[name] = fn
    }
    async register() {
      w.nightjarRing[this.id] = (on) => {
        if (!on) return this.call?.say('disconnect')
        this.call = new Call(this.id)
        this.hear.incoming?.(this.call)
      }
      await w.nightjarWire(this.id, 'register')
      this.hear.registered?.()
    }
    async connect({ params }: { params: { DeskRole: string } }) {
      this.call = new Call(this.id)
      void w.nightjarWire(this.id, 'connect', params.DeskRole)
      return this.call
    }
    updateToken() {}
    destroy() {
      delete w.nightjarRing[this.id]
    }
  }
  w.__nightjarVoiceSdk = { Device }
  // Test browsers have no microphone to ask for.
  if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async () => new MediaStream()
}

/**
 * Twilio as far as Nightjar can tell: it signs webhooks, follows TwiML and rings browser phones.
 * It never dials anyone. `stream` plays the audio side of a media stream until Nightjar closes it, and `pace` slows
 * the calls down for screenshots.
 */
export async function fakeTwilio(at: {
  url: string
  account: string
  token: string
  phone: string
  stream?: (path: string, sid: string) => Promise<void>
  pace?: number
}) {
  const api = await request.newContext({ ignoreHTTPSErrors: true })
  const lines = new Map<string, Line>()
  const calls = new Map<string, ReturnType<typeof start>>()
  const placed: { options: Options; said: string[] }[] = []
  const newSid = () => 'CA' + randomBytes(16).toString('hex')
  let closed = false

  async function post(path: string, form: Record<string, string>) {
    const url = new URL(path, at.url).href
    const signature = twilio.getExpectedTwilioSignature(at.token, url, form)
    const res = await api.post(url, { form, headers: { 'x-twilio-signature': signature } })
    if (!res.ok()) throw Error(res.status() + ' from ' + path)
    return res.text()
  }

  /** One leg, from the first webhook to the last. */
  function start(sid: string, from: string, done: string, over?: () => void) {
    const said: string[] = []
    let action: string | undefined
    let most = 1
    let typed = ''
    let ended = false
    const fields = { AccountSid: at.account, CallSid: sid, From: from, To: at.phone, FromCountry: 'US' }
    const end = async (status = 'completed') => {
      if (ended) return
      ended = true
      await post(done, { ...fields, CallStatus: status, SequenceNumber: '9' })
      over?.()
    }
    async function go(path: string, extra: Record<string, string> = {}): Promise<void> {
      let xml = await post(path, { ...fields, ...extra })
      for (;;) {
        for (const m of xml.matchAll(/<Say[^>]*>([^<]*)</g)) said.push(plain(m[1]!))
        const stream = /<Stream[^>]*url="([^"]*)"/.exec(xml)?.[1]
        if (stream) {
          await at.stream!(new URL(plain(stream)).pathname, sid)
          if (ended || closed) return
          xml = await post(plain(/<Connect[^>]*action="([^"]*)"/.exec(xml)![1]!), fields)
          continue
        }
        const gather = /<Gather[^>]*>/.exec(xml)?.[0]
        action = gather && plain(/action="([^"]*)"/.exec(gather)![1]!)
        most = Number(/numDigits="(\d+)"/.exec(gather ?? '')?.[1] ?? 99)
        typed = ''
        if (action) return
        const next = /<Redirect[^>]*>([^<]*)</.exec(xml)?.[1]
        if (!next) return end()
        await wait(at.pace ?? 600)
        if (ended || closed) return
        xml = await post(plain(next), fields)
      }
    }
    return {
      said,
      go,
      end,
      async press(digits: string) {
        for (const d of digits) {
          if (d !== '#') typed += d
          if ((typed.length === most || d === '#') && action) await go(action, { Digits: typed })
        }
      },
    }
  }

  const carrier: Carrier = {
    async create(options) {
      const sid = newSid()
      place(options, sid)
      return { sid }
    },
    async inspect() {
      throw Error('No external calls')
    },
    async stop() {},
  }
  /** An outgoing call Nightjar asked for. Only browser phones can ring. */
  function place(options: Options, sid: string) {
    const id = options.to.replace('client:', '')
    const line = lines.get(id)
    const call = start(sid, at.phone, options.statusCallback!, () => void line?.ring(false).catch(() => {}))
    placed.push({ options, said: call.said })
    if (!line) return void call.end('failed')
    calls.set(id, Object.assign(call, { answer: () => call.go(options.url!) }))
    setTimeout(() => void line.ring(true).catch(() => call.end('failed')), 50)
  }

  return {
    carrier,
    place,
    /** Every call Nightjar placed, with what it said on each. */
    placed,
    /** Call before the page loads. */
    async install(context: BrowserContext) {
      await context.addInitScript(sdk)
      await context.exposeBinding('nightjarWire', async ({ page }, id: string, event: string, data = '') => {
        if (event === 'register')
          return void lines.set(id, {
            page,
            ring: (on) =>
              page.evaluate(
                ([i, o]) =>
                  (window as unknown as { nightjarRing: Record<string, (on: boolean) => void> }).nightjarRing[
                    i
                  ]?.(o),
                [id, on] as const,
              ),
          })
        if (event === 'connect') {
          const call = start(
            newSid(),
            'client:' + id,
            '/voice/status',
            () =>
              void lines
                .get(id)
                ?.ring(false)
                .catch(() => {}),
          )
          calls.set(id, call)
          return call.go('/voice/inbound', { DeskRole: data })
        }
        const call = calls.get(id)
        if (event === 'accept') return (call as unknown as { answer: () => Promise<void> }).answer()
        if (event === 'reject') return call?.end('busy')
        if (event === 'hangup') return call?.end()
        if (event === 'digits') return call?.press(data)
      })
    },
    /** Somebody dials Nora from an ordinary phone. */
    async dial(from: string) {
      const call = start(newSid(), from, '/voice/status')
      await call.go('/voice/inbound')
      return call
    },
    async close() {
      closed = true
      await api.dispose()
    },
  }
}
