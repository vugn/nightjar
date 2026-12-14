import { createHash, timingSafeEqual } from 'node:crypto'
import twilio from 'twilio'
import { voiceOrigin, type Env } from './env.ts'
import { digest } from './security.ts'

export type SpeechSynth = (env: Env, text: string, language: 'en' | 'es') => Promise<Buffer | undefined>

type Entry = { buf: Buffer; expires: number }
type SayTarget = {
  play: (url: string) => unknown
  say: (attributes: ReturnType<typeof sayOptions>, message: string) => unknown
}

const INSTRUCTIONS: Record<'en' | 'es', string> = {
  en: 'You are Nora, a warm, calm, attentive night property dispatcher on a live phone call. Speak naturally with human pacing and clear phrasing, never robotic or stiff.',
  es: 'Eres Nora, una despachadora nocturna cálida, tranquila y clara en una llamada real. Habla con ritmo humano natural y claridad, nunca robótica.',
}

export function sayOptions(language: 'en' | 'es' = 'en') {
  return language === 'es'
    ? ({ language: 'es-US', voice: 'Google.es-US-Chirp3-HD-Aoede' } as const)
    : ({ language: 'en-US', voice: 'Google.en-US-Chirp3-HD-Aoede' } as const)
}

export async function openaiSpeech(env: Env, text: string, language: 'en' | 'es'): Promise<Buffer | undefined> {
  if (env.VOICE_MODE !== 'gpt-live' || !env.OPENAI_API_KEY.startsWith('sk-') || !text.trim()) return undefined
  try {
    const res = await fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + env.OPENAI_API_KEY,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini-tts',
        voice: 'marin',
        input: text,
        response_format: 'mp3',
        instructions: INSTRUCTIONS[language],
      }),
      signal: AbortSignal.timeout(4000),
    })
    if (!res.ok) return undefined
    const buf = Buffer.from(await res.arrayBuffer())
    return buf.length > 0 ? buf : undefined
  } catch {
    return undefined
  }
}

export function signSpeech(e: Env, hash: string, expires: number) {
  const mac = Buffer.from(digest(e.TWILIO_AUTH_TOKEN, 'tts:' + hash + ':' + expires), 'hex')
  return hash + '.' + expires + '.' + mac.toString('base64url')
}

export function verifySpeech(e: Env, token: string, now: number) {
  const [hash, exp] = token.split('.')
  if (!hash || !/^[0-9a-f]{24}$/.test(hash) || !exp || !/^\d{13}$/.test(exp) || Number(exp) <= now) return undefined
  const expected = Buffer.from(signSpeech(e, hash, Number(exp)))
  if (expected.length === Buffer.byteLength(token) && timingSafeEqual(expected, Buffer.from(token))) return hash
  return undefined
}

export class SpeechCache {
  private entries = new Map<string, Entry>()
  private inflight = new Map<string, Promise<Buffer | undefined>>()
  private synth: SpeechSynth
  private maxEntries: number
  private ttlMs: number

  constructor(synth: SpeechSynth = openaiSpeech, maxEntries = 128, ttlMs = 3_600_000) {
    this.synth = synth
    this.maxEntries = maxEntries
    this.ttlMs = ttlMs
  }

  keyFor(text: string, language: 'en' | 'es') {
    return createHash('sha256').update('marin:' + language + ':' + text).digest('hex').slice(0, 24)
  }

  get(hash: string, now: number): Buffer | undefined {
    const entry = this.entries.get(hash)
    if (!entry) return undefined
    if (entry.expires <= now) {
      this.entries.delete(hash)
      return undefined
    }
    this.entries.delete(hash)
    this.entries.set(hash, entry)
    return entry.buf
  }

  async urlFor(env: Env, text: string, language: 'en' | 'es', now: number): Promise<string | undefined> {
    const origin = voiceOrigin(env)
    if (!origin || !text.trim() || !env.TWILIO_AUTH_TOKEN) return undefined
    const hash = this.keyFor(text, language)
    let buf = this.get(hash, now)
    if (!buf) {
      let pending = this.inflight.get(hash)
      if (!pending) {
        pending = this.synth(env, text, language).finally(() => this.inflight.delete(hash))
        this.inflight.set(hash, pending)
      }
      buf = await pending
      if (!buf || buf.length === 0) return undefined
      if (this.entries.has(hash)) this.entries.delete(hash)
      while (this.entries.size >= this.maxEntries) {
        const oldest = this.entries.keys().next().value
        if (!oldest) break
        this.entries.delete(oldest)
      }
      this.entries.set(hash, { buf, expires: now + this.ttlMs })
    }
    return origin + '/voice/tts/' + signSpeech(env, hash, now + 600_000) + '.mp3'
  }

  async warm(env: Env, prompts: readonly { text: string; language: 'en' | 'es' }[], now: number) {
    await Promise.allSettled(prompts.map((p) => this.urlFor(env, p.text, p.language, now)))
  }
}

export async function speak(
  target: SayTarget,
  env: Env,
  text: string,
  language: 'en' | 'es',
  now: number,
  cache?: SpeechCache,
) {
  const url = cache ? await cache.urlFor(env, text, language, now) : undefined
  if (url) target.play(url)
  else target.say(sayOptions(language), text)
}

export async function goodbyeSpeech(
  env: Env,
  text?: string,
  language: 'en' | 'es' = 'en',
  now = Date.now(),
  cache?: SpeechCache,
) {
  const r = new twilio.twiml.VoiceResponse()
  if (text) await speak(r, env, text, language, now, cache)
  r.hangup()
  return r.toString()
}
