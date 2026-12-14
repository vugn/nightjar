'use client'

import { useState } from 'react'
import { Plus, RotateCcw, Trash2, Users } from 'lucide-react'
import type { Staff } from '../../../../packages/dispatch/roster.ts'
import { request, words } from '../lib/client-api.ts'
import { useDesk } from './DeskProvider.tsx'

const ALL_SKILLS = ['plumbing', 'general', 'electrical', 'hvac', 'locksmith'] as const
const STAFF_TIERS = ['primary', 'backup', 'vendor', 'manager', 'backup_manager'] as const

export function RosterView() {
  const { session, refreshSession } = useDesk()
  const [name, setName] = useState('')
  const [tier, setTier] = useState<(typeof STAFF_TIERS)[number]>('backup')
  const [skills, setSkills] = useState<string[]>(['plumbing', 'general'])
  const [limit, setLimit] = useState(2)
  const [consent, setConsent] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  if (!session) return null
  const { user, data, config } = session
  const isAdmin = user.role === 'admin'
  const coreIds = new Set(['alex', 'priya', 'jordan', 'acme', 'dana', 'sam'])

  async function toggleShift(member: Staff, onShift: boolean) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await request('roster', 'PATCH', { id: member.id, onShift })
      await refreshSession()
      setNotice(member.name + (onShift ? ' marked on shift.' : ' marked off shift.'))
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function addMember(e: React.FormEvent) {
    e.preventDefault()
    if (!skills.length) {
      setError('Select at least one skill.')
      return
    }
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await request('roster', 'POST', { name: name.trim(), tier, skills, limit: Number(limit), consent })
      await refreshSession()
      setName('')
      setNotice('Added ' + name.trim() + ' to this session roster.')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function removeMember(id?: string) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await request(id ? 'roster?id=' + encodeURIComponent(id) : 'roster', 'DELETE')
      await refreshSession()
      setNotice(id ? 'Removed custom technician.' : 'Reset roster to Maple Court defaults.')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="m-0 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
            {config.property} · {config.address} / On-Call Roster
          </p>
          <h1 className="m-0 mt-1 font-display text-2xl font-bold tracking-tight text-[var(--ink)]">
            On-call team &amp; shift roster
          </h1>
          <p className="m-0 mt-1 text-sm text-[var(--ink-muted)]">
            Changes here apply live to the dispatch ranking engine for this sandbox. No phone numbers are stored.
          </p>
        </div>

        {isAdmin && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void removeMember()}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
          >
            <RotateCcw size={13} aria-hidden="true" />
            <span>Reset defaults</span>
          </button>
        )}
      </div>

      {!isAdmin && (
        <p
          role="status"
          className="m-0 rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] px-4 py-3 text-xs font-medium text-[var(--ink)]"
        >
          Read-only view ({user.role}). Sign in with the Property Manager (Admin) account to edit shift availability or
          add team members.
        </p>
      )}

      {error && (
        <p
          role="alert"
          className="m-0 rounded-lg border border-[var(--crimson-border)] bg-[var(--crimson-soft)] px-4 py-3 text-xs font-medium text-[var(--crimson)]"
        >
          {error}
        </p>
      )}
      {notice && (
        <p
          role="status"
          className="m-0 rounded-lg border border-[var(--emerald-border)] bg-[var(--emerald-soft)] px-4 py-3 text-xs font-medium text-[var(--emerald)]"
        >
          {notice}
        </p>
      )}

      <section className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3">
          <h2 className="m-0 flex items-center gap-2 text-sm font-semibold text-[var(--ink)]">
            <Users size={15} className="text-[var(--accent)]" aria-hidden="true" />
            <span>Active roster ({data.staff.length} members)</span>
          </h2>
        </div>

        <div className="divide-y divide-[var(--border)]">
          {data.staff.map((m) => {
            const offShift = data.dutyOverrides[m.id]?.onShift === false
            return (
              <div
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-sm font-semibold text-[var(--ink)]">{m.name}</strong>
                    <span className="rounded border border-[var(--border)] bg-[var(--slate-pill)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)]">
                      {words(m.tier)}
                    </span>
                    <span
                      className={
                        'rounded border px-2 py-0.5 text-[11px] font-semibold ' +
                        (offShift
                          ? 'border-[var(--crimson-border)] bg-[var(--crimson-soft)] text-[var(--crimson)]'
                          : 'border-[var(--emerald-border)] bg-[var(--emerald-soft)] text-[var(--emerald)]')
                      }
                    >
                      {offShift ? 'Off shift' : 'On shift'}
                    </span>
                  </div>
                  <p className="m-0 text-xs text-[var(--ink-muted)]">
                    Skills: {m.skills.join(', ')} · Max {m.limit} wake-ups/night · AI consent:{' '}
                    {m.consent ? 'Enabled' : 'Disabled'}
                  </p>
                </div>

                {isAdmin && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void toggleShift(m, offShift)}
                      className="h-9 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
                    >
                      {offShift ? 'Put on shift' : 'Set off shift'}
                    </button>
                    {!coreIds.has(m.id) && (
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={'Remove ' + m.name}
                        onClick={() => void removeMember(m.id)}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[var(--crimson-border)] bg-[var(--surface)] text-[var(--crimson)] hover:bg-[var(--crimson-soft)] disabled:opacity-50"
                      >
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </section>

      {isAdmin && (
        <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <div className="mb-4 flex items-center gap-2 border-b border-[var(--border)] pb-3">
            <Plus size={16} className="text-[var(--accent)]" aria-hidden="true" />
            <h2 className="m-0 text-base font-semibold text-[var(--ink)]">Add fictional on-call technician</h2>
          </div>

          <form onSubmit={(e) => void addMember(e)} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label htmlFor="tech-name" className="flex flex-col gap-1.5 text-xs font-semibold text-[var(--ink)]">
              <span>Full name</span>
              <input
                id="tech-name"
                type="text"
                required
                minLength={2}
                maxLength={60}
                placeholder="Fictional technician name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="h-10 rounded-md border border-[var(--border-strong)] bg-[var(--canvas)] px-3 text-sm font-normal text-[var(--ink)]"
              />
            </label>

            <label htmlFor="tech-tier" className="flex flex-col gap-1.5 text-xs font-semibold text-[var(--ink)]">
              <span>Dispatch tier</span>
              <select
                id="tech-tier"
                value={tier}
                onChange={(e) => setTier(e.target.value as (typeof STAFF_TIERS)[number])}
                className="h-10 rounded-md border border-[var(--border-strong)] bg-[var(--canvas)] px-3 text-sm font-normal text-[var(--ink)]"
              >
                {STAFF_TIERS.map((t) => (
                  <option key={t} value={t}>
                    {words(t)}
                  </option>
                ))}
              </select>
            </label>

            <fieldset className="m-0 border-0 p-0 sm:col-span-2">
              <legend className="mb-2 text-xs font-semibold text-[var(--ink)]">Trade skills</legend>
              <div className="flex flex-wrap gap-3">
                {ALL_SKILLS.map((sk) => {
                  const checked = skills.includes(sk)
                  return (
                    <label key={sk} className="inline-flex items-center gap-1.5 text-xs text-[var(--ink)]">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setSkills((prev) =>
                            e.target.checked ? [...prev, sk] : prev.filter((item) => item !== sk),
                          )
                        }
                        className="h-4 w-4 accent-[var(--accent)]"
                      />
                      <span>{words(sk)}</span>
                    </label>
                  )
                })}
              </div>
            </fieldset>

            <label htmlFor="tech-limit" className="flex flex-col gap-1.5 text-xs font-semibold text-[var(--ink)]">
              <span>Nightly call limit</span>
              <input
                id="tech-limit"
                type="number"
                min={1}
                max={20}
                value={limit}
                onChange={(e) => setLimit(Number(e.target.value))}
                className="num h-10 rounded-md border border-[var(--border-strong)] bg-[var(--canvas)] px-3 text-sm font-normal text-[var(--ink)]"
              />
            </label>

            <label className="flex items-center gap-2 pt-5 text-xs font-medium text-[var(--ink)]">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              <span>Pre-authorized for simulated AI job calls</span>
            </label>

            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={busy || !name.trim()}
                className="inline-flex h-10 items-center gap-2 rounded-md bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                <Plus size={14} aria-hidden="true" />
                <span>Add technician</span>
              </button>
            </div>
          </form>
        </section>
      )}
    </div>
  )
}
