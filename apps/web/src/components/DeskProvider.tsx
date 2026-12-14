'use client'

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import type { Snapshot } from '../../../../packages/core/snapshot.ts'
import type { Example } from '../../../../packages/simulator/scenarios.ts'
import { hush, request, type Send, type Session } from '../lib/client-api.ts'
import { usePhone } from './Phone.tsx'

type Theme = 'light' | 'dark'

type DeskContextValue = {
  session: Session | null
  loadError: boolean
  theme: Theme
  toggleTheme: () => void
  sound: boolean
  setSound: (next: boolean) => void
  name: Example
  setName: (next: Example) => void
  selectedId: string | undefined
  selectTicket: (id?: string) => void
  busy: boolean
  warning: string
  setWarning: (msg: string) => void
  connection: string
  onCall: boolean
  phone: ReturnType<typeof usePhone>
  send: Send
  refreshSession: () => Promise<void>
  clearSession: () => Promise<void>
  unlockJudge: (code: string) => Promise<void>
  lockJudge: () => Promise<void>
}

const DeskContext = createContext<DeskContextValue | null>(null)

export function useDesk() {
  const ctx = useContext(DeskContext)
  if (!ctx) throw Error('DeskProvider missing')
  return ctx
}

export function DeskProvider({ children }: { children: ReactNode }) {
  const router = useRouter()
  const [session, setSession] = useState<Session | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [theme, setTheme] = useState<Theme>('light')
  const [sound, setSound] = useState(false)
  const [name, setName] = useState<Example>('leak')
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [warning, setWarning] = useState('')
  const [connection, setConnection] = useState('')

  const data = session?.data
  const phone = usePhone(data?.calls.findLast((c) => c.ended === null)?.leg)
  const lastVoice = useRef<string | undefined>(undefined)
  const linked = useRef(false)
  const selectSeq = useRef(0)

  useEffect(() => {
    const isDark = document.documentElement.classList.contains('dark')
    setTheme(isDark ? 'dark' : 'light')
    const saved = sessionStorage.getItem('selected')
    if (saved) setSelectedId(saved)
  }, [])

  const loadSession = useCallback(async () => {
    try {
      const res = await fetch('/api/session', { cache: 'no-store' })
      if (!res.ok) throw Error('Session unavailable')
      const s = (await res.json()) as Session
      lastVoice.current = s.data.tickets.find((t) => t.channel === 'voice')?.id
      linked.current = s.data.linked
      if (!sessionStorage.getItem('selected') && s.data.tickets[0]) {
        setSelectedId(s.data.tickets[0].id)
      }
      setSession(s)
      setLoadError(false)
    } catch {
      setLoadError(true)
    }
  }, [])

  useEffect(() => {
    void loadSession()
  }, [loadSession])

  const hasSession = !!session
  useEffect(() => {
    if (!hasSession) return
    const source = new EventSource('/api/events')
    source.onopen = () => setConnection('')
    source.onerror = () => setConnection('Updates paused. Reconnecting...')
    source.onmessage = (message) => {
      const update = JSON.parse(message.data) as { data: Snapshot; callbacks: boolean }
      setSession((prev) =>
        prev
          ? {
              ...prev,
              data: update.data,
              config: { ...prev.config, callbacks: update.callbacks },
            }
          : prev,
      )
      if (update.data.linked && (!linked.current || update.data.intake)) {
        linked.current = true
        router.push('/desk')
      }
      const newest = update.data.tickets.find((t) => t.channel === 'voice')
      if (newest && newest.id !== lastVoice.current) {
        lastVoice.current = newest.id
        setSelectedId(newest.id)
        router.push('/desk')
      }
    }
    return () => source.close()
  }, [hasSession, router])

  useEffect(() => {
    if (selectedId) sessionStorage.setItem('selected', selectedId)
    else sessionStorage.removeItem('selected')
  }, [selectedId])

  const onCall = !!data?.intake || ['connecting', 'active', 'ringing'].includes(phone.phase)
  useEffect(() => {
    if (onCall) hush()
  }, [onCall])

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: Theme = prev === 'light' ? 'dark' : 'light'
      document.documentElement.classList.toggle('dark', next === 'dark')
      localStorage.setItem('nightjar-theme', next)
      return next
    })
  }, [])

  const send: Send = useCallback(async (action) => {
    const seq = selectSeq.current
    setBusy(true)
    setWarning('')
    try {
      const result = await request<Awaited<ReturnType<Send>>>('command', 'POST', action)
      setSession((prev) => (prev ? { ...prev, data: result.data } : prev))
      if (result.id && selectSeq.current === seq) setSelectedId(result.id)
      return result
    } catch (err) {
      setWarning((err as Error).message)
      throw err
    } finally {
      setBusy(false)
    }
  }, [])

  const selectTicket = useCallback(
    (id?: string) => {
      selectSeq.current += 1
      hush()
      setWarning('')
      setSelectedId(id)
      if (id !== undefined) {
        router.push('/desk?ticket=' + id)
        window.scrollTo(0, 0)
      }
    },
    [router],
  )

  const clearSession = useCallback(async () => {
    try {
      await request('session', 'DELETE')
      sessionStorage.removeItem('selected')
      phone.close()
      location.reload()
    } catch (err) {
      setWarning((err as Error).message)
    }
  }, [phone])

  const unlockJudge = useCallback(
    async (code: string) => {
      setBusy(true)
      setWarning('')
      try {
        await request<{ unlocked: boolean }>('access', 'POST', { code })
        await loadSession()
      } finally {
        setBusy(false)
      }
    },
    [loadSession],
  )

  const lockJudge = useCallback(async () => {
    setBusy(true)
    try {
      await request<{ unlocked: boolean }>('access', 'DELETE')
      phone.close()
      await loadSession()
    } finally {
      setBusy(false)
    }
  }, [loadSession, phone])

  return (
    <DeskContext.Provider
      value={{
        session,
        loadError,
        theme,
        toggleTheme,
        sound,
        setSound,
        name,
        setName,
        selectedId,
        selectTicket,
        busy,
        warning,
        setWarning,
        connection,
        onCall,
        phone,
        send,
        refreshSession: loadSession,
        clearSession,
        unlockJudge,
        lockJudge,
      }}
    >
      {children}
    </DeskContext.Provider>
  )
}
