import { randomBytes } from 'node:crypto'
import type { Audit, Source, Ticket } from '../dispatch/state.ts'
import type { Staff } from '../dispatch/roster.ts'

export const day = 86_400_000
export const uid = () => randomBytes(20).toString('hex')

export type DutyOverride = { onShift?: boolean }

export type Sandbox = {
  id: string
  created: number
  expires: number
  target: string | null
  can_call: boolean
  as_tech: boolean
  muted: boolean
  origin_hash: string | null
  draft: unknown | null
  user_id: string | null
  custom_staff: Staff[] | null
  duty_overrides: Record<string, DutyOverride> | null
}

export type JobType = 'step' | 'timeout' | 'callback' | 'arrival' | 'retry' | 'dial' | 'check' | 'confirm'
export type Job = {
  id: number
  scope: string
  ticket: string
  due: number
  action: JobType
  token: string
  attempts: number
}

export type CallLeg = 'inbound' | 'tech' | 'callback' | 'arrival'
export type CallRole = 'report' | 'resident' | 'technician' | 'manager'

export type CallRecord = {
  sid: string
  scope: string
  leg: CallLeg
  ticket: string | null
  provider: string
  started: number
  ended: number | null
  token: string
  status: string
  sequence: number
  data: unknown | null
  duration: number | null
  price: number | null
  currency: string | null
  link: string | null
}

export type SnapshotCall = {
  leg: string
  provider: string
  status: string
  ticket: string | null
  started: number
  ended: number | null
  duration: number | null
  price: number | null
  currency: string | null
  first_audio_ms: number | null
  fallback: string | null
  turns: number | null
}

export type CallerIdentity = {
  peer: string | null
  role: CallRole
  next_role: CallRole | null
}

/** A phone or browser that rings for one team member in one session. */
export type Device = { scope: string; staff: string; target: string | null; seen: number }

export interface Store {
  clock: () => number
  migrate(): Promise<void>
  ping(): Promise<boolean>
  close(): Promise<void>

  /** Run work inside a database transaction (re-entrant via AsyncLocalStorage in PgStore). */
  write<T>(fn: () => Promise<T>): Promise<T>
  /** Acquire a per-scope lock inside a transaction so concurrent mutations on one session serialize. */
  lockScope(scope: string): Promise<void>

  // Sandboxes & drafts
  create(origin?: string | null, userId?: string | null): Promise<string>
  scope(id: string): Promise<Sandbox | undefined>
  findSandboxForUser(userId: string): Promise<Sandbox | undefined>
  setSandboxRoster(id: string, staff: Staff[] | null, dutyOverrides: Record<string, DutyOverride> | null): Promise<void>
  getDraft(id: string): Promise<unknown | null>
  setDraft(id: string, draft: unknown | null): Promise<void>
  findSandboxByTarget(target: string): Promise<{ id: string } | undefined>
  findRecentTrustedSandbox(originHash: string, target: string): Promise<{ id: string } | undefined>
  setSandboxTarget(id: string, target: string, canCall: boolean, asTech?: boolean): Promise<void>
  muteSandbox(id: string): Promise<void>
  updateSandboxPhoneLink(id: string, target: string | null, canCall: boolean, muted: boolean): Promise<void>
  deleteSandbox(id: string): Promise<void>
  purge(): Promise<void>

  // Quotas & idempotency receipts
  quota(key: string, limit: number, window?: number): Promise<boolean>
  getQuotaUsed(bucket: string): Promise<number | undefined>
  once<T>(scope: string, key: string, fn: () => Promise<T>): Promise<T>
  hasReceipt(scope: string, key: string): Promise<boolean>
  moveReceiptScope(oldScope: string, newScope: string, key: string): Promise<void>

  // Tickets & append-only events
  tickets(scope: string): Promise<Ticket[]>
  ticket(scope: string, id: string): Promise<Ticket>
  save(scope: string, t: Ticket): Promise<void>
  log(scope: string, t: Ticket, kind: string, text: string, source?: Source, detail?: unknown): Promise<void>
  events(scope: string): Promise<Audit[]>
  latestEventId(scope: string): Promise<number>

  // Jobs queue
  schedule(scope: string, t: Ticket, action: JobType, token: string, delay: number): Promise<number>
  nextDue(): Promise<number | undefined>
  claimNext(actions: readonly JobType[]): Promise<Job | undefined>
  deleteJob(id: number): Promise<void>
  deleteTicketJobs(ticketId: string, actions?: readonly JobType[]): Promise<void>
  deletePendingResidentJobs(ticketId: string): Promise<void>
  defer(job: Job): Promise<void>
  stalled(): Promise<number>
  resumeTimers(): Promise<number>

  // Calls, links, caller roles & voice metrics
  getCall(sid: string): Promise<CallRecord | undefined>
  getCallByLink(link: string): Promise<CallRecord | undefined>
  insertCall(input: {
    sid: string
    scope: string
    leg: CallLeg
    ticket?: string | null
    token: string
    provider: string
    started: number
    status: string
    data?: unknown | null
    link?: string | null
  }): Promise<void>
  updateCallProvider(sid: string, provider: string): Promise<void>
  updateCallDataAndTicket(sid: string, data: unknown, ticket: string | null): Promise<void>
  updateCallStatus(sid: string, status: string, ended?: number): Promise<void>
  updateCallFinishing(sid: string): Promise<void>
  updateCallSequenceAndStatus(sid: string, sequence: number, status: string, ended?: number | null): Promise<void>
  updateCallSidByLink(link: string, newSid: string, expectedSid?: string): Promise<void>
  updateCallPricing(sid: string, price: number, currency: string | null, duration: number): Promise<void>
  updateCallScope(sid: string, newScope: string): Promise<void>
  updateCallDesk(sid: string, ticket: string | null, token: string, data: unknown): Promise<void>
  countActiveAiCalls(since: number): Promise<number>
  hasActiveCall(scope: string, since?: number): Promise<boolean>
  hasAnyCall(scope: string): Promise<boolean>
  countOutboundCalls(since: number): Promise<number>
  listCallsForSnapshot(scope: string): Promise<SnapshotCall[]>
  getActiveInboundData(scope: string): Promise<unknown | null>
  listCallsForReconcile(now: number): Promise<CallRecord[]>
  listOpenTechCalls(): Promise<CallRecord[]>

  upsertPhoneLink(scope: string, secret: string, expires: number): Promise<void>
  getPhoneLinkByScope(scope: string): Promise<{ scope: string; secret: string | null; expires: number; sid: string | null } | undefined>
  findPhoneLinkBySecret(secret: string): Promise<{ scope: string; sid: string | null } | undefined>
  hasPendingPhoneLink(): Promise<boolean>
  hasLinkedPhone(scope: string): Promise<boolean>
  consumePhoneLink(scope: string, sid?: string): Promise<void>
  deletePhoneLink(scope: string): Promise<void>

  /** Replaces any earlier invitation for the same person, which ends that device's access. */
  inviteDevice(scope: string, staff: string, secret: string): Promise<void>
  findDevice(secret: string): Promise<Device | undefined>
  listDevices(scope: string): Promise<Device[]>
  updateDevice(scope: string, staff: string, patch: { target?: string; seen?: number }): Promise<void>
  removeDevice(scope: string, staff: string): Promise<void>
  moveDevices(from: string, to: string): Promise<void>

  insertCallerRole(sid: string, peer: string | null, role: CallRole): Promise<void>
  getCallerRole(sid: string): Promise<CallerIdentity | undefined>
  updateCallerRole(sid: string, role: CallRole): Promise<void>
  setNextCallerRole(sid: string, nextRole: CallRole | null): Promise<void>

  ensureVoiceMetrics(sid: string): Promise<void>
  updateVoiceMetrics(
    sid: string,
    patch: { first_audio_ms?: number; fallback?: string; incrementTurns?: boolean },
  ): Promise<void>

  // Global settings
  getSetting(key: string): Promise<string | undefined>
  setSetting(key: string, value: string): Promise<void>
  insertSettingIfAbsent(key: string, value: string): Promise<boolean>
}
