import { headers } from 'next/headers'
import { buildMeta } from '../../../../../packages/core/commands.ts'
import { getRuntime } from '../../lib/runtime.ts'
import { DeskProvider } from '../../components/DeskProvider.tsx'
import { AppShell } from '../../components/AppShell.tsx'
import { PublicHeader } from '../../components/PublicHeader.tsx'
import { GuideView } from '../../components/GuideView.tsx'

export const dynamic = 'force-dynamic'

export default async function GuidePage() {
  const rt = await getRuntime()
  const [session, meta] = await Promise.all([
    rt.auth.api.getSession({ headers: await headers() }),
    buildMeta(rt.env, rt.store),
  ])

  if (session?.user) {
    return (
      <DeskProvider>
        <AppShell>
          <GuideView meta={meta} signedIn={true} />
        </AppShell>
      </DeskProvider>
    )
  }

  return (
    <div className="min-h-screen bg-[var(--canvas)] text-[var(--ink)]">
      <PublicHeader signedIn={false} />
      <main className="mx-auto max-w-[1344px] px-4 py-6 sm:px-6">
        <GuideView meta={meta} signedIn={false} />
      </main>
    </div>
  )
}
