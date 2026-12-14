import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import type { ReactNode } from 'react'
import { getRuntime } from '../../lib/runtime.ts'
import { DeskProvider } from '../../components/DeskProvider.tsx'
import { AppShell } from '../../components/AppShell.tsx'

export const dynamic = 'force-dynamic'

export default async function WorkspaceLayout({ children }: { children: ReactNode }) {
  const rt = await getRuntime()
  const session = await rt.auth.api.getSession({ headers: await headers() })
  if (!session?.user) redirect('/sign-in')
  return (
    <DeskProvider>
      <AppShell>{children}</AppShell>
    </DeskProvider>
  )
}
