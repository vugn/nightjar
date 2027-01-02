import { environment } from '../../../../../packages/core/env.ts'
import { publicRules, ruleVersion } from '../../../../../packages/triage/index.ts'
import { GuideView } from '../../components/GuideView.tsx'

export const dynamic = 'force-dynamic'

export default function GuidePage() {
  const env = environment()
  const phone = env.VOICE_MODE === 'off' ? null : env.TWILIO_PHONE_NUMBER
  return <GuideView meta={{ voice: env.VOICE_MODE, phone, rules: publicRules, ruleVersion }} />
}
