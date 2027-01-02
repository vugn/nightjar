'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import type { Role } from '../../../../packages/core/calls.ts'
import type { Snapshot } from '../../../../packages/core/snapshot.ts'
import { active } from '../../../../packages/dispatch/state.ts'
import { pretty, request } from '../lib/client-api.ts'
import { headline, heard, lastCall, outcome, script } from '../lib/story.ts'
import { useDark } from '../lib/theme.ts'
import { useSettled } from '../lib/useSettled.ts'
import { castOf, direct } from '../scene/direct.ts'
import { useScene } from '../scene/Scene.tsx'
import { people } from '../scene/store.ts'
import { Captions } from './Captions.tsx'
import { useDesk } from './DeskProvider.tsx'
import { Handset } from './Handset.tsx'
import { PhoneIcon } from './Icons.tsx'
import { Verification } from './Phone.tsx'
import { Qr } from './Qr.tsx'
import { Pins, Stage } from './Stage.tsx'
import { Team } from './Team.tsx'

type Ticket = Snapshot['tickets'][number]
const first = (name: string) => name.split(' ')[0]!

/** The real line: the building reacts to the call, the sheet holds the phones, the words run along the bottom. */
export function Live({ follow }: { follow: boolean }) {
  const { session, phone, seat, startOver, busy } = useDesk()
  const { data, config } = session!
  const ticket = data.tickets.find((t) => t.channel === 'voice')
  const on = ticket && active(ticket)
  const openLeg = data.calls.findLast((c) => c.ended === null && c.leg !== 'tech')?.leg
  const settled = useSettled(on?.id ?? (ticket?.accepted ? 'accepted' + ticket.accepted : undefined), 3600)
  const off = people.filter((p) => data.dutyOverrides[p]?.onShift === false)
  const telling =
    openLeg === 'callback' || (!!openLeg && ticket?.state === 'EN_ROUTE' && ticket.callback === 'pending')
  useScene({
    ...direct({ ticket, intake: data.intake, telling, settled, off }),
    tod: useDark() ? 0 : 1,
  })

  const { title, note } = headline(data, ticket)
  const lines = script(data, ticket)
  const calling = ['connecting', 'active', 'ringing'].includes(phone.phase)
  const idle = !ticket && !data.intake && !data.linked && !calling
  const reachable = Boolean(config.phone || config.browser)
  const cast = castOf(ticket, off)
  const ringing = seat.phase === 'ringing' || phone.phase === 'ringing'

  // The words and the ringing phone are at the top, and whoever set up the call may have scrolled down.
  useEffect(() => {
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    if (!idle) scrollTo({ top: 0, behavior: still || ringing ? 'instant' : 'smooth' })
  }, [idle, ringing])

  return (
    <>
      <Pins
        notes={Object.fromEntries(
          people.map((p) => [
            p,
            [cast[p], ticket && lastCall(ticket, p) ? outcome(lastCall(ticket, p), ticket) : ''] as const,
          ]),
        )}
      />
      <Stage
        title={<h1 aria-live="polite">{title}</h1>}
        note={
          idle ? (
            reachable ? (
              'Tell her your ceiling is leaking. You’ll see what she hears, which rule decides, and who she wakes up.'
            ) : (
              <>
                The phone line is offline in this build.{' '}
                <Link className="link" href="/desk?start=1">
                  Watch a night in one minute
                </Link>{' '}
                instead.
              </>
            )
          ) : (
            note
          )
        }
        foot={<Captions lines={lines} />}
      >
        <div className="grid gap-7">
          <Seat />
          <Caller ticket={ticket} />
          {data.intake && <Heard rows={heard(data.intake)} />}
          {idle && reachable && <Setup follow={follow} />}
          <Team ticket={ticket} />
          {ticket && (
            <div className="flex flex-wrap gap-2.5 border-t border-line pt-5">
              <Link href="/tickets" className="btn btn-small">
                Open the full record
              </Link>
              {!openLeg && !data.intake && (
                <button
                  type="button"
                  className="btn btn-small"
                  disabled={busy}
                  onClick={() => void startOver()}
                >
                  Start over
                </button>
              )}
              {data.linked && <ReturnCall />}
            </div>
          )}
          {seat.error && (
            <p role="alert" className="font-[620] text-stop">
              {seat.error}
            </p>
          )}
        </div>
      </Stage>
    </>
  )
}

function Heard({ rows }: { rows: [string, string][] }) {
  return (
    <section aria-labelledby="heard">
      <h2 id="heard" className="text-[1.3rem]">
        What Nora has understood
      </h2>
      {rows.length ? (
        <dl className="mt-2 divide-y divide-line">
          {rows.map(([label, value]) => (
            <div key={label + value} className="fact flex justify-between gap-4 py-2.5">
              <dt className="text-soft">{label}</dt>
              <dd className="text-right font-[680]">{value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="mt-1.5 text-soft">Nothing yet. She fills this in while you talk.</p>
      )}
    </section>
  )
}

/** The technician played on this screen. */
function Seat() {
  const { seat } = useDesk()
  const { view, phase } = seat
  if (!view || (phase !== 'ringing' && phase !== 'active')) return null
  const name = first(view.staff.name)
  const job =
    view.job &&
    view.job.issue +
      ' in ' +
      view.job.unit +
      (view.job.resident ? ', reported by ' + view.job.resident : '') +
      '.'
  return (
    <Handset
      owner={name + '’s phone'}
      state={phase}
      title={phase === 'ringing' ? 'Nora is calling' : 'On the line with Nora'}
      note={job || 'You play ' + name + ' on this screen.'}
      expects={view.lines.at(-1)?.expects}
      onAnswer={seat.accept}
      onDecline={seat.decline}
      onHangUp={seat.hangUp}
      onDigit={seat.press}
    />
  )
}

/** The resident's side: a call from this browser, or a real phone that this screen follows. */
function Caller({ ticket }: { ticket?: Ticket }) {
  const { session, phone } = useDesk()
  const { data } = session!
  const resident = first(data.intake?.residentName || ticket?.residentName || 'You')
  const own = resident === 'You' ? 'Your phone' : resident + '’s phone'
  const error = phone.error && (
    <p role="alert" className="font-[620] text-stop">
      {phone.error}
    </p>
  )

  if (phone.phase === 'offline') {
    if (!data.linked || (ticket && !data.intake)) return error || null
    return (
      <Handset
        owner={own}
        state="idle"
        title={data.intake ? 'On the line with Nora' : 'Connected to this screen'}
        note={
          data.intake
            ? 'Keep talking on your phone. This screen follows along.'
            : 'Phone linked. Stay on the line and tell Nora what’s wrong.'
        }
      />
    )
  }
  if (phone.phase === 'ready')
    return (
      <Handset
        owner={own}
        state="idle"
        title="Waiting for Nora’s next call"
        note="Keep this page open. It rings right here."
      >
        <button type="button" className="btn btn-small mt-4" onClick={phone.disconnect}>
          Disconnect
        </button>
      </Handset>
    )

  const phase = data.intake?.phase
  const keys = data.calls.some((c) => c.leg === 'inbound' && c.ended === null && c.provider === 'ivr')
  const legs: Record<string, { owner?: string; ringing: string; talking: string; note: string }> = {
    tech: {
      owner: 'Jordan’s phone',
      ringing: 'Nora is calling',
      talking: 'Job offer from Nora',
      note: 'You play Jordan now. Press 1 to take the job, then the minutes and #.',
    },
    callback: {
      ringing: 'Nora is calling you back',
      talking: 'Nora has an update',
      note: 'She knows who’s coming, and when.',
    },
    arrival: {
      ringing: 'Nora is checking the arrival',
      talking: 'Did the technician arrive?',
      note: 'Press 1 if they’re there, or 2 and Nora starts calling again.',
    },
  }
  const leg = phone.leg && phone.leg !== 'inbound' ? legs[phone.leg] : undefined
  return (
    <>
      <Handset
        owner={leg?.owner ?? own}
        state={phone.phase}
        title={
          phone.phase === 'connecting'
            ? 'Connecting to Nora'
            : phone.phase === 'ringing'
              ? (leg?.ringing ?? 'Nora is calling')
              : (leg?.talking ?? 'On the line with Nora')
        }
        note={
          leg?.note ??
          (phase === 'consent' || phase === 'tech'
            ? 'She’s waiting for a key: 1 for yes, 2 for no.'
            : keys
              ? 'Answer with the keypad from here.'
              : 'Talk to her like you would on any phone.')
        }
        keypad={
          phase === 'consent' ||
          phase === 'tech' ||
          phone.leg === 'tech' ||
          phone.leg === 'arrival' ||
          (keys && !leg)
        }
        muted={phone.muted}
        onAnswer={phone.accept}
        onDecline={phone.reject}
        onHangUp={phone.disconnect}
        onMute={phone.toggleMute}
        onDigit={phone.sendDigits}
      />
      {error}
    </>
  )
}

function Setup({ follow }: { follow: boolean }) {
  const { session, phone, seat, play, busy } = useDesk()
  const { data, config } = session!
  const router = useRouter()
  const dark = useDark()
  const [pair, setPair] = useState<string>()
  const [handheld, setHandheld] = useState(false)
  const [browser, setBrowser] = useState(!config.phone)
  const [proof, setProof] = useState('')
  const [both, setBoth] = useState(true)
  const [error, setError] = useState('')
  const asked = useRef(false)

  async function dial() {
    setError('')
    setBrowser(false)
    // On a computer, this screen can play Jordan while the phone is busy being the resident.
    const desktop = matchMedia('(hover: hover) and (pointer: fine)').matches
    setHandheld(!desktop)
    const taken = data.devices.some((d) => d.staff === 'jordan' && d.live)
    if (desktop && config.browser && config.callbacks && !taken && seat.phase === 'off') void play('jordan')
    try {
      setPair((await request<{ code: string }>('pair', 'POST', { role: 'report' })).code)
    } catch (err) {
      setError((err as Error).message + ' You can still dial the number. That call just won’t show up here.')
    }
  }

  useEffect(() => {
    if (!follow || asked.current) return
    asked.current = true
    router.replace('/desk')
    if (config.phone) void dial()
  })

  const number = config.phone && pretty(config.phone)
  return (
    <section aria-label="Start a call">
      {config.phone && pair && !browser ? (
        <div className="phonecode" role="status">
          <h2 className="text-[1.5rem]">{handheld ? 'Your line to Nora is ready' : 'Scan to call Nora'}</h2>
          {handheld && (
            <a
              href={`tel:${config.phone},,${pair}`}
              className="btn btn-main mt-4 min-h-14 w-full text-[1.1rem]"
            >
              <PhoneIcon /> Call {number}
            </a>
          )}
          <div className={handheld ? 'mt-4' : 'mt-4 grid grid-cols-[minmax(0,11rem)_1fr] items-center gap-5'}>
            {!handheld && (
              <Qr
                text={`tel:${config.phone},,${pair}`}
                label={'Code that dials ' + number + ' and links the call to this screen'}
              />
            )}
            <div className="leading-snug">
              {handheld ? (
                <p>Your phone enters the code by itself. If Nora still asks for it:</p>
              ) : (
                <>
                  <p>Or dial</p>
                  <a
                    href={`tel:${config.phone},,${pair}`}
                    className="text-[1.18rem] font-[680] whitespace-nowrap tabular-nums"
                  >
                    {number}
                  </a>
                  <p className="mt-3">and enter this when Nora asks:</p>
                </>
              )}
              <strong className="text-[1.5rem] font-[760] whitespace-nowrap tabular-nums">
                {pair.slice(0, 4)} {pair.slice(4)}
              </strong>
            </div>
          </div>
          <p className="mt-3 text-[0.94rem] text-soft">
            The code works for five minutes.
            {seat.phase !== 'off' && ' This screen plays Jordan, so stay close to it.'}
          </p>
        </div>
      ) : (
        config.phone && (
          <>
            <h2 className="text-[1.5rem]">Call her from any phone</h2>
            <a
              href={'tel:' + config.phone}
              aria-label={'Call Nora at ' + number}
              className="number mt-2 !text-[2.3rem]"
            >
              {number}
            </a>
            <button
              type="button"
              className={'btn mt-4 w-full ' + (browser ? '' : 'btn-main')}
              disabled={busy}
              onClick={() => void dial()}
            >
              <PhoneIcon size={18} /> Show my call on this screen
            </button>
          </>
        )
      )}
      {error && (
        <p role="alert" className="mt-3 font-[620] text-stop">
          {error}
        </p>
      )}
      {config.browser && config.siteKey && (
        <div className={!config.phone ? '' : browser ? 'mt-7 border-t border-line pt-6' : 'mt-3'}>
          {!browser ? (
            <button type="button" className="btn w-full" onClick={() => setBrowser(true)}>
              Call from this browser
            </button>
          ) : (
            <div className="grid gap-4">
              <h2 className="text-[1.5rem]">Talk to Nora right here</h2>
              {config.callbacks ? (
                <label className="flex items-start gap-3 leading-snug">
                  <input
                    type="checkbox"
                    checked={both}
                    onChange={(e) => setBoth(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>Be the technician too. Jordan’s job offer rings in this tab.</span>
                </label>
              ) : (
                <p className="text-soft">Demo callbacks are paused.</p>
              )}
              <Verification siteKey={config.siteKey} theme={dark ? 'dark' : 'light'} verified={setProof} />
              <button
                type="button"
                className="btn btn-main w-full"
                disabled={!proof || busy}
                onClick={() =>
                  void phone.start(proof, both && config.callbacks && seat.phase === 'off', 'report')
                }
              >
                <PhoneIcon size={18} /> Call from this browser
              </button>
            </div>
          )}
        </div>
      )}
      <p className="mt-4 text-center">
        <Link className="link" href="/desk?start=1">
          No phone handy? Watch a night in one minute
        </Link>
      </p>
    </section>
  )
}

/** The same phone can call back in another role: to ask for news, to run a job, or to hear the manager's brief. */
function ReturnCall() {
  const { session, busy } = useDesk()
  const [role, setRole] = useState<Role>('resident')
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const phone = session!.config.phone
  if (!phone) return null
  return (
    <details className="w-full">
      <summary className="link w-fit py-1">Call back in another role</summary>
      <form
        className="mt-3 grid gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          setError('')
          request<{ code: string }>('pair', 'POST', { role }).then(
            (r) => setCode(r.code),
            (err) => setError((err as Error).message),
          )
        }}
      >
        <label className="grid gap-1.5">
          <span>Call as</span>
          <select
            className="field"
            value={role}
            disabled={busy}
            onChange={(e) => setRole(e.target.value as Role)}
          >
            <option value="resident">The resident, to ask for news</option>
            <option value="technician">Jordan, to manage the job</option>
            <option value="manager">The manager, to hear the brief</option>
          </select>
        </label>
        <button type="submit" className="btn btn-small" disabled={busy}>
          Get a code
        </button>
        {code && (
          <p role="status" className="phonecode leading-snug">
            Dial <b className="whitespace-nowrap tabular-nums">{pretty(phone)}</b> from the same phone and
            enter{' '}
            <strong className="text-[1.3rem] font-[760] whitespace-nowrap tabular-nums">
              {code.slice(0, 4)} {code.slice(4)}
            </strong>
          </p>
        )}
        {error && (
          <p role="alert" className="font-[620] text-stop">
            {error}
          </p>
        )}
      </form>
    </details>
  )
}
