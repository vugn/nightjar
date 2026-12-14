import { Suspense } from 'react'
import { DeskView } from '../../../components/DeskView.tsx'

export default function DeskPage() {
  return (
    <Suspense fallback={null}>
      <DeskView />
    </Suspense>
  )
}
