'use client'

import { useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useDesk } from './DeskProvider.tsx'
import { LiveCallStage } from './LiveCallStage.tsx'
import { OnboardingStage } from './OnboardingStage.tsx'

export function DeskView() {
  const params = useSearchParams()
  const { session, phone } = useDesk()
  const initialStageParam = params.get('stage')
  const startParam = params.get('start') === '1'

  const [stage, setStage] = useState<'onboarding' | 'live'>(initialStageParam === 'live' ? 'live' : 'onboarding')

  useEffect(() => {
    if (initialStageParam === 'live') {
      setStage('live')
      return
    }
    const data = session?.data
    if (
      phone.phase !== 'offline' ||
      Boolean(data?.linked) ||
      Boolean(data?.intake) ||
      Boolean(data?.tickets.some((t) => t.channel === 'voice'))
    ) {
      setStage('live')
    }
  }, [initialStageParam, phone.phase, session?.data])

  if (stage === 'live') {
    return <LiveCallStage onReplayDemo={() => setStage('onboarding')} />
  }

  return <OnboardingStage autoPlay={startParam} onComplete={() => setStage('live')} />
}
