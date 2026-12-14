import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { DEMO_ACCOUNTS, type DemoRole } from '../../../../../packages/core/auth.ts'
import { getRuntime } from '../../lib/runtime.ts'
import { SignInView } from '../../components/SignInView.tsx'

export const dynamic = 'force-dynamic'

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ role?: string }>
}) {
  const rt = await getRuntime()
  const session = await rt.auth.api.getSession({ headers: await headers() })
  if (session?.user) redirect('/desk')
  const { role } = await searchParams
  const initialRole: DemoRole | undefined =
    role === 'admin' || role === 'resident' || role === 'technician' ? role : undefined
  return <SignInView accounts={DEMO_ACCOUNTS} initialRole={initialRole} />
}
