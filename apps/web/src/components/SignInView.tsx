'use client'

import { useEffect, useState } from 'react'
import { ArrowRight, KeyRound, Lock, ShieldCheck } from 'lucide-react'
import type { DemoAccount, DemoRole } from '../../../../packages/core/auth.ts'
import { authClient } from '../lib/auth-client.ts'
import { PublicHeader } from './PublicHeader.tsx'

export function SignInView({
  accounts,
  initialRole,
}: {
  accounts: readonly DemoAccount[]
  initialRole?: DemoRole
}) {
  const starter = accounts.find((a) => a.role === initialRole) ?? accounts[0]!
  const [selectedRole, setSelectedRole] = useState<DemoRole>(starter.role)
  const [email, setEmail] = useState(starter.email)
  const [password, setPassword] = useState(starter.password)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const match = accounts.find((a) => a.role === selectedRole)
    if (match) {
      setEmail(match.email)
      setPassword(match.password)
    }
  }, [selectedRole, accounts])

  async function submitCredentials(eMail: string, pass: string) {
    setBusy(true)
    setError('')
    try {
      const res = await authClient.signIn.email({ email: eMail, password: pass })
      if (res.error) {
        setError(res.error.message || 'Invalid demo credentials.')
        return
      }
      sessionStorage.removeItem('selected')
      window.location.assign('/desk')
    } catch {
      setError('Could not complete sign-in. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="min-h-screen bg-[var(--canvas)] text-[var(--ink)]">
      <PublicHeader showRolesLink={false} />

      <main className="mx-auto max-w-4xl space-y-8 px-4 py-10 sm:px-6">
        <div className="space-y-2">
          <p className="m-0 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
            <Lock size={13} aria-hidden="true" />
            Demo Access Only · Sign-Up Disabled
          </p>
          <h1 className="m-0 font-display text-3xl font-bold tracking-tight text-[var(--ink)]">
            Sign in to Nightjar
          </h1>
          <p className="m-0 text-sm text-[var(--ink-muted)]">
            Pick a pre-seeded demo account below to load its private workspace and role permissions, or enter credentials
            manually.
          </p>
        </div>

        <section aria-label="One-click demo accounts" className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {accounts.map((acc) => {
            const active = selectedRole === acc.role
            return (
              <div
                key={acc.id}
                className={
                  'flex flex-col justify-between rounded-xl border p-4 transition-colors ' +
                  (active
                    ? 'border-[var(--accent-border)] bg-[var(--surface)] shadow-xs'
                    : 'border-[var(--border)] bg-[var(--surface-subtle)]')
                }
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="rounded border border-[var(--border)] bg-[var(--slate-pill)] px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
                      {acc.role}
                    </span>
                    {active && <ShieldCheck size={15} className="text-[var(--accent)]" aria-hidden="true" />}
                  </div>
                  <h2 className="m-0 text-base font-semibold text-[var(--ink)]">{acc.name}</h2>
                  <p className="m-0 text-xs font-medium text-[var(--accent)]">{acc.label}</p>
                  <p className="m-0 text-xs leading-relaxed text-[var(--ink-muted)]">{acc.summary}</p>
                  <p className="num m-0 pt-1 text-[11px] text-[var(--ink-faint)]">{acc.email}</p>
                </div>

                <div className="mt-4 flex flex-col gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setSelectedRole(acc.role)
                      void submitCredentials(acc.email, acc.password)
                    }}
                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-md bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    <span>Sign in as {acc.name.split(' ')[0]}</span>
                    <ArrowRight size={13} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setSelectedRole(acc.role)}
                    className="inline-flex h-9 items-center justify-center rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
                  >
                    Fill form
                  </button>
                </div>
              </div>
            )
          })}
        </section>

        <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <div className="mb-4 flex items-center gap-2 border-b border-[var(--border)] pb-3">
            <KeyRound size={16} className="text-[var(--accent)]" aria-hidden="true" />
            <h2 className="m-0 text-base font-semibold text-[var(--ink)]">Sign in with email &amp; password</h2>
          </div>

          <form
            className="grid grid-cols-1 gap-4 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault()
              void submitCredentials(email, password)
            }}
          >
            <label htmlFor="signin-email" className="flex flex-col gap-1.5 text-xs font-semibold text-[var(--ink)]">
              <span>Email address</span>
              <input
                id="signin-email"
                type="email"
                required
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="h-11 rounded-md border border-[var(--border-strong)] bg-[var(--canvas)] px-3 text-sm font-normal text-[var(--ink)]"
              />
            </label>

            <label htmlFor="signin-password" className="flex flex-col gap-1.5 text-xs font-semibold text-[var(--ink)]">
              <span>Password</span>
              <input
                id="signin-password"
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="h-11 rounded-md border border-[var(--border-strong)] bg-[var(--canvas)] px-3 text-sm font-normal text-[var(--ink)]"
              />
            </label>

            {error && (
              <p
                role="alert"
                className="m-0 rounded-md border border-[var(--crimson-border)] bg-[var(--crimson-soft)] px-3 py-2 text-xs font-medium text-[var(--crimson)] sm:col-span-2"
              >
                {error}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 sm:col-span-2">
              <p className="m-0 text-xs text-[var(--ink-muted)]">
                Public registration is closed. Only pre-seeded Nightjar roles can access the console.
              </p>
              <button
                type="submit"
                disabled={busy || !email.trim() || !password}
                className="inline-flex h-11 items-center gap-2 rounded-md bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                <span>{busy ? 'Signing in…' : 'Sign in'}</span>
                <ArrowRight size={15} aria-hidden="true" />
              </button>
            </div>
          </form>
        </section>
      </main>
    </div>
  )
}
