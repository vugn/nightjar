'use client'

import Link from 'next/link'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { pretty } from '../lib/client-api.ts'
import { useDark } from '../lib/theme.ts'
import { type Cast, type Person, quiet, type SceneState, setScene } from '../scene/store.ts'
import { PhoneIcon } from './Icons.tsx'
import { Pins } from './Stage.tsx'

type Shot = Partial<Omit<SceneState, 'drive'>> & { /** How far Jordan has driven. */ road?: number }
type Rule = { id: string; level: string; reason: string }

const asleep = { alex: 'idle', priya: 'idle', jordan: 'idle' } as const
const home = { view: 'room', nora: '3B', awake: true } as const
// One night, in the order it happens. Every part of the page is one shot of the same scene.
const shots: Record<string, Shot> = {
  call: { ...home, talking: true },
  rule: home,
  alex: { view: 'city', nora: 'alex', awake: true, cast: { ...asleep, alex: 'ringing' } },
  priya: { view: 'city', nora: 'priya', awake: true, cast: { ...asleep, alex: 'missed', priya: 'ringing' } },
  jordan: {
    view: 'jordan',
    nora: 'jordan',
    awake: true,
    talking: true,
    cast: { alex: 'missed', priya: 'declined', jordan: 'talking' },
  },
  drive: {
    view: 'road',
    awake: true,
    cast: { alex: 'missed', priya: 'declined', jordan: 'going' },
    road: 0.5,
  },
  news: { ...home, talking: true, cast: { alex: 'missed', priya: 'declined', jordan: 'going' }, road: 0.6 },
  brief: { view: 'arrival', tod: 1, road: 1, cast: { ...asleep, jordan: 'going' } },
  close: { view: 'front', tod: 1, road: 1 },
}
const steps: Record<Cast, string> = {
  idle: 'Waiting',
  off: 'Off shift',
  ringing: 'Ringing',
  talking: 'Talking to Nora',
  missed: 'No answer',
  declined: 'Said no',
  going: 'Coming in 27 min',
}
const team: readonly (readonly [Person, string])[] = [
  ['alex', 'Alex Park'],
  ['priya', 'Priya Patel'],
  ['jordan', 'Jordan Lee'],
]

/** Scrolling moves the camera: halfway between two parts of the page it is halfway between two places. */
function useStory() {
  const page = useRef<HTMLElement>(null)
  const dark = useDark()
  const [at, setAt] = useState('hero')
  useEffect(() => {
    const marks = [...page.current!.querySelectorAll<HTMLElement>('[data-shot]')]
    const shot = (name: string): Shot =>
      name === 'hero' ? { view: 'front', tod: dark ? 0 : 1 } : shots[name]!
    let frame = 0
    const update = () => {
      frame = 0
      const middle = innerHeight / 2
      const centers = marks.map((m) => {
        const r = m.getBoundingClientRect()
        return r.top + r.height / 2
      })
      let i = centers.findLastIndex((c) => c <= middle)
      if (i < 0) i = 0
      const a = marks[i]!.dataset.shot!
      const b = marks[i + 1]?.dataset.shot
      // Each place is held for a while around its text, so nothing moves while people read.
      const p = b
        ? Math.min(1, Math.max(0, ((middle - centers[i]!) / (centers[i + 1]! - centers[i]!) - 0.3) / 0.5))
        : 0
      const from = shot(a)
      const to = b ? shot(b) : from
      const now = p > 0.5 ? to : from
      const road =
        (from.road ?? to.road ?? 0) + ((to.road ?? from.road ?? 0) - (from.road ?? to.road ?? 0)) * p
      setScene({
        ...quiet,
        ...now,
        view: from.view!,
        next: p > 0 && to.view !== from.view ? to.view! : null,
        mix: p,
        tod: (from.tod ?? 0) + ((to.tod ?? 0) - (from.tod ?? 0)) * p,
        drive: now.road
          ? { who: 'jordan', from: Date.now() - road * 1e9, to: Date.now() + (1 - road) * 1e9 }
          : null,
      })
      setAt(p > 0.5 ? b! : a)
    }
    const queue = () => {
      frame ||= requestAnimationFrame(update)
    }
    update()
    addEventListener('scroll', queue, { passive: true })
    addEventListener('resize', queue)
    return () => {
      cancelAnimationFrame(frame)
      removeEventListener('scroll', queue)
      removeEventListener('resize', queue)
    }
  }, [dark])
  return { page, at }
}

function Beat({
  shot,
  title,
  morning,
  children,
}: {
  shot: string
  title: string
  morning?: boolean
  children: ReactNode
}) {
  return (
    <section className={'beat ' + (morning ? 'morning' : 'dark')} data-shot={shot} aria-labelledby={shot}>
      <div className="words">
        <h2 id={shot}>{title}</h2>
        <div className="mt-5 grid gap-4 text-[1.12rem] leading-snug wide:max-w-[36vw] wide:text-[1.25rem]">
          {children}
        </div>
      </div>
    </section>
  )
}

const Said = ({ who, children }: { who: string; children: ReactNode }) => (
  <p className={who === 'Nora' ? 'italic' : undefined}>
    <b className="font-[680] not-italic">{who}</b> “{children}”
  </p>
)

function Doors({ phone }: { phone: string | null }) {
  return (
    <>
      {phone ? (
        <>
          <p className="text-[1.06rem]">Call her now, from any phone</p>
          <a href={'tel:' + phone} className="number mt-1" aria-label={'Call Nora at ' + pretty(phone)}>
            {pretty(phone)}
          </a>
        </>
      ) : (
        <p>The phone line is offline in this build. The one-minute night runs without it.</p>
      )}
      <div className="mt-5 flex flex-wrap gap-3">
        {phone && (
          <Link href="/desk?follow=1" className="btn btn-main">
            <PhoneIcon size={18} /> Show my call on this screen
          </Link>
        )}
        <Link href="/desk?start=1" className={phone ? 'btn' : 'btn btn-main'}>
          Watch a night in one minute
        </Link>
      </div>
    </>
  )
}

export function LandingView({ phone, rules }: { phone: string | null; rules: readonly Rule[] }) {
  const { page, at } = useStory()
  const cast: Record<Person, Cast> = { ...asleep, ...shots[at]?.cast }
  const pinned = ['alex', 'priya'].includes(at)
  const shown = ['R01', 'R06', 'R14', 'R19'].map((id) => rules.find((r) => r.id === id)).filter((r) => !!r)

  return (
    <main ref={page} data-at={at}>
      {pinned && (
        <Pins
          notes={Object.fromEntries(
            team.map(([p]) => [p, [cast[p], cast[p] === 'idle' ? '' : steps[cast[p]]] as const]),
          )}
        />
      )}
      <div className="ahead" data-stage />

      <section className="hero" data-shot="hero">
        <div className="words">
          <h1>Nora gets someone to show up.</h1>
          <p className="mt-5 max-w-[27em] text-[1.12rem] leading-snug wide:text-[1.28rem]">
            Most voice agents take a message. Nora answers your building’s 2 AM calls, rings the on-call team
            one by one until someone commits, and calls the resident back with a name and a time.
          </p>
        </div>
        <div className="words">
          <Doors phone={phone} />
        </div>
      </section>

      <Beat shot="call" title="2:07 AM. Water is coming through the ceiling in 3B.">
        <Said who="Maya">It’s right by the light fixture.</Said>
        <Said who="Nora">
          Stay away from the water and light switches. I’m calling our on-call plumber now.
        </Said>
        <p>
          Nora picks up every time. She asks what’s missing, reads the address back, and does it in English or
          Spanish.
        </p>
      </Beat>

      <Beat shot="rule" title="A written rule decides how urgent it is.">
        <p>
          The AI only listens and fills in the facts. {rules.length} plain rules turn those facts into a
          priority, so the same leak gets the same answer every night, and you can look up why.
        </p>
        <ul className="grid gap-2.5">
          {shown.map((r) => (
            <li
              key={r.id}
              className={
                'grid grid-cols-[2.4rem_1fr] gap-2 ' + (r.id === 'R06' ? 'font-[680] text-lamp' : 'text-soft')
              }
            >
              <span>{r.level}</span>
              <span>{r.reason}</span>
            </li>
          ))}
        </ul>
      </Beat>

      <div className="calls dark">
        <section aria-labelledby="calls">
          <div className="words">
            <h2 id="calls">Then she starts calling people.</h2>
            <ol className="mt-6 max-w-[24em] text-[1.25rem] wide:text-[1.5rem]">
              {team.map(([p, name]) => (
                <li
                  key={p}
                  className="flex justify-between gap-4 border-t border-edge/50 py-3"
                  data-how={cast[p]}
                >
                  <b className="font-[680]">{name}</b>
                  <span
                    className={
                      {
                        ringing: 'text-lamp',
                        talking: 'text-lamp',
                        going: 'text-go',
                        declined: 'text-stop',
                        missed: 'text-soft',
                        idle: 'text-soft',
                        off: '',
                      }[cast[p]]
                    }
                  >
                    {steps[cast[p]]}
                  </span>
                </li>
              ))}
            </ol>
            <p className="mt-5 max-w-[27em] text-[1.12rem] leading-snug wide:text-[1.25rem]">
              A missed call isn’t the end of it. She keeps going until a person says yes and gives a time. If
              nobody does, the manager’s phone rings.
            </p>
          </div>
        </section>
        <div>
          {['alex', 'priya', 'jordan', 'drive'].map((s) => (
            <div key={s} data-shot={s} className="h-[100svh]" />
          ))}
        </div>
      </div>

      <Beat shot="news" title="Maya hears a name and a time.">
        <Said who="Nora">
          Hi Maya, good news. Jordan accepted the job and will arrive at Unit 3B in 27 minutes.
        </Said>
        <p>When the time is up, Nora checks that Jordan really came. If not, she starts calling again.</p>
      </Beat>

      <Beat shot="brief" title="By morning, it’s one page." morning>
        <p>Every call, decision and arrival is on the record, and what could wait did wait.</p>
        <ul className="grid gap-3 border-t-2 border-ink pt-4">
          <li>
            <b className="font-[680]">Ceiling leak in 3B.</b> Alex didn’t pick up, Priya couldn’t come, Jordan
            took it. Closed.
          </li>
          <li>
            <b className="font-[680]">Dishwasher in 2C won’t drain.</b> No hazard, so nobody was woken up.
            It’s first on the office’s list at 8 AM.
          </li>
        </ul>
      </Beat>

      <section className="beat morning" data-shot="close" aria-labelledby="close">
        <div className="words">
          <h2 id="close">Your turn. Tell her something’s leaking.</h2>
          <div className="mt-6">
            <Doors phone={phone} />
          </div>
          <p className="mt-10 max-w-[34em] text-[0.94rem] leading-snug text-soft">
            Harborview Lofts and everyone on its team are fictional, and this line can’t send real help. In an
            emergency in the US, call 911.{' '}
            <Link href="/how-it-works" className="link">
              How Nora works
            </Link>
          </p>
        </div>
      </section>
    </main>
  )
}
