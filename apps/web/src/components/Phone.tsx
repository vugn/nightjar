'use client'

import type { Call, Device as TwilioDevice } from '@twilio/voice-sdk'
import { useEffect, useRef, useState } from 'react'
import type { Role } from '../../../../packages/core/calls.ts'
import { request } from '../lib/client-api.ts'
import { voiceSdk } from '../lib/useDevice.ts'

type Turnstile = {
  render: (
    el: HTMLElement,
    options: {
      sitekey: string
      action: string
      theme: 'light' | 'dark'
      size: 'compact' | 'flexible'
      callback: (token: string) => void
      'expired-callback': () => void
      'error-callback': () => void
    },
  ) => string
  remove: (id: string) => void
}

const turnstileApi = () => (window as Window & { turnstile?: Turnstile }).turnstile

export function Verification({
  siteKey,
  theme,
  verified,
}: {
  siteKey: string
  theme: 'light' | 'dark'
  verified: (proof: string) => void
}) {
  const element = useRef<HTMLDivElement>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    if (error) return
    let id: string | undefined
    let disposed = false
    let script = document.querySelector<HTMLScriptElement>('script[data-nightjar-challenge]')
    const timeout = window.setTimeout(() => {
      if (!id) failed()
    }, 12000)

    const failed = () => {
      if (disposed) return
      window.clearTimeout(timeout)
      if (typeof turnstileApi()?.render !== 'function') script?.remove()
      setError(true)
      verified('')
    }

    const mount = () => {
      if (disposed || !element.current || id) return
      if (typeof turnstileApi()?.render !== 'function') return failed()
      window.clearTimeout(timeout)
      try {
        id = turnstileApi()!.render(element.current, {
          sitekey: siteKey,
          action: 'call',
          theme,
          size: element.current.clientWidth < 300 ? 'compact' : 'flexible',
          callback: (proof) => {
            if (!disposed) verified(proof)
          },
          'expired-callback': () => {
            if (!disposed) verified('')
          },
          'error-callback': failed,
        })
      } catch {
        failed()
      }
    }

    if (typeof turnstileApi()?.render === 'function') mount()
    else {
      // Named DOM elements can shadow the global Turnstile API while its script loads.
      script ??= document.createElement('script')
      script.addEventListener('load', mount)
      script.addEventListener('error', failed)
      if (!script.isConnected) {
        script.dataset.nightjarChallenge = 'true'
        script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
        document.head.append(script)
      }
    }

    return () => {
      disposed = true
      window.clearTimeout(timeout)
      script?.removeEventListener('load', mount)
      script?.removeEventListener('error', failed)
      if (id) turnstileApi()?.remove?.(id)
      verified('')
    }
  }, [siteKey, theme, verified, error])

  return (
    <>
      <div ref={element} />
      {error && (
        <div>
          <p role="alert" className="font-[620] text-stop">
            Verification unavailable. You can still use the simulation.
          </p>
          <button type="button" className="btn btn-small mt-3" onClick={() => setError(false)}>
            Retry verification
          </button>
        </div>
      )}
    </>
  )
}

export function usePhone(leg?: string) {
  const device = useRef<TwilioDevice | null>(null)
  const line = useRef<Call | null>(null)
  const generation = useRef(0)
  const [phase, setPhase] = useState<'offline' | 'connecting' | 'ready' | 'ringing' | 'active'>('offline')
  const [error, setError] = useState('')
  const [muted, setMuted] = useState(false)

  const close = () => {
    generation.current++
    const prev = device.current
    device.current = null
    line.current = null
    prev?.destroy()
    setPhase('offline')
    setMuted(false)
  }

  useEffect(
    () => () => {
      generation.current++
      device.current?.destroy()
    },
    [],
  )

  const start = async (proof: string, tech: boolean, role: Role) => {
    close()
    const version = generation.current
    setPhase('connecting')
    setError('')
    try {
      const { token, until, key } = await request<{ token: string; until: number; key: string }>(
        'browser',
        'POST',
        { proof, tech },
      )
      const { Device } = await voiceSdk()
      if (version !== generation.current) return
      const d = new Device(token, { logLevel: 'error', tokenRefreshMs: 60000 })
      device.current = d
      const fail = () => {
        if (device.current !== d) return
        close()
        setError('Voice connection failed. Check microphone access or use the simulation.')
      }
      let expiring = false
      const attach = (c: Call) => {
        if (device.current !== d) return
        line.current = c
        const done = () => {
          if (line.current !== c) return
          if (expiring) {
            close()
            return
          }
          line.current = null
          setPhase('ready')
          setMuted(false)
        }
        c.on('accept', () => {
          if (line.current === c) setPhase('active')
        })
        c.on('error', fail)
        for (const evt of ['disconnect', 'cancel', 'reject']) c.on(evt, done)
      }
      d.on('incoming', (c: Call) => {
        if (device.current !== d || line.current) {
          c.reject()
          return
        }
        attach(c)
        setPhase('ringing')
      })
      d.on('error', fail)
      d.on('tokenWillExpire', async () => {
        if (device.current !== d) return
        try {
          const res = await request<{ token: string | null }>('browser/renew', 'POST', { until, key })
          if (device.current !== d) return
          if (res.token) {
            d.updateToken(res.token)
            return
          }
        } catch {
          if (device.current === d) setError('Registration ended. Return calls may be missed.')
        }
        if (device.current !== d) return
        if (line.current) expiring = true
        else close()
      })
      await d.register()
      if (device.current !== d) return
      const c = await d.connect({ params: { DeskRole: role } })
      if (device.current !== d) {
        c.disconnect()
        return
      }
      attach(c)
      if (c.status() === 'open') setPhase('active')
    } catch {
      if (version === generation.current) {
        close()
        setError('Could not start the call. Check microphone permission and retry.')
      }
    }
  }

  const accept = () => line.current?.accept()
  const reject = () => {
    if (phase === 'ringing') line.current?.reject()
  }
  const disconnect = () => {
    if (line.current) line.current.disconnect()
    else close()
  }
  const toggleMute = () => {
    line.current?.mute(!muted)
    setMuted(!muted)
  }
  const sendDigits = (digit: string) => {
    line.current?.sendDigits(digit)
  }

  return {
    start,
    phase,
    leg,
    muted,
    close,
    error,
    accept,
    reject,
    disconnect,
    toggleMute,
    sendDigits,
  }
}
