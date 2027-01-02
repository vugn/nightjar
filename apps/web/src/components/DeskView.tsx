'use client'

import { useSearchParams } from 'next/navigation'
import { Film } from './Film.tsx'
import { Live } from './Live.tsx'

export function DeskView() {
  const params = useSearchParams()
  return params.has('start') ? <Film /> : <Live follow={params.has('follow')} />
}
