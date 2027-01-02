import type { ReactNode } from 'react'
import { Gate } from '../../components/Gate.tsx'

export const dynamic = 'force-dynamic'

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return <Gate>{children}</Gate>
}
