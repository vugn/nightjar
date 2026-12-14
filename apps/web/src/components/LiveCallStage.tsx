'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { KeyRound, Lock, Moon, Phone, Play, Sun } from 'lucide-react'
import { active } from '../../../../packages/dispatch/state.ts'
import type { Role } from '../../../../packages/core/calls.ts'
import { describeIssue } from '../../../../packages/triage/facts.ts'
import { request, status } from '../lib/client-api.ts'
import { useDesk } from './DeskProvider.tsx'
import { LiveTranscriptPanel, type TranscriptEntry, type TranscriptLeg } from './LiveTranscriptPanel.tsx'
import { PhoneDevice, type PhoneAlert } from './PhoneDevice.tsx'
import { Verification } from './Phone.tsx'
import type { OrbState } from './LiveVoiceOrb.tsx'

export function LiveCallStage({ onReplayDemo }: { onReplayDemo: () => void }) {
  const { session, theme, toggleTheme, busy, phone, unlockJudge, lockJudge } = useDesk()
  const [judgeCode, setJudgeCode] = useState('')
  const [judgeError, setJudgeError] = useState('')
  const [proof, setProof] = useState('')
  const [asTech, setAsTech] = useState(true)
  const [dialRole, setDialRole] = useState<Role>('report')
  const [pairCode, setPairCode] = useState<{ code: string; expires: number; inboundAtIssue: number }>()
  const [pairError, setPairError] = useState('')
  const [keypadOpen, setKeypadOpen] = useState(false)
  const [userToggledKeypad, setUserToggledKeypad] = useState(false)

  const data = session?.data
  const config = session?.config
  const inboundCount = data?.calls.filter((c) => c.leg === 'inbound').length ?? 0

  useEffect(() => {
    if (pairCode && inboundCount > pairCode.inboundAtIssue) setPairCode(undefined)
  }, [inboundCount, pairCode])

  useEffect(() => {
    if (data?.linked && dialRole === 'report') setDialRole('resident')
  }, [data?.linked, dialRole])

  const autoKeypad =
    data?.intake?.phase === 'consent' ||
    data?.intake?.phase === 'tech' ||
    phone.leg === 'tech' ||
    phone.leg === 'arrival'

  useEffect(() => {
    if (!userToggledKeypad) setKeypadOpen(Boolean(autoKeypad))
  }, [autoKeypad, userToggledKeypad])

  useEffect(() => {
    if (phone.phase === 'offline' || phone.phase === 'ready') setUserToggledKeypad(false)
  }, [phone.phase])

  if (!session || !data || !config) return null

  const hasTwilio = Boolean(config.browser || config.phone)
  const judgeLocked = Boolean(config.judgeGate && !session.judgeUnlocked)
  const voiceTicket = data.tickets.find((t) => t.channel === 'voice')
  const activeOffer = voiceTicket ? active(voiceTicket) : undefined
  const activeLeg = phone.leg

  async function handleUnlockJudge(e: React.FormEvent) {
    e.preventDefault()
    setJudgeError('')
    try {
      await unlockJudge(judgeCode)
      setJudgeCode('')
    } catch (err) {
      setJudgeError((err as Error).message)
    }
  }

  async function requestPin() {
    setPairError('')
    const before = inboundCount
    try {
      const issued = await request<{ code: string; expires: number }>('pair', 'POST', { role: dialRole })
      setPairCode({ ...issued, inboundAtIssue: before })
    } catch (err) {
      setPairError((err as Error).message)
    }
  }

  // Merge live voice deltas + persistent multi-leg transcript events (inbound -> tech -> callback -> arrival)
  const persistentEntries: TranscriptEntry[] = []
  let hasInboundEvents = false
  let hasCallbackLine = false
  if (voiceTicket) {
    for (const ev of data.events) {
      if (ev.ticket !== voiceTicket.id) continue
      if (ev.kind === 'transcript.line') {
        const detail = ev.detail as { speaker?: string; leg?: TranscriptLeg } | undefined
        const leg = detail?.leg ?? 'inbound'
        if (leg === 'inbound') hasInboundEvents = true
        if (leg === 'callback') hasCallbackLine = true
        persistentEntries.push({
          id: 'ev-' + ev.id,
          speaker: detail?.speaker || 'Nora',
          text: ev.text,
          leg,
          reveal: leg !== 'inbound' && (detail?.speaker?.startsWith('Nora') ?? false),
        })
      } else if (ev.kind === 'callback.delivered' && !hasCallbackLine) {
        hasCallbackLine = true
        persistentEntries.push({
          id: 'cb-' + ev.id,
          speaker: 'Nora · Callback',
          text: ev.text,
          leg: 'callback',
          reveal: true,
        })
      }
    }
  }

  const ivrInbound =
    data.calls.some((c) => c.leg === 'inbound' && c.ended === null && c.provider === 'ivr') ||
    data.intake?.phase === 'consent' ||
    data.intake?.phase === 'tech'

  const intakeTranscript = data.intake?.transcript ?? []
  const liveIntakeEntries: TranscriptEntry[] = intakeTranscript.map((l, i) => ({
    id: 'live-' + i + '-' + l.at,
    speaker: l.speaker,
    text: l.text,
    leg: 'inbound',
    streaming: i === intakeTranscript.length - 1 && !ivrInbound,
    reveal: ivrInbound && l.speaker.startsWith('Nora'),
  }))

  const combinedEntries: TranscriptEntry[] = !data.intake
    ? persistentEntries
    : !voiceTicket
      ? liveIntakeEntries
      : hasInboundEvents
        ? [...persistentEntries, ...liveIntakeEntries]
        : [...liveIntakeEntries, ...persistentEntries]

  const callerName = data.intake?.residentName || voiceTicket?.residentName
  const callerUnit =
    data.intake?.unit || (voiceTicket && voiceTicket.unit !== 'Unconfirmed' ? voiceTicket.unit : undefined)
  const residentOwnerLabel =
    'RESIDENT PHONE' +
    (callerName ? ' · ' + callerName.toUpperCase() : '') +
    (callerUnit ? ' · UNIT ' + callerUnit.toUpperCase() : '')

  let ownerLabel = residentOwnerLabel
  let subLabel = hasTwilio ? 'Harborview Lofts · Twilio Live' : 'Twilio offline'
  let callState: 'idle' | 'ringing' | 'active' | 'ended' = 'idle'
  let orbState: OrbState = 'idle'
  let orbLabel = hasTwilio ? 'Ready' : 'Offline'
  let alertCard: PhoneAlert | undefined

  if (phone.phase === 'ringing') {
    callState = 'ringing'
    orbState = 'ringing'
    if (activeLeg === 'tech') {
      ownerLabel = 'TECHNICIAN PHONE · JORDAN LEE'
      subLabel = 'Job offer for Jordan'
      orbLabel = 'Incoming job'
      alertCard = {
        badge: 'LIVE TWILIO',
        title: voiceTicket
          ? describeIssue(voiceTicket.triage.inputs) +
            (callerName ? ' · ' + callerName : '') +
            ' · Unit ' +
            voiceTicket.unit
          : 'Job offer for Jordan',
        subtitle: 'Tap Answer, press 1 to accept, then enter minutes followed by #.',
        tone: 'amber',
      }
    } else if (activeLeg === 'arrival') {
      subLabel = 'Arrival check'
      orbLabel = 'Arrival check'
      alertCard = {
        badge: 'LIVE TWILIO',
        title: 'Arrival verification call',
        subtitle: 'Answer and press 1 if arrived or 2 to re-dispatch.',
        tone: 'amber',
      }
    } else {
      subLabel = 'Resident update'
      orbLabel = 'Incoming callback'
      alertCard = {
        badge: 'LIVE TWILIO',
        title: 'Resident ETA callback',
        subtitle: 'Tap Answer to hear Nora confirm the technician ETA.',
        tone: 'emerald',
      }
    }
  } else if (phone.phase === 'connecting' || phone.phase === 'active' || Boolean(data.intake)) {
    callState = 'active'
    orbState = phone.phase === 'connecting' && !data.intake ? 'connecting' : 'speaking'
    if (activeLeg === 'tech') {
      ownerLabel = 'TECHNICIAN PHONE · JORDAN LEE'
      subLabel = 'Live Dispatch Offer'
      orbLabel = 'Press 1 then ETA #'
      alertCard = {
        badge: 'JOB OFFER',
        title: 'On-call assignment',
        subtitle: 'Press 1 to accept, then dial arrival minutes + #.',
        tone: 'amber',
      }
    } else if (activeLeg === 'callback') {
      subLabel = 'Resident update · Twilio Live'
      orbLabel = 'Nora speaking'
    } else if (activeLeg === 'arrival') {
      subLabel = 'Arrival check · Press 1 or 2'
      orbLabel = 'Arrival check'
    } else {
      subLabel = data.linked ? 'Phone linked · Twilio Live' : 'Live Voice Intake'
      orbLabel =
        phone.phase === 'connecting' && !data.intake
          ? 'Connecting Twilio'
          : data.intake?.phase === 'consent' || data.intake?.phase === 'tech'
            ? 'Keypad confirmation'
            : data.intake?.phase === 'name'
              ? 'Ask caller name'
              : data.intake?.phase === 'confirm'
                ? 'Check the address'
                : 'Listening'
      if (data.intake) {
        alertCard = {
          badge: orbLabel,
          title: 'Current prompt',
          subtitle: data.intake.reply,
          tone: 'amber',
        }
      }
    }
  } else if (data.linked && !voiceTicket) {
    orbState = 'connecting'
    orbLabel = 'Phone linked'
    subLabel = 'Live PSTN Call Paired'
    alertCard = {
      badge: 'PHONE LINKED',
      title: 'Phone linked to this screen',
      subtitle: 'Complete the call on your phone keypad to see dispatch here.',
      tone: 'emerald',
    }
  } else if (phone.phase === 'ready' && voiceTicket && activeOffer?.status === 'OFFERED') {
    orbState = 'connecting'
    orbLabel = 'Dispatching'
    subLabel = 'Calling ' + activeOffer.staff.name
    alertCard = {
      badge: '#' + voiceTicket.ref,
      title: 'Dispatching ' + activeOffer.staff.name,
      subtitle: 'Keep this tab open to answer the return call.',
      tone: 'amber',
    }
  } else if (voiceTicket) {
    callState = 'ended'
    orbState = 'ended'
    orbLabel = status(voiceTicket.state)
    subLabel = 'Ticket #' + voiceTicket.ref
    alertCard = {
      badge: '#' + voiceTicket.ref,
      title: describeIssue(voiceTicket.triage.inputs) + ' · Unit ' + voiceTicket.unit,
      subtitle: voiceTicket.callback === 'delivered' ? 'Resident callback completed.' : status(voiceTicket.state),
      tone: voiceTicket.callback === 'delivered' ? 'emerald' : 'neutral',
    }
  } else if (!hasTwilio) {
    alertCard = {
      badge: 'OFFLINE',
      title: 'Twilio Voice offline',
      subtitle: 'Live calling is not configured in this environment.',
      tone: 'neutral',
    }
  }

  const etaLabel =
    voiceTicket?.eta && voiceTicket.eta > voiceTicket.updated
      ? Math.max(1, Math.round((voiceTicket.eta - voiceTicket.updated) / 60000)) + ' min'
      : undefined

  const transcriptStatus =
    callState === 'active'
      ? activeLeg === 'tech'
        ? 'Technician leg'
        : activeLeg === 'callback'
          ? 'Callback leg'
          : 'Streaming live'
      : callState === 'ringing'
        ? 'Ringing'
        : combinedEntries.length > 0
          ? 'All legs saved'
          : 'Ready'

  const dialerBlock = config.phone ? (
    <div className="space-y-2 text-left">
      <p className="m-0 text-xs text-[var(--ink-muted)]">
        Call US line{' '}
        <a className="num font-semibold text-[var(--accent)] underline" href={'tel:' + config.phone}>
          {config.phone}
        </a>
      </p>
      <div className="space-y-2">
        <label htmlFor="pair-role-select" className="block text-xs font-medium text-[var(--ink)]">
          Call as
        </label>
        <select
          id="pair-role-select"
          aria-label="Call as"
          value={dialRole}
          disabled={busy}
          onChange={(e) => setDialRole(e.target.value as Role)}
          className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 text-xs font-medium text-[var(--ink)]"
        >
          {!data.linked && <option value="report">Resident · New report</option>}
          <option value="resident">Resident · Check status</option>
          <option value="technician">Jordan · Manage a job</option>
          <option value="manager">Manager · Brief &amp; approvals</option>
        </select>
        <button
          type="button"
          disabled={busy}
          onClick={() => void requestPin()}
          className="inline-flex h-9 w-full items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)]"
        >
          Follow a phone call on this screen
        </button>
      </div>
      {pairCode && (
        <div role="status" className="phonecode rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] p-2 text-center">
          <b className="block text-[11px] font-semibold text-[var(--ink)]">Dial and enter code on keypad</b>
          <strong className="num block text-base font-bold tracking-wider text-[var(--accent)]">
            {pairCode.code.slice(0, 4)} {pairCode.code.slice(4)}
          </strong>
        </div>
      )}
      {pairError && (
        <p role="alert" className="m-0 text-xs text-[var(--crimson)]">
          {pairError}
        </p>
      )}
    </div>
  ) : null

  return (
    <div className="flex min-h-dvh flex-col bg-[var(--canvas)] text-[var(--ink)]">
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--surface)]">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-2 px-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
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
            <span className="hidden rounded border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink)] sm:inline-block">
              {hasTwilio ? 'Twilio Live' : 'Demo Offline'}
            </span>
          </div>

          <nav aria-label="Live controls" className="flex shrink-0 items-center gap-1.5 sm:gap-3">
            <button
              type="button"
              onClick={onReplayDemo}
              className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs font-medium text-[var(--ink-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)] sm:h-9"
            >
              <Play size={12} aria-hidden="true" />
              <span>Demo</span>
            </button>
            <Link
              href="/tickets"
              className="inline-flex h-8 items-center rounded-md px-2 text-xs font-medium text-[var(--ink-muted)] no-underline hover:bg-[var(--surface-hover)] hover:text-[var(--ink)] sm:h-9"
            >
              Records
            </Link>
            <Link
              href="/roster"
              className="hidden h-9 items-center rounded-md px-2 text-xs font-medium text-[var(--ink-muted)] no-underline hover:bg-[var(--surface-hover)] hover:text-[var(--ink)] sm:inline-flex"
            >
              Roster
            </Link>
            {config.judgeGate && session.judgeUnlocked && (
              <button
                type="button"
                onClick={() => void lockJudge()}
                aria-label="Lock judge access"
                title="Lock judge access"
                className="inline-flex h-8 items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--ink)] sm:h-9"
              >
                <Lock size={12} aria-hidden="true" />
                <span className="hidden sm:inline">Lock</span>
              </button>
            )}
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              aria-pressed={theme === 'dark'}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface)] text-[var(--ink-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)] sm:h-9 sm:w-9"
            >
              {theme === 'dark' ? <Sun size={15} aria-hidden="true" /> : <Moon size={15} aria-hidden="true" />}
            </button>
          </nav>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col items-center justify-center gap-4 px-4 py-6">
        {judgeLocked ? (
          <section className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-sm">
            <div className="mb-4 flex items-center gap-2 text-[var(--accent)]">
              <KeyRound size={20} aria-hidden="true" />
              <h1 className="m-0 font-display text-xl font-bold text-[var(--ink)]">Enter Judge Access Code</h1>
            </div>
            <p className="m-0 mb-5 text-sm leading-relaxed text-[var(--ink-muted)]">
              Unlock live Twilio Voice and OpenAI Realtime calling in this browser or from a US phone line.
            </p>
            <form onSubmit={(e) => void handleUnlockJudge(e)} className="space-y-3">
              <div>
                <label htmlFor="judge-code-input" className="mb-1.5 block text-xs font-semibold text-[var(--ink)]">
                  Judge access code
                </label>
                <input
                  id="judge-code-input"
                  type="password"
                  required
                  autoComplete="off"
                  placeholder="Enter passcode from Devpost"
                  value={judgeCode}
                  onChange={(e) => setJudgeCode(e.target.value)}
                  className="h-11 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-subtle)] px-3 text-sm text-[var(--ink)]"
                />
              </div>
              {judgeError && (
                <p role="alert" className="m-0 text-xs font-medium text-[var(--crimson)]">
                  {judgeError}
                </p>
              )}
              <button
                type="submit"
                disabled={busy || !judgeCode.trim()}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                <KeyRound size={15} aria-hidden="true" />
                <span>Unlock Live Call</span>
              </button>
            </form>
            <div className="mt-4 border-t border-[var(--border)] pt-3 text-center">
              <button
                type="button"
                onClick={onReplayDemo}
                className="text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--ink)]"
              >
                Back to guided demo
              </button>
            </div>
          </section>
        ) : (
          <div className="grid w-full max-w-[744px] grid-cols-1 items-start justify-items-center gap-6 lg:grid-cols-[312px_400px]">
            <div className="flex w-full max-w-[312px] flex-col items-center gap-3">
              <PhoneDevice
                ownerLabel={ownerLabel}
                subLabel={subLabel}
                callState={callState}
                orbState={orbState}
                orbLabel={orbLabel}
                alertCard={alertCard}
                showKeypad={callState === 'active' && keypadOpen}
                onDigit={callState === 'active' ? (d) => phone.sendDigits(d) : undefined}
                muted={phone.muted}
                onToggleMute={callState === 'active' ? () => phone.toggleMute() : undefined}
                onToggleKeypad={
                  callState === 'active'
                    ? () => {
                        setUserToggledKeypad(true)
                        setKeypadOpen((k) => !k)
                      }
                    : undefined
                }
                soundEnabled
                onAnswer={phone.phase === 'ringing' ? () => phone.accept() : undefined}
                onDecline={phone.phase === 'ringing' ? () => phone.reject() : undefined}
                onHangUp={callState === 'active' ? () => phone.disconnect() : undefined}
                footerSlot={
                  callState === 'idle' || callState === 'ended' ? (
                    <div className="space-y-2.5 pt-1">
                      {!hasTwilio && (
                        <button
                          type="button"
                          onClick={onReplayDemo}
                          className="inline-flex h-10 w-full items-center justify-center rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-4 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                        >
                          Back to interactive demo
                        </button>
                      )}

                      {phone.phase === 'ready' && (
                        <button
                          type="button"
                          onClick={() => phone.disconnect()}
                          className="inline-flex h-9 w-full items-center justify-center rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                        >
                          Disconnect
                        </button>
                      )}

                      {config.browser && config.siteKey && !data.linked && !pairCode && (
                        <div className="space-y-2 rounded-2xl border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5 text-left">
                          {dialRole === 'report' &&
                            (config.callbacks ? (
                              <label className="flex items-start gap-2 text-[11px] leading-snug text-[var(--ink)]">
                                <input
                                  type="checkbox"
                                  checked={asTech}
                                  onChange={(e) => setAsTech(e.target.checked)}
                                  className="mt-0.5 h-3.5 w-3.5 accent-[var(--accent)]"
                                />
                                <span>Be the technician (receive Jordan’s AI job offer in this browser)</span>
                              </label>
                            ) : (
                              <p className="m-0 text-xs text-[var(--ink-muted)]">Demo callbacks are paused.</p>
                            ))}
                          <Verification siteKey={config.siteKey} theme={theme} verified={setProof} />
                          <button
                            type="button"
                            disabled={!proof || busy}
                            onClick={() => void phone.start(proof, asTech && config.callbacks && dialRole === 'report', dialRole)}
                            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                          >
                            <Phone size={14} aria-hidden="true" />
                            <span>Call Nora Live</span>
                          </button>
                        </div>
                      )}

                      {dialerBlock &&
                        (config.browser ? (
                          <details className="rounded-2xl border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5 text-left">
                            <summary className="cursor-pointer text-xs font-semibold text-[var(--ink)]">
                              Dial from your phone instead
                            </summary>
                            <div className="mt-2.5">{dialerBlock}</div>
                          </details>
                        ) : (
                          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5">
                            {dialerBlock}
                          </div>
                        ))}
                    </div>
                  ) : undefined
                }
              />

              {voiceTicket && (
                <Link
                  href="/tickets"
                  className="num inline-flex w-full items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs font-medium text-[var(--ink-muted)] no-underline hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
                >
                  <span>
                    Ticket #{voiceTicket.ref} · {voiceTicket.triage.severity} · {status(voiceTicket.state)}
                  </span>
                  <span className="font-semibold text-[var(--accent)]">View full dispatch record</span>
                </Link>
              )}
            </div>

            <LiveTranscriptPanel
              entries={combinedEntries}
              active={callState === 'active' || callState === 'ringing'}
              statusText={transcriptStatus}
              callerName={callerName}
              unit={callerUnit}
              severity={voiceTicket?.triage.severity}
              eta={etaLabel}
            />
          </div>
        )}
      </main>
    </div>
  )
}
