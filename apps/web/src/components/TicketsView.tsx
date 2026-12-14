'use client'

import { useState } from 'react'
import { ArrowRight, ChevronRight, ClipboardList, FileCheck2 } from 'lucide-react'
import { describeIssue } from '../../../../packages/triage/facts.ts'
import { clock, status } from '../lib/client-api.ts'
import { Dialog } from './CallDialog.tsx'
import { useDesk } from './DeskProvider.tsx'

export function TicketsView() {
  const { session, selectTicket, clearSession, reseedSession, openCallDialog, busy } = useDesk()
  const [confirm, setConfirm] = useState(false)
  if (!session) return null

  const { data } = session
  const { summary: s, tickets } = data

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-5">
      <div>
        <p className="eyebrow m-0 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
          MAPLE COURT / PRIVATE SESSION
        </p>
        <h1 className="m-0 mt-1 text-2xl font-bold tracking-tight text-[var(--ink)]">Ticket log</h1>
        <p className="m-0 mt-1 text-sm text-[var(--ink-muted)]">
          Your calls and simulations from this session. Replays are excluded.
        </p>
      </div>

      <dl className="m-0 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ['Emergencies covered', s.covered + ' / ' + s.emergencies],
          ['Wake-ups avoided', s.avoided],
          ['Manager escalations', s.managers],
          ['Open offers', s.pending],
        ].map(([k, v]) => (
          <div
            key={String(k)}
            className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-3"
          >
            <dt className="text-xs font-medium text-[var(--ink-muted)]">{k}</dt>
            <dd className="num m-0 mt-1 text-xl font-bold text-[var(--ink)]">{v}</dd>
          </div>
        ))}
      </dl>

      {tickets.length ? (
        <section className="table w-full overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)]">
          {tickets.map((t) => (
            <button
              type="button"
              key={t.id}
              onClick={() => selectTicket(t.id)}
              className="flex w-full items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-3.5 text-left transition-colors last:border-b-0 hover:bg-[var(--surface-hover)]"
            >
              <div className="flex min-w-0 items-center gap-3">
                <b
                  className={
                    'grade shrink-0 rounded border px-2 py-0.5 text-xs font-bold ' +
                    (t.triage.severity === 'P0'
                      ? 'border-[var(--crimson-border)] bg-[var(--crimson-soft)] text-[var(--crimson)]'
                      : t.triage.severity === 'P1'
                        ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border-strong)] bg-[var(--slate-pill)] text-[var(--ink-muted)]')
                  }
                >
                  {t.triage.severity}
                </b>
                <span className="min-w-0">
                  <strong className="block truncate text-sm font-semibold text-[var(--ink)]">
                    {describeIssue(t.triage.inputs)} · {t.unit}
                  </strong>
                  <small className="num block text-xs text-[var(--ink-muted)]">
                    #{t.ref} · {clock(t.created)} PT · {t.channel === 'voice' ? 'Twilio' : 'Simulated'}
                  </small>
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-2 text-xs font-semibold text-[var(--ink-muted)]">
                <span>{status(t.state)}</span>
                <ChevronRight size={15} aria-hidden="true" />
              </div>
            </button>
          ))}
        </section>
      ) : (
        <section className="empty rounded-lg border border-[var(--border)] bg-[var(--surface)] p-8 text-center">
          <ClipboardList className="mx-auto text-[var(--ink-faint)]" size={28} aria-hidden="true" />
          <h2 className="m-0 mt-3 text-base font-semibold text-[var(--ink)]">No tickets yet</h2>
          <p className="m-0 mt-1 text-sm text-[var(--ink-muted)]">
            Try a call to see the report, rules and dispatch decisions here.
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]"
              onClick={openCallDialog}
            >
              <span>Try a call</span>
              <ArrowRight size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void reseedSession()}
              className="inline-flex h-9 items-center rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
            >
              Load role samples
            </button>
          </div>
        </section>
      )}

      {tickets.length > 0 && (
        <details className="morning rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
          <summary className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-[var(--ink)]">
            <FileCheck2 size={16} aria-hidden="true" />
            <span>Morning brief</span>
            <ChevronRight size={14} className="ml-auto" aria-hidden="true" />
          </summary>
          <div className="mt-3 space-y-2.5 border-t border-[var(--border)] pt-3 text-sm text-[var(--ink)]">
            <p className="m-0 font-medium">{data.brief}</p>
            <ol className="m-0 space-y-1 pl-5 text-xs text-[var(--ink-muted)]">
              {data.lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ol>
            <a
              className="inline-block pt-1 text-xs font-semibold text-[var(--accent)] hover:underline"
              href="/api/brief"
              download="nightjar-morning.txt"
            >
              Download brief (.txt)
            </a>
          </div>
        </details>
      )}

      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-4 text-xs text-[var(--ink-faint)]">
        <span>Session expires {new Date(data.expires).toLocaleString()} on your device.</span>
        <button
          type="button"
          className="font-semibold text-[var(--crimson)] hover:underline"
          onClick={() => setConfirm(true)}
        >
          Clear session
        </button>
      </footer>

      {confirm && (
        <Dialog title="Clear this session?" close={() => setConfirm(false)}>
          <p className="m-0 text-sm leading-relaxed text-[var(--ink-muted)]">
            All private tickets, call details and pending actions in this session will be permanently deleted.
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              className="rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-2 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)]"
              onClick={() => setConfirm(false)}
            >
              Keep session
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirm(false)
                void clearSession()
              }}
              className="rounded-md bg-[var(--crimson)] px-3.5 py-2 text-xs font-semibold text-white hover:opacity-90"
            >
              Delete session
            </button>
          </div>
        </Dialog>
      )}
    </div>
  )
}
