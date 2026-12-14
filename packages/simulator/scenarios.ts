import type { Report } from '../core/dispatch.ts'

export const scenarios = [
  'leak',
  'routine',
  'gas',
  'spanish',
  'escalation',
  'uncovered',
  'minor',
  'uncertain',
  'power',
] as const
export type Example = (typeof scenarios)[number]
export const titles: Record<Example, string> = {
  leak: 'Ceiling leak',
  routine: 'Dishwasher',
  gas: 'Gas odor',
  spanish: 'Fuga de agua',
  escalation: 'Team unavailable',
  uncovered: 'Nobody picks up',
  minor: 'Contained leak',
  uncertain: 'Unclear report',
  power: 'Building outage',
}
export const statements: Record<Example, string> = {
  leak: 'Water is coming through my ceiling, right by the light.',
  routine: 'My dishwasher won’t drain. The water is staying inside.',
  gas: 'I think I smell gas in the hallway.',
  spanish: 'Está cayendo agua del techo junto a la luz.',
  escalation: 'A pipe burst in the bathroom. It’s spreading, away from the outlets.',
  uncovered: 'There’s a ceiling leak near an outlet and it’s still coming in.',
  minor: 'The tap is dripping in the sink. It’s contained, away from outlets.',
  uncertain: 'There’s water on the floor. I can’t tell where it’s coming from.',
  power: 'We’ve lost power in the whole building. No sparks or burning smell.',
}
const water = {
  category: 'water',
  water_active: true,
  water_near_electrical: true,
  water_source: 'ceiling',
} as const
export function example(name: Example): Report {
  const report: Report = {
    unit: '3B',
    language: name === 'spanish' ? 'es' : 'en',
    channel: 'automatic',
    consent: true,
    facts: water,
  }
  switch (name) {
    case 'routine':
      return { ...report, consent: false, facts: { category: 'appliance', water_active: false } }
    case 'gas':
      return { ...report, consent: false, facts: { category: 'gas_smell' } }
    case 'escalation':
      return {
        ...report,
        channel: 'escalation',
        facts: {
          category: 'water',
          water_active: true,
          water_spreading: true,
          water_source: 'pipe',
          water_near_electrical: false,
        },
      }
    case 'uncovered':
      return { ...report, channel: 'uncovered' }
    case 'minor':
      return {
        ...report,
        consent: false,
        facts: {
          category: 'water',
          water_active: true,
          water_source: 'fixture',
          water_spreading: false,
          affects_other_units: false,
          water_near_electrical: false,
        },
      }
    case 'power':
      return {
        ...report,
        consent: false,
        facts: { category: 'power_out', power_scope: 'building', sparks_or_burning_smell: false },
      }
    case 'uncertain':
      return { ...report, unanswered: 2, facts: { category: 'water' } }
    default:
      return report
  }
}
