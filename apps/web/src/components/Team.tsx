'use client'

import { useState } from 'react'
import type { Snapshot } from '../../../../packages/core/snapshot.ts'
import { request } from '../lib/client-api.ts'
import { holds, lastCall, outcome, skipped } from '../lib/story.ts'
import { useDesk } from './DeskProvider.tsx'
import { Dialog } from './Dialog.tsx'
import { Qr } from './Qr.tsx'

const order = { primary: 'Called first', backup: 'Called next' } as Record<string, string>

/** Who Nora can call tonight, what happened to each of them, and who is a real person. */
export function Team({ ticket }: { ticket?: Snapshot['tickets'][number] }) {
  const { session, seat, play, free, busy } = useDesk()
  const [invite, setInvite] = useState<{ staff: string; url: string }>()
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  if (!session) return null
  const { data, config } = session
  const team = data.staff.filter((s) => s.tier in order && data.dutyOverrides[s.id]?.onShift !== false)
  const running = ticket?.state === 'DISPATCHING'
  // The code closes by itself once the phone is there.
  const invited = team.find(
    (p) => p.id === invite?.staff && !data.devices.some((d) => d.staff === p.id && d.live),
  )
  const guest = invited?.name.split(' ')[0]

  async function share(staff: string) {
    setError('')
    setCopied(false)
    try {
      const { key } = await request<{ key: string }>('devices', 'POST', { staff })
      setInvite({ staff, url: location.origin + '/join/' + key })
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <section aria-labelledby="team">
      <h2 id="team" className="text-[1.3rem]">
        {ticket ? 'Who Nora called' : 'Tonight’s on-call team'}
      </h2>
      {!ticket && (
        <p className="mt-1.5 leading-snug text-soft">
          {config.browser
            ? 'Simulated unless someone takes the role. Hand one to a friend’s phone and it rings for real.'
            : 'Simulated in this build, because its phone line is offline.'}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 font-[620] text-stop">
          {error}
        </p>
      )}
      <ul className="mt-3 divide-y divide-line">
        {team.map((p) => {
          const first = p.name.split(' ')[0]!
          const device = data.devices.find((d) => d.staff === p.id)
          const here = seat.view?.staff.id === p.id && seat.phase !== 'off'
          const live = !!device?.live
          const call = ticket && lastCall(ticket, p.id)
          const how = call?.status
          return (
            <li key={p.id} className="staff py-3" data-status={how}>
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <b className="font-[680]">{p.name}</b>
                  <span className={'block text-[0.94rem] leading-snug ' + (live ? 'text-lamp' : 'text-soft')}>
                    {here
                      ? 'Played on this screen'
                      : live
                        ? 'A real phone'
                        : device?.joined
                          ? 'Phone is away, simulated'
                          : 'Simulated'}
                  </span>
                </div>
                {ticket ? (
                  <span
                    className={
                      'text-right font-[620] ' +
                      (holds(ticket, call)
                        ? 'text-go'
                        : how === 'DECLINED'
                          ? 'text-stop'
                          : how === 'RINGING' || how === 'OFFERED'
                            ? 'text-lamp'
                            : 'text-soft')
                    }
                  >
                    {call
                      ? outcome(call, ticket)
                      : skipped(ticket, p.id) || (running ? 'Waiting' : 'Not needed')}
                  </span>
                ) : (
                  config.browser && (
                    <span className="flex shrink-0 gap-2">
                      {device?.joined || here ? (
                        <button
                          type="button"
                          className="btn btn-small"
                          disabled={busy}
                          onClick={() => void free(p.id)}
                        >
                          Simulate {first}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-small"
                          aria-label={'Use a phone for ' + first}
                          onClick={() => void share(p.id)}
                        >
                          Use a phone
                        </button>
                      )}
                    </span>
                  )
                )}
              </div>
            </li>
          )
        })}
      </ul>
      {invited && (
        <Dialog title={'Who plays ' + guest + '?'} close={() => setInvite(undefined)}>
          <div className="mt-5 grid items-center gap-6 sm:grid-cols-[15rem_1fr]">
            <Qr text={invite!.url} label={'Code that turns a phone into ' + guest + '’s phone'} />
            <div className="leading-snug">
              <p>
                Scan this with a friend’s phone. When Nora calls {guest}, that phone rings. Your friend can
                take the job, say no or let it ring, and she deals with it.
              </p>
              <p className="mt-3 text-soft">The phone has to keep the page open.</p>
            </div>
          </div>
          <div className="mt-6 flex flex-wrap gap-2.5">
            <button
              type="button"
              className="btn"
              onClick={() => void navigator.clipboard.writeText(invite!.url).then(() => setCopied(true))}
            >
              {copied ? 'Link copied' : 'Copy the link'}
            </button>
            {seat.phase === 'off' && (
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => {
                  setInvite(undefined)
                  void play(invited.id)
                }}
              >
                Play {guest} on this screen
              </button>
            )}
            <button type="button" className="btn btn-main" onClick={() => setInvite(undefined)}>
              Done
            </button>
          </div>
        </Dialog>
      )}
      {ticket?.attempts.some((a) => a.pool === 'manager') && (
        <p className="mt-2 text-soft">
          Nobody on the team took it, so {data.staff.find((s) => s.tier === 'manager')?.name ?? 'the manager'}{' '}
          got the next call.
        </p>
      )}
    </section>
  )
}
