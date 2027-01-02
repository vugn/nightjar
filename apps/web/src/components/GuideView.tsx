'use client'

import Link from 'next/link'
import type { Config } from '../lib/client-api.ts'
import { useDark } from '../lib/theme.ts'
import { useScene } from '../scene/Scene.tsx'
import { Stage } from './Stage.tsx'

export type GuideMeta = Pick<Config, 'voice' | 'phone' | 'ruleVersion' | 'rules'>

const night = [
  [
    'She listens.',
    'Describe the problem in English or Spanish. Nora checks for danger first, then asks for whatever is missing and reads the apartment back.',
  ],
  [
    'A rule decides.',
    'The server runs the facts through a fixed list of rules. Gas, smoke or sparks: leave and call 911, no technician is sent in. A dishwasher waits for 8 AM.',
  ],
  [
    'She rings one person at a time.',
    'Whoever is on shift, has the skill and hasn’t been woken up too often tonight. No answer, voicemail or a no, and she’s already dialing the next one.',
  ],
  [
    'She reports back.',
    'The technician confirms an arrival time by voice or keypad. Nora passes it to the resident, and later checks that the technician really came.',
  ],
] as const

const path = [
  [
    'The call',
    'Twilio answers the number and connects Nora’s voice. If the live voice model can’t run, a second voice pipeline takes over, and after that a plain keypad menu.',
  ],
  [
    'The gateway',
    'A Fastify service holds the conversation. The model can only fill in a fixed form of facts. It can’t pick a priority or dial anybody.',
  ],
  [
    'The dispatcher',
    'A separate worker makes the calls from a queue in PostgreSQL, so a crash or restart picks up where it stopped.',
  ],
  [
    'This screen',
    'Every step is written down first and shown second. What you see here is the record itself.',
  ],
] as const

const levels: Record<string, [string, string]> = {
  P0: ['Leave and call 911', 'text-stop'],
  P1: ['Call the team now', 'text-lamp'],
  P2: ['First thing in the morning', 'text-ink'],
  P3: ['Office hours', 'text-ink'],
}

export function GuideView({ meta }: { meta: GuideMeta }) {
  useScene({ view: 'tower', tod: useDark() ? 0 : 1 })
  return (
    <Stage
      wide
      title={<h1>How Nora works.</h1>}
      note="She’s named after the nightjar, a bird that’s awake while everyone sleeps. Ours sits on the water tower until the phone rings."
    >
      <div className="grid gap-12">
        <section>
          <h2 className="text-[1.9rem]">One call, start to finish</h2>
          <ol className="mt-5 grid gap-5">
            {night.map(([title, text]) => (
              <li key={title}>
                <h3 className="text-[1.25rem]">{title}</h3>
                <p className="mt-1">{text}</p>
              </li>
            ))}
          </ol>
          <Link href="/desk?start=1" className="btn btn-main mt-6">
            Watch a night in one minute
          </Link>
        </section>

        <section>
          <h2 className="text-[1.9rem]">The rules</h2>
          <p className="mt-2">
            {meta.rules.length} of them, checked from the most dangerous down. The first match sets the
            priority, and Nora reads out its words exactly as written. This is version {meta.ruleVersion}.
          </p>
          {Object.entries(levels).map(([level, [what, color]]) => (
            <div key={level} className="mt-6">
              <h3 className={'text-[1.25rem] ' + color}>
                {level}: {what.charAt(0).toLowerCase() + what.slice(1)}
              </h3>
              <ul className="mt-2 grid gap-1.5">
                {meta.rules
                  .filter((r) => r.level === level)
                  .map((r) => (
                    <li key={r.id} className="grid grid-cols-[3rem_1fr] gap-2">
                      <span className="text-soft">{r.id}</span>
                      <span>{r.reason}</span>
                    </li>
                  ))}
              </ul>
            </div>
          ))}
        </section>

        <section>
          <h2 className="text-[1.9rem]">Under the roof</h2>
          <p className="mt-2">
            {meta.phone
              ? 'The line you can call right now runs in ' + meta.voice + ' mode.'
              : 'This build is in simulation mode: no phone line and no paid AI is connected.'}
          </p>
          <dl className="mt-5 grid gap-4">
            {path.map(([name, text]) => (
              <div key={name} className="grid gap-x-6 sm:grid-cols-[9rem_1fr]">
                <dt className="font-[680]">{name}</dt>
                <dd>{text}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section>
          <h2 className="text-[1.9rem]">Privacy and safety</h2>
          <div className="mt-2 grid gap-3">
            <p>
              This demo can’t send real help. In an emergency in the US, call 911. Harborview Lofts and its
              staff are made up, so please use made-up details too.
            </p>
            <p>
              Nightjar stores no audio. It keeps reports, transcripts, consent, call identifiers and the
              numbers it may call back for up to 24 hours. You can delete all of it from Records. Voice
              providers handle call content under their own policies.
            </p>
            <p className="flex flex-wrap gap-x-5">
              <a className="link" href="/third-party-licenses.txt">
                Software licenses
              </a>
              <a className="link" href="/font-licenses.txt">
                Font license
              </a>
            </p>
          </div>
        </section>
      </div>
    </Stage>
  )
}
