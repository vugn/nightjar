import { NextRequest } from 'next/server'
import { toNextJsHandler } from 'better-auth/next-js'
import { getRuntime } from '../../../../lib/runtime.ts'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const rt = await getRuntime()
  return toNextJsHandler(rt.auth).GET(req)
}

export async function POST(req: NextRequest) {
  const rt = await getRuntime()
  return toNextJsHandler(rt.auth).POST(req)
}
