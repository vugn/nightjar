'use client'

import { useState } from 'react'
import type { Staff } from '../../../../packages/dispatch/roster.ts'
import { request, words } from '../lib/client-api.ts'
import { useDark } from '../lib/theme.ts'
import { castOf } from '../scene/direct.ts'
import { useScene } from '../scene/Scene.tsx'
import { people } from '../scene/store.ts'
import { useDesk } from './DeskProvider.tsx'
import { Pins, Stage } from './Stage.tsx'

const skillsList = ['plumbing', 'general', 'electrical', 'hvac', 'locksmith'] as const
const tiers = ['primary', 'backup', 'vendor', 'manager', 'backup_manager'] as const
const when: Record<(typeof tiers)[number], string> = {
  primary: 'Called first',
  backup: 'Called when the first doesn’t take it',
  vendor: 'Outside company, called by the manager',
  manager: 'Called when nobody on the team takes it',
  backup_manager: 'Called when the manager doesn’t answer',
}
const core = new Set(['alex', 'priya', 'jordan', 'acme', 'dana', 'sam'])

export function RosterView() {
  const { session, refreshSession } = useDesk()
  const [name, setName] = useState('')
  const [tier, setTier] = useState<(typeof tiers)[number]>('backup')
  const [skills, setSkills] = useState<string[]>(['plumbing', 'general'])
  const [limit, setLimit] = useState(2)
  const [consent, setConsent] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const { data } = session!
  const off = data.staff.filter((s) => data.dutyOverrides[s.id]?.onShift === false).map((s) => s.id)
  useScene({ view: 'city', tod: useDark() ? 0 : 1, cast: castOf(undefined, off) })

  async function change(work: () => Promise<unknown>, done: string) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await work()
      await refreshSession()
      setNotice(done)
      return true
    } catch (err) {
      setError((err as Error).message)
      return false
    } finally {
      setBusy(false)
    }
  }
  const shift = (m: Staff, onShift: boolean) =>
    change(
      () => request('roster', 'PATCH', { id: m.id, onShift }),
      m.name + (onShift ? ' is on shift.' : ' is off shift, so Nora won’t call.'),
    )

  return (
    <>
      <Pins
        notes={Object.fromEntries(
          people.map((p) => [
            p,
            off.includes(p) ? (['off', 'Off shift'] as const) : (['idle', 'On shift'] as const),
          ]),
        )}
      />
      <Stage
        wide
        title={<h1>Who gets woken up tonight.</h1>}
        note="Nora calls in this order and skips anyone off shift. Changes count from the next call on."
      >
        <h2 className="text-[1.6rem]">On-call team</h2>
        <div aria-live="polite" className="min-h-7">
          {notice && (
            <p role="status" className="font-[620] text-go">
              {notice}
            </p>
          )}
          {error && (
            <p role="alert" className="font-[620] text-stop">
              {error}
            </p>
          )}
        </div>
        <ul className="divide-y divide-line">
          {data.staff.map((m) => {
            const on = !off.includes(m.id)
            return (
              <li key={m.id} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 py-3.5">
                <div className="min-w-0">
                  <b className="text-[1.15rem] font-[680]">{m.name}</b>
                  <span className="block leading-snug">{when[m.tier]}</span>
                  <span className="block text-[0.94rem] leading-snug text-soft">
                    {words(m.skills.join(', '))}. Woken up {m.limit === 1 ? 'once' : m.limit + ' times'} a
                    night at most.
                    {!m.consent && ' Hasn’t agreed to AI calls.'}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  {!core.has(m.id) && (
                    <button
                      type="button"
                      className="link text-[0.94rem]"
                      disabled={busy}
                      aria-label={'Remove ' + m.name}
                      onClick={() =>
                        void change(
                          () => request('roster?id=' + encodeURIComponent(m.id), 'DELETE'),
                          m.name + ' was removed.',
                        )
                      }
                    >
                      Remove
                    </button>
                  )}
                  <label className="flex min-h-11 items-center gap-2.5">
                    <span>On shift</span>
                    <input
                      type="checkbox"
                      role="switch"
                      aria-checked={on}
                      checked={on}
                      disabled={busy}
                      aria-label={m.name + ' on shift'}
                      onChange={() => void shift(m, !on)}
                    />
                  </label>
                </div>
              </li>
            )
          })}
        </ul>
        <button
          type="button"
          className="btn btn-small mt-4"
          disabled={busy}
          onClick={() => void change(() => request('roster', 'DELETE'), 'Back to the original team.')}
        >
          Reset the team
        </button>

        <form
          className="mt-10 grid gap-5 border-t border-line pt-7 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (!skills.length) return setError('Pick at least one skill.')
            void change(
              () => request('roster', 'POST', { name: name.trim(), tier, skills, limit, consent }),
              name.trim() + ' joined the team.',
            ).then((ok) => ok && setName(''))
          }}
        >
          <div className="sm:col-span-2">
            <h2 className="text-[1.6rem]">Add a technician</h2>
            <p className="mt-1 text-soft">Use a made-up name. No phone number is asked for or stored.</p>
          </div>
          <label className="grid gap-1.5">
            <span>Name</span>
            <input
              className="field"
              required
              minLength={2}
              maxLength={60}
              autoComplete="off"
              placeholder="First and last name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className="grid gap-1.5">
            <span>When Nora calls them</span>
            <select className="field" value={tier} onChange={(e) => setTier(e.target.value as typeof tier)}>
              {tiers.map((t) => (
                <option key={t} value={t}>
                  {when[t]}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="sm:col-span-2">
            <legend className="mb-2">What they can fix</legend>
            <div className="flex flex-wrap gap-x-6 gap-y-3">
              {skillsList.map((s) => (
                <label key={s} className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={skills.includes(s)}
                    onChange={(e) =>
                      setSkills((all) => (e.target.checked ? [...all, s] : all.filter((x) => x !== s)))
                    }
                  />
                  {words(s)}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="grid gap-1.5">
            <span>Calls per night, at most</span>
            <input
              className="field"
              type="number"
              min={1}
              max={20}
              value={limit}
              onChange={(e) => setLimit(Number(e.target.value) || 2)}
            />
          </label>
          <label className="flex items-center gap-2.5 sm:pt-7">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            Agreed to be called by an AI
          </label>
          <button
            type="submit"
            className="btn btn-main sm:justify-self-start"
            disabled={busy || !name.trim()}
          >
            Add technician
          </button>
        </form>
      </Stage>
    </>
  )
}
