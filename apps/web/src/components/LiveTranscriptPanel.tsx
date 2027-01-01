'use client'

import { useEffect, useRef, useState } from 'react'

export type TranscriptLeg = 'inbound' | 'tech' | 'callback' | 'arrival'

export type TranscriptEntry = {
  id: string
  speaker: string
  text: string
  leg?: TranscriptLeg
  reveal?: boolean
  streaming?: boolean
  // A dispatch step (missed, declined, escalated), shown as a status line rather than speech.
  system?: boolean
}

const LEG_LABELS: Record<TranscriptLeg, string> = {
  inbound: 'Resident intake',
  tech: 'Technician dispatch',
  callback: 'Resident callback',
  arrival: 'Arrival check',
}

function wordCount(text: string): number {
  const trimmed = text.trim()
  return trimmed ? trimmed.split(/\s+/).length : 0
}

function sliceWords(text: string, count: number): string {
  const words = text.trim().split(/\s+/)
  if (count >= words.length) return text
  return words.slice(0, Math.max(1, count)).join(' ')
}

export function LiveTranscriptPanel({
  entries,
  active = false,
  statusText,
  callerName,
  unit,
  severity,
  eta,
}: {
  entries: TranscriptEntry[]
  active?: boolean
  statusText?: string
  callerName?: string
  unit?: string
  severity?: string
  eta?: string
}) {
  const logRef = useRef<HTMLDivElement>(null)
  const seenRef = useRef<Set<string> | null>(null)
  const [revealed, setRevealed] = useState<Record<string, number>>({})
  const [reducedMotion, setReducedMotion] = useState(false)

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    setReducedMotion(mq.matches)
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  // Initialize seen set on first render so existing page-load history displays immediately without replay
  if (seenRef.current === null) {
    seenRef.current = new Set(entries.map((e) => e.id))
  }

  useEffect(() => {
    const seen = seenRef.current!
    const nextReveal: Record<string, number> = {}
    let added = false
    for (const entry of entries) {
      if (seen.has(entry.id)) continue
      seen.add(entry.id)
      if (entry.reveal && active && !reducedMotion && wordCount(entry.text) > 1) {
        nextReveal[entry.id] = 1
        added = true
      }
    }
    if (added) setRevealed((prev) => ({ ...prev, ...nextReveal }))
  }, [entries, active, reducedMotion])

  // Snap older or completed entries immediately, and advance the latest reveal entry word-by-word
  useEffect(() => {
    const activeIds = new Set(
      entries
        .filter((e, i) => {
          if (!e.reveal || !active || reducedMotion || i < entries.length - 1) return false
          const cur = revealed[e.id]
          return cur != null && cur < wordCount(e.text)
        })
        .map((e) => e.id),
    )

    const hasStale = Object.keys(revealed).some((id) => !activeIds.has(id))
    if (hasStale) {
      setRevealed((prev) => {
        const next: Record<string, number> = {}
        for (const id of activeIds) if (prev[id] != null) next[id] = prev[id]!
        return next
      })
    }

    if (activeIds.size === 0) return
    const timer = window.setInterval(() => {
      setRevealed((prev) => {
        const next: Record<string, number> = {}
        let changed = false
        for (const entry of entries) {
          if (!activeIds.has(entry.id)) continue
          const total = wordCount(entry.text)
          const cur = prev[entry.id] ?? total
          if (cur < total) {
            next[entry.id] = cur + 1
            changed = true
          }
        }
        return changed ? next : {}
      })
    }, 65)
    return () => window.clearInterval(timer)
  }, [entries, revealed, active, reducedMotion])

  const lastRevealed = entries.at(-1)?.id ? revealed[entries.at(-1)!.id] : undefined
  const scrollSignature =
    entries.length + ':' + (entries.at(-1)?.text.length ?? 0) + ':' + (lastRevealed ?? 0)
  const prevScrollSigRef = useRef('')
  useEffect(() => {
    if (prevScrollSigRef.current === scrollSignature) return
    prevScrollSigRef.current = scrollSignature
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [scrollSignature])

  const isStreamingAny = entries.some((e) => e.streaming || (revealed[e.id] ?? Infinity) < wordCount(e.text))

  return (
    <section
      aria-label="Live conversation transcript"
      className="flex w-full flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-sm lg:h-[636px] lg:w-[400px]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-3">
        <div className="flex items-center gap-2">
          <span
            className={
              'inline-block h-2 w-2 rounded-full ' +
              (isStreamingAny
                ? 'animate-pulse bg-[var(--accent)]'
                : active
                  ? 'bg-[var(--emerald)]'
                  : 'bg-[var(--ink-faint)]')
            }
            aria-hidden="true"
          />
          <h2 className="m-0 text-xs font-bold uppercase tracking-wider text-[var(--ink)]">
            Live transcript
          </h2>
        </div>
        <span className="num rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--ink-muted)]">
          {statusText || (active ? 'Active call' : entries.length ? 'Recorded' : 'Waiting')}
        </span>
      </div>

      {(callerName || unit || severity || eta) && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-[11px]">
          {callerName && (
            <span className="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2 py-0.5 font-medium text-[var(--ink)]">
              Caller: {callerName}
            </span>
          )}
          {unit && (
            <span className="num rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2 py-0.5 font-medium text-[var(--ink)]">
              Unit {unit}
            </span>
          )}
          {severity && (
            <span className="num rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2 py-0.5 font-bold text-[var(--accent)]">
              {severity}
            </span>
          )}
          {eta && (
            <span className="num rounded-md border border-[var(--emerald-border)] bg-[var(--emerald-soft)] px-2 py-0.5 font-semibold text-[var(--emerald)]">
              ETA {eta}
            </span>
          )}
        </div>
      )}

      <div
        ref={logRef}
        className="transcript max-h-[380px] flex-1 space-y-2.5 overflow-y-auto p-4 text-xs lg:max-h-none"
        role="log"
        aria-live="polite"
      >
        {entries.length === 0 ? (
          <div className="flex h-full min-h-[220px] flex-col items-center justify-center text-center">
            <p className="m-0 max-w-[260px] text-xs leading-relaxed text-[var(--ink-muted)]">
              Transcript will stream here word-for-word as Nora, the resident, and the technician speak.
            </p>
          </div>
        ) : (
          entries.map((entry, idx) => {
            const prevLeg = idx > 0 ? entries[idx - 1]?.leg : undefined
            const showDivider = entry.leg && entry.leg !== prevLeg
            const limit = revealed[entry.id]
            const total = wordCount(entry.text)
            const revealing = limit != null && limit < total
            const shownText = revealing ? sliceWords(entry.text, limit) : entry.text
            const isNora = entry.speaker.startsWith('Nora')

            return (
              <div key={entry.id} className="space-y-2">
                {showDivider && (
                  <div className="flex items-center gap-2 pt-1">
                    <span className="h-px flex-1 bg-[var(--border)]" />
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                      {LEG_LABELS[entry.leg!]}
                    </span>
                    <span className="h-px flex-1 bg-[var(--border)]" />
                  </div>
                )}
                {entry.system ? (
                  <p className="m-0 text-center text-[11px] font-medium text-[var(--ink-muted)]">
                    {entry.text}
                  </p>
                ) : (
                  <div
                    className={
                      'rounded-xl border px-3 py-2 leading-relaxed ' +
                      (isNora
                        ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                        : 'border-[var(--border)] bg-[var(--surface-subtle)]')
                    }
                  >
                    <div className="mb-0.5 flex items-center justify-between gap-2">
                      <span
                        className={'font-bold ' + (isNora ? 'text-[var(--accent)]' : 'text-[var(--ink)]')}
                      >
                        {entry.speaker}
                      </span>
                      {(entry.streaming || revealing) && (
                        <span
                          className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--accent)]"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                    <p className="m-0 text-[var(--ink)]">{shownText}</p>
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>
    </section>
  )
}
