import { afterEach, expect, it, vi } from 'vitest'
import { EventEmitter, once } from 'node:events'
import { GPTLiveProvider } from 'twilio-agent-connect'
import type { WebSocket } from 'ws'
import twilio from 'twilio'
import type { FastifyInstance } from 'fastify'
import { environment } from '../packages/core/env.ts'
import { createVoiceApp } from '../apps/voice/src/app.ts'
import { createWorker, type WorkerOptions } from '../apps/worker/src/worker.ts'
import { uid } from '../packages/db/interface.ts'
import type { PgStore } from '../packages/db/pg.ts'
import {
  browserToken,
  renewalKey,
  sign,
  validRenewal,
  verify,
  verifyTurnstile,
  type Form,
} from '../packages/core/security.ts'
import { issueCode } from '../packages/core/pair.ts'
import { snapshot } from '../packages/core/snapshot.ts'
import { liveChannel, parseTurnToolArgs } from '../packages/core/models.ts'
import { minutes, type Carrier } from '../packages/core/outbound.ts'
import { mergeLiveTurn } from '../packages/core/calls.ts'
import { active } from '../packages/dispatch/state.ts'
import { scripts } from '../packages/scripts/index.ts'
import { signedHttp, signedUpgrade } from '../packages/core/probe.ts'
import { SpeechCache } from '../packages/core/tts.ts'
import { createTestStore } from './helpers.ts'
import { deviceAction, deviceView, findDevice, inviteDevice } from '../packages/core/devices.ts'

const inbound = 'CA' + 'a'.repeat(32)
const tech = 'CA' + 'b'.repeat(32)
const update = 'CA' + 'c'.repeat(32)
const allow = '+12025550123'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const fn of cleanups.splice(0)) await fn()
})

async function server(mode = 'ivr', speech?: SpeechCache) {
  process.env.TAC_ANALYTICS_DISABLED = 'true'
  process.env.TWILIO_LOG_LEVEL = 'silent'
  const env = environment({
    VOICE_MODE: mode,
    PUBLIC_URL: 'https://nightjar.example',
    TWILIO_ACCOUNT_SID: 'AC' + '1'.repeat(32),
    TWILIO_AUTH_TOKEN: 'x'.repeat(32),
    TWILIO_PHONE_NUMBER: '+12025550100',
    TWILIO_API_KEY: 'SK' + '1'.repeat(32),
    TWILIO_API_SECRET: 'test',
    OPENAI_API_KEY: 'unused',
    DEMO_CALLBACKS_ENABLED: 'true',
    PSTN_TEST_NUMBERS: allow,
  })
  const create = vi
    .fn<Carrier['create']>()
    .mockResolvedValueOnce({ sid: tech })
    .mockResolvedValueOnce({ sid: update })
  const provider: Carrier = { create, inspect: vi.fn(), stop: vi.fn() }
  let now = Date.now()
  const { store: s, cleanup } = await createTestStore(() => now)
  const voice = createVoiceApp({ env, store: s, provider, speech })
  const worker = createWorker({ env, store: s, provider, pollMs: 60_000 } satisfies WorkerOptions)
  cleanups.push(async () => {
    await worker.stop()
    await voice.app.close()
    await cleanup()
  })

  const { app, calls, desk } = voice
  const base = {
    From: allow,
    FromCountry: 'US',
    To: env.TWILIO_PHONE_NUMBER,
    CallSid: inbound,
    AccountSid: env.TWILIO_ACCOUNT_SID,
  }
  function send(path: string, body: Form = {}, bad = false) {
    const params = { ...base, ...body }
    const url = path.replace(env.PUBLIC_URL, '')
    return app.inject({
      method: 'POST',
      url,
      payload: new URLSearchParams(params).toString(),
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'x-twilio-signature': bad
          ? 'bad'
          : twilio.getExpectedTwilioSignature(env.TWILIO_AUTH_TOKEN, env.PUBLIC_URL + url, params),
      },
    })
  }
  const digits = (page: string, Digits: string) => send('/voice/ivr/' + page + '/0', { Digits })
  async function advance(ms: number) {
    const end = now + ms
    for (let i = 0; i < 60; i++) {
      const due = await s.nextDue()
      if (!due || due > end) break
      now = Math.max(now, due)
      if (!(await desk.tick()) && !(await worker.outbound?.run())) break
    }
    now = end
  }
  async function start() {
    const xml = await send('/voice/inbound')
    expect(xml.statusCode, xml.body).toBe(200)
    return xml.body
  }
  async function chain() {
    await start()
    for (const [p, v] of [
      ['issue', '1'],
      ['electric', '1'],
      ['unit', '1'],
      ['consent', '1'],
      ['tech', '1'],
    ] as const) {
      const res = await digits(p, v)
      expect(res.statusCode, res.body).toBe(200)
    }
    await send('/voice/status', { CallStatus: 'completed' })
    await advance(7500)
    expect(create).toHaveBeenCalledOnce()
    const opts = create.mock.calls[0]![0]
    const baseUrl = opts.url!.slice(0, -6)
    return { opts, post: (page: string, f: Form = {}) => send(baseUrl + page, { CallSid: tech, ...f }) }
  }
  const ticket = async () => {
    const c = await calls.get(inbound)
    return (await s.tickets(c!.scope))[0]!
  }
  return {
    ...voice,
    worker,
    s,
    env,
    start,
    chain,
    ticket,
    send,
    digits,
    advance,
    create,
    provider,
    getNow: () => now,
  }
}

it('refuses unsigned voice webhooks before allocating a sandbox', async () => {
  const { send, s } = await server()
  for (const path of [
    '/voice/inbound',
    '/voice/status',
    '/voice/ivr/issue/0',
    '/voice/out/foo/status',
    '/voice/finish/relay',
  ])
    expect((await send(path, {}, true)).statusCode).toBe(403)
  expect((await s.pool.query('SELECT id FROM sandboxes')).rows).toHaveLength(0)
})

it('rejects expired or tampered call context', async () => {
  const { env } = await server()
  const now = Date.now(),
    id = uid(),
    sig = sign(env, id, now + 1000)
  expect(verify(env, sig, now)).toBe(id)
  expect(verify(env, sig, now + 1000)).toBeUndefined()
  expect(verify(env, sig + '0', now)).toBeUndefined()
})

it('accepts signed price alerts once, pauses paid features and resumes by operator action', async () => {
  const { app, env, start, s } = await server('relay')
  const params = {
    AccountSid: env.TWILIO_ACCOUNT_SID,
    UsageTriggerSid: 'UT' + '1'.repeat(32),
    TriggerBy: 'price',
    TriggerValue: '20.00',
    IdempotencyToken: 'budget-1',
  }
  const url = '/voice/usage'
  const fire = () =>
    app.inject({
      method: 'POST',
      url,
      payload: new URLSearchParams(params).toString(),
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'x-twilio-signature': twilio.getExpectedTwilioSignature(
          env.TWILIO_AUTH_TOKEN,
          env.PUBLIC_URL + url,
          params,
        ),
      },
    })
  expect((await fire()).statusCode).toBe(204)
  expect(await start()).toContain('Gather')
  await s.setSetting('pause', '0')
  expect((await fire()).statusCode).toBe(204)
  expect(await s.getSetting('pause')).toBe('0')
})

it('requires unit confirmation then separate callback and technician consent', async () => {
  const { start, digits, ticket, send, advance, create } = await server()
  expect(await start()).toContain('Gather')
  expect((await digits('issue', '1')).body).toContain('near anything electrical')
  expect((await digits('electric', '1')).body).toContain('unit 3 B')
  expect((await digits('unit', '1')).body).toContain('AI update')
  expect((await digits('consent', '2')).body).toContain('technician')
  expect((await digits('tech', '2')).body).toContain('1042')
  await send('/voice/status', { CallStatus: 'completed' })
  await advance(15000)
  expect((await ticket()).consent).toBe(false)
  expect(create).not.toHaveBeenCalled()
})

it('never dials a substituted number or a spoofable unknown caller', async () => {
  const { send, digits, advance, create } = await server()
  await send('/voice/inbound', { From: '+12025550198', target: allow })
  await digits('issue', '1')
  await digits('electric', '1')
  expect((await digits('unit', '1')).body).toContain('/voice/hold/')
  await advance(20000)
  expect(create).not.toHaveBeenCalled()
})

it('receives real signed TwiML requests and completes all three legs against the fake carrier', async () => {
  const { chain, create, advance, send, ticket, s, calls } = await server()
  const { post, opts } = await chain()
  expect(opts).toMatchObject({ to: allow, machineDetection: 'Enable', timeout: 25 })
  expect((await post('answer', { AnsweredBy: 'human' })).body).toContain('214 Pine Street')
  const repeat = await post('decision', { Digits: '1' })
  expect((await post('decision', { Digits: '2' })).body).toEqual(repeat.body)
  expect((await post('eta', { SpeechResult: 'Thirty-five minutes.' })).body).toContain('35 minutes')
  expect((await ticket()).assignee).toBeUndefined()
  await post('confirm', { Digits: '1' })
  await post('status', { CallStatus: 'completed', SequenceNumber: '4' })
  await post('status', { CallStatus: 'completed', SequenceNumber: '4' })
  await post('status', { CallStatus: 'ringing', SequenceNumber: '1' })
  expect((await calls.get(tech))?.status).toBe('completed')
  expect((await ticket()).assignee).toBe('jordan')
  await advance(6000)
  expect(create).toHaveBeenCalledTimes(2)
  const opts2 = create.mock.calls[1]![0]
  const answer = await send(opts2.url!, { CallSid: update, AnsweredBy: 'human' })
  expect(answer.body).toContain('Jordan')
  expect(answer.body).toContain('35 minutes')
  await send(opts2.statusCallback!, { CallSid: update, CallStatus: 'completed', CallDuration: '12' })
  expect((await ticket()).callback).toBe('delivered')
  const c = (await calls.get(inbound))!
  const allEvents = await s.events(c.scope)
  expect(allEvents.filter((x) => x.kind === 'offer.accepted')).toHaveLength(1)
  expect(allEvents.some((x) => x.kind === 'callback.delivered' && x.source === 'twilio')).toBe(true)
  expect(
    allEvents.some((x) => x.kind === 'transcript.line' && (x.detail as { leg?: string } | undefined)?.leg === 'inbound'),
  ).toBe(true)
  expect(
    allEvents.some((x) => x.kind === 'transcript.line' && (x.detail as { leg?: string } | undefined)?.leg === 'tech'),
  ).toBe(true)
  expect(JSON.stringify(await snapshot(s, c.scope))).not.toMatch(/12025550123|CAaaaa|CAbbbb|CAcccc/)
})

it.each(['machine_start', 'machine_end_beep', 'fax'])(
  'protects resident details on %s',
  async (AnsweredBy) => {
    const { chain, ticket } = await server()
    const { post } = await chain()
    const res = await post('answer', { AnsweredBy })
    expect(res.body).not.toMatch(/3B|Pine|1042/)
    const t = await ticket()
    expect(t.attempts.at(2)?.status).toBe('MACHINE_DETECTED')
    expect(t.state).toBe('ESCALATED_MANAGER')
  },
)

it('unknown AMD must confirm before receiving a brief', async () => {
  const { post } = await (await server()).chain()
  expect((await post('answer', { AnsweredBy: 'unknown' })).body).not.toContain('Pine')
  expect((await post('human', { Digits: '1' })).body).toContain('Pine')
})

it('does not invent an ETA on hangup after accepting', async () => {
  const { chain, ticket } = await server()
  const { post } = await chain()
  await post('answer', { AnsweredBy: 'human' })
  await post('decision', { SpeechResult: 'Yes' })
  await post('status', { CallStatus: 'completed' })
  const t = await ticket()
  expect(t.state).toBe('EN_ROUTE')
  expect(t.eta).toBeUndefined()
})

it('keeps an accepted job when the offer timer would run out before the ETA is confirmed', async () => {
  const { chain, ticket, advance } = await server()
  const { post } = await chain()
  await post('answer', { AnsweredBy: 'human' })
  await advance(50_000)
  await post('decision', { Digits: '1' })
  await advance(60_000)
  expect((await ticket()).state).toBe('DISPATCHING')
  expect((await post('eta', { Digits: '27' })).body).toContain('27 minutes')
  await post('confirm', { Digits: '1' })
  const t = await ticket()
  expect(t).toMatchObject({ state: 'EN_ROUTE', assignee: 'jordan' })
  expect(t.eta).toBe(t.accepted! + 27 * 60_000)
})

it('checks the live kill switch again after an offer', async () => {
  const { chain, ticket, advance, create, s } = await server()
  const { post } = await chain()
  await post('answer', { AnsweredBy: 'human' })
  await post('decision', { Digits: '1' })
  await post('status', { CallStatus: 'completed' })
  await s.setSetting('pause', '1')
  await advance(15000)
  expect(create).toHaveBeenCalledOnce()
  expect((await ticket()).callback).toBe('paused')
})

it('connect fallback runs GPT-Live → Relay → keypad and immediately ends a P0', async () => {
  const { start, send, digits, ticket, create } = await server('gpt-live')
  expect(await start()).toContain('<Stream ')
  expect((await send('/voice/finish/gpt-live')).body).toContain('ConversationRelay')
  expect((await send('/voice/finish/relay')).body).toContain('Gather')
  const xml = (await digits('issue', '2')).body
  expect(xml).toContain(scripts.GAS_EVACUATE.en)
  expect(xml).not.toContain('Gather')
  expect((await ticket()).triage.severity).toBe('P0')
  expect(create).not.toHaveBeenCalled()
})

it('switches to Spanish once, keeps the keypad and returns a Spanish resident update', async () => {
  const { start, send, digits, calls, ticket, create, advance, s } = await server()
  expect(await start()).toContain('Para español, marque 8')
  const menu = (await digits('issue', '8')).body
  expect(menu).toContain('/voice/ivr/issue-es/0')
  expect(menu).toContain('Olor a gas')
  expect((await digits('issue', '1')).body).toEqual(menu)
  expect((await digits('issue-es', '1')).body).toContain('eléctrico')
  const unit = (await digits('electric', '1')).body
  expect(unit).toContain('apartamento 3 B')
  expect(unit).toContain(scripts.WATER_ELECTRICAL.es)
  expect((await digits('unit', '1')).body).toContain('actualización de IA')
  expect((await digits('consent', '1')).body).toContain('técnico de guardia')
  const recorded = (await digits('tech', '2')).body
  expect(recorded).toContain('Su referencia es 1042')
  expect((await digits('tech', '1')).body).toEqual(recorded)
  expect(await ticket()).toMatchObject({ language: 'es', consent: true, playTech: false })
  expect(await s.tickets((await calls.get(inbound))!.scope)).toHaveLength(1)
  await send('/voice/status', { CallStatus: 'completed' })
  await advance(15000)
  expect(create).toHaveBeenCalledOnce()
  const opts = create.mock.calls[0]![0]
  const updateXml = (await send(opts.url!, { CallSid: tech, AnsweredBy: 'human' })).body
  expect(updateXml).toContain('language="es-US"')
  expect(updateXml).toContain('Aviso 1042')
  expect(updateXml).toContain('35 minutos')
})

it('keeps Spanish through both fallbacks and a retried life-safety menu', async () => {
  const { start, calls, send, digits, ticket, create } = await server('gpt-live')
  await start()
  await calls.advance(inbound, 'Mi lavavajillas no funciona.')
  expect((await send('/voice/finish/gpt-live')).body).toContain('agua')
  const menu = (await send('/voice/finish/relay')).body
  expect(menu).toContain('/voice/ivr/issue-es/0')
  expect(menu).not.toContain('active leak')
  expect((await digits('issue-es', '')).body).toContain('/voice/ivr/issue-es/1')
  const end = await send('/voice/ivr/issue-es/1', { Digits: '2' })
  expect(end.body).toContain(scripts.GAS_EVACUATE.es)
  expect(end.body).toContain('language="es-US"')
  expect(end.body).not.toContain('Gather')
  expect((await ticket()).triage.severity).toBe('P0')
  expect(create).not.toHaveBeenCalled()
})

it('keeps Spanish for the rest of an unconfirmed leak and makes no assignment', async () => {
  const { start, digits, send, s, calls, create } = await server()
  await start()
  await digits('issue', '8')
  await digits('issue-es', '1')
  for (const [step, value, prompt] of [
    ['electric', '2', '¿De dónde'],
    ['source', '3', 'extendiendo'],
    ['spread', '2', 'zonas comunes'],
    ['shared', '2', 'apartamento 3 B'],
    ['unit', '2', 'demostración'],
  ] as const)
    expect((await digits(step, value)).body).toContain(prompt)
  await send('/voice/status', { CallStatus: 'completed' })
  expect(await s.tickets((await calls.get(inbound))!.scope)).toHaveLength(0)
  expect(create).not.toHaveBeenCalled()
})

it('binds delegated TAC tools to one CallSid and cannot forge a severity', async () => {
  const { start, calls, ticket } = await server('gpt-live')
  await start()
  const complete = vi.fn()
  const live = await liveChannel(calls, inbound, complete)
  try {
    await expect(
      Promise.resolve().then(() => live.tool.implementation({ utterance: 'hey', facts: { severity: 'P3' } })),
    ).rejects.toThrow()
    await live.tool.implementation({ utterance: 'I smell gas', facts: { category: 'other' } })
    expect(complete).toHaveBeenCalledOnce()
    const t = await ticket()
    expect(t.triage.severity).toBe('P0')
    expect(active(t)?.pool).toBe('manager')
  } finally {
    live.close()
  }
})

it('handles a signed ConversationRelay WebSocket and refuses replay', async () => {
  const { app, env, start, ticket } = await server('relay')
  const path = (await start()).match(/wss:\/\/nightjar.example(\/voice\/socket\/\w+)/)![1]!
  const headers = {
    'x-twilio-signature': twilio.getExpectedTwilioSignature(env.TWILIO_AUTH_TOKEN, env.PUBLIC_URL + path, {}),
  }
  const ws = await app.injectWS(path, { headers })
  const closed = once(ws, 'close')
  ws.send(JSON.stringify({ type: 'setup', callSid: inbound }))
  ws.send(JSON.stringify({ type: 'prompt', voicePrompt: 'I smell gas in my kitchen', last: true }))
  await closed
  expect((await ticket()).triage.severity).toBe('P0')
  const replay = await app.injectWS(path, { headers })
  expect((await once(replay, 'close'))[0]).toBe(1008)
})

async function relayCall() {
  const { app, env, start, ticket } = await server('relay')
  const path = (await start()).match(/wss:\/\/nightjar.example(\/voice\/socket\/\w+)/)![1]!
  const headers = {
    'x-twilio-signature': twilio.getExpectedTwilioSignature(env.TWILIO_AUTH_TOKEN, env.PUBLIC_URL + path, {}),
  }
  const ws = await app.injectWS(path, { headers })
  const closed = once(ws, 'close')
  ws.send(JSON.stringify({ type: 'setup', callSid: inbound }))
  const say = (voicePrompt: string) => ws.send(JSON.stringify({ type: 'prompt', voicePrompt, last: true }))
  const ask = async (text: string) => {
    const reply = once(ws, 'message')
    say(text)
    return JSON.parse(String((await reply)[0])).token as string
  }
  return { ws, closed, say, ask, ticket }
}

it('lets the Relay model check a longer sentence that also reads as a plain no', async () => {
  const text = JSON.stringify({ facts: { immediate_danger: true }, unit: null, language: null, name: null })
  const model = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    Response.json({
      object: 'response',
      output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
    }),
  )
  const { closed, say, ticket } = await relayCall()
  say('There is a man with a knife and he will not leave')
  await closed
  expect(model).toHaveBeenCalledOnce()
  expect((await ticket()).triage.severity).toBe('P0')
})

it('keeps a Relay call going through a model outage while the local parser still follows', async () => {
  const model = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'))
  const { ws, ask } = await relayCall()
  expect(await ask('Water is coming through the ceiling')).toContain('near a light')
  expect(await ask('No, it is not anywhere near one')).toContain('apartment')
  expect(model).toHaveBeenCalledTimes(2)
  expect(await ask('3B')).toContain('Unit 3B')
  expect(model).toHaveBeenCalledTimes(2)
  expect(ws.readyState).toBe(1)
  ws.close()
})

it.each(['error', 'tool', 'transcript', 'transcript followed by error', 'repeat'])(
  'streams PCMU through Agent Connect and handles a model %s',
  async (outcome) => {
    const { app, start, env, send, s } = await server('gpt-live')
    const model = new EventEmitter()
    const frames: Record<string, unknown>[] = []
    const inject = (data: unknown) => model.emit('message', JSON.stringify(data))
    Object.assign(model, {
      readyState: 1,
      send: (value: string) => {
        const msg = JSON.parse(value)
        frames.push(msg)
        if (msg.type === 'session.close') inject({ type: 'session.closed' })
      },
      close: () => model.emit('close'),
    })
    vi.spyOn(GPTLiveProvider.prototype, 'openModelSocket').mockResolvedValue(model as WebSocket)
    const path = (await start()).match(/wss:\/\/nightjar.example(\/voice\/socket\/\w+)/)![1]!
    const headers = {
      'x-twilio-signature': twilio.getExpectedTwilioSignature(
        env.TWILIO_AUTH_TOKEN,
        env.PUBLIC_URL + path,
        {},
      ),
    }
    const ws = await app.injectWS(path, { headers })
    const closed = once(ws, 'close')
    ws.send(JSON.stringify({ event: 'connected' }))
    const streamSid = 'MZ' + 'a'.repeat(32)
    ws.send(
      JSON.stringify({
        event: 'start',
        start: {
          accountSid: env.TWILIO_ACCOUNT_SID,
          callSid: inbound,
          streamSid,
          tracks: ['inbound'],
          customParameters: {},
          mediaFormat: { encoding: 'audio/x-mulaw', sampleRate: 8000, channels: 1 },
        },
      }),
    )
    await vi.waitFor(() =>
      expect(frames[0]).toMatchObject({
        type: 'session.start',
        session: {
          model: env.LIVE_MODEL,
          speech_eagerness: 'high',
          delegation: {
            type: 'responses',
            responses: {
              model: env.TEXT_MODEL,
              reasoning: { effort: 'none' },
              max_output_tokens: 180,
              parallel_tool_calls: false,
            },
          },
        },
      }),
    )
    // OpenAI refuses the whole session above 800 ms.
    const { session } = frames[0] as unknown as { session: { delegation: { acknowledgement_delay_ms: number } } }
    expect(session.delegation.acknowledgement_delay_ms).toBeLessThanOrEqual(800)
    inject({ type: 'session.started' })
    expect(frames[1]?.type).toBe('session.commentary.append')
    const back = once(ws, 'message')
    inject({ type: 'session.output_audio.delta', delta: '////' })
    expect(JSON.parse(String((await back)[0]))).toEqual({
      event: 'media',
      streamSid,
      media: { payload: '////' },
    })
    ws.send(JSON.stringify({ event: 'media', media: { payload: 'aaaa' } }))
    await vi.waitFor(() =>
      expect(frames.at(-1)).toEqual({ type: 'session.input_audio.append', audio: 'aaaa' }),
    )
    if (outcome === 'repeat') {
      const frame = {
        type: 'response.event',
        event: {
          type: 'response.output_item.done',
          item: {
            type: 'function_call',
            call_id: 'same_turn',
            status: 'completed',
            name: 'report_turn',
            arguments: JSON.stringify({
              utterance: 'My dishwasher won’t drain.',
              facts: { category: 'appliance' },
            }),
          },
        },
      }
      inject(frame)
      inject(frame)
      await vi.waitFor(async () =>
        expect((await s.pool.query('SELECT turns FROM voice_metrics')).rows[0]).toEqual({ turns: 1 }),
      )
    }
    if (outcome.startsWith('transcript')) {
      inject({ type: 'session.input_transcript.delta', delta: 'I sm' })
      inject({ type: 'session.input_transcript.delta', delta: 'ell gas in my kitchen.' })
      if (outcome.endsWith('error')) inject({ type: 'error', error: { code: 'timeout' } })
    } else if (outcome === 'error') inject({ type: 'error', error: { code: 'service_unavailable' } })
    else
      inject({
        type: 'response.event',
        event: {
          type: 'response.output_item.done',
          item: {
            type: 'function_call',
            call_id: 'tool_1',
            name: 'report_turn',
            status: 'completed',
            arguments: JSON.stringify({ utterance: 'I smell gas', facts: { category: 'gas_smell' } }),
          },
        },
      })
    await closed
    const xml = (await send('/voice/finish/gpt-live')).body
    expect(xml).toContain(outcome === 'error' ? 'ConversationRelay' : scripts.GAS_EVACUATE.en)
    if (outcome.startsWith('transcript'))
      expect(
        (await s.pool.query("SELECT count(*)::int AS n FROM events WHERE kind='safety.transcript'")).rows[0],
      ).toEqual({ n: 1 })
    if (outcome === 'repeat')
      expect((await s.pool.query('SELECT turns FROM voice_metrics')).rows[0]).toEqual({ turns: 2 })
    expect((await s.pool.query('SELECT first_audio_ms, fallback FROM voice_metrics')).rows[0]).toEqual({
      first_audio_ms: 0,
      fallback: outcome === 'error' ? 'model_error' : null,
    })
  },
)

it.each(['gpt-live', 'relay'])(
  'collects phone consent outside %s and rejects speech as permission',
  async (mode) => {
    const { start, send, calls, ticket, digits, create, advance } = await server(mode)
    await start()
    expect((await calls.advance(inbound, 'Water is dripping through the ceiling by an outlet in 3B.')).phase).toBe(
      'confirm',
    )
    expect((await calls.advance(inbound, 'yes')).phase).toBe('name')
    expect((await calls.advance(inbound, 'Maya Lin')).phase).toBe('consent')
    expect((await calls.advance(inbound, 'yes', { facts: {} })).consent).toBeUndefined()
    expect((await send('/voice/finish/' + mode)).body).toContain('input="dtmf"')
    expect((await send('/voice/ivr/consent/0', { SpeechResult: 'Yes' })).body).toContain('/consent/1')
    expect((await send('/voice/ivr/consent/1', { Digits: '2' })).body).toContain('technician')
    await digits('tech', '2')
    expect(await ticket()).toMatchObject({ consent: false, playTech: false })
    await advance(20000)
    expect(create).not.toHaveBeenCalled()
  },
)

it('keeps Spanish consent in Spanish and defaults to no after silence', async () => {
  const { start, send, calls, ticket, advance, create } = await server('relay')
  await start()
  await calls.advance(inbound, 'Está cayendo agua del techo junto a la luz en 3B.')
  await calls.advance(inbound, 'Sí')
  await calls.advance(inbound, 'Carlos Ruiz')
  expect((await send('/voice/finish/relay')).body).toContain('Marque 1')
  await send('/voice/ivr/consent/0')
  expect((await send('/voice/ivr/consent/1')).body).toContain('No habrá llamadas')
  expect(await ticket()).toMatchObject({ consent: false, playTech: false, language: 'es' })
  await advance(20000)
  expect(create).not.toHaveBeenCalled()
})

it('requests a human acknowledgment when carrier omits answering machine detection', async () => {
  const { post } = await (await server()).chain()
  const xml = (await post('answer')).body
  expect(xml).toContain('continue')
  expect(xml.replace(/<[^>]*>/g, ' ')).not.toMatch(/Pine|3B|1042/)
})

it('never leaves a confirmed report without a ticket after an early hangup', async () => {
  const { start, calls, send, ticket, advance, create } = await server('relay')
  await start()
  await calls.advance(inbound, 'Water is pouring from the ceiling onto a light in 3B.')
  await calls.advance(inbound, 'Correct')
  await send('/voice/status', { CallStatus: 'completed' })
  expect(await ticket()).toMatchObject({ unit: '3B', consent: false, playTech: false })
  await advance(20000)
  expect(create).not.toHaveBeenCalled()
})

async function linkScreen(s: PgStore, calls: ReturnType<typeof createVoiceApp>['calls']) {
  const scope = await s.create()
  const pair = (role: 'report' | 'resident' | 'technician' | 'manager' = 'report') => issueCode(calls, scope, role)
  const session = () => snapshot(s, scope)
  const { code } = await pair()
  expect(code).toMatch(/^\d{8}$/)
  return { scope, code, session, pair }
}

it('pairs one phone call with one web session while keeping prior reports private', async () => {
  const { start, calls, s, send } = await server('relay')
  const first = 'CA' + '4'.repeat(32)
  await send('/voice/inbound', { CallSid: first })
  await calls.advance(first, 'I smell gas in 2B')
  await send('/voice/status', { CallSid: first, CallStatus: 'completed' })
  const { scope, code, session, pair } = await linkScreen(s, calls)
  expect((await s.getPhoneLinkByScope(scope))!.secret).not.toEqual(code)
  const web2 = await linkScreen(s, calls)
  const xml = await start()
  expect(xml).toContain('eight digit')
  expect(xml).toContain('numDigits="8"')
  const attach = () => send('/voice/pair', { Digits: code })
  const connected = await attach()
  expect(connected.body).toContain('ConversationRelay')
  expect((await attach()).body).toEqual(connected.body)
  expect(await start()).toEqual(xml)
  expect((await calls.get(inbound))?.scope).toEqual(scope)
  await expect(pair()).rejects.toThrow()
  expect((await session()).linked).toBe(true)
  await calls.advance(inbound, 'My dishwasher in 3B is broken, no leak.')
  await calls.advance(inbound, 'Yes')
  await calls.advance(inbound, 'Maya Lin')
  await send('/voice/finish/relay')
  const board = await session()
  expect(board.tickets).toHaveLength(1)
  expect(board.tickets[0]!.unit).toBe('3B')
  expect(board.tickets[0]!.residentName).toBe('Maya Lin')
  expect(JSON.stringify(board)).not.toMatch(/12025550123|2B|CAaaaa/)
  expect((await web2.session()).tickets).toHaveLength(0)
  const another = 'CA' + '5'.repeat(32)
  await send('/voice/inbound', { CallSid: another })
  await send('/voice/pair', { CallSid: another, Digits: code })
  expect((await calls.get(another))?.scope).not.toBe(scope)
  expect((await session()).calls).toHaveLength(1)
})

it.each(['expired', 'invalid', 'unsigned', 'missing'])(
  'ignores %s link data without exposing a session',
  async (kind) => {
    const { start, send, advance, calls, s } = await server()
    const { code, scope, session } = await linkScreen(s, calls)
    await start()
    if (kind === 'expired') await advance(300001)
    const res = await send(
      '/voice/pair',
      { Digits: kind === 'invalid' ? 'abc' : kind === 'missing' ? '' : code },
      kind === 'unsigned',
    )
    expect(res.statusCode).toBe(kind === 'unsigned' ? 403 : 200)
    expect((await calls.get(inbound))?.scope).not.toBe(scope)
    expect((await session()).linked).toBe(false)
  },
)

it('a linked unapproved caller remains unable to trigger any outbound request', async () => {
  const { send, digits, advance, create, s, calls } = await server()
  const { code, session } = await linkScreen(s, calls)
  await send('/voice/inbound', { From: '+12025550198' })
  await send('/voice/pair', { Digits: code })
  await digits('issue', '1')
  await digits('electric', '1')
  expect((await digits('unit', '1')).body).toContain('/voice/hold/')
  await advance(20000)
  expect(create).not.toHaveBeenCalled()
  expect((await session()).tickets[0]!.consent).toBe(false)
})

async function linkedJob() {
  const test = await server()
  const { start, send, digits, advance, calls, s } = test
  const screen = await linkScreen(s, calls)
  await start()
  await send('/voice/pair', { Digits: screen.code })
  await digits('issue', '1')
  await digits('electric', '1')
  await digits('unit', '1')
  await digits('consent', '2')
  await digits('tech', '2')
  await send('/voice/status', { CallStatus: 'completed' })
  await advance(9000)
  expect((await test.ticket()).state).toBe('EN_ROUTE')
  const enter = async (
    role: 'resident' | 'technician' | 'manager',
    from = allow,
    CallSid = 'CA' + 'f'.repeat(32),
  ) => {
    const { code } = await issueCode(calls, screen.scope, role)
    await send('/voice/inbound', { CallSid, From: from })
    const res = await send('/voice/pair', { Digits: code, CallSid, From: from })
    return {
      xml: res.body,
      press: (page: string, Digits: string) => send('/voice/desk/' + page, { CallSid, Digits }),
    }
  }
  return { ...test, screen, enter }
}

it('requires both the same phone and a fresh web code before staff access', async () => {
  const { enter, ticket } = await linkedJob()
  const stranger = await enter('technician', '+12025550190')
  expect(stranger.xml).not.toContain('Jordan')
  await stranger.press('technician', '1')
  expect((await ticket()).state).toBe('EN_ROUTE')
  const staff = await enter('technician', allow, 'CA' + '0'.repeat(32))
  expect(staff.xml).toContain('Hi Jordan')
  await staff.press('withdraw', '1')
  expect((await ticket()).state).toBe('EN_ROUTE')
  await staff.press('technician', '1')
  expect((await ticket()).state).toBe('ARRIVED')
})

it('needs confirmation before a technician withdraws, then dispatches once', async () => {
  const { enter, ticket, s, screen } = await linkedJob()
  const staff = await enter('technician')
  expect((await staff.press('technician', '2')).body).toContain('confirm giving up')
  expect((await ticket()).state).toBe('EN_ROUTE')
  const confirm = await staff.press('withdraw', '1')
  expect((await staff.press('withdraw', '1')).body).toEqual(confirm.body)
  expect((await ticket()).round).toBe(1)
  expect((await s.events(screen.scope)).filter((x) => x.kind === 'offer.withdrawn')).toHaveLength(1)
})

it('reads a manager summary without allowing that call to change assignments', async () => {
  const { enter, ticket } = await linkedJob()
  const manager = await enter('manager')
  expect(manager.xml).toContain('Morning brief')
  expect(manager.xml).toContain('Assigned to Jordan')
  await manager.press('technician', '1')
  expect((await ticket()).state).toBe('EN_ROUTE')
})

it('gives residents a ticket update and handles opt out', async () => {
  const { enter, ticket, s, screen } = await linkedJob()
  const person = await enter('resident')
  expect(person.xml).toContain('Jordan accepted')
  await person.press('resident', '9')
  expect((await s.scope(screen.scope))?.muted).toBe(true)
  expect((await ticket()).state).toBe('EN_ROUTE')
})

it('Twilio browser registrations renew only for an authorized, active session with outstanding work', async () => {
  const { s, env, send, calls, advance } = await server('ivr')
  env.TWILIO_TWIML_APP_SID = 'AP' + '2'.repeat(32)
  env.TURNSTILE_SITE_KEY = 'local-only'
  env.TURNSTILE_SECRET_KEY = 'local-only'
  const scope = await s.create()
  const cf = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(Response.json({ success: true, action: 'call', hostname: 'nightjar.example' }))
  expect(await verifyTurnstile(env, 'local-proof')).toBe(true)
  cf.mockRestore()
  const identity = 'nj_' + uid()
  const target = 'client:' + identity
  await s.setSandboxTarget(scope, target, true, false)
  const until = (await s.scope(scope))!.expires
  const key = renewalKey(env, scope, target, until)
  const jwt = browserToken(env, identity)
  expect(jwt).toMatch(/^eyJ/)

  const renew = async (secret = key) => {
    const row = await s.scope(scope)
    if (!row?.target || !validRenewal(env, scope, row.target, until, secret, s.clock())) return { status: 403, token: null }
    const expected = (await s.tickets(scope)).some(
      (t) =>
        t.channel === 'voice' &&
        (t.consent || t.playTech) &&
        ['DISPATCHING', 'ARRIVAL_CHECK', 'EN_ROUTE', 'UNCOVERED'].includes(t.state),
    )
    return { status: 200, token: expected ? browserToken(env, row.target.slice(7)) : null }
  }

  expect((await renew()).token).toBe(null)
  const From = (await s.scope(scope))!.target!
  expect(From).toMatch(/^client:nj_/)
  await send('/voice/inbound', { From })
  await calls.advance(inbound, 'Water is dripping from the ceiling onto a light in 3B')
  await calls.advance(inbound, 'Yes')
  await calls.advance(inbound, 'Maya Lin')
  await send('/voice/ivr/consent/0', { From, Digits: '1' })
  expect((await renew('f'.repeat(64))).status).toBe(403)
  expect((await renew()).token).toMatch(/^eyJ/)
  await advance(6000)
  const manager = await send('/voice/inbound', { From, CallSid: 'CA' + '9'.repeat(32), DeskRole: 'manager' })
  expect(manager.body).toContain('Morning brief')
  await advance(270 * 60000 + 1)
  const expiredUntil = Math.min(s.clock() - 1, until)
  expect(validRenewal(env, scope, target, expiredUntil, renewalKey(env, scope, target, expiredUntil), s.clock())).toBe(
    false,
  )
})

it('ignores a PSTN attempt to set a custom browser role', async () => {
  const { send } = await server()
  expect((await send('/voice/inbound', { DeskRole: 'manager' })).body).not.toContain('Morning brief')
})

it.each([
  ['1', '', '', 'R07'],
  ['2', '1', '', 'R07'],
  ['3', '2', '1', 'R07'],
  ['4', '2', '2', 'R17'],
  ['5', '2', '2', 'R99'],
])(
  'captures keypad leak source %s, spread %s, shared %s, without inventing evidence',
  async (source, spread, shared, rule) => {
    const { start, send, digits, ticket } = await server()
    await start()
    await digits('issue', '1')
    expect((await digits('electric', '2')).body).toContain('ceiling')
    await digits('source', source)
    if (spread) await digits('spread', spread)
    if (shared) await digits('shared', shared)
    const reply = await digits('unit', '1')
    if (reply.body.includes('AI update')) {
      await digits('consent', '2')
      await digits('tech', '2')
    }
    await send('/voice/status', { CallStatus: 'completed' })
    const result = (await ticket()).triage
    expect(result.matchedRules).toContain(rule)
    expect(result.inputs.water_spreading).toBe(spread ? spread === '1' : undefined)
    expect(result.inputs.affects_other_units).toBe(shared ? shared === '1' : undefined)
  },
)

it('probes the signed HTTP and WebSocket routes without allocating a call or sending audio', async () => {
  const { app, env, s, create } = await server('relay')
  env.PUBLIC_URL = await app.listen({ host: '127.0.0.1', port: 0 })
  const wrong = { ...env, TWILIO_AUTH_TOKEN: 'invalid-for-this-synthetic-test' }
  expect(await signedHttp(env)).toBe(true)
  expect(await signedUpgrade(env)).toBe(true)
  expect(await signedHttp(wrong)).toBe(false)
  expect(await signedUpgrade(wrong)).toBe(false)
  expect((await s.pool.query('SELECT sid FROM calls')).rows).toHaveLength(0)
  expect((await s.pool.query('SELECT id FROM sandboxes')).rows).toHaveLength(0)
  expect(create).not.toHaveBeenCalled()
})

it.each(['callback', 'reconcile'])(
  'holds the dial queue until inbound playback ends via %s',
  async (method) => {
    const { start, digits, advance, create, send, calls, provider, worker, s } = await server()
    await start()
    for (const page of ['issue', 'electric', 'unit', 'consent', 'tech']) await digits(page, '1')
    expect((await calls.get(inbound))?.status).toBe('finishing')
    await advance(18000)
    expect(create).not.toHaveBeenCalled()
    if (method === 'callback') await send('/voice/status', { CallStatus: 'completed' })
    else {
      vi.mocked(provider.inspect).mockResolvedValue({
        status: 'completed',
        duration: '18',
        price: '-0.023',
        priceUnit: 'USD',
      })
      await worker.reconcile()
      expect(
        (await s.pool.query('SELECT price, currency FROM calls WHERE sid=$1', [inbound])).rows[0],
      ).toEqual({
        price: 0.023,
        currency: 'USD',
      })
    }
    await advance(1500)
    expect(create).toHaveBeenCalledOnce()
  },
)

it('stops an expired carrier offer even while the next manager is active, without rapid repeats', async () => {
  const { chain, worker, provider, advance, ticket, s } = await server()
  await chain()
  vi.mocked(provider.stop).mockResolvedValue({})
  const offerId = active(await ticket())!.id
  const res = await s.pool.query<{ due: string }>(
    "SELECT due FROM jobs WHERE action='timeout' AND token=$1",
    [offerId],
  )
  const due = Number(res.rows[0]!.due)
  await advance(due - s.clock())
  expect((await ticket()).state).toBe('ESCALATED_MANAGER')
  await worker.cancelSuperseded()
  await worker.cancelSuperseded()
  expect(provider.stop).toHaveBeenCalledExactlyOnceWith(tech)
})

it('keeps three concurrent Relay streams isolated, overflows to keypad and reuses an AI slot', async () => {
  const { app, env, s, calls, send, create } = await server('relay')
  const caller = (n: number) => ({ CallSid: 'CA' + String(n).repeat(32), From: '+1202555019' + n })
  const openLine = async (n: number) => {
    const id = caller(n)
    const xml = (await send('/voice/inbound', id)).body
    const path = xml.match(/wss:\/\/nightjar.example(\/voice\/socket\/\w+)/)![1]!
    const headers = {
      'x-twilio-signature': twilio.getExpectedTwilioSignature(
        env.TWILIO_AUTH_TOKEN,
        env.PUBLIC_URL + path,
        {},
      ),
    }
    const ws = await (app as FastifyInstance).injectWS(path, { headers })
    const closed = once(ws, 'close')
    ws.send(JSON.stringify({ type: 'setup', callSid: id.CallSid }))
    const callRecord = (await calls.get(id.CallSid))!
    return {
      id,
      scope: callRecord.scope,
      report: async (voicePrompt: string) => {
        ws.send(JSON.stringify({ type: 'prompt', voicePrompt, last: true }))
        await closed
        return (await s.tickets((await calls.get(id.CallSid))!.scope))[0]!
      },
    }
  }
  const [a, b, c] = await Promise.all([openLine(1), openLine(2), openLine(3)])
  expect(new Set([a.scope, b.scope, c.scope]).size).toBe(3)
  expect((await send('/voice/inbound', caller(4))).body).toContain('/voice/ivr/issue')
  const results = await Promise.all([
    a.report('I smell gas'),
    b.report('There is a fire'),
    c.report('My carbon monoxide alarm is going off'),
  ])
  expect(results.map((t) => t.triage.inputs.category)).toEqual(['gas_smell', 'smoke_fire', 'co_alarm'])
  expect(new Set(results.map((t) => t.id)).size).toBe(3)
  await send('/voice/status', { ...a.id, CallStatus: 'completed' })
  expect((await send('/voice/inbound', caller(5))).body).toContain('ConversationRelay')
  expect(await s.getQuotaUsed('global:ai')).toBe(4)
  expect(create).not.toHaveBeenCalled()
})

it('reserves an AI intake only after pairing and rechecks a pause before reconnecting', async () => {
  const { calls, send, s } = await server('gpt-live')
  const scope = await s.create()
  await issueCode(calls, scope, 'report')
  expect((await send('/voice/inbound')).body).toContain('/voice/pair')
  const usage = () => s.getQuotaUsed('global:ai')
  expect(await usage()).toBeUndefined()
  const link = (await s.getPhoneLinkByScope(scope))!
  expect(link.secret).toBeTruthy()
  // Test full pairing via issueCode + /voice/pair using explicit code from a separate link
  const scope2 = await s.create()
  const { code } = await issueCode(calls, scope2, 'report')
  const secondInbound = 'CA' + '7'.repeat(32)
  expect((await send('/voice/inbound', { CallSid: secondInbound })).body).toContain('/voice/pair')
  const pairAttach = () => send('/voice/pair', { CallSid: secondInbound, Digits: code })
  const paired = (await pairAttach()).body
  expect(paired).toContain('<Stream')
  expect((await pairAttach()).body).toBe(paired)
  expect(await usage()).toBe(1)
  await s.setSetting('pause', '1')
  expect((await send('/voice/finish/gpt-live', { CallSid: secondInbound })).body).toContain('/voice/ivr/issue')
})

it.each(['vendor', 'retry'])(
  'confirms a private manager %s action exactly once after withdrawal',
  async (option) => {
    const { enter, ticket, send, advance, s, screen, create } = await linkedJob()
    const staff = await enter('technician')
    await staff.press('technician', '2')
    await staff.press('withdraw', '1')
    await send('/voice/status', { CallSid: 'CA' + 'f'.repeat(32), CallStatus: 'completed' })
    await advance(15000)
    expect((await ticket()).state).toBe('MANAGER_HANDLING')
    const manager = await enter('manager', allow, 'CA' + 'e'.repeat(32))
    expect(manager.xml).toContain('Acme Plumbing')
    expect(manager.xml).toContain('15 minutes')
    const ask = await manager.press('manager', option === 'vendor' ? '1' : '2')
    expect(ask.body).toContain('confirm')
    expect((await ticket()).state).toBe('MANAGER_HANDLING')
    const confirmed = await manager.press(option, '1')
    expect((await manager.press(option, '1')).body).toEqual(confirmed.body)
    expect((await s.events(screen.scope)).filter((e) => e.kind === 'manager.' + option)).toHaveLength(1)
    await advance(5000)
    expect((await ticket()).state).toBe(option === 'vendor' ? 'EN_ROUTE' : 'UNCOVERED')
    expect(create).not.toHaveBeenCalled()
  },
)

it('uses Google Chirp 3 HD Generative voices in TwiML fallback and serves cached neural speech over <Play>', async () => {
  const ivr = await server('ivr')
  const intro = await ivr.start()
  expect(intro).toContain('voice="Google.en-US-Chirp3-HD-Aoede"')
  expect(intro).toContain('voice="Google.es-US-Chirp3-HD-Aoede"')

  const fakeMp3 = Buffer.from('ID3-marin-test-audio')
  const synth = vi.fn(async () => fakeMp3)
  const speech = new SpeechCache(synth)
  const live = await server('ivr', speech)
  await live.start()
  await live.digits('issue', '1')
  await live.digits('electric', '1')
  const consentXml = (await live.digits('unit', '1')).body
  const match = consentXml.match(/<Play>(https:\/\/nightjar\.example\/voice\/tts\/[^<]+)<\/Play>/)
  expect(match?.[1]).toBeTruthy()
  const audioPath = new URL(match![1]!).pathname
  const audioRes = await live.app.inject({ method: 'GET', url: audioPath })
  expect(audioRes.statusCode).toBe(200)
  expect(audioRes.headers['content-type']).toContain('audio/mpeg')
  expect(audioRes.rawPayload).toEqual(fakeMp3)

  const forged = await live.app.inject({ method: 'GET', url: '/voice/tts/invalid-token.mp3' })
  expect(forged.statusCode).toBe(403)

  await live.digits('consent', '1')
  await live.digits('tech', '1')
  await live.send('/voice/status', { CallStatus: 'completed' })
  await live.advance(10_000)
  expect(live.create).toHaveBeenCalledTimes(1)
  const techUrl = live.create.mock.calls[0]![0]!.url!
  const techXml = (await live.send(techUrl, { CallSid: tech, AnsweredBy: 'human' })).body
  expect(techXml).toContain('<Play>https://nightjar.example/voice/tts/')
  expect(synth.mock.calls.length).toBeGreaterThanOrEqual(2)

  // Graceful fallback to Google Chirp 3 HD Generative <Say> when speech synthesis fails
  const failing = new SpeechCache(async () => undefined)
  const fallback = await server('ivr', failing)
  await fallback.start()
  await fallback.digits('issue', '1')
  await fallback.digits('electric', '1')
  const fallbackConsent = (await fallback.digits('unit', '1')).body
  expect(fallbackConsent).not.toContain('<Play>')
  expect(fallbackConsent).toContain('voice="Google.en-US-Chirp3-HD-Aoede"')
})

it('normalizes nullable/missing model tool arguments while still blocking policy overrides', () => {
  expect(
    parseTurnToolArgs({
      utterance: '',
      facts: { category: 'water', water_active: true, water_source: null },
      unit: 'Unit 3B',
      language: null,
      name: 'Maya Lin',
    }, 'Water is leaking in Unit 3B'),
  ).toEqual({
    utterance: 'Water is leaking in Unit 3B',
    patch: {
      facts: { category: 'water', water_active: true },
      unit: '3B',
      name: 'Maya Lin',
    },
  })
  expect(parseTurnToolArgs({ utterance: 'Yes' })).toEqual({
    utterance: 'Yes',
    patch: { facts: {} },
  })
  for (const bad of [{ utterance: 'hey', severity: 'P3' }, { utterance: 'hey', facts: { eta: 10 } }]) {
    expect(() => parseTurnToolArgs(bad)).toThrow(/Forbidden policy override/)
  }
})

it('collects resident name for dispatch brief, greets caller on callback, and streams all leg transcripts', async () => {
  const { start, calls, send, digits, advance, create, ticket, s } = await server('gpt-live')
  await start()
  expect((await calls.advance(inbound, 'Water is leaking from the ceiling near a light in 3B.')).phase).toBe('confirm')
  const askName = await calls.advance(inbound, 'Yes, correct')
  expect(askName.phase).toBe('name')
  expect(askName.reply).toContain('name')
  expect((await calls.advance(inbound, 'My name is Maya Lin')).phase).toBe('consent')
  await digits('consent', '1')
  await digits('tech', '1')
  await send('/voice/status', { CallStatus: 'completed' })
  await advance(7500)
  expect(create).toHaveBeenCalledTimes(1)
  const techOpts = create.mock.calls[0]![0]!
  const techBase = techOpts.url!.slice(0, -6)
  const offerXml = (await send(techOpts.url!, { CallSid: tech, AnsweredBy: 'human' })).body
  expect(offerXml).toContain('Maya Lin')
  await send(techBase + 'decision', { CallSid: tech, Digits: '1' })
  await send(techBase + 'eta', { CallSid: tech, Digits: '27' })
  await send(techBase + 'confirm', { CallSid: tech, Digits: '1' })
  await send(techBase + 'status', { CallSid: tech, CallStatus: 'completed' })
  expect((await ticket()).residentName).toBe('Maya Lin')

  await advance(6000)
  expect(create).toHaveBeenCalledTimes(2)
  const cbOpts = create.mock.calls[1]![0]!
  const cbXml = (await send(cbOpts.url!, { CallSid: update, AnsweredBy: 'human' })).body
  expect(cbXml).toContain('Hi Maya.')
  expect(cbXml).toContain('27 minutes')

  const evs = await s.events((await calls.get(inbound))!.scope)
  expect(
    evs.some(
      (e) =>
        e.kind === 'transcript.line' &&
        (e.detail as { leg?: string; speaker?: string } | undefined)?.leg === 'callback' &&
        e.text.includes('Hi Maya.'),
    ),
  ).toBe(true)
})

it('streams GPT-Live output transcript deltas instead of showing Nora replies ahead of voice', async () => {
  const { app, start, env, calls } = await server('gpt-live')
  const model = new EventEmitter()
  const inject = (data: unknown) => model.emit('message', JSON.stringify(data))
  Object.assign(model, {
    readyState: 1,
    send: (value: string) => {
      const msg = JSON.parse(value)
      if (msg.type === 'session.close') inject({ type: 'session.closed' })
    },
    close: () => model.emit('close'),
  })
  vi.spyOn(GPTLiveProvider.prototype, 'openModelSocket').mockResolvedValue(model as WebSocket)
  const path = (await start()).match(/wss:\/\/nightjar.example(\/voice\/socket\/\w+)/)![1]!
  const headers = {
    'x-twilio-signature': twilio.getExpectedTwilioSignature(env.TWILIO_AUTH_TOKEN, env.PUBLIC_URL + path, {}),
  }
  const ws = await app.injectWS(path, { headers })
  ws.send(JSON.stringify({ event: 'connected' }))
  ws.send(
    JSON.stringify({
      event: 'start',
      start: {
        accountSid: env.TWILIO_ACCOUNT_SID,
        callSid: inbound,
        streamSid: 'MZ' + 'b'.repeat(32),
        tracks: ['inbound'],
        customParameters: {},
        mediaFormat: { encoding: 'audio/x-mulaw', sampleRate: 8000, channels: 1 },
      },
    }),
  )
  await vi.waitFor(() => expect(GPTLiveProvider.prototype.openModelSocket).toHaveBeenCalled())
  inject({ type: 'session.started' })
  // Before Nora speaks, transcript should be empty rather than pre-seeded
  expect(((await calls.read(inbound)).transcript ?? []).length).toBe(0)
  inject({ type: 'session.output_transcript.delta', delta: 'Harborview Lofts ' })
  await vi.waitFor(async () =>
    expect((await calls.read(inbound)).transcript?.[0]).toMatchObject({ speaker: 'Nora', text: 'Harborview Lofts' }),
  )
  inject({ type: 'session.input_transcript.delta', delta: 'Water leak in 3B' })
  inject({
    type: 'response.event',
    event: {
      type: 'response.output_item.done',
      item: {
        type: 'function_call',
        call_id: 'turn_stream_1',
        name: 'report_turn',
        status: 'completed',
        arguments: JSON.stringify({
          utterance: 'Water is leaking in 3B',
          facts: { category: 'water', water_active: true },
          unit: 'Unit 3B',
        }),
      },
    },
  })
  // Right after report_turn returns say_verbatim, Resident line is present and Nora reply is NOT dumped early
  await vi.waitFor(async () => expect((await calls.read(inbound)).turns).toBe(1))
  expect((await calls.read(inbound)).transcript?.at(-1)?.speaker).toBe('Resident')
  // As GPT-Live streams audio & output_transcript deltas, Nora's reply fills in incrementally
  inject({ type: 'session.output_transcript.delta', delta: 'Stay away from water ' })
  await vi.waitFor(async () =>
    expect((await calls.read(inbound)).transcript?.at(-1)).toMatchObject({
      speaker: 'Nora',
      text: 'Stay away from water',
    }),
  )
  inject({ type: 'session.input_transcript.delta', delta: 'I smell gas in my kitchen.' })
  await vi.waitFor(async () => expect((await calls.read(inbound)).phase).toBe('done'), { timeout: 4000 })
})

// A caller on hold, with phones standing in for some of the team.
async function onDevices(...staff: string[]) {
  const ctx = await server()
  const { send, calls, s, create, getNow } = ctx
  const From = '+12025550199'
  await send('/voice/inbound', { From })
  const scope = (await calls.get(inbound))!.scope
  const target = (id: string) => 'client:nj_' + Buffer.from(id.padEnd(20, '.')).toString('hex')
  const keys: Record<string, string> = {}
  for (const id of staff) {
    keys[id] = await inviteDevice(calls, scope, id)
    await s.updateDevice(scope, id, { target: target(id), seen: getNow() })
  }
  for (const page of ['issue', 'electric', 'unit'])
    await send('/voice/ivr/' + page + '/0', { From, Digits: '1' })
  const ring = (sid: string) => {
    const options = create.mock.calls.at(-1)![0]
    return {
      options,
      post: (page: string, f: Form = {}) => send(options.url!.slice(0, -6) + page, { CallSid: sid, ...f }),
    }
  }
  const hold = async (seen: number, loop: number) =>
    (await send('/voice/hold/' + seen + '/' + loop, { From })).body
  const view = async (id: string) => deviceView(calls, (await findDevice(calls, keys[id]!))!)
  const t = async () => (await s.tickets(scope))[0]!
  return { ...ctx, scope, target, keys, ring, hold, view, t, From }
}

it('rings a phone that joined as the technician while the resident holds, then reads that ETA to the resident', async () => {
  const { advance, create, ring, hold, view, t, target } = await onDevices('jordan')
  await advance(8000)
  expect(create).toHaveBeenCalledOnce()
  const { options, post } = ring(tech)
  expect(options.to).toBe(target('jordan'))
  expect(options.machineDetection).toBeUndefined()
  expect((await t()).attempts.map((a) => [a.staff.id, a.simulated, a.status])).toEqual([
    ['alex', true, 'NO_ANSWER'],
    ['priya', true, 'DECLINED'],
    ['jordan', false, 'RINGING'],
  ])
  expect(await hold(0, 1)).toMatch(/Priya can’t take it\. Calling Jordan\./)
  expect((await view('jordan'))!.phase).toBe('offer')

  expect((await post('answer')).body).toContain('press 1 to accept')
  expect((await view('jordan'))!.lines.at(-1)!.expects).toBe('decision')
  expect(await hold(5, 2)).toContain('Jordan picked up')
  await post('decision', { Digits: '1' })
  expect((await view('jordan'))!.lines.at(-1)!.expects).toBe('eta')
  await post('eta', { Digits: '20' })
  expect((await view('jordan'))!.lines.at(-1)!.expects).toBe('confirm')
  await post('confirm', { Digits: '1' })

  expect(await hold(6, 3)).toMatch(/Jordan accepted the job\. Estimated arrival in 20 minutes.*Hangup/s)
  expect(await view('jordan')).toMatchObject({ phase: 'job', job: { unit: '3B', state: 'EN_ROUTE' } })
})

it('moves on for real when a phone declines, ignores the call, or has gone to sleep', async () => {
  const { advance, calls, s, scope, keys, create, ring, t, target, hold, getNow } = await onDevices(
    'alex',
    'priya',
    'jordan',
  )
  await advance(2000)
  expect(ring(tech).options.to).toBe(target('alex'))
  // Alex taps decline while it rings. Nobody waits for the carrier to report it.
  await deviceAction(calls, (await findDevice(calls, keys.alex!))!, 'decline')
  await ring(tech).post('status', { CallStatus: 'busy' })
  await advance(2000)
  expect(ring(update).options.to).toBe(target('priya'))
  // Jordan's phone locked itself, so Jordan is simulated again.
  await s.updateDevice(scope, 'jordan', { seen: getNow() - 60_000 })
  await ring(update).post('status', { CallStatus: 'no-answer' })
  await advance(6000)
  expect(create).toHaveBeenCalledTimes(2)
  expect((await t()).attempts.map((a) => [a.staff.id, a.simulated, a.status])).toEqual([
    ['alex', false, 'DECLINED'],
    ['priya', false, 'NO_ANSWER'],
    ['jordan', true, 'ACCEPTED'],
  ])
  expect(await hold(0, 1)).toMatch(/Alex can’t take it.*Priya didn’t answer.*Jordan accepted/s)
})

it('reports a tap on decline as a decline even when only the carrier says so', async () => {
  const { advance, ring, t } = await onDevices('alex')
  await advance(2000)
  await ring(tech).post('status', { CallStatus: 'busy' })
  expect((await t()).attempts[0]!.status).toBe('DECLINED')
})

it('stops ringing only the phone that pressed nine, and ends its link', async () => {
  const { advance, calls, s, scope, keys, ring, t } = await onDevices('alex', 'jordan')
  await advance(2000)
  await ring(tech).post('answer')
  expect((await ring(tech).post('decision', { Digits: '9' })).body).toContain('Calls are off for this phone')
  expect((await t()).attempts[0]!.status).toBe('OPT_OUT')
  expect(await findDevice(calls, keys.alex!)).toBeUndefined()
  expect((await s.listDevices(scope)).map((d) => d.staff)).toEqual(['jordan'])
  expect((await s.scope(scope))!.muted).toBe(false)
})

it('lets the person who took the job give it up or arrive, and nobody else', async () => {
  const { advance, calls, keys, ring, t, view } = await onDevices('alex', 'jordan')
  await advance(2000)
  await ring(tech).post('answer')
  await ring(tech).post('decision', { Digits: '1' })
  await ring(tech).post('eta', { Digits: '15' })
  await ring(tech).post('confirm', { Digits: '1' })
  const alex = (await findDevice(calls, keys.alex!))!
  const jordan = (await findDevice(calls, keys.jordan!))!
  await expect(deviceAction(calls, jordan, 'arrived')).rejects.toThrow('You have no open job.')
  await expect(deviceAction(calls, alex, 'decline')).rejects.toThrow('already closed')
  await deviceAction(calls, alex, 'withdraw')
  expect(await t()).toMatchObject({ state: 'DISPATCHING', round: 1 })
  expect((await view('alex'))!.phase).toBe('standby')
})

it('ties a join key to one role in one session and replaces it on a new invitation', async () => {
  const { calls, s, scope, keys, view } = await onDevices('alex')
  const other = await s.create()
  const stranger = await inviteDevice(calls, other, 'alex')
  expect((await findDevice(calls, stranger))!.scope).toBe(other)
  expect(JSON.stringify(await view('alex'))).not.toContain(scope)
  await expect(inviteDevice(calls, scope, 'dana')).rejects.toThrow('on-call team')
  const again = await inviteDevice(calls, scope, 'alex')
  expect(await findDevice(calls, keys.alex!)).toBeUndefined()
  expect((await findDevice(calls, again))!.target).toBeNull()
  expect((await snapshot(s, scope)).devices).toEqual([{ staff: 'alex', joined: false, live: false }])
})

it('gives technician phones a token that can ring but never dial', () => {
  const env = environment({
    TWILIO_ACCOUNT_SID: 'AC' + '1'.repeat(32),
    TWILIO_API_KEY: 'SK' + '1'.repeat(32),
    TWILIO_API_SECRET: 'x',
    TWILIO_TWIML_APP_SID: 'AP' + '1'.repeat(32),
  })
  const grants = (token: string) =>
    JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()).grants.voice
  expect(grants(browserToken(env, 'nj_x', false))).toEqual({ incoming: { allow: true } })
  expect(grants(browserToken(env, 'nj_x')).outgoing).toBeDefined()
})

it('keeps a caller it may not dial back on the line and reads the dispatch aloud', async () => {
  const { send, advance, create } = await server()
  const From = '+12025550199'
  expect((await send('/voice/inbound', { From })).statusCode).toBe(200)
  await send('/voice/ivr/issue/0', { From, Digits: '1' })
  await send('/voice/ivr/electric/0', { From, Digits: '1' })
  const held = (await send('/voice/ivr/unit/0', { From, Digits: '1' })).body
  expect(held).toContain('Stay on the line')
  expect(held).toContain('/voice/hold/')
  expect(held).not.toContain('Hangup')
  await advance(10_000)
  const end = (await send('/voice/hold/0/1', { From })).body
  expect(end).toMatch(/Alex didn’t answer.*Priya can’t take it.*Jordan accepted the job\. Estimated arrival in 35 minutes/s)
  expect(end).toContain('Hangup')
  expect(create).not.toHaveBeenCalled()
})

it('merges a live caller turn without duplicating it around a model acknowledgement', () => {
  const greet = { speaker: 'Nora', text: 'Harborview Lofts demo. I’m Nora. What’s going on?', at: 1 }
  const said = { speaker: 'Resident', text: 'water coming through my ceiling', at: 2 }
  const ack = { speaker: 'Nora', text: 'Mm-hmm.', at: 3 }
  expect(mergeLiveTurn([greet, said, ack], 'Water is coming through my ceiling.', 4, false)).toEqual([
    greet,
    { ...said, text: 'Water is coming through my ceiling.' },
    ack,
  ])
  // A cut-off acknowledgement at hand-off is dropped.
  expect(mergeLiveTurn([greet, said, { ...ack, text: 'Got' }], 'Maya Lin', 4, true)).toEqual([
    greet,
    { ...said, text: 'Maya Lin' },
  ])
  // The caller's line has not arrived yet: append it after the previous reply, never over an older turn.
  const asked = { speaker: 'Nora', text: 'Is that right?', at: 5 }
  expect(mergeLiveTurn([greet, said, asked], 'Correct', 6, false)).toEqual([
    greet,
    said,
    asked,
    { speaker: 'Resident', text: 'Correct', at: 6 },
  ])
})

it('reads a technician ETA from natural speech', () => {
  for (const [text, eta] of [
    ['27', 27],
    ['27 minutes.', 27],
    ['About 25 minutes.', 25],
    ['I can be there in twenty five', 25],
    ['Thirty.', 30],
    ['Half an hour', 30],
    ['90', 90],
    ['1 hour', 60],
    ['Two hours.', 120],
    ['a 2-hour drive', 120],
    ['An hour and a half', 90],
    ['two and a half hours', 150],
    ['1 hour 30 minutes', 90],
    ['an hour and 15 minutes', 75],
    ['quarter of an hour', 15],
    ['a hundred and twenty minutes', 120],
  ] as const)
    expect(minutes(text), text).toBe(eta)
  expect(minutes('soon')).toBeUndefined()
})
