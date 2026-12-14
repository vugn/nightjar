'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { Delete, Grid2X2, Mic, MicOff, Phone, PhoneOff, Send as SendIcon, Volume2 } from 'lucide-react'
import { LiveVoiceOrb, type OrbState } from './LiveVoiceOrb.tsx'

export type PhoneAlert = {
  badge?: string
  title: string
  subtitle?: string
  tone?: 'amber' | 'emerald' | 'crimson' | 'neutral'
}

export type PhoneQuickAction = {
  label: string
  onClick: () => void
  disabled?: boolean
}

const DIAL_KEYS: readonly [string, string][] = [
  ['1', ''],
  ['2', 'ABC'],
  ['3', 'DEF'],
  ['4', 'GHI'],
  ['5', 'JKL'],
  ['6', 'MNO'],
  ['7', 'PQRS'],
  ['8', 'TUV'],
  ['9', 'WXYZ'],
  ['*', ''],
  ['0', '+'],
  ['#', ''],
]

const DTMF_FREQS: Record<string, [number, number]> = {
  '1': [697, 1209],
  '2': [697, 1336],
  '3': [697, 1477],
  '4': [770, 1209],
  '5': [770, 1336],
  '6': [770, 1477],
  '7': [852, 1209],
  '8': [852, 1336],
  '9': [852, 1477],
  '*': [941, 1209],
  '0': [941, 1336],
  '#': [941, 1477],
}

let audioCtx: AudioContext | null = null
function playDtmf(digit: string) {
  const pair = DTMF_FREQS[digit]
  if (!pair || typeof window === 'undefined') return
  try {
    const Ctor = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return
    audioCtx ??= new Ctor()
    if (audioCtx.state === 'suspended') void audioCtx.resume()
    const now = audioCtx.currentTime
    const gain = audioCtx.createGain()
    gain.gain.setValueAtTime(0.06, now)
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11)
    gain.connect(audioCtx.destination)
    for (const freq of pair) {
      const osc = audioCtx.createOscillator()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(freq, now)
      osc.connect(gain)
      osc.start(now)
      osc.stop(now + 0.11)
    }
  } catch {}
}

function formatDuration(seconds: number) {
  const mins = Math.floor(seconds / 60)
  const secs = seconds % 60
  return String(mins).padStart(2, '0') + ':' + String(secs).padStart(2, '0')
}

export function PhoneDevice({
  ownerLabel,
  subLabel,
  callState,
  orbState,
  orbLabel,
  alertCard,
  quickActions,
  inputForm,
  showKeypad,
  keypadDisplay,
  highlightDigit,
  onDigit,
  onBackspace,
  muted,
  onToggleMute,
  onToggleKeypad,
  onAnswer,
  onDecline,
  onHangUp,
  soundEnabled,
  footerSlot,
}: {
  ownerLabel: string
  subLabel: string
  callState: 'idle' | 'ringing' | 'active' | 'ended' | 'blocked' | 'deferred'
  orbState: OrbState
  orbLabel?: string
  alertCard?: PhoneAlert
  quickActions?: PhoneQuickAction[]
  inputForm?: {
    value: string
    onChange: (next: string) => void
    onSubmit: () => void
    placeholder: string
    disabled?: boolean
    label: string
  }
  showKeypad?: boolean
  keypadDisplay?: string
  highlightDigit?: string
  onDigit?: (digit: string) => void
  onBackspace?: () => void
  muted?: boolean
  onToggleMute?: () => void
  onToggleKeypad?: () => void
  onAnswer?: () => void
  onDecline?: () => void
  onHangUp?: () => void
  soundEnabled?: boolean
  footerSlot?: ReactNode
}) {
  const [seconds, setSeconds] = useState(0)

  useEffect(() => {
    if (callState !== 'active') {
      setSeconds(0)
      return
    }
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000)
    return () => clearInterval(timer)
  }, [callState])

  const toneClass =
    alertCard?.tone === 'crimson'
      ? 'border-[var(--crimson-border)] bg-[var(--crimson-soft)]'
      : alertCard?.tone === 'emerald'
        ? 'border-[var(--emerald-border)] bg-[var(--emerald-soft)]'
        : alertCard?.tone === 'amber'
          ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
          : 'border-[var(--border)] bg-[var(--surface-subtle)]'

  const compact = Boolean(showKeypad)

  return (
    <div className="flex w-full flex-col items-center gap-2">
      <p className="m-0 text-center text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
        {ownerLabel}
      </p>

      <div className="w-full max-w-[312px] overflow-hidden rounded-[44px] border-[7px] border-[#18181b] bg-[var(--surface)] shadow-xl dark:border-[#2e3440]">
        {/* Realistic iOS-style status bar + Dynamic Island */}
        <div className="flex items-center justify-between bg-[var(--surface)] px-5 pb-1.5 pt-2.5 text-[11px] font-semibold text-[var(--ink-muted)]">
          <span className="num">02:14</span>
          <span className="h-4 w-20 rounded-full bg-[#18181b] dark:bg-[#090a0d]" aria-hidden="true" />
          <span className="num flex items-center gap-1">
            <span>5G</span>
            <span className="inline-block h-2.5 w-4 rounded-xs border border-[var(--ink-muted)] p-0.5">
              <span className="block h-full w-full bg-[var(--ink-muted)]" />
            </span>
          </span>
        </div>

        {/* Phone Screen */}
        <div
          className={
            'flex flex-col justify-between px-4 pb-2.5 pt-1 ' +
            (compact ? 'min-h-[480px] gap-2 lg:min-h-[580px]' : 'min-h-[520px] gap-3 lg:min-h-[580px]')
          }
        >
          {/* Caller name / line header */}
          <div className="text-center">
            <p className="m-0 text-xs font-semibold text-[var(--ink)]">{subLabel}</p>
            {callState === 'active' ? (
              <p className="num m-0 mt-0.5 text-xs font-bold text-[var(--accent)]">{formatDuration(seconds)}</p>
            ) : callState === 'ringing' ? (
              <p className="m-0 mt-0.5 text-[11px] font-medium text-[var(--ink-muted)]">Incoming call</p>
            ) : null}
          </div>

          {/* Center Orb */}
          <div className="flex flex-col items-center justify-center py-0.5">
            <LiveVoiceOrb state={orbState} size={compact ? 'sm' : 'md'} label={orbLabel} />
          </div>

          {/* Prompt / Status Alert Card */}
          {alertCard && (
            <div
              className={'intake-prompt rounded-2xl border text-left ' + (compact ? 'p-2.5 ' : 'p-3 ') + toneClass}
              role="status"
            >
              {alertCard.badge && (
                <span className="num mb-1 inline-block rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2 py-0.5 text-[10px] font-bold text-[var(--ink)]">
                  {alertCard.badge}
                </span>
              )}
              <p className="m-0 text-xs font-semibold text-[var(--ink)]">{alertCard.title}</p>
              {alertCard.subtitle && (
                <p className="m-0 mt-0.5 text-[11px] leading-snug text-[var(--ink-muted)]">{alertCard.subtitle}</p>
              )}
            </div>
          )}

          {/* Quick action buttons */}
          {quickActions && quickActions.length > 0 && (
            <div className="flex flex-col gap-1.5">
              {quickActions.map((act) => (
                <button
                  key={act.label}
                  type="button"
                  disabled={act.disabled}
                  onClick={act.onClick}
                  className="min-h-10 w-full rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-subtle)] px-3 py-2 text-left text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
                >
                  {act.label}
                </button>
              ))}
            </div>
          )}

          {/* Optional typed input */}
          {inputForm && (
            <form
              className="flex items-center gap-1.5"
              onSubmit={(e) => {
                e.preventDefault()
                inputForm.onSubmit()
              }}
            >
              <label className="sr-only" htmlFor={'phone-input-' + ownerLabel}>
                {inputForm.label}
              </label>
              <input
                id={'phone-input-' + ownerLabel}
                type="text"
                value={inputForm.value}
                disabled={inputForm.disabled}
                placeholder={inputForm.placeholder}
                onChange={(e) => inputForm.onChange(e.target.value)}
                className="h-10 min-w-0 flex-1 rounded-full border border-[var(--border-strong)] bg-[var(--surface-subtle)] px-3 text-xs text-[var(--ink)] placeholder:text-[var(--ink-faint)]"
              />
              <button
                type="submit"
                disabled={inputForm.disabled || !inputForm.value.trim()}
                aria-label="Send spoken reply"
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                <SendIcon size={14} aria-hidden="true" />
              </button>
            </form>
          )}

          {/* Circular Smartphone 3x4 Keypad */}
          {showKeypad && onDigit && (
            <div className="space-y-1.5">
              {keypadDisplay !== undefined && (
                <div className="flex h-8 items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3">
                  <span className="num text-xs font-semibold tracking-wider text-[var(--ink)]">
                    {keypadDisplay || 'Enter ETA + #'}
                  </span>
                  {onBackspace && keypadDisplay.length > 0 && (
                    <button
                      type="button"
                      onClick={onBackspace}
                      aria-label="Delete last digit"
                      className="inline-flex h-6 w-6 items-center justify-center rounded-full text-[var(--ink-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
                    >
                      <Delete size={12} aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}
              <div className="grid grid-cols-3 justify-items-center gap-1.5">
                {DIAL_KEYS.map(([digit, letters]) => {
                  const highlighted = highlightDigit === digit
                  return (
                    <button
                      key={digit}
                      type="button"
                      aria-label={'Keypad ' + digit}
                      onClick={() => {
                        if (soundEnabled) playDtmf(digit)
                        onDigit(digit)
                      }}
                      className={
                        'flex h-11 w-16 flex-col items-center justify-center rounded-full border text-[var(--ink)] hover:bg-[var(--surface-hover)] ' +
                        (highlighted
                          ? 'border-2 border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'border-[var(--border)] bg-[var(--surface-subtle)]')
                      }
                    >
                      <span className="num text-sm font-bold leading-none">{digit}</span>
                      {letters && (
                        <span className="mt-0.5 text-[8px] font-semibold tracking-widest text-[var(--ink-faint)]">
                          {letters}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {/* Bottom Phone Call Controls + Home Bar */}
          <div className="space-y-2 pt-1">
            {callState === 'ringing' && (
              <div className="flex items-center justify-around py-2">
                <div className="flex flex-col items-center gap-1.5">
                  <button
                    type="button"
                    aria-label={'Decline call on ' + ownerLabel}
                    onClick={onDecline}
                    className="inline-flex h-14 w-14 items-center justify-center rounded-full bg-[var(--crimson)] text-white shadow-sm hover:opacity-90"
                  >
                    <PhoneOff size={20} aria-hidden="true" />
                  </button>
                  <span className="text-[11px] font-semibold text-[var(--ink-muted)]">Decline</span>
                </div>
                <div className="flex flex-col items-center gap-1.5">
                  <button
                    type="button"
                    aria-label={'Answer call on ' + ownerLabel}
                    onClick={onAnswer}
                    className="inline-flex h-14 w-14 items-center justify-center rounded-full bg-[var(--emerald)] text-white shadow-sm hover:opacity-90"
                  >
                    <Phone size={20} aria-hidden="true" />
                  </button>
                  <span className="text-[11px] font-semibold text-[var(--ink)]">Answer</span>
                </div>
              </div>
            )}

            {callState === 'active' && (
              <div className="space-y-2">
                <div className="flex items-center justify-around">
                  <button
                    type="button"
                    onClick={onToggleMute}
                    aria-pressed={muted}
                    disabled={!onToggleMute}
                    className="flex flex-col items-center gap-1 text-[10px] font-medium text-[var(--ink-muted)] disabled:opacity-50"
                  >
                    <span
                      className={
                        'inline-flex h-11 w-11 items-center justify-center rounded-full border ' +
                        (muted
                          ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--ink)]')
                      }
                    >
                      {muted ? <MicOff size={15} aria-hidden="true" /> : <Mic size={15} aria-hidden="true" />}
                    </span>
                    <span>{muted ? 'Unmute' : 'Mute'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={onToggleKeypad}
                    aria-expanded={showKeypad}
                    disabled={!onToggleKeypad}
                    className="flex flex-col items-center gap-1 text-[10px] font-medium text-[var(--ink-muted)] disabled:opacity-50"
                  >
                    <span
                      className={
                        'inline-flex h-11 w-11 items-center justify-center rounded-full border ' +
                        (showKeypad
                          ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--ink)]')
                      }
                    >
                      <Grid2X2 size={15} aria-hidden="true" />
                    </span>
                    <span>Keypad</span>
                  </button>

                  <div className="flex flex-col items-center gap-1 text-[10px] font-medium text-[var(--ink-muted)]">
                    <span className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--ink)]">
                      <Volume2 size={15} aria-hidden="true" />
                    </span>
                    <span>Speaker</span>
                  </div>
                </div>

                {onHangUp && (
                  <div className="flex justify-center">
                    <button
                      type="button"
                      aria-label={'Hang up on ' + ownerLabel}
                      onClick={onHangUp}
                      className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-[var(--crimson)] text-white shadow-sm hover:opacity-90"
                    >
                      <PhoneOff size={18} aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {footerSlot}

            <div className="flex justify-center pt-1" aria-hidden="true">
              <span className="h-1 w-24 rounded-full bg-[var(--border-strong)]" />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
