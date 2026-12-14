import type { ReactNode } from 'react'
import { DeskProvider } from '../../components/DeskProvider.tsx'
import { AppShell } from '../../components/AppShell.tsx'

export const dynamic = 'force-dynamic'

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return (
    <DeskProvider>
      <AppShell>{children}</AppShell>
    </DeskProvider>
  )
}
