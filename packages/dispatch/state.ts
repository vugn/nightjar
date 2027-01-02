import type { Language } from '../scripts/index.ts'
import type { Triage } from '../triage/index.ts'
import type { Staff, Pool, rank } from './roster.ts'

export const transitions = {
  TRIAGED: ['SAFETY_ADVISED', 'DISPATCHING', 'DEFERRED_TO_MORNING', 'ESCALATED_MANAGER'],
  DEFERRED_TO_MORNING: ['DISPATCHING', 'ESCALATED_MANAGER', 'CANCELLED'],
  SAFETY_ADVISED: ['MANAGER_NOTIFIED', 'UNCOVERED'],
  MANAGER_NOTIFIED: [],
  DISPATCHING: ['EN_ROUTE', 'ESCALATED_MANAGER', 'CANCELLED'],
  EN_ROUTE: ['ARRIVED', 'ARRIVAL_CHECK', 'DISPATCHING', 'CANCELLED'],
  ARRIVAL_CHECK: ['ARRIVED', 'DISPATCHING', 'ESCALATED_MANAGER', 'CANCELLED'],
  ARRIVED: ['RESOLVED'],
  RESOLVED: [],
  ESCALATED_MANAGER: ['MANAGER_HANDLING', 'DISPATCHING', 'UNCOVERED', 'CANCELLED'],
  MANAGER_HANDLING: ['RESOLVED', 'DISPATCHING', 'UNCOVERED', 'CANCELLED'],
  UNCOVERED: ['DISPATCHING', 'SAFETY_ADVISED', 'ESCALATED_MANAGER', 'CANCELLED'],
  CANCELLED: [],
} as const
export type State = keyof typeof transitions
export const attemptOutcomes = [
  'NO_ANSWER',
  'BUSY',
  'FAILED',
  'MACHINE_DETECTED',
  'DECLINED',
  'TIMEOUT',
  'HUNG_UP',
  'ACCEPTED',
  'OPT_OUT',
  'SUPERSEDED',
] as const
export type Outcome = (typeof attemptOutcomes)[number]
export type Attempt = {
  id: string
  staff: Staff
  at: number
  deadline?: number
  answered?: number
  ended?: number
  reason: string
  simulated: boolean
  status: 'RINGING' | 'OFFERED' | Outcome
  round: number
  pool: Pool
}
export type Scenario = 'guided' | 'automatic' | 'escalation' | 'uncovered' | 'voice'
export type Ticket = {
  id: string
  ref: number
  unit: string
  residentName?: string
  created: number
  updated: number
  language: Language
  channel: Scenario
  state: State
  triage: Triage
  reports: number
  consent: boolean
  playTech: boolean
  staff: Staff[]
  ranking: ReturnType<typeof rank>
  attempts: Attempt[]
  pool: Pool
  round: number
  roundStarted: number
  assignee?: string
  accepted?: number
  eta?: number
  callback?: 'pending' | 'delivered' | 'missed' | 'paused'
  sourceCall?: string
  supersededBy?: number
  relatedUnits?: string[]
  managerOnly?: boolean
  managerReview?: { token: string; summary: string; vendor?: string; retryMinutes?: number }
}
export type Source = 'policy' | 'simulated' | 'participant' | 'twilio' | 'system'
export type Audit = {
  id: number
  ticket: string
  at: number
  kind: string
  text: string
  source: Source
  detail?: unknown
}
export const active = (ticket: Ticket) =>
  ticket.attempts.find((a) => a.status === 'RINGING' || a.status === 'OFFERED')
export const holdsJob = (ticket: Ticket) => ['EN_ROUTE', 'ARRIVAL_CHECK', 'ARRIVED'].includes(ticket.state)
export function move(ticket: Ticket, to: State) {
  if (!(transitions[ticket.state] as readonly State[]).includes(to))
    throw new Conflict('This action is no longer available.')
  ticket.state = to
}
export class Conflict extends Error {}
