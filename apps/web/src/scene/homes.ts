import { BoxGeometry, Group, Matrix4, Mesh, Path, Shape, ShapeGeometry, type Vector3 } from 'three'
import { brick, createGlass, type Glass, windowGrid } from './building.ts'
import { Batch, v3 } from './kit.ts'
import { matte } from './look.ts'
import { createGlow } from './room.ts'

// Where the on-call team sleeps. Streets run 22 m south of each plot.
export const homes = [
  { id: 'alex', x: 2, z: -145.5, kind: 'gable', paint: '#5f7c86', trim: '#dcd8cc', door: '#a5563a' },
  { id: 'priya', x: 128, z: -189.5, kind: 'row', paint: '#d9c7ba', trim: '#cfc6b6', door: '#274b55' },
  { id: 'jordan', x: 128, z: -57.5, kind: 'gable', paint: '#b99a66', trim: '#e4ddcb', door: '#3b4a3a' },
] as const
export type Home = (typeof homes)[number]
/** The bedroom window that lights up when Nora calls. */
export const bedroom = (h: Home): Vector3 =>
  h.kind === 'row' ? v3(h.x - 1.9, 7.55, h.z + 4.75) : v3(h.x - 1.35, 4.75, h.z + 4.55)

const siding = () =>
  matte(
    { vertexColors: true },
    {
      name: 'siding',
      color: /* glsl */ `float sy=vW.y/.17; float sw=fwidth(sy); float board=fract(sy); float line=smoothstep(.0,.12+sw,board)*smoothstep(1.,.86-sw,board);
        float vertical=step(abs(vN.y),.4); diffuseColor.rgb*=mix(1.,mix(.72,1.,mix(line,.9,smoothstep(.3,1.,sw))),vertical)*(.86+.2*fbm(vW.xy*.8+vW.z))*mix(.72,1.,smoothstep(0.,1.6,vW.y));`,
    },
  )

export function createHomes() {
  const group = new Group()
  const wood = new Batch()
  const trim = new Batch()
  const walls = new Batch()
  const glass: Glass[] = []
  const lamps: Record<string, ReturnType<typeof createGlow>> = {}
  for (const [i, h] of homes.entries()) {
    const call = bedroom(h)
    const f = h.z + 4.5
    const box = (b: Batch, x: number, y: number, z: number, w: number, hh: number, d: number, c: string) =>
      b.box(h.x + x, y, h.z + z, w, hh, d, c)
    const frame = (x: number, y: number, z: number, w: number, hh: number, cols: number, rows: number) => {
      windowGrid(trim, x, y, w, hh, cols, rows, cols, z, h.trim)
      trim.box(x, y - hh / 2 - 0.1, z + 0.06, w + 0.34, 0.1, 0.24, h.trim)
      trim.box(x, y + hh / 2 + 0.1, z + 0.02, w + 0.34, 0.16, 0.12, h.trim)
      for (const s of [-1, 1]) trim.box(x + s * (w / 2 + 0.1), y, z + 0.02, 0.14, hh, 0.1, h.trim)
    }
    if (h.kind === 'gable') {
      // Front wall with the gable, then side walls and two roof planes.
      const wall = new Shape()
      wall.moveTo(-4.2, 0).lineTo(4.2, 0).lineTo(4.2, 6).lineTo(0, 9.9).lineTo(-4.2, 6).closePath()
      const hole = (x: number, y: number, w: number, hh: number) => {
        const p = new Path()
        p.moveTo(x - w / 2, y - hh / 2)
          .lineTo(x - w / 2, y + hh / 2)
          .lineTo(x + w / 2, y + hh / 2)
          .lineTo(x + w / 2, y - hh / 2)
          .closePath()
        wall.holes.push(p)
      }
      const open = [
        [call.x - h.x, call.y, 2.3, 1.55, 4, 2, 12 + i, 0],
        [2.35, 4.75, 1.15, 1.5, 2, 2, 24 + i, 0],
        [-2.1, 1.75, 1.9, 1.5, 4, 2, 27 + i, 0],
        [0, 7.75, 0.95, 1.05, 2, 2, 31 + i, 0],
      ] as const
      for (const [x, y, w, hh, cols, rows, id, lit] of open) {
        hole(x, y, w, hh)
        glass.push({ x: h.x + x, y, z: f - 0.1, w, h: hh, id, lit, span: id < 15 ? 4.2 : 3.4, sill: 0.85 })
        frame(h.x + x, y, f + 0.01, w, hh, cols, rows)
      }
      wood.add(new ShapeGeometry(wall), h.paint, new Matrix4().makeTranslation(h.x, 0, f))
      for (const s of [-1, 1]) {
        box(wood, s * 4.1, 3, 0, 0.2, 6, 8.96, h.paint)
        box(trim, s * 4.22, 3, 4.46, 0.2, 6, 0.2, h.trim)
      }
      box(wood, 0, 3, -4.4, 8.4, 6, 0.2, h.paint)
      const slope = Math.atan2(3.9, 4.2)
      for (const s of [-1, 1]) {
        const m = new Matrix4().makeRotationZ(-s * slope).setPosition(h.x + s * 2.32, 7.83, h.z + 0.15)
        trim.add(boxOf(6.36, 0.2, 10), '#3c3f45', m)
        const edge = new Matrix4().makeRotationZ(-s * slope).setPosition(h.x + s * 2.32, 7.72, h.z + 5.16)
        trim.add(boxOf(6.3, 0.3, 0.1), h.trim, edge)
      }
      box(trim, 2.1, 9.2, -1.6, 0.8, 2.6, 0.8, '#7a5547')
      box(trim, 2.1, 10.55, -1.6, 0.98, 0.16, 0.98, '#4a3a33')
      // Porch.
      box(trim, 0, 0.28, 5.7, 8.2, 0.16, 2.4, '#8b8375')
      box(trim, 0, 3.12, 5.72, 8.6, 0.16, 2.7, '#3c3f45')
      box(trim, 0, 2.98, 6.95, 8.4, 0.18, 0.12, h.trim)
      for (const x of [-3.9, -0.1, 1.5, 3.9]) box(trim, x, 1.66, 6.85, 0.14, 2.6, 0.14, h.trim)
      for (let x = -3.75; x < 3.9; x += 0.2)
        if (x < -0.15 || x > 1.55) box(trim, x, 0.84, 6.85, 0.035, 0.76, 0.035, h.trim)
      for (const [x, w] of [
        [-2, 3.8],
        [2.7, 2.4],
      ] as const)
        box(trim, x, 1.24, 6.85, w, 0.06, 0.09, h.trim)
      box(trim, 0.7, 1.45, 4.53, 1.02, 2.2, 0.1, h.door)
      box(trim, 0.7, 2.6, 4.55, 1.3, 0.12, 0.14, h.trim)
      for (const [n, z] of [
        [0.2, 7.25],
        [0.1, 7.6],
      ] as const)
        box(trim, 0.7, n, z, 1.6, 0.14, 0.4, '#8b8375')
      box(trim, 0.7, 0.03, 11.3, 1.3, 0.06, 7.2, '#7d776c')
      // Drive beside the house.
      box(trim, 6.9, 0.03, 9.6, 3.4, 0.06, 11, '#6f6a62')
      if (h.id === 'jordan') {
        box(wood, 6.9, 1.55, 0.2, 4.4, 3.1, 6.4, h.paint)
        box(trim, 6.9, 3.16, 0.2, 4.8, 0.18, 6.9, '#3c3f45')
        box(trim, 6.9, 1.28, 3.46, 3.1, 2.4, 0.1, h.trim)
        for (const y of [0.7, 1.28, 1.86]) box(trim, 6.9, y, 3.52, 3.1, 0.03, 0.03, '#9a9382')
      }
    } else {
      // A narrow brick walk-up with the call window on the third floor.
      const H = 12.4
      const wall = new Shape()
      wall.moveTo(-5.2, 0).lineTo(5.2, 0).lineTo(5.2, H).lineTo(-5.2, H).closePath()
      for (const [n, y] of [1.9, 4.75, 7.55, 10.3].entries())
        for (const x of [-1.9, 2.5]) {
          const w = x < 0 ? 2.5 : 1.7
          if (n === 0 && x > 0) continue
          const p = new Path()
          p.moveTo(x - w / 2, y - 0.85)
            .lineTo(x - w / 2, y + 0.85)
            .lineTo(x + w / 2, y + 0.85)
            .lineTo(x + w / 2, y - 0.85)
            .closePath()
          wall.holes.push(p)
          const mine = n === 2 && x < 0
          glass.push({
            x: h.x + x,
            y,
            z: f + 0.06,
            w,
            h: 1.7,
            id: mine ? 13 : 34 + n * 2 + (x > 0 ? 1 : 0),
            lit: 0,
            span: 4.4,
            sill: 0.8,
          })
          frame(h.x + x, y, f + 0.2, w, 1.7, x < 0 ? 4 : 3, 2)
        }
      walls.add(new ShapeGeometry(wall), h.paint, new Matrix4().makeTranslation(h.x, 0, f + 0.25))
      for (const s of [-1, 1]) box(walls, s * 5.1, H / 2, 0.1, 0.2, H, 9.2, h.paint)
      box(walls, 0, H / 2, -4.4, 10.4, H, 0.2, h.paint)
      box(trim, 0, H - 0.5, 0, 10.2, 0.2, 9, '#33363b')
      box(trim, 0, H + 0.1, 4.9, 11, 0.36, 0.8, h.trim)
      for (let x = -5; x <= 5; x += 0.62) box(trim, x, H - 0.2, 4.92, 0.2, 0.28, 0.46, h.trim)
      box(trim, 2.5, 1.35, 4.8, 1.3, 2.5, 0.12, h.door)
      box(trim, 2.5, 2.86, 5.3, 2.1, 0.16, 1.2, h.trim)
      for (const [y, z, d] of [
        [0.34, 5.1, 0.7],
        [0.2, 5.6, 0.7],
        [0.07, 6.1, 0.7],
      ] as const)
        box(trim, 2.5, y, z, 1.9, 0.14, d, '#8b8375')
      box(trim, 2.5, 0.03, 10.6, 1.5, 0.06, 8.4, '#7d776c')
      // Juliet balcony under the lit window.
      box(trim, -1.9, 6.52, 5.25, 3, 0.1, 0.9, '#22272c')
      for (let x = -3.35; x <= -0.4; x += 0.2) box(trim, x, 7.0, 5.66, 0.03, 0.9, 0.03, '#22272c')
      box(trim, -1.9, 7.46, 5.66, 3, 0.05, 0.05, '#22272c')
      box(trim, 2.2, H + 1, -1.5, 2.4, 2, 2.6, '#54493f')
    }
    // Picket fence, letter box.
    const gate = (x: number) =>
      Math.abs(x - (h.kind === 'row' ? 2.5 : 0.7)) < 1 || (h.kind === 'gable' && x > 4.9 && x < 9)
    for (let x = -10.9; x < 11; x += 0.19) if (!gate(x)) box(trim, x, 0.46, 14.2, 0.09, 0.84, 0.03, h.trim)
    for (let x = -10.9; x < 11; x += 1.52)
      if (!gate(x))
        for (const y of [0.28, 0.66])
          box(trim, x + 0.66, y, 14.17, gate(x + 1.5) ? 0.5 : 1.52, 0.06, 0.04, h.trim)
    box(trim, -1, 0.95, 14, 0.24, 0.24, 0.42, '#33414c')
    box(trim, -1, 0.45, 14, 0.07, 0.9, 0.07, '#2a2f34')

    const glow = createGlow('#ffab55', 7.4, 6.2, 0.4)
    glow.mesh.position.copy(call).setZ(call.z + 0.5)
    glow.on.value = 0
    lamps[h.id] = glow
    group.add(glow.mesh)
  }
  for (const [b, m] of [
    [wood, siding()],
    [trim, matte({ vertexColors: true })],
    [walls, brick('brick')],
  ] as const) {
    const mesh = new Mesh(b.build(), m)
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
  }
  group.add(createGlass(glass))
  return { group, lamps }
}

const boxOf = (w: number, h: number, d: number) => new BoxGeometry(w, h, d)
