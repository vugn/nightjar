import type { Metadata } from 'next'
import { safeId } from '../../../../../../packages/core/commands.ts'
import { deviceView, findDevice } from '../../../../../../packages/core/devices.ts'
import { browserOn } from '../../../../../../packages/core/env.ts'
import { JoinView } from '../../../components/JoinView.tsx'
import { getRuntime } from '../../../lib/runtime.ts'

export const dynamic = 'force-dynamic'
// The link is a key to one role, so it stays out of search results and referrers.
export const metadata: Metadata = {
  title: 'Nightjar: you’re on call',
  robots: { index: false },
  referrer: 'no-referrer',
}

export default async function JoinPage({ params }: { params: Promise<{ key: string }> }) {
  const rt = await getRuntime()
  const key = safeId.safeParse((await params).key)
  const device = key.success ? await findDevice(rt.calls, key.data) : undefined
  const view = device && (await deviceView(rt.calls, device))
  return (
    <JoinView
      joinKey={key.data ?? ''}
      person={view?.staff ?? null}
      property={view?.property ?? ''}
      online={browserOn(rt.env)}
    />
  )
}
