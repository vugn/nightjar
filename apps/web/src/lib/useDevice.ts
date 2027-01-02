'use client'

import type { Call, Device as TwilioDevice } from '@twilio/voice-sdk'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { DeviceView } from '../../../../packages/core/devices.ts'
import { ring } from './sound.ts'

export type Sdk = { Device: typeof TwilioDevice }
/** Browser tests replace the SDK with a local stand-in. */
export const voiceSdk = async (): Promise<Sdk> =>
  (window as Window & { __nightjarVoiceSdk?: Sdk }).__nightjarVoiceSdk ?? (await import('@twilio/voice-sdk'))

/** A microphone that hears nothing: enough to answer with the keypad. */
function silence() {
  return new AudioContext().createMediaStreamDestination().stream
}

type Reply = { view: DeviceView; token?: string }
type Action = 'decline' | 'arrived' | 'withdraw'

/**
 * Turns this browser into one technician's phone. It rings when Nora calls that person, and keeps checking in so
 * the dispatcher knows a real phone is there.
 */
export function useDevice({ mic }: { mic: boolean }) {
  const device = useRef<TwilioDevice | null>(null)
  const line = useRef<Call | null>(null)
  const key = useRef('')
  const registered = useRef(false)
  const [view, setView] = useState<DeviceView>()
  const [phase, setPhase] = useState<'off' | 'connecting' | 'ready' | 'ringing' | 'active'>('off')
  const [muted, setMuted] = useState(false)
  const [error, setError] = useState('')

  const stop = useCallback((reason = '') => {
    key.current = ''
    registered.current = false
    const old = device.current
    device.current = null
    line.current = null
    old?.destroy()
    setPhase('off')
    setMuted(false)
    setView(undefined)
    setError(reason)
  }, [])
  useEffect(() => () => stop(), [stop])

  const check = useCallback(
    async (input: { token?: boolean; action?: Action } = {}): Promise<Reply> => {
      const mine = key.current
      const res = await fetch('/api/join/' + mine, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-nightjar': '1' },
        body: JSON.stringify({ ready: registered.current, ...input }),
        signal: AbortSignal.timeout(12000),
      })
      const body = await res.json().catch(() => ({}))
      if (mine !== key.current) throw Error('Stopped')
      if (res.status === 410) stop(body.error)
      if (!res.ok) throw Error(body.error || 'Nightjar is unavailable. Try again.')
      setView(body.view)
      return body
    },
    [stop],
  )

  // Check in often enough to follow a call, and rarely while nothing happens.
  const pace = phase === 'active' || phase === 'ringing' ? 1200 : view?.calling ? 2500 : 8000
  useEffect(() => {
    if (phase === 'off') return
    const timer = setInterval(() => void check().catch(() => {}), pace)
    return () => clearInterval(timer)
  }, [phase, pace, check])

  useEffect(() => (phase === 'ringing' ? ring() : undefined), [phase])

  /** Call from a click: browsers only ring and play audio after one. */
  const start = useCallback(
    async (joinKey: string) => {
      stop()
      key.current = joinKey
      setPhase('connecting')
      try {
        if (mic)
          await navigator.mediaDevices
            ?.getUserMedia({ audio: true })
            .then((s) => {
              for (const t of s.getTracks()) t.stop()
            })
            .catch(() => {})
        const { token } = await check({ token: true })
        const { Device } = await voiceSdk()
        if (key.current !== joinKey) return
        const d = new Device(token!, {
          logLevel: 'error',
          tokenRefreshMs: 60_000,
          getUserMedia: async (wanted: MediaStreamConstraints) =>
            mic ? navigator.mediaDevices.getUserMedia(wanted).catch(silence) : silence(),
        })
        device.current = d
        d.audio?.incoming(false)
        d.on('incoming', (c: Call) => {
          if (device.current !== d || line.current) return c.reject()
          line.current = c
          const over = () => {
            if (line.current !== c) return
            line.current = null
            setMuted(false)
            setPhase('ready')
            void check().catch(() => {})
          }
          c.on('accept', () => line.current === c && setPhase('active'))
          for (const end of ['disconnect', 'cancel', 'reject', 'error']) c.on(end, over)
          setError('')
          setPhase('ringing')
          void check().catch(() => {})
        })
        d.on('unregistered', () => {
          if (device.current === d) registered.current = false
        })
        d.on('registered', () => {
          if (device.current !== d) return
          registered.current = true
          setError('')
        })
        d.on('error', () => {
          if (device.current === d && !line.current) setError('The connection dropped. Reconnecting...')
        })
        d.on('tokenWillExpire', () => {
          void check({ token: true })
            .then((r) => r.token && d.updateToken(r.token))
            .catch(() => {})
        })
        await d.register()
        if (device.current !== d) return
        registered.current = true
        setPhase((now) => (now === 'connecting' ? 'ready' : now))
        await check()
      } catch (err) {
        if (key.current === joinKey)
          stop((err as Error | undefined)?.message || 'This screen couldn’t join as a phone. Try again.')
      }
    },
    [check, mic, stop],
  )

  const act = async (action: Action) => {
    setError('')
    await check({ action }).catch((err) => setError((err as Error).message))
  }

  return {
    view,
    phase,
    muted,
    error,
    start,
    stop,
    accept: () => line.current?.accept(),
    decline: () => {
      // Recorded first, so Nora moves on at once instead of waiting for the line to report back.
      const c = line.current
      void act('decline').finally(() => c?.reject())
    },
    hangUp: () => line.current?.disconnect(),
    toggleMute: () => {
      line.current?.mute(!muted)
      setMuted(!muted)
    },
    press: (digits: string) => line.current?.sendDigits(digits),
    act,
  }
}
