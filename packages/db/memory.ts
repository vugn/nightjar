import { Conflict, type Audit, type Source, type Ticket } from '../dispatch/state.ts'
import type { Staff } from '../dispatch/roster.ts'
import {
  day,
  uid,
  type CallLeg,
  type CallRecord,
  type CallRole,
  type CallerIdentity,
  type Device,
  type DutyOverride,
  type Job,
  type JobType,
  type Sandbox,
  type SnapshotCall,
  type Store,
} from './interface.ts'

/** In-memory Store implementation for isolated deterministic scenario replays. */
export class MemoryStore implements Store {
  clock: () => number
  private readonly sandboxes = new Map<string, Sandbox>()
  private readonly ticketsMap = new Map<string, Ticket>()
  private readonly eventsList: (Audit & { scope: string })[] = []
  private readonly jobsMap = new Map<number, Job>()
  private readonly callsMap = new Map<string, CallRecord>()
  private readonly phoneLinks = new Map<string, { scope: string; secret: string | null; expires: number; sid: string | null }>()
  private readonly devices = new Map<string, Device & { secret: string }>()
  private readonly callerRoles = new Map<string, CallerIdentity>()
  private readonly metrics = new Map<string, { first_audio_ms: number | null; fallback: string | null; turns: number }>()
  private readonly receiptsMap = new Map<string, unknown>()
  private readonly quotasMap = new Map<string, { used: number; expires: number }>()
  private readonly settingsMap = new Map<string, string>()
  private nextEventId = 1
  private nextJobId = 1

  constructor(clock = Date.now) {
    this.clock = clock
  }

  async migrate() {}
  async ping() {
    return true
  }
  async close() {}

  async write<T>(fn: () => Promise<T>): Promise<T> {
    return fn()
  }

  async lockScope(_scope: string) {}

  async create(origin: string | null = null, userId: string | null = null) {
    const id = uid()
    const now = this.clock()
    this.sandboxes.set(id, {
      id,
      created: now,
      expires: now + day,
      target: null,
      can_call: false,
      as_tech: false,
      muted: false,
      origin_hash: origin,
      draft: null,
      user_id: userId,
      custom_staff: null,
      duty_overrides: null,
    })
    return id
  }

  async scope(id: string) {
    const row = this.sandboxes.get(id)
    return row && row.expires > this.clock() ? structuredClone(row) : undefined
  }

  async findSandboxForUser(userId: string) {
    const now = this.clock()
    const matches = [...this.sandboxes.values()]
      .filter((s) => s.user_id === userId && s.expires > now)
      .sort((a, b) => b.created - a.created)
    return matches[0] ? structuredClone(matches[0]) : undefined
  }

  async setSandboxRoster(
    id: string,
    staff: Staff[] | null,
    dutyOverrides: Record<string, DutyOverride> | null,
  ) {
    const row = this.sandboxes.get(id)
    if (!row) return
    row.custom_staff = staff ? structuredClone(staff) : null
    row.duty_overrides = dutyOverrides ? structuredClone(dutyOverrides) : null
  }

  async getDraft(id: string) {
    return structuredClone(this.sandboxes.get(id)?.draft ?? null)
  }

  async setDraft(id: string, draft: unknown | null) {
    const row = this.sandboxes.get(id)
    if (row) row.draft = structuredClone(draft)
  }

  async findSandboxByTarget(target: string) {
    for (const row of this.sandboxes.values()) {
      if (row.target === target) return { id: row.id }
    }
    return undefined
  }

  async findRecentTrustedSandbox(originHash: string, target: string) {
    const now = this.clock()
    const matches = [...this.sandboxes.values()]
      .filter(
        (s) =>
          s.origin_hash === originHash &&
          s.target === target &&
          s.expires > now &&
          !this.phoneLinks.get(s.id)?.sid,
      )
      .sort((a, b) => b.created - a.created)
    return matches[0] ? { id: matches[0].id } : undefined
  }

  async setSandboxTarget(id: string, target: string, canCall: boolean, asTech?: boolean) {
    const row = this.sandboxes.get(id)
    if (!row) return
    row.target = target
    row.can_call = canCall
    if (asTech !== undefined) row.as_tech = asTech
  }

  async muteSandbox(id: string) {
    const row = this.sandboxes.get(id)
    if (row) row.muted = true
  }

  async updateSandboxPhoneLink(id: string, target: string | null, canCall: boolean, muted: boolean) {
    const row = this.sandboxes.get(id)
    if (!row) return
    row.target = target
    row.can_call = canCall
    row.muted = muted
  }

  async deleteSandbox(id: string) {
    this.sandboxes.delete(id)
    for (const [tid, t] of this.ticketsMap) {
      if ((t as Ticket & { _scope?: string })._scope === id) this.ticketsMap.delete(tid)
    }
    for (let i = this.eventsList.length - 1; i >= 0; i--) {
      if (this.eventsList[i]!.scope === id) this.eventsList.splice(i, 1)
    }
    for (const [jid, j] of this.jobsMap) {
      if (j.scope === id) this.jobsMap.delete(jid)
    }
    for (const [sid, c] of this.callsMap) {
      if (c.scope === id) {
        this.callsMap.delete(sid)
        this.callerRoles.delete(sid)
        this.metrics.delete(sid)
      }
    }
    this.phoneLinks.delete(id)
    for (const [key, d] of this.devices) if (d.scope === id) this.devices.delete(key)
    for (const key of this.receiptsMap.keys()) {
      if (key.startsWith(id + '\0')) this.receiptsMap.delete(key)
    }
  }

  async purge() {
    const now = this.clock()
    for (const [scope, link] of this.phoneLinks) {
      if (!link.sid && link.expires <= now) this.phoneLinks.delete(scope)
    }
    for (const [id, row] of this.sandboxes) {
      if (row.expires <= now) await this.deleteSandbox(id)
    }
    for (const [bucket, q] of this.quotasMap) {
      if (q.expires <= now) this.quotasMap.delete(bucket)
    }
  }

  async quota(key: string, limit: number, window = day) {
    const now = this.clock()
    const current = this.quotasMap.get(key)
    if (!current || current.expires <= now) {
      this.quotasMap.set(key, { used: 1, expires: now + window })
      return true
    }
    if (current.used >= limit) return false
    current.used += 1
    return true
  }

  async getQuotaUsed(bucket: string) {
    return this.quotasMap.get(bucket)?.used
  }

  async once<T>(scope: string, key: string, fn: () => Promise<T>): Promise<T> {
    const full = scope + '\0' + key
    if (this.receiptsMap.has(full)) return structuredClone(this.receiptsMap.get(full) as T)
    const result = await fn()
    this.receiptsMap.set(full, structuredClone(result))
    return result
  }

  async hasReceipt(scope: string, key: string) {
    return this.receiptsMap.has(scope + '\0' + key)
  }

  async moveReceiptScope(oldScope: string, newScope: string, key: string) {
    const oldKey = oldScope + '\0' + key
    if (!this.receiptsMap.has(oldKey)) return
    const val = this.receiptsMap.get(oldKey)
    this.receiptsMap.delete(oldKey)
    this.receiptsMap.set(newScope + '\0' + key, val)
  }

  async tickets(scope: string): Promise<Ticket[]> {
    const list: Ticket[] = []
    for (const raw of this.ticketsMap.values()) {
      const t = raw as Ticket & { _scope?: string }
      if (t._scope === scope) {
        const copy = structuredClone(t)
        delete copy._scope
        list.push(copy)
      }
    }
    return list.sort((a, b) => b.ref - a.ref)
  }

  async ticket(scope: string, id: string): Promise<Ticket> {
    const raw = this.ticketsMap.get(id) as (Ticket & { _scope?: string }) | undefined
    if (!raw || raw._scope !== scope) throw new Conflict('Ticket not found in this session.')
    const copy = structuredClone(raw)
    delete copy._scope
    return copy
  }

  async save(scope: string, t: Ticket) {
    t.updated = this.clock()
    const stored = structuredClone(t) as Ticket & { _scope?: string }
    stored._scope = scope
    this.ticketsMap.set(t.id, stored)
  }

  async log(scope: string, t: Ticket, kind: string, text: string, source: Source = 'system', detail?: unknown) {
    this.eventsList.push({
      id: this.nextEventId++,
      scope,
      ticket: t.id,
      at: this.clock(),
      kind,
      text,
      source,
      detail: detail === undefined ? undefined : structuredClone(detail),
    })
  }

  async events(scope: string): Promise<Audit[]> {
    return this.eventsList
      .filter((e) => e.scope === scope)
      .map(({ scope: _, ...rest }) => structuredClone(rest))
  }

  async latestEventId(scope: string) {
    let max = 0
    for (const e of this.eventsList) if (e.scope === scope && e.id > max) max = e.id
    return max
  }

  async schedule(scope: string, t: Ticket, action: JobType, token: string, delay: number) {
    const due = this.clock() + delay
    for (const j of this.jobsMap.values()) {
      if (j.ticket === t.id && j.action === action && j.token === token) return due
    }
    const id = this.nextJobId++
    this.jobsMap.set(id, { id, scope, ticket: t.id, due, action, token, attempts: 0 })
    return due
  }

  async nextDue() {
    let earliest: number | undefined
    for (const j of this.jobsMap.values()) {
      if (j.attempts < 3 && (earliest === undefined || j.due < earliest)) earliest = j.due
    }
    return earliest
  }

  async claimNext(actions: readonly JobType[]): Promise<Job | undefined> {
    const now = this.clock()
    const due = [...this.jobsMap.values()]
      .filter((j) => j.attempts < 3 && j.due <= now && actions.includes(j.action))
      .sort((a, b) => a.due - b.due || a.id - b.id)
    const first = due[0]
    if (!first) return undefined
    this.jobsMap.delete(first.id)
    return structuredClone(first)
  }

  async deleteJob(id: number) {
    this.jobsMap.delete(id)
  }

  async deleteTicketJobs(ticketId: string, actions?: readonly JobType[]) {
    for (const [id, j] of this.jobsMap) {
      if (j.ticket === ticketId && (!actions || actions.includes(j.action))) this.jobsMap.delete(id)
    }
  }

  async deletePendingResidentJobs(ticketId: string) {
    for (const [id, j] of this.jobsMap) {
      if (
        j.ticket === ticketId &&
        (j.action === 'callback' || j.action === 'check' || (j.action === 'dial' && j.token.startsWith('callback:')))
      ) {
        this.jobsMap.delete(id)
      }
    }
  }

  async defer(job: Job) {
    const existing = this.jobsMap.get(job.id)
    if (existing && existing.attempts === job.attempts) {
      existing.attempts += 1
      existing.due = this.clock() + 1000 * 2 ** job.attempts
    }
  }

  async stalled() {
    let count = 0
    for (const j of this.jobsMap.values()) if (j.attempts >= 3) count++
    return count
  }

  async resumeTimers() {
    let count = 0
    const now = this.clock()
    for (const j of this.jobsMap.values()) {
      if (j.attempts >= 3) {
        j.attempts = 0
        j.due = now
        count++
      }
    }
    return count
  }

  async getCall(sid: string) {
    const c = this.callsMap.get(sid)
    return c ? structuredClone(c) : undefined
  }

  async getCallByLink(link: string) {
    for (const c of this.callsMap.values()) if (c.link === link) return structuredClone(c)
    return undefined
  }

  async insertCall(input: {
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
  }) {
    this.callsMap.set(input.sid, {
      sid: input.sid,
      scope: input.scope,
      leg: input.leg,
      ticket: input.ticket ?? null,
      token: input.token,
      provider: input.provider,
      started: input.started,
      ended: null,
      status: input.status,
      sequence: -1,
      data: input.data === undefined ? null : structuredClone(input.data),
      duration: null,
      price: null,
      currency: null,
      link: input.link ?? null,
    })
  }

  async updateCallProvider(sid: string, provider: string) {
    const c = this.callsMap.get(sid)
    if (c) c.provider = provider
  }

  async updateCallDataAndTicket(sid: string, data: unknown, ticket: string | null) {
    const c = this.callsMap.get(sid)
    if (c) {
      c.data = structuredClone(data)
      c.ticket = ticket
    }
  }

  async updateCallStatus(sid: string, status: string, ended?: number) {
    const c = this.callsMap.get(sid)
    if (c) {
      c.status = status
      if (ended !== undefined) c.ended = ended
    }
  }

  async updateCallFinishing(sid: string) {
    const c = this.callsMap.get(sid)
    if (c && c.ended === null) c.status = 'finishing'
  }

  async updateCallSequenceAndStatus(sid: string, sequence: number, status: string, ended?: number | null) {
    const c = this.callsMap.get(sid)
    if (c) {
      c.sequence = sequence
      c.status = status
      if (ended != null) c.ended = ended
    }
  }

  async updateCallSidByLink(link: string, newSid: string, expectedSid?: string) {
    for (const [oldSid, c] of this.callsMap) {
      if (c.link === link && (!expectedSid || oldSid === expectedSid)) {
        this.callsMap.delete(oldSid)
        c.sid = newSid
        this.callsMap.set(newSid, c)
        break
      }
    }
  }

  async updateCallPricing(sid: string, price: number, currency: string | null, duration: number) {
    const c = this.callsMap.get(sid)
    if (c) {
      c.price = price
      c.currency = currency
      c.duration = duration
    }
  }

  async updateCallScope(sid: string, newScope: string) {
    const c = this.callsMap.get(sid)
    if (c) c.scope = newScope
  }

  async updateCallDesk(sid: string, ticket: string | null, token: string, data: unknown) {
    const c = this.callsMap.get(sid)
    if (c) {
      c.provider = 'desk'
      c.ticket = ticket
      c.token = token
      c.data = structuredClone(data)
    }
  }

  async countActiveAiCalls(since: number) {
    let n = 0
    for (const c of this.callsMap.values()) {
      if (
        c.ended === null &&
        (c.provider === 'gpt-live' || c.provider === 'relay') &&
        c.status !== 'finishing' &&
        c.started > since
      )
        n++
    }
    return n
  }

  async hasActiveCall(scope: string, since?: number) {
    for (const c of this.callsMap.values()) {
      if (c.scope === scope && c.ended === null && (since === undefined || c.started > since)) return true
    }
    return false
  }

  async hasAnyCall(scope: string) {
    for (const c of this.callsMap.values()) if (c.scope === scope) return true
    return false
  }

  async countOutboundCalls(since: number) {
    let n = 0
    for (const c of this.callsMap.values()) if (c.leg !== 'inbound' && c.started > since) n++
    return n
  }

  async listCallsForSnapshot(scope: string): Promise<SnapshotCall[]> {
    return [...this.callsMap.values()]
      .filter((c) => c.scope === scope)
      .sort((a, b) => a.started - b.started)
      .map((c) => {
        const m = this.metrics.get(c.sid)
        return {
          leg: c.leg,
          provider: c.provider,
          status: c.status,
          ticket: c.ticket,
          started: c.started,
          ended: c.ended,
          duration: c.duration,
          price: c.price,
          currency: c.currency,
          first_audio_ms: m?.first_audio_ms ?? null,
          fallback: m?.fallback ?? null,
          turns: m?.turns ?? null,
        }
      })
  }

  async getActiveInboundData(scope: string) {
    const list = [...this.callsMap.values()]
      .filter((c) => c.scope === scope && c.leg === 'inbound' && c.ended === null && c.status !== 'finishing')
      .sort((a, b) => b.started - a.started)
    return list[0]?.data ? structuredClone(list[0].data) : null
  }

  async listCallsForReconcile(now: number) {
    return [...this.callsMap.values()]
      .filter(
        (c) =>
          (c.ended === null && c.started < now - 15_000) ||
          (c.ended !== null &&
            c.ended >= now - 600_000 &&
            c.ended <= now - 30_000 &&
            c.price === null &&
            c.sid.startsWith('CA')),
      )
      .slice(0, 12)
      .map((c) => structuredClone(c))
  }

  async listOpenTechCalls() {
    return [...this.callsMap.values()]
      .filter((c) => c.leg === 'tech' && c.ended === null && c.sid.startsWith('CA'))
      .map((c) => structuredClone(c))
  }

  async upsertPhoneLink(scope: string, secret: string, expires: number) {
    const existing = this.phoneLinks.get(scope)
    this.phoneLinks.set(scope, { scope, secret, expires, sid: existing?.sid ?? null })
  }

  async getPhoneLinkByScope(scope: string) {
    return this.phoneLinks.get(scope)
  }

  async findPhoneLinkBySecret(secret: string) {
    const now = this.clock()
    for (const l of this.phoneLinks.values()) {
      if (l.secret === secret && l.expires > now) return { scope: l.scope, sid: l.sid }
    }
    return undefined
  }

  async hasPendingPhoneLink() {
    const now = this.clock()
    for (const l of this.phoneLinks.values()) if (l.secret !== null && l.expires > now) return true
    return false
  }

  async hasLinkedPhone(scope: string) {
    return this.phoneLinks.get(scope)?.sid != null
  }

  async consumePhoneLink(scope: string, sid?: string) {
    const l = this.phoneLinks.get(scope)
    if (!l) return
    l.secret = null
    if (sid !== undefined) l.sid = sid
  }

  async deletePhoneLink(scope: string) {
    this.phoneLinks.delete(scope)
  }

  async inviteDevice(scope: string, staff: string, secret: string) {
    this.devices.set(scope + '\0' + staff, { scope, staff, secret, target: null, seen: 0 })
  }

  async findDevice(secret: string) {
    for (const { secret: own, ...d } of this.devices.values()) if (own === secret) return d
    return undefined
  }

  async listDevices(scope: string) {
    return [...this.devices.values()].filter((d) => d.scope === scope).map(({ secret: _, ...d }) => d)
  }

  async updateDevice(scope: string, staff: string, patch: { target?: string; seen?: number }) {
    const d = this.devices.get(scope + '\0' + staff)
    if (d) Object.assign(d, patch)
  }

  async removeDevice(scope: string, staff: string) {
    this.devices.delete(scope + '\0' + staff)
  }

  async moveDevices(from: string, to: string) {
    for (const [key, d] of this.devices) {
      if (d.scope !== from) continue
      this.devices.delete(key)
      this.devices.set(to + '\0' + d.staff, { ...d, scope: to })
    }
  }

  async insertCallerRole(sid: string, peer: string | null, role: CallRole) {
    this.callerRoles.set(sid, { peer, role, next_role: null })
  }

  async getCallerRole(sid: string) {
    return this.callerRoles.get(sid)
  }

  async updateCallerRole(sid: string, role: CallRole) {
    const r = this.callerRoles.get(sid)
    if (r) r.role = role
  }

  async setNextCallerRole(sid: string, nextRole: CallRole | null) {
    const r = this.callerRoles.get(sid)
    if (r) r.next_role = nextRole
  }

  async ensureVoiceMetrics(sid: string) {
    if (!this.metrics.has(sid)) this.metrics.set(sid, { first_audio_ms: null, fallback: null, turns: 0 })
  }

  async updateVoiceMetrics(
    sid: string,
    patch: { first_audio_ms?: number; fallback?: string; incrementTurns?: boolean },
  ) {
    const m = this.metrics.get(sid)
    if (!m) return
    if (patch.first_audio_ms !== undefined) m.first_audio_ms = patch.first_audio_ms
    if (patch.fallback !== undefined) m.fallback = patch.fallback
    if (patch.incrementTurns) m.turns += 1
  }

  async getSetting(key: string) {
    return this.settingsMap.get(key)
  }

  async setSetting(key: string, value: string) {
    this.settingsMap.set(key, value)
  }

  async insertSettingIfAbsent(key: string, value: string) {
    if (this.settingsMap.has(key)) return false
    this.settingsMap.set(key, value)
    return true
  }
}
