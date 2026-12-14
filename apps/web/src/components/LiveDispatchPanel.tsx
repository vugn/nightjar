'use client'

import Link from 'next/link'
import { useState } from 'react'
import {
  Check,
  Clock3,
  FileCheck2,
  Phone,
  PhoneMissed,
  PhoneOff,
  PhoneOutgoing,
  Users,
} from 'lucide-react'
import { active, type Attempt, type Ticket } from '../../../../packages/dispatch/state.ts'
import { describeIssue } from '../../../../packages/triage/facts.ts'
import type { replay } from '../../../../packages/core/brief.ts'
import { clock, request, status, words, type Chat } from '../lib/client-api.ts'
import { useDesk } from './DeskProvider.tsx'

function gradeBadgeClass(level: string) {
  if (level === 'P0') return 'border-[var(--crimson-border)] bg-[var(--crimson-soft)] text-[var(--crimson)]'
  if (level === 'P1') return 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]'
  return 'border-[var(--border-strong)] bg-[var(--slate-pill)] text-[var(--ink-muted)]'
}

function AttemptBadge({ attempt, eta }: { attempt?: Attempt; eta?: number }) {
  const s = attempt?.status ?? ''
  const good = s === 'ACCEPTED'
  const working = s === 'RINGING' || s === 'OFFERED'
  const Icon = good
    ? Check
    : working
      ? PhoneOutgoing
      : s === 'NO_ANSWER'
        ? Phone
        : s === 'DECLINED'
          ? PhoneMissed
          : s
            ? PhoneOff
            : Clock3
  const label =
    s === 'OFFERED'
      ? 'Your turn'
      : s === 'NO_ANSWER'
        ? 'No answer'
        : s === 'MACHINE_DETECTED'
          ? 'Voicemail'
          : s === 'SUPERSEDED'
            ? 'Cancelled'
            : s
              ? words(s)
              : 'Standby'

  return (
    <span
      className={
        'inline-flex items-center gap-1.5 text-xs font-semibold ' +
        (good ? 'text-[var(--emerald)]' : working ? 'text-[var(--accent)]' : 'text-[var(--ink-muted)]')
      }
    >
      <Icon size={13} aria-hidden="true" />
      <span className="num">
        {label}
        {good && eta ? ' · ' + eta + ' min' : ''}
      </span>
    </span>
  )
}

export function LiveDispatchPanel({
  ticket,
  studyCase,
}: {
  ticket: Ticket | undefined
  studyCase: 'leak' | 'gas' | 'routine' | 'spanish'
}) {
  const { session, send, busy } = useDesk()
  const [replayState, setReplayState] = useState<{ ticketId: string; equal: boolean; version: string; severity: string } | null>(null)
  const [replayError, setReplayError] = useState('')
  const [showOutdated, setShowOutdated] = useState(false)

  if (!session) return null
  const { data, config } = session

  if (!ticket) {
    const standbyStaff = data.staff
      .filter((s) => ['primary', 'backup'].includes(s.tier) && data.dutyOverrides[s.id]?.onShift !== false)
      .map((s) => s.name + ' (' + words(s.tier) + ')')
      .join(' -> ')

    return (
      <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-3">
          <div>
            <h2 className="m-0 text-sm font-semibold text-[var(--ink)]">Live Rules, Roster &amp; Dispatch Audit</h2>
            <p className="m-0 text-xs text-[var(--ink-muted)]">
              Starts empty. Every call turn, safety rule, technician wake-up, and callback records here in PostgreSQL.
            </p>
          </div>
          <Link
            href="/roster"
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--ink)] no-underline hover:bg-[var(--surface-hover)]"
          >
            <Users size={13} aria-hidden="true" />
            <span>Edit on-call roster</span>
          </Link>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5 text-xs">
            <span className="block font-semibold uppercase tracking-wider text-[var(--ink-muted)]">Selected case</span>
            <strong className="mt-1 block text-sm text-[var(--ink)]">
              {studyCase === 'leak'
                ? 'Ceiling leak (P1)'
                : studyCase === 'gas'
                  ? 'Gas odor (P0)'
                  : studyCase === 'routine'
                    ? 'Dishwasher (P3)'
                    : 'Spanish + Escalation'}
            </strong>
          </div>
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5 text-xs">
            <span className="block font-semibold uppercase tracking-wider text-[var(--ink-muted)]">Active queue</span>
            <p className="m-0 mt-1 text-xs leading-relaxed text-[var(--ink)]">
              {standbyStaff || 'Edit roster to place a technician on shift'}
            </p>
          </div>
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5 text-xs">
            <span className="block font-semibold uppercase tracking-wider text-[var(--ink-muted)]">Rule engine</span>
            <p className="num m-0 mt-1 text-xs text-[var(--ink)]">Policy {config.ruleVersion}</p>
          </div>
        </div>
      </section>
    )
  }

  const events = data.events.filter((e) => e.ticket === ticket.id)
  const previous = events.findLast((e) => ['arrival.missed', 'offer.withdrawn', 'cancelled'].includes(e.kind))
  const transcriptLines: (Chat & { id: string })[] = events.flatMap((e) => {
    if (e.kind === 'transcript.line') {
      const detail = e.detail as { speaker?: string; at?: number } | undefined
      return [
        {
          id: 'ev-' + e.id,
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
          id: 'cb-' + e.id,
          name: historical ? 'Previous callback · Outdated' : 'Nora · Callback',
          text: e.text,
          time: e.at,
          historical,
        },
      ]
    }
    return []
  })
  const hasHistorical = transcriptLines.some((l) => l.historical)
  const visibleTranscript = showOutdated ? transcriptLines : transcriptLines.filter((l) => !l.historical)
  const timelineEvents = events.filter((e) => e.kind !== 'transcript.line')
  const rosterMembers = ticket.staff.filter((s) => ['primary', 'backup', 'vendor'].includes(s.tier))
  const canMergeNeighbor =
    ticket.triage.inputs.category === 'water' &&
    ticket.reports === 1 &&
    ['DISPATCHING', 'EN_ROUTE', 'ARRIVAL_CHECK'].includes(ticket.state)
  const etaMin = ticket.eta && ticket.accepted ? Math.round((ticket.eta - ticket.accepted) / 60000) : undefined

  async function recheckFacts() {
    setReplayError('')
    try {
      const res = await request<{ result: ReturnType<typeof replay> }>('replay/' + ticket!.id)
      if (!res.result) setReplayError('Unable to evaluate saved facts.')
      else setReplayState({ ticketId: ticket!.id, ...res.result })
    } catch (err) {
      setReplayError((err as Error).message)
    }
  }

  return (
    <section className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className={'grade num rounded border px-2 py-0.5 text-xs font-bold ' + gradeBadgeClass(ticket.triage.severity)}>
            {ticket.triage.severity}
          </span>
          <h2 className="m-0 text-base font-semibold text-[var(--ink)]">
            {describeIssue(ticket.triage.inputs)} · Unit {ticket.unit}
          </h2>
          <span className="num text-xs text-[var(--ink-muted)]">
            #{ticket.ref} · {status(ticket.state)} · {ticket.reports} {ticket.reports === 1 ? 'report' : 'reports'}
            {ticket.relatedUnits ? ' (' + [ticket.unit, ...ticket.relatedUnits].join(' + ') + ')' : ''}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canMergeNeighbor && ticket.channel !== 'voice' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void send({ kind: 'action', id: ticket.id, action: 'neighbor' })}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
            >
              <Users size={13} aria-hidden="true" />
              <span>Add neighbor report</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void recheckFacts()}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)]"
          >
            <FileCheck2 size={13} aria-hidden="true" />
            <span>Recheck saved facts</span>
          </button>
        </div>
      </div>

      {replayState && replayState.ticketId === ticket.id && (
        <p
          role="status"
          className="evidence m-0 rounded-lg border border-[var(--emerald-border)] bg-[var(--emerald-soft)] px-3.5 py-2 text-xs font-medium text-[var(--ink)]"
        >
          {replayState.equal ? 'Same priority' : 'Changed priority'} ({replayState.severity}) · Verified against policy{' '}
          <code className="num font-semibold">{replayState.version}</code> without modifying history.
        </p>
      )}
      {replayError && (
        <p role="alert" className="m-0 text-xs text-[var(--crimson)]">
          {replayError}
        </p>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Dispatch cascade & timeline */}
        <div className="space-y-4">
          <div>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="m-0 text-xs font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                On-call cascade
              </h3>
              <span className="num text-xs text-[var(--ink-muted)]">
                Rules {ticket.triage.matchedRules.join(' + ')}
              </span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {rosterMembers.map((member) => {
                const attempt = ticket.attempts.findLast((a) => a.staff.id === member.id)
                const isAccepted = attempt?.status === 'ACCEPTED'
                const isActive = active(ticket)?.id === attempt?.id
                return (
                  <div
                    key={member.id}
                    className={
                      'staff rounded-lg border p-3 ' +
                      (isAccepted
                        ? 'accepted border-[var(--emerald-border)] bg-[var(--emerald-soft)]'
                        : isActive
                          ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                          : 'border-[var(--border)] bg-[var(--surface-subtle)]')
                    }
                  >
                    <div className="flex items-center justify-between gap-2">
                      <strong className="text-xs font-semibold text-[var(--ink)]">{member.name}</strong>
                      <span className="text-[11px] uppercase text-[var(--ink-muted)]">{member.tier}</span>
                    </div>
                    <div className="mt-1">
                      <AttemptBadge attempt={attempt} eta={isAccepted ? etaMin : undefined} />
                    </div>
                  </div>
                )
              })}
            </div>
          </div>

          <div>
            <h3 className="m-0 mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
              Dispatch timeline
            </h3>
            <ol className="timeline m-0 max-h-56 list-none space-y-2 overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs">
              {timelineEvents.map((ev) => (
                <li key={ev.id} className="flex items-baseline gap-2.5 border-b border-[var(--border)] pb-1.5 last:border-b-0 last:pb-0">
                  <time className="num shrink-0 text-[11px] text-[var(--ink-faint)]">{clock(ev.at)}</time>
                  <span className="text-[var(--ink)]">
                    {ev.kind === 'callback.delivered' ? 'Resident callback completed · ' + ev.text : ev.text}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </div>

        {/* Full multi-leg call transcript */}
        <div>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="m-0 text-xs font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
              Call transcript ({visibleTranscript.length} lines)
            </h3>
            {hasHistorical && (
              <button
                type="button"
                onClick={() => setShowOutdated((v) => !v)}
                className="text-xs font-semibold text-[var(--accent)] hover:underline"
              >
                {showOutdated ? 'Show less' : 'Full transcript'}
              </button>
            )}
          </div>
          <div className="transcript max-h-80 space-y-2 overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs">
            {visibleTranscript.length > 0 ? (
              visibleTranscript.map((line) => (
                <div
                  key={line.id}
                  className="grid grid-cols-[62px_118px_minmax(0,1fr)] gap-2 border-b border-[var(--border)] pb-2 last:border-b-0 last:pb-0"
                >
                  <time className="num text-[11px] text-[var(--ink-faint)]">{clock(line.time)}</time>
                  <b className={line.name.startsWith('Nora') ? 'text-[var(--accent)]' : 'text-[var(--ink)]'}>
                    {line.name}
                  </b>
                  <span className="text-[var(--ink)]">{line.text}</span>
                </div>
              ))
            ) : (
              <p className="m-0 text-[var(--ink-muted)]">No spoken call lines recorded for this report.</p>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
