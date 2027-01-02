'use client'

import { type ReactNode, useState } from 'react'
import type { Expects } from '../../../../packages/core/devices.ts'
import { tone } from '../lib/sound.ts'
import { HangUpIcon, KeypadIcon, Mark, MicIcon, PhoneIcon } from './Icons.tsx'

export type HandsetProps = {
  /** Whose phone this is. */
  owner: string
  state: 'idle' | 'connecting' | 'ringing' | 'active'
  title: string
  note?: ReactNode
  /** What Nora is asking, so one tap can answer it. */
  expects?: Expects
  /** The call wants keypad input, so the keypad opens by itself. */
  keypad?: boolean
  hint?: string
  /** The key to press now. */
  next?: string
  /** Digits typed so far, when this side keeps track of them. */
  typed?: string
  muted?: boolean
  onAnswer?: () => void
  onDecline?: () => void
  onHangUp?: () => void
  onMute?: () => void
  onDigit?: (digit: string) => void
  children?: ReactNode
}

const answers = {
  decision: [
    ['1', 'I’ll take it'],
    ['2', 'I can’t make it'],
  ],
  confirm: [
    ['1', 'Yes, that’s right'],
    ['2', 'Change it'],
  ],
} as const

export function Handset(p: HandsetProps) {
  const [shown, setShown] = useState<boolean>()
  const open = (shown ?? p.keypad ?? false) && p.state === 'active' && !!p.onDigit
  const press = (digits: string) => {
    for (const [i, d] of [...digits].entries()) setTimeout(() => tone(d), i * 170)
    p.onDigit?.(digits)
  }
  const action = (
    name: string,
    label: string,
    icon: ReactNode,
    onClick?: () => void,
    tint = '',
    rest: object = {},
  ) => (
    <button type="button" className={'dial ' + tint} onClick={onClick} aria-label={label} {...rest}>
      <span>{icon}</span>
      {name}
    </button>
  )
  return (
    <section
      aria-label={p.owner}
      data-phone={p.state}
      className={p.state === 'idle' ? undefined : 'handset dark'}
    >
      <p className="text-soft">{p.owner}</p>
      {p.state !== 'idle' && (
        <span className="face" aria-hidden="true">
          <Mark size={42} />
        </span>
      )}
      <h2 className="mt-1 text-[1.7rem]" role={p.state === 'ringing' ? 'alert' : undefined}>
        {p.title}
      </h2>
      {p.note && <div className="mt-2 leading-snug text-soft">{p.note}</div>}

      {p.state === 'ringing' && (
        <div className="dials">
          {p.onDecline &&
            action(
              'Decline',
              'Decline call on ' + p.owner,
              <HangUpIcon size={30} />,
              p.onDecline,
              'dial-stop',
            )}
          {action('Answer', 'Answer call on ' + p.owner, <PhoneIcon size={30} />, p.onAnswer, 'dial-go')}
        </div>
      )}

      {p.state === 'active' && p.expects && p.expects !== 'eta' && p.onDigit && (
        <div className="mt-5 grid gap-2.5">
          {answers[p.expects].map(([digit, text], i) => (
            <button
              type="button"
              key={digit}
              className={'btn min-h-14 justify-between ' + (i ? '' : 'btn-main')}
              onClick={() => press(digit)}
            >
              {text}
              <span className="font-[450]">press {digit}</span>
            </button>
          ))}
        </div>
      )}
      {p.state === 'active' && p.expects === 'eta' && p.onDigit && (
        <fieldset className="mt-5">
          <legend className="mb-2 w-full">How long until you get there?</legend>
          <div className="grid grid-cols-3 gap-2.5">
            {['15', '27', '45'].map((m) => (
              <button type="button" key={m} className="btn min-h-14 px-2" onClick={() => press(m + '#')}>
                {m} min
              </button>
            ))}
          </div>
        </fieldset>
      )}

      {p.children}

      {open && (
        <div className="mt-4">
          {p.typed !== undefined && (
            <output
              className="mb-3 block h-10 text-center text-[2rem] font-[680] leading-10 tabular-nums"
              aria-label="Typed digits"
            >
              {p.typed || <span className="text-[1rem] font-normal text-soft">{p.hint}</span>}
            </output>
          )}
          <div className="keys">
            {[...'123456789*0#'].map((d) => (
              <button
                type="button"
                key={d}
                aria-label={'Keypad ' + d}
                data-hint={p.next === d || undefined}
                onClick={() => press(d)}
              >
                {d}
              </button>
            ))}
          </div>
        </div>
      )}

      {p.state !== 'idle' && p.state !== 'ringing' && (p.onMute || p.onHangUp) && (
        <div className="dials">
          {p.onMute &&
            action(
              p.muted ? 'Unmute' : 'Mute',
              p.muted ? 'Unmute' : 'Mute',
              <MicIcon size={26} off={p.muted} />,
              p.onMute,
              '',
              {
                'aria-pressed': p.muted,
              },
            )}
          {p.onDigit &&
            !p.keypad &&
            action('Keypad', 'Keypad', <KeypadIcon size={26} />, () => setShown(!open), '', {
              'aria-expanded': open,
            })}
          {p.onHangUp &&
            action('Hang up', 'Hang up on ' + p.owner, <HangUpIcon size={28} />, p.onHangUp, 'dial-stop')}
        </div>
      )}
    </section>
  )
}
