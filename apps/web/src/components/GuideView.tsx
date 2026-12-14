'use client'

import Link from 'next/link'
import { ArrowRight, ChevronRight, Radio } from 'lucide-react'
import type { Config } from '../lib/client-api.ts'

export type GuideMeta = Pick<Config, 'voice' | 'phone' | 'ruleVersion' | 'rules'>

export function GuideView({
  meta,
  signedIn,
  onTryCall,
}: {
  meta: GuideMeta
  signedIn: boolean
  onTryCall?: () => void
}) {
  const rules = meta.rules ?? []

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <div>
        <p className="eyebrow m-0 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
          NIGHTJAR / FIELD GUIDE
        </p>
        <h1 className="m-0 mt-1 font-display text-2xl font-bold tracking-tight text-[var(--ink)]">How it works</h1>
        <p className="m-0 mt-1 text-sm text-[var(--ink-muted)]">
          Nora handles maintenance calls for a fictional apartment building. Sign in to try the interactive dual-phone
          demo or live Twilio Voice calls.
        </p>
      </div>

      <ol className="m-0 grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2">
        {[
          [
            'Listen',
            'Describe a problem in unit 3B, in English or Spanish. Nora checks for danger before confirming your address.',
          ],
          [
            'Decide',
            'The server applies a fixed set of rules. Routine requests wait for 8 AM. Life-safety hazards stop maintenance dispatch.',
          ],
          [
            'Dispatch',
            'Alex and Priya simulate missed and declined calls. Answer as Jordan with an ETA on the keypad, or decline to play the manager.',
          ],
          [
            'Follow through',
            'With consent, Nora calls the resident phone back with the confirmed ETA. A missed arrival triggers a new search.',
          ],
        ].map(([title, body], i) => (
          <li
            key={title}
            className="flex gap-3.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4"
          >
            <span className="num text-xs font-bold text-[var(--accent)]">0{i + 1}</span>
            <div>
              <h2 className="m-0 text-sm font-semibold text-[var(--ink)]">{title}</h2>
              <p className="m-0 mt-1 text-xs leading-relaxed text-[var(--ink-muted)]">{body}</p>
            </div>
          </li>
        ))}
      </ol>

      {signedIn && onTryCall ? (
        <button
          type="button"
          className="inline-flex h-10 w-fit items-center gap-1.5 rounded-md bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]"
          onClick={onTryCall}
        >
          <span>Try a call</span>
          <ArrowRight size={14} aria-hidden="true" />
        </button>
      ) : (
        <Link
          href={signedIn ? '/desk' : '/sign-in'}
          className="inline-flex h-10 w-fit items-center gap-1.5 rounded-md bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-ink)] no-underline hover:bg-[var(--accent-hover)]"
        >
          <span>{signedIn ? 'Open live workspace' : 'Sign in to live demo'}</span>
          <ArrowRight size={14} aria-hidden="true" />
        </Link>
      )}

      <section className="space-y-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
        <h2 className="m-0 flex items-center gap-2 text-base font-semibold text-[var(--ink)]">
          <Radio size={16} aria-hidden="true" />
          <span>Twilio Voice &amp; Service Architecture</span>
        </h2>
        <p className="m-0 text-sm leading-relaxed text-[var(--ink-muted)]">
          {meta.phone
            ? 'The demo line is configured for ' + meta.voice + '.'
            : 'This build is in simulation mode. No telephone or paid AI connection is enabled.'}
        </p>
        <p className="m-0 text-sm leading-relaxed text-[var(--ink-muted)]">
          Nightjar runs separated Web (Next.js App Router with Better Auth), Voice Gateway (Fastify Media Streams
          and ConversationRelay), and Durable Dispatch Worker services backed by PostgreSQL 17 and LISTEN/NOTIFY.
          Browser calling uses Twilio Voice SDK, and PSTN job offers use answering machine detection.
        </p>
        <p className="m-0 text-sm leading-relaxed text-[var(--ink-muted)]">
          Interactive dual-phone scenarios use real PostgreSQL state transitions and timers. All staff and properties
          are fictional.
        </p>
      </section>

      <details className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
        <summary className="flex cursor-pointer items-center justify-between text-sm font-semibold text-[var(--ink)]">
          <span>Dispatch rules</span>
          <small className="num flex items-center gap-1 text-xs text-[var(--ink-muted)]">
            {meta.ruleVersion}
            <ChevronRight size={14} aria-hidden="true" />
          </small>
        </summary>
        <div className="mt-3 space-y-2 border-t border-[var(--border)] pt-3">
          {rules.map((rule) => (
            <p className="m-0 flex flex-wrap items-center gap-2 text-xs text-[var(--ink-muted)]" key={rule.id}>
              <span
                className={
                  'num rounded border px-1.5 py-0.5 text-[11px] font-bold ' +
                  (rule.level === 'P0'
                    ? 'border-[var(--crimson-border)] bg-[var(--crimson-soft)] text-[var(--crimson)]'
                    : rule.level === 'P1'
                      ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--border)] bg-[var(--slate-pill)] text-[var(--ink)]')
                }
              >
                {rule.level}
              </span>
              <code className="font-semibold text-[var(--ink)]">{rule.id}</code>
              <span>{rule.reason}</span>
            </p>
          ))}
        </div>
      </details>

      <section className="space-y-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
        <h2 className="m-0 text-base font-semibold text-[var(--ink)]">Privacy and safety</h2>
        <p className="m-0 text-sm leading-relaxed text-[var(--ink-muted)]">
          Use fictional details only. Nightjar stores no audio. The demo keeps structured reports, session
          transcripts, consent, call identifiers, eligible return destinations and event history in PostgreSQL for
          up to 24 hours. Clear your session in the ticket log. Voice providers may process call content under
          their own policies.
        </p>
        <p className="m-0 text-sm font-medium text-[var(--ink)]">
          This demo cannot send real help. For emergencies in the US, call 911 directly.
        </p>
        <p className="m-0 pt-1 text-xs text-[var(--ink-muted)]">
          <a className="font-semibold text-[var(--accent)] hover:underline" href="/third-party-licenses.txt">
            Software licenses
          </a>{' '}
          ·{' '}
          <a className="font-semibold text-[var(--accent)] hover:underline" href="/font-licenses.txt">
            Font licenses
          </a>
        </p>
      </section>
    </div>
  )
}
