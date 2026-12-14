'use client'

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import type { Snapshot } from '../../../../packages/core/snapshot.ts'
import type { Example } from '../../../../packages/simulator/scenarios.ts'
import { authClient } from '../lib/auth-client.ts'
import { hush, request, say, type Chat, type Config, type Send, type Session } from '../lib/client-api.ts'
import { usePhone } from './Phone.tsx'
import { CallDialog } from './CallDialog.tsx'

type Theme = 'light' | 'dark'
export type DeskTab = 'stage' | 'switchboard'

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
  deskTab: DeskTab
  setDeskTab: (tab: DeskTab) => void
  busy: boolean
  warning: string
  setWarning: (msg: string) => void
  connection: string
  chats: Record<string, Chat[]>
  onCall: boolean
  phone: ReturnType<typeof usePhone>
  send: Send
  refreshSession: () => Promise<void>
  reseedSession: () => Promise<void>
  signOut: () => Promise<void>
  openCallDialog: () => void
  clearSession: () => Promise<void>
  replayNonce: number
  triggerReplay: () => void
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
  const [deskTab, setDeskTab] = useState<DeskTab>('stage')
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [chats, setChats] = useState<Record<string, Chat[]>>({})
  const [warning, setWarning] = useState('')
  const [connection, setConnection] = useState('')
  const [replayNonce, setReplayNonce] = useState(0)

  const data = session?.data
  const phone = usePhone(data?.calls.findLast((c) => c.ended === null)?.leg)
  const lastVoice = useRef<string | undefined>(undefined)
  const linked = useRef(false)

  useEffect(() => {
    const isDark = document.documentElement.classList.contains('dark')
    setTheme(isDark ? 'dark' : 'light')
    const saved = sessionStorage.getItem('selected')
    if (saved) setSelectedId(saved)
  }, [])

  const loadSession = useCallback(async () => {
    try {
      const res = await fetch('/api/session', { cache: 'no-store' })
      if (res.status === 401) {
        window.location.assign('/sign-in')
        return
      }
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
        setOpen(false)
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
    setBusy(true)
    setWarning('')
    try {
      const result = await request<Awaited<ReturnType<Send>>>('command', 'POST', action)
      setSession((prev) => (prev ? { ...prev, data: result.data } : prev))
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
      hush()
      setWarning('')
      setOpen(false)
      setSelectedId(id)
      if (id !== undefined) {
        setDeskTab('switchboard')
        router.push('/desk')
        window.scrollTo(0, 0)
      }
    },
    [router],
  )

  const openCallDialog = useCallback(() => {
    if (onCall) {
      setWarning('Finish the current call first.')
      return
    }
    hush()
    setWarning('')
    setOpen(true)
  }, [onCall])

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

  const reseedSession = useCallback(async () => {
    setBusy(true)
    try {
      const next = await request<Session>('session', 'POST', { action: 'reseed' })
      setSession(next)
      if (next.data.tickets[0]) setSelectedId(next.data.tickets[0].id)
    } catch (err) {
      setWarning((err as Error).message)
    } finally {
      setBusy(false)
    }
  }, [])

  const signOut = useCallback(async () => {
    hush()
    phone.close()
    sessionStorage.removeItem('selected')
    await authClient.signOut()
    window.location.assign('/sign-in')
  }, [phone])

  const triggerReplay = useCallback(() => setReplayNonce((n) => n + 1), [])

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
        deskTab,
        setDeskTab,
        busy,
        warning,
        setWarning,
        connection,
        chats,
        onCall,
        phone,
        send,
        refreshSession: loadSession,
        reseedSession,
        signOut,
        openCallDialog,
        clearSession,
        replayNonce,
        triggerReplay,
      }}
    >
      {children}
      {open && session && (
        <CallDialog
          config={session.config as Config}
          theme={theme}
          linked={session.data.linked}
          priorVoice={session.data.tickets.some((t) => t.channel === 'voice')}
          send={send}
          close={() => setOpen(false)}
          sound={sound}
          techDemo={() => {
            void send({ kind: 'demo', scenario: 'leak', guided: true })
              .then((result) => selectTicket(result.id!))
              .catch(() => setOpen(false))
          }}
          startLive={(token, tech, role) => {
            setOpen(false)
            router.push('/desk')
            void phone.start(token, tech, role)
          }}
          complete={(value, lines) => {
            setChats((prev) => ({ ...prev, [value]: lines }))
            selectTicket(value)
            if (sound)
              setTimeout(
                () => say(lines.at(-1)!.text, lines.at(-1)?.text.includes('Llame') ? 'es' : 'en'),
                100,
              )
          }}
        />
      )}
    </DeskContext.Provider>
  )
}
