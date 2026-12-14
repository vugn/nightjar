import { sql } from 'drizzle-orm'
import {
  bigint,
  bigserial,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core'

export const sandboxes = pgTable(
  'sandboxes',
  {
    id: text('id').primaryKey(),
    created: bigint('created', { mode: 'number' }).notNull(),
    expires: bigint('expires', { mode: 'number' }).notNull(),
    target: text('target'),
    can_call: boolean('can_call').notNull().default(false),
    as_tech: boolean('as_tech').notNull().default(false),
    muted: boolean('muted').notNull().default(false),
    origin_hash: text('origin_hash'),
    draft: jsonb('draft').$type<unknown | null>(),
  },
  (t) => [
    uniqueIndex('browser_ids')
      .on(t.target)
      .where(sql`${t.target} LIKE 'client:%'`),
    index('expiry').on(t.expires),
  ],
)

export const tickets = pgTable(
  'tickets',
  {
    id: text('id').primaryKey(),
    scope: text('scope')
      .notNull()
      .references(() => sandboxes.id, { onDelete: 'cascade' }),
    ref: integer('ref').notNull(),
    snapshot: jsonb('snapshot').$type<unknown>().notNull(),
  },
  (t) => [unique('tickets_scope_ref_key').on(t.scope, t.ref)],
)

export const events = pgTable(
  'events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    scope: text('scope')
      .notNull()
      .references(() => sandboxes.id, { onDelete: 'cascade' }),
    ticket: text('ticket')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    at: bigint('at', { mode: 'number' }).notNull(),
    kind: text('kind').notNull(),
    text: text('text').notNull(),
    source: text('source').notNull(),
    detail: jsonb('detail').$type<unknown | null>(),
  },
  (t) => [index('feed').on(t.scope, t.id)],
)

export const jobs = pgTable(
  'jobs',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    scope: text('scope')
      .notNull()
      .references(() => sandboxes.id, { onDelete: 'cascade' }),
    ticket: text('ticket')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    due: bigint('due', { mode: 'number' }).notNull(),
    action: text('action').notNull(),
    token: text('token').notNull(),
    attempts: integer('attempts').notNull().default(0),
  },
  (t) => [unique('jobs_ticket_action_token_key').on(t.ticket, t.action, t.token), index('timers').on(t.due)],
)

export const calls = pgTable(
  'calls',
  {
    sid: text('sid').primaryKey(),
    scope: text('scope')
      .notNull()
      .references(() => sandboxes.id, { onDelete: 'cascade' }),
    ticket: text('ticket').references(() => tickets.id, { onDelete: 'cascade' }),
    leg: text('leg').notNull(),
    token: text('token').notNull(),
    provider: text('provider').notNull(),
    started: bigint('started', { mode: 'number' }).notNull(),
    ended: bigint('ended', { mode: 'number' }),
    status: text('status').notNull(),
    sequence: integer('sequence').notNull().default(-1),
    data: jsonb('data').$type<unknown | null>(),
    duration: integer('duration'),
    price: doublePrecision('price'),
    currency: text('currency'),
    link: text('link').unique(),
  },
  (t) => [index('active_calls').on(t.scope, t.ended)],
)

export const phoneLinks = pgTable('phone_links', {
  scope: text('scope')
    .primaryKey()
    .references(() => sandboxes.id, { onDelete: 'cascade' }),
  secret: text('secret').unique(),
  expires: bigint('expires', { mode: 'number' }).notNull(),
  sid: text('sid')
    .unique()
    .references(() => calls.sid, { onUpdate: 'cascade', onDelete: 'cascade' }),
})

export const callerRoles = pgTable('caller_roles', {
  sid: text('sid')
    .primaryKey()
    .references(() => calls.sid, { onUpdate: 'cascade', onDelete: 'cascade' }),
  peer: text('peer'),
  role: text('role').notNull(),
  next_role: text('next_role'),
})

export const voiceMetrics = pgTable('voice_metrics', {
  sid: text('sid')
    .primaryKey()
    .references(() => calls.sid, { onUpdate: 'cascade', onDelete: 'cascade' }),
  first_audio_ms: integer('first_audio_ms'),
  fallback: text('fallback'),
  turns: integer('turns').notNull().default(0),
})

export const receipts = pgTable(
  'receipts',
  {
    scope: text('scope')
      .notNull()
      .references(() => sandboxes.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    response: jsonb('response').$type<unknown>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.scope, t.key] })],
)

export const quotas = pgTable('quotas', {
  bucket: text('bucket').primaryKey(),
  used: integer('used').notNull(),
  expires: bigint('expires', { mode: 'number' }).notNull(),
})

export const settings = pgTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
})
