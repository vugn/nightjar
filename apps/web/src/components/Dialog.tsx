'use client'

import { type ReactNode, useEffect, useRef } from 'react'

export function Dialog({
  title,
  close,
  children,
}: {
  title: string
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  return (
    <dialog ref={ref} className="ask" aria-labelledby="ask-title" onClose={close} closedby="any">
      <h2 id="ask-title" className="text-[1.6rem]">
        {title}
      </h2>
      {children}
    </dialog>
  )
}
