import Fastify, { LogController } from 'fastify'
import formbody from '@fastify/formbody'
import websocket from '@fastify/websocket'
import type { Store } from '../../../packages/db/interface.ts'
import type { Env } from '../../../packages/core/env.ts'
import { ruleVersion } from '../../../packages/triage/index.ts'
import { Dispatcher } from '../../../packages/core/dispatch.ts'
import { Calls, doneStatuses, type Call } from '../../../packages/core/calls.ts'
import { Inbound, STATIC_SPEECH_PROMPTS, goodbye } from '../../../packages/core/inbound.ts'
import { carrier, Outbound, type Carrier } from '../../../packages/core/outbound.ts'
import { attachPhone, offerLink } from '../../../packages/core/pair.ts'
import { handleMenu, routeCall } from '../../../packages/core/return.ts'
import { validate, type Form } from '../../../packages/core/security.ts'
import { SpeechCache, verifySpeech } from '../../../packages/core/tts.ts'

export type VoiceAppOptions = {
  env: Env
  store: Store
  provider?: Carrier
  speech?: SpeechCache
}

export function createVoiceApp({ env, store, provider, speech: customSpeech }: VoiceAppOptions) {
  const app = Fastify({
    logger: { level: 'warn' },
    logController: new LogController({ disableRequestLogging: true }),
    bodyLimit: 32_768,
    trustProxy:
      env.TRUST_ONE_PROXY === 'true'
        ? (_address, hop) => hop === 0
        : env.TRUST_LOOPBACK_PROXY === 'true'
          ? 'loopback'
          : false,
  })

  app.register(formbody)
  app.register(websocket, { options: { maxPayload: 65536 } })

  const speech = customSpeech ?? new SpeechCache()
  const desk = new Dispatcher(store)
  const calls = new Calls(env, desk)
  const inbound = new Inbound(calls, speech)
  const outbound = new Outbound(calls, provider ?? carrier(env), speech)

  if (env.VOICE_MODE === 'gpt-live' && env.OPENAI_API_KEY.startsWith('sk-')) {
    void speech.warm(env, STATIC_SPEECH_PROMPTS, store.clock())
  }

  app.get('/health', async (_, reply) => {
    const ok = await store.ping()
    return reply.code(ok ? 200 : 503).send({ ok, service: 'voice', voice: env.VOICE_MODE, rules: ruleVersion })
  })

  app.get<{ Params: { signed: string } }>('/voice/tts/:signed', async (req, reply) => {
    const token = req.params.signed.replace(/\.mp3$/i, '')
    const hash = verifySpeech(env, token, store.clock())
    if (!hash) return reply.code(403).send()
    const audio = speech.get(hash, store.clock())
    if (!audio) return reply.code(404).send()
    return reply.header('Cache-Control', 'private, max-age=300').type('audio/mpeg').send(audio)
  })

  app.register(async (routes) => {
    routes.addHook('preValidation', async (req, reply) => {
      reply.header('Cache-Control', 'no-store')
      const form = req.method === 'POST' ? (req.body as Form) : undefined
      if (
        req.method === 'POST' &&
        (!form ||
          req.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded' ||
          Object.values(form).some((v) => typeof v !== 'string'))
      )
        return reply.code(403).send()
      if (!validate(env, req.url, req.headers['x-twilio-signature'], form)) return reply.code(403).send()
      if (form) reply.type('text/xml; charset=utf-8')
    })

    routes.post<{ Body: Form }>('/voice/usage', async (req, reply) => {
      const f = req.body
      if (
        !f.IdempotencyToken ||
        !f.UsageTriggerSid ||
        f.TriggerBy !== 'price' ||
        !Number.isFinite(Number(f.TriggerValue))
      )
        return reply.code(400).send()
      await store.write(async () => {
        // A provider retry must not undo an operator's later, explicit resume.
        const inserted = await store.insertSettingIfAbsent(
          'usage:' + f.IdempotencyToken!,
          String(store.clock()),
        )
        if (inserted && Number(f.TriggerValue) >= env.USAGE_PAUSE_AT) {
          await store.setSetting('pause', '1')
          app.log.warn('Twilio usage threshold reached. Demo callbacks and AI intake paused.')
        }
      })
      return reply.code(204).send()
    })

    routes.post<{ Body: Form }>('/voice/inbound', async (req) => {
      const c = await calls.start(req.body)
      if (!c) return goodbye('Demo limit reached. If there is immediate danger, call 911.')
      return store.once(c.scope, 'in:' + c.sid, async () => {
        const linked = await offerLink(calls, req.body)
        return linked ?? (await routeCall(inbound, c))
      })
    })

    routes.post<{ Body: Form }>('/voice/pair', async (req) => {
      return store.write(async () => {
        const c = await calls.get(req.body.CallSid!)
        if (!c || c.ended || c.leg !== 'inbound' || c.ticket || !(await store.scope(c.scope)))
          return goodbye()
        await store.lockScope(c.scope)
        const next = await attachPhone(calls, c, req.body.Digits)
        return store.once(next.scope, 'pair:' + c.sid, () => routeCall(inbound, next))
      })
    })

    routes.get<{ Params: { key: string } }>('/voice/socket/:key', { websocket: true }, (ws, req) => {
      void inbound.attach(ws, req.params.key)
    })

    const forCall = async (url: string, callSid: string, fn: (c: Call) => Promise<string>) => {
      const c = await calls.get(callSid)
      if (!c || c.leg !== 'inbound' || !(await store.scope(c.scope))) return goodbye()
      return store.once(c.scope, c.sid + url, () => fn(c))
    }

    routes.post<{ Body: Form; Params: { page: string } }>('/voice/desk/:page', async (req) =>
      forCall(req.url, req.body.CallSid!, (c) => handleMenu(calls, c, req.params.page, req.body.Digits)),
    )

    routes.post<{ Body: Form; Params: { mode: string } }>('/voice/finish/:mode', async (req) =>
      forCall(req.url, req.body.CallSid!, async (c) =>
        c.provider === req.params.mode ? inbound.finish(c, c.provider) : goodbye(),
      ),
    )

    routes.post<{ Body: Form; Params: { seen: string; loop: string } }>('/voice/hold/:seen/:loop', async (req) =>
      forCall(req.url, req.body.CallSid!, async (c) =>
        /^\d{1,2}$/.test(req.params.seen) && /^\d{1,2}$/.test(req.params.loop)
          ? inbound.hold(c, Number(req.params.seen), Number(req.params.loop))
          : goodbye(),
      ),
    )

    routes.post<{ Body: Form; Params: { page: string; retry: string } }>(
      '/voice/ivr/:page/:retry',
      async (req) =>
        forCall(req.url, req.body.CallSid!, async (c) =>
          (c.provider === 'ivr' || ['consent', 'tech'].includes(req.params.page)) &&
          !c.ended &&
          /^[01]$/.test(req.params.retry)
            ? inbound.keypad(c, req.params.page, Number(req.params.retry), req.body)
            : goodbye(),
        ),
    )

    routes.post<{ Body: Form }>('/voice/status', async (req) => {
      if (doneStatuses.includes(req.body.CallStatus ?? '')) await calls.finish(req.body.CallSid!)
      return goodbye()
    })

    routes.post<{ Body: Form; Params: { signed: string; page: string } }>(
      '/voice/out/:signed/:page',
      async (req, reply) => {
        const xml = await outbound.webhook(req.params.signed, req.params.page, req.body)
        return xml ?? reply.code(403).send()
      },
    )
  })

  app.addHook('preClose', async () => inbound.close())
  return { app, desk, calls, inbound, outbound }
}
