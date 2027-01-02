import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  type ColorRepresentation,
  CylinderGeometry,
  Euler,
  Matrix4,
  Quaternion,
  Vector3,
} from 'three'

export function rng(seed: number) {
  let s = seed
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const unitBox = new BoxGeometry(1, 1, 1)
const up = new Vector3(0, 1, 0)

/** Collects many small parts into one mesh, so a detailed prop costs a single draw call. */
export class Batch {
  private position: number[] = []
  private normal: number[] = []
  private color: number[] = []
  private index: number[] = []
  private tint = new Color()
  private at = new Matrix4()

  add(geo: BufferGeometry, color: ColorRepresentation, matrix: Matrix4) {
    const base = this.position.length / 3
    const g = geo.clone().applyMatrix4(matrix)
    this.position.push(...(g.attributes.position!.array as Float32Array))
    this.normal.push(...(g.attributes.normal!.array as Float32Array))
    this.tint.set(color)
    for (let i = 0; i < g.attributes.position!.count; i++)
      this.color.push(this.tint.r, this.tint.g, this.tint.b)
    if (g.index) for (const i of g.index.array) this.index.push(base + i)
    else for (let i = 0; i < g.attributes.position!.count; i++) this.index.push(base + i)
    g.dispose()
    return this
  }

  /** A box given by its centre and size. */
  box(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    color: ColorRepresentation,
    turn = 0,
  ) {
    this.at.compose(
      new Vector3(x, y, z),
      new Quaternion().setFromEuler(new Euler(0, turn, 0)),
      new Vector3(w, h, d),
    )
    return this.add(unitBox, color, this.at)
  }

  /** A round bar between two points. */
  bar(a: Vector3, b: Vector3, radius: number, color: ColorRepresentation, sides = 6, end = radius) {
    const dir = b.clone().sub(a)
    const g = new CylinderGeometry(end, radius, dir.length(), sides, 1, sides > 12)
    this.at.compose(
      a.clone().add(b).multiplyScalar(0.5),
      new Quaternion().setFromUnitVectors(up, dir.normalize()),
      new Vector3(1, 1, 1),
    )
    this.add(g, color, this.at)
    g.dispose()
    return this
  }

  build() {
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.position), 3))
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.normal), 3))
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.color), 3))
    g.setIndex(this.index)
    return g
  }
}

export const v3 = (x: number, y: number, z: number) => new Vector3(x, y, z)
export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x))
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
