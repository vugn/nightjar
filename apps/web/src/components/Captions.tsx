'use client'

import { type RefObject, useEffect, useRef, useState } from 'react'
import { isNora, type Line } from '../lib/story.ts'

// Roughly how fast Nora talks, in seconds per word.
const pace = 0.3

/** The current call as subtitles. Opening it shows every line from the start. */
export function Captions({
  lines,
  empty,
  spoken,
}: {
  lines: readonly Line[]
  empty?: string
  /** The line a clip is speaking now, which drives its own words through --said. */
  spoken?: { id: string; ref: RefObject<HTMLParagraphElement | null> }
}) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const seen = useRef(new Set<string>())
  const from = open
    ? 0
    : Math.max(lines.length - 3, lines.findLastIndex((l) => l.call !== lines.at(-1)!.call) + 1)
  const shown = lines.slice(from)
  const size = lines.length + (lines.at(-1)?.text.length ?? 0)

  useEffect(() => {
    if (open || size) box.current?.scrollTo({ top: box.current.scrollHeight })
  }, [open, size])
  useEffect(() => {
    for (const l of lines) seen.current.add(l.id)
  }, [lines])

  if (!lines.length && !empty) return null
  return (
    <section className="subtitles" data-open={open} aria-label="Call transcript">
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard users need to reach it to scroll */}
      <div className="transcript" ref={box} role="log" tabIndex={0} aria-label="What has been said">
        {shown.length ? (
          shown.map((l, i) => {
            const clip = spoken?.id === l.id
            const reveal = clip || (l.paced && i === shown.length - 1 && !seen.current.has(l.id))
            const words = l.text.split(' ')
            const same = i > 0 && shown[i - 1]!.speaker === l.speaker && !shown[i - 1]!.step
            return (
              <p
                key={l.id}
                ref={clip ? spoken.ref : undefined}
                className={clip ? 'spoken' : undefined}
                data-nora={isNora(l.speaker) || undefined}
                data-step={l.step || undefined}
              >
                {!l.step && !same && <b>{l.speaker.split(' · ')[0]}</b>}
                <span>
                  {reveal
                    ? words.map((w, n) => (
                        <span
                          // biome-ignore lint/suspicious/noArrayIndexKey: the words of a line never move
                          key={n}
                          className="word"
                          style={
                            clip
                              ? ({ '--at': n / words.length } as object)
                              : { animationDelay: n * pace + 's' }
                          }
                        >
                          {w}{' '}
                        </span>
                      ))
                    : l.text}
                </span>
              </p>
            )
          })
        ) : (
          <p>{empty}</p>
        )}
      </div>
      <div
        className={
          'mt-2 flex justify-center wide:absolute wide:right-10 wide:bottom-5 wide:mt-0' +
          (lines.length > 2 ? '' : ' invisible')
        }
      >
        <button
          type="button"
          className="link text-[0.94rem]"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? 'Close transcript' : 'Whole transcript'}
        </button>
      </div>
    </section>
  )
}
