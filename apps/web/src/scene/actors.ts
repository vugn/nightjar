import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  LineSegments,
  Matrix4,
  Mesh,
  QuadraticBezierCurve3,
  ShaderMaterial,
  Vector3,
} from 'three'
import { bedroom, type Home } from './homes.ts'
import { Batch, clamp, rng, v3 } from './kit.ts'
import { paintwork, roadX, vehicle } from './land.ts'
import { airGLSL, noiseGLSL, shared } from './look.ts'
import { createGlow, strip } from './room.ts'
import { type Limb, sculpt } from './sculpt.ts'

/** Nora: a nightjar made of lamp light. It flies wherever a call goes. */
export function createBird() {
  const group = new Group()
  const plume = (
    a: Limb['a'],
    b: Limb['b'],
    r1: number,
    r2: number,
    blend: number,
    flat?: Limb['flat'],
  ): Limb => ({ a, b, r1, r2, color: '#ffffff', blend, flat })
  const flying = sculpt(
    [
      plume(v3(0, 0, 0.34), v3(0, -0.02, -0.28), 0.15, 0.1, 0.1, [1, 0.86, 1]),
      plume(v3(0, 0.05, 0.56), v3(0, 0.03, 0.42), 0.105, 0.12, 0.1),
      plume(v3(0, 0.035, 0.68), v3(0, 0.03, 0.74), 0.03, 0.012, 0.05),
      plume(v3(0, -0.02, -0.3), v3(0, -0.03, -0.98), 0.085, 0.1, 0.1, [1.5, 0.28, 1]),
    ],
    0.034,
  )
  // Perched: flat head, big eye, long folded wings crossing over the tail.
  const perched = sculpt(
    [
      plume(v3(0, 0.02, 0.2), v3(0, -0.04, -0.22), 0.22, 0.16, 0.12),
      plume(v3(0, 0.24, 0.4), v3(0, 0.2, 0.28), 0.15, 0.17, 0.12, [1.08, 0.86, 1]),
      plume(v3(0, 0.22, 0.54), v3(0, 0.19, 0.62), 0.045, 0.012, 0.06),
      plume(v3(0.17, 0.08, 0.2), v3(0.07, 0, -0.86), 0.16, 0.03, 0.05, [0.5, 1, 1]),
      plume(v3(-0.17, 0.08, 0.2), v3(-0.07, 0, -0.86), 0.16, 0.03, 0.05, [0.5, 1, 1]),
      plume(v3(0, -0.08, -0.3), v3(0, -0.1, -0.98), 0.1, 0.1, 0.08, [1, 0.3, 1]),
      plume(v3(0.06, -0.16, 0.06), v3(0.06, -0.25, 0.09), 0.03, 0.02, 0.03),
      plume(v3(-0.06, -0.16, 0.06), v3(-0.06, -0.25, 0.09), 0.03, 0.02, 0.03),
    ],
    0.03,
  )
  const span = 22
  const chord = 6
  const pos: number[] = []
  const idx: number[] = []
  for (const side of [-1, 1]) {
    const base = pos.length / 3
    for (let i = 0; i <= span; i++)
      for (let j = 0; j <= chord; j++) {
        const s = i / span
        const c = j / chord
        // Long swept wing with separate finger feathers near the tip.
        const lead = 0.3 + 0.42 * Math.sin(s * 1.9) - 0.86 * s * s
        const width =
          0.56 * (1 - s) ** 0.42 * (1 - 0.3 * Math.sin(s * 3.1)) + 0.06 + 0.055 * Math.sin(s * 46) * s
        pos.push(side * (0.08 + s * 1.62), 0.03 + 0.03 * Math.sin(c * 3.1), lead - width * c)
      }
    for (let i = 0; i < span; i++)
      for (let j = 0; j < chord; j++) {
        const a = base + i * (chord + 1) + j
        idx.push(a, a + 1, a + chord + 1, a + 1, a + chord + 2, a + chord + 1)
      }
  }
  const wings = new BufferGeometry()
  wings.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
  wings.setIndex(idx)
  wings.computeVertexNormals()
  const uniforms = { ...shared, uBeat: { value: 0 }, uGlide: { value: 0 } }
  const skin = (eye: string) =>
    new ShaderMaterial({
      uniforms,
      side: DoubleSide,
      vertexShader: /* glsl */ `
        varying vec3 vN; varying vec3 vP; varying vec3 vV; uniform float uBeat,uGlide;
        void main(){
          vec3 p=position; float s=max(abs(p.x)-.1,0.)/1.6;
          float lift=mix(sin(uBeat)*s*1.05+sin(uBeat-1.)*s*s*.72,s*.34+s*s*.1,uGlide); float sweep=-.16*cos(uBeat)*s*(1.-uGlide);
          p=vec3(p.x*(1.-.14*abs(sin(uBeat))*s),p.y+lift,p.z+sweep);
          vec4 mv=modelViewMatrix*vec4(p,1.); vN=normalMatrix*normal; vP=position; vV=-mv.xyz; gl_Position=projectionMatrix*mv; }`,
      fragmentShader: /* glsl */ `
        varying vec3 vN; varying vec3 vP; varying vec3 vV; ${airGLSL} ${noiseGLSL}
        void main(){
          vec3 n=normalize(vN); float f=1.-abs(dot(n,normalize(vV))); float s=max(abs(vP.x)-.1,0.)/1.6;
          // Nightjar plumage: cream and rust bars over mottled brown, with a pale patch near each wing tip.
          float mottle=vnoise(vP.xz*26.+vP.y*19.); float bar=smoothstep(-.35,.55,sin(vP.z*30.+mottle*2.6+s*12.));
          vec3 plume=mix(vec3(.16,.085,.045),vec3(.62,.36,.17),bar*.8+mottle*.2); plume=mix(plume,vec3(.95,.78,.52),smoothstep(.62,.95,mottle)*.5);
          plume=mix(plume,vec3(1.,.86,.62),smoothstep(.1,.02,abs(s-.72))*.85);
          float lamp=.5+.55*max(n.y*.6+.4,0.)+pow(f,2.5)*1.3;
          vec3 c=plume*mix(vec3(.95),vec3(1.5,1.06,.66)*lamp,uAir.w);
          float ring=length(vP-vec3(sign(vP.x)*${eye})); c=mix(c,vec3(.95,.74,.44)*mix(.7,1.1,uAir.w),smoothstep(.066,.056,ring)); c=mix(c,vec3(.015,.012,.012),smoothstep(.05,.042,ring)); c+=smoothstep(.016,.01,length(vP-vec3(sign(vP.x)*${eye})-vec3(0.,.018,.018)))*.9;
          gl_FragColor=vec4(c,1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    })
  const air = new Group()
  const inFlight = skin('.09,.075,.555')
  air.add(new Mesh(flying, inFlight), new Mesh(wings, inFlight))
  const rest = new Mesh(perched, skin('.137,.27,.43'))
  const shape = new Group()
  shape.add(air, rest)
  const glow = createGlow('#ff9d46', 5.6, 5.6)
  glow.on.value = 0.3
  group.add(shape, glow.mesh)
  group.traverse((o) => {
    o.frustumCulled = false
  })
  return { group, shape, air, rest, glow, uniforms }
}

/** One call in the air between 3B and a technician. */
export function createCallLine(h: Home, from: Vector3) {
  const end = bedroom(h).setZ(bedroom(h).z + 0.9)
  const long = Math.hypot(end.x - from.x, end.z - from.z)
  const mid = from
    .clone()
    .lerp(end, 0.46)
    .setY(Math.max(from.y, end.y) + 12 + long * 0.3)
  const curve = new QuadraticBezierCurve3(from.clone(), mid, end)
  const uniforms = {
    ...shared,
    uA: { value: curve.v0 },
    uB: { value: curve.v1 },
    uC: { value: curve.v2 },
    uHead: { value: 0 },
    uTrace: { value: 0 },
    uTint: { value: new Color('#ffc36b') },
    uTalk: { value: 0 },
  }
  const mesh = new Mesh(
    strip(90),
    new ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      side: DoubleSide,
      vertexShader: /* glsl */ `
        attribute vec2 aT; uniform vec3 uA,uB,uC; uniform vec2 uRes; varying vec2 vT;
        vec3 at(float t){ return mix(mix(uA,uB,t),mix(uB,uC,t),t); }
        void main(){ vT=aT; vec4 a=projectionMatrix*viewMatrix*vec4(at(aT.x),1.); vec4 b=projectionMatrix*viewMatrix*vec4(at(min(aT.x+.01,1.01)),1.);
          vec2 d=b.xy/b.w-a.xy/a.w; d.x*=uRes.x/uRes.y; d=normalize(d+1e-6); vec2 n=vec2(-d.y,d.x); n.x*=uRes.y/uRes.x;
          a.xy+=n*aT.y*a.w*.0075; gl_Position=a; }`,
      fragmentShader: /* glsl */ `
        varying vec2 vT; uniform float uHead,uTrace,uTalk,uTime; uniform vec3 uTint;
        void main(){ float drawn=step(vT.x,uHead); if(drawn+uTrace<.01) discard; float e=abs(vT.y); float core=smoothstep(.34,.08,e); float halo=pow(1.-e,3.)*.35;
          float tail=mix(.3,1.,smoothstep(uHead-.22,uHead,vT.x));
          float pulse=uTalk*pow(.5+.5*sin((vT.x*9.-uTime*1.5)*6.283),10.);
          gl_FragColor=vec4(uTint*(core+halo)*max((tail+pulse*1.2)*drawn,uTrace),1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }),
  )
  mesh.frustumCulled = false
  mesh.renderOrder = 7
  return { mesh, curve, long, uniforms }
}

/** The drive from a home to the front door, along real streets. */
function route(h: Home) {
  const street = h.z + 22
  const lane = 2
  const avenue = roadX(0) - lane
  const turnIn = h.x < 32 ? street + lane : street - lane
  const corner = (a: Vector3, b: Vector3, c: Vector3, r = 5) => {
    const p = b.clone().add(a.clone().sub(b).setLength(r))
    const q = b.clone().add(c.clone().sub(b).setLength(r))
    return new QuadraticBezierCurve3(p, b, q).getPoints(8)
  }
  const stops = [
    v3(h.x + 6.9, 0, h.z + 9),
    v3(h.x + 6.9, 0, turnIn),
    v3(avenue, 0, turnIn),
    v3(avenue, 0, 8.5 - lane),
    v3(4, 0, 8.5 - lane),
    v3(-3.6, 0, 5.3),
  ]
  const points: Vector3[] = [stops[0]!]
  for (let i = 1; i < stops.length - 1; i++)
    points.push(...corner(stops[i - 1]!, stops[i]!, stops[i + 1]!, i === 4 ? 3 : 5))
  points.push(stops.at(-1)!)
  const dist = [0]
  for (let i = 1; i < points.length; i++) dist.push(dist[i - 1]! + points[i]!.distanceTo(points[i - 1]!))
  const long = dist.at(-1)!
  const at = (t: number, out: Vector3) => {
    const d = clamp(t) * long
    let i = 1
    while (i < dist.length - 1 && dist[i]! < d) i++
    return out.lerpVectors(
      points[i - 1]!,
      points[i]!,
      clamp((d - dist[i - 1]!) / Math.max(1e-4, dist[i]! - dist[i - 1]!)),
    )
  }
  return { points, dist, long, at }
}

/** The assignee's van with its headlights. */
export function createVan() {
  const group = new Group()
  const metal = new Batch()
  const lamps = new Batch()
  vehicle(metal, lamps, '#8b9391', new Matrix4(), 'van')
  for (const z of [-1.005, 1.005]) metal.box(-1, 1.05, z, 3, 0.2, 0.02, '#1f4a42')
  metal.box(-0.7, 2.52, 0, 2.6, 0.05, 0.05, '#23282d')
  for (const z of [-0.62, 0.62]) metal.box(-0.7, 2.52, z, 2.8, 0.06, 0.05, '#23282d')
  const body = new Mesh(metal.build(), paintwork())
  body.castShadow = true
  const uniforms = { ...shared, uOn: { value: 0 } }
  const beam = new ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
    vertexShader: `varying vec2 vU; void main(){ vU=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `varying vec2 vU; uniform float uOn; uniform vec4 uAir; void main(){ float a=abs(vU.y-.5)*2.; float w=mix(.16,1.,vU.x); float g=pow(max(1.-a/w,0.),1.6)*pow(1.-vU.x,1.7)*smoothstep(0.,.05,vU.x); gl_FragColor=vec4(vec3(1.,.86,.6)*g*1.5*uOn*uAir.w,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
  })
  const pool = new Mesh(strip(2), beam)
  pool.geometry = new BufferGeometry()
  pool.geometry.setAttribute(
    'position',
    new BufferAttribute(new Float32Array([2.6, 0.09, -6, 22, 0.09, -6, 22, 0.09, 6, 2.6, 0.09, 6]), 3),
  )
  pool.geometry.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2))
  pool.geometry.setIndex([0, 2, 1, 0, 3, 2])
  const heads = createGlow('#ffe2b0', 5, 5)
  heads.mesh.position.set(2.9, 0.9, 0)
  const tail = createGlow('#ff3a22', 2.6, 2.6)
  tail.mesh.position.set(-2.9, 1.1, 0)
  group.add(body, new Mesh(lamps.build(), paintwork()), pool, heads.mesh, tail.mesh)
  return { group, on: uniforms.uOn, heads, tail }
}

/** The line of road still ahead of the van. */
export function createRoad(h: Home) {
  const r = route(h)
  const n = r.points.length
  const pos: number[] = []
  const t: number[] = []
  const idx: number[] = []
  const d = new Vector3()
  for (const [i, p] of r.points.entries()) {
    d.subVectors(r.points[Math.min(n - 1, i + 1)]!, r.points[Math.max(0, i - 1)]!).normalize()
    pos.push(p.x - d.z * 0.8, 0.11, p.z + d.x * 0.8, p.x + d.z * 0.8, 0.11, p.z - d.x * 0.8)
    t.push(r.dist[i]! / r.long, -1, r.dist[i]! / r.long, 1)
    if (i) idx.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2 - 1, i * 2 + 1, i * 2)
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
  g.setAttribute('aT', new BufferAttribute(new Float32Array(t), 2))
  g.setIndex(idx)
  const uniforms = { ...shared, uGone: { value: 0 }, uOn: { value: 0 } }
  const mesh = new Mesh(
    g,
    new ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      blending: AdditiveBlending,
      vertexShader: `attribute vec2 aT; varying vec2 vT; void main(){ vT=aT; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }`,
      fragmentShader: `varying vec2 vT; uniform float uGone,uOn; void main(){ float e=abs(vT.y); float a=smoothstep(.62,.3,e)*.8+pow(1.-e,2.)*.3; float ahead=step(uGone,vT.x); vec3 c=mix(vec3(.05,.07,.09),vec3(.34,.72,.5),ahead); gl_FragColor=vec4(c*a*uOn,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    }),
  )
  mesh.renderOrder = 3
  return { ...r, mesh, uniforms }
}

/** Thin streaks that follow the camera, so rain is everywhere at almost no cost. */
export function createRain(count: number) {
  const r = rng(9)
  const pos: number[] = []
  const end: number[] = []
  for (let i = 0; i < count; i++) {
    const p = [r(), r(), r()]
    pos.push(...p, ...p)
    end.push(0, r(), 1, r())
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
  g.setAttribute('aEnd', new BufferAttribute(new Float32Array(end), 2))
  const fall = { value: 1 }
  const m = new ShaderMaterial({
    uniforms: { ...shared, uFall: fall },
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    vertexShader: /* glsl */ `attribute vec2 aEnd; varying float vA; uniform float uTime,uFall;
      void main(){ vec3 box=vec3(46.,30.,46.); vec3 p=position*box; p.y-=uTime*17.; p.x+=uTime*1.6; p=mod(p-cameraPosition,box)-box*.5;
        float d=length(p.xz); p+=cameraPosition; p+=vec3(-.055,.62,0.)*aEnd.x*(.7+.6*fract(position.x*91.));
        vA=uFall*smoothstep(2.,8.,d)*smoothstep(23.,12.,d)*(1.-aEnd.x*.7); gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`,
    fragmentShader: `varying float vA; void main(){ gl_FragColor=vec4(vec3(.62,.74,.9)*vA*.2,1.);
      #include <colorspace_fragment>
    }`,
  })
  const lines = new LineSegments(g, m)
  lines.frustumCulled = false
  lines.renderOrder = 8
  return { rain: lines, fall }
}
