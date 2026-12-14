'use client'

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, Headphones, Mic, Phone, Send as SendIcon, X } from 'lucide-react'
import { hush, request, say, type Chat, type Config, type Send } from '../lib/client-api.ts'
import { statements } from '../../../../packages/simulator/scenarios.ts'
import type { Intake } from '../../../../packages/core/intake.ts'
import type { Role } from '../../../../packages/core/calls.ts'
import { Verification } from './Phone.tsx'

const initialText = "Maple Court demo. I'm Nora, an AI assistant. What’s going on?"

function replies(draft: Intake | null) {
  const suggestions = [statements.leak, 'My dishwasher won’t drain.', statements.gas, statements.spanish]
  if (!draft || draft.asked === 'category') return suggestions
  if (draft.phase === 'unit') return ['3B', '2B', '1A']
  if (draft.asked === 'water_source') return ['Ceiling', 'Pipe', 'Sink']
  if (draft.asked === 'power_scope') return ['Whole building', 'Just my unit']
  if (draft.asked === 'outdoor_temp_f') return ['32 degrees', '48 degrees', '95 degrees']
  if (draft.asked === 'lock_issue') return ['I’m locked out', 'I can’t lock the door']
  return draft.language === 'es' ? ['Sí', 'No'] : ['Yes', 'No']
}

export function Dialog({
  title,
  close,
  children,
}: {
  title: string
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const trigger = document.activeElement
    const d = ref.current!
    d.showModal()
    return () => {
      d.close()
      if (trigger instanceof HTMLElement) trigger.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      ref={ref}
      className="nj-dialog"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      aria-labelledby="dialog-title"
      onPointerDown={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="p-5">
        <div className="mb-4 flex items-center justify-between border-b border-[var(--border)] pb-3">
          <h2 id="dialog-title" className="m-0 text-base font-semibold text-[var(--ink)]">
            {title}
          </h2>
          <button
            type="button"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface)] text-[var(--ink-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
            aria-label="Close"
            onClick={close}
          >
            <X size={16} />
          </button>
        </div>
        <div className="flex flex-col gap-3">{children}</div>
      </div>
    </dialog>
  )
}

type Recognition = {
  start: () => void
  abort: () => void
  lang: string
  onresult: (evt: { results: { transcript: string }[][] }) => void
  onerror: () => void
  onend: () => void
}
type Recognizer = new () => Recognition

type Props = {
  config: Config
  theme: 'light' | 'dark'
  linked: boolean
  priorVoice: boolean
  send: Send
  close: () => void
  complete: (id: string, chat: Chat[]) => void
  startLive: (proof: string, tech: boolean, role: Role) => void
  techDemo: () => void
  sound: boolean
}

export function CallDialog({
  config,
  theme,
  linked,
  priorVoice,
  send,
  close,
  complete,
  startLive,
  techDemo,
  sound,
}: Props) {
  const [mode, setMode] = useState(config.phone || config.browser ? 'phone' : 'sim')
  const [tech, setTech] = useState(false)
  const [proof, setProof] = useState('')
  const [link, setLink] = useState<{ code: string; expires: number }>()
  const [role, setRole] = useState<Role>(linked ? 'resident' : 'report')
  const [text, setText] = useState('')
  const [chat, setChat] = useState<Chat[]>([])
  const [draft, setDraft] = useState<Intake | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [listening, setListening] = useState(false)
  const recog = useRef<Recognition | null>(null)
  const area = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [speechSupported, setSpeechSupported] = useState(false)

  useEffect(() => {
    const w = window as Window & { SpeechRecognition?: Recognizer; webkitSpeechRecognition?: Recognizer }
    setSpeechSupported(!!(w.SpeechRecognition ?? w.webkitSpeechRecognition))
  }, [])

  useEffect(() => {
    if (!link) return
    const timer = setTimeout(() => setLink(undefined), Math.max(0, link.expires - Date.now()))
    return () => clearTimeout(timer)
  }, [link])

  useEffect(
    () => () => {
      recog.current?.abort()
      hush()
    },
    [],
  )

  useEffect(() => {
    if (chat.length && area.current) area.current.scrollTop = area.current.scrollHeight
  }, [chat.length])

  async function linkPhone() {
    setBusy(true)
    setError('')
    try {
      setLink(await request<{ code: string; expires: number }>('pair', 'POST', { role }))
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function submit(value: string) {
    if (!value.trim() || busy) return
    setError('')
    setBusy(true)
    hush()
    try {
      let before = draft
      if (!before) before = (await send({ kind: 'start', language: 'en' })).data.draft!
      const result = await send({ kind: 'turn', text: value, index: before.turns })
      const next = result.data.draft!
      const transcript = [
        ...(chat.length ? chat : [{ name: 'Nora', text: before.reply, time: Date.now() }]),
        { name: 'Resident', text: value, time: Date.now() },
        { name: 'Nora', text: next.reply, time: Date.now() },
      ]
      setChat(transcript)
      setDraft(next)
      setText('')
      if (result.id) complete(result.id, transcript)
      else if (sound || recog.current) say(next.reply, next.language)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  function mic() {
    if (listening) {
      recog.current?.abort()
      return
    }
    const w = window as Window & { SpeechRecognition?: Recognizer; webkitSpeechRecognition?: Recognizer }
    const Speech = w.SpeechRecognition ?? w.webkitSpeechRecognition
    if (!Speech) return
    hush()
    setError('')
    const rec = new Speech()
    recog.current = rec
    rec.lang = draft?.language === 'es' ? 'es-US' : 'en-US'
    rec.onresult = (e) => {
      const result = e.results[0]?.[0]?.transcript
      if (result) void submit(result)
    }
    rec.onerror = () => setError('Could not hear that. Try typing or choose a reply.')
    rec.onend = () => setListening(false)
    try {
      rec.start()
      setListening(true)
    } catch {
      rec.onerror()
    }
  }

  const hasPhone = config.phone || config.browser

  return (
    <Dialog title="Try a call" close={close}>
      {hasPhone && (
        <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-1">
          <button
            type="button"
            aria-pressed={mode === 'phone'}
            className={
              'rounded-md py-1.5 text-xs font-semibold transition-colors ' +
              (mode === 'phone'
                ? 'bg-[var(--surface)] text-[var(--ink)] shadow-xs border border-[var(--border)]'
                : 'text-[var(--ink-muted)] hover:text-[var(--ink)]')
            }
            onClick={() => setMode('phone')}
          >
            Twilio Voice
          </button>
          <button
            type="button"
            aria-pressed={mode === 'sim'}
            className={
              'rounded-md py-1.5 text-xs font-semibold transition-colors ' +
              (mode === 'sim'
                ? 'bg-[var(--surface)] text-[var(--ink)] shadow-xs border border-[var(--border)]'
                : 'text-[var(--ink-muted)] hover:text-[var(--ink)]')
            }
            onClick={() => setMode('sim')}
          >
            Simulation
          </button>
        </div>
      )}

      {mode === 'phone' ? (
        <div className="space-y-3 text-sm text-[var(--ink-muted)]">
          {priorVoice && (
            <label className="block space-y-1 text-xs font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
              <span>Call as</span>
              <select
                value={role}
                disabled={busy || !!link}
                onChange={(e) => setRole(e.target.value as Role)}
                className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm font-medium normal-case tracking-normal text-[var(--ink)]"
              >
                {!linked && <option value="report">Resident · New report</option>}
                <option value="resident">Resident · Check status</option>
                <option value="technician">Jordan · Manage a job</option>
                <option value="manager">Manager · Brief &amp; approvals</option>
              </select>
            </label>
          )}
          <p className="m-0 leading-relaxed text-[var(--ink-muted)]">
            {role === 'report'
              ? 'Report a fictional issue in unit 3B. Stay on this page for return calls.'
              : linked
                ? 'Call from the same number with a fresh code. To start over, clear your session from Ticket log.'
                : 'This call uses the Twilio tickets in your current session.'}
          </p>
          {config.browser && config.siteKey && !linked && !link && (
            <div className="space-y-3 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
              {role === 'report' &&
                (config.callbacks ? (
                  <label className="flex cursor-pointer items-start gap-2.5 text-xs leading-relaxed text-[var(--ink)]">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
                      checked={tech}
                      onChange={(e) => setTech(e.target.checked)}
                    />
                    <span>Be the technician. I agree to receive the AI job offer in this browser.</span>
                  </label>
                ) : (
                  <p className="m-0 text-xs text-[var(--ink-muted)]">Demo callbacks are paused.</p>
                ))}
              <Verification siteKey={config.siteKey} theme={theme} verified={setProof} />
              <button
                type="button"
                className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                disabled={!proof || busy}
                onClick={() => startLive(proof, tech && config.callbacks && role === 'report', role)}
              >
                <Phone size={15} aria-hidden="true" />
                Call from your browser
              </button>
            </div>
          )}
          {config.phone && (
            <p className="m-0 text-xs leading-relaxed text-[var(--ink-muted)]">
              Call the US demo line{' '}
              <a className="font-semibold text-[var(--accent)] underline" href={'tel:' + config.phone}>
                {config.phone}
              </a>
              . Carrier fees may apply. Phone callbacks are limited to approved testers.
            </p>
          )}
          {config.phone &&
            (linked || (!priorVoice && role === 'report')) &&
            (link ? (
              <div
                className="phonecode rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] p-3.5 text-center"
                role="status"
              >
                <b className="block text-xs font-semibold text-[var(--ink)]">
                  Dial now and enter this code when asked
                </b>
                <strong className="num mt-1.5 block text-2xl tracking-wider text-[var(--accent)]">
                  {link.code.slice(0, 4)} {link.code.slice(4)}
                </strong>
                <small className="mt-1 block text-xs text-[var(--ink-muted)]">
                  Private to this session. Expires at {new Date(link.expires).toLocaleTimeString()}. Never
                  enter someone else’s code.
                </small>
              </div>
            ) : (
              <button
                type="button"
                className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
                disabled={busy}
                onClick={() => void linkPhone()}
              >
                Follow a phone call on this screen
              </button>
            ))}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
            <span className="font-semibold uppercase tracking-wider text-[var(--accent)]">
              Private simulation
            </span>
            <span>No phone number needed</span>
          </div>
          <p className="m-0 text-sm text-[var(--ink-muted)]">
            Play the resident, then take the job as Jordan.
          </p>
          <div
            className="max-h-56 space-y-2.5 overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-sm"
            ref={area}
            role="log"
            aria-live="polite"
          >
            {chat.length ? (
              chat.map((l) => (
                <p key={l.name + l.time + l.text} className="m-0 leading-relaxed text-[var(--ink)]">
                  <b className={l.name === 'Nora' ? 'text-[var(--accent)]' : 'text-[var(--ink)]'}>{l.name}:</b>{' '}
                  {l.text}
                </p>
              ))
            ) : (
              <p className="m-0 leading-relaxed text-[var(--ink)]">
                <b className="text-[var(--accent)]">Nora:</b> {initialText}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {replies(draft).map((x) => (
              <button
                type="button"
                disabled={busy || listening}
                key={x}
                className="rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1.5 text-left text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
                onClick={() => void submit(x)}
              >
                {x}
              </button>
            ))}
          </div>
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              void submit(text)
            }}
          >
            <input
              aria-label="Resident reply"
              ref={input}
              placeholder={listening ? 'Listening…' : 'Type a reply'}
              maxLength={600}
              value={text}
              onChange={(e) => setText(e.target.value)}
              disabled={busy}
              className="min-w-0 flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)] placeholder:text-[var(--ink-faint)]"
            />
            {speechSupported && (
              <button
                type="button"
                disabled={busy}
                aria-label={listening ? 'Stop listening' : 'Speak a reply'}
                aria-pressed={listening}
                onClick={mic}
                className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[var(--border-strong)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-hover)]"
              >
                <Mic size={16} />
              </button>
            )}
            <button
              type="submit"
              className="inline-flex h-9 w-9 items-center justify-center rounded-md bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
              aria-label="Send reply"
              disabled={busy || !text.trim()}
            >
              <SendIcon size={15} />
            </button>
          </form>
          <small className="block text-xs text-[var(--ink-faint)]">
            Use fictional details only.
            {speechSupported ? ' Your browser may send speech to its recognition service.' : ''}
          </small>
          {!draft && (
            <button
              type="button"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--accent)] hover:underline"
              onClick={techDemo}
            >
              <Headphones size={15} aria-hidden="true" />
              Skip to the technician role
              <ArrowRight size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {error && (
        <p className="m-0 text-xs font-medium text-[var(--crimson)]" role="alert">
          {error}
        </p>
      )}
      <p className="m-0 border-t border-[var(--border)] pt-3 text-[11px] leading-normal text-[var(--ink-faint)]">
        Demo only. No emergency services or real technicians are contacted. For an emergency in the US, call
        911.
      </p>
    </Dialog>
  )
}
