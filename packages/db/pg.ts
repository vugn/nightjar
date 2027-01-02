import { AsyncLocalStorage } from 'node:async_hooks'
import { readFileSync } from 'node:fs'
import { and, asc, between, count, desc, eq, gte, inArray, isNotNull, isNull, like, lt, lte, max, ne, or, sql } from 'drizzle-orm'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import { Client, Pool, type PoolClient } from 'pg'
import { resolveRepoFile } from '../scripts/config.ts'
import { Conflict, type Audit, type Source, type Ticket } from '../dispatch/state.ts'
import type { Staff } from '../dispatch/roster.ts'
import * as schema from './schema.ts'
import {
  day,
  uid,
  type CallLeg,
  type CallRecord,
  type CallRole,
  type CallerIdentity,
  type DutyOverride,
  type Job,
  type JobType,
  type Sandbox,
  type SnapshotCall,
  type Store,
} from './interface.ts'

type Db = NodePgDatabase<typeof schema>
type TxContext = {
  client: PoolClient
  db: Db
  notify: Set<string>
}

const migrationSql = [
  readFileSync(resolveRepoFile('packages', 'db', 'migrations', '0001_init.sql'), 'utf8'),
  readFileSync(resolveRepoFile('packages', 'db', 'migrations', '0002_auth_and_roster.sql'), 'utf8'),
  readFileSync(resolveRepoFile('packages', 'db', 'migrations', '0003_devices.sql'), 'utf8'),
].join('\n\n')
const MIGRATION_LOCK_ID = 84729104
const deviceColumns = {
  scope: schema.devices.scope,
  staff: schema.devices.staff,
  target: schema.devices.target,
  seen: schema.devices.seen,
}

function quoteIdent(name: string) {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) throw Error('Invalid PostgreSQL identifier: ' + name)
  return `"${name}"`
}

function mapSandbox(r: typeof schema.sandboxes.$inferSelect): Sandbox {
  return {
    id: r.id,
    created: r.created,
    expires: r.expires,
    target: r.target,
    can_call: r.can_call,
    as_tech: r.as_tech,
    muted: r.muted,
    origin_hash: r.origin_hash,
    draft: r.draft ?? null,
    user_id: r.user_id ?? null,
    custom_staff: (r.custom_staff as Staff[] | null) ?? null,
    duty_overrides: (r.duty_overrides as Record<string, DutyOverride> | null) ?? null,
  }
}

function mapCall(r: typeof schema.calls.$inferSelect): CallRecord {
  return {
    sid: r.sid,
    scope: r.scope,
    leg: r.leg as CallLeg,
    ticket: r.ticket,
    provider: r.provider,
    started: r.started,
    ended: r.ended,
    token: r.token,
    status: r.status,
    sequence: r.sequence,
    data: r.data ?? null,
    duration: r.duration,
    price: r.price,
    currency: r.currency,
    link: r.link,
  }
}

export class PgStore implements Store {
  readonly pool: Pool
  readonly db: Db
  clock: () => number
  private readonly als = new AsyncLocalStorage<TxContext>()
  private readonly schemaName: string | undefined
  private migrated = false
  private migratePromise: Promise<void> | null = null
  private closed = false

  constructor(
    connectionString: string,
    options: { clock?: () => number; schema?: string; maxConnections?: number } = {},
  ) {
    this.clock = options.clock ?? Date.now
    this.schemaName = options.schema
    const schemaOpt = options.schema ? `-c search_path=${options.schema},public` : undefined
    this.pool = new Pool({
      connectionString,
      max: options.maxConnections ?? 15,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      ...(schemaOpt ? { options: schemaOpt } : {}),
    })
    this.db = drizzle(this.pool, { schema })
  }

  private orm(): Db {
    return this.als.getStore()?.db ?? this.db
  }

  private async touch(scope: string) {
    const ctx = this.als.getStore()
    if (ctx) {
      ctx.notify.add(scope)
      return
    }
    if (!this.closed) {
      await this.pool.query("SELECT pg_notify('nightjar_events', $1)", [scope]).catch(() => {})
    }
  }

  async migrate() {
    if (this.migrated) return
    if (this.migratePromise) return this.migratePromise
    this.migratePromise = (async () => {
      const client = await this.pool.connect()
      try {
        await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_ID])
        try {
          if (this.schemaName) {
            const q = quoteIdent(this.schemaName)
            await client.query(`CREATE SCHEMA IF NOT EXISTS ${q}`)
            await client.query(`SET search_path TO ${q}, public`)
          }
          await client.query(migrationSql)
          this.migrated = true
        } finally {
          await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_ID]).catch(() => {})
        }
      } finally {
        client.release()
      }
    })()
    try {
      await this.migratePromise
    } finally {
      this.migratePromise = null
    }
  }

  async dropSchema() {
    if (!this.schemaName || this.schemaName === 'public') return
    await this.pool.query(`DROP SCHEMA IF EXISTS ${quoteIdent(this.schemaName)} CASCADE`)
  }

  async ping() {
    try {
      await this.pool.query('SELECT 1')
      return true
    } catch {
      return false
    }
  }

  async close() {
    if (this.closed) return
    this.closed = true
    await this.pool.end()
  }

  async write<T>(fn: () => Promise<T>): Promise<T> {
    const existing = this.als.getStore()
    if (existing) return fn()
    const client = await this.pool.connect()
    const notify = new Set<string>()
    const txDb = drizzle(client, { schema })
    try {
      await client.query('BEGIN')
      const result = await this.als.run({ client, db: txDb, notify }, fn)
      for (const scope of notify) {
        await client.query("SELECT pg_notify('nightjar_events', $1)", [scope])
      }
      await client.query('COMMIT')
      return result
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {})
      throw error
    } finally {
      client.release()
    }
  }

  async lockScope(scope: string) {
    const ctx = this.als.getStore()
    if (!ctx) return
    await ctx.client.query('SELECT pg_advisory_xact_lock(hashtext($1), 0)', [scope])
  }

  async create(origin: string | null = null, userId: string | null = null) {
    const id = uid()
    const now = this.clock()
    await this.orm()
      .insert(schema.sandboxes)
      .values({ id, created: now, expires: now + day, origin_hash: origin, user_id: userId })
    await this.touch(id)
    return id
  }

  async scope(id: string) {
    const [row] = await this.orm()
      .select()
      .from(schema.sandboxes)
      .where(and(eq(schema.sandboxes.id, id), sql`${schema.sandboxes.expires} > ${this.clock()}`))
    return row ? mapSandbox(row) : undefined
  }

  async findSandboxForUser(userId: string) {
    const [row] = await this.orm()
      .select()
      .from(schema.sandboxes)
      .where(and(eq(schema.sandboxes.user_id, userId), sql`${schema.sandboxes.expires} > ${this.clock()}`))
      .orderBy(desc(schema.sandboxes.created))
      .limit(1)
    return row ? mapSandbox(row) : undefined
  }

  async setSandboxRoster(
    id: string,
    staff: Staff[] | null,
    dutyOverrides: Record<string, DutyOverride> | null,
  ) {
    await this.orm()
      .update(schema.sandboxes)
      .set({ custom_staff: staff, duty_overrides: dutyOverrides })
      .where(eq(schema.sandboxes.id, id))
    await this.touch(id)
  }

  async getDraft(id: string) {
    const [row] = await this.orm()
      .select({ draft: schema.sandboxes.draft })
      .from(schema.sandboxes)
      .where(eq(schema.sandboxes.id, id))
    return row?.draft ?? null
  }

  async setDraft(id: string, draft: unknown | null) {
    await this.orm()
      .update(schema.sandboxes)
      .set({ draft })
      .where(eq(schema.sandboxes.id, id))
    await this.touch(id)
  }

  async findSandboxByTarget(target: string) {
    const [row] = await this.orm()
      .select({ id: schema.sandboxes.id })
      .from(schema.sandboxes)
      .where(eq(schema.sandboxes.target, target))
    return row
  }

  async findRecentTrustedSandbox(originHash: string, target: string) {
    const linked = this.orm()
      .select({ scope: schema.phoneLinks.scope })
      .from(schema.phoneLinks)
      .where(isNotNull(schema.phoneLinks.sid))
    const [row] = await this.orm()
      .select({ id: schema.sandboxes.id })
      .from(schema.sandboxes)
      .where(
        and(
          eq(schema.sandboxes.origin_hash, originHash),
          eq(schema.sandboxes.target, target),
          sql`${schema.sandboxes.expires} > ${this.clock()}`,
          sql`${schema.sandboxes.id} NOT IN (${linked})`,
        ),
      )
      .orderBy(desc(schema.sandboxes.created))
      .limit(1)
    return row
  }

  async setSandboxTarget(id: string, target: string, canCall: boolean, asTech?: boolean) {
    await this.orm()
      .update(schema.sandboxes)
      .set(asTech === undefined ? { target, can_call: canCall } : { target, can_call: canCall, as_tech: asTech })
      .where(eq(schema.sandboxes.id, id))
    await this.touch(id)
  }

  async muteSandbox(id: string) {
    await this.orm()
      .update(schema.sandboxes)
      .set({ muted: true })
      .where(eq(schema.sandboxes.id, id))
    await this.touch(id)
  }

  async updateSandboxPhoneLink(id: string, target: string | null, canCall: boolean, muted: boolean) {
    await this.orm()
      .update(schema.sandboxes)
      .set({ target, can_call: canCall, muted })
      .where(eq(schema.sandboxes.id, id))
    await this.touch(id)
  }

  async deleteSandbox(id: string) {
    await this.orm().delete(schema.sandboxes).where(eq(schema.sandboxes.id, id))
    await this.touch(id)
  }

  async purge() {
    const now = this.clock()
    await this.orm()
      .delete(schema.phoneLinks)
      .where(and(isNull(schema.phoneLinks.sid), lte(schema.phoneLinks.expires, now)))
    await this.orm().delete(schema.sandboxes).where(lte(schema.sandboxes.expires, now))
    await this.orm().delete(schema.quotas).where(lte(schema.quotas.expires, now))
  }

  async quota(key: string, limit: number, window = day) {
    const now = this.clock()
    const rows = await this.orm()
      .insert(schema.quotas)
      .values({ bucket: key, used: 1, expires: now + window })
      .onConflictDoUpdate({
        target: schema.quotas.bucket,
        set: {
          used: sql`CASE WHEN ${schema.quotas.expires} <= ${now} THEN 1 ELSE ${schema.quotas.used} + 1 END`,
          expires: sql`CASE WHEN ${schema.quotas.expires} <= ${now} THEN EXCLUDED.expires ELSE ${schema.quotas.expires} END`,
        },
        setWhere: or(lt(schema.quotas.used, limit), lte(schema.quotas.expires, now)),
      })
      .returning({ bucket: schema.quotas.bucket })
    return rows.length === 1
  }

  async getQuotaUsed(bucket: string) {
    const [row] = await this.orm()
      .select({ used: schema.quotas.used })
      .from(schema.quotas)
      .where(eq(schema.quotas.bucket, bucket))
    return row?.used
  }

  async once<T>(scope: string, key: string, fn: () => Promise<T>): Promise<T> {
    return this.write(async () => {
      const ctx = this.als.getStore()!
      await ctx.client.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [scope, key])
      const [receipt] = await this.orm()
        .select({ response: schema.receipts.response })
        .from(schema.receipts)
        .where(and(eq(schema.receipts.scope, scope), eq(schema.receipts.key, key)))
      if (receipt) return receipt.response as T
      const result = await fn()
      await this.orm()
        .insert(schema.receipts)
        .values({ scope, key, response: result === undefined ? null : result })
      return result
    })
  }

  async hasReceipt(scope: string, key: string) {
    const [row] = await this.orm()
      .select({ key: schema.receipts.key })
      .from(schema.receipts)
      .where(and(eq(schema.receipts.scope, scope), eq(schema.receipts.key, key)))
    return !!row
  }

  async moveReceiptScope(oldScope: string, newScope: string, key: string) {
    await this.orm()
      .update(schema.receipts)
      .set({ scope: newScope })
      .where(and(eq(schema.receipts.scope, oldScope), eq(schema.receipts.key, key)))
  }

  async tickets(scope: string): Promise<Ticket[]> {
    const rows = await this.orm()
      .select({ snapshot: schema.tickets.snapshot })
      .from(schema.tickets)
      .where(eq(schema.tickets.scope, scope))
      .orderBy(desc(schema.tickets.ref))
    return rows.map((r) => r.snapshot as Ticket)
  }

  async ticket(scope: string, id: string): Promise<Ticket> {
    const [row] = await this.orm()
      .select({ snapshot: schema.tickets.snapshot })
      .from(schema.tickets)
      .where(and(eq(schema.tickets.id, id), eq(schema.tickets.scope, scope)))
    if (!row) throw new Conflict('Ticket not found in this session.')
    return row.snapshot as Ticket
  }

  async save(scope: string, t: Ticket) {
    t.updated = this.clock()
    await this.orm()
      .insert(schema.tickets)
      .values({ id: t.id, scope, ref: t.ref, snapshot: t })
      .onConflictDoUpdate({
        target: schema.tickets.id,
        set: { snapshot: sql`EXCLUDED.snapshot` },
        setWhere: sql`${schema.tickets.scope} = EXCLUDED.scope`,
      })
    await this.touch(scope)
  }

  async log(scope: string, t: Ticket, kind: string, text: string, source: Source = 'system', detail?: unknown) {
    await this.orm()
      .insert(schema.events)
      .values({
        scope,
        ticket: t.id,
        at: this.clock(),
        kind,
        text,
        source,
        detail: detail === undefined ? null : detail,
      })
    await this.touch(scope)
  }

  async events(scope: string): Promise<Audit[]> {
    const rows = await this.orm()
      .select({
        id: schema.events.id,
        ticket: schema.events.ticket,
        at: schema.events.at,
        kind: schema.events.kind,
        text: schema.events.text,
        source: schema.events.source,
        detail: schema.events.detail,
      })
      .from(schema.events)
      .where(eq(schema.events.scope, scope))
      .orderBy(asc(schema.events.id))
    return rows.map((r) => ({
      id: r.id,
      ticket: r.ticket,
      at: r.at,
      kind: r.kind,
      text: r.text,
      source: r.source as Source,
      detail: r.detail ?? undefined,
    }))
  }

  async latestEventId(scope: string) {
    const [row] = await this.orm()
      .select({ id: max(schema.events.id) })
      .from(schema.events)
      .where(eq(schema.events.scope, scope))
    return Number(row?.id ?? 0)
  }

  async schedule(scope: string, t: Ticket, action: JobType, token: string, delay: number) {
    const due = this.clock() + delay
    await this.orm()
      .insert(schema.jobs)
      .values({ scope, ticket: t.id, due, action, token })
      .onConflictDoNothing()
    return due
  }

  async nextDue() {
    const [row] = await this.orm()
      .select({ due: schema.jobs.due })
      .from(schema.jobs)
      .where(lt(schema.jobs.attempts, 3))
      .orderBy(asc(schema.jobs.due))
      .limit(1)
    return row?.due
  }

  async claimNext(actions: readonly JobType[]): Promise<Job | undefined> {
    const ctx = this.als.getStore()
    if (!ctx) throw Error('claimNext must run inside write()')
    const candidates = await this.orm()
      .select()
      .from(schema.jobs)
      .where(
        and(
          lt(schema.jobs.attempts, 3),
          lte(schema.jobs.due, this.clock()),
          inArray(schema.jobs.action, [...actions]),
        ),
      )
      .orderBy(asc(schema.jobs.due), asc(schema.jobs.id))
      .limit(16)
    for (const candidate of candidates) {
      const lockRes = await ctx.client.query<{ locked: boolean }>(
        'SELECT pg_try_advisory_xact_lock(hashtext($1), 0) AS locked',
        [candidate.scope],
      )
      if (!lockRes.rows[0]?.locked) continue
      const [deleted] = await this.orm()
        .delete(schema.jobs)
        .where(and(eq(schema.jobs.id, candidate.id), lt(schema.jobs.attempts, 3)))
        .returning()
      if (deleted) {
        ctx.notify.add(deleted.scope)
        return {
          id: deleted.id,
          scope: deleted.scope,
          ticket: deleted.ticket,
          due: deleted.due,
          action: deleted.action as JobType,
          token: deleted.token,
          attempts: deleted.attempts,
        }
      }
    }
    return undefined
  }

  async deleteJob(id: number) {
    await this.orm().delete(schema.jobs).where(eq(schema.jobs.id, id))
  }

  async deleteTicketJobs(ticketId: string, actions?: readonly JobType[]) {
    if (actions?.length) {
      await this.orm()
        .delete(schema.jobs)
        .where(and(eq(schema.jobs.ticket, ticketId), inArray(schema.jobs.action, [...actions])))
    } else {
      await this.orm().delete(schema.jobs).where(eq(schema.jobs.ticket, ticketId))
    }
  }

  async deletePendingResidentJobs(ticketId: string) {
    await this.orm()
      .delete(schema.jobs)
      .where(
        and(
          eq(schema.jobs.ticket, ticketId),
          or(
            inArray(schema.jobs.action, ['callback', 'check']),
            and(eq(schema.jobs.action, 'dial'), like(schema.jobs.token, 'callback:%')),
          ),
        ),
      )
  }

  async defer(job: Job) {
    await this.orm()
      .update(schema.jobs)
      .set({
        attempts: sql`${schema.jobs.attempts} + 1`,
        due: this.clock() + 1000 * 2 ** job.attempts,
      })
      .where(and(eq(schema.jobs.id, job.id), eq(schema.jobs.attempts, job.attempts)))
  }

  async stalled() {
    const [row] = await this.orm()
      .select({ n: count() })
      .from(schema.jobs)
      .where(gte(schema.jobs.attempts, 3))
    return Number(row?.n ?? 0)
  }

  async resumeTimers() {
    const rows = await this.orm()
      .update(schema.jobs)
      .set({ attempts: 0, due: this.clock() })
      .where(gte(schema.jobs.attempts, 3))
      .returning({ id: schema.jobs.id })
    return rows.length
  }

  async getCall(sid: string) {
    const [row] = await this.orm().select().from(schema.calls).where(eq(schema.calls.sid, sid))
    return row ? mapCall(row) : undefined
  }

  async getCallByLink(link: string) {
    const [row] = await this.orm().select().from(schema.calls).where(eq(schema.calls.link, link))
    return row ? mapCall(row) : undefined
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
    await this.orm().insert(schema.calls).values({
      sid: input.sid,
      scope: input.scope,
      leg: input.leg,
      ticket: input.ticket ?? null,
      token: input.token,
      provider: input.provider,
      started: input.started,
      status: input.status,
      data: input.data ?? null,
      link: input.link ?? null,
    })
    await this.touch(input.scope)
  }

  async updateCallProvider(sid: string, provider: string) {
    const [row] = await this.orm()
      .update(schema.calls)
      .set({ provider })
      .where(eq(schema.calls.sid, sid))
      .returning({ scope: schema.calls.scope })
    if (row) await this.touch(row.scope)
  }

  async updateCallDataAndTicket(sid: string, data: unknown, ticket: string | null) {
    const [row] = await this.orm()
      .update(schema.calls)
      .set({ data, ticket })
      .where(eq(schema.calls.sid, sid))
      .returning({ scope: schema.calls.scope })
    if (row) await this.touch(row.scope)
  }

  async updateCallStatus(sid: string, status: string, ended?: number) {
    const [row] = await this.orm()
      .update(schema.calls)
      .set(ended === undefined ? { status } : { status, ended })
      .where(eq(schema.calls.sid, sid))
      .returning({ scope: schema.calls.scope })
    if (row) await this.touch(row.scope)
  }

  async updateCallFinishing(sid: string) {
    const [row] = await this.orm()
      .update(schema.calls)
      .set({ status: 'finishing' })
      .where(and(eq(schema.calls.sid, sid), isNull(schema.calls.ended)))
      .returning({ scope: schema.calls.scope })
    if (row) await this.touch(row.scope)
  }

  async updateCallSequenceAndStatus(sid: string, sequence: number, status: string, ended?: number | null) {
    const [row] = await this.orm()
      .update(schema.calls)
      .set(ended == null ? { sequence, status } : { sequence, status, ended })
      .where(eq(schema.calls.sid, sid))
      .returning({ scope: schema.calls.scope })
    if (row) await this.touch(row.scope)
  }

  async updateCallSidByLink(link: string, newSid: string, expectedSid?: string) {
    await this.orm()
      .update(schema.calls)
      .set({ sid: newSid })
      .where(expectedSid ? and(eq(schema.calls.sid, expectedSid), eq(schema.calls.link, link)) : eq(schema.calls.link, link))
  }

  async updateCallPricing(sid: string, price: number, currency: string | null, duration: number) {
    const [row] = await this.orm()
      .update(schema.calls)
      .set({ price, currency, duration })
      .where(eq(schema.calls.sid, sid))
      .returning({ scope: schema.calls.scope })
    if (row) await this.touch(row.scope)
  }

  async updateCallScope(sid: string, newScope: string) {
    const [row] = await this.orm()
      .update(schema.calls)
      .set({ scope: newScope })
      .where(eq(schema.calls.sid, sid))
      .returning({ scope: schema.calls.scope })
    if (row) await this.touch(row.scope)
  }

  async updateCallDesk(sid: string, ticket: string | null, token: string, data: unknown) {
    const [row] = await this.orm()
      .update(schema.calls)
      .set({ provider: 'desk', ticket, token, data })
      .where(eq(schema.calls.sid, sid))
      .returning({ scope: schema.calls.scope })
    if (row) await this.touch(row.scope)
  }

  async countActiveAiCalls(since: number) {
    const [row] = await this.orm()
      .select({ n: count() })
      .from(schema.calls)
      .where(
        and(
          isNull(schema.calls.ended),
          inArray(schema.calls.provider, ['gpt-live', 'relay']),
          ne(schema.calls.status, 'finishing'),
          sql`${schema.calls.started} > ${since}`,
        ),
      )
    return Number(row?.n ?? 0)
  }

  async hasActiveCall(scope: string, since?: number) {
    const cond =
      since === undefined
        ? and(eq(schema.calls.scope, scope), isNull(schema.calls.ended))
        : and(eq(schema.calls.scope, scope), isNull(schema.calls.ended), sql`${schema.calls.started} > ${since}`)
    const [row] = await this.orm().select({ sid: schema.calls.sid }).from(schema.calls).where(cond).limit(1)
    return !!row
  }

  async hasAnyCall(scope: string) {
    const [row] = await this.orm()
      .select({ sid: schema.calls.sid })
      .from(schema.calls)
      .where(eq(schema.calls.scope, scope))
      .limit(1)
    return !!row
  }

  async countOutboundCalls(since: number) {
    const [row] = await this.orm()
      .select({ n: count() })
      .from(schema.calls)
      .where(and(ne(schema.calls.leg, 'inbound'), sql`${schema.calls.started} > ${since}`))
    return Number(row?.n ?? 0)
  }

  async listCallsForSnapshot(scope: string): Promise<SnapshotCall[]> {
    return this.orm()
      .select({
        leg: schema.calls.leg,
        provider: schema.calls.provider,
        status: schema.calls.status,
        ticket: schema.calls.ticket,
        started: schema.calls.started,
        ended: schema.calls.ended,
        duration: schema.calls.duration,
        price: schema.calls.price,
        currency: schema.calls.currency,
        first_audio_ms: schema.voiceMetrics.first_audio_ms,
        fallback: schema.voiceMetrics.fallback,
        turns: schema.voiceMetrics.turns,
      })
      .from(schema.calls)
      .leftJoin(schema.voiceMetrics, eq(schema.voiceMetrics.sid, schema.calls.sid))
      .where(eq(schema.calls.scope, scope))
      .orderBy(asc(schema.calls.started))
  }

  async getActiveInboundData(scope: string) {
    const [row] = await this.orm()
      .select({ data: schema.calls.data })
      .from(schema.calls)
      .where(
        and(
          eq(schema.calls.scope, scope),
          eq(schema.calls.leg, 'inbound'),
          isNull(schema.calls.ended),
          ne(schema.calls.status, 'finishing'),
        ),
      )
      .orderBy(desc(schema.calls.started))
      .limit(1)
    return row?.data ?? null
  }

  async listCallsForReconcile(now: number) {
    const rows = await this.orm()
      .select()
      .from(schema.calls)
      .where(
        or(
          and(isNull(schema.calls.ended), lt(schema.calls.started, now - 15_000)),
          and(
            isNotNull(schema.calls.ended),
            between(schema.calls.ended, now - 600_000, now - 30_000),
            isNull(schema.calls.price),
            like(schema.calls.sid, 'CA%'),
          ),
        ),
      )
      .orderBy(sql`(${schema.calls.ended} IS NULL) DESC`, asc(schema.calls.started))
      .limit(12)
    return rows.map(mapCall)
  }

  async listOpenTechCalls() {
    const rows = await this.orm()
      .select()
      .from(schema.calls)
      .where(and(eq(schema.calls.leg, 'tech'), isNull(schema.calls.ended), like(schema.calls.sid, 'CA%')))
    return rows.map(mapCall)
  }

  async upsertPhoneLink(scope: string, secret: string, expires: number) {
    await this.orm()
      .insert(schema.phoneLinks)
      .values({ scope, secret, expires })
      .onConflictDoUpdate({
        target: schema.phoneLinks.scope,
        set: { secret: sql`EXCLUDED.secret`, expires: sql`EXCLUDED.expires` },
      })
    await this.touch(scope)
  }

  async getPhoneLinkByScope(scope: string) {
    const [row] = await this.orm()
      .select()
      .from(schema.phoneLinks)
      .where(eq(schema.phoneLinks.scope, scope))
    return row
  }

  async findPhoneLinkBySecret(secret: string) {
    const [row] = await this.orm()
      .select({ scope: schema.phoneLinks.scope, sid: schema.phoneLinks.sid })
      .from(schema.phoneLinks)
      .where(and(eq(schema.phoneLinks.secret, secret), sql`${schema.phoneLinks.expires} > ${this.clock()}`))
    return row
  }

  async hasPendingPhoneLink() {
    const [row] = await this.orm()
      .select({ scope: schema.phoneLinks.scope })
      .from(schema.phoneLinks)
      .where(and(isNotNull(schema.phoneLinks.secret), sql`${schema.phoneLinks.expires} > ${this.clock()}`))
      .limit(1)
    return !!row
  }

  async hasLinkedPhone(scope: string) {
    const [row] = await this.orm()
      .select({ scope: schema.phoneLinks.scope })
      .from(schema.phoneLinks)
      .where(and(eq(schema.phoneLinks.scope, scope), isNotNull(schema.phoneLinks.sid)))
      .limit(1)
    return !!row
  }

  async consumePhoneLink(scope: string, sid?: string) {
    await this.orm()
      .update(schema.phoneLinks)
      .set(sid !== undefined ? { secret: null, sid } : { secret: null })
      .where(eq(schema.phoneLinks.scope, scope))
    await this.touch(scope)
  }

  async deletePhoneLink(scope: string) {
    await this.orm().delete(schema.phoneLinks).where(eq(schema.phoneLinks.scope, scope))
    await this.touch(scope)
  }

  async inviteDevice(scope: string, staff: string, secret: string) {
    await this.orm()
      .insert(schema.devices)
      .values({ scope, staff, secret })
      .onConflictDoUpdate({
        target: [schema.devices.scope, schema.devices.staff],
        set: { secret: sql`EXCLUDED.secret`, target: null, seen: 0 },
      })
    await this.touch(scope)
  }

  async findDevice(secret: string) {
    const [row] = await this.orm()
      .select(deviceColumns)
      .from(schema.devices)
      .where(eq(schema.devices.secret, secret))
    return row
  }

  async listDevices(scope: string) {
    return this.orm()
      .select(deviceColumns)
      .from(schema.devices)
      .where(eq(schema.devices.scope, scope))
      .orderBy(asc(schema.devices.staff))
  }

  async updateDevice(scope: string, staff: string, patch: { target?: string; seen?: number }) {
    await this.orm()
      .update(schema.devices)
      .set(patch)
      .where(and(eq(schema.devices.scope, scope), eq(schema.devices.staff, staff)))
    await this.touch(scope)
  }

  async removeDevice(scope: string, staff: string) {
    await this.orm()
      .delete(schema.devices)
      .where(and(eq(schema.devices.scope, scope), eq(schema.devices.staff, staff)))
    await this.touch(scope)
  }

  async moveDevices(from: string, to: string) {
    await this.orm().update(schema.devices).set({ scope: to }).where(eq(schema.devices.scope, from))
    await this.touch(to)
  }

  async insertCallerRole(sid: string, peer: string | null, role: CallRole) {
    await this.orm().insert(schema.callerRoles).values({ sid, peer, role })
  }

  async getCallerRole(sid: string): Promise<CallerIdentity | undefined> {
    const [row] = await this.orm()
      .select({
        peer: schema.callerRoles.peer,
        role: schema.callerRoles.role,
        next_role: schema.callerRoles.next_role,
      })
      .from(schema.callerRoles)
      .where(eq(schema.callerRoles.sid, sid))
    return row
      ? {
          peer: row.peer,
          role: row.role as CallRole,
          next_role: row.next_role as CallRole | null,
        }
      : undefined
  }

  async updateCallerRole(sid: string, role: CallRole) {
    await this.orm().update(schema.callerRoles).set({ role }).where(eq(schema.callerRoles.sid, sid))
  }

  async setNextCallerRole(sid: string, nextRole: CallRole | null) {
    await this.orm()
      .update(schema.callerRoles)
      .set({ next_role: nextRole })
      .where(eq(schema.callerRoles.sid, sid))
  }

  async ensureVoiceMetrics(sid: string) {
    await this.orm().insert(schema.voiceMetrics).values({ sid }).onConflictDoNothing()
  }

  async updateVoiceMetrics(
    sid: string,
    patch: { first_audio_ms?: number; fallback?: string; incrementTurns?: boolean },
  ) {
    let touched = false
    if (patch.first_audio_ms !== undefined || patch.fallback !== undefined) {
      await this.orm()
        .update(schema.voiceMetrics)
        .set({
          ...(patch.first_audio_ms !== undefined ? { first_audio_ms: patch.first_audio_ms } : {}),
          ...(patch.fallback !== undefined ? { fallback: patch.fallback } : {}),
        })
        .where(eq(schema.voiceMetrics.sid, sid))
      touched = true
    }
    if (patch.incrementTurns) {
      await this.orm()
        .update(schema.voiceMetrics)
        .set({ turns: sql`${schema.voiceMetrics.turns} + 1` })
        .where(eq(schema.voiceMetrics.sid, sid))
      touched = true
    }
    if (touched) {
      const call = await this.getCall(sid)
      if (call) await this.touch(call.scope)
    }
  }

  async getSetting(key: string) {
    const [row] = await this.orm()
      .select({ value: schema.settings.value })
      .from(schema.settings)
      .where(eq(schema.settings.key, key))
    return row?.value
  }

  async setSetting(key: string, value: string) {
    await this.orm()
      .insert(schema.settings)
      .values({ key, value })
      .onConflictDoUpdate({ target: schema.settings.key, set: { value: sql`EXCLUDED.value` } })
    if (key === 'pause') await this.touch('*')
  }

  async insertSettingIfAbsent(key: string, value: string) {
    const rows = await this.orm()
      .insert(schema.settings)
      .values({ key, value })
      .onConflictDoNothing()
      .returning({ key: schema.settings.key })
    return rows.length === 1
  }
}

/** Shared PostgreSQL LISTEN hub for cross-process SSE notifications. */
export class PgEventHub {
  private readonly connectionString: string
  private readonly subscribers = new Map<string, Set<() => void>>()
  private client: Client | null = null
  private reconnectTimer: NodeJS.Timeout | undefined
  private backoffMs = 250
  private closed = false

  constructor(connectionString: string) {
    this.connectionString = connectionString
  }

  async start() {
    if (this.closed || this.client) return
    await this.connect()
  }

  private async connect() {
    if (this.closed) return
    const client = new Client({ connectionString: this.connectionString })
    this.client = client
    client.on('notification', (msg) => {
      if (msg.channel !== 'nightjar_events') return
      const payload = msg.payload ?? '*'
      if (payload === '*') {
        for (const set of this.subscribers.values()) for (const cb of set) cb()
        return
      }
      const exact = this.subscribers.get(payload)
      if (exact) for (const cb of exact) cb()
    })
    client.on('error', () => {
      if (this.client === client) this.scheduleReconnect(client)
    })
    client.on('end', () => {
      if (this.client === client) this.scheduleReconnect(client)
    })
    try {
      await client.connect()
      await client.query('LISTEN nightjar_events')
      this.backoffMs = 250
    } catch {
      this.scheduleReconnect(client)
    }
  }

  private scheduleReconnect(broken: Client) {
    if (this.client !== broken) return
    this.client = null
    void broken.end().catch(() => {})
    if (this.closed || this.reconnectTimer) return
    const delay = this.backoffMs
    this.backoffMs = Math.min(5000, this.backoffMs * 2)
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined
      void this.connect()
    }, delay)
    this.reconnectTimer.unref()
  }

  subscribe(scope: string, listener: () => void): () => void {
    let set = this.subscribers.get(scope)
    if (!set) {
      set = new Set()
      this.subscribers.set(scope, set)
    }
    set.add(listener)
    return () => {
      const current = this.subscribers.get(scope)
      if (!current) return
      current.delete(listener)
      if (!current.size) this.subscribers.delete(scope)
    }
  }

  listenerCount() {
    let total = 0
    for (const set of this.subscribers.values()) total += set.size
    return total
  }

  async close() {
    this.closed = true
    clearTimeout(this.reconnectTimer)
    this.reconnectTimer = undefined
    const client = this.client
    this.client = null
    if (client) await client.end().catch(() => {})
    this.subscribers.clear()
  }
}
