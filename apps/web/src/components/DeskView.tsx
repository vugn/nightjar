'use client'

import { useSearchParams } from 'next/navigation'
import { DualPhoneStage, type StudyCase } from './DualPhoneStage.tsx'

export function DeskView() {
  const params = useSearchParams()
  const rawCase = params.get('case')
  const initialCase: StudyCase =
    rawCase === 'leak' || rawCase === 'gas' || rawCase === 'routine' || rawCase === 'spanish' ? rawCase : 'leak'
  const initialDemo = params.get('demo') ?? undefined
  const initialMode = params.get('mode') ?? undefined
  const initialTicketId = params.get('ticket') ?? undefined

  return (
    <DualPhoneStage
      initialCase={initialCase}
      initialDemo={initialDemo}
      initialMode={initialMode}
      initialTicketId={initialTicketId}
    />
  )
}
