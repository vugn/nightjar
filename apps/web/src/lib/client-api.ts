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

export type AuthUser = {
  id: string
  name: string
  email: string
  role: 'admin' | 'resident' | 'technician'
  unit: string | null
  staffId: string | null
}
export type Case = { ticket: Ticket; events: Audit[] }
export type Session = { user: AuthUser; data: Snapshot; config: Config; samples: Record<Example, Case> }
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

export const words = (s: string) =>
  s
    .toLowerCase()
    .replaceAll('_', ' ')
    .replace(/^./, (x) => x.toUpperCase())

export function say(text: string, lang = 'en') {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return
  hush()
  const line = new SpeechSynthesisUtterance(text)
  line.lang = lang === 'es' ? 'es-US' : 'en-US'
  line.rate = 1.03
  window.speechSynthesis.speak(line)
}

export function hush() {
  if (typeof window !== 'undefined') window.speechSynthesis?.cancel()
}

export type Chat = { name: string; text: string; time: number; lang?: string; historical?: boolean }

export const statusName: Record<string, string> = {
  DEFERRED_TO_MORNING: 'Morning queue',
  SAFETY_ADVISED: 'Safety hold',
  ARRIVAL_CHECK: 'Checking arrival',
  ESCALATED_MANAGER: 'Manager escalation',
  MANAGER_HANDLING: 'Manager handling',
}

export const status = (s: string) => statusName[s] ?? words(s)
