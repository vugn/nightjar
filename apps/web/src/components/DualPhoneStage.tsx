'use client'

import { useEffect, useState } from 'react'
import { ArrowRight, Check, Headphones, Phone, RotateCcw, Users } from 'lucide-react'
import { active, type Ticket } from '../../../../packages/dispatch/state.ts'
import type { Intake } from '../../../../packages/core/intake.ts'
import type { Role } from '../../../../packages/core/calls.ts'
import { request, say, status } from '../lib/client-api.ts'
import { describeIssue } from '../../../../packages/triage/facts.ts'
import { statements } from '../../../../packages/simulator/scenarios.ts'

function formatDispatchBrief(t: Ticket, address: string) {
  const f = t.triage.inputs
  return (
    describeIssue(f) +
    ' at ' +
    address +
    ', unit ' +
    t.unit +
    '. ' +
    (f.water_near_electrical ? 'Water near electricity. ' : '') +
    (t.language === 'es' ? 'The resident speaks Spanish. ' : '') +
    'Can you take the job?'
  )
}
import { useDesk } from './DeskProvider.tsx'
import { PhoneDevice, type PhoneCaption } from './PhoneDevice.tsx'
import { Verification } from './Phone.tsx'
import type { OrbState } from './LiveVoiceOrb.tsx'

type StudyCase = 'leak' | 'gas' | 'routine' | 'spanish'

const STUDY_CASES: readonly {
  id: StudyCase
  label: string
  hint: string
  language: 'en' | 'es'
  opener: string
}[] = [
  {
    id: 'leak',
    label: 'Ceiling leak (P1)',
    hint: 'Emergency leak near light -> Rings Jordan -> 27m ETA -> Callback',
    language: 'en',
    opener: statements.leak,
  },
  {
    id: 'gas',
    label: 'Gas odor (P0)',
    hint: 'Life safety evacuation -> Tech blocked -> Manager alerted only',
    language: 'en',
    opener: statements.gas,
  },
  {
    id: 'routine',
    label: 'Dishwasher (P3)',
    hint: 'Routine non-draining appliance -> Queued 8 AM -> Zero wake-ups',
    language: 'en',
    opener: statements.routine,
  },
  {
    id: 'spanish',
    label: 'Spanish + Escalation',
    hint: 'Spanish intake -> Jordan declines -> Dana approves Acme Plumbing',
    language: 'es',
    opener: statements.spanish,
  },
]

function replyChipsForCase(draft: Intake | null, sc: StudyCase): string[] {
  if (!draft || (!draft.asked && draft.phase === 'facts') || draft.asked === 'category') {
    const match = STUDY_CASES.find((c) => c.id === sc)
    return match ? [match.opener] : [statements.leak]
  }
  if (draft.phase === 'unit') return ['3B', '2B', '1A']
  if (draft.asked === 'water_source') return ['Ceiling', 'Pipe', 'Sink']
  if (draft.asked === 'water_spreading') return ['No, staying in one spot', 'Yes, spreading']
  if (draft.asked === 'affects_other_units') return ['No, only 3B', 'Yes, unit 2B too']
  if (draft.phase === 'consent') return draft.language === 'es' ? ['Sí', 'No'] : ['Yes', 'No']
  if (draft.phase === 'tech') return draft.language === 'es' ? ['Sí', 'No'] : ['Yes', 'No']
  return draft.language === 'es' ? ['Sí', 'No'] : ['Yes', 'No']
}

function buildStaffTrail(t: Ticket | undefined, events: { ticket: string; kind: string; text: string }[]) {
  if (!t) return 'Alex (standby) -> Priya (standby) -> Jordan (standby)'
  const parts = t.attempts.map((a) => {
    const first = a.staff.name.split(' ')[0]
    const label =
      a.status === 'OFFERED'
        ? 'Ringing'
        : a.status === 'RINGING'
          ? 'Dialing'
          : a.status.toLowerCase().replaceAll('_', ' ')
    return first + ' (' + label + ')'
  })
  const evCallback = events.findLast((e) => e.ticket === t.id && e.kind === 'callback.delivered')
  if (evCallback) parts.push('Callback delivered')
  return parts.length ? parts.join(' -> ') : status(t.state)
}

export function DualPhoneStage({ onOpenSwitchboard }: { onOpenSwitchboard: (ticketId?: string) => void }) {
  const { session, send, busy, sound, phone, selectTicket, theme } = useDesk()
  const [studyCase, setStudyCase] = useState<StudyCase>('leak')
  const [mode, setMode] = useState<'interactive' | 'twilio'>('interactive')

  // Interactive dual-phone local state synced against real Postgres tickets.
  const [activeTicketId, setActiveTicketId] = useState<string | undefined>(undefined)
  const [residentPhase, setResidentPhase] = useState<'idle' | 'calling' | 'ended'>('idle')
  const [residentDraft, setResidentDraft] = useState<Intake | null>(null)
  const [residentChat, setResidentChat] = useState<PhoneCaption[]>([])
  const [residentText, setResidentText] = useState('')
  const [residentKeypadOpen, setResidentKeypadOpen] = useState(false)
  const [residentMuted, setResidentMuted] = useState(false)

  const [techCallPhase, setTechCallPhase] = useState<'idle' | 'active' | 'ended'>('idle')
  const [techStep, setTechStep] = useState<'decision' | 'eta'>('decision')
  const [techDigits, setTechDigits] = useState('')
  const [techKeypadOpen, setTechKeypadOpen] = useState(true)
  const [techMuted, setTechMuted] = useState(false)
  const [techNotes, setTechNotes] = useState<PhoneCaption[]>([])

  const [callbackPhase, setCallbackPhase] = useState<'idle' | 'active' | 'done'>('idle')
  const [callbackRoundHandled, setCallbackRoundHandled] = useState(-1)
  const [arrivalPhase, setArrivalPhase] = useState<'idle' | 'active'>('idle')

  // Live Twilio controls inside Left Phone when mode === 'twilio'.
  const [proof, setProof] = useState('')
  const [asTech, setAsTech] = useState(true)
  const [dialRole, setDialRole] = useState<Role>('report')
  const [pairCode, setPairCode] = useState<{ code: string; expires: number }>()
  const [twilioResKeypad, setTwilioResKeypad] = useState(false)
  const [twilioTechKeypad, setTwilioTechKeypad] = useState(true)
  const [pairError, setPairError] = useState('')

  const data = session?.data
  const config = session?.config
  const user = session?.user
  const hasTwilio = Boolean(config && (config.browser || config.phone))

  // Bind to technician's pre-seeded open OFFERED ticket automatically on load.
  useEffect(() => {
    if (!data || activeTicketId || residentPhase !== 'idle') return
    if (user?.role === 'technician') {
      const pending = data.tickets.find((t) => {
        const a = active(t)
        return a?.staff.id === 'jordan' && a.status === 'OFFERED'
      })
      if (pending) setActiveTicketId(pending.id)
    }
  }, [data, activeTicketId, residentPhase, user?.role])

  useEffect(() => {
    if (phone.phase === 'connecting' || phone.phase === 'ringing' || phone.phase === 'active') {
      setMode('twilio')
    }
  }, [phone.phase])

  if (!session || !data || !config || !user) return null

  const boundTicket = activeTicketId ? data.tickets.find((t) => t.id === activeTicketId) : undefined
  const activeOffer = boundTicket ? active(boundTicket) : undefined
  const techDisplayName =
    activeOffer?.staff.name ??
    (boundTicket?.assignee ? boundTicket.staff.find((s) => s.id === boundTicket.assignee)?.name : undefined) ??
    'Jordan Lee'
  const callbackEvent = boundTicket
    ? data.events.findLast((e) => e.ticket === boundTicket.id && e.kind === 'callback.delivered')
    : undefined

  function resetStage(nextCase?: StudyCase) {
    if (nextCase) setStudyCase(nextCase)
    setActiveTicketId(undefined)
    setResidentPhase('idle')
    setResidentDraft(null)
    setResidentChat([])
    setResidentText('')
    setResidentKeypadOpen(false)
    setResidentMuted(false)
    setTechCallPhase('idle')
    setTechStep('decision')
    setTechDigits('')
    setTechNotes([])
    setCallbackPhase('idle')
    setCallbackRoundHandled(-1)
    setArrivalPhase('idle')
  }

  async function startResidentCall() {
    const sc = STUDY_CASES.find((c) => c.id === studyCase) ?? STUDY_CASES[0]!
    resetStage()
    const res = await send({ kind: 'start', language: sc.language })
    const d = res.data.draft!
    setResidentDraft(d)
    setResidentPhase('calling')
    const initialCaption: PhoneCaption = { id: 'r-start-' + Date.now(), speaker: 'Nora', text: d.reply }
    setResidentChat([initialCaption])
    if (sound) say(d.reply, sc.language)
  }

  async function submitResidentReply(value: string) {
    const clean = value.trim()
    if (!clean || busy || !residentDraft) return
    const res = await send({ kind: 'turn', text: clean, index: residentDraft.turns })
    const next = res.data.draft!
    const stamp = Date.now()
    setResidentChat((prev) => [
      ...prev,
      { id: 'res-' + stamp, speaker: 'Resident', text: clean },
      { id: 'nor-' + stamp, speaker: 'Nora', text: next.reply },
    ])
    setResidentDraft(next)
    setResidentText('')
    if (sound) say(next.reply, next.language)
    if (res.id) {
      setActiveTicketId(res.id)
      setResidentPhase('ended')
    }
  }

  function handleResidentDigit(digit: string) {
    if (residentPhase === 'calling') {
      if (residentDraft?.phase === 'consent' || residentDraft?.phase === 'tech' || residentDraft?.phase === 'confirm') {
        const yes = residentDraft.language === 'es' ? 'Sí' : 'Yes'
        void submitResidentReply(digit === '1' ? yes : digit === '2' ? 'No' : digit)
        return
      }
      if (digit === '1') {
        const chip = replyChipsForCase(residentDraft, studyCase)[0]
        if (chip) void submitResidentReply(chip)
      }
      return
    }
    if (arrivalPhase === 'active' && boundTicket) {
      if (digit === '1' || digit === '2') {
        void send({ kind: 'action', id: boundTicket.id, action: digit === '1' ? 'arrived' : 'late' }).then(() => {
          setArrivalPhase('idle')
          if (digit === '2') {
            setTechCallPhase('idle')
            setTechStep('decision')
            setTechDigits('')
            setTechNotes([])
            setCallbackRoundHandled(-1)
          }
        })
      }
    }
  }

  async function submitTechDecision(accept: boolean, eta?: number) {
    if (!boundTicket || !activeOffer || busy) return
    await send({
      kind: 'respond',
      id: boundTicket.id,
      token: activeOffer.id,
      accept,
      ...(accept && eta ? { eta } : {}),
    })
    setTechCallPhase('ended')
    setTechDigits('')
  }

  function handleTechDigit(digit: string) {
    if (techCallPhase !== 'active' || !boundTicket || !activeOffer) return
    if (techStep === 'decision') {
      if (digit === '1') {
        setTechStep('eta')
        setTechNotes((prev) => [
          ...prev,
          { id: 't-acc-' + Date.now(), speaker: techDisplayName, text: 'Accepted job (pressed 1).' },
          {
            id: 't-asketa-' + Date.now(),
            speaker: 'Nora',
            text: 'How many minutes until you arrive? Enter minutes then press #.',
          },
        ])
        if (sound) say('How many minutes until you arrive? Enter minutes followed by pound.', 'en')
      } else if (digit === '2') {
        setTechNotes((prev) => [
          ...prev,
          { id: 't-dec-' + Date.now(), speaker: techDisplayName, text: 'Declined (pressed 2).' },
        ])
        void submitTechDecision(false)
      }
      return
    }
    if (digit >= '0' && digit <= '9') {
      if (techDigits.length < 3) setTechDigits((d) => d + digit)
      return
    }
    if (digit === '#') {
      const n = Number(techDigits)
      if (Number.isInteger(n) && n >= 1 && n <= 240) {
        setTechNotes((prev) => [
          ...prev,
          { id: 't-eta-' + Date.now(), speaker: techDisplayName, text: 'Confirmed ' + n + ' minutes ETA.' },
        ])
        void submitTechDecision(true, n)
      }
    }
  }

  async function requestPin() {
    setPairError('')
    try {
      setPairCode(await request<{ code: string; expires: number }>('pair', 'POST', { role: dialRole }))
    } catch (err) {
      setPairError((err as Error).message)
    }
  }

  // Interactive phone choreography calculations
  const inboundVoiceCall = mode === 'twilio' && !!data.intake
  const twilioLeg = mode === 'twilio' ? phone.leg : undefined
  const residentCallFocused =
    (mode === 'interactive' && residentPhase === 'calling') ||
    (mode === 'twilio' && (inboundVoiceCall || (['connecting', 'active'].includes(phone.phase) && (!twilioLeg || twilioLeg === 'inbound'))))

  const hasCallbackRinging =
    mode === 'interactive' &&
    !!boundTicket &&
    boundTicket.callback === 'delivered' &&
    boundTicket.round > callbackRoundHandled &&
    callbackPhase === 'idle' &&
    arrivalPhase === 'idle'

  const hasArrivalRinging =
    mode === 'interactive' &&
    !!boundTicket &&
    boundTicket.state === 'ARRIVAL_CHECK' &&
    arrivalPhase === 'idle'

  const techOfferRinging =
    mode === 'interactive' &&
    !!boundTicket &&
    activeOffer?.status === 'OFFERED' &&
    !activeOffer.simulated &&
    techCallPhase === 'idle'

  // Determine Left Phone UI props
  let leftCallState: 'idle' | 'ringing' | 'active' | 'ended' = 'idle'
  let leftOrbState: OrbState = 'idle'
  let leftOrbLabel = 'Ready'
  let leftSubLabel = 'Nora · Maple Court Night Line'
  let leftCaptions: PhoneCaption[] = residentChat
  let leftAlert: { badge?: string; title: string; subtitle?: string; tone?: 'amber' | 'emerald' | 'crimson' | 'neutral' } | undefined
  let leftQuickActions: { label: string; onClick: () => void; disabled?: boolean }[] = []
  let leftFooter: React.ReactNode = null

  if (mode === 'twilio') {
    const liveResidentActive =
      inboundVoiceCall || (phone.phase === 'active' && (!twilioLeg || twilioLeg === 'inbound' || twilioLeg === 'callback' || twilioLeg === 'arrival'))
    const liveResidentRinging = phone.phase === 'ringing' && (twilioLeg === 'callback' || twilioLeg === 'arrival')
    if (liveResidentRinging) {
      leftCallState = 'ringing'
      leftOrbState = 'ringing'
      leftOrbLabel = twilioLeg === 'arrival' ? 'Arrival check' : 'Nightjar Callback'
      leftSubLabel = 'Incoming Twilio call'
      leftAlert = {
        badge: 'LIVE TWILIO',
        title: twilioLeg === 'arrival' ? 'Arrival verification call' : 'Resident ETA callback',
        subtitle: 'Answer to hear Nora speak over Twilio Voice.',
        tone: 'amber',
      }
    } else if (liveResidentActive || phone.phase === 'connecting') {
      leftCallState = 'active'
      leftOrbState = phone.phase === 'connecting' ? 'connecting' : 'speaking'
      leftOrbLabel = phone.phase === 'connecting' ? 'Connecting Twilio' : twilioLeg === 'callback' ? 'Callback active' : 'Nora live'
      leftSubLabel = data.intake ? 'Live AI Voice Intake' : 'Twilio Voice Active'
      if (data.intake?.transcript?.length) {
        leftCaptions = data.intake.transcript.map((l, i) => ({
          id: i + ':' + l.at + ':' + l.speaker,
          speaker: l.speaker,
          text: l.text,
        }))
      }
    } else if (boundTicket || data.tickets.find((t) => t.channel === 'voice')) {
      const vt = boundTicket ?? data.tickets.find((t) => t.channel === 'voice')!
      leftCallState = 'ended'
      leftOrbState = 'ended'
      leftOrbLabel = 'Call complete'
      leftSubLabel = 'Ticket #' + vt.ref + ' · ' + status(vt.state)
      leftAlert = {
        badge: '#' + vt.ref,
        title: describeIssue(vt.triage.inputs) + ' · Unit ' + vt.unit,
        subtitle: vt.consent ? 'Stay on screen for Twilio return calls.' : 'Return calls disabled.',
        tone: 'neutral',
      }
    } else {
      leftAlert = {
        badge: config.voice.toUpperCase(),
        title: 'Live browser or phone call',
        subtitle: 'Verify below and call Nora directly using real Twilio Voice SDK audio.',
        tone: 'amber',
      }
    }

    if (leftCallState === 'idle' || leftCallState === 'ended') {
      leftFooter = (
        <div className="space-y-2.5 pt-1">
          {phone.phase === 'ready' && (
            <button
              type="button"
              onClick={() => phone.disconnect()}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)]"
            >
              Disconnect browser line
            </button>
          )}
          {config.browser && config.siteKey && (
            <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-left">
              <label className="flex items-start gap-2 text-xs text-[var(--ink)]">
                <input
                  type="checkbox"
                  checked={asTech}
                  onChange={(e) => setAsTech(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
                />
                <span>Also receive Jordan’s technician offer on the Right Phone</span>
              </label>
              <Verification siteKey={config.siteKey} theme={theme} verified={setProof} />
              <button
                type="button"
                disabled={!proof || busy}
                onClick={() => void phone.start(proof, asTech && config.callbacks, 'report')}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                <Phone size={14} aria-hidden="true" />
                <span>Call Nora from browser</span>
              </button>
            </div>
          )}
          {config.phone && (
            <div className="space-y-2 text-center">
              <div className="flex items-center justify-center gap-2">
                <label className="sr-only" htmlFor="pair-role-select">Phone call role</label>
                <select
                  id="pair-role-select"
                  value={dialRole}
                  onChange={(e) => setDialRole(e.target.value as Role)}
                  className="h-9 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-2 text-xs text-[var(--ink)]"
                >
                  <option value="report">Resident report</option>
                  <option value="resident">Status check</option>
                  <option value="technician">Jordan job control</option>
                  <option value="manager">Manager brief</option>
                </select>
                <button
                  type="button"
                  onClick={() => void requestPin()}
                  className="inline-flex h-9 items-center rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                >
                  Get phone PIN
                </button>
              </div>
              {pairCode && (
                <p className="num m-0 rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] py-1.5 text-sm font-bold text-[var(--accent)]">
                  Dial {config.phone} · PIN {pairCode.code.slice(0, 4)} {pairCode.code.slice(4)}
                </p>
              )}
              {pairError && <p className="m-0 text-xs text-[var(--crimson)]">{pairError}</p>}
            </div>
          )}
        </div>
      )
    }
  } else {
    // Interactive Dual-Phone Mode (Left Phone)
    if (residentPhase === 'calling') {
      leftCallState = 'active'
      leftOrbState = 'speaking'
      leftOrbLabel = 'Nora speaking'
      leftSubLabel = 'Live Interactive Triage'
      leftQuickActions = replyChipsForCase(residentDraft, studyCase).map((text) => ({
        label: text,
        disabled: busy,
        onClick: () => void submitResidentReply(text),
      }))
    } else if (hasArrivalRinging) {
      leftCallState = 'ringing'
      leftOrbState = 'ringing'
      leftOrbLabel = 'Arrival check'
      leftSubLabel = 'Incoming call · Nightjar Follow-up'
      leftAlert = {
        badge: '#' + boundTicket!.ref,
        title: 'Has ' + techDisplayName + ' arrived?',
        subtitle: 'Answer and press 1 if arrived, or 2 to re-dispatch.',
        tone: 'amber',
      }
    } else if (arrivalPhase === 'active') {
      leftCallState = 'active'
      leftOrbState = 'speaking'
      leftOrbLabel = 'Arrival check'
      leftSubLabel = 'Press 1 for yes · 2 for no'
      leftQuickActions = [
        { label: '1 · Yes, arrived', disabled: busy, onClick: () => handleResidentDigit('1') },
        { label: '2 · No, re-dispatch', disabled: busy, onClick: () => handleResidentDigit('2') },
      ]
    } else if (hasCallbackRinging) {
      leftCallState = 'ringing'
      leftOrbState = 'ringing'
      leftOrbLabel = 'Incoming callback'
      leftSubLabel = 'Nora · ETA Update'
      leftAlert = {
        badge: '#' + boundTicket!.ref,
        title: 'Technician confirmed',
        subtitle: callbackEvent?.text || 'Answer to hear arrival estimate.',
        tone: 'emerald',
      }
    } else if (callbackPhase === 'active') {
      leftCallState = 'active'
      leftOrbState = 'speaking'
      leftOrbLabel = 'Nora · Callback'
      leftSubLabel = 'Ticket #' + (boundTicket?.ref ?? '')
      leftCaptions = [
        {
          id: 'cb-delivered',
          speaker: 'Nora · Callback',
          text: callbackEvent?.text || 'Technician is on the way.',
        },
      ]
      leftQuickActions = [
        {
          label: 'Finish callback',
          onClick: () => {
            if (boundTicket) setCallbackRoundHandled(boundTicket.round)
            setCallbackPhase('done')
          },
        },
      ]
    } else if (boundTicket) {
      leftCallState = 'ended'
      leftOrbState = boundTicket.triage.severity === 'P0' ? 'blocked' : 'ended'
      leftOrbLabel = boundTicket.triage.severity === 'P0' ? 'Safety exit' : 'Call ended'
      leftSubLabel = 'Ticket #' + boundTicket.ref + ' · ' + status(boundTicket.state)
      leftAlert = {
        badge: boundTicket.triage.severity + ' · #' + boundTicket.ref,
        title: describeIssue(boundTicket.triage.inputs) + ' · Unit ' + boundTicket.unit,
        subtitle:
          boundTicket.callback === 'delivered'
            ? callbackEvent?.text
            : boundTicket.state === 'DEFERRED_TO_MORNING'
              ? 'Queued for 8 AM morning inspection.'
              : boundTicket.triage.severity === 'P0'
                ? 'Evacuation safety script delivered.'
                : 'Waiting for on-call dispatch response.',
        tone: boundTicket.callback === 'delivered' ? 'emerald' : boundTicket.triage.severity === 'P0' ? 'crimson' : 'neutral',
      }
      leftFooter = (
        <div className="flex flex-wrap gap-2 pt-1">
          {boundTicket.state === 'EN_ROUTE' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void send({ kind: 'action', id: boundTicket.id, action: 'check' })}
              className="inline-flex h-10 flex-1 items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)]"
            >
              Run arrival check
            </button>
          )}
          {boundTicket.state === 'ARRIVED' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void send({ kind: 'action', id: boundTicket.id, action: 'resolve' })}
              className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-[var(--emerald)] px-3 text-xs font-semibold text-white hover:opacity-90"
            >
              <Check size={14} aria-hidden="true" />
              <span>Resolve ticket</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => resetStage()}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)]"
          >
            <RotateCcw size={13} aria-hidden="true" />
            <span>Reset</span>
          </button>
        </div>
      )
    } else {
      const currentCase = STUDY_CASES.find((c) => c.id === studyCase)!
      leftAlert = {
        badge: currentCase.label,
        title: 'Ready to call Nora',
        subtitle: currentCase.hint,
        tone: 'amber',
      }
      leftFooter = (
        <div className="space-y-2 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => void startResidentCall()}
            className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            <Phone size={15} aria-hidden="true" />
            <span>Call Nora (Start Case)</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              const r = await send({ kind: 'demo', scenario: 'leak', guided: true })
              setActiveTicketId(r.id)
              setResidentPhase('ended')
            }}
            className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
          >
            <Headphones size={13} aria-hidden="true" />
            <span>Skip to technician offer</span>
          </button>
        </div>
      )
    }
  }

  // Determine Right Phone UI props
  let rightCallState: 'idle' | 'ringing' | 'active' | 'ended' | 'blocked' | 'deferred' = 'idle'
  let rightOrbState: OrbState = 'idle'
  let rightOrbLabel = 'Standby'
  let rightSubLabel = techDisplayName + ' · On-call Backup'
  let rightAlert: { badge?: string; title: string; subtitle?: string; tone?: 'amber' | 'emerald' | 'crimson' | 'neutral' } | undefined
  let rightCaptions: PhoneCaption[] = techNotes
  let rightQuickActions: { label: string; onClick: () => void; disabled?: boolean }[] = []
  let rightFooter: React.ReactNode = null

  if (mode === 'twilio') {
    if (phone.phase === 'ringing' && twilioLeg === 'tech') {
      rightCallState = 'ringing'
      rightOrbState = 'ringing'
      rightOrbLabel = 'Incoming Twilio offer'
      rightSubLabel = 'Job offer for Jordan'
      rightAlert = {
        badge: 'LIVE TWILIO RING',
        title: 'Incoming AI dispatch offer',
        subtitle: 'Answer to hear the brief and enter your ETA on the keypad.',
        tone: 'amber',
      }
    } else if (phone.phase === 'active' && twilioLeg === 'tech') {
      const vt = boundTicket ?? data.tickets.find((t) => t.channel === 'voice')
      rightCallState = 'active'
      rightOrbState = 'speaking'
      rightOrbLabel = 'Nora · Dispatch'
      rightSubLabel = 'Live Twilio Call · ' + techDisplayName
      if (vt) {
        rightCaptions = data.events
          .filter((e) => e.ticket === vt.id && e.kind === 'transcript.line')
          .map((e, i) => {
            const detail = e.detail as { speaker?: string } | undefined
            return {
              id: e.id + ':' + i,
              speaker: detail?.speaker || 'Nora',
              text: e.text,
            }
          })
      }
      rightQuickActions = [
        { label: '1 · Accept', onClick: () => phone.sendDigits('1') },
        { label: '27# · 27 min ETA', onClick: () => phone.sendDigits('27#') },
        { label: '2 · Decline', onClick: () => phone.sendDigits('2') },
      ]
    } else {
      rightOrbLabel = 'Standby'
      rightAlert = {
        badge: 'STANDBY',
        title: 'Waiting for P1 dispatch offer',
        subtitle: 'Keep "Receive technician offer" checked when dialing Nora.',
        tone: 'neutral',
      }
    }
  } else if (boundTicket) {
    if (boundTicket.triage.severity === 'P0') {
      rightCallState = 'blocked'
      rightOrbState = 'blocked'
      rightOrbLabel = 'Dispatch blocked'
      rightSubLabel = 'Safety lock · Rule P0'
      rightAlert = {
        badge: 'P0 · SAFETY HOLD',
        title: 'No technician dispatched',
        subtitle: 'Life safety protocol stops after-hours contractor dispatch and alerts Dana Reed only.',
        tone: 'crimson',
      }
    } else if (boundTicket.state === 'DEFERRED_TO_MORNING') {
      rightCallState = 'deferred'
      rightOrbState = 'ended'
      rightOrbLabel = 'No wake-ups'
      rightSubLabel = 'Deferred to 8 AM team'
      rightAlert = {
        badge: 'P3 · MORNING QUEUE',
        title: 'Nobody woken tonight',
        subtitle: 'Routine non-emergency requests wait until 8 AM local time.',
        tone: 'neutral',
      }
    } else if (techOfferRinging) {
      rightCallState = 'ringing'
      rightOrbState = 'ringing'
      rightOrbLabel = 'Incoming call'
      rightSubLabel = 'Incoming call · Nightjar Dispatch'
      rightAlert = {
        badge: boundTicket.triage.severity,
        title: describeIssue(boundTicket.triage.inputs) + ' · Unit ' + boundTicket.unit,
        subtitle: boundTicket.triage.inputs.water_near_electrical ? 'Water near electrical hazard' : 'Maple Court dispatch offer',
        tone: 'amber',
      }
    } else if (techCallPhase === 'active' && activeOffer?.status === 'OFFERED') {
      rightCallState = 'active'
      rightOrbState = 'speaking'
      rightOrbLabel = 'Nora · Dispatch'
      rightSubLabel = techDisplayName + ' · #' + boundTicket.ref
      if (!rightCaptions.length) {
        rightCaptions = [
          {
            id: 'tech-brief',
            speaker: 'Nora · Dispatch',
            text: formatDispatchBrief(boundTicket, config.address) + ' Press 1 to accept or 2 to decline.',
          },
        ]
      }
      if (techStep === 'decision') {
        rightQuickActions = [
          { label: '1 · Accept job', disabled: busy, onClick: () => handleTechDigit('1') },
          { label: '2 · Decline', disabled: busy, onClick: () => handleTechDigit('2') },
        ]
      } else {
        rightQuickActions = [15, 20, 27, 35].map((min) => ({
          label: min + ' min',
          disabled: busy,
          onClick: () => {
            setTechNotes((prev) => [
              ...prev,
              { id: 't-chip-' + min, speaker: techDisplayName, text: 'Confirmed ' + min + ' minutes ETA.' },
            ])
            void submitTechDecision(true, min)
          },
        }))
      }
    } else if (boundTicket.state === 'MANAGER_HANDLING' && boundTicket.managerReview) {
      const review = boundTicket.managerReview
      rightCallState = 'ended'
      rightOrbState = 'ended'
      rightOrbLabel = 'Escalated'
      rightSubLabel = 'Manager review · Dana Reed'
      rightAlert = {
        badge: 'ESCALATED',
        title: 'All team technicians declined or missed',
        subtitle: review.summary,
        tone: 'amber',
      }
      rightFooter = (
        <div className="flex flex-col gap-2 pt-1">
          {review.vendor && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void send({ kind: 'manager', id: boundTicket.id, token: review.token, decision: 'VENDOR' })
              }
              className="inline-flex h-10 items-center justify-center rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              Approve {review.vendor}
            </button>
          )}
          {review.retryMinutes && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void send({ kind: 'manager', id: boundTicket.id, token: review.token, decision: 'RETRY' })
              }
              className="inline-flex h-9 items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
            >
              Retry team in {review.retryMinutes} min
            </button>
          )}
        </div>
      )
    } else if (activeOffer?.status === 'RINGING') {
      rightCallState = 'idle'
      rightOrbState = 'connecting'
      rightOrbLabel = 'Routing ' + activeOffer.staff.name.split(' ')[0]
      rightSubLabel = 'Dispatch cascade running'
      rightAlert = {
        badge: 'DISPATCHING',
        title: 'Calling ' + activeOffer.staff.name + '...',
        subtitle: 'Primary and backup rules evaluate availability automatically.',
        tone: 'amber',
      }
    } else if (boundTicket.assignee) {
      const etaMin =
        boundTicket.eta && boundTicket.accepted
          ? Math.round((boundTicket.eta - boundTicket.accepted) / 60000)
          : undefined
      const who = boundTicket.staff.find((m) => m.id === boundTicket.assignee)?.name ?? 'Technician'
      rightCallState = 'ended'
      rightOrbState = 'ended'
      rightOrbLabel = status(boundTicket.state)
      rightSubLabel = who + (etaMin ? ' · ' + etaMin + ' min ETA' : '')
      rightAlert = {
        badge: status(boundTicket.state),
        title: who + ' assigned',
        subtitle:
          boundTicket.callback === 'delivered'
            ? 'Resident callback completed.'
            : 'Scheduling resident callback.',
        tone: 'emerald',
      }
    }
  } else {
    rightOrbLabel = 'Standby'
    rightAlert = {
      badge: 'STANDBY',
      title: 'Waiting for intake completion',
      subtitle: 'Once Nora completes resident triage, eligible offers appear here.',
      tone: 'neutral',
    }
  }

  return (
    <div className="space-y-6">
      {/* Study Case Selector & Mode Toggle */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <div className="space-y-1.5">
          <span className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
            Study case selector
          </span>
          <div className="flex flex-wrap gap-2">
            {STUDY_CASES.map((sc) => {
              const selected = studyCase === sc.id
              return (
                <button
                  key={sc.id}
                  type="button"
                  disabled={mode === 'twilio'}
                  aria-pressed={selected}
                  onClick={() => resetStage(sc.id)}
                  className={
                    'inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-xs font-semibold ' +
                    (selected
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink)]'
                      : 'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--ink-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]')
                  }
                >
                  <span
                    className={
                      'h-1.5 w-1.5 rounded-full ' +
                      (selected ? 'bg-[var(--accent)]' : 'bg-[var(--border-strong)]')
                    }
                    aria-hidden="true"
                  />
                  <span>{sc.label}</span>
                </button>
              )
            })}
          </div>
        </div>

        <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-1">
          <button
            type="button"
            aria-pressed={mode === 'interactive'}
            onClick={() => setMode('interactive')}
            className={
              'h-9 rounded-md px-3 text-xs font-semibold ' +
              (mode === 'interactive'
                ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                : 'text-[var(--ink-muted)] hover:text-[var(--ink)]')
            }
          >
            Interactive Dual-Phone
          </button>
          <button
            type="button"
            disabled={!hasTwilio}
            aria-pressed={mode === 'twilio'}
            onClick={() => setMode('twilio')}
            className={
              'h-9 rounded-md px-3 text-xs font-semibold disabled:opacity-50 ' +
              (mode === 'twilio'
                ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                : 'text-[var(--ink-muted)] hover:text-[var(--ink)]')
            }
          >
            {hasTwilio ? 'Live Twilio Voice' : 'Twilio offline'}
          </button>
        </div>
      </section>

      {/* Split-Screen Phone Stage: Full Focus on Resident Call first, then 2-Column Handoff */}
      {residentCallFocused ? (
        <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-[1.25fr_0.75fr]">
          <PhoneDevice
            wide
            ownerLabel="RESIDENT PHONE · MAYA LIN · UNIT 3B"
            subLabel={leftSubLabel}
            callState={leftCallState}
            orbState={leftOrbState}
            orbLabel={leftOrbLabel}
            alertCard={leftAlert}
            captions={leftCaptions}
            quickActions={leftQuickActions}
            inputForm={
              mode === 'interactive' && residentPhase === 'calling'
                ? {
                    value: residentText,
                    onChange: setResidentText,
                    onSubmit: () => void submitResidentReply(residentText),
                    placeholder: 'Or type what Maya says...',
                    disabled: busy,
                    label: 'Resident spoken message',
                  }
                : undefined
            }
            showKeypad={mode === 'twilio' ? twilioResKeypad : residentKeypadOpen}
            onToggleKeypad={() =>
              mode === 'twilio'
                ? setTwilioResKeypad((v) => !v)
                : setResidentKeypadOpen((v) => !v)
            }
            onDigit={(d) => (mode === 'twilio' ? phone.sendDigits(d) : handleResidentDigit(d))}
            muted={mode === 'twilio' ? phone.muted : residentMuted}
            onToggleMute={() =>
              mode === 'twilio' ? phone.toggleMute() : setResidentMuted((v) => !v)
            }
            onHangUp={() => (mode === 'twilio' ? phone.disconnect() : resetStage())}
            soundEnabled={sound}
            footerSlot={leftFooter}
          />

          <aside className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 text-sm">
            <p className="m-0 text-xs font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
              On-Call Standby
            </p>
            <h2 className="m-0 mt-1 text-base font-semibold text-[var(--ink)]">
              {techDisplayName} · Technician Phone
            </h2>
            <p className="m-0 mt-2 leading-relaxed text-[var(--ink-muted)]">
              The technician device stays in standby while Nora finishes intake and safety checks. Once triage closes,
              the right phone automatically appears and rings if dispatch is required.
            </p>
            <div className="mt-4 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs text-[var(--ink-muted)]">
              <strong className="block text-[var(--ink)]">Active policy ruleset</strong>
              Deterministic triage {config.ruleVersion} evaluates severity before dispatch can ring anyone.
            </div>
          </aside>
        </div>
      ) : (
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1fr_auto_1fr]">
          {/* Left Phone: Resident */}
          <PhoneDevice
            ownerLabel="RESIDENT PHONE · MAYA LIN · UNIT 3B"
            subLabel={leftSubLabel}
            callState={leftCallState}
            orbState={leftOrbState}
            orbLabel={leftOrbLabel}
            alertCard={leftAlert}
            captions={leftCaptions}
            quickActions={leftQuickActions}
            showKeypad={
              mode === 'twilio'
                ? twilioResKeypad && leftCallState === 'active'
                : (arrivalPhase === 'active' || residentKeypadOpen) && leftCallState === 'active'
            }
            onToggleKeypad={() =>
              mode === 'twilio'
                ? setTwilioResKeypad((v) => !v)
                : setResidentKeypadOpen((v) => !v)
            }
            onDigit={(d) => (mode === 'twilio' ? phone.sendDigits(d) : handleResidentDigit(d))}
            muted={mode === 'twilio' ? phone.muted : residentMuted}
            onToggleMute={() =>
              mode === 'twilio' ? phone.toggleMute() : setResidentMuted((v) => !v)
            }
            onAnswer={() => {
              if (mode === 'twilio') {
                phone.accept()
              } else if (hasArrivalRinging) {
                setArrivalPhase('active')
                setResidentKeypadOpen(true)
              } else if (hasCallbackRinging) {
                setCallbackPhase('active')
                if (sound && callbackEvent?.text) say(callbackEvent.text, boundTicket?.language ?? 'en')
              }
            }}
            onDecline={() => {
              if (mode === 'twilio') phone.reject()
              else if (boundTicket) {
                setCallbackRoundHandled(boundTicket.round)
                setCallbackPhase('done')
              }
            }}
            onHangUp={() => {
              if (mode === 'twilio') {
                phone.disconnect()
              } else if (arrivalPhase === 'active') {
                setArrivalPhase('idle')
              } else if (callbackPhase === 'active') {
                if (boundTicket) setCallbackRoundHandled(boundTicket.round)
                setCallbackPhase('done')
              }
            }}
            soundEnabled={sound}
            footerSlot={leftFooter}
          />

          {/* Center Relay Column */}
          <div className="flex flex-row items-center justify-center gap-2 lg:flex-col lg:py-40">
            <span className="hidden h-24 w-px bg-[var(--border-strong)] lg:block" aria-hidden="true" />
            <span className="num rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-[var(--accent)]">
              Relay
            </span>
            <ArrowRight size={14} className="text-[var(--accent)]" aria-hidden="true" />
            <span className="hidden h-24 w-px bg-[var(--border-strong)] lg:block" aria-hidden="true" />
          </div>

          {/* Right Phone: Technician */}
          <PhoneDevice
            ownerLabel={'TECHNICIAN PHONE · ' + techDisplayName.toUpperCase() + ' · ON-CALL'}
            subLabel={rightSubLabel}
            callState={rightCallState}
            orbState={rightOrbState}
            orbLabel={rightOrbLabel}
            alertCard={rightAlert}
            captions={rightCaptions}
            quickActions={rightQuickActions}
            showKeypad={
              (mode === 'twilio' ? twilioTechKeypad : techKeypadOpen) && rightCallState === 'active'
            }
            keypadDisplay={mode === 'interactive' && techStep === 'eta' ? techDigits : undefined}
            onBackspace={() => setTechDigits((d) => d.slice(0, -1))}
            onToggleKeypad={() =>
              mode === 'twilio'
                ? setTwilioTechKeypad((v) => !v)
                : setTechKeypadOpen((v) => !v)
            }
            onDigit={(d) => (mode === 'twilio' ? phone.sendDigits(d) : handleTechDigit(d))}
            muted={mode === 'twilio' ? phone.muted : techMuted}
            onToggleMute={() =>
              mode === 'twilio' ? phone.toggleMute() : setTechMuted((v) => !v)
            }
            onAnswer={() => {
              if (mode === 'twilio') {
                phone.accept()
              } else if (boundTicket) {
                setTechStep('decision')
                setTechDigits('')
                setTechNotes([])
                setTechCallPhase('active')
                if (sound) say(formatDispatchBrief(boundTicket, config.address) + ' Press 1 to accept or 2 to decline.', 'en')
              }
            }}
            onDecline={() => {
              if (mode === 'twilio') phone.reject()
              else void submitTechDecision(false)
            }}
            onHangUp={() => {
              if (mode === 'twilio') phone.disconnect()
              else setTechCallPhase('ended')
            }}
            soundEnabled={sound}
            footerSlot={rightFooter}
          />
        </div>
      )}

      {/* Deterministic Audit Strip at Bottom */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center gap-2 text-[var(--ink-muted)]">
          <Users size={14} className="text-[var(--accent)]" aria-hidden="true" />
          <span className="num font-semibold text-[var(--ink)]">
            {boundTicket
              ? 'Matched rules ' + boundTicket.triage.matchedRules.join(' + ')
              : 'Policy ' + config.ruleVersion}
          </span>
          <span>·</span>
          <span>{buildStaffTrail(boundTicket, data.events)}</span>
        </div>

        <button
          type="button"
          onClick={() => {
            if (boundTicket) selectTicket(boundTicket.id)
            onOpenSwitchboard(boundTicket?.id)
          }}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)]"
        >
          <span>Inspect in Switchboard</span>
          <ArrowRight size={13} aria-hidden="true" />
        </button>
      </section>
    </div>
  )
}
