import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { roster, skillSchema, staffTiers, type Staff } from '../../../../../../packages/dispatch/roster.ts'
import { uid } from '../../../../../../packages/db/interface.ts'
import { Conflict } from '../../../../../../packages/dispatch/state.ts'
import {
  Forbidden,
  enforceRateLimit,
  guardRequest,
  handleError,
  ipKey,
  requireAuth,
  requireScope,
} from '../../../lib/http.ts'
import { getRuntime } from '../../../lib/runtime.ts'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const addStaffSchema = z.strictObject({
  name: z.string().trim().min(2).max(60),
  tier: z.enum(staffTiers),
  skills: z.array(skillSchema).nonempty(),
  limit: z.int().min(1).max(20),
  consent: z.boolean(),
})

const patchStaffSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_]+$/),
  onShift: z.boolean().optional(),
  consent: z.boolean().optional(),
  limit: z.int().min(1).max(20).optional(),
})

const slugId = (name: string) => {
  const clean = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+|_$/g, '')
    .slice(0, 18)
  return (clean || 'staff') + '_' + uid().slice(0, 6)
}

export async function GET(req: NextRequest) {
  const rt = await getRuntime()
  const blocked = guardRequest(req, rt)
  if (blocked) return blocked
  try {
    const user = await requireAuth(req, rt)
    await enforceRateLimit(rt.store, 'api:' + ipKey(req, rt), 240)
    const scope = await requireScope(req, rt.store, user.id)
    const row = await rt.store.scope(scope)
    return NextResponse.json({
      staff: row?.custom_staff ?? roster.staff,
      dutyOverrides: row?.duty_overrides ?? {},
      defaults: roster.staff,
    })
  } catch (err) {
    return handleError(err)
  }
}

export async function POST(req: NextRequest) {
  const rt = await getRuntime()
  const blocked = guardRequest(req, rt)
  if (blocked) return blocked
  try {
    const user = await requireAuth(req, rt)
    if (user.role !== 'admin') throw new Forbidden('Only the Property Manager demo account can edit the roster.')
    await enforceRateLimit(rt.store, 'api:' + ipKey(req, rt), 240)
    const scope = await requireScope(req, rt.store, user.id)
    const input = addStaffSchema.parse(await req.json())
    const result = await rt.store.write(async () => {
      await rt.store.lockScope(scope)
      const row = await rt.store.scope(scope)
      if (!row) throw new Conflict('Session expired.')
      const current = row.custom_staff ?? roster.staff
      if (current.length >= 20) throw new Conflict('Roster limit reached for this session.')
      const member: Staff = {
        id: slugId(input.name),
        name: input.name,
        tier: input.tier,
        skills: [...new Set(input.skills)] as Staff['skills'],
        consent: input.consent,
        limit: input.limit,
      }
      const next = [...current, member]
      await rt.store.setSandboxRoster(scope, next, row.duty_overrides)
      return { member, staff: next, dutyOverrides: row.duty_overrides ?? {} }
    })
    return NextResponse.json(result)
  } catch (err) {
    return handleError(err)
  }
}

export async function PATCH(req: NextRequest) {
  const rt = await getRuntime()
  const blocked = guardRequest(req, rt)
  if (blocked) return blocked
  try {
    const user = await requireAuth(req, rt)
    if (user.role !== 'admin') throw new Forbidden('Only the Property Manager demo account can edit the roster.')
    await enforceRateLimit(rt.store, 'api:' + ipKey(req, rt), 240)
    const scope = await requireScope(req, rt.store, user.id)
    const patch = patchStaffSchema.parse(await req.json())
    const result = await rt.store.write(async () => {
      await rt.store.lockScope(scope)
      const row = await rt.store.scope(scope)
      if (!row) throw new Conflict('Session expired.')
      const current = [...(row.custom_staff ?? roster.staff)]
      const idx = current.findIndex((s) => s.id === patch.id)
      if (idx < 0) throw new Conflict('Team member not found.')
      const existing = current[idx]!
      current[idx] = {
        ...existing,
        ...(patch.consent !== undefined ? { consent: patch.consent } : {}),
        ...(patch.limit !== undefined ? { limit: patch.limit } : {}),
      }
      const overrides = { ...(row.duty_overrides ?? {}) }
      if (patch.onShift !== undefined) {
        overrides[patch.id] = { ...overrides[patch.id], onShift: patch.onShift }
      }
      await rt.store.setSandboxRoster(scope, current, overrides)
      return { staff: current, dutyOverrides: overrides }
    })
    return NextResponse.json(result)
  } catch (err) {
    return handleError(err)
  }
}

export async function DELETE(req: NextRequest) {
  const rt = await getRuntime()
  const blocked = guardRequest(req, rt)
  if (blocked) return blocked
  try {
    const user = await requireAuth(req, rt)
    if (user.role !== 'admin') throw new Forbidden('Only the Property Manager demo account can edit the roster.')
    await enforceRateLimit(rt.store, 'api:' + ipKey(req, rt), 240)
    const scope = await requireScope(req, rt.store, user.id)
    const id = req.nextUrl.searchParams.get('id')
    const result = await rt.store.write(async () => {
      await rt.store.lockScope(scope)
      const row = await rt.store.scope(scope)
      if (!row) throw new Conflict('Session expired.')
      if (!id) {
        await rt.store.setSandboxRoster(scope, null, null)
        return { staff: roster.staff, dutyOverrides: {} }
      }
      const current = (row.custom_staff ?? roster.staff).filter((s) => s.id !== id)
      if (current.length < 2) throw new Conflict('Keep at least two team members active.')
      const overrides = { ...(row.duty_overrides ?? {}) }
      delete overrides[id]
      await rt.store.setSandboxRoster(scope, current, overrides)
      return { staff: current, dutyOverrides: overrides }
    })
    return NextResponse.json(result)
  } catch (err) {
    return handleError(err)
  }
}
