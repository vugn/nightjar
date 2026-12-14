'use client'

import Link from 'next/link'
import { DualPhoneStage } from './DualPhoneStage.tsx'
import { SwitchboardView } from './SwitchboardView.tsx'
import { useDesk } from './DeskProvider.tsx'

export function DeskView() {
  const { session, deskTab, setDeskTab, selectTicket } = useDesk()
  if (!session) return null
  const { user, data } = session

  const roleHeadline =
    user.role === 'admin'
      ? 'Property Manager Console · Dana Reed'
      : user.role === 'technician'
        ? 'Technician Shift View · Jordan Lee'
        : 'Resident Console · Maya Lin (Unit ' + (user.unit || '3B') + ')'

  const roleSummary =
    user.role === 'admin'
      ? data.summary.managers + ' escalated, ' + data.summary.pending + ' active dispatch, ' + data.staff.length + ' roster members.'
      : user.role === 'technician'
        ? 'Answer incoming offers on the Technician Phone or switch to Switchboard for job details.'
        : 'Call Nora on the Resident Phone to report a maintenance issue or follow live ETA updates.'

  return (
    <div className="space-y-5">
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-4">
        <div className="space-y-0.5">
          <h2 className="m-0 text-sm font-semibold text-[var(--ink)]">{roleHeadline}</h2>
          <p className="m-0 text-xs text-[var(--ink-muted)]">{roleSummary}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {user.role === 'admin' && (
            <Link
              href="/roster"
              className="inline-flex h-9 items-center rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--ink)] no-underline hover:bg-[var(--surface-hover)]"
            >
              Edit roster
            </Link>
          )}
          <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-1">
            <button
              type="button"
              aria-pressed={deskTab === 'stage'}
              onClick={() => setDeskTab('stage')}
              className={
                'h-8 rounded-md px-3 text-xs font-semibold ' +
                (deskTab === 'stage'
                  ? 'border border-[var(--border)] bg-[var(--surface)] text-[var(--ink)] shadow-xs'
                  : 'text-[var(--ink-muted)] hover:text-[var(--ink)]')
              }
            >
              Interactive phones
            </button>
            <button
              type="button"
              aria-pressed={deskTab === 'switchboard'}
              onClick={() => setDeskTab('switchboard')}
              className={
                'h-8 rounded-md px-3 text-xs font-semibold ' +
                (deskTab === 'switchboard'
                  ? 'border border-[var(--border)] bg-[var(--surface)] text-[var(--ink)] shadow-xs'
                  : 'text-[var(--ink-muted)] hover:text-[var(--ink)]')
              }
            >
              Switchboard
            </button>
          </div>
        </div>
      </section>

      {deskTab === 'stage' ? (
        <DualPhoneStage
          onOpenSwitchboard={(ticketId) => {
            if (ticketId) selectTicket(ticketId)
            setDeskTab('switchboard')
          }}
        />
      ) : (
        <SwitchboardView />
      )}
    </div>
  )
}
