'use client'

import Link from 'next/link'
import { ArrowRight, Check, KeyRound, PhoneIncoming } from 'lucide-react'
import { LiveVoiceOrb } from './LiveVoiceOrb.tsx'
import { PublicHeader } from './PublicHeader.tsx'

export function LandingView() {
  return (
    <div className="min-h-dvh bg-[var(--canvas)] text-[var(--ink)]">
      <PublicHeader />

      <main className="mx-auto flex min-h-[calc(100dvh-56px)] max-w-5xl flex-col justify-between px-4 py-10 sm:px-6 sm:py-16">
        <section className="my-auto grid grid-cols-1 items-center gap-10 lg:grid-cols-[1.1fr_0.9fr]">
          <div className="space-y-6">
            <h1 className="m-0 font-display text-3xl font-bold leading-tight tracking-tight text-[var(--ink)] sm:text-5xl">
              After-hours emergencies, handled before anyone wakes unnecessarily.
            </h1>
            <p className="m-0 max-w-xl text-base leading-relaxed text-[var(--ink-muted)] sm:text-lg">
              Nora answers resident calls over Twilio Voice, verifies life-safety rules, gets an ETA from the right
              on-call technician, and calls the resident back.
            </p>
            <div className="flex flex-wrap items-center gap-4 pt-1">
              <Link
                href="/desk?start=1"
                className="inline-flex h-11 items-center gap-2 rounded-lg bg-[var(--accent)] px-6 text-sm font-semibold text-[var(--accent-ink)] no-underline hover:bg-[var(--accent-hover)]"
              >
                <span>Start interactive demo</span>
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
              <Link
                href="/desk?stage=live"
                className="inline-flex h-11 items-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-4 text-sm font-medium text-[var(--ink)] no-underline hover:bg-[var(--surface-hover)]"
              >
                <KeyRound size={14} aria-hidden="true" />
                <span>Have a judge code? Go to Live Call</span>
              </Link>
            </div>
          </div>

          <section
            aria-label="Nightjar call handoff preview"
            className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-xs"
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between text-xs font-medium text-[var(--ink-muted)]">
                <span>Harborview Lofts · 214 Pine St</span>
                <span className="num text-[var(--accent)]">Live Voice Flow</span>
              </div>

              <div className="grid grid-cols-1 items-center gap-4 sm:grid-cols-[1fr_auto_1fr]">
                <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--canvas)] p-3.5 text-center">
                  <p className="m-0 text-xs font-semibold text-[var(--ink-muted)]">Resident · Unit 3B</p>
                  <div className="my-3 flex justify-center">
                    <LiveVoiceOrb state="speaking" size="sm" label="Nora AI" />
                  </div>
                  <p className="m-0 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-left text-xs leading-snug text-[var(--ink)]">
                    “Ceiling leak right by the light fixture.”
                  </p>
                </div>

                <div className="flex justify-center">
                  <ArrowRight size={16} className="rotate-90 text-[var(--accent)] sm:rotate-0" aria-hidden="true" />
                </div>

                <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--canvas)] p-3.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-[var(--ink-muted)]">
                    <span>Technician · Jordan</span>
                    <PhoneIncoming size={13} className="text-[var(--accent)]" aria-hidden="true" />
                  </div>
                  <div className="mt-3 space-y-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3">
                    <p className="m-0 text-xs font-semibold text-[var(--ink)]">P1 · Electrical leak hazard</p>
                    <p className="m-0 text-xs text-[var(--ink-muted)]">Accepts on keypad · 27 min</p>
                    <span className="num inline-flex items-center gap-1 rounded border border-[var(--emerald-border)] bg-[var(--emerald-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--emerald)]">
                      <Check size={12} aria-hidden="true" />
                      Callback sent
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </section>

        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-6 text-xs text-[var(--ink-muted)]">
          <span>Harborview Lofts demo property. For real emergencies in the US, call 911.</span>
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
