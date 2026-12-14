'use client'

import { Moon, Phone, PhoneIncoming, ShieldAlert } from 'lucide-react'

export type OrbState = 'idle' | 'connecting' | 'listening' | 'speaking' | 'ringing' | 'ended' | 'blocked'

const sizes = {
  sm: { box: 'h-16 w-16', core: 'h-9 w-9', barMax: 16, icon: 15 },
  md: { box: 'h-24 w-24', core: 'h-14 w-14', barMax: 20, icon: 20 },
  lg: { box: 'h-28 w-28', core: 'h-16 w-16', barMax: 24, icon: 22 },
} as const

const labels: Record<OrbState, string> = {
  idle: 'Ready',
  connecting: 'Connecting',
  listening: 'Listening',
  speaking: 'Nora speaking',
  ringing: 'Ringing',
  ended: 'Call ended',
  blocked: 'Safety hold',
}

export function LiveVoiceOrb({
  state,
  size = 'md',
  label,
}: {
  state: OrbState
  size?: 'sm' | 'md' | 'lg'
  label?: string
}) {
  const s = sizes[size]
  const active = state === 'speaking' || state === 'listening' || state === 'connecting'
  const ringing = state === 'ringing'
  const blocked = state === 'blocked'
  const text = label ?? labels[state]

  const coreStyle = blocked
    ? 'bg-[radial-gradient(circle_at_35%_30%,#ef4444_0%,#b91c1c_65%,#7f1d1d_100%)] text-white shadow-sm'
    : state === 'ended'
      ? 'border border-[var(--border-strong)] bg-[var(--surface-subtle)] text-[var(--ink-muted)]'
      : 'bg-[radial-gradient(circle_at_35%_30%,#fbbf24_0%,#b45309_62%,#78350f_100%)] text-white shadow-sm'

  const ringBorder = blocked
    ? 'border-[var(--crimson-border)]'
    : state === 'ended'
      ? 'border-[var(--border)]'
      : 'border-[var(--accent-border)]'

  return (
    <div className="flex flex-col items-center gap-2">
      <div
        className={
          'relative flex items-center justify-center ' +
          s.box +
          (active ? ' nj-orb--active speaking' : ringing ? ' nj-orb--ringing' : '')
        }
        aria-hidden="true"
      >
        <span className={'nj-orb-ring nj-orb-ring-1 absolute inset-0 rounded-full border ' + ringBorder} />
        <span className={'nj-orb-ring nj-orb-ring-2 absolute inset-2 rounded-full border ' + ringBorder} />
        <div
          className={
            'nj-orb-core relative flex items-center justify-center rounded-full transition-colors ' +
            s.core +
            ' ' +
            coreStyle
          }
        >
          {blocked ? (
            <ShieldAlert size={s.icon} />
          ) : ringing ? (
            <PhoneIncoming size={s.icon} />
          ) : state === 'ended' ? (
            <Moon size={s.icon} />
          ) : state === 'speaking' || state === 'listening' ? (
            <svg className="wave h-5 w-8" viewBox="0 0 84 44" aria-hidden="true">
              {[12, 24, 38, 24, 12].map((height, i) => (
                <rect
                  key={String(i) + ':' + height}
                  x={i * 15 + 7}
                  y={(44 - height) / 2}
                  width="6"
                  height={height}
                  rx="3"
                  style={{ fill: 'currentColor' }}
                />
              ))}
            </svg>
          ) : (
            <Phone size={s.icon} />
          )}
        </div>
      </div>
      <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
        {text}
      </span>
    </div>
  )
}
