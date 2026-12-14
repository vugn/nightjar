'use client'

import Link from 'next/link'
import { ArrowRight, Check, Flame, Phone, PhoneIncoming, ShieldAlert, Wrench } from 'lucide-react'
import { LiveVoiceOrb } from './LiveVoiceOrb.tsx'
import { PublicHeader } from './PublicHeader.tsx'

const LANDING_SCENARIOS = [
  {
    id: 'leak',
    badge: 'P1 · R06 + R07',
    title: 'Ceiling leak near outlet',
    summary: 'Safety warning delivered first, backup tech rings and enters 27 min ETA, then Nora calls Maya back.',
    tone: 'amber',
  },
  {
    id: 'gas',
    badge: 'P0 · Safety Hold',
    title: 'Hallway gas odor',
    summary: 'Immediate 911 evacuation script ends intake. Dispatch stays locked so zero contractors enter danger.',
    tone: 'crimson',
  },
  {
    id: 'routine',
    badge: 'P3 · Morning Queue',
    title: 'Dishwasher not draining',
    summary: 'Confirmed dry floor defers the request to 8 AM maintenance. Nobody on call is woken tonight.',
    tone: 'neutral',
  },
  {
    id: 'spanish',
    badge: 'ES · Escalation',
    title: 'Spanish intake + decline',
    summary: 'Nora conducts triage in Spanish. If Jordan declines, Manager Dana Reed approves Acme Plumbing.',
    tone: 'emerald',
  },
] as const

export function LandingView() {
  return (
    <div className="min-h-screen bg-[var(--canvas)] text-[var(--ink)]">
      <PublicHeader />

      <main className="mx-auto max-w-[1280px] space-y-16 px-4 py-10 sm:px-6 sm:py-14">
        {/* Hero */}
        <section className="grid grid-cols-1 items-center gap-10 lg:grid-cols-[1.1fr_0.95fr]">
          <div className="space-y-5">
            <h1 className="m-0 font-display text-3xl font-bold leading-tight tracking-tight text-[var(--ink)] sm:text-5xl">
              Every 2 AM emergency, triaged and dispatched before anyone wakes unnecessarily.
            </h1>
            <p className="m-0 max-w-xl text-base leading-relaxed text-[var(--ink-muted)] sm:text-lg">
              Nora answers after-hours apartment calls over Twilio Voice, enforces deterministic safety rules, rings
              on-call technicians until one confirms an ETA, and calls the resident back with live status.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                href="/desk"
                className="inline-flex h-11 items-center gap-2 rounded-md bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-ink)] no-underline hover:bg-[var(--accent-hover)]"
              >
                <span>Launch Live Stage</span>
                <ArrowRight size={15} aria-hidden="true" />
              </Link>
              <Link
                href="/how-it-works"
                className="inline-flex h-11 items-center rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-5 text-sm font-semibold text-[var(--ink)] no-underline hover:bg-[var(--surface-hover)]"
              >
                Read how it works
              </Link>
            </div>
          </div>

          <section
            aria-label="Live triage handoff preview"
            className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-xs"
          >
            <div className="mb-4 flex items-center justify-between border-b border-[var(--border)] pb-3">
              <h2 className="m-0 text-sm font-semibold text-[var(--ink)]">Live Triage Handoff</h2>
              <span className="num text-xs text-[var(--ink-muted)]">Maple Court · 42 Elm St</span>
            </div>

            <div className="grid grid-cols-1 items-center gap-4 sm:grid-cols-[1fr_auto_1fr]">
              <div className="rounded-2xl border-2 border-[var(--border-strong)] bg-[var(--canvas)] p-3.5 text-center">
                <p className="m-0 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                  Resident · Unit 3B
                </p>
                <div className="my-3 flex justify-center">
                  <LiveVoiceOrb state="speaking" size="sm" label="02:14 · Nora AI" />
                </div>
                <p className="m-0 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-left text-xs leading-snug text-[var(--ink)]">
                  “Water coming through the ceiling by a light.”
                </p>
              </div>

              <div className="flex flex-row items-center justify-center gap-2 sm:flex-col">
                <span className="num rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-bold text-[var(--accent)]">
                  P1 · R06 + R07
                </span>
                <ArrowRight size={14} className="hidden text-[var(--accent)] sm:block" aria-hidden="true" />
              </div>

              <div className="rounded-2xl border-2 border-[var(--border-strong)] bg-[var(--canvas)] p-3.5">
                <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--ink-muted)]">
                  <span>Technician · Jordan Lee</span>
                  <PhoneIncoming size={13} className="text-[var(--accent)]" aria-hidden="true" />
                </div>
                <div className="mt-3 space-y-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3">
                  <p className="m-0 text-xs font-semibold text-[var(--ink)]">Incoming job offer</p>
                  <p className="m-0 text-[11px] text-[var(--ink-muted)]">Unit 3B Ceiling leak · Water active</p>
                  <span className="num inline-flex items-center gap-1 rounded border border-[var(--emerald-border)] bg-[var(--emerald-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--emerald)]">
                    <Check size={11} aria-hidden="true" />
                    27 min ETA · Confirmed
                  </span>
                </div>
              </div>
            </div>
          </section>
        </section>

        {/* Two sides of one night call */}
        <section className="space-y-5">
          <div>
            <h2 className="m-0 font-display text-2xl font-bold tracking-tight text-[var(--ink)]">
              Two sides of one night call
            </h2>
            <p className="m-0 mt-1 text-sm text-[var(--ink-muted)]">
              One workspace lets you play both sides live in real time or connect a real Twilio Voice call.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Resident side */}
            <article className="flex flex-col justify-between rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
              <div>
                <div className="mb-4 flex items-center justify-between border-b border-[var(--border)] pb-3">
                  <h3 className="m-0 text-sm font-semibold text-[var(--ink)]">As Resident (Maya Lin · Unit 3B)</h3>
                  <span className="num text-xs text-[var(--ink-muted)]">Left Phone</span>
                </div>
                <ol className="m-0 list-none space-y-3 p-0 text-sm">
                  <li className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
                    <span className="num block text-xs font-semibold text-[var(--ink-muted)]">
                      02:14 · Nora · Voice AI
                    </span>
                    <p className="m-0 mt-1 text-[var(--ink)]">
                      “Maple Court demo. I’m Nora, an AI assistant. What’s going on?”
                    </p>
                  </li>
                  <li className="rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] p-3">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--accent)]">
                      <ShieldAlert size={13} aria-hidden="true" />
                      Safety guidance first (Rule R06)
                    </span>
                    <p className="m-0 mt-1 text-[var(--ink)]">
                      Stay away from water and electrical equipment. Do not touch switches or plugs near the leak.
                    </p>
                  </li>
                  <li className="rounded-lg border border-[var(--emerald-border)] bg-[var(--emerald-soft)] p-3">
                    <span className="block text-xs font-semibold text-[var(--emerald)]">
                      ETA Callback · Confirmed
                    </span>
                    <p className="m-0 mt-1 text-[var(--ink)]">
                      Nora calls Maya back once Jordan confirms: estimated arrival in 27 minutes.
                    </p>
                  </li>
                </ol>
              </div>
              <div className="mt-5 pt-2">
                <Link
                  href="/desk?case=leak"
                  className="inline-flex h-10 items-center gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-4 text-xs font-semibold text-[var(--ink)] no-underline hover:bg-[var(--surface-hover)]"
                >
                  <span>Try Resident flow</span>
                  <ArrowRight size={13} aria-hidden="true" />
                </Link>
              </div>
            </article>

            {/* Technician side */}
            <article className="flex flex-col justify-between rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
              <div>
                <div className="mb-4 flex items-center justify-between border-b border-[var(--border)] pb-3">
                  <h3 className="m-0 text-sm font-semibold text-[var(--ink)]">As Technician (Jordan Lee · Backup)</h3>
                  <span className="num text-xs text-[var(--ink-muted)]">Right Phone</span>
                </div>
                <div className="space-y-3 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-4">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--accent)]">
                      <Phone size={13} aria-hidden="true" />
                      Incoming job offer · 45s decision window
                    </span>
                    <span className="num rounded border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--accent)]">
                      P1
                    </span>
                  </div>
                  <p className="m-0 text-sm font-semibold text-[var(--ink)]">
                    Water leak at 42 Elm Street, unit 3B. Water near electricity.
                  </p>
                  <p className="m-0 text-xs text-[var(--ink-muted)]">
                    Answer the ringing phone, press 1 on the keypad to accept, enter ETA minutes followed by #, or press
                    2 to decline and escalate to the manager.
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {['15 min', '20 min', '27 min', '35 min'].map((chip) => (
                      <span
                        key={chip}
                        className={
                          'num rounded border px-2.5 py-1 text-xs font-semibold ' +
                          (chip === '27 min'
                            ? 'border-[var(--emerald-border)] bg-[var(--emerald-soft)] text-[var(--emerald)]'
                            : 'border-[var(--border)] bg-[var(--surface)] text-[var(--ink-muted)]')
                        }
                      >
                        {chip}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
              <div className="mt-5 pt-2">
                <Link
                  href="/desk?demo=tech"
                  className="inline-flex h-10 items-center gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-4 text-xs font-semibold text-[var(--ink)] no-underline hover:bg-[var(--surface-hover)]"
                >
                  <span>Jump to Technician offer</span>
                  <ArrowRight size={13} aria-hidden="true" />
                </Link>
              </div>
            </article>
          </div>
        </section>

        {/* Four Testable Scenarios */}
        <section id="scenarios" className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 className="m-0 font-display text-2xl font-bold tracking-tight text-[var(--ink)]">
                Four night scenarios ready to test
              </h2>
              <p className="m-0 mt-1 text-sm text-[var(--ink-muted)]">
                Launch any scenario straight into the dual-phone stage. Paid Twilio Voice and phone calling are unlocked
                inside the stage with a private judge passcode.
              </p>
            </div>
            <Link href="/desk" className="text-sm font-semibold text-[var(--accent)] no-underline hover:underline">
              Open Live Stage
            </Link>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {LANDING_SCENARIOS.map((sc) => {
              const Icon = sc.id === 'gas' ? Flame : sc.id === 'routine' ? Wrench : PhoneIncoming
              const badgeCls =
                sc.tone === 'crimson'
                  ? 'border-[var(--crimson-border)] bg-[var(--crimson-soft)] text-[var(--crimson)]'
                  : sc.tone === 'emerald'
                    ? 'border-[var(--emerald-border)] bg-[var(--emerald-soft)] text-[var(--emerald)]'
                    : sc.tone === 'amber'
                      ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--border-strong)] bg-[var(--slate-pill)] text-[var(--ink)]'
              return (
                <div
                  key={sc.id}
                  className="flex flex-col justify-between rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className={'num rounded border px-2 py-0.5 text-[11px] font-bold ' + badgeCls}>
                        {sc.badge}
                      </span>
                      <Icon size={15} className="text-[var(--ink-muted)]" aria-hidden="true" />
                    </div>
                    <h3 className="m-0 text-base font-semibold text-[var(--ink)]">{sc.title}</h3>
                    <p className="m-0 text-sm leading-relaxed text-[var(--ink-muted)]">{sc.summary}</p>
                  </div>
                  <Link
                    href={'/desk?case=' + sc.id}
                    className="mt-4 inline-flex h-10 items-center justify-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 text-xs font-semibold text-[var(--ink)] no-underline hover:bg-[var(--surface-hover)]"
                  >
                    <span>Test this scenario</span>
                    <ArrowRight size={13} aria-hidden="true" />
                  </Link>
                </div>
              )
            })}
          </div>
        </section>

        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-6 text-xs text-[var(--ink-faint)]">
          <span>Fictional demonstration at Maple Court · 42 Elm Street. For emergencies in the US, call 911.</span>
          <div className="flex items-center gap-4">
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
