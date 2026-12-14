'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Moon, Sun } from 'lucide-react'

export function useTheme() {
  const [theme, setTheme] = useState<'light' | 'dark'>('light')

  useEffect(() => {
    setTheme(document.documentElement.classList.contains('dark') ? 'dark' : 'light')
  }, [])

  const toggle = () => {
    setTheme((prev) => {
      const next = prev === 'light' ? 'dark' : 'light'
      document.documentElement.classList.toggle('dark', next === 'dark')
      localStorage.setItem('nightjar-theme', next)
      return next
    })
  }

  return { theme, toggle }
}

export function PublicHeader({
  signedIn,
  userName,
  showRolesLink = true,
}: {
  signedIn?: boolean
  userName?: string | null
  showRolesLink?: boolean
}) {
  const { theme, toggle } = useTheme()

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--surface)]">
      <div className="mx-auto flex h-14 max-w-[1280px] items-center justify-between gap-3 px-4 sm:px-6">
        <Link
          href="/"
          className="flex items-center gap-2 text-base font-bold tracking-tight text-[var(--ink)] no-underline"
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

        <nav aria-label="Primary" className="flex items-center gap-2 sm:gap-5">
          <Link
            href="/how-it-works"
            className="px-1.5 py-1 text-sm font-medium text-[var(--ink-muted)] no-underline hover:text-[var(--ink)]"
          >
            How it works
          </Link>
          {showRolesLink && (
            <Link
              href="/#demo-roles"
              className="hidden px-1.5 py-1 text-sm font-medium text-[var(--ink-muted)] no-underline hover:text-[var(--ink)] sm:inline-block"
            >
              Demo roles
            </Link>
          )}
          <button
            type="button"
            onClick={toggle}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            aria-pressed={theme === 'dark'}
            title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
            className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface)] text-[var(--ink-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
          >
            {theme === 'dark' ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
          </button>
          <Link
            href={signedIn ? '/desk' : '/sign-in'}
            className="inline-flex h-9 items-center rounded-md bg-[var(--accent)] px-3.5 text-sm font-semibold text-[var(--accent-ink)] no-underline hover:bg-[var(--accent-hover)]"
          >
            {signedIn ? (userName ? 'Open desk' : 'Open workspace') : 'Sign in'}
          </Link>
        </nav>
      </div>
    </header>
  )
}
