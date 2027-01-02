'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useRef } from 'react'
import { toggleTheme, useDark } from '../lib/theme.ts'
import { CloseIcon, Mark, MenuIcon, MoonIcon, SunIcon } from './Icons.tsx'

const pages = [
  ['/desk', 'Live call'],
  ['/tickets', 'Records'],
  ['/roster', 'Team'],
  ['/how-it-works', 'How it works'],
] as const

export function ThemeButton() {
  const dark = useDark()
  return (
    <button
      type="button"
      className="round theme"
      onClick={toggleTheme}
      aria-label={'Switch to ' + (dark ? 'light' : 'dark') + ' theme'}
      title={dark ? 'Skip to morning' : 'Back to 2 AM'}
    >
      {dark ? <SunIcon /> : <MoonIcon />}
    </button>
  )
}

export function Header() {
  const path = usePathname()
  const menu = useRef<HTMLDivElement>(null)
  // A technician's phone has one job, so it gets no navigation.
  if (path.startsWith('/join')) return null
  const links = pages.map(([href, label]) => (
    <Link
      key={href}
      href={href}
      aria-current={path === href ? 'page' : undefined}
      onClick={() => menu.current?.hidePopover()}
    >
      {label}
    </Link>
  ))
  return (
    <header className="top" data-stay={path !== '/'}>
      <Link
        href="/"
        aria-label="Nightjar home"
        className="gap-2.5 text-[1.2rem] font-[720] tracking-[-0.02em]"
      >
        <Mark />
        Nightjar
      </Link>
      <nav aria-label="Pages" className="hidden md:flex">
        {links}
      </nav>
      <div className="ml-auto flex wide:ml-0">
        <ThemeButton />
        <button type="button" className="round md:hidden" popoverTarget="menu" aria-label="Open menu">
          <MenuIcon />
        </button>
      </div>
      <div id="menu" ref={menu} popover="auto">
        <div className="flex justify-end">
          <button
            type="button"
            className="round"
            popoverTarget="menu"
            popoverTargetAction="hide"
            aria-label="Close menu"
          >
            <CloseIcon />
          </button>
        </div>
        <nav aria-label="Menu">{links}</nav>
      </div>
    </header>
  )
}
