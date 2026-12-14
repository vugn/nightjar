import { buildMeta } from '../../../../../packages/core/commands.ts'
import { getRuntime } from '../../lib/runtime.ts'
import { PublicHeader } from '../../components/PublicHeader.tsx'
import { GuideView } from '../../components/GuideView.tsx'

export const dynamic = 'force-dynamic'

export default async function GuidePage() {
  const rt = await getRuntime()
  const meta = await buildMeta(rt.env, rt.store)

  return (
    <div className="min-h-screen bg-[var(--canvas)] text-[var(--ink)]">
      <PublicHeader />
      <main className="mx-auto max-w-[1344px] px-4 py-6 sm:px-6">
        <GuideView meta={meta} />
      </main>
    </div>
  )
}
