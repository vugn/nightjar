import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import fc from 'fast-check'
import { categories, type Facts, type Severity } from '../packages/triage/facts.ts'
import { limits, loadPolicy, mergeFacts, triage } from '../packages/triage/index.ts'

const cases: [string, Severity, Facts][] = [
  ['R01', 'P0', { category: 'gas_smell' }],
  ['R02', 'P0', { category: 'smoke_fire' }],
  ['R03', 'P0', { category: 'co_alarm' }],
  ['R04', 'P0', { immediate_danger: true }],
  ['R04', 'P0', { injury: true }],
  ['R05', 'P0', { sparks_or_burning_smell: true }],
  ['R06', 'P1', { water_active: true, water_near_electrical: true }],
  ['R07', 'P1', { water_active: true, water_source: 'ceiling' }],
  ['R07', 'P1', { water_active: true, affects_other_units: true }],
  ['R07', 'P1', { water_active: true, water_spreading: true }],
  ['R08', 'P1', { category: 'sewage' }],
  ['R09', 'P1', { heat_out: true, outdoor_temp_f: 39.9 }],
  ['R10', 'P1', { heat_out: true, outdoor_temp_f: 54.9, vulnerable_occupants: true }],
  ['R11', 'P1', { lock_issue: 'lock_broken_cannot_secure', ground_floor: true }],
  ['R12', 'P1', { power_scope: 'building' }],
  ['R13', 'P1', { category: 'no_water', affects_other_units: true }],
  ['R14', 'P2', { toilets_working: 0 }],
  ['R15', 'P1', { category: 'cooling', outdoor_temp_f: 90.1, vulnerable_occupants: true }],
  ['R16', 'P2', { lock_issue: 'tenant_locked_out' }],
  ['R17', 'P2', { water_active: true, water_spreading: false }],
  ['R18', 'P2', { heat_out: true, outdoor_temp_f: 40 }],
  ['R18', 'P2', { heat_out: true, outdoor_temp_f: 55, vulnerable_occupants: true }],
  ['R19', 'P3', { category: 'cooling', outdoor_temp_f: 90, vulnerable_occupants: true }],
  ['R19', 'P3', { category: 'noise' }],
  ['R20', 'P2', { power_scope: 'unit' }],
  ['R20', 'P2', { disputed: true }],
]
it.each(cases)('%s → %s from %j', (rule, severity, facts) => {
  const t = triage(facts)
  expect(t.severity).toBe(severity)
  expect(t.matchedRules).toContain(rule)
  expect(t.sayVerbatim.en).toBeTruthy()
  expect(t.sayVerbatim.es).toBeTruthy()
})
const hazards: Facts[] = [
  { gas_smell: true },
  { smoke_or_fire: true },
  { injury: true },
  { co_alarm_sounding: true },
  { sparks_or_burning_smell: true },
  { immediate_danger: true },
]
it.each(categories.flatMap((category) => hazards.map((h) => ({ category, ...h }))))(
  'life safety overrides %j',
  (f) => {
    const t = triage(f, limits.followUps)
    expect(t.severity).toBe('P0')
    expect(t.requiredFollowUps).toHaveLength(0)
    expect(t.dispatchNow).toBe(false)
    expect(t.sayVerbatim.en).toContain('911')
    expect(t.sayVerbatim.es).toContain('911')
  },
)
it.each(
  categories.flatMap((category) =>
    [false, true].map((water_near_electrical) => ({ category, water_near_electrical })),
  ),
)('spreading water overrides ordinary categories %j', (f) => {
  const t = triage({ ...f, water_active: true, water_spreading: true })
  if (t.severity !== 'P0') {
    expect(t.severity).toBe('P1')
    expect(t.matchedRules).toEqual([
      ...(f.water_near_electrical ? ['R06'] : []),
      'R07',
      ...(f.category === 'sewage' ? ['R08'] : []),
    ])
  } else expect(['gas_smell', 'co_alarm', 'smoke_fire']).toContain(f.category)
})
it('asks about a dishwasher leak first, then defers only a contained appliance issue', () => {
  const f = { category: 'appliance' } as const
  expect(triage(f).requiredFollowUps[0]).toBe('water_active')
  expect(triage(f, 2)).toMatchObject({ severity: 'P1', needsHumanReview: true, matchedRules: ['R99'] })
  expect(triage({ ...f, water_active: false }, 2)).toMatchObject({
    severity: 'P3',
    requiredFollowUps: [],
    dispatchNow: false,
  })
})
it('allows only the vulnerable P2 exception', () => {
  expect(triage({ toilets_working: 0, vulnerable_occupants: true }).dispatchNow).toBe(true)
  expect(triage({ toilets_working: 0, vulnerable_occupants: false }).dispatchNow).toBe(false)
})
it('does not let a model choose severity, scripts or personnel', () => {
  for (const key of ['severity', 'staff', 'number', 'assignee', 'sayVerbatim', 'dispatchNow', 'uncertain'])
    expect(() => triage({ [key]: 'override' })).toThrow()
})
it('rejects damaged policies before serving requests', () => {
  const raw = readFileSync('config/rules.yaml', 'utf8')
  for (const [k, v] of [
    ['cold: 40', 'cold: 72'],
    ['R04', 'R98'],
    ['GAS_EVACUATE', 'ROUTINE'],
    ['callSeconds: 360', 'callSeconds: 365'],
    ['gas_smell: true', 'gas_smell: false'],
    ['water_active', 'unexpected'],
  ] as const)
    expect(() => loadPolicy(raw.replace(k, v))).toThrow()
})
const data = fc.record(
  {
    category: fc.constantFrom(...categories),
    water_active: fc.boolean(),
    affects_other_units: fc.boolean(),
    water_spreading: fc.boolean(),
    water_near_electrical: fc.boolean(),
    heat_out: fc.boolean(),
    outdoor_temp_f: fc.integer({ min: -25, max: 130 }),
    vulnerable_occupants: fc.boolean(),
    toilets_working: fc.nat({ max: 3 }),
    injury: fc.boolean(),
  },
  { requiredKeys: ['category'] },
)
const runs = { numRuns: 1000, seed: 1042 }
it('never reduces severity when a hazard is added', () =>
  fc.assert(
    fc.property(
      data,
      fc.constantFrom(
        ...hazards,
        { water_spreading: true },
        { water_near_electrical: true },
        { water_active: true },
        { heat_out: true },
        { vulnerable_occupants: true },
      ),
      (f, signal) => triage({ ...f, ...signal }).severity <= triage(f).severity,
    ),
    runs,
  ))
it('P0 is latched even after complete corrections', () =>
  fc.assert(
    fc.property(
      data,
      fc.constantFrom(
        ...hazards,
        { category: 'gas_smell' } as const,
        { category: 'smoke_fire' } as const,
        { category: 'co_alarm' } as const,
      ),
      (f, signal) =>
        triage(
          mergeFacts(signal, {
            ...f,
            injury: false,
            gas_smell: false,
            immediate_danger: false,
            co_alarm_sounding: false,
            smoke_or_fire: false,
            sparks_or_burning_smell: false,
          }),
        ).severity === 'P0',
    ),
    runs,
  ))
it('replays identical decisions', () =>
  fc.assert(
    fc.property(data, fc.nat({ max: 3 }), (f, n) => {
      const t = triage(f, n)
      expect(triage(t.inputs, t.unanswered)).toEqual(t)
    }),
    runs,
  ))
