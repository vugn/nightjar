import {
  ACESFilmicToneMapping,
  DirectionalLight,
  HalfFloatType,
  HemisphereLight,
  LinearFilter,
  Matrix4,
  NoToneMapping,
  type Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  Plane,
  PointLight,
  QuadraticBezierCurve3,
  Scene,
  SRGBColorSpace,
  type Vector3,
  Vector4,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three'
import { createBird, createCallLine, createRain, createRoad, createVan } from './actors.ts'
import { createBuilding, floorY, order, units } from './building.ts'
import { bedroom, createHomes, homes } from './homes.ts'
import { clamp, rng, smooth, v3 } from './kit.ts'
import { createCity, createFrontage, createGround, createWater, dispose, type Mirror } from './land.ts'
import { ambient, setDay, shared, sun } from './look.ts'
import { createRoom } from './room.ts'
import { createSky } from './sky.ts'
import type { Anchor, Cast, Person, SceneState, View } from './store.ts'

/** Part of the window the subject should fill: left, top, right, bottom, each 0 to 1. */
export type Box = readonly [number, number, number, number]

type Shot = {
  at: Vector3
  to: Vector3
  fov: number
  /** Width of the subject compared to its height, so it still fits a narrow box. */
  need: number
  /** Radius of the area that receives crisp shadows. */
  reach: number
  focus?: Vector3
  shift?: readonly [number, number]
}
const shot = (
  at: [number, number, number],
  to: [number, number, number],
  fov: number,
  need: number,
  reach: number,
  rest: Partial<Shot> = {},
): Shot => ({
  at: v3(...at),
  to: v3(...to),
  fov,
  need,
  reach,
  ...rest,
})
const shots: Record<Exclude<View, 'road'>, Shot> = {
  front: shot([23, 6.4, 46], [-10, 8.4, -2], 31, 1.5, 70, { focus: v3(0, 0, 0) }),
  records: shot([-3, 8.6, 62], [0, 8.6, 0], 21, 1.5, 60, { focus: v3(0, 0, 0) }),
  arrival: shot([9.5, 2.7, 22], [-3.6, 6.2, 0], 37, 1.4, 50, { focus: v3(0, 0, 0) }),
  room: shot([-3.8, 10.75, 6.6], [-4.95, 10.75, -1], 31, 1.3, 50, { focus: v3(0, 0, 0) }),
  city: shot([-64, 118, 92], [62, 0, -76], 38, 1.35, 250, { focus: v3(50, 0, -90) }),
  tower: shot([-2.6, 22.9, 5.4], [7.9, 23.1, -7.4], 27, 1, 50, { focus: v3(0, 0, 0) }),
  alex: shot([-4, 2.6, -124], [2.6, 4.5, -145], 36, 1, 40, { focus: v3(2, 0, -138) }),
  priya: shot([121, 3, -167], [128, 5.9, -188], 38, 1, 40, { focus: v3(128, 0, -182) }),
  jordan: shot([121, 2.6, -36.5], [128.6, 4.5, -57], 36, 1, 40, { focus: v3(128, 0, -50) }),
}

const ids = homes.map((h) => h.id) as Person[]
const ease = (from: number, to: number, rate: number, dt: number) => to + (from - to) * Math.exp(-rate * dt)

/** Lets the page answer clicks between two heavy steps. */
const breathe = () => new Promise<void>((done) => setTimeout(done))

export type Engine = Awaited<ReturnType<typeof createEngine>>

export async function createEngine(canvas: HTMLCanvasElement, gl?: WebGL2RenderingContext) {
  const renderer = new WebGLRenderer({
    canvas,
    context: gl,
    antialias: true,
    powerPreference: 'high-performance',
  })
  // Asking for errors makes the page wait for every shader.
  renderer.debug.checkShaderErrors = process.env.NODE_ENV !== 'production'
  renderer.outputColorSpace = SRGBColorSpace
  renderer.toneMapping = ACESFilmicToneMapping
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = PCFShadowMap
  renderer.shadowMap.autoUpdate = false
  const scene = new Scene()
  const camera = new PerspectiveCamera(30, 1, 0.3, 1600)

  const mirror: Mirror = { uMirror: { value: null }, uMirrorOn: { value: 0 } }
  const water = createWater(mirror)
  const ground = createGround(mirror)
  const building = createBuilding()
  await breathe()
  const frontage = createFrontage(homes)
  await breathe()
  const room = createRoom()
  await breathe()
  const bird = createBird()
  await breathe()
  const dwellings = createHomes()
  const van = createVan()
  const perch = building.perch
  const lines = homes.map((h) => createCallLine(h, perch))
  const ways = homes.map(createRoad)
  const { rain, fall } = createRain(1500)
  scene.add(
    room.group,
    createSky(),
    water,
    ground,
    building.group,
    createCity(homes),
    frontage.group,
    dwellings.group,
    bird.group,
    van.group,
    rain,
    ...lines.map((l) => l.mesh),
    ...ways.map((w) => w.mesh),
  )

  const key = new DirectionalLight('#fff', 1)
  key.castShadow = true
  key.shadow.mapSize.set(2048, 2048)
  key.shadow.bias = -0.0006
  key.shadow.normalBias = 0.05
  const hemi = new HemisphereLight('#fff', '#000', 1)
  const bulbs = frontage.posts.slice(0, 2).map(() => new PointLight('#ffa257', 120, 34, 1.9))
  const porch = new PointLight('#ffc07a', 26, 13, 1.8)
  const spill = new PointLight('#ffb066', 9, 7, 1.6)
  spill.position.set(-5, 11.1, -0.75)
  scene.add(key, key.target, hemi, porch, spill, ...bulbs)

  const r = rng(5)
  for (const u of units) u.set(0, 0.5, 0.35 + r() * 0.3, 0)

  let state: SceneState | null = null
  let box: Box = [0, 0, 1, 1]
  let width = 1
  let height = 1
  let still = false
  let time = 12.3

  // ---- time of day and shadows
  let tod = -1
  let exposure = 1
  const shade = { x: 1e9, z: 0, reach: 0 }
  function day(to: number) {
    if (Math.abs(to - tod) < 0.0004) return
    tod = to
    exposure = setDay(to)
    key.color.copy(sun.color)
    key.intensity = sun.power
    hemi.color.copy(ambient.sky)
    hemi.groundColor.copy(ambient.ground)
    hemi.intensity = ambient.power
    for (const b of bulbs) b.intensity = 150 * shared.uAir.value.z
    porch.intensity = 30 * Math.max(0.15, shared.uAir.value.z)
    shade.reach = 0
  }
  function shadows(focus: Vector3, reach: number) {
    // The map is static. It is drawn again only when the sun or the framed area has moved enough to matter.
    const wide = 30 * 1.5 ** Math.round(Math.log(reach / 30) / Math.log(1.5))
    const step = wide / 5
    const x = Math.round(focus.x / step) * step
    const z = Math.round(focus.z / step) * step
    if (x === shade.x && z === shade.z && wide === shade.reach) return
    Object.assign(shade, { x, z, reach: wide })
    key.target.position.set(x, 0, z)
    key.position.copy(key.target.position).addScaledVector(sun.dir, 260)
    const c = key.shadow.camera
    c.left = c.bottom = -wide
    c.right = c.top = wide
    c.near = 10
    c.far = 640
    c.updateProjectionMatrix()
    key.target.updateMatrixWorld()
    renderer.shadowMap.needsUpdate = true
  }

  // ---- camera: critically damped springs on every channel, so any change of plan stays smooth
  const at = v3(0, 0, 0)
  const to = v3(0, 0, 0)
  const focus = v3(0, 0, 0)
  const rig = { value: [] as number[], speed: [] as number[] }
  const goal = { at: v3(0, 0, 0), to: v3(0, 0, 0), focus: v3(0, 0, 0) }
  const pointer = { x: 0, y: 0, sx: 0, sy: 0 }
  const vanAt = v3(0, 0, 0)
  const home = v3(0, 4, 2)

  function frameOf(view: View): Shot {
    if (view !== 'road') return shots[view]
    // Keep both the van and the front door in frame, and close in as the distance shrinks.
    const gap = vanAt.distanceTo(home)
    const mid = vanAt.clone().lerp(home, 0.5)
    return {
      at: mid.clone().addScaledVector(v3(-0.36, 0.86, 0.52).normalize(), 40 + gap * 1.05),
      to: mid,
      fov: 36,
      need: 1.25,
      reach: 60 + gap * 0.9,
      focus: mid,
    }
  }
  function aim() {
    const s = state!
    const a = frameOf(s.view)
    const b = s.next ? frameOf(s.next) : a
    const t = s.next ? smooth(0, 1, s.mix) : 0
    goal.at.lerpVectors(a.at, b.at, t)
    goal.to.lerpVectors(a.to, b.to, t)
    // Between two distant places the path bows upwards, over the roofs.
    if (s.next) goal.at.y += Math.sin(t * Math.PI) * a.at.distanceTo(b.at) * 0.1
    goal.focus.lerpVectors(a.focus ?? a.to, b.focus ?? b.to, t)
    const mix = (pick: (x: Shot) => number) => pick(a) + (pick(b) - pick(a)) * t
    const [l, top, rr, bottom] = box
    const aspect = width / height
    const fit = Math.min(bottom - top, ((rr - l) * aspect) / mix((x) => x.need))
    const half = Math.tan((mix((x) => x.fov) * Math.PI) / 360) / Math.max(0.12, fit)
    const sx = (l + rr - 1) * aspect + mix((x) => x.shift?.[0] ?? 0) * fit
    const sy = 1 - top - bottom + mix((x) => x.shift?.[1] ?? 0) * fit
    return [
      ...goal.at.toArray(),
      ...goal.to.toArray(),
      half,
      sx,
      sy,
      mix((x) => x.reach),
      ...goal.focus.toArray(),
    ]
  }
  function drive(dt: number, jump: boolean) {
    const want = aim()
    if (jump || !rig.value.length) {
      rig.value = want
      rig.speed = want.map(() => 0)
    } else {
      const up = want[1]! > rig.value[1]!
      for (const [i, w] of want.entries()) {
        // Climb first and descend last, so the camera never cuts through a building.
        const rate = i === 1 ? (up ? 2.3 : 1.35) : i < 3 ? (up ? 1.35 : 2) : 1.7
        const e = Math.exp(-rate * dt)
        const d = rig.value[i]! - w
        const q = (rig.speed[i]! + rate * d) * dt
        rig.value[i] = w + (d + q) * e
        rig.speed[i] = (rig.speed[i]! - rate * q) * e
      }
    }
    const v = rig.value
    at.fromArray(v, 0)
    to.fromArray(v, 3)
    focus.fromArray(v, 10)
    const far = at.distanceTo(to)
    if (!still) {
      pointer.sx = ease(pointer.sx, pointer.x, 2.5, dt)
      pointer.sy = ease(pointer.sy, pointer.y, 2.5, dt)
      const side = v3(to.z - at.z, 0, at.x - to.x).normalize()
      at.addScaledVector(side, -far * (pointer.sx * 0.012 + Math.sin(time * 0.17) * 0.004))
      at.y += far * (-pointer.sy * 0.007 + Math.sin(time * 0.11) * 0.002)
    }
    camera.fov = (Math.atan(v[6]!) * 360) / Math.PI
    camera.aspect = width / height
    camera.position.copy(at)
    camera.lookAt(to)
    camera.updateProjectionMatrix()
    // A lens shift moves the subject off centre without turning the camera, so walls stay upright.
    camera.projectionMatrix.elements[8] = -v[7]! / camera.aspect
    camera.projectionMatrix.elements[9] = -v[8]!
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
    camera.updateMatrixWorld()
    shadows(focus, v[9]!)
    return rig.speed.some((s, i) => Math.abs(s) > (i < 6 ? 0.004 * far : 0.004))
  }

  // ---- Nora
  const sill = v3(-6.3, floorY(3) + 0.97, 0.14)
  const hopPath = new QuadraticBezierCurve3(perch, v3(-3, 25, 10), sill)
  const nora = { hop: 0, line: -1, t: 0, fold: 1, beat: 0 }
  const here = v3(0, 0, 0)
  const ahead = v3(0, 0, 0)
  const rests = homes.map((h) =>
    bedroom(h).add(
      v3(h.kind === 'row' ? 0.5 : 0.55, h.kind === 'row' ? 0.02 : -0.72, h.kind === 'row' ? 0.95 : 0.3),
    ),
  )
  function fly(dt: number, jump: boolean) {
    const s = state!
    const target = ids.indexOf(s.nora as Person)
    if (jump) Object.assign(nora, { hop: s.nora === '3B' ? 1 : 0, line: target, t: target < 0 ? 0 : 1 })
    else if (nora.line >= 0) {
      const long = 1.5 + lines[nora.line]!.long * 0.006
      nora.t = clamp(nora.t + (nora.line === target ? dt / long : (-dt / long) * 1.9))
      if (nora.t === 0 && nora.line !== target) nora.line = -1
    } else {
      nora.hop = clamp(nora.hop + (s.nora === '3B' ? dt : -dt) / 1.7)
      if (target >= 0 && nora.hop === 0) Object.assign(nora, { line: target, t: 0 })
    }
    const t = nora.line >= 0 ? nora.t : nora.hop
    const moving = t > 0 && t < 1
    const back = nora.line >= 0 ? nora.line !== target : s.nora !== '3B'
    const path = nora.line >= 0 ? lines[nora.line]!.curve : hopPath
    const k = smooth(0, 1, t)
    path.getPoint(k, here)
    path.getPoint(clamp(k + (back ? -0.02 : 0.02)), ahead)
    if (nora.line >= 0) {
      const land = smooth(0.9, 1, k)
      here.lerp(rests[nora.line]!, land)
      ahead.lerp(rests[nora.line]!, land)
    }
    const far = camera.position.distanceTo(here)
    bird.group.position.copy(here)
    // Drawn larger from afar so it stays readable, and as small as a real bird on the sill of 3B.
    const near = nora.line < 0 ? nora.hop : 0
    bird.group.scale.setScalar(clamp(far * 0.022, 1.15 - near * 0.78, 7))
    if (moving && ahead.distanceToSquared(here) > 1e-6) bird.shape.lookAt(ahead)
    else {
      // At rest it turns its side to whoever is looking.
      const turn = Math.atan2(camera.position.x - here.x, camera.position.z - here.z)
      bird.shape.rotation.set(-0.16, turn + (nora.line >= 0 || nora.hop < 0.5 ? -1.15 : 1.2), 0)
    }
    nora.fold = jump ? (moving ? 0 : 1) : ease(nora.fold, moving && t > 0.03 && t < 0.97 ? 0 : 1, 7, dt)
    // A few strong beats, then a glide, like the real thing.
    nora.beat += dt * (6 + 9 * (1 - nora.fold))
    const glide = smooth(0.2, 0.9, Math.sin(time * 1.7))
    bird.uniforms.uBeat.value = still ? 0.55 : nora.beat * (1 - nora.fold)
    bird.uniforms.uGlide.value = glide * 0.75
    bird.air.visible = nora.fold < 0.5
    bird.rest.visible = !bird.air.visible
    const voice = s.talking ? 0.5 + 0.3 * Math.sin(time * 9) * Math.sin(time * 3.7) : 0.26
    bird.glow.on.value = ease(bird.glow.on.value, moving ? 0.5 : voice * 0.7, 8, dt)
    bird.glow.mesh.quaternion.copy(camera.quaternion)
    for (const [i, line] of lines.entries()) {
      const mine = i === nora.line
      const how = s.cast[ids[i]!]
      line.uniforms.uHead.value = mine ? k : 0
      line.uniforms.uTalk.value = ease(line.uniforms.uTalk.value, mine && how === 'talking' ? 1 : 0, 4, dt)
      const trace = how === 'missed' || how === 'declined' ? 0.2 : how === 'going' ? 0.5 : 0
      line.uniforms.uTrace.value = jump ? trace : ease(line.uniforms.uTrace.value, trace, 3, dt)
      line.uniforms.uTint.value.set(
        how === 'going'
          ? '#7fd6a4'
          : how === 'missed'
            ? '#8fa6bd'
            : how === 'declined'
              ? '#ff8a7a'
              : '#ffc36b',
      )
    }
    return moving
  }

  // ---- lamps, technicians and the van
  const glow = ids.map(() => 0)
  let power = -1
  let gone = 0
  function live(dt: number, jump: boolean) {
    const s = state!
    const k = (from: number, to: number, rate = 4) => (jump ? to : ease(from, to, rate, dt))
    power = k(power < 0 ? 0 : power, s.awake ? 1 : 0.035, 3)
    room.uniforms.uPower.value = power
    room.person.visible = power > 0.06
    spill.intensity = 9 * power
    for (const [i, unit] of order.entries()) {
      const u = units[i]!
      const open = s.lit.includes(unit)
      // A few neighbours are always up: one reads, one watches television.
      const own = unit === '1D' ? 0.28 : unit === '2D' ? 0.35 : 0
      u.x = k(u.x, open ? 0.85 : own)
      u.w = k(u.w, unit === '1B' && !open ? 1 : 0)
    }
    for (const [i, id] of ids.entries()) {
      const how: Cast = s.cast[id]
      const u = units[12 + i]!
      const on = how === 'talking' || how === 'going' ? 0.85 : 0
      u.x = k(u.x, on)
      u.y = 0.7
      u.z = 0.25
      // A ringing phone lights the room in beats, the way a screen does on a nightstand.
      u.w = how === 'ringing' ? (still ? 1.4 : Math.sin(time * 4.2) > -0.25 ? 1.7 : 0.25) : k(u.w, 0)
      glow[i] = k(glow[i]!, on * 0.16 + (how === 'ringing' ? 0.06 : 0))
      dwellings.lamps[id]!.on.value = glow[i]!
      dwellings.lamps[id]!.tint.set(how === 'ringing' ? '#7ea8e8' : '#ffab55')
    }
    const d = s.drive
    const who = d ? ids.indexOf(d.who) : 2
    const way = ways[who]!
    gone = d ? clamp((Date.now() - d.from) / Math.max(1, d.to - d.from)) : 0
    const t = d ? 0.035 + gone * 0.965 : 0
    way.at(t, vanAt)
    way.at(Math.min(1, t + 0.004), ahead)
    if (ahead.distanceToSquared(vanAt) < 1e-5)
      way
        .at(t - 0.004, ahead)
        .sub(vanAt)
        .negate()
        .add(vanAt)
    van.group.position.copy(vanAt)
    van.group.rotation.y = d ? Math.atan2(-(ahead.z - vanAt.z), ahead.x - vanAt.x) : Math.PI / 2
    const lights = d && gone < 1 ? 1 : 0
    van.on.value = k(van.on.value, lights)
    for (const g of [van.heads, van.tail]) {
      g.on.value = van.on.value * 0.7
      g.mesh.quaternion.copy(van.group.quaternion).invert().multiply(camera.quaternion)
    }
    for (const [i, w] of ways.entries()) {
      w.uniforms.uOn.value = k(w.uniforms.uOn.value, d && i === who && gone < 1 ? 0.55 : 0, 2)
      w.uniforms.uGone.value = t
    }
    // Two street bulbs light the real walls nearby. They follow the camera to whichever house it visits.
    const near = homes.find((h) => Math.hypot(camera.position.x - h.x, camera.position.z - h.z) < 45)
    if (near) {
      bulbs[0]!.position.set(near.x - 9, 6.1, near.z + 21.5)
      bulbs[1]!.position.set(near.x + 0.7, 2.75, near.z + 5.6)
      bulbs[1]!.intensity = 9 * shared.uAir.value.z
    } else {
      for (const [i, b] of bulbs.entries()) b.position.copy(frontage.posts[i]!).setY(6.1)
      bulbs[1]!.intensity = 150 * shared.uAir.value.z
    }
    porch.position.set(0, 3.1, 1.5)
  }

  // ---- one mirrored view serves both the wet street and the harbour
  const target = new WebGLRenderTarget(16, 16, {
    type: HalfFloatType,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
  })
  mirror.uMirror.value = target.texture
  const twin = new PerspectiveCamera()
  const flip = new Matrix4().makeScale(1, -1, 1)
  const upside = new Matrix4().makeScale(1, -1, 1)
  const plane = new Plane()
  const clip = new Vector4()
  const q = new Vector4()
  const up = v3(0, 1, 0)
  function reflect() {
    twin.matrixAutoUpdate = false
    const level = -0.85
    flip.elements[13] = 2 * level
    // Flip the camera's own y too, so triangles keep their winding. The shaders read the image upside down.
    twin.matrixWorld.copy(flip).multiply(camera.matrixWorld).multiply(upside)
    twin.matrixWorldInverse.copy(twin.matrixWorld).invert()
    twin.projectionMatrix.copy(camera.projectionMatrix)
    plane.set(up, -level - 0.05).applyMatrix4(twin.matrixWorldInverse)
    clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant)
    const e = twin.projectionMatrix.elements
    e[9] = -e[9]!
    q.set((Math.sign(clip.x) + e[8]!) / e[0]!, (Math.sign(clip.y) + e[9]!) / e[5]!, -1, (1 + e[10]!) / e[14]!)
    clip.multiplyScalar(2 / clip.dot(q))
    e[2] = clip.x
    e[6] = clip.y
    e[10] = clip.z + 1
    e[14] = clip.w
    twin.projectionMatrixInverse.copy(twin.projectionMatrix).invert()
    water.visible = ground.visible = rain.visible = false
    renderer.setRenderTarget(target)
    renderer.toneMapping = NoToneMapping
    renderer.render(scene, twin)
    renderer.setRenderTarget(null)
    renderer.toneMapping = ACESFilmicToneMapping
    water.visible = ground.visible = true
  }

  const spots: Record<Exclude<Anchor, 'van' | 'nora'>, Vector3> = {
    '3B': v3(-5, 13.1, 0.4),
    alex: v3(homes[0].x, 10.6, homes[0].z + 4),
    priya: v3(homes[1].x, 14, homes[1].z + 4),
    jordan: v3(homes[2].x, 10.6, homes[2].z + 4),
  }
  const seen = v3(0, 0, 0)

  /**
   * Gets everything ready in small steps: shaders compile on the browser's own threads if it has them, and each object
   * is drawn once out of sight, for the window and for the reflection. Otherwise the first frame would freeze the page.
   */
  async function warm() {
    const drawn: Object3D[] = []
    const culled: Object3D[] = []
    scene.traverse((o) => {
      if ('isLight' in o) o.layers.enable(1)
      else if ('material' in o) drawn.push(o)
      if (o.frustumCulled) culled.push(o)
      o.frustumCulled = false
    })
    if (renderer.extensions.has('KHR_parallel_shader_compile')) {
      for (const into of [target, null]) {
        renderer.setRenderTarget(into)
        renderer.compile(scene, camera)
        renderer.setRenderTarget(null)
        await breathe()
      }
      await renderer.compileAsync(scene, camera)
    }
    camera.layers.set(1)
    let since = performance.now()
    for (const o of drawn) {
      o.layers.enable(1)
      renderer.shadowMap.needsUpdate = true
      for (const into of [target, null]) {
        renderer.setRenderTarget(into)
        renderer.render(scene, camera)
      }
      o.layers.disable(1)
      if (performance.now() - since < 12) continue
      await breathe()
      since = performance.now()
    }
    camera.layers.set(0)
    for (const o of culled) o.frustumCulled = true
  }
  await warm()

  return {
    resize(w: number, h: number, dpr: number) {
      width = w
      height = h
      renderer.setPixelRatio(dpr)
      renderer.setSize(w, h, false)
      shared.uRes.value.set(Math.floor(w * dpr), Math.floor(h * dpr))
      target.setSize(Math.round((w * dpr) / 2), Math.round((h * dpr) / 2))
    },
    /** Where on screen the subject belongs, usually the part no panel covers. */
    fit(to: Box) {
      box = to
    },
    look(x: number, y: number) {
      pointer.x = x
      pointer.y = y
    },
    /** With reduced motion nothing drifts, rains or flies: views simply change. */
    calm(on: boolean) {
      still = on
    },
    /** Draws one frame and reports whether anything is still on its way somewhere. */
    draw(next: SceneState, dt: number, jump = false) {
      state = next
      if (!still) time += dt
      shared.uTime.value = time
      day(
        jump || tod < 0
          ? next.tod
          : Math.abs(next.tod - tod) < 0.002
            ? next.tod
            : ease(tod, next.tod, 1.5, dt),
      )
      live(dt, jump)
      const moving = drive(dt, jump)
      if (jump) live(dt, jump)
      const flying = fly(dt, jump)
      mirror.uMirrorOn.value = camera.position.y < 40 ? 1 : 0
      if (mirror.uMirrorOn.value) reflect()
      const high = smooth(30, 100, camera.position.y)
      renderer.toneMappingExposure = exposure * (1 + high * 0.3 * shared.uAir.value.w)
      fall.value = shared.uRain.value * (1 - high * 0.75)
      rain.visible = !still && fall.value > 0.01
      renderer.render(scene, camera)
      return moving || flying || Math.abs(tod - next.tod) > 0.002
    },
    /** Window position of a point people can label, or null while it is out of view. */
    locate(anchor: Anchor) {
      if (anchor === 'van') seen.copy(vanAt).setY(4)
      else if (anchor === 'nora') seen.copy(bird.group.position)
      // Houses are only worth naming from above.
      else if (camera.position.y < 45) return null
      else seen.copy(spots[anchor])
      seen.project(camera)
      if (seen.z > 1 || Math.abs(seen.x) > 1.05 || Math.abs(seen.y) > 1.05) return null
      return [(seen.x * 0.5 + 0.5) * width, (0.5 - seen.y * 0.5) * height] as const
    },
    info: renderer.info,
    context: renderer.getContext(),
    dispose() {
      dispose(scene)
      target.dispose()
      renderer.dispose()
    },
  }
}
