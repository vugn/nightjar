'use client'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRight, Check, Moon, RotateCcw, Sun, Volume2, VolumeX } from 'lucide-react'
import { active } from '../../../../packages/dispatch/state.ts'
import { request } from '../lib/client-api.ts'
import { useDesk } from './DeskProvider.tsx'
import { LiveTranscriptPanel, type TranscriptEntry, type TranscriptLeg } from './LiveTranscriptPanel.tsx'
import { PhoneDevice, type PhoneAlert } from './PhoneDevice.tsx'
import type { OrbState } from './LiveVoiceOrb.tsx'

type Beat =
  | 'resident-prompt'
  | 'resident-routing'
  | 'tech-ringing'
  | 'tech-offer'
  | 'tech-eta'
  | 'tech-confirmed'
  | 'callback-ringing'
  | 'done'

const CLIP_FILES = {
  greeting: '/audio/demo/01-nora-greeting.mp3',
  residentLeak: '/audio/demo/02-resident-leak.mp3',
  noraTriage: '/audio/demo/03-nora-triage.mp3',
  techOffer: '/audio/demo/04-nora-tech-offer.mp3',
  askEta: '/audio/demo/05-nora-ask-eta.mp3',
  techConfirmed: '/audio/demo/06-nora-tech-confirmed.mp3',
  callback: '/audio/demo/07-nora-callback.mp3',
} as const

const TEXTS = {
  greeting: 'Harborview Lofts night line. I’m Nora, an AI assistant. What’s going on?',
  residentLeak: 'Hi, this is Maya Lin in Unit 3B. Water is coming through my ceiling, right by the light fixture.',
  noraTriage:
    'Thanks, Maya. Stay away from the water and light switches. That’s a P1 electrical hazard. I’m calling our on-call plumber now and I’ll call you right back with their ETA.',
  techOffer:
    'Hi Jordan, it’s Nora. P1 ceiling leak reported by Maya Lin near a light fixture at 214 Pine Street, Unit 3B. Press 1 to accept.',
  askEta: 'Great. Enter your arrival time in minutes and press pound.',
} as const

function wordsSlice(fullText: string, ratio: number): string {
  const words = fullText.trim().split(/\s+/)
  const count = Math.max(1, Math.min(words.length, Math.ceil(words.length * ratio)))
  return count >= words.length ? fullText : words.slice(0, count).join(' ')
}

export function OnboardingStage({
  autoPlay = false,
  onComplete,
}: {
  autoPlay?: boolean
  onComplete: () => void
}) {
  const { session, theme, toggleTheme, send, busy, refreshSession } = useDesk()
  const [beat, setBeat] = useState<Beat>('resident-prompt')
  const [soundOn, setSoundOn] = useState(true)
  const [triageShown, setTriageShown] = useState(false)
  const [triageAudioDone, setTriageAudioDone] = useState(false)
  const [confirmAudioDone, setConfirmAudioDone] = useState(false)
  const [demoTicketId, setDemoTicketId] = useState<string | undefined>(undefined)
  const [etaDigits, setEtaDigits] = useState('')
  const [confirmedEta, setConfirmedEta] = useState(27)
  const [entries, setEntries] = useState<TranscriptEntry[]>(() => [
    {
      id: 'g1',
      speaker: 'Nora',
      text: autoPlay ? 'Harborview Lofts' : TEXTS.greeting,
      leg: 'inbound',
      streaming: autoPlay,
    },
  ])
  const [replayNotice, setReplayNotice] = useState(false)

  const audioRef = useRef<HTMLAudioElement | null>(null)
  const playIdRef = useRef(0)
  const rafRef = useRef<number | null>(null)
  const fallbackTimerRef = useRef<number | null>(null)
  const activeClipRef = useRef<{ entryId: string; fullText: string; onDone?: () => void } | null>(null)
  const greetedRef = useRef(false)

  const upsertEntry = useCallback(
    (entryId: string, speaker: string, text: string, leg: TranscriptLeg, streaming: boolean) => {
      setEntries((prev) => {
        const idx = prev.findIndex((e) => e.id === entryId)
        if (idx === -1) return [...prev, { id: entryId, speaker, text, leg, streaming }]
        const next = [...prev]
        next[idx] = { ...next[idx]!, speaker, text, leg, streaming }
        return next
      })
    },
    [],
  )

  const clearTimersAndAudio = useCallback((completeCurrentCallback: boolean) => {
    playIdRef.current += 1
    if (rafRef.current !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    if (fallbackTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearInterval(fallbackTimerRef.current)
      fallbackTimerRef.current = null
    }
    const audio = audioRef.current
    if (audio) {
      audio.ontimeupdate = null
      audio.onended = null
      audio.onerror = null
      audio.pause()
      audio.currentTime = 0
    }
    const active = activeClipRef.current
    activeClipRef.current = null
    if (active) {
      setEntries((prev) =>
        prev.map((e) => (e.id === active.entryId ? { ...e, text: active.fullText, streaming: false } : e)),
      )
      if (completeCurrentCallback) active.onDone?.()
    }
  }, [])

  const stopPlayback = useCallback(() => {
    clearTimersAndAudio(false)
  }, [clearTimersAndAudio])

  const playClipSynced = useCallback(
    (
      src: string,
      entryId: string,
      speaker: string,
      leg: TranscriptLeg,
      fullText: string,
      onDone?: () => void,
    ) => {
      clearTimersAndAudio(false)
      const token = playIdRef.current
      activeClipRef.current = { entryId, fullText, onDone }

      const runFallbackTimer = () => {
        if (playIdRef.current !== token || typeof window === 'undefined') return
        const words = fullText.trim().split(/\s+/)
        let idx = 1
        upsertEntry(entryId, speaker, wordsSlice(fullText, idx / words.length), leg, true)
        const stepMs = Math.max(18, Math.min(34, Math.floor(850 / Math.max(1, words.length))))
        fallbackTimerRef.current = window.setInterval(() => {
          if (playIdRef.current !== token) return
          idx += 1
          if (idx >= words.length) {
            if (fallbackTimerRef.current !== null) {
              window.clearInterval(fallbackTimerRef.current)
              fallbackTimerRef.current = null
            }
            activeClipRef.current = null
            upsertEntry(entryId, speaker, fullText, leg, false)
            onDone?.()
            return
          }
          upsertEntry(entryId, speaker, wordsSlice(fullText, idx / words.length), leg, true)
        }, stepMs)
      }

      if (!soundOn || typeof window === 'undefined') {
        runFallbackTimer()
        return
      }

      try {
        const audio = audioRef.current ?? new Audio()
        audioRef.current = audio
        audio.src = src
        upsertEntry(entryId, speaker, wordsSlice(fullText, 0.08), leg, true)

        const syncFromAudio = () => {
          if (playIdRef.current !== token) return
          const dur = audio.duration
          const ratio = dur > 0 && Number.isFinite(dur) ? Math.min(1, audio.currentTime / (dur * 0.94)) : 0.08
          upsertEntry(entryId, speaker, wordsSlice(fullText, Math.max(0.08, ratio)), leg, ratio < 1)
          if (!audio.paused && !audio.ended) {
            rafRef.current = window.requestAnimationFrame(syncFromAudio)
          }
        }

        audio.ontimeupdate = syncFromAudio
        audio.onended = () => {
          if (playIdRef.current !== token) return
          if (rafRef.current !== null) {
            window.cancelAnimationFrame(rafRef.current)
            rafRef.current = null
          }
          activeClipRef.current = null
          upsertEntry(entryId, speaker, fullText, leg, false)
          onDone?.()
        }
        audio.onerror = () => {
          if (playIdRef.current !== token) return
          runFallbackTimer()
        }

        const p = audio.play()
        if (p) {
          p.then(() => {
            if (playIdRef.current === token) rafRef.current = window.requestAnimationFrame(syncFromAudio)
          }).catch(() => {
            if (playIdRef.current === token) runFallbackTimer()
          })
        }
      } catch {
        runFallbackTimer()
      }
    },
    [clearTimersAndAudio, soundOn, upsertEntry],
  )

  useEffect(() => {
    return () => clearTimersAndAudio(false)
  }, [clearTimersAndAudio])

  // Play initial greeting synced into transcript when entering from Start interactive demo
  useEffect(() => {
    if (autoPlay && beat === 'resident-prompt' && !greetedRef.current) {
      greetedRef.current = true
      playClipSynced(CLIP_FILES.greeting, 'g1', 'Nora', 'inbound', TEXTS.greeting)
    }
  }, [autoPlay, beat, playClipSynced])

  // Soft dual-tone ringtone while incoming phone calls ring
  const isRinging = beat === 'tech-ringing' || beat === 'callback-ringing'
  useEffect(() => {
    if (!isRinging || !soundOn || typeof window === 'undefined') return
    let ctx: AudioContext | null = null
    const ringOnce = () => {
      try {
        const Ctor =
          window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (!Ctor) return
        ctx ??= new Ctor()
        if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
        const now = ctx.currentTime
        const gain = ctx.createGain()
        gain.gain.setValueAtTime(0.001, now)
        gain.gain.linearRampToValueAtTime(0.025, now + 0.04)
        gain.gain.setValueAtTime(0.025, now + 0.65)
        gain.gain.exponentialRampToValueAtTime(0.0005, now + 0.72)
        gain.connect(ctx.destination)
        for (const freq of [440, 480]) {
          const osc = ctx.createOscillator()
          osc.type = 'sine'
          osc.frequency.setValueAtTime(freq, now)
          osc.connect(gain)
          osc.start(now)
          osc.stop(now + 0.72)
        }
      } catch {}
    }
    ringOnce()
    const timer = window.setInterval(ringOnce, 2200)
    return () => {
      window.clearInterval(timer)
      if (ctx) void ctx.close().catch(() => {})
    }
  }, [isRinging, soundOn])

  const boundTicket = demoTicketId ? session?.data.tickets.find((t) => t.id === demoTicketId) : undefined
  const activeOffer = boundTicket ? active(boundTicket) : undefined

  // Wait until BOTH Nora finishes speaking triage warning AND backend offer is ringing before switching phones
  useEffect(() => {
    if (beat !== 'resident-routing' || !triageAudioDone) return
    if (activeOffer?.status === 'OFFERED' && !activeOffer.simulated) {
      const t = window.setTimeout(() => {
        stopPlayback()
        setBeat('tech-ringing')
      }, 350)
      return () => window.clearTimeout(t)
    }
  }, [beat, triageAudioDone, activeOffer?.status, activeOffer?.simulated, stopPlayback])

  // Wait until BOTH Jordan confirmation speech ends AND callback is delivered before ringing Maya back
  useEffect(() => {
    if (beat !== 'tech-confirmed' || !confirmAudioDone) return
    if (boundTicket?.callback === 'delivered') {
      const t = window.setTimeout(() => {
        stopPlayback()
        setBeat('callback-ringing')
      }, 450)
      return () => window.clearTimeout(t)
    }
  }, [beat, confirmAudioDone, boundTicket?.callback, stopPlayback])

  function startResidentReport() {
    if (busy || beat !== 'resident-prompt') return
    setTriageShown(false)
    setTriageAudioDone(false)
    setBeat('resident-routing')
    void send({ kind: 'demo', scenario: 'leak', guided: true })
      .then((res) => setDemoTicketId(res.id))
      .catch(() => {})

    // Finish Maya's spoken leak clip cleanly BEFORE Nora responds with P1 safety triage
    playClipSynced(CLIP_FILES.residentLeak, 'res-leak', 'Maya Lin', 'inbound', TEXTS.residentLeak, () => {
      setTriageShown(true)
      playClipSynced(CLIP_FILES.noraTriage, 'n-triage', 'Nora', 'inbound', TEXTS.noraTriage, () => {
        setTriageAudioDone(true)
      })
    })
  }

  function answerTechOffer() {
    setEtaDigits('')
    setBeat('tech-offer')
    playClipSynced(CLIP_FILES.techOffer, 't-offer', 'Nora · Dispatch', 'tech', TEXTS.techOffer)
  }

  async function declineTechOffer() {
    if (!boundTicket || !activeOffer || busy) return
    stopPlayback()
    await send({ kind: 'respond', id: boundTicket.id, token: activeOffer.id, accept: false }).catch(() => {})
    upsertEntry(
      't-dec',
      'Nora · Dispatch',
      'Offer declined. Escalating to on-call backup and property manager.',
      'tech',
      false,
    )
    setBeat('done')
  }

  async function submitEta(minutes: number) {
    if (!boundTicket || !activeOffer || busy) return
    setConfirmedEta(minutes)
    setConfirmAudioDone(false)
    setBeat('tech-confirmed')
    upsertEntry('t-eta', 'Jordan Lee', 'Entered ' + minutes + ' min ETA.', 'tech', false)
    const spoken = 'Got it, ' + minutes + ' minutes. Calling Maya back now.'
    if (minutes === 27) {
      playClipSynced(CLIP_FILES.techConfirmed, 't-done', 'Nora · Dispatch', 'tech', spoken, () =>
        setConfirmAudioDone(true),
      )
    } else {
      upsertEntry('t-done', 'Nora · Dispatch', spoken, 'tech', false)
      setConfirmAudioDone(true)
    }
    await send({ kind: 'respond', id: boundTicket.id, token: activeOffer.id, accept: true, eta: minutes }).catch(
      () => {},
    )
  }

  function handleTechDigit(digit: string) {
    if (beat === 'tech-offer') {
      if (digit === '1') {
        upsertEntry('t-acc', 'Jordan Lee', 'Pressed 1 · Accepted job.', 'tech', false)
        setEtaDigits('')
        setBeat('tech-eta')
        playClipSynced(CLIP_FILES.askEta, 't-ask', 'Nora · Dispatch', 'tech', TEXTS.askEta)
      } else if (digit === '2') {
        void declineTechOffer()
      }
      return
    }
    if (beat === 'tech-eta') {
      if (digit >= '0' && digit <= '9') {
        if (etaDigits.length < 3) setEtaDigits((d) => d + digit)
        return
      }
      if (digit === '#') {
        const val = Number(etaDigits)
        if (Number.isInteger(val) && val >= 1 && val <= 240) {
          void submitEta(val)
        }
      }
    }
  }

  function answerCallback() {
    setBeat('done')
    const callbackText =
      'Hi Maya, good news. Jordan accepted the job and will arrive at Unit 3B in ' + confirmedEta + ' minutes.'
    if (confirmedEta === 27) {
      playClipSynced(CLIP_FILES.callback, 'cb-msg', 'Nora · Callback', 'callback', callbackText)
    } else {
      upsertEntry('cb-msg', 'Nora · Callback', callbackText, 'callback', false)
    }
  }

  async function replayOnboarding() {
    stopPlayback()
    await request('session', 'DELETE').catch(() => {})
    await refreshSession().catch(() => {})
    setDemoTicketId(undefined)
    setTriageShown(false)
    setTriageAudioDone(false)
    setConfirmAudioDone(false)
    setEtaDigits('')
    setConfirmedEta(27)
    setEntries([{ id: 'g1-' + Date.now(), speaker: 'Nora', text: TEXTS.greeting, leg: 'inbound' }])
    setBeat('resident-prompt')
    setReplayNotice(true)
    playClipSynced(CLIP_FILES.greeting, 'g1-' + Date.now(), 'Nora', 'inbound', TEXTS.greeting)
  }

  const stepIndex =
    beat === 'resident-prompt' || beat === 'resident-routing'
      ? 1
      : beat === 'tech-ringing' || beat === 'tech-offer' || beat === 'tech-eta' || beat === 'tech-confirmed'
        ? 2
        : 3

  let instruction = 'Step 1 of 3 — You’re Maya Lin in Unit 3B. Tap below to speak the leak report.'
  if (beat === 'resident-routing')
    instruction = triageShown
      ? 'Nora delivers the P1 warning and rings on-call plumber Jordan...'
      : 'Maya is speaking — Nora listens before responding...'
  else if (beat === 'tech-ringing') instruction = 'Step 2 of 3 — Now you’re Technician Jordan Lee. Tap Answer.'
  else if (beat === 'tech-offer') instruction = 'Step 2 of 3 — Press 1 on the keypad to accept the job.'
  else if (beat === 'tech-eta') instruction = 'Step 2 of 3 — Dial 2 7 # on the keypad (or tap Use 27 min ETA).'
  else if (beat === 'tech-confirmed') instruction = 'Nora is calling Resident Maya back with Jordan’s confirmed ETA...'
  else if (beat === 'callback-ringing') instruction = 'Step 3 of 3 — Nora is calling Maya back. Tap Answer.'
  else if (beat === 'done') instruction = 'Demo complete. Ready for your own live voice or phone test.'

  let ownerLabel = 'RESIDENT PHONE · MAYA LIN · UNIT 3B'
  let subLabel = 'Harborview Lofts Night Line'
  let callState: 'idle' | 'ringing' | 'active' | 'ended' = 'active'
  let orbState: OrbState = 'speaking'
  let orbLabel = 'Nora speaking'
  let alertCard: PhoneAlert | undefined
  let quickActions: { label: string; onClick: () => void; disabled?: boolean }[] = []

  if (beat === 'resident-prompt') {
    quickActions = [
      {
        label: '“Water is coming through my ceiling near the light — Unit 3B”',
        disabled: busy,
        onClick: startResidentReport,
      },
    ]
  } else if (beat === 'resident-routing') {
    orbState = triageShown ? (triageAudioDone ? 'connecting' : 'speaking') : 'listening'
    orbLabel = triageShown ? (triageAudioDone ? 'Calling Jordan' : 'Safety check') : 'Listening'
    alertCard = triageShown
      ? {
          badge: 'P1 HAZARD',
          title: 'Safety warning delivered',
          subtitle: 'Dispatching on-call plumber now...',
          tone: 'amber',
        }
      : {
          badge: 'INCOMING VOICE',
          title: 'Maya Lin · Unit 3B',
          subtitle: 'Analyzing hazard signals and unit...',
          tone: 'neutral',
        }
  } else if (beat === 'tech-ringing') {
    ownerLabel = 'TECHNICIAN PHONE · JORDAN LEE'
    subLabel = 'Nightjar Dispatch'
    callState = 'ringing'
    orbState = 'ringing'
    orbLabel = 'Incoming offer'
    alertCard = {
      badge: 'P1',
      title: 'Ceiling leak · Maya Lin · Unit 3B',
      subtitle: '214 Pine Street. Tap Answer to hear the brief.',
      tone: 'amber',
    }
  } else if (beat === 'tech-offer' || beat === 'tech-eta') {
    ownerLabel = 'TECHNICIAN PHONE · JORDAN LEE'
    subLabel = 'Dispatch Offer · Active Call'
    callState = 'active'
    orbState = 'speaking'
    orbLabel = beat === 'tech-offer' ? 'Nora speaking' : 'Enter ETA'
    if (beat === 'tech-eta') {
      quickActions = [
        {
          label: 'Use 27 min ETA',
          disabled: busy,
          onClick: () => void submitEta(27),
        },
      ]
    }
  } else if (beat === 'tech-confirmed') {
    ownerLabel = 'TECHNICIAN PHONE · JORDAN LEE'
    subLabel = confirmedEta + ' min ETA locked'
    callState = 'active'
    orbState = 'connecting'
    orbLabel = 'Calling Maya'
    alertCard = {
      badge: 'ACCEPTED',
      title: confirmedEta + ' minutes confirmed',
      subtitle: 'Starting automated resident callback...',
      tone: 'emerald',
    }
  } else if (beat === 'callback-ringing') {
    ownerLabel = 'RESIDENT PHONE · MAYA LIN · UNIT 3B'
    subLabel = 'Nora · ETA Update'
    callState = 'ringing'
    orbState = 'ringing'
    orbLabel = 'Incoming callback'
    alertCard = {
      badge: boundTicket ? '#' + boundTicket.ref : '#1042',
      title: 'Technician confirmed',
      subtitle: 'Tap Answer to hear Jordan’s return update.',
      tone: 'emerald',
    }
  } else if (beat === 'done') {
    ownerLabel = 'RESIDENT PHONE · MAYA LIN · UNIT 3B'
    subLabel = 'Resolved · ' + confirmedEta + ' min ETA'
    callState = 'ended'
    orbState = 'ended'
    orbLabel = 'Complete'
    alertCard = {
      badge: confirmedEta + ' MIN ETA',
      title: 'Jordan Lee assigned',
      subtitle: 'Saved to PostgreSQL. Ready for Live Twilio testing.',
      tone: 'emerald',
    }
  }

  return (
    <div className="flex min-h-dvh flex-col bg-[var(--canvas)] text-[var(--ink)]">
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--surface)]">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-2 px-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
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

            <span className="num text-xs font-semibold text-[var(--ink-muted)] sm:hidden">
              Step {stepIndex}/3
            </span>

            <ol aria-label="Tutorial progress" className="m-0 hidden list-none items-center gap-1.5 p-0 text-xs sm:flex">
              {[
                [1, '1. Resident'],
                [2, '2. Technician'],
                [3, '3. Callback'],
              ].map(([n, text]) => {
                const num = Number(n)
                const activeStep = stepIndex === num
                const doneStep = stepIndex > num || beat === 'done'
                return (
                  <li
                    key={text}
                    className={
                      'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium ' +
                      (activeStep
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : doneStep
                          ? 'border-[var(--emerald-border)] bg-[var(--emerald-soft)] text-[var(--emerald)]'
                          : 'border-[var(--border)] text-[var(--ink-muted)]')
                    }
                  >
                    {doneStep && !activeStep && <Check size={11} aria-hidden="true" />}
                    <span>{text}</span>
                  </li>
                )
              })}
            </ol>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => {
                if (soundOn) clearTimersAndAudio(true)
                setSoundOn((s) => !s)
              }}
              aria-label="Toggle demo audio"
              aria-pressed={soundOn}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface)] text-[var(--ink-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)] sm:h-9 sm:w-9"
            >
              {soundOn ? <Volume2 size={15} aria-hidden="true" /> : <VolumeX size={15} aria-hidden="true" />}
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              aria-pressed={theme === 'dark'}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface)] text-[var(--ink-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)] sm:h-9 sm:w-9"
            >
              {theme === 'dark' ? <Sun size={15} aria-hidden="true" /> : <Moon size={15} aria-hidden="true" />}
            </button>
            <button
              type="button"
              onClick={() => {
                stopPlayback()
                onComplete()
              }}
              className="inline-flex h-8 items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)] sm:h-9 sm:px-3"
            >
              <span>Skip to live</span>
              <ArrowRight size={13} aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col items-center justify-center gap-4 px-4 py-6">
        <p
          role="status"
          className="m-0 max-w-lg rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] px-4 py-1.5 text-center text-xs font-semibold text-[var(--ink)]"
        >
          {instruction}
        </p>

        {replayNotice && (
          <span className="sr-only" aria-live="polite">
            Tutorial restarted
          </span>
        )}

        <div className="grid w-full max-w-[744px] grid-cols-1 items-start justify-items-center gap-6 lg:grid-cols-[312px_400px]">
          <PhoneDevice
            ownerLabel={ownerLabel}
            subLabel={subLabel}
            callState={callState}
            orbState={orbState}
            orbLabel={orbLabel}
            alertCard={alertCard}
            quickActions={quickActions}
            showKeypad={beat === 'tech-offer' || beat === 'tech-eta'}
            keypadDisplay={beat === 'tech-eta' ? etaDigits : undefined}
            highlightDigit={beat === 'tech-offer' ? '1' : beat === 'tech-eta' && etaDigits.length > 0 ? '#' : undefined}
            onDigit={handleTechDigit}
            onBackspace={beat === 'tech-eta' ? () => setEtaDigits((d) => d.slice(0, -1)) : undefined}
            soundEnabled={soundOn}
            onAnswer={
              beat === 'tech-ringing'
                ? answerTechOffer
                : beat === 'callback-ringing'
                  ? answerCallback
                  : undefined
            }
            onDecline={beat === 'tech-ringing' ? () => void declineTechOffer() : undefined}
            footerSlot={
              beat === 'done' ? (
                <div className="space-y-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      stopPlayback()
                      onComplete()
                    }}
                    className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]"
                  >
                    <span>Continue to Live Twilio Call</span>
                    <ArrowRight size={14} aria-hidden="true" />
                  </button>
                  <div className="flex items-center justify-between px-1 text-[11px]">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void replayOnboarding()}
                      className="inline-flex items-center gap-1 font-medium text-[var(--ink-muted)] hover:text-[var(--ink)]"
                    >
                      <RotateCcw size={11} aria-hidden="true" />
                      <span>Replay demo</span>
                    </button>
                    <Link href="/tickets" className="font-medium text-[var(--ink-muted)] no-underline hover:text-[var(--ink)]">
                      View dispatch record
                    </Link>
                  </div>
                </div>
              ) : undefined
            }
          />

          <LiveTranscriptPanel
            entries={entries}
            active={beat !== 'done'}
            statusText={beat === 'done' ? 'Demo complete' : isRinging ? 'Ringing' : 'Guided demo'}
            callerName="Maya Lin"
            unit="3B"
            severity={triageShown ? 'P1' : undefined}
            eta={stepIndex === 3 ? confirmedEta + ' min' : undefined}
          />
        </div>
      </main>
    </div>
  )
}
