'use client'

import { useSyncExternalStore } from 'react'

// The class on <html> is the only copy of the theme, set before first paint by /theme-init.js.
const listeners = new Set<() => void>()
const read = () => document.documentElement.classList.contains('dark')
const subscribe = (f: () => void) => {
  listeners.add(f)
  return () => void listeners.delete(f)
}
export const useDark = () => useSyncExternalStore(subscribe, read, () => true)

export function toggleTheme() {
  const dark = !read()
  document.documentElement.classList.toggle('dark', dark)
  localStorage.setItem('nightjar-theme', dark ? 'dark' : 'light')
  for (const f of listeners) f()
}
