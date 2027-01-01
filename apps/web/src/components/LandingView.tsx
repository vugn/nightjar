'use client'

import Link from 'next/link'
import { ArrowRight, Phone } from 'lucide-react'
import { PublicHeader } from './PublicHeader.tsx'

// The whole product in one night: who was called, who said yes, what the resident heard.
const night = [
  { at: '02:12', who: 'Resident · 3B', what: '“Water is coming through the ceiling, right by the light.”' },
  { at: '02:13', who: 'Alex', what: 'No answer', tone: 'muted' },
  { at: '02:13', who: 'Priya', what: 'Declined', tone: 'muted' },
  { at: '02:14', who: 'Jordan', what: 'Accepted · 27 min', tone: 'good' },
  { at: '02:14', who: 'Nora → Resident', what: '“Jordan is on the way. About 27 minutes.”', tone: 'good' },
] as const

export function LandingView() {
  return (
    <div className="nj-stage min-h-dvh text-[var(--ink)]">
      <PublicHeader />

      <main className="nj-enter mx-auto flex min-h-[calc(100dvh-56px)] max-w-5xl flex-col justify-between px-4 py-10 sm:px-6 sm:py-14">
        <section className="my-auto grid grid-cols-1 items-center gap-12 lg:grid-cols-[1.1fr_0.9fr]">
          <div className="flex flex-col gap-6">
            <h1 className="m-0 font-display text-4xl font-bold leading-[1.08] tracking-tight sm:text-5xl">
              Most voice agents take a message. Nora gets someone to show up.
            </h1>
            <p className="m-0 max-w-lg text-base leading-relaxed text-[var(--ink-muted)] sm:text-lg">
              The 2 AM line for small apartment buildings. Nora takes the call, rings the on-call team one by one
              until someone commits, then tells the resident when help arrives.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                href="/desk?stage=live"
                className="inline-flex h-12 items-center gap-2 rounded-full bg-[var(--accent)] px-6 text-sm font-semibold text-[var(--accent-ink)] no-underline hover:bg-[var(--accent-hover)]"
              >
                <Phone size={16} aria-hidden="true" />
                <span>Call Nora</span>
              </Link>
              <Link
                href="/desk?start=1"
                className="inline-flex h-12 items-center gap-2 rounded-full px-5 text-sm font-medium text-[var(--ink)] no-underline hover:bg-[var(--surface-hover)]"
              >
                <span>Watch it in 60 seconds</span>
                <ArrowRight size={15} aria-hidden="true" />
              </Link>
            </div>
          </div>

          <ol aria-label="One night on the Nightjar line" className="m-0 list-none space-y-0 p-0">
            {night.map((row) => (
              <li key={row.who} className="grid grid-cols-[3.25rem_1fr] gap-3 border-l border-[var(--border-strong)] py-2.5 pl-4">
                <time className="text-xs text-[var(--ink-faint)]">{row.at}</time>
                <div>
                  <p className="m-0 text-xs font-semibold text-[var(--ink-muted)]">{row.who}</p>
                  <p
                    className={
                      'm-0 mt-0.5 text-sm leading-snug ' +
                      ('tone' in row && row.tone === 'good'
                        ? 'font-semibold text-[var(--emerald)]'
                        : 'tone' in row && row.tone === 'muted'
                          ? 'text-[var(--ink-muted)]'
                          : 'text-[var(--ink)]')
                    }
                  >
                    {row.what}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <footer className="flex flex-wrap items-center justify-between gap-3 pt-10 text-xs text-[var(--ink-muted)]">
          <span>Harborview Lofts is a demo property. For real emergencies in the US, call 911.</span>
          <div className="flex items-center gap-4">
            <Link href="/tickets" className="text-[var(--ink-muted)] no-underline hover:text-[var(--ink)]">
              Records
            </Link>
            <Link href="/how-it-works" className="text-[var(--ink-muted)] no-underline hover:text-[var(--ink)]">
              How it works
            </Link>
            <a href="/third-party-licenses.txt" className="text-[var(--ink-muted)] no-underline hover:text-[var(--ink)]">
              Software licenses
            </a>
          </div>
        </footer>
      </main>
    </div>
  )
}
