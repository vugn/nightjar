'use client'

import type { ReactNode } from 'react'
import { useDesk } from './DeskProvider.tsx'

/** Waits for the private session every workspace page needs, and carries its messages. */
export function Gate({ children }: { children: ReactNode }) {
  const { session, loadError, refreshSession, warning, connection } = useDesk()
  if (!session)
    return (
      <main className="stage">
        <div className="side" role={loadError ? 'alert' : 'status'}>
          <h1>{loadError ? 'The desk couldn’t connect.' : 'Waking up the desk.'}</h1>
          {loadError && (
            <>
              <p className="mt-4">{loadError}</p>
              <button
                type="button"
                className="btn btn-main mt-6 self-start"
                onClick={() => void refreshSession()}
              >
                Retry
              </button>
            </>
          )}
        </div>
      </main>
    )
  const message = warning || connection
  return (
    <>
      {children}
      {message && (
        <p
          role={warning ? 'alert' : 'status'}
          className="fixed inset-x-4 bottom-4 z-30 mx-auto w-fit max-w-[36em] rounded-lg bg-panel px-5 py-3 text-ink shadow-[0_8px_30px_rgb(0_0_0/0.35)]"
        >
          {message}
        </p>
      )}
    </>
  )
}
