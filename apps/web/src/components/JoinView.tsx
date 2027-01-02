'use client'

import { useEffect, useState } from 'react'
import { useDevice } from '../lib/useDevice.ts'
import { useScene } from '../scene/Scene.tsx'
import { type Cast, isPerson, people, type SceneState } from '../scene/store.ts'
import { Handset } from './Handset.tsx'
import { PhoneIcon } from './Icons.tsx'

/** A friend's phone, playing one technician. It has one job at a time, so the page only ever shows that. */
export function JoinView({
  joinKey,
  person,
  property,
  online,
}: {
  joinKey: string
  person: { id: string; name: string } | null
  property: string
  online: boolean
}) {
  const phone = useDevice({ mic: true })
  const { view, phase } = phone
  const [leaving, setLeaving] = useState(false)
  const name = person?.name.split(' ')[0] ?? ''
  const house = isPerson(person?.id) ? person.id : undefined
  const job = view?.phase === 'job' ? view.job : null
  const how: Cast = job ? 'going' : phase === 'ringing' ? 'ringing' : phase === 'active' ? 'talking' : 'idle'
  const there = job?.state === 'ARRIVED'
  useAwake(phase !== 'off')

  useScene({
    view: job ? (there ? 'arrival' : house ? 'road' : 'city') : (house ?? 'city'),
    nora: house && (phase === 'ringing' || phase === 'active') ? house : 'tower',
    talking: phase === 'active',
    awake: !!job && !there,
    cast: Object.fromEntries(people.map((p) => [p, p === house ? how : 'idle'])) as SceneState['cast'],
    drive:
      job?.accepted && job.eta && house
        ? { who: house, from: job.accepted, to: there ? job.accepted + 1 : job.eta }
        : null,
  })

  const error = phone.error && (
    <p role="alert" className="mt-4 font-[620] text-stop">
      {phone.error}
    </p>
  )
  const minutes = job?.eta && job.accepted ? Math.round((job.eta - job.accepted) / 60000) : 0
  const title = !person
    ? 'This link has ended.'
    : job
      ? there
        ? 'You made it, ' + name + '.'
        : 'You’re on your way.'
      : phase === 'off'
        ? 'Tonight you’re ' + person.name + '.'
        : phase === 'ringing'
          ? 'Your phone is ringing.'
          : phase === 'active'
            ? 'Nora is on the line.'
            : 'You’re on call, ' + name + '.'

  return (
    <main className="dark stage join">
      <div className="side">
        <h1 aria-live="polite">{title}</h1>
        <div className="view" data-stage />
      </div>
      <div className="sheet">
        {!person && <p>Ask whoever shared it for a new code, then scan that one.</p>}
        {person && phase === 'off' && (
          <>
            <p className="text-[1.12rem] leading-snug">
              You’re asleep, and on call for {property}. If Nora reaches you, this phone rings. Pick up, turn
              her down or let it ring. She really will move on to the next person.
            </p>
            {online ? (
              <button
                type="button"
                className="btn btn-main mt-5 min-h-16 w-full text-[1.15rem]"
                onClick={() => void phone.start(joinKey)}
              >
                I’m ready
              </button>
            ) : (
              <p className="mt-4">Phone calling is offline in this build.</p>
            )}
            <p className="mt-3 text-[0.94rem] text-soft">
              Keep this page open and the sound on. The microphone is only used during a call.
            </p>
            {error}
          </>
        )}
        {phase === 'connecting' && <p role="status">Connecting your phone...</p>}
        {phase === 'ready' && !job && (
          <div role="status">
            <h2 className="text-[1.6rem]">
              {view?.calling && view.calling !== name ? 'Nora is trying ' + view.calling + '.' : 'All quiet.'}
            </h2>
            <p className="mt-2 leading-snug text-soft">
              {view?.calling && view.calling !== name
                ? 'You could be next.'
                : 'Leave this page open. It rings when Nora needs you.'}
            </p>
            {error}
          </div>
        )}
        {(phase === 'ringing' || phase === 'active') && (
          <>
            <Handset
              owner={name + '’s phone'}
              state={phase}
              title={phase === 'ringing' ? 'Nora, ' + property : 'Nora is asking'}
              note={
                phase === 'active'
                  ? (view?.lines.findLast((l) => l.speaker.startsWith('Nora'))?.text ??
                    'Listen, then answer out loud or with a button.')
                  : view?.job
                    ? view.job.issue + ' in ' + view.job.unit
                    : undefined
              }
              expects={view?.lines.at(-1)?.expects}
              muted={phone.muted}
              onAnswer={phone.accept}
              onDecline={phone.decline}
              onHangUp={phone.hangUp}
              onMute={phone.toggleMute}
              onDigit={phone.press}
            />
            {error}
          </>
        )}
        {job && phase !== 'ringing' && phase !== 'active' && (
          <>
            <h2 className="text-[1.6rem]">
              {job.issue} in {job.unit}
            </h2>
            <p className="mt-2 leading-snug">
              {view?.address}.{job.resident && ' Ask for ' + job.resident + '.'}
              {!there && minutes > 0 && ' You told Nora ' + minutes + ' minutes.'}
            </p>
            {there ? (
              <p className="mt-4">Thanks for playing. Leave the page open if you want to be called again.</p>
            ) : leaving ? (
              <div className="mt-5 grid gap-2.5">
                <p>Nora will start calling someone else.</p>
                <button
                  type="button"
                  className="btn btn-stop"
                  onClick={() => void phone.act('withdraw').then(() => setLeaving(false))}
                >
                  Give up the job
                </button>
                <button type="button" className="btn" onClick={() => setLeaving(false)}>
                  Keep it
                </button>
              </div>
            ) : (
              <div className="mt-5 grid gap-2.5">
                <button
                  type="button"
                  className="btn btn-main min-h-16 text-[1.15rem]"
                  onClick={() => void phone.act('arrived')}
                >
                  I’m here
                </button>
                <button type="button" className="btn" onClick={() => setLeaving(true)}>
                  I can’t make it after all
                </button>
              </div>
            )}
            {error}
          </>
        )}
        {person && phase !== 'off' && (
          <p className="mt-6 flex items-center gap-2 border-t border-line pt-4 text-[0.94rem] text-soft">
            <PhoneIcon size={16} /> This phone plays {person.name} at {property}, a fictional building.
          </p>
        )}
      </div>
    </main>
  )
}

/** Keeps the screen on, because a sleeping phone can't ring. */
function useAwake(on: boolean) {
  useEffect(() => {
    if (!on || !navigator.wakeLock) return
    let lock: WakeLockSentinel | undefined
    let over = false
    const take = () => {
      if (document.visibilityState !== 'visible') return
      navigator.wakeLock.request('screen').then(
        (l) => {
          if (over) void l.release()
          else lock = l
        },
        () => {},
      )
    }
    take()
    document.addEventListener('visibilitychange', take)
    return () => {
      over = true
      document.removeEventListener('visibilitychange', take)
      void lock?.release()
    }
  }, [on])
}
