'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { active } from '../../../../packages/dispatch/state.ts'
import { pretty } from '../lib/client-api.ts'
import { rain, ring } from '../lib/sound.ts'
import { type Line, offerStep } from '../lib/story.ts'
import { useScene } from '../scene/Scene.tsx'
import { type Cast, type Person, people, type SceneState } from '../scene/store.ts'
import { Captions } from './Captions.tsx'
import { useDesk } from './DeskProvider.tsx'
import { Handset } from './Handset.tsx'
import { AgainIcon, CheckIcon, PauseIcon, PhoneIcon, PlayIcon, SoundIcon } from './Icons.tsx'
import { Pins, Stage } from './Stage.tsx'

const clip = (name: string) => '/audio/demo/' + name + '.mp3'
const said = {
  greeting: [
    'Nora',
    'Harborview Lofts night line. I’m Nora, an AI assistant. What’s going on?',
    clip('01-nora-greeting'),
  ],
  leak: [
    'Maya Lin',
    'Hi, this is Maya Lin in Unit 3B. Water is coming through my ceiling, right by the light fixture.',
    clip('02-resident-leak'),
  ],
  triage: [
    'Nora',
    'Thanks, Maya. Stay away from the water and light switches. That’s a P1 electrical hazard. I’m calling our on-call plumber now and I’ll call you right back with their ETA.',
    clip('03-nora-triage'),
  ],
  offer: [
    'Nora',
    'Hi Jordan, it’s Nora. P1 ceiling leak reported by Maya Lin near a light fixture at 214 Pine Street, Unit 3B. Press 1 to accept.',
    clip('04-nora-tech-offer'),
  ],
  eta: ['Nora', 'Great. Enter your arrival time in minutes and press pound.', clip('05-nora-ask-eta')],
} as const

type Step =
  | 'start'
  | 'tell'
  | 'listen'
  | 'calling'
  | 'answer'
  | 'decide'
  | 'eta'
  | 'thanks'
  | 'back'
  | 'news'
  | 'end'
  | 'refused'
  | 'stuck'

const headings: Record<Step, string> = {
  start: 'One night, one minute.',
  tell: 'You’re Maya, in 3B. Nora just picked up.',
  listen: 'Maya reports the leak.',
  calling: 'Nora starts calling the team.',
  answer: 'Now you’re Jordan, asleep across town.',
  decide: 'Take the job, or turn it down.',
  eta: 'How long until you get there?',
  thanks: 'Jordan is on the way.',
  back: 'You’re Maya again. Nora is calling back.',
  news: 'A name and a time.',
  end: 'Somebody showed up.',
  refused: 'Jordan said no, so Nora keeps going.',
  stuck: 'The demo lost its thread.',
}

const cut = Error('This take was cut.')

/** A guided night. It plays by itself until the visitor picks up a phone, and every call in it is a real ticket. */
export function Film() {
  const { session, send, busy, warning } = useDesk()
  const { data, config } = session!
  const phone = config.phone
  const off = (id: string) => data.dutyOverrides[id]?.onShift === false
  const [step, setStep] = useState<Step>('start')
  const [lines, setLines] = useState<Line[]>([])
  const [talker, setTalker] = useState<Line>()
  const [cast, setCast] = useState<Partial<Record<Person, Cast>>>({})
  const [typed, setTyped] = useState('')
  const [minutes, setMinutes] = useState(27)
  const [sound, setSound] = useState(true)
  const [paused, setPaused] = useState(false)
  const [drive, setDrive] = useState<SceneState['drive']>(null)

  const now = useRef({ session, sound, paused, auto: true })
  const take = useRef(0)
  const reply = useRef<((value: unknown) => void) | undefined>(undefined)
  /** The line being spoken. Changing it cuts the clip. */
  const voice = useRef<Line | undefined>(undefined)
  const audio = useRef<HTMLAudioElement | null>(null)
  const line = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    Object.assign(now.current, { session, sound, paused })
    const a = audio.current
    if (!a) return
    a.muted = !sound
    if (paused) a.pause()
    else if (a.paused && a.currentTime > 0 && !a.ended) void a.play().catch(() => {})
  }, [session, sound, paused])

  const ringing = step === 'answer' || step === 'back'
  useEffect(() => (ringing && sound && !paused ? ring() : undefined), [ringing, sound, paused])
  const indoors = ['tell', 'listen', 'back', 'news'].includes(step)
  useEffect(
    () => rain(sound && !paused && step !== 'start' ? (indoors ? 0.05 : 0.028) : 0),
    [sound, paused, step, indoors],
  )
  useEffect(() => () => rain(0), [])

  // ---- a small stage manager: every wait below runs on frames, so pausing or hiding the tab stops all of it
  function frames(run: number, each: (seconds: number) => boolean) {
    return new Promise<void>((resolve, reject) => {
      let last = performance.now()
      const tick = (t: number) => {
        if (run !== take.current) return reject(cut)
        const seconds = Math.min(0.1, Math.max(0, t - last) / 1000)
        last = t
        if (!now.current.paused && each(seconds)) return resolve()
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
  }
  const hold = (run: number, seconds: number) => {
    let left = seconds
    return frames(run, (s) => {
      left -= s
      return left <= 0
    })
  }
  const until = async <T,>(run: number, find: () => T | undefined) => {
    let found: T | undefined
    let left = 40
    await frames(run, (s) => {
      left -= s
      found = find()
      return !!found || left <= 0
    })
    if (!found) throw Error('No answer from the dispatcher.')
    return found
  }
  /** Waits for the visitor. While they only watch, the obvious answer plays itself. */
  async function ask<T>(run: number, next: Step, usual: T, seconds: number, during?: Promise<unknown>) {
    let answer: { value: T } | undefined
    let idle = !during
    during?.then(
      () => {
        idle = true
      },
      () => {},
    )
    reply.current = (value) => {
      answer = { value: value as T }
    }
    setStep(next)
    let left = seconds
    await frames(run, (s) => {
      if (idle && now.current.auto) left -= s
      return !!answer || left <= 0
    })
    reply.current = undefined
    if (!idle) voice.current = undefined
    return answer ? (answer as { value: T }).value : usual
  }
  const tell = (text: string) =>
    setLines((all) => [...all, { id: 's' + performance.now(), speaker: 'Nightjar', text, step: true }])
  async function speak(run: number, call: string, [speaker, text, src]: readonly [string, string, string?]) {
    const l: Line = { id: run + '-' + performance.now(), speaker, text, call }
    voice.current = l
    setLines((all) => [...all, l])
    setTalker(l)
    audio.current ??= new Audio()
    const a = audio.current
    let playing = false
    if (src) {
      a.src = src
      a.muted = !now.current.sound
      playing = await a.play().then(
        () => true,
        () => false,
      )
    }
    // Without a clip, words arrive at reading pace.
    const length = Math.max(1.6, text.length / 18)
    let done = 0
    let stalled = 0
    let before = -1
    try {
      await frames(run, (s) => {
        if (playing) {
          stalled = a.currentTime === before ? stalled + s : 0
          before = a.currentTime
          if (a.duration) done = a.currentTime / a.duration
          if (a.ended) done = 1
          if (stalled > 3) playing = false
        } else done += s / length
        line.current?.style.setProperty('--said', String(Math.min(1, done * 1.06)))
        return voice.current !== l || done >= 1
      })
    } finally {
      if (voice.current === l || !voice.current) a.pause()
      setTalker((t) => (t === l ? undefined : t))
    }
  }

  async function night() {
    const run = ++take.current
    if (off('jordan')) return setStep('start')
    const ticket = (id: string) => now.current.session?.data.tickets.find((t) => t.id === id)
    setLines([])
    setCast({})
    setTyped('')
    setMinutes(27)
    setDrive(null)
    setPaused(false)
    now.current.auto = true
    try {
      // An unfinished earlier take would absorb the new report as a duplicate.
      for (const old of now.current.session?.data.tickets ?? [])
        if (old.channel === 'guided' && ['DISPATCHING', 'EN_ROUTE', 'ARRIVAL_CHECK'].includes(old.state))
          await send({ kind: 'action', id: old.id, action: 'cancel' })

      await ask(run, 'tell', true, 1.2, speak(run, 'report', said.greeting))
      setStep('listen')
      const report = send({ kind: 'demo', scenario: 'leak', guided: true })
      report.catch(() => {})
      await speak(run, 'report', said.leak)
      await speak(run, 'report', said.triage)
      const id = (await report).id!
      const offer = await until(run, () => {
        const a = ticket(id) && active(ticket(id)!)
        return a?.status === 'OFFERED' && !a.simulated ? a : undefined
      })
      setStep('calling')
      for (const a of ticket(id)!.attempts) {
        if (a.id === offer.id) break
        const who = a.staff.id as Person
        setCast((c) => ({ ...c, [who]: 'ringing' }))
        tell(offerStep('queued', a.staff.name))
        await hold(run, 2.9)
        setCast((c) => ({ ...c, [who]: a.status === 'DECLINED' ? 'declined' : 'missed' }))
        tell(offerStep(a.status.toLowerCase(), a.staff.name))
        await hold(run, 1.1)
      }
      setCast((c) => ({ ...c, jordan: 'ringing' }))
      tell(offerStep('queued', offer.staff.name))
      await hold(run, 1.4)
      let yes = await ask(run, 'answer', true, 3)
      if (yes) {
        setCast((c) => ({ ...c, jordan: 'talking' }))
        yes = await ask(run, 'decide', true, 1, speak(run, 'offer', said.offer))
      }
      if (!yes) {
        setCast((c) => ({ ...c, jordan: 'declined' }))
        await send({ kind: 'respond', id, token: offer.id, accept: false })
        setStep('refused')
        return
      }
      const eta = await ask(run, 'eta', 27, 2.4, speak(run, 'offer', said.eta))
      setMinutes(eta)
      await send({ kind: 'respond', id, token: offer.id, accept: true, eta })
      setCast((c) => ({ ...c, jordan: 'going' }))
      // The drive is sped up. The record keeps the real minutes.
      setDrive({ who: 'jordan', from: Date.now(), to: Date.now() + 26_000 })
      setStep('thanks')
      await speak(run, 'offer', [
        'Nora',
        'Got it, ' + eta + ' minutes. Calling Maya back now.',
        eta === 27 ? clip('06-nora-tech-confirmed') : undefined,
      ])
      await hold(run, 2.5)
      await until(run, () => ticket(id)?.callback === 'delivered')
      await ask(run, 'back', true, 2.6)
      setStep('news')
      await speak(run, 'callback', [
        'Nora',
        'Hi Maya, good news. Jordan accepted the job and will arrive at Unit 3B in ' + eta + ' minutes.',
        eta === 27 ? clip('07-nora-callback') : undefined,
      ])
      await hold(run, 1.2)
      await send({ kind: 'action', id, action: 'arrived' })
      await send({ kind: 'action', id, action: 'resolve' })
      setDrive((d) => d && { ...d, to: d.from + 1 })
      tell('Jordan is at the door. Case closed.')
      setStep('end')
    } catch (err) {
      if (err !== cut && run === take.current) setStep('stuck')
    }
  }

  // Arriving by a click means sound is allowed, so the night can start by itself.
  const begin = useRef(night)
  begin.current = night
  useEffect(() => {
    if (navigator.userActivation?.hasBeenActive) void begin.current()
    return () => {
      take.current++
      audio.current?.pause()
    }
  }, [])

  const answer = (value: unknown) => {
    // Touching a phone takes over from autoplay for the rest of the night.
    now.current.auto = false
    reply.current?.(value)
  }
  function digit(d: string) {
    now.current.auto = false
    if (step === 'decide' && (d === '1' || d === '2')) return answer(d === '1')
    if (step !== 'eta') return
    if (/\d/.test(d)) return setTyped((t) => (t + d).slice(0, 3))
    const value = Number(typed)
    if (d === '#' && value >= 1 && value <= 240) answer(value)
    else setTyped('')
  }

  const castOf = (id: string): Cast => cast[id as Person] ?? (off(id) ? 'off' : 'idle')
  const jordan = step === 'answer' || step === 'decide' || step === 'eta'
  const road = step === 'thanks'
  useScene({
    tod: step === 'end' ? 1 : 0,
    view:
      step === 'start'
        ? 'front'
        : step === 'calling' || step === 'refused'
          ? 'city'
          : jordan
            ? 'jordan'
            : road
              ? 'road'
              : step === 'end'
                ? 'arrival'
                : 'room',
    nora:
      step === 'start' || step === 'end' || step === 'refused'
        ? 'tower'
        : step === 'calling'
          ? (ringer(cast) ?? 'tower')
          : jordan
            ? 'jordan'
            : road
              ? 'tower'
              : '3B',
    talking: talker?.speaker === 'Nora',
    awake: step !== 'start' && step !== 'end',
    cast: { alex: castOf('alex'), priya: castOf('priya'), jordan: castOf('jordan') },
    drive,
  })

  const notes: Record<Cast, string> = {
    idle: '',
    off: 'Off shift',
    ringing: 'Ringing',
    talking: 'Talking to Nora',
    missed: 'No answer',
    declined: 'Said no',
    going: 'Coming in ' + minutes + ' min',
  }
  const team = data.staff.filter((s) => s.tier === 'primary' || s.tier === 'backup')
  const out = Object.keys(cast).length
  const over = step === 'end' || step === 'refused' || step === 'stuck'

  return (
    <>
      <Pins notes={Object.fromEntries(people.map((id) => [id, [castOf(id), notes[castOf(id)]] as const]))} />
      <Stage
        hour={step === 'end' ? 'morning' : 'night'}
        title={<h1 aria-live="polite">{headings[step]}</h1>}
        note={
          step === 'start'
            ? 'You’ll hold two phones. Maya has water coming through the ceiling in 3B, and Jordan is the technician asleep across town.'
            : step === 'end'
              ? 'One call in, ' +
                (['one call', 'two calls', 'three calls'][out - 1] ?? out + ' calls') +
                ' out, one call back. Nobody had to chase anybody, and it’s all on record.'
              : step === 'refused'
                ? 'With the whole team out, the property manager’s phone rings next. An emergency never ends as a message.'
                : undefined
        }
        foot={<Captions lines={lines} spoken={talker && { id: talker.id, ref: line }} />}
      >
        {step === 'start' && (
          <div className="grid gap-4">
            <p className="leading-snug">
              {off('jordan')
                ? 'You play Jordan in this story, and Jordan is off shift tonight.'
                : 'It runs on its own. Touch a phone at any moment and you’re the one answering.'}
            </p>
            {off('jordan') ? (
              <Link href="/roster" className="btn btn-main min-h-16">
                Change tonight’s team
              </Link>
            ) : (
              <button type="button" className="btn btn-main min-h-16" onClick={() => void night()}>
                <PlayIcon /> Start the night
              </button>
            )}
          </div>
        )}
        {(step === 'tell' || step === 'listen') && (
          <Handset owner="Maya’s phone" state="active" title="On the line with Nora" note="Unit 3B, 2:07 AM">
            <button
              type="button"
              className="btn btn-main mt-5 min-h-14 w-full"
              disabled={step !== 'tell' || busy}
              onClick={() => answer(true)}
            >
              {step === 'tell' ? 'Tell her about the leak' : 'Talking'}
            </button>
          </Handset>
        )}
        {(step === 'calling' || step === 'thanks' || step === 'refused') && (
          <section aria-labelledby="called">
            <h2 id="called" className="text-[1.5rem]">
              Who Nora called
            </h2>
            <ul className="mt-3 divide-y divide-line text-[1.15rem]">
              {team.map(({ id, name }) => {
                const how = castOf(id)
                return (
                  <li key={id} className="flex justify-between gap-4 py-3.5">
                    <b className="font-[680]">{name}</b>
                    <span
                      className={
                        how === 'going'
                          ? 'text-go'
                          : how === 'declined'
                            ? 'text-stop'
                            : how === 'ringing'
                              ? 'text-lamp'
                              : 'text-soft'
                      }
                    >
                      {notes[how] || 'Waiting'}
                    </span>
                  </li>
                )
              })}
            </ul>
          </section>
        )}
        {jordan && (
          <Handset
            owner="Jordan’s phone"
            state={step === 'answer' ? 'ringing' : 'active'}
            title={step === 'answer' ? 'Nora is calling' : 'Job offer from Nora'}
            note="Ceiling leak in 3B, close to a light."
            expects={step === 'decide' ? 'decision' : undefined}
            keypad={step === 'eta'}
            typed={step === 'eta' ? typed : undefined}
            hint={step === 'eta' ? 'Type 27, then #' : undefined}
            next={step === 'eta' ? ('27#'.startsWith(typed) ? '27#'[typed.length] : '#') : undefined}
            onAnswer={() => answer(true)}
            onDecline={() => answer(false)}
            onDigit={digit}
          >
            {step === 'eta' && (
              <button type="button" className="btn mt-3 w-full" onClick={() => answer(27)}>
                Say 27 minutes
              </button>
            )}
          </Handset>
        )}
        {(step === 'back' || step === 'news') && (
          <Handset
            owner="Maya’s phone"
            state={step === 'back' ? 'ringing' : 'active'}
            title={step === 'back' ? 'Nora is calling back' : 'Nora has news'}
            note={step === 'back' ? 'You could go back to sleep after this.' : undefined}
            onAnswer={() => answer(true)}
          >
            {step === 'news' && (
              <p className="my-auto pt-4 text-[1.35rem] leading-tight">
                <b className="font-[680]">Jordan Lee</b>
                <span className="block py-2 text-[4.6rem] leading-none font-[760] tracking-[-0.04em] text-lamp">
                  {minutes} min
                </span>
                to Unit 3B
              </p>
            )}
          </Handset>
        )}
        {over && (
          <div className="grid gap-4">
            {step === 'stuck' && (
              <p role="alert" className="leading-snug">
                {warning || 'The dispatcher didn’t answer in time.'} Nothing was lost. Start the night again.
              </p>
            )}
            {step === 'end' && (
              <p className="flex items-start gap-3 leading-snug">
                <CheckIcon size={22} className="mt-0.5 shrink-0 text-go" />
                Ceiling leak in 3B, answered, staffed and closed. The manager reads about it at breakfast.
              </p>
            )}
            {step !== 'stuck' && (
              <div className="border-t border-line pt-4">
                <h2 className="text-[1.5rem]">Now the real thing</h2>
                <p className="mt-1.5 leading-snug text-soft">
                  That was a recording of a real flow. On the phone she answers whatever you say.
                </p>
                <Link
                  href={phone ? '/desk?follow=1' : '/desk'}
                  className="btn btn-main mt-4 min-h-14 w-full text-[1.1rem]"
                >
                  <PhoneIcon /> {phone ? 'Call ' + pretty(phone) : 'Open the live desk'}
                </Link>
              </div>
            )}
            <div className="grid grid-cols-2 gap-2.5">
              <button type="button" className="btn btn-small" disabled={busy} onClick={() => void night()}>
                <AgainIcon size={18} /> Play it again
              </button>
              <Link href="/tickets" className="btn btn-small">
                See the record
              </Link>
            </div>
          </div>
        )}
        {step !== 'start' && !over && (
          <div className="mt-6 flex gap-2.5 border-t border-line pt-5">
            <button type="button" className="btn btn-small flex-1" onClick={() => setPaused(!paused)}>
              {paused ? <PlayIcon size={18} /> : <PauseIcon size={18} />} {paused ? 'Continue' : 'Pause'}
            </button>
            <button
              type="button"
              className="btn btn-small flex-1"
              aria-pressed={!sound}
              onClick={() => setSound(!sound)}
            >
              <SoundIcon size={18} off={!sound} /> {sound ? 'Mute' : 'Sound on'}
            </button>
          </div>
        )}
      </Stage>
    </>
  )
}

const ringer = (cast: Partial<Record<Person, Cast>>) =>
  (['jordan', 'priya', 'alex'] as const).find((p) => cast[p] === 'ringing') ??
  (['priya', 'alex'] as const).find((p) => cast[p])
