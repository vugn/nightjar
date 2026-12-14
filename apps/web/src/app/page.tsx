import { headers } from 'next/headers'
import { DEMO_ACCOUNTS } from '../../../../packages/core/auth.ts'
import { getRuntime } from '../lib/runtime.ts'
import { LandingView } from '../components/LandingView.tsx'

export const dynamic = 'force-dynamic'

export default async function HomePage() {
  const rt = await getRuntime()
  const session = await rt.auth.api.getSession({ headers: await headers() })
  return (
    <LandingView
      signedIn={Boolean(session?.user)}
      userName={session?.user?.name ?? null}
      accounts={DEMO_ACCOUNTS}
    />
  )
}
