import type { ReactNode } from 'react'
import { follow } from '../scene/Scene.tsx'
import { type Cast, type Person, people } from '../scene/store.ts'

/** The building on one side, the work on the other. The empty middle is where the camera aims. */
export function Stage({
  title,
  note,
  foot,
  wide,
  hour,
  children,
}: {
  title: ReactNode
  note?: ReactNode
  foot?: ReactNode
  wide?: boolean
  /** Sets the time of day for the whole page, whatever the theme. */
  hour?: 'night' | 'morning'
  children: ReactNode
}) {
  return (
    <main className="stage" data-wide={wide} data-hour={hour}>
      <div className="side">
        {title}
        {note && (
          <div className="mt-4 max-w-[30em] text-[1.06rem] leading-snug text-ink wide:text-[1.15rem]">
            {note}
          </div>
        )}
        <div className="view" data-stage />
        {foot}
      </div>
      <div className="sheet">{children}</div>
    </main>
  )
}

const refs = { alex: follow('alex'), priya: follow('priya'), jordan: follow('jordan'), van: follow('van') }
const names: Record<Person, string> = { alex: 'Alex', priya: 'Priya', jordan: 'Jordan' }

/** Names that follow the houses. The same facts are in the sheet, so they stay out of the accessibility tree. */
export function Pins({ notes }: { notes: Partial<Record<Person, readonly [Cast, string]>> }) {
  return (
    <div aria-hidden="true">
      {people.map((p) => {
        const [how, note] = notes[p] ?? ['idle', '']
        return (
          <div key={p} ref={refs[p]} className="pin" data-how={how}>
            <span>
              <b>{names[p]}</b>
              {note && <small>{note}</small>}
            </span>
          </div>
        )
      })}
    </div>
  )
}
