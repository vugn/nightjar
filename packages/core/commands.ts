import { z } from 'zod'
import { active, Conflict } from '../dispatch/state.ts'
import { roster } from '../dispatch/roster.ts'
import { publicRules, ruleVersion } from '../triage/index.ts'
import { example, scenarios } from '../simulator/scenarios.ts'
import type { Store } from '../db/interface.ts'
import type { Dispatcher } from './dispatch.ts'
import { browserOn, type Env } from './env.ts'
import { initial, toReport, turn, type Intake } from './intake.ts'
import { callbacks } from './security.ts'
import { snapshot } from './snapshot.ts'

export const safeId = z.string().regex(/^[a-f0-9]{40}$/)

export const requestSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('start'), language: z.enum(['en', 'es']) }),
  z.strictObject({
    kind: z.literal('turn'),
    text: z.string().trim().min(1).max(1000),
    index: z.int().nonnegative(),
  }),
  z.strictObject({ kind: z.literal('demo'), scenario: z.enum(scenarios), guided: z.boolean() }),
  z.strictObject({
    kind: z.literal('manager'),
    id: safeId,
    token: safeId,
    decision: z.enum(['VENDOR', 'RETRY']),
  }),
  z.strictObject({
    kind: z.literal('respond'),
    id: safeId,
    token: safeId,
    accept: z.boolean(),
    eta: z.int().min(1).max(240).optional(),
  }),
  z.strictObject({
    kind: z.literal('action'),
    id: safeId,
    action: z.enum(['arrived', 'late', 'resolve', 'cancel', 'check', 'neighbor']),
  }),
])

export type Command = z.infer<typeof requestSchema>

export class Limited extends Error {}

export async function buildMeta(e: Env, s: Store) {
  return {
    voice: e.VOICE_MODE,
    browser: browserOn(e),
    callbacks: await callbacks(e, s),
    judgeGate: Boolean(e.JUDGE_ACCESS_CODE),
    siteKey: browserOn(e) ? e.TURNSTILE_SITE_KEY : null,
    phone: e.VOICE_MODE !== 'off' ? e.TWILIO_PHONE_NUMBER : null,
    property: roster.property,
    address: roster.address,
    timezone: roster.timezone,
    rules: publicRules,
    ruleVersion,
  }
}

export async function executeCommand(s: Store, desk: Dispatcher, scope: string, action: Command, key: string) {
  if (!(await s.quota('commands:' + scope, 90))) throw new Limited()
  const result = await s.once<{ id?: string }>(scope, 'command:' + key, async () => {
    await s.lockScope(scope)
    const existingDraft = await s.getDraft(scope)
    if ((action.kind === 'demo' || action.kind === 'turn') && (await s.tickets(scope)).length >= 40)
      throw new Conflict('This session is full. Clear it to start again.')
    if (action.kind === 'start' || action.kind === 'turn') {
      let draft: Intake
      if (action.kind === 'start') draft = initial(action.language)
      else {
        if (!existingDraft) throw new Conflict('Start the conversation again.')
        const before = existingDraft as Intake
        if (before.phase === 'done' || before.turns !== action.index)
          throw new Conflict('This turn is already complete.')
        draft = turn(before, action.text, { callback: true, technician: true, autoTech: true })
      }
      await s.setDraft(scope, draft)
      if (draft.phase === 'done') {
        const report = toReport(draft)
        const ticket = await desk.report(scope, report)
        return { id: ticket.id }
      }
      return {}
    }
    if (action.kind === 'demo') {
      const report = example(action.scenario)
      if (action.guided && report.channel === 'automatic') report.channel = 'guided'
      return { id: (await desk.report(scope, report)).id }
    }
    const t = await s.ticket(scope, action.id)
    if (t.channel === 'voice') throw new Conflict('Use the connected phone to respond.')
    if (action.kind === 'manager') {
      await desk.manage(scope, t.id, action.token, action.decision)
    } else if (action.kind === 'respond') {
      const a = active(t)
      if (
        t.channel !== 'guided' ||
        !a ||
        a.simulated ||
        a.status !== 'OFFERED' ||
        (a.deadline != null && a.deadline <= s.clock()) ||
        (action.accept && !action.eta)
      )
        throw new Conflict('Check the offer and arrival time.')
      await desk.decide(
        scope,
        t.id,
        action.token,
        action.accept ? 'ACCEPTED' : 'DECLINED',
        action.accept ? action.eta : undefined,
      )
    } else if (action.action === 'neighbor') {
      if (
        t.triage.inputs.category !== 'water' ||
        !['EN_ROUTE', 'DISPATCHING', 'ARRIVAL_CHECK'].includes(t.state)
      )
        throw new Conflict('No matching open leak.')
      const adjacent = (t.unit.startsWith('1') ? '2' : String(Number(t.unit[0]) - 1)) + t.unit.slice(1)
      const same = await desk.report(scope, {
        unit: adjacent,
        language: t.language,
        facts: { ...t.triage.inputs, affects_other_units: true },
        channel: t.channel,
        linkedLeak: t.id,
        consent: false,
        unanswered: t.triage.unanswered,
      })
      if (same.id !== t.id) throw new Conflict('Outside the merge window.')
    } else await desk.action(scope, t.id, action.action)
    return { id: t.id }
  })
  return { ...result, data: await snapshot(s, scope) }
}
