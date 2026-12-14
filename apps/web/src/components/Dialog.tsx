'use client'

import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'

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
  useLayoutEffect(() => {
    const trigger = document.activeElement
    const d = ref.current!
    d.showModal()
    return () => {
      d.close()
      if (trigger instanceof HTMLElement) trigger.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      ref={ref}
      className="nj-dialog"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      aria-labelledby="dialog-title"
      onPointerDown={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="p-5">
        <div className="mb-4 flex items-center justify-between border-b border-[var(--border)] pb-3">
          <h2 id="dialog-title" className="m-0 text-base font-semibold text-[var(--ink)]">
            {title}
          </h2>
          <button
            type="button"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface)] text-[var(--ink-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
            aria-label="Close"
            onClick={close}
          >
            <X size={16} />
          </button>
        </div>
        <div className="flex flex-col gap-3">{children}</div>
      </div>
    </dialog>
  )
}
