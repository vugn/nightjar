'use client'

import { usePathname, useRouter } from 'next/navigation'
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { Snapshot } from '../../../../packages/core/snapshot.ts'
import { request, type Send, type Session } from '../lib/client-api.ts'
import { useDevice } from '../lib/useDevice.ts'
import { usePhone } from './Phone.tsx'

type Desk = {
  session: Session | null
  loadError: string
  selectedId: string | undefined
  selectTicket: (id?: string) => void
  busy: boolean
  warning: string
  connection: string
  /** The resident's own call, when it is made from this browser. */
  phone: ReturnType<typeof usePhone>
  /** The technician this screen plays, if any. */
  seat: ReturnType<typeof useDevice>
  play: (staff: string) => Promise<void>
  free: (staff: string) => Promise<void>
  send: Send
  refreshSession: () => Promise<void>
  /** Erases the calls of this session and keeps everyone's role. */
  startOver: () => Promise<boolean>
  clearSession: () => Promise<void>
}

const DeskContext = createContext<Desk | null>(null)

export function useDesk() {
  const ctx = useContext(DeskContext)
  if (!ctx) throw Error('DeskProvider missing')
  return ctx
}

const needsSession = /^\/(desk|tickets|roster)/

export function DeskProvider({ children }: { children: ReactNode }) {
  const router = useRouter()
  const working = needsSession.test(usePathname())
  const [session, setSession] = useState<Session | null>(null)
  const [loadError, setLoadError] = useState('')
  const [selectedId, setSelectedId] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [warning, setWarning] = useState('')
  const [connection, setConnection] = useState('')
  const phone = usePhone(
    session?.data.calls.findLast((c) => c.ended === null && c.provider !== 'device')?.leg,
  )
  const seat = useDevice({ mic: false })
  const lastVoice = useRef<string | undefined>(undefined)
  const linked = useRef(false)
  const selectSeq = useRef(0)
  const loading = useRef<Promise<void>>(undefined)

  const refreshSession = useCallback(() => {
    // One request at a time: two without a cookie would open two sessions.
    loading.current ??= request<Session>('session')
      .then(
        (s) => {
          lastVoice.current = s.data.tickets.find((t) => t.channel === 'voice')?.id
          linked.current = s.data.linked
          setSelectedId((id) => id ?? sessionStorage.getItem('selected') ?? s.data.tickets[0]?.id)
          setSession(s)
          setLoadError('')
        },
        // Only errors the server explains have a message worth showing.
        (err: Error) =>
          setLoadError(
            err.name === 'Error' ? err.message : 'Your session is safe. Check your connection and try again.',
          ),
      )
      .finally(() => {
        loading.current = undefined
      })
    return loading.current
  }, [])

  const ready = !!session
  useEffect(() => {
    if (working && !ready) void refreshSession()
  }, [working, ready, refreshSession])

  useEffect(() => {
    if (!ready) return
    const source = new EventSource('/api/events')
    source.onopen = () => setConnection('')
    source.onerror = () => setConnection('Updates paused. Reconnecting...')
    source.onmessage = (message) => {
      const { data, callbacks } = JSON.parse(message.data) as { data: Snapshot; callbacks: boolean }
      setSession((prev) => prev && { ...prev, data, config: { ...prev.config, callbacks } })
      // A call that reaches this screen always comes to the front.
      if (data.linked && (!linked.current || data.intake)) {
        linked.current = true
        router.push('/desk')
      }
      const newest = data.tickets.find((t) => t.channel === 'voice')
      if (newest && newest.id !== lastVoice.current) {
        lastVoice.current = newest.id
        setSelectedId(newest.id)
        router.push('/desk')
      }
    }
    return () => source.close()
  }, [ready, router])

  useEffect(() => {
    if (selectedId) sessionStorage.setItem('selected', selectedId)
  }, [selectedId])

  const attempt = useCallback(async <T,>(work: () => Promise<T>) => {
    setBusy(true)
    setWarning('')
    try {
      return await work()
    } catch (err) {
      setWarning((err as Error).message)
      throw err
    } finally {
      setBusy(false)
    }
  }, [])

  const send: Send = useCallback(
    (action) =>
      attempt(async () => {
        const seq = selectSeq.current
        const result = await request<Awaited<ReturnType<Send>>>('command', 'POST', action)
        setSession((prev) => prev && { ...prev, data: result.data })
        if (result.id && selectSeq.current === seq) setSelectedId(result.id)
        return result
      }),
    [attempt],
  )

  const selectTicket = useCallback((id?: string) => {
    selectSeq.current += 1
    setWarning('')
    setSelectedId(id)
  }, [])

  const play = async (staff: string) => {
    await attempt(async () =>
      seat.start((await request<{ key: string }>('devices', 'POST', { staff })).key),
    ).catch(() => {})
  }
  const free = async (staff: string) => {
    if (seat.view?.staff.id === staff) seat.stop()
    await attempt(() => request('devices?staff=' + staff, 'DELETE')).catch(() => {})
  }

  const startOver = async () => {
    try {
      await attempt(() => request('session?keep=team', 'DELETE'))
      sessionStorage.removeItem('selected')
      phone.close()
      setSelectedId(undefined)
      // Reloading the session also reopens the event stream on the new one.
      setSession(null)
      await refreshSession()
      return true
    } catch {
      return false
    }
  }

  const clearSession = async () => {
    await attempt(async () => {
      await request('session', 'DELETE')
      sessionStorage.removeItem('selected')
      seat.stop()
      phone.close()
      location.reload()
    }).catch(() => {})
  }

  return (
    <DeskContext.Provider
      value={{
        session,
        loadError,
        selectedId,
        selectTicket,
        busy,
        warning,
        connection,
        phone,
        seat,
        play,
        free,
        send,
        refreshSession,
        startOver,
        clearSession,
      }}
    >
      {children}
    </DeskContext.Provider>
  )
}
