import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { parse } from 'yaml'
import { z } from 'zod'
import { scripts, type ScriptId, copy } from '../scripts/index.ts'
import { resolveRepoFile } from '../scripts/config.ts'
import { factsSchema, levels, type Facts, type Slot } from './facts.ts'

const count = z.int().positive()
const conditions = factsSchema.extend({
  outdoor_temp_f: z.enum(['cold', 'vulnerableCold', 'hot']).optional(),
  uncertain: z.literal(true).optional(),
})
const schema = z.strictObject({
  thresholds: z.strictObject({
    cold: z.number(),
    vulnerableCold: z.number(),
    hot: z.number(),
    followUps: count.max(4),
    mergeMinutes: count,
    ringSeconds: count.max(60),
    decisionSeconds: count.max(180),
    callSeconds: count.max(360),
    maxDispatchMinutes: count,
    arrivalBufferMinutes: count,
    unknownEtaMinutes: count,
    retryMinutes: count,
    retryLimit: count.max(10),
    maxEtaMinutes: count.max(480),
  }),
  rules: z.array(
    z.strictObject({
      id: z.string().regex(/^R\d\d$/),
      level: z.enum(levels),
      reason: z.string().min(8),
      script: z.enum(Object.keys(scripts) as ScriptId[]),
      any: z.array(conditions).nonempty(),
    }),
  ),
})
const expected = {
  P0: ['R01', 'R02', 'R03', 'R04', 'R05'],
  P1: ['R06', 'R07', 'R08', 'R09', 'R10', 'R11', 'R12', 'R13', 'R15', 'R99'],
  P2: ['R14', 'R16', 'R17', 'R18', 'R20'],
  P3: ['R19'],
}
export function loadPolicy(source: string) {
  const data = schema.parse(parse(source, { maxAliasCount: 0 }))
  const { cold, vulnerableCold, hot } = data.thresholds
  if (!(cold < vulnerableCold && vulnerableCold < hot)) throw Error('Invalid temperature thresholds')
  for (const level of levels) {
    const ids = data.rules.filter((r) => r.level === level).map((r) => r.id)
    if (ids.join() !== expected[level].join()) throw Error('Invalid or missing rule in ' + level)
  }
  const literal = (id: string) => data.rules.find((r) => r.id === id)!
  const safety = [
    [[{ category: 'gas_smell' }, { gas_smell: true }], 'GAS_EVACUATE'],
    [[{ category: 'smoke_fire' }, { smoke_or_fire: true }], 'FIRE_EVACUATE'],
    [[{ category: 'co_alarm' }, { co_alarm_sounding: true }], 'CO_EVACUATE'],
    [[{ injury: true }, { immediate_danger: true }], 'EMERGENCY_911'],
    [[{ sparks_or_burning_smell: true }], 'ELECTRICAL_DANGER'],
  ] as const
  safety.forEach(([any, script], i) => {
    const rule = literal(expected.P0[i]!)
    if (JSON.stringify(rule.any) !== JSON.stringify(any) || rule.script !== script)
      throw Error('Unsafe P0 rule ' + rule.id)
  })
  for (const rule of data.rules) {
    if (
      rule.any.some(
        (row) =>
          (Object.keys(row).length === 0) !== (rule.id === 'R19') ||
          (row.uncertain === true) !== (rule.id === 'R99'),
      )
    )
      throw Error('Invalid rule conditions: ' + rule.id)
  }
  return data
}

const source = readFileSync(resolveRepoFile('config', 'rules.yaml'), 'utf8')
const policy = loadPolicy(source)
export const limits = Object.freeze(policy.thresholds)
export const ruleVersion = createHash('sha256')
  .update(source)
  .update(JSON.stringify(scripts))
  .digest('hex')
  .slice(0, 12)
export const publicRules = policy.rules.map(({ id, level, reason, script }) => ({
  id,
  level,
  reason,
  script,
}))

export const prompts = {
  category: copy('What seems to be wrong?', '¿Qué está pasando?'),
  water_active: copy('Is any water leaking out right now?', '¿Está saliendo agua ahora?'),
  water_near_electrical: copy(
    'Is water near a light, an outlet or anything plugged in?',
    '¿Hay agua cerca de una luz, un enchufe o un aparato conectado?',
  ),
  water_source: copy('Where is the water coming from?', '¿De dónde viene el agua?'),
  water_spreading: copy('Is the water spreading?', '¿Se está extendiendo el agua?'),
  affects_other_units: copy(
    'Are other apartments or shared areas affected?',
    '¿Afecta a otros apartamentos o zonas comunes?',
  ),
  sparks_or_burning_smell: copy('Are there sparks or a burning smell?', '¿Hay chispas u olor a quemado?'),
  heat_out: copy('Is the heat completely off?', '¿La calefacción está apagada por completo?'),
  outdoor_temp_f: copy(
    'About how many degrees Fahrenheit is it outside?',
    '¿Qué temperatura hace afuera en grados Fahrenheit?',
  ),
  vulnerable_occupants: copy(
    'Is anyone especially vulnerable, like a baby or an older adult?',
    '¿Hay alguien vulnerable, como un bebé o una persona mayor?',
  ),
  power_scope: copy(
    'Is it one outlet, your unit or the whole building?',
    '¿Es un enchufe, su apartamento o todo el edificio?',
  ),
  lock_issue: copy(
    'Are you locked out, or can you no longer secure the door?',
    '¿Se quedó fuera o no puede asegurar la puerta?',
  ),
  ground_floor: copy('Is it on the ground floor?', '¿Está en la planta baja?'),
}
export type Question = keyof typeof prompts

function missing(f: Facts) {
  const slots: Question[] = []
  const ask = (...keys: Question[]) => {
    for (const k of keys) if (f[k] == null || f[k] === 'unknown') slots.push(k)
  }
  if (f.category === 'water' || f.category === 'appliance' || f.water_active) {
    ask('water_active')
    if (f.water_active !== false) {
      ask('water_near_electrical')
      if (
        !f.water_near_electrical &&
        f.water_source !== 'ceiling' &&
        !f.water_spreading &&
        !f.affects_other_units
      )
        ask('water_source', 'water_spreading', 'affects_other_units')
    }
  }
  if (f.category === 'electrical' || f.category === 'power_out') ask('sparks_or_burning_smell', 'power_scope')
  if (f.category === 'heating') ask('heat_out')
  if (f.heat_out || f.category === 'cooling') {
    ask('outdoor_temp_f')
    if (
      f.outdoor_temp_f == null ||
      (f.heat_out && f.outdoor_temp_f >= limits.cold && f.outdoor_temp_f < limits.vulnerableCold) ||
      (f.category === 'cooling' && f.outdoor_temp_f > limits.hot)
    )
      ask('vulnerable_occupants')
  }
  if (f.category === 'door_window_security') ask('lock_issue')
  if (f.lock_issue === 'lock_broken_cannot_secure') ask('ground_floor')
  if (f.category === 'no_water') ask('affects_other_units')
  if (f.toilets_working === 0 && !slots.includes('vulnerable_occupants')) ask('vulnerable_occupants')
  ask('category')
  return slots
}

// A withdrawal can correct a location or ordinary fact, never erase a life-safety signal.
export function mergeFacts(current: Facts, patch: Facts): Facts {
  const merged = { ...current, ...factsSchema.parse(patch) }
  for (const key of [
    'gas_smell',
    'smoke_or_fire',
    'co_alarm_sounding',
    'injury',
    'immediate_danger',
    'sparks_or_burning_smell',
  ] as const)
    if (current[key]) merged[key] = true
  if (current.category === 'gas_smell') merged.gas_smell = true
  if (current.category === 'co_alarm') merged.co_alarm_sounding = true
  if (current.category === 'smoke_fire') merged.smoke_or_fire = true
  return merged
}

export function triage(input: Facts, unanswered = 0) {
  const f = factsSchema.parse(input)
  const needed = missing(f)
  const uncertain = needed.length > 0 && unanswered >= limits.followUps
  const matched = policy.rules.filter((rule) =>
    rule.any.some((row) =>
      Object.entries(row).every(([key, value]) => {
        if (key === 'uncertain') return uncertain
        if (key !== 'outdoor_temp_f') return f[key as Slot] === value
        const temp = f.outdoor_temp_f
        if (temp == null) return false
        return value === 'hot' ? temp > limits.hot : temp < limits[value as 'vulnerableCold' | 'cold']
      }),
    ),
  )
  matched.sort((a, b) => levels.indexOf(a.level) - levels.indexOf(b.level))
  const rule = matched[0]!
  const reasons = matched.filter((r) => r.level === rule.level)
  const p0 = rule.level === 'P0'
  return {
    severity: rule.level,
    dispatchNow:
      rule.level === 'P1' ||
      (rule.level === 'P2' && f.toilets_working === 0 && f.vulnerable_occupants === true),
    matchedRules: reasons.map((r) => r.id),
    reasons: reasons.map((r) => r.reason),
    scriptId: rule.script,
    sayVerbatim: scripts[rule.script],
    requiredFollowUps: p0 || uncertain ? [] : needed,
    needsHumanReview: !p0 && (uncertain || !!f.disputed || rule.id === 'R12'),
    inputs: f,
    unanswered,
    ruleVersion,
  }
}
export type Triage = ReturnType<typeof triage>
