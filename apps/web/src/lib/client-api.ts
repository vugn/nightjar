import type { Command } from '../../../../packages/core/commands.ts'
import type { Snapshot } from '../../../../packages/core/snapshot.ts'
import type { Example } from '../../../../packages/simulator/scenarios.ts'
import type { Audit, Ticket } from '../../../../packages/dispatch/state.ts'
import type { publicRules } from '../../../../packages/triage/index.ts'

export type Config = {
  voice: string
  phone: string | null
  siteKey: string | null
  browser: boolean
  callbacks: boolean
  property: string
  address: string
  timezone: string
  ruleVersion: string
  rules: typeof publicRules
}

export type Case = { ticket: Ticket; events: Audit[] }
export type Session = { data: Snapshot; config: Config; samples: Record<Example, Case> }
export type Send = (action: Command) => Promise<{ data: Snapshot; id?: string }>

export async function request<T>(path: string, method = 'GET', data?: unknown): Promise<T> {
  const options: RequestInit = {
    method,
    headers:
      method === 'GET'
        ? {}
        : {
            'x-nightjar': '1',
            'idempotency-key': crypto.randomUUID(),
            ...(data ? { 'content-type': 'application/json' } : {}),
          },
    body: data ? JSON.stringify(data) : undefined,
  }
  const attempt = () => fetch('/api/' + path, { ...options, signal: AbortSignal.timeout(12000) })
  // Reuse the receipt if the server committed the command before the response was lost.
  const first = await attempt().catch((err) => {
    if (path !== 'command') throw err
    return null
  })
  const res = !first || (path === 'command' && first.status >= 500) ? await attempt() : first
  if (!res.ok)
    throw Error((await res.json().catch(() => ({}))).error || 'The desk is unavailable. Try again.')
  return res.json()
}

const fmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Los_Angeles',
  hourCycle: 'h23',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

export const clock = (at: number) => fmt.format(at)

export const pretty = (phone: string) => phone.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '+1 ($1) $2-$3')

export const words = (s: string) =>
  s
    .toLowerCase()
    .replaceAll('_', ' ')
    .replace(/\bhvac\b|^./g, (x) => x.toUpperCase())

export const statusName: Record<string, string> = {
  DEFERRED_TO_MORNING: 'Morning queue',
  SAFETY_ADVISED: 'Safety hold',
  ARRIVAL_CHECK: 'Checking arrival',
  ESCALATED_MANAGER: 'Manager escalation',
  MANAGER_HANDLING: 'Manager handling',
}

export const status = (s: string) => statusName[s] ?? words(s)
