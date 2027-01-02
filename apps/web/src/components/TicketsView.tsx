'use client'

import Link from 'next/link'
import { useState } from 'react'
import type { replay } from '../../../../packages/core/brief.ts'
import type { Snapshot } from '../../../../packages/core/snapshot.ts'
import { describeIssue } from '../../../../packages/triage/facts.ts'
import { clock, request, status } from '../lib/client-api.ts'
import { holds, outcome } from '../lib/story.ts'
import { useDark } from '../lib/theme.ts'
import { useScene } from '../scene/Scene.tsx'
import { useDesk } from './DeskProvider.tsx'
import { Dialog } from './Dialog.tsx'
import { Stage } from './Stage.tsx'

type Ticket = Snapshot['tickets'][number]
const levels: Record<string, string> = { P0: 'text-stop', P1: 'text-lamp' }
const place = (t: Ticket) => (t.unit === 'Unconfirmed' ? 'an unconfirmed unit' : t.unit)

function summary({ emergencies, covered, avoided, managers }: Snapshot['summary']) {
  const parts: string[] = []
  if (emergencies)
    parts.push(
      emergencies === covered
        ? emergencies === 1
          ? 'One emergency, and someone took it.'
          : emergencies + ' emergencies, all taken by someone.'
        : covered + ' of ' + emergencies + ' emergencies taken by someone.',
    )
  if (avoided)
    parts.push((avoided === 1 ? 'One report' : avoided + ' reports') + ' could wait, so nobody was woken up.')
  if (managers) parts.push((managers === 1 ? 'One went' : managers + ' went') + ' to the manager.')
  return parts.join(' ')
}

export function TicketsView() {
  const { session, selectedId, selectTicket, clearSession } = useDesk()
  const [confirm, setConfirm] = useState(false)
  const { data } = session!
  const { tickets } = data
  const ticket = tickets.find((t) => t.id === selectedId) ?? tickets[0]
  useScene({
    view: 'records',
    tod: useDark() ? 0 : 1,
    awake: ticket?.unit === '3B',
    lit: [...new Set(tickets.flatMap((t) => [t.unit, ...(t.relatedUnits ?? [])]))],
  })

  return (
    <Stage
      wide
      title={<h1>Every call, on the record.</h1>}
      note={
        tickets.length
          ? summary(data.summary)
          : 'The windows with a record light up. So far the building is asleep.'
      }
    >
      {tickets.length ? (
        <>
          <div className="table w-full">
            {tickets.map((t) => (
              <button
                type="button"
                key={t.id}
                onClick={() => selectTicket(t.id)}
                aria-pressed={t.id === ticket?.id}
                className="grid w-full grid-cols-[2.6rem_1fr_auto] items-baseline gap-3 rounded-lg px-3 py-3 text-left hover:bg-well aria-pressed:bg-well"
              >
                <b className={'font-[720] ' + (levels[t.triage.severity] ?? 'text-soft')}>
                  {t.triage.severity}
                </b>
                <span className="min-w-0">
                  <b className="font-[680]">
                    {describeIssue(t.triage.inputs)} in {place(t)}
                  </b>
                  <span className="block text-[0.94rem] text-soft">
                    #{t.ref}, {clock(t.created)}, {t.channel === 'voice' ? 'real call' : 'simulated'}
                  </span>
                </span>
                <span className="text-right text-[0.94rem] text-soft">{status(t.state)}</span>
              </button>
            ))}
          </div>
          {ticket && <Record key={ticket.id} ticket={ticket} />}
          <details className="mt-8 border-t border-line pt-5">
            <summary className="w-fit text-[1.3rem] font-[680]">Morning brief</summary>
            <p className="mt-3">{data.brief}</p>
            <ol className="mt-3 grid gap-2">
              {data.lines.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ol>
            <a className="btn btn-small mt-4" href="/api/brief" download="nightjar-morning.txt">
              Download the brief
            </a>
          </details>
        </>
      ) : (
        <div className="grid justify-items-start gap-4">
          <h2 className="text-[1.6rem]">No calls yet</h2>
          <p className="max-w-[34em]">
            Call Nora, or watch a night in one minute. Each call then shows up here with who was tried, what
            was said and which rule decided.
          </p>
          <div className="flex flex-wrap gap-2.5">
            <Link href="/desk" className="btn btn-main">
              Call Nora
            </Link>
            <Link href="/desk?start=1" className="btn">
              Watch a night in one minute
            </Link>
          </div>
        </div>
      )}
      <footer className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5 text-[0.94rem] text-soft">
        <span>
          Only you can see this. It’s deleted{' '}
          {new Date(data.expires).toLocaleString([], { weekday: 'long', hour: 'numeric', minute: '2-digit' })}
          .
        </span>
        <button type="button" className="link" onClick={() => setConfirm(true)}>
          Clear session
        </button>
      </footer>
      {confirm && (
        <Dialog title="Clear this session?" close={() => setConfirm(false)}>
          <p className="mt-3">Every record, transcript and connected phone in it is deleted for good.</p>
          <div className="mt-6 flex justify-end gap-2.5">
            <button type="button" className="btn btn-small" onClick={() => setConfirm(false)}>
              Keep it
            </button>
            <button type="button" className="btn btn-small btn-stop" onClick={() => void clearSession()}>
              Delete everything
            </button>
          </div>
        </Dialog>
      )}
    </Stage>
  )
}

function Record({ ticket: t }: { ticket: Ticket }) {
  const { session, send, busy } = useDesk()
  const [check, setCheck] = useState<{ equal: boolean; version: string; severity: string }>()
  const [error, setError] = useState('')
  const [old, setOld] = useState(false)
  const { data, config } = session!
  const events = data.events.filter((e) => e.ticket === t.id)
  // Anything said before a job fell through describes a plan that no longer holds.
  const turned = events.findLast((e) => ['arrival.missed', 'offer.withdrawn', 'cancelled'].includes(e.kind))
  const spoken = events
    .filter((e) => e.kind === 'transcript.line' || e.kind === 'callback.delivered')
    .map((e) => {
      const detail = e.detail as { speaker?: string; at?: number } | undefined
      const outdated = !!turned && e.id < turned.id
      const callback = e.kind === 'callback.delivered'
      return {
        id: e.id,
        who: callback ? 'Nora, calling back' : (detail?.speaker ?? 'Nora').split(' · ')[0]!,
        text: e.text,
        at: detail?.at ?? e.at,
        outdated,
      }
    })
  const shown = old ? spoken : spoken.filter((l) => !l.outdated)
  const rules = t.triage.matchedRules.map((id) => config.rules.find((r) => r.id === id)).filter((r) => !!r)
  const neighbor =
    t.channel !== 'voice' &&
    t.triage.inputs.category === 'water' &&
    t.reports === 1 &&
    ['DISPATCHING', 'EN_ROUTE', 'ARRIVAL_CHECK'].includes(t.state)

  async function recheck() {
    setError('')
    try {
      const { result } = await request<{ result: ReturnType<typeof replay> }>('replay/' + t.id)
      if (result) setCheck(result)
      else setError('The saved facts can’t be checked against today’s rules.')
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <article className="mt-7 grid gap-8 border-t border-line pt-6">
      <header>
        <h2 className="text-[2rem]">
          {describeIssue(t.triage.inputs)} in {place(t)}
        </h2>
        <p className="mt-2 text-soft">
          Ticket #{t.ref}. {status(t.state)}.{' '}
          {t.reports > 1 &&
            t.reports +
              ' reports' +
              (t.relatedUnits ? ' from ' + [t.unit, ...t.relatedUnits].join(' and ') : '') +
              '.'}
        </p>
        <ul className="mt-4 grid gap-1.5">
          {rules.map((r) => (
            <li key={r.id} className="grid grid-cols-[3.2rem_1fr] gap-2">
              <b className={'font-[680] ' + (levels[r.level] ?? 'text-soft')}>{r.id}</b>
              <span>{r.reason}</span>
            </li>
          ))}
        </ul>
        <div className="mt-4 flex flex-wrap gap-2.5">
          <button type="button" className="btn btn-small" onClick={() => void recheck()}>
            Recheck saved facts
          </button>
          {neighbor && (
            <button
              type="button"
              className="btn btn-small"
              disabled={busy}
              onClick={() => void send({ kind: 'action', id: t.id, action: 'neighbor' }).catch(() => {})}
            >
              Add neighbor report
            </button>
          )}
        </div>
        {check && (
          <p role="status" className="evidence mt-3">
            {check.equal ? 'Same priority' : 'Changed priority'} ({check.severity}) when the saved facts run
            through policy {check.version} again. The record itself didn’t change.
          </p>
        )}
        {error && (
          <p role="alert" className="mt-3 font-[620] text-stop">
            {error}
          </p>
        )}
      </header>

      {t.attempts.length > 0 && (
        <section>
          <h3 className="text-[1.3rem]">Who was called</h3>
          <ul className="mt-2 divide-y divide-line">
            {t.attempts.map((a) => (
              <li
                key={a.id}
                className={'staff grid grid-cols-[1fr_auto] gap-3 py-2.5 ' + (holds(t, a) ? 'accepted' : '')}
              >
                <span>
                  <b className="font-[680]">{a.staff.name}</b>{' '}
                  <span className="text-soft">
                    {'at ' + clock(a.at) + (a.simulated ? ', simulated' : '')}
                  </span>
                </span>
                <span className={holds(t, a) ? 'font-[620] text-go' : 'text-soft'}>{outcome(a, t)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="text-[1.3rem]">What was said</h3>
          {spoken.some((l) => l.outdated) && (
            <button type="button" className="link" onClick={() => setOld(!old)}>
              {old ? 'Show less' : 'Full transcript'}
            </button>
          )}
        </div>
        {shown.length ? (
          <div className="mt-2 grid gap-2.5" data-testid="said">
            {shown.map((l) => (
              <p
                key={l.id}
                className={'grid gap-x-4 sm:grid-cols-[7.5rem_1fr] ' + (l.outdated ? 'text-soft' : '')}
              >
                <b className="font-[680]">{l.who}</b>
                <span className={l.who.startsWith('Nora') ? 'italic' : undefined}>
                  {l.text}
                  {l.outdated && <span className="not-italic"> (outdated)</span>}
                </span>
              </p>
            ))}
          </div>
        ) : (
          <p className="mt-2 text-soft">This report was simulated, so nobody spoke.</p>
        )}
      </section>

      <section>
        <h3 className="text-[1.3rem]">What happened, minute by minute</h3>
        <ol className="timeline mt-2 grid gap-2">
          {events
            .filter((e) => e.kind !== 'transcript.line')
            .map((e) => (
              <li key={e.id} className="grid grid-cols-[5.2rem_1fr] gap-3">
                <time className="text-soft tabular-nums">{clock(e.at)}</time>
                <span>
                  {e.kind === 'callback.delivered' ? 'Resident callback completed. ' + e.text : e.text}
                </span>
              </li>
            ))}
        </ol>
      </section>
    </article>
  )
}
