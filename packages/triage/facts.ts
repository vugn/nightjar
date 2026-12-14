import { z } from 'zod'

export const categories = [
  'water',
  'gas_smell',
  'smoke_fire',
  'co_alarm',
  'electrical',
  'heating',
  'cooling',
  'lockout',
  'door_window_security',
  'sewage',
  'no_water',
  'power_out',
  'appliance',
  'pest',
  'noise',
  'other',
] as const
export const factsSchema = z
  .strictObject({
    category: z.enum(categories),
    water_active: z.boolean(),
    water_near_electrical: z.boolean(),
    water_spreading: z.boolean(),
    affects_other_units: z.boolean(),
    water_source: z.enum(['ceiling', 'pipe', 'fixture', 'appliance', 'unknown']),
    gas_smell: z.boolean(),
    smoke_or_fire: z.boolean(),
    co_alarm_sounding: z.boolean(),
    injury: z.boolean(),
    immediate_danger: z.boolean(),
    sparks_or_burning_smell: z.boolean(),
    heat_out: z.boolean(),
    indoor_temp_f: z.number().min(-60).max(180),
    outdoor_temp_f: z.number().min(-120).max(150),
    vulnerable_occupants: z.boolean(),
    power_scope: z.enum(['outlet', 'unit', 'building', 'unknown']),
    lock_issue: z.enum(['tenant_locked_out', 'lock_broken_cannot_secure', 'none']),
    ground_floor: z.boolean(),
    toilets_working: z.int().min(0).max(100),
    disputed: z.boolean(),
  })
  .partial()

export type Facts = z.infer<typeof factsSchema>
export type Category = NonNullable<Facts['category']>
export type Slot = keyof Facts
export const levels = ['P0', 'P1', 'P2', 'P3'] as const
export type Severity = (typeof levels)[number]
export const labels: Record<Category, string> = {
  water: 'Water leak',
  gas_smell: 'Gas odor',
  smoke_fire: 'Smoke or fire',
  co_alarm: 'Carbon monoxide alarm',
  electrical: 'Electrical issue',
  heating: 'Heating outage',
  cooling: 'Cooling outage',
  lockout: 'Lockout',
  door_window_security: 'Unsecured entry',
  sewage: 'Sewage backup',
  no_water: 'Water outage',
  power_out: 'Power outage',
  appliance: 'Appliance issue',
  pest: 'Pests',
  noise: 'Noise',
  other: 'Maintenance request',
}
export function describeIssue(facts: Facts) {
  if (facts.gas_smell || facts.category === 'gas_smell') return labels.gas_smell
  if (facts.smoke_or_fire || facts.category === 'smoke_fire') return labels.smoke_fire
  if (facts.co_alarm_sounding || facts.category === 'co_alarm') return labels.co_alarm
  if (facts.immediate_danger || facts.injury) return 'Immediate danger'
  if (facts.sparks_or_burning_smell) return 'Electrical danger'
  if (facts.category === 'water' && facts.water_source === 'ceiling') return 'Ceiling leak'
  return labels[facts.category ?? 'other']
}
