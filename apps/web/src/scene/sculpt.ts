import { BufferAttribute, BufferGeometry, Color, Vector3 } from 'three'

/** A rounded limb from a to b whose radius goes from r1 to r2, in a given colour. */
export type Limb = {
  a: Vector3
  b: Vector3
  r1: number
  r2: number
  color: string
  blend?: number
  flat?: [number, number, number]
}

/**
 * Melts limbs into one smooth body (naive surface nets over a signed distance field).
 * Cheap enough to run while loading, and it keeps organic shapes out of the download.
 */
export function sculpt(limbs: Limb[], cell: number) {
  const lo = new Vector3(Infinity, Infinity, Infinity)
  const hi = new Vector3(-Infinity, -Infinity, -Infinity)
  const edge = new Vector3()
  for (const l of limbs)
    for (const p of [l.a, l.b]) {
      const r = Math.max(l.r1, l.r2) * Math.max(...(l.flat ?? [1])) + cell * 2
      lo.min(edge.copy(p).subScalar(r))
      hi.max(edge.copy(p).addScalar(r))
    }
  // This runs a few million times, so everything about a limb that doesn't depend on the point is worked out once.
  const rods = limbs.map(({ a, b, r1, r2, blend = 0.03, flat: [fx, fy, fz] = [1, 1, 1] }) => {
    const bx = (b.x - a.x) / fx
    const by = (b.y - a.y) / fy
    const bz = (b.z - a.z) / fz
    return {
      a,
      fx,
      fy,
      fz,
      bx,
      by,
      bz,
      per: 1 / Math.max(1e-9, bx * bx + by * by + bz * bz),
      r1,
      grow: r2 - r1,
      thin: Math.min(fx, fy, fz),
      blend,
    }
  })
  const n = [0, 1, 2].map((i) => Math.ceil((hi.getComponent(i) - lo.getComponent(i)) / cell) + 1) as [
    number,
    number,
    number,
  ]
  const field = new Float32Array(n[0] * n[1] * n[2])
  const owner = new Uint8Array(field.length)
  const at = (i: number, j: number, k: number) => i + n[0] * (j + n[1] * k)
  for (let k = 0; k < n[2]; k++)
    for (let j = 0; j < n[1]; j++)
      for (let i = 0; i < n[0]; i++) {
        let d = 1e3
        let best = 1e3
        let who = 0
        for (let m = 0; m < rods.length; m++) {
          const r = rods[m]!
          const x = (lo.x + i * cell - r.a.x) / r.fx
          const y = (lo.y + j * cell - r.a.y) / r.fy
          const z = (lo.z + k * cell - r.a.z) / r.fz
          const t = Math.min(1, Math.max(0, (x * r.bx + y * r.by + z * r.bz) * r.per))
          const e =
            (Math.sqrt((x - r.bx * t) ** 2 + (y - r.by * t) ** 2 + (z - r.bz * t) ** 2) - r.r1 - r.grow * t) *
            r.thin
          if (e < best) {
            best = e
            who = m
          }
          const h = Math.max(0, r.blend - Math.abs(d - e)) / r.blend
          d = Math.min(d, e) - h * h * r.blend * 0.25
        }
        field[at(i, j, k)] = d
        owner[at(i, j, k)] = who
      }
  const position: number[] = []
  const color: number[] = []
  const vertex = new Int32Array(field.length).fill(-1)
  const tint = limbs.map((l) => new Color(l.color))
  for (let k = 0; k < n[2] - 1; k++)
    for (let j = 0; j < n[1] - 1; j++)
      for (let i = 0; i < n[0] - 1; i++) {
        let cx = 0
        let cy = 0
        let cz = 0
        let hits = 0
        let near = Infinity
        let who = 0
        for (let c = 0; c < 8; c++) {
          const o = at(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2))
          if (Math.abs(field[o]!) < near) {
            near = Math.abs(field[o]!)
            who = owner[o]!
          }
          for (const bit of [1, 2, 4]) {
            if (c & bit) continue
            const c2 = c | bit
            const f1 = field[o]!
            const f2 = field[at(i + (c2 & 1), j + ((c2 >> 1) & 1), k + (c2 >> 2))]!
            if (f1 < 0 === f2 < 0) continue
            const t = f1 / (f1 - f2)
            cx += (c & 1) + (bit === 1 ? t : 0)
            cy += ((c >> 1) & 1) + (bit === 2 ? t : 0)
            cz += (c >> 2) + (bit === 4 ? t : 0)
            hits++
          }
        }
        if (!hits) continue
        vertex[at(i, j, k)] = position.length / 3
        position.push(
          lo.x + (i + cx / hits) * cell,
          lo.y + (j + cy / hits) * cell,
          lo.z + (k + cz / hits) * cell,
        )
        color.push(tint[who]!.r, tint[who]!.g, tint[who]!.b)
      }
  const index: number[] = []
  const quad = (a: number, b: number, c: number, d: number, turn: boolean) =>
    turn ? index.push(a, c, b, a, d, c) : index.push(a, b, c, a, c, d)
  for (let k = 1; k < n[2] - 1; k++)
    for (let j = 1; j < n[1] - 1; j++)
      for (let i = 1; i < n[0] - 1; i++) {
        const inside = field[at(i, j, k)]! < 0
        if (inside !== field[at(i + 1, j, k)]! < 0)
          quad(
            vertex[at(i, j - 1, k - 1)]!,
            vertex[at(i, j, k - 1)]!,
            vertex[at(i, j, k)]!,
            vertex[at(i, j - 1, k)]!,
            !inside,
          )
        if (inside !== field[at(i, j + 1, k)]! < 0)
          quad(
            vertex[at(i - 1, j, k - 1)]!,
            vertex[at(i - 1, j, k)]!,
            vertex[at(i, j, k)]!,
            vertex[at(i, j, k - 1)]!,
            !inside,
          )
        if (inside !== field[at(i, j, k + 1)]! < 0)
          quad(
            vertex[at(i - 1, j - 1, k)]!,
            vertex[at(i, j - 1, k)]!,
            vertex[at(i, j, k)]!,
            vertex[at(i - 1, j, k)]!,
            !inside,
          )
      }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(position), 3))
  g.setAttribute('color', new BufferAttribute(new Float32Array(color), 3))
  g.setIndex(index)
  g.computeVertexNormals()
  return g
}
