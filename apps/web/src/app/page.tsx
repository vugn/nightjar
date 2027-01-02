import { environment } from '../../../../packages/core/env.ts'
import { publicRules } from '../../../../packages/triage/index.ts'
import { LandingView } from '../components/LandingView.tsx'

// The phone number comes from the running server, so this page is rendered per request. It needs no session.
export const dynamic = 'force-dynamic'

export default function HomePage() {
  const env = environment()
  return (
    <LandingView
      phone={env.VOICE_MODE === 'off' ? null : env.TWILIO_PHONE_NUMBER}
      rules={publicRules.map(({ id, level, reason }) => ({ id, level, reason }))}
    />
  )
}
