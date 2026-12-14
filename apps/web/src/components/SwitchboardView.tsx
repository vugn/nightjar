'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import {
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  Clock3,
  Pause,
  Phone,
  PhoneMissed,
  PhoneOff,
  PhoneOutgoing,
  Play,
  RotateCcw,
  Users,
} from 'lucide-react'
import { active, type Attempt, type Audit, type Ticket } from '../../../../packages/dispatch/state.ts'
import { type Example, scenarios, statements, titles } from '../../../../packages/simulator/scenarios.ts'
import { describeIssue } from '../../../../packages/triage/facts.ts'
import { clock, request, say, status, words, type Chat, type Send } from '../lib/client-api.ts'
import type { Snapshot } from '../../../../packages/core/snapshot.ts'
import type { replay } from '../../../../packages/core/brief.ts'
import { useDesk } from './DeskProvider.tsx'

function Wave() {
  return (
    <svg className="wave mx-auto h-7 w-14" viewBox="0 0 84 44" aria-hidden="true">
      {[12, 22, 34, 40, 28, 18, 10].map((height, i) => (
        <rect key={height} x={i * 11 + 4} y={(44 - height) / 2} width="5" height={height} rx="2.5" />
      ))}
    </svg>
  )
}

const statuses: Record<string, string> = {
  OFFERED: 'Your turn',
  NO_ANSWER: 'No answer',
  MACHINE_DETECTED: 'Voicemail',
  SUPERSEDED: 'Cancelled',
}

const stateOf = (a: Attempt | undefined, at: number) => {
  if (!a || a.at > at) return ''
  return a.ended && a.ended > at ? 'RINGING' : a.status
}

function gradeBadgeClass(level: string) {
  if (level === 'P0')
    return 'border-[var(--crimson-border)] bg-[var(--crimson-soft)] text-[var(--crimson)]'
  if (level === 'P1')
    return 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]'
  return 'border-[var(--border-strong)] bg-[var(--slate-pill)] text-[var(--ink-muted)]'
}

function Badge({ state, eta }: { state: string; eta?: number }) {
  const good = state === 'ACCEPTED'
  const working = state === 'RINGING' || state === 'OFFERED'
  const Icon = good
    ? Check
    : working
      ? PhoneOutgoing
      : state === 'NO_ANSWER'
        ? Phone
        : state === 'DECLINED'
          ? PhoneMissed
          : state
            ? PhoneOff
            : Clock3
  return (
    <span
      className={
        'inline-flex items-center gap-1.5 text-xs font-semibold ' +
        (good
          ? 'text-[var(--emerald)]'
          : working
            ? 'text-[var(--accent)]'
            : 'text-[var(--ink-muted)]')
      }
    >
      <Icon size={13} aria-hidden="true" />
      <span className="num">
        {statuses[state] ?? (state ? words(state) : 'Standby')}
        {good && eta ? ' · ' + eta + ' min' : ''}
      </span>
    </span>
  )
}

function OfferCountdown({ deadline }: { deadline: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [])
  return (
    <span role="timer" className="num font-semibold text-[var(--accent)]">
      {' '}
      · {Math.max(0, Math.ceil((deadline - now) / 1000))}s left
    </span>
  )
}

function Controls({ t, send, busy }: { t: Ticket; send: Send; busy: boolean }) {
  const offer = active(t)
  const [eta, setEta] = useState('35')
  const [invalid, setInvalid] = useState(false)
  if (t.channel === 'voice') return null
  const act = (action: 'arrived' | 'late' | 'check' | 'resolve' | 'neighbor' | 'cancel') =>
    void send({ kind: 'action', id: t.id, action }).catch(() => {})
  const neighbor = t.triage.inputs.category === 'water' && t.reports === 1
  const review = t.managerReview

  if (t.state === 'MANAGER_HANDLING' && review) {
    const manage = (decision: 'VENDOR' | 'RETRY') =>
      void send({ kind: 'manager', id: t.id, token: review.token, decision }).catch(() => {})
    return (
      <section className="offer mb-5 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-[var(--accent-border)] bg-[var(--surface)] p-4">
        <div className="space-y-1">
          <b className="block text-sm font-semibold text-[var(--accent)]" role="status">
            Manager handling · {t.attempts.at(-1)?.staff.name}
          </b>
          <p className="m-0 text-sm text-[var(--ink)]">{review.summary}</p>
          {(review.vendor || review.retryMinutes) && (
            <p className="m-0 text-xs text-[var(--ink-muted)]">
              Play the manager or leave this with the team. Vendors and fees are simulated.
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {review.vendor && (
            <button
              type="button"
              className="rounded-md bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
              disabled={busy}
              onClick={() => manage('VENDOR')}
            >
              Approve {review.vendor}
            </button>
          )}
          {review.retryMinutes && (
            <button
              type="button"
              className="rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-2 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
              disabled={busy}
              onClick={() => manage('RETRY')}
            >
              Retry in {review.retryMinutes} min
            </button>
          )}
        </div>
      </section>
    )
  }

  if (offer?.status === 'OFFERED' && !offer.simulated) {
    const answer = (accept: boolean) =>
      void send({
        kind: 'respond',
        id: t.id,
        token: offer.id,
        accept,
        eta: accept ? Number(eta) : undefined,
      }).catch(() => {})
    return (
      <section className="offer mb-5 rounded-lg border border-[var(--accent-border)] bg-[var(--surface)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-0.5">
            <b role="status" className="block text-sm font-semibold text-[var(--accent)]">
              Your turn as {offer.staff.name}
            </b>
            <p className="m-0 text-sm text-[var(--ink)]">
              {describeIssue(t.triage.inputs)} · Unit {t.unit}
              {offer.deadline && <OfferCountdown key={offer.id} deadline={offer.deadline} />}
            </p>
          </div>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              answer(true)
            }}
          >
            <label className="flex flex-col gap-1 text-xs font-semibold text-[var(--ink-muted)]">
              <span>ETA (min)</span>
              <input
                type="number"
                inputMode="numeric"
                aria-label="ETA in minutes"
                aria-invalid={invalid}
                aria-describedby={invalid ? 'eta-error' : undefined}
                onInvalid={(e) => {
                  e.preventDefault()
                  setInvalid(true)
                  e.currentTarget.focus()
                }}
                required
                min={1}
                max={240}
                value={eta}
                onChange={(e) => {
                  setEta(e.target.value)
                  setInvalid(!e.target.validity.valid && (invalid || e.target.value.length > 0))
                }}
                className="num w-24 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1.5 text-sm text-[var(--ink)]"
              />
            </label>
            <button
              type="submit"
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
              disabled={busy}
            >
              <Check size={14} aria-hidden="true" />
              Accept job
            </button>
            <button
              type="button"
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
              disabled={busy}
              onClick={() => answer(false)}
            >
              <PhoneOff size={14} aria-hidden="true" />
              Decline
            </button>
          </form>
        </div>
        {invalid && (
          <p id="eta-error" role="alert" className="m-0 mt-2 text-xs font-medium text-[var(--crimson)]">
            Enter a whole number from 1 to 240 minutes.
          </p>
        )}
      </section>
    )
  }

  if (t.state === 'DISPATCHING') {
    return (
      <div className="offer mb-5 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
        <div role="status" className="space-y-0.5">
          <b className="block text-sm font-semibold text-[var(--ink)]">Calling {offer?.staff.name}…</b>
          <p className="m-0 text-xs text-[var(--ink-muted)]">
            {t.channel === 'guided' && t.pool === 'team'
              ? 'Watch for the offer to Jordan. You can accept it here.'
              : 'Dispatch simulation in progress.'}
          </p>
        </div>
        <button
          type="button"
          className="rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-1.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
          onClick={() => act('cancel')}
          disabled={busy}
        >
          Cancel request
        </button>
      </div>
    )
  }

  if (t.state === 'EN_ROUTE' || t.state === 'ARRIVAL_CHECK') {
    return (
      <div className="offer mb-5 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-[var(--emerald-border)] bg-[var(--surface)] p-4">
        <div className="space-y-0.5">
          <b className="block text-sm font-semibold text-[var(--emerald)]">
            {t.state === 'ARRIVAL_CHECK'
              ? 'Has the technician arrived?'
              : t.callback === 'delivered'
                ? 'Resident called back'
                : 'Technician confirmed'}
          </b>
          <p className="m-0 text-xs text-[var(--ink-muted)]">
            {t.eta ? 'Expected at ' + clock(t.eta) + ' PT' : 'ETA not confirmed'} · {t.reports}{' '}
            {t.reports === 1 ? 'report' : 'reports'}
            {t.relatedUnits && ' · Units ' + [t.unit, ...t.relatedUnits].join(' + ')}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {neighbor && (
            <button
              type="button"
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
              disabled={busy}
              onClick={() => act('neighbor')}
            >
              <Users size={14} aria-hidden="true" />
              Add neighbor report
            </button>
          )}
          {t.state === 'EN_ROUTE' ? (
            <button
              type="button"
              className="h-9 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
              disabled={busy}
              onClick={() => act('check')}
            >
              Check arrival now
            </button>
          ) : (
            <button
              type="button"
              className="h-9 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
              disabled={busy}
              onClick={() => act('late')}
            >
              No, re-dispatch
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
            onClick={() => act('arrived')}
          >
            <Check size={14} aria-hidden="true" />
            Mark arrived
          </button>
        </div>
      </div>
    )
  }

  if (t.state === 'ARRIVED') {
    return (
      <div className="offer mb-5 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-[var(--emerald-border)] bg-[var(--surface)] p-4">
        <b className="text-sm font-semibold text-[var(--emerald)]">Technician on site</b>
        <button
          type="button"
          className="rounded-md bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
          disabled={busy}
          onClick={() => act('resolve')}
        >
          Resolve ticket
        </button>
      </div>
    )
  }

  return (
    <div className="offer mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4 text-sm">
      <b className="font-semibold text-[var(--ink)]">{status(t.state)}</b>
      <span className="text-xs text-[var(--ink-muted)]">
        {t.triage.severity === 'P0'
          ? 'Manager only · No technician dispatched'
          : t.state === 'DEFERRED_TO_MORNING'
            ? 'No one was woken.'
            : 'Ticket #' + t.ref}
      </span>
    </div>
  )
}

function TranscriptRows({ lines }: { lines: Chat[] }) {
  return (
    <>
      {lines.map((l) => (
        <div
          className="line grid grid-cols-1 gap-1 border-b border-[var(--border)] pb-2.5 last:border-b-0 last:pb-0 sm:grid-cols-[72px_132px_minmax(0,1fr)] sm:gap-3"
          key={l.name + ':' + l.time + ':' + l.text}
        >
          <time className="num text-xs text-[var(--ink-faint)]">{clock(l.time)}</time>
          <b
            className={
              'text-xs font-semibold ' +
              (l.name.startsWith('Nora') ? 'text-[var(--accent)]' : 'text-[var(--ink)]')
            }
          >
            {l.name}
          </b>
          <p className="m-0 text-sm leading-relaxed text-[var(--ink)]">{l.text}</p>
        </div>
      ))}
    </>
  )
}

function LiveIntakeView({ data }: { data: Snapshot }) {
  const state = data.intake!
  const call = data.calls.findLast((c) => c.leg === 'inbound' && !c.ended)
  const title =
    call?.provider === 'desk'
      ? 'Return call'
      : state.phase === 'done'
        ? 'Report logged'
        : state.phase === 'consent' || state.phase === 'tech'
          ? 'Keypad confirmation'
          : state.phase === 'confirm'
            ? 'Check the address'
            : 'Taking a report'
  const liveLines: Chat[] = state.transcript?.length
    ? state.transcript.map((l) => ({ name: l.speaker, text: l.text, time: l.at }))
    : [{ name: 'Nora', text: state.reply, time: call?.started ?? Date.now() }]

  return (
    <div className="space-y-5">
      <div>
        <p className="eyebrow m-0 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
          <Phone size={13} aria-hidden="true" />
          Maple Court <span>/</span> Twilio
        </p>
        <h1 className="m-0 mt-1 text-2xl font-bold tracking-tight text-[var(--ink)] sm:text-3xl">{title}</h1>
        <p className="m-0 mt-1 text-sm text-[var(--ink-muted)]">
          Call started at {clock(call?.started ?? Date.now())} PT ·{' '}
          {call?.provider === 'ivr'
            ? 'Keypad'
            : call?.provider === 'desk'
              ? 'Phone menu'
              : call?.provider === 'relay'
                ? 'ConversationRelay'
                : 'Agent Connect'}
        </p>
      </div>

      <div
        className="offer intake-prompt rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] p-4"
        role="status"
      >
        <b className="block text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
          Nora · Current prompt
        </b>
        <p className="m-0 mt-1 text-sm font-medium text-[var(--ink)]">{state.reply}</p>
      </div>

      <section className="speaking rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
        <div className="grid grid-cols-1 items-center gap-4 md:grid-cols-3">
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink-muted)]">
              <Building2 size={14} aria-hidden="true" />
              <span>Caller Intake</span>
            </div>
            <strong className="mt-2 block text-base font-semibold text-[var(--ink)]">
              {state.unit ? 'Unit ' + state.unit : 'Maple Court'}
            </strong>
            <span className="text-xs text-[var(--ink-muted)]">42 Elm Street</span>
          </div>

          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-4 text-center">
            <span className="text-xs font-semibold text-[var(--ink-muted)]">Nora AI Policy</span>
            <div className="my-2">
              <Wave />
            </div>
            <span className="text-xs text-[var(--ink-muted)]">Live voice intake</span>
          </div>

          <section
            className="rounded-lg border border-[var(--accent-border)] bg-[var(--surface-subtle)] p-4 text-sm"
            role="status"
          >
            <b className="block text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
              {data.linked ? 'Phone linked' : 'Browser call'}
            </b>
            <p className="m-0 mt-1.5 font-medium text-[var(--ink)]">
              {state.facts.category ? describeIssue(state.facts) : 'Maple Court'}
            </p>
            <p className="m-0 mt-0.5 text-xs text-[var(--ink-muted)]">
              {state.unit
                ? (state.confirmed ? 'Confirmed' : 'Check location') + ' · ' + state.unit
                : 'Location pending'}
            </p>
            <p className="m-0 mt-0.5 text-xs text-[var(--ink-muted)]">
              {state.language === 'es' ? 'Spanish' : 'English'}
            </p>
          </section>
        </div>
      </section>

      <section className="panel rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
        <div className="mb-3 flex items-center justify-between border-b border-[var(--border)] pb-2.5">
          <h2 className="m-0 text-sm font-semibold text-[var(--ink)]">Call transcript</h2>
          <small className="text-xs text-[var(--ink-muted)]">
            {call?.provider === 'desk' ? 'Phone menu' : 'Live'}
          </small>
        </div>
        <div className="transcript max-h-72 space-y-2.5 overflow-y-auto">
          <TranscriptRows lines={liveLines} />
        </div>
      </section>
    </div>
  )
}

const grades: Record<string, string> = {
  P0: 'Life safety alert',
  P1: 'Emergency confirmed',
  P2: 'Urgent request',
  P3: 'Routine request',
}

function timeline(t: Ticket, events: Audit[]) {
  const items = [{ text: grades[t.triage.severity] ?? t.triage.severity, at: t.created, kind: 'grade' }]
  for (const a of t.attempts) {
    const first = a.staff.name.split(' ')[0]
    const message =
      a.status === 'NO_ANSWER'
        ? 'didn’t answer'
        : a.status === 'ACCEPTED' && a.pool === 'manager'
          ? 'acknowledged'
          : words(a.status).toLowerCase()
    items.push({ at: a.ended ?? a.at, text: first + ' ' + message, kind: a.status })
  }
  const simple: Record<string, string> = {
    'callback.delivered': 'Resident callback completed',
    'callback.missed': 'Resident unavailable',
    'callback.paused': 'Callbacks paused',
    deferred: 'Queued for 8 AM · no calls',
    'report.merged': 'Second report linked',
    'safety.hold': 'Technician dispatch blocked',
    uncovered: 'No one confirmed',
    'retry.queued': 'Next search scheduled',
    'manager.escalated': 'Escalated to manager',
    'manager.vendor': 'Manager approved the vendor',
    'manager.retry': 'Manager requested another search',
    'arrival.check': 'Checking arrival',
    'arrival.missed': 'No arrival · dispatch restarted',
    'offer.withdrawn': 'Job released · dispatch restarted',
    'consent.revoked': 'Return calls off',
    'arrival.unconfirmed': 'Arrival unclear · manager review',
    arrived: 'Arrival confirmed',
    resolved: 'Work completed',
    cancelled: 'Dispatch cancelled',
  }
  for (const event of events) {
    const label = simple[event.kind]
    if (label) items.push({ at: event.at, text: label, kind: event.kind })
  }
  return items.sort((a, b) => a.at - b.at)
}

function script(t: Ticket, name: Example, events: Audit[]) {
  const spanish = t.language === 'es'
  const chat: Chat[] = [
    {
      name: 'Nora',
      text: spanish
        ? 'Maple Court. Soy Nora, una asistente de IA. ¿Qué sucede?'
        : "Maple Court night line. I'm Nora, an AI assistant. What’s going on?",
      time: t.created - 8000,
    },
    { name: 'Resident', text: statements[name], time: t.created - 4000 },
    { name: 'Nora', text: t.triage.sayVerbatim[t.language], time: t.created },
  ]
  for (const ev of events)
    if (ev.kind === 'callback.delivered') chat.push({ name: 'Nora · Callback', text: ev.text, time: ev.at })
  return chat
}

function usePlayback(t: Ticket, events: Audit[], chat: Chat[], sound: boolean, replayNonce: number) {
  const [position, setPosition] = useState<number | null>(null)
  const [paused, setPaused] = useState(false)
  const playing = position != null && !paused
  const start = t.created - 8000
  const end = (events.at(-1)?.at ?? t.created) + 2500
  const at = position == null ? Infinity : start + position
  const current = chat.findLast((x) => x.time <= at)
  const line = current?.text

  useEffect(() => {
    if (replayNonce > 0) {
      setPosition(0)
      setPaused(false)
    }
  }, [replayNonce])

  useEffect(() => {
    if (!playing) return
    const interval = setInterval(
      () => setPosition((p) => (p == null || start + p >= end ? null : p + 250)),
      250,
    )
    return () => clearInterval(interval)
  }, [start, end, playing])

  useEffect(() => {
    if (playing && sound && line) say(line, t.language)
  }, [sound, line, playing, t.language])

  return {
    playing,
    paused,
    at,
    restart: () => {
      setPosition(0)
      setPaused(false)
    },
    stop: () => {
      setPosition(null)
      setPaused(false)
    },
    toggle: () => {
      if (position === null) setPosition(0)
      else setPaused((p) => !p)
    },
  }
}

function Recheck({ t }: { t: Ticket }) {
  const [outcome, setOutcome] = useState('')
  async function verify() {
    setOutcome('Checking…')
    try {
      const { result } = await request<{ result: ReturnType<typeof replay> }>('replay/' + t.id)
      setOutcome(
        !result
          ? 'Stored facts are incompatible with this policy.'
          : result.equal
            ? 'Same priority, rules, script and dispatch decision under policy ' + result.version + '.'
            : 'Review required. Current policy ' +
              result.version +
              ' returned a different decision (' +
              result.severity +
              ').',
      )
    } catch {
      setOutcome('Could not replay this decision. Try again.')
    }
  }
  return (
    <div>
      <button
        type="button"
        className="text-xs font-semibold text-[var(--accent)] hover:underline"
        onClick={() => void verify()}
      >
        Recheck saved facts against current rules
      </button>
      {outcome && (
        <p role="status" className="m-0 mt-1.5 text-xs text-[var(--ink-muted)]">
          {outcome}
        </p>
      )}
    </div>
  )
}

export function SwitchboardView() {
  const { session } = useDesk()
  if (!session) return null
  return <SwitchboardInner session={session} />
}

function SwitchboardInner({ session }: { session: NonNullable<ReturnType<typeof useDesk>['session']> }) {
  const {
    sound,
    name,
    setName,
    selectedId,
    selectTicket,
    busy,
    chats,
    onCall,
    phone,
    send,
    openCallDialog,
    replayNonce,
  } = useDesk()
  const [expandTranscript, setExpandTranscript] = useState(false)

  const { data, config, samples } = session

  const ticket = data.tickets.find((t) => t.id === selectedId)
  const preview = !ticket
  const sample = samples[name]
  const t = ticket ?? sample.ticket
  const events = ticket ? data.events.filter((e) => e.ticket === ticket.id) : sample.events
  const previous = events.findLast((e) => ['arrival.missed', 'offer.withdrawn', 'cancelled'].includes(e.kind))
  const voiceChat: Chat[] = events.flatMap((e): Chat[] => {
    if (e.kind === 'transcript.line') {
      const detail = e.detail as { speaker?: string; at?: number } | undefined
      return [
        {
          name: detail?.speaker || 'Nora',
          text: e.text,
          time: typeof detail?.at === 'number' ? detail.at : e.at,
          historical: !!previous && e.id < previous.id,
        },
      ]
    }
    if (e.kind === 'callback.delivered' && (e.source === 'simulated' || e.source === 'twilio')) {
      const historical = !!previous && e.id < previous.id
      return [
        {
          name: historical ? 'Previous callback · Outdated' : 'Nora · Callback',
          text: e.text,
          time: e.at,
          historical,
        },
      ]
    }
    return []
  })
  const chat = ticket
    ? chats[t.id]
      ? [
          ...chats[t.id]!,
          ...events
            .filter((e) => e.kind === 'callback.delivered' && (e.source === 'simulated' || e.source === 'twilio'))
            .map((e) => {
              const historical = !!previous && e.id < previous.id
              return {
                name: historical ? 'Previous callback · Outdated' : 'Nora · Callback',
                text: e.text,
                time: e.at,
                historical,
              }
            }),
        ]
      : voiceChat
    : script(t, name, events)

  const playback = usePlayback(t, events, chat, sound && !onCall && !data.intake, replayNonce)
  const lastEvent = events.at(-1)

  useEffect(() => {
    if (!data.intake && !preview && sound && lastEvent?.kind === 'callback.delivered' && lastEvent.source === 'simulated')
      say(lastEvent.text, t.language)
  }, [data.intake, lastEvent?.source, lastEvent?.text, lastEvent?.kind, sound, preview, t.language])

  if (data.intake) return <LiveIntakeView data={data} />

  const managers =
    t.pool === 'manager' &&
    (t.triage.severity === 'P0' || t.attempts.some((a) => a.pool === 'manager' && a.at <= playback.at))
  const staff = managers
    ? t.staff.filter((m) => m.tier.includes('manager'))
    : t.pool === 'vendor'
      ? t.staff.filter((m) => m.tier === 'vendor')
      : t.staff.filter((m) => ['primary', 'backup'].includes(m.tier) || m.id === t.assignee)
  const start = Math.max(0, staff.length - 3)
  const members = staff.slice(start, start + 3)
  const rows = members.map((m) => {
    const a = t.attempts.findLast((v) => v.staff.id === m.id && v.at <= playback.at)
    return { m, a, state: stateOf(a, playback.at) }
  })
  const eta = t.eta && t.accepted ? Math.round((t.eta - t.accepted) / 60000) : undefined
  const speaking = playback.playing || rows.some((r) => r.state === 'RINGING' || r.state === 'OFFERED')

  const lines = chat.filter((l) => l.time <= playback.at)
  const changed = !preview && (t.round > 0 || t.state === 'CANCELLED')
  const latestLines = changed ? lines.filter((l) => !l.historical && l.name === 'Nora · Callback') : lines
  const shownLines =
    expandTranscript && !playback.playing
      ? lines
      : !preview && !changed && t.channel === 'voice'
        ? latestLines.slice(-8)
        : playback.playing || !preview || t.triage.severity === 'P0'
          ? latestLines.slice(-2)
          : lines.slice(0, 3)

  const timelineRows = timeline(t, events).filter((l) => l.at <= playback.at)
  const currentOffer = active(t)
  const legs = data.calls.filter((c) => c.ticket === t.id)
  const duration = t.accepted ? Math.round((t.accepted - t.created) / 1000) + 's' : 'Pending'

  const updateNotice =
    t.state === 'CANCELLED'
      ? 'Dispatch cancelled. Any earlier ETA is no longer valid.'
      : !t.consent
        ? 'Resident callbacks are off.'
        : t.callback === 'delivered'
          ? 'Latest callback completed.'
          : t.callback === 'pending'
            ? 'New resident update pending.'
            : t.callback === 'missed'
              ? 'The latest callback did not connect.'
              : t.callback === 'paused'
                ? 'Resident callbacks are paused.'
                : 'No new ETA confirmed. The earlier assignment has ended.'

  const factPairs = Object.entries(t.triage.inputs)
    .slice(0, 4)
    .map(([k, v]) => [words(k), typeof v === 'boolean' ? (v ? 'Yes' : 'No') : words(String(v))] as const)

  const callbackCompleteVisible =
    t.callback === 'delivered' && events.some((ev) => ev.kind === 'callback.delivered' && ev.at <= playback.at)

  const latestTicket = data.tickets[0]

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow m-0 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
            {config.property} · {config.address} <span>/</span>{' '}
            {preview ? 'Demo' : t.channel === 'voice' ? 'Twilio' : 'Sandbox'}
          </p>
          <h1 className="m-0 mt-1 text-2xl font-bold tracking-tight text-[var(--ink)] sm:text-[1.75rem]">
            Night dispatch
          </h1>
          <p className="m-0 mt-1 text-sm text-[var(--ink-muted)]">
            Nora takes the call, finds a technician and calls the resident back.
          </p>
          {config.phone && !data.linked && !data.calls.length && phone.phase === 'offline' && (
            <button
              className="direct mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--accent)] hover:underline"
              type="button"
              onClick={openCallDialog}
            >
              <Phone size={12} aria-hidden="true" />
              Call {config.phone} · Link your screen
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <select
              aria-label="Demo scenario"
              value={!preview ? '' : name}
              onChange={(e) => {
                setExpandTranscript(false)
                selectTicket(undefined)
                setName(e.target.value as Example)
                playback.restart()
              }}
              className="h-9 appearance-none rounded-md border border-[var(--border-strong)] bg-[var(--surface)] pl-3 pr-8 text-sm font-medium text-[var(--ink)] hover:border-[var(--ink-muted)]"
            >
              {!preview && (
                <option value="" disabled>
                  Demo scenarios
                </option>
              )}
              {scenarios.map((s) => (
                <option key={s} value={s}>
                  {titles[s]}
                </option>
              ))}
            </select>
            <ChevronDown
              size={14}
              aria-hidden="true"
              className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--ink-muted)]"
            />
          </div>

          <button
            type="button"
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)]"
            onClick={() => {
              if (ticket) {
                selectTicket(undefined)
                playback.restart()
              } else playback.toggle()
            }}
          >
            {playback.playing ? (
              <Pause size={14} aria-hidden="true" />
            ) : playback.paused ? (
              <Play size={14} aria-hidden="true" />
            ) : (
              <RotateCcw size={14} aria-hidden="true" />
            )}
            <span>{playback.playing ? 'Pause' : playback.paused ? 'Resume' : 'Replay demo'}</span>
          </button>
        </div>
      </div>

      {ticket ? (
        <Controls key={ticket.id + ':' + ticket.round} t={ticket} send={send} busy={busy} />
      ) : (
        latestTicket && (
          <div>
            <button
              type="button"
              className="text-xs font-semibold text-[var(--accent)] hover:underline"
              onClick={() => selectTicket(latestTicket.id)}
            >
              Return to ticket #{latestTicket.ref} · {clock(latestTicket.created)}
            </button>
          </div>
        )
      )}

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
        <div className="space-y-5 lg:col-span-7">
          <section
            className={
              'rounded-lg border border-[var(--border)] bg-[var(--surface)] ' +
              (speaking ? 'speaking' : '') +
              (playback.paused ? ' paused' : '')
            }
          >
            <div className="border-b border-[var(--border)] px-5 py-3">
              <h2 className="m-0 text-sm font-semibold text-[var(--ink)]">
                Incident &amp; Dispatch Pipeline
              </h2>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-4 pb-3">
              <div className="flex flex-wrap items-center gap-2">
                <b
                  className={
                    'grade inline-flex items-center rounded border px-1.5 py-0.5 text-xs font-bold ' +
                    gradeBadgeClass(t.triage.severity)
                  }
                >
                  {t.triage.severity}
                </b>
                <span className="text-sm font-semibold text-[var(--ink)]">
                  {describeIssue(t.triage.inputs)} ·{' '}
                  {t.unit === 'Unconfirmed' ? 'Maple Court' : 'Unit ' + t.unit}
                </span>
                <span className="num rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-1.5 py-0.5 text-xs text-[var(--ink-muted)]">
                  #{t.ref}
                </span>
                <span
                  className={
                    'rounded-full border px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide ' +
                    (t.state === 'EN_ROUTE' || t.state === 'ARRIVED' || t.state === 'RESOLVED'
                      ? 'border-[var(--emerald-border)] bg-[var(--emerald-soft)] text-[var(--emerald)]'
                      : t.triage.severity === 'P0'
                        ? 'border-[var(--crimson-border)] bg-[var(--crimson-soft)] text-[var(--crimson)]'
                        : 'border-[var(--border)] bg-[var(--slate-pill)] text-[var(--ink-muted)]')
                  }
                >
                  {status(t.state)}
                  {eta ? ' · ' + eta + ' min ETA' : ''}
                </span>
              </div>
              {callbackCompleteVisible && (
                <span className="text-xs font-medium text-[var(--ink-muted)]">
                  Resident callback completed
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 items-center gap-3 px-5 pb-5 md:grid-cols-[minmax(0,0.9fr)_auto_minmax(0,0.9fr)_auto_minmax(0,1.8fr)] md:gap-0">
              <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5">
                <div className="text-xs font-medium text-[var(--ink-muted)]">Caller Intake</div>
                <div className="mt-2.5 text-sm font-semibold text-[var(--ink)]">
                  {t.unit === 'Unconfirmed' ? 'Maple Court' : 'Unit ' + t.unit} · {t.language.toUpperCase()}
                </div>
                <div className="mt-0.5 text-xs text-[var(--ink-muted)]">{config.address}</div>
              </div>

              <div className="hidden h-px w-4 bg-[var(--border-strong)] md:block" aria-hidden="true" />

              <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5 text-center">
                <div className="text-xs font-medium text-[var(--ink-muted)]">Nora AI Policy</div>
                <div className="my-1.5">
                  <Wave />
                </div>
                <div className="num text-xs text-[var(--ink-muted)]">
                  Rules {t.triage.matchedRules.join(' + ')}
                </div>
              </div>

              <div className="hidden h-px w-4 bg-[var(--border-strong)] md:block" aria-hidden="true" />

              <div className="space-y-2">
                {rows.map(({ m, a, state }) => {
                  const isAccepted = state === 'ACCEPTED'
                  const isOffered = state === 'OFFERED' || state === 'RINGING'
                  return (
                    <div
                      key={m.id}
                      title={a?.reason}
                      className={
                        'staff flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ' +
                        state.toLowerCase() +
                        ' ' +
                        (isAccepted
                          ? 'accepted border-[var(--emerald-border)] bg-[var(--emerald-soft)]'
                          : isOffered
                            ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                            : 'border-[var(--border)] bg-[var(--surface-subtle)]')
                      }
                    >
                      <div className="min-w-0 truncate">
                        <strong className="font-semibold text-[var(--ink)]">{m.name}</strong>{' '}
                        <span className="text-[var(--ink-muted)]">
                          · {t.channel === 'voice' && a ? (a.simulated ? 'Simulated' : 'Twilio') : words(m.tier)}
                        </span>
                      </div>
                      <div className="shrink-0">
                        <Badge state={state} eta={m.id === t.assignee ? eta : undefined} />
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          </section>

          <section className="panel rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
            <div className="mb-3 flex items-center justify-between border-b border-[var(--border)] pb-2.5">
              <h2 className="m-0 text-sm font-semibold text-[var(--ink)]">
                {chat.length ? 'Call transcript' : t.channel === 'voice' ? 'Call summary' : 'Resident update'}
              </h2>
              <small className="text-xs text-[var(--ink-muted)]">
                {t.channel === 'voice' ? 'Twilio' : preview ? 'Simulated' : 'Sandbox'}
              </small>
            </div>
            <div className="transcript space-y-2.5">
              {changed && (
                <p
                  role="status"
                  className="update m-0 rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3 py-2 text-xs font-medium text-[var(--ink)]"
                >
                  {updateNotice}
                </p>
              )}
              <TranscriptRows lines={shownLines} />
              {!lines.length && !changed && (
                <p className="m-0 text-sm text-[var(--ink-muted)]">
                  {t.channel === 'voice' ? 'No recording. Selected script shown below. ' : ''}
                  {t.triage.sayVerbatim[t.language]}
                </p>
              )}
              {!playback.playing && (lines.length > shownLines.length || lines.length > latestLines.length) && (
                <button
                  type="button"
                  onClick={() => setExpandTranscript(!expandTranscript)}
                  className="inline-flex items-center gap-1 pt-1 text-xs font-semibold text-[var(--ink-muted)] hover:text-[var(--ink)]"
                >
                  <span>{expandTranscript ? 'Show less' : 'Full transcript'}</span>
                  <ChevronRight
                    size={13}
                    aria-hidden="true"
                    className={expandTranscript ? 'rotate-90 transition-transform' : 'transition-transform'}
                  />
                </button>
              )}
            </div>
          </section>
        </div>

        <div className="space-y-5 lg:col-span-5">
          <section className="panel rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
            <div className="mb-3 flex items-center justify-between border-b border-[var(--border)] pb-2.5">
              <h2 className="m-0 text-sm font-semibold text-[var(--ink)]">Dispatch timeline</h2>
              <small className="num text-xs text-[var(--ink-muted)]">#{t.ref}</small>
            </div>
            <ol className="timeline m-0 list-none space-y-2.5 p-0">
              {timelineRows.map((l) => {
                const ok = ['ACCEPTED', 'callback.delivered', 'arrived', 'resolved'].includes(l.kind)
                return (
                  <li
                    key={l.kind + l.at + l.text}
                    className={
                      'flex items-center justify-between gap-3 text-sm ' + (ok ? 'success' : '')
                    }
                  >
                    <span className="flex min-w-0 items-center gap-2.5 text-[var(--ink)]">
                      <span
                        className={
                          'h-2 w-2 shrink-0 rounded-full ' +
                          (ok ? 'bg-[var(--emerald)]' : 'bg-[var(--border-strong)]')
                        }
                        aria-hidden="true"
                      />
                      <span className="truncate">{l.text}</span>
                    </span>
                    <time className="num shrink-0 text-xs text-[var(--ink-faint)]">{clock(l.at)}</time>
                  </li>
                )
              })}
            </ol>
            {!timelineRows.length && (
              <p className="m-0 text-xs text-[var(--ink-muted)]">Listening to the resident…</p>
            )}
            {preview && playback.playing && t.attempts.some((a) => stateOf(a, playback.at) === 'RINGING') && (
              <p className="m-0 mt-3 text-xs font-medium text-[var(--accent)]">
                Calling {t.attempts.find((a) => stateOf(a, playback.at) === 'RINGING')?.staff.name}…
              </p>
            )}
            {!preview && currentOffer?.simulated && (
              <p className="m-0 mt-3 text-xs text-[var(--ink-muted)]">Simulating the on-call response.</p>
            )}
          </section>

          <section className="panel evidence audit rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
            <div className="mb-3 flex items-center justify-between border-b border-[var(--border)] pb-2.5">
              <h2 className="m-0 text-sm font-semibold text-[var(--ink)]">Decision record</h2>
              <small className="num text-xs text-[var(--ink-muted)]">
                {t.triage.matchedRules.join(' + ')}
              </small>
            </div>

            <div className="grid grid-cols-2 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)]">
              {factPairs.map(([label, val], idx) => (
                <div
                  key={label}
                  className={
                    'p-3 ' +
                    (idx % 2 === 1 ? 'border-l border-[var(--border)] ' : '') +
                    (idx >= 2 ? 'border-t border-[var(--border)]' : '')
                  }
                >
                  <div className="text-[11px] font-medium text-[var(--ink-muted)]">{label}</div>
                  <div className="mt-0.5 text-sm font-semibold text-[var(--ink)]">{val}</div>
                </div>
              ))}
            </div>

            <p className="m-0 mt-3 text-xs italic leading-relaxed text-[var(--ink-muted)]">
              “{t.triage.sayVerbatim[t.language]}”
            </p>

            {!playback.playing && !playback.paused && (
              <div className="mt-3 flex flex-col gap-2 border-t border-[var(--border)] pt-3">
                {!preview && <Recheck key={JSON.stringify(t.triage)} t={t} />}
                <details className="text-xs">
                  <summary className="cursor-pointer font-semibold text-[var(--ink-muted)] hover:text-[var(--ink)]">
                    Audit &amp; call details ({events.length} events)
                  </summary>
                  <div className="mt-3 space-y-3 border-t border-[var(--border)] pt-3 text-xs">
                    <div className="space-y-1">
                      {t.triage.reasons.map((r, i) => (
                        <p key={r} className="m-0 text-[var(--ink)]">
                          <b className="num">{t.triage.matchedRules[i]}</b> {r}
                        </p>
                      ))}
                      {t.triage.needsHumanReview && (
                        <p className="m-0 font-semibold text-[var(--accent)]">Human review required.</p>
                      )}
                      <p className="m-0 text-[var(--ink-muted)]">
                        Policy version <code>{t.triage.ruleVersion}</code>
                      </p>
                    </div>

                    <dl className="m-0 grid grid-cols-2 gap-2 rounded border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5">
                      <div>
                        <dt className="text-[var(--ink-muted)]">Dispatch to acceptance</dt>
                        <dd className="num m-0 font-semibold text-[var(--ink)]">{duration}</dd>
                      </div>
                      <div>
                        <dt className="text-[var(--ink-muted)]">Resident callback</dt>
                        <dd className="m-0 font-semibold text-[var(--ink)]">
                          {t.consent ? words(t.callback ?? 'Allowed') : 'Off'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[var(--ink-muted)]">Dispatch attempts</dt>
                        <dd className="num m-0 font-semibold text-[var(--ink)]">{t.attempts.length}</dd>
                      </div>
                      <div>
                        <dt className="text-[var(--ink-muted)]">Twilio call charges</dt>
                        <dd className="num m-0 font-semibold text-[var(--ink)]">
                          {!legs.length
                            ? 'Simulation · $0'
                            : legs.some((l) => l.price == null)
                              ? 'Pending'
                              : legs.reduce((v, l) => v + (l.price ?? 0), 0).toFixed(4) +
                                ' ' +
                                legs[0]?.currency}
                        </dd>
                      </div>
                    </dl>

                    <div className="space-y-1">
                      <h3 className="m-0 text-xs font-semibold text-[var(--ink)]">Candidate decisions</h3>
                      {t.attempts.map((a) => (
                        <p key={a.id} className="m-0 text-[var(--ink-muted)]">
                          <b className="text-[var(--ink)]">
                            {a.staff.name} · {words(a.status)}
                          </b>{' '}
                          · {a.reason} · {a.simulated ? 'Simulated' : t.channel === 'voice' ? 'Twilio' : 'You'}
                        </p>
                      ))}
                      {t.ranking
                        .filter((c) => !c.eligible && !t.attempts.some((a) => a.staff.id === c.staff.id))
                        .map((c) => (
                          <p key={c.staff.id} className="m-0 text-[var(--ink-muted)]">
                            <b className="text-[var(--ink)]">{c.staff.name}</b> · {c.reason}
                          </p>
                        ))}
                      {!t.attempts.length && (
                        <p className="m-0 text-[var(--ink-muted)]">No after-hours calls needed.</p>
                      )}
                    </div>

                    <ol className="eventlog m-0 list-none space-y-1.5 border-t border-[var(--border)] p-0 pt-2">
                      {events.map((event) => (
                        <li key={event.id} className="flex gap-2">
                          <time className="num shrink-0 text-[var(--ink-faint)]">{clock(event.at)}</time>
                          <span className="text-[var(--ink-muted)]">
                            <b className="text-[var(--ink)]">
                              {event.kind} · {event.source}
                            </b>{' '}
                            {event.text}
                          </span>
                        </li>
                      ))}
                    </ol>
                  </div>
                </details>
              </div>
            )}
          </section>
        </div>
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-4 text-xs text-[var(--ink-faint)]">
        <span>
          {preview
            ? 'Simulated calls · Accelerated timing · '
            : t.channel !== 'voice'
              ? 'Simulated calls · '
              : ''}
          Pacific time · Demo only. For US emergencies, call 911.
        </span>
        <Link href="/how-it-works" className="font-medium text-[var(--ink-muted)] hover:text-[var(--ink)]">
          Twilio Voice &amp; privacy
        </Link>
      </footer>
    </div>
  )
}
