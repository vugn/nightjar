'use client'

import Link from 'next/link'
import type { ReactNode } from 'react'
import { Moon, Sun } from 'lucide-react'

export const iconButton =
  'inline-flex h-9 w-9 items-center justify-center rounded-full text-[var(--ink-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]'
export const textButton =
  'inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-[var(--ink-muted)] no-underline hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]'

export function StageHeader({
  theme,
  toggleTheme,
  children,
}: {
  theme: 'light' | 'dark'
  toggleTheme: () => void
  children?: ReactNode
}) {
  return (
    <header className="sticky top-0 z-30">
      <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-2 px-3 sm:px-6">
        <Link
          href="/"
          className="flex shrink-0 items-center gap-2 text-base font-bold tracking-tight text-[var(--ink)] no-underline"
        >
          <svg className="h-6 w-7 text-[var(--accent)]" viewBox="0 0 60 50" fill="currentColor" aria-hidden="true">
            <path d="M0 31 26 22 12 4Q30 8 36 13L43 20Q49 16 54 22L60 24 53 25Q45 39 12 46L29 32 19 30Z" />
          </svg>
          <span>Nightjar</span>
        </Link>
        <nav aria-label="Stage controls" className="flex shrink-0 items-center gap-1">
          {children}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            aria-pressed={theme === 'dark'}
            className={iconButton}
          >
            {theme === 'dark' ? <Sun size={15} aria-hidden="true" /> : <Moon size={15} aria-hidden="true" />}
          </button>
        </nav>
      </div>
    </header>
  )
}
