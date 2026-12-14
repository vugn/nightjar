import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { z } from 'zod'
import { categories, type Facts } from '../triage/facts.ts'
import { resolveRepoFile } from '../scripts/config.ts'

export const skillSchema = z.enum(['plumbing', 'general', 'electrical', 'hvac', 'locksmith'])
export const staffTiers = ['primary', 'backup', 'vendor', 'manager', 'backup_manager'] as const
export const staffMemberSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_]+$/),
  name: z.string().trim().min(2).max(60),
  tier: z.enum(staffTiers),
  skills: z.array(skillSchema).nonempty(),
  consent: z.boolean(),
  limit: z.int().positive().max(20),
})
const unique = (values: string[]) => new Set(values).size === values.length
const schema = z.strictObject({
  property: z.string().min(1),
  address: z.string().min(1),
  timezone: z.string().refine((zone) => Intl.supportedValuesOf('timeZone').includes(zone)),
  units: z
    .array(z.string().regex(/^[1-9][A-Z]$/))
    .nonempty()
    .refine(unique),
  staff: z
    .array(staffMemberSchema)
    .nonempty()
    .refine((staff) => unique(staff.map((s) => s.id))),
  skill_map: z.partialRecord(z.enum(categories), skillSchema),
})
export const roster = schema.parse(
  parse(readFileSync(resolveRepoFile('config', 'roster.demo.yaml'), 'utf8')),
)
export type Staff = z.infer<typeof staffMemberSchema>
export type Duty = {
  onShift?: boolean
  tonight?: number
  recent?: number
  last?: number
  optedOut?: boolean
  busy?: boolean
  invalid?: boolean
}
export type Duties = Record<string, Duty>
export type Pool = 'team' | 'vendor' | 'manager'
export const skillFor = (facts: Facts) =>
  facts.water_active || facts.toilets_working === 0
    ? 'plumbing'
    : (roster.skill_map[facts.category ?? 'other'] ?? 'general')

export function rank(staff: Staff[], duty: Duties, skill: z.infer<typeof skillSchema>, pool: Pool = 'team') {
  return staff
    .map((s, index) => {
      const d = duty[s.id] ?? {}
      const reasons: string[] = []
      const isManager = s.tier === 'manager' || s.tier === 'backup_manager'
      if (s.tier === 'vendor' && pool !== 'vendor') reasons.push('Vendor approval required')
      if ((pool === 'manager') !== isManager || (pool === 'vendor' && s.tier !== 'vendor'))
        reasons.push('Outside this escalation tier')
      if (d.onShift === false) reasons.push('Off shift')
      if (!isManager && !s.skills.includes(skill)) reasons.push('Missing ' + skill + ' skill')
      if (!s.consent) reasons.push('No AI call consent')
      if (d.optedOut) reasons.push('Opted out tonight')
      if ((d.tonight ?? 0) >= s.limit) reasons.push('Nightly limit reached')
      if (d.busy) reasons.push('Already on an offer or job')
      if (d.invalid) reasons.push('Invalid destination')
      const recent = d.recent ?? 0
      return {
        staff: s,
        index,
        recent,
        last: d.last ?? 0,
        eligible: !reasons.length,
        reason: reasons.length
          ? reasons.join(' · ')
          : s.tier.replace('_', ' ') +
            ' · ' +
            recent +
            ' wake-ups in 14 days · ' +
            (isManager ? 'on duty' : skill),
      }
    })
    .sort(
      (a, b) =>
        Number(b.eligible) - Number(a.eligible) ||
        staffTiers.indexOf(a.staff.tier) - staffTiers.indexOf(b.staff.tier) ||
        a.recent - b.recent ||
        a.last - b.last ||
        a.index - b.index,
    )
}

export function shiftDay(time: number) {
  // A night belongs to the local calendar day on which it started, including after midnight.
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: roster.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(time)
  const n = (key: string) => Number(parts.find((p) => p.type === key)?.value)
  return new Date(Date.UTC(n('year'), n('month') - 1, n('day') - Number(n('hour') < 12)))
    .toISOString()
    .slice(0, 10)
}
