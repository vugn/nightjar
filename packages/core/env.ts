import { z } from 'zod'

const modes = ['off', 'gpt-live', 'relay', 'ivr'] as const
const httpsOrigin = /^https:\/\/[a-z\d.-]+(:\d+)?$/i

const envSchema = z.object({
  VOICE_MODE: z.enum(modes).default('off'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  WEB_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  VOICE_PORT: z.coerce.number().int().min(1).max(65535).default(4187),
  WORKER_PORT: z.coerce.number().int().min(1).max(65535).default(4188),
  DATABASE_URL: z.string().default(''),
  PUBLIC_URL: z.string().default(''),
  VOICE_PUBLIC_URL: z.string().default(''),
  BETTER_AUTH_SECRET: z.string().default(''),
  TWILIO_ACCOUNT_SID: z.string().default(''),
  TWILIO_AUTH_TOKEN: z.string().default(''),
  TWILIO_PHONE_NUMBER: z.string().default(''),
  TWILIO_API_KEY: z.string().default(''),
  TWILIO_API_SECRET: z.string().default(''),
  TWILIO_TWIML_APP_SID: z.string().default(''),
  OPENAI_API_KEY: z.string().default(''),
  TURNSTILE_SECRET_KEY: z.string().default(''),
  TURNSTILE_SITE_KEY: z.string().default(''),
  LIVE_MODEL: z.string().min(1).default('gpt-live-1.1'),
  TEXT_MODEL: z.string().min(1).default('gpt-5.4-nano'),
  DEMO_CALLBACKS_ENABLED: z.enum(['true', 'false']).default('false'),
  PSTN_TEST_NUMBERS: z
    .string()
    .default('')
    .transform((v) =>
      v
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean),
    ),
  MAX_LIVE_SESSIONS: z.coerce.number().int().min(1).max(20).default(3),
  MAX_OUTBOUND_DAILY: z.coerce.number().int().min(1).max(60).default(60),
  MAX_AI_CALLS_DAILY: z.coerce.number().int().min(1).max(200).default(30),
  USAGE_PAUSE_AT: z.coerce.number().positive().default(20),
  TRUST_ONE_PROXY: z.enum(['true', 'false']).default('false'),
  TRUST_LOOPBACK_PROXY: z.enum(['true', 'false']).default('false'),
  REQUIRE_WORKER_HEARTBEAT: z.enum(['true', 'false']).default('true'),
})

export type Env = z.infer<typeof envSchema>
export const browserOn = (e: Env) => e.VOICE_MODE !== 'off' && !!e.TWILIO_TWIML_APP_SID
export const voiceOrigin = (e: Env) => e.VOICE_PUBLIC_URL || e.PUBLIC_URL

export function requireDatabaseUrl(e: Env): string {
  if (!/^postgres(?:ql)?:\/\//i.test(e.DATABASE_URL)) {
    throw Error('DATABASE_URL must be a postgresql:// connection string')
  }
  return e.DATABASE_URL
}

export function environment(values: Record<string, string | undefined> = process.env) {
  const result = envSchema.safeParse(values)
  if (!result.success) throw Error('Check settings: ' + result.error.issues.map((i) => i.path[0]).join(', '))
  const e = result.data
  if (e.PUBLIC_URL && !httpsOrigin.test(e.PUBLIC_URL))
    throw Error('PUBLIC_URL must be an HTTPS origin, no trailing slash')
  if (e.VOICE_PUBLIC_URL && !httpsOrigin.test(e.VOICE_PUBLIC_URL))
    throw Error('VOICE_PUBLIC_URL must be an HTTPS origin, no trailing slash')
  if (e.VOICE_MODE === 'off') return e
  const errors: string[] = []
  if (!e.PUBLIC_URL) errors.push('PUBLIC_URL')
  if (!/^AC[0-9a-f]{32}$/i.test(e.TWILIO_ACCOUNT_SID)) errors.push('TWILIO_ACCOUNT_SID')
  if (e.TWILIO_AUTH_TOKEN.length < 16) errors.push('TWILIO_AUTH_TOKEN')
  if (!/^\+[1-9]\d{7,14}$/.test(e.TWILIO_PHONE_NUMBER)) errors.push('TWILIO_PHONE_NUMBER')
  if (e.VOICE_MODE === 'gpt-live' || browserOn(e)) {
    if (!/^SK[0-9a-f]{32}$/i.test(e.TWILIO_API_KEY)) errors.push('TWILIO_API_KEY')
    if (!e.TWILIO_API_SECRET) errors.push('TWILIO_API_SECRET')
  }
  if (browserOn(e)) {
    if (!/^AP[0-9a-f]{32}$/i.test(e.TWILIO_TWIML_APP_SID)) errors.push('TWILIO_TWIML_APP_SID')
    if (!e.TURNSTILE_SITE_KEY || !e.TURNSTILE_SECRET_KEY) errors.push('Turnstile keys')
  }
  if (e.VOICE_MODE !== 'ivr' && !e.OPENAI_API_KEY) errors.push('OPENAI_API_KEY')
  if (e.PSTN_TEST_NUMBERS.some((n) => !/^\+1[2-9]\d{2}[2-9]\d{6}$/.test(n) || n === e.TWILIO_PHONE_NUMBER))
    errors.push('PSTN_TEST_NUMBERS')
  if (errors.length) throw Error('Missing or invalid voice settings: ' + errors.join(', '))
  return e
}
