'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Moon, Sun, Volume2, VolumeX } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { hush, say } from '../lib/client-api.ts'
import { useDesk } from './DeskProvider.tsx'

const navItems = [
  { href: '/desk', label: 'Live Stage' },
  { href: '/tickets', label: 'Ticket log' },
  { href: '/roster', label: 'Roster' },
  { href: '/how-it-works', label: 'How it works' },
] as const

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const {
    session,
    loadError,
    theme,
    toggleTheme,
    sound,
    setSound,
    onCall,
    phone,
    connection,
    warning,
    setWarning,
    name,
  } = useDesk()
  const [speechCapable, setSpeechCapable] = useState(false)

  useEffect(() => {
    setSpeechCapable('speechSynthesis' in window)
  }, [])

  if (!session) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[var(--canvas)] px-4 text-center">
        <svg className="h-10 w-10 text-[var(--accent)]" viewBox="0 0 60 50" fill="currentColor" aria-hidden="true">
          <path d="M0 31 26 22 12 4Q30 8 36 13L43 20Q49 16 54 22L60 24 53 25Q45 39 12 46L29 32 19 30Z" />
        </svg>
        {loadError ? (
          <div className="space-y-3">
            <p role="alert" className="m-0 text-sm font-medium text-[var(--ink)]">
              The desk couldn’t connect.
            </p>
            <button
              type="button"
              className="rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]"
              onClick={() => location.reload()}
            >
              Retry
            </button>
          </div>
        ) : (
          <p role="status" className="m-0 text-sm text-[var(--ink-muted)]">
            Opening Live Stage...
          </p>
        )}
      </div>
    )
  }

  const { config } = session
  const modeLabel = config.voice !== 'off' ? 'Twilio Live' : 'Interactive Demo'

  if (pathname === '/desk') {
    return (
      <div className="min-h-dvh bg-[var(--canvas)] text-[var(--ink)]">
        {(phone.error || connection || warning) && (
          <div className="mx-auto max-w-xl px-4 pt-3">
            {phone.error && (
              <p
                role="alert"
                className="mb-2 rounded-lg border border-[var(--crimson-border)] bg-[var(--crimson-soft)] px-4 py-2 text-xs font-medium text-[var(--crimson)]"
              >
                {phone.error}
              </p>
            )}
            {(connection || warning) && (
              <div
                className="offer flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] px-4 py-2 text-xs"
                role="alert"
              >
                <p className="m-0 font-medium text-[var(--ink)]">{connection || warning}</p>
                {connection || warning.includes('expired') ? (
                  <button
                    type="button"
                    className="rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                    onClick={() => location.reload()}
                  >
                    Reload
                  </button>
                ) : (
                  <button
                    type="button"
                    className="rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                    onClick={() => setWarning('')}
                  >
                    Dismiss
                  </button>
                )}
              </div>
            )}
          </div>
        )}
        {children}
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-[var(--canvas)] text-[var(--ink)]">
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--surface)]">
        <div className="mx-auto flex h-14 max-w-[1344px] items-center justify-between gap-2 px-3 sm:gap-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <Link
              href="/"
              className="flex shrink-0 items-center gap-2 text-base font-bold tracking-tight text-[var(--ink)] no-underline"
            >
              <svg
                className="h-6 w-7 text-[var(--accent)]"
                viewBox="0 0 60 50"
                fill="currentColor"
                aria-hidden="true"
              >
                <path d="M0 31 26 22 12 4Q30 8 36 13L43 20Q49 16 54 22L60 24 53 25Q45 39 12 46L29 32 19 30Z" />
              </svg>
              <span>Nightjar</span>
            </Link>
            <span className="hidden truncate rounded border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink)] sm:inline-block">
              {modeLabel}
            </span>
          </div>

          <nav aria-label="Main" className="hidden h-full items-center gap-4 md:flex">
            {navItems.map((item) => {
              const current = pathname === item.href
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={current ? 'page' : undefined}
                  className={
                    'inline-flex h-14 items-center whitespace-nowrap border-b-2 px-1.5 text-sm font-medium no-underline ' +
                    (current
                      ? 'border-[var(--accent)] text-[var(--ink)]'
                      : 'border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]')
                  }
                >
                  {item.label}
                </Link>
              )
            })}
          </nav>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              aria-pressed={theme === 'dark'}
              title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface)] text-[var(--ink-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)] sm:h-9 sm:w-9"
            >
              {theme === 'dark' ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
            </button>
            {speechCapable && (
              <button
                type="button"
                title={sound ? 'Mute voice audio' : 'Enable browser voice audio'}
                aria-pressed={sound}
                aria-label="Demo audio"
                disabled={onCall}
                onClick={() => {
                  if (sound) hush()
                  else {
                    const fallback = session.samples[name]?.events.at(-1)?.text ?? 'Browser voice audio enabled'
                    say(fallback, name === 'spanish' ? 'es' : 'en')
                  }
                  setSound(!sound)
                }}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface)] text-[var(--ink-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)] disabled:opacity-50 sm:h-9 sm:w-9"
              >
                {sound ? <Volume2 size={16} aria-hidden="true" /> : <VolumeX size={16} aria-hidden="true" />}
              </button>
            )}
          </div>
        </div>
        <nav
          aria-label="Mobile sections"
          className="flex items-center justify-around border-t border-[var(--border)] px-3 md:hidden"
        >
          {navItems.map((item) => {
            const current = pathname === item.href
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={current ? 'page' : undefined}
                className={
                  'inline-flex h-10 items-center whitespace-nowrap border-b-2 px-1.5 text-xs font-medium no-underline ' +
                  (current
                    ? 'border-[var(--accent)] text-[var(--ink)]'
                    : 'border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]')
                }
              >
                {item.label}
              </Link>
            )
          })}
        </nav>
      </header>

      <main className="mx-auto max-w-[1344px] px-4 py-6 sm:px-6">
        {phone.bar}
        {phone.error && (
          <p
            role="alert"
            className="mb-4 rounded-lg border border-[var(--crimson-border)] bg-[var(--crimson-soft)] px-4 py-2.5 text-sm font-medium text-[var(--crimson)]"
          >
            {phone.error}
          </p>
        )}
        {(connection || warning) && (
          <div
            className="offer mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] px-4 py-2.5 text-sm"
            role="alert"
          >
            <p className="m-0 font-medium text-[var(--ink)]">{connection || warning}</p>
            {connection || warning.includes('expired') ? (
              <button
                type="button"
                className="rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                onClick={() => location.reload()}
              >
                Reload
              </button>
            ) : (
              <button
                type="button"
                className="rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                onClick={() => setWarning('')}
              >
                Dismiss
              </button>
            )}
          </div>
        )}
        {children}
      </main>
    </div>
  )
}
