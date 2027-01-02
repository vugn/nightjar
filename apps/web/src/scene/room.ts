import {
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  FrontSide,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Matrix4,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  SphereGeometry,
  type Vector3,
} from 'three'
import { floorY, pane, unitAt } from './building.ts'
import { Batch, rng, v3 } from './kit.ts'
import { airGLSL, noiseGLSL, shared } from './look.ts'
import { type Limb, sculpt } from './sculpt.ts'

const floor = floorY(3)
const centre = unitAt('3B')
/** The ceiling light the water is running down. */
export const fixture = v3(-3.72, floor + 2.55, -2.35)
const stand = v3(-5.62, floor + 0.03, -0.98)

/** Unit 3B is modelled for real, because the camera looks straight into it. */
export function createRoom() {
  const group = new Group()
  const uniforms = {
    ...shared,
    uLamp: { value: fixture.clone() },
    uPower: { value: 1 },
    uWet: { value: 1 },
    uWho: { value: stand.clone() },
    uCool: { value: 0 },
  }
  const lit = (inside: boolean) =>
    new ShaderMaterial({
      uniforms,
      vertexColors: true,
      side: inside ? DoubleSide : FrontSide,
      vertexShader: /* glsl */ `varying vec3 vW; varying vec3 vN; varying vec3 vC; void main(){ vC=color; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; vN=normalize(mat3(modelMatrix)*normal); gl_Position=projectionMatrix*viewMatrix*w; }`,
      fragmentShader: /* glsl */ `
        varying vec3 vW; varying vec3 vN; varying vec3 vC; uniform vec3 uLamp,uWho; uniform float uPower,uWet,uCool; ${airGLSL} ${noiseGLSL}
        // Soft shadow of the person: how close the ray to the lamp passes to an upright capsule.
        float shade(vec3 p){
          vec3 d1=uLamp-p; vec3 a=uWho+vec3(0.,.35,0.); vec3 d2=vec3(0.,1.12,0.); vec3 r=p-a;
          float A=dot(d1,d1),E=dot(d2,d2),F=dot(d2,r),C=dot(d1,r),B=dot(d1,d2); float den=A*E-B*B;
          float s=clamp((B*F-C*E)/max(den,1e-4),.03,.97); float t=clamp((B*s+F)/E,0.,1.); s=clamp((B*t-C)/A,.03,.97);
          float m=length(r+d1*s-d2*t); return smoothstep(.1,.36,m);
        }
        void main(){
          vec3 n=normalize(vN); vec3 eye=normalize(cameraPosition-vW); if(${inside ? 'true' : 'false'}&&dot(n,eye)<0.) n=-n;
          vec3 L=uLamp-vec3(0.,.12,0.)-vW; float d2=dot(L,L); vec3 l=normalize(L);
          float up=smoothstep(-.1,.7,l.y*-1.);
          float direct=max(dot(n,l),0.)/(1.+d2*.46)*mix(1.,.3,up);
          float open=${inside ? 'shade(vW)' : '1.'};
          vec3 warm=vec3(1.,.66,.34);
          vec3 alb=vC;
          ${
            inside
              ? `float stain=uWet*smoothstep(1.15,.15,length((vW.xz-uLamp.xz)*vec2(1.,1.2))+.55*(fbm(vW.xz*3.)-.5))*step(${(floor + 3.5).toFixed(2)},vW.y);
          alb*=mix(vec3(1.),vec3(.5,.42,.32),stain*.85); alb*=.9+.2*fbm(vW.xy*2.+vW.z*2.);`
              : ''
          }
          float corner=smoothstep(0.,.9,vW.y-${floor.toFixed(2)})*.35+.65;
          vec3 c=alb*warm*(direct*open*6.2+.21*corner*(.6+.4*n.y))*uPower;
          // Moonlight or morning coming in through the window.
          float pane=max(n.z,0.)*exp(-max(-vW.z,0.)*.42);
          c+=alb*mix(vec3(.10,.15,.24),vec3(.78,.80,.82),1.-uAir.w)*(pane*.55+.10);
          float rim=pow(1.-max(dot(n,eye),0.),3.)*max(dot(n,l)+.35,0.); ${inside ? '' : 'c+=warm*rim*.55*uPower/(1.+d2*.2);'}
          gl_FragColor=vec4(c,1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          gl_FragColor.rgb+=grain(gl_FragCoord.xy+fract(uTime));
        }`,
    })

  const b = new Batch()
  const x0 = -7.72
  const x1 = -2.28
  const back = -6.4
  const top = floor + 3.72
  const w = x1 - x0
  const cx = (x0 + x1) / 2
  const mid = (back - 0.42) / 2
  b.box(cx, floor - 0.05, mid, w, 0.1, -back - 0.42, '#6b4a31')
  b.box(cx, top + 0.05, mid, w, 0.1, -back - 0.42, '#cfc4b2')
  b.box(cx, (floor + top) / 2, back - 0.05, w, top - floor, 0.1, '#6f7d6b')
  b.box(x0 - 0.05, (floor + top) / 2, mid, 0.1, top - floor, -back - 0.42, '#a9855a')
  b.box(x1 + 0.05, (floor + top) / 2, mid, 0.1, top - floor, -back - 0.42, '#a9855a')
  for (const dx of [x0 + pane.w * 0.02, x1 - 0.3])
    b.box(dx, (floor + top) / 2, -0.44, 0.5, top - floor, 0.06, '#8d7e69')

  // Bookshelf, sofa, kitchen, table, pictures.
  const r = rng(31)
  const at = (y: number) => floor + y
  b.box(-7.0, at(1.25), back + 0.2, 1.3, 2.5, 0.34, '#3b2a1e')
  for (let row = 0; row < 6; row++) {
    b.box(-7.0, at(0.28 + row * 0.4), back + 0.36, 1.2, 0.03, 0.06, '#6a4c34')
    for (let x = -7.56; x < -6.46; ) {
      const t = 0.03 + r() * 0.05
      if (r() > 0.14)
        b.box(
          x + t / 2,
          at(0.3 + row * 0.4 + 0.12 + r() * 0.03),
          back + 0.4,
          t * 0.9,
          0.22 + r() * 0.08,
          0.16,
          ['#7d3b2a', '#c7a874', '#3f5a63', '#8f8a7c', '#53623f', '#b56a3c', '#2e3a4a'][Math.floor(r() * 7)]!,
        )
      x += t
    }
  }
  b.box(-4.5, at(0.46), back + 0.34, 2.1, 0.92, 0.62, '#54614f')
  b.box(-4.5, at(0.94), back + 0.36, 2.16, 0.05, 0.68, '#b59a78')
  b.box(-4.5, at(1.22), back + 0.03, 2.1, 0.5, 0.03, '#d9d2c2')
  b.box(-4.95, at(2.0), back + 0.2, 1.2, 0.72, 0.36, '#54614f')
  b.box(-3.75, at(1.82), back + 0.16, 0.95, 0.04, 0.26, '#6a4c34')
  for (const [x, h, c] of [
    [-4.05, 0.16, '#c9c2b4'],
    [-3.88, 0.12, '#a5563a'],
    [-3.66, 0.2, '#6f8a90'],
    [-3.45, 0.14, '#d4b57e'],
  ] as const)
    b.bar(v3(x, at(1.84), back + 0.17), v3(x, at(1.84 + h), back + 0.17), 0.055, c, 10)
  b.bar(v3(-4.9, at(0.97), back + 0.36), v3(-4.9, at(1.16), back + 0.36), 0.09, '#a9b0b3', 12, 0.06)
  b.bar(v3(-4.3, at(0.97), back + 0.4), v3(-4.3, at(1.3), back + 0.4), 0.04, '#7d3b2a', 8)
  b.box(-2.86, at(0.95), back + 0.42, 0.78, 1.9, 0.76, '#c9c8c0')
  b.box(-2.5, at(1.2), back + 0.82, 0.03, 0.5, 0.03, '#7c7c78')
  b.box(-5.95, at(1.78), back + 0.02, 0.62, 0.84, 0.03, '#2a2019')
  b.box(-5.95, at(1.78), back + 0.04, 0.54, 0.76, 0.02, '#c1623a')
  b.box(-5.95, at(1.62), back + 0.055, 0.54, 0.34, 0.01, '#24404f')
  b.box(-7.02, at(0.42), -2.1, 0.95, 0.44, 2.1, '#7a4633')
  b.box(-7.4, at(0.78), -2.1, 0.24, 0.5, 2.1, '#7a4633')
  b.box(-7.02, at(0.72), -1.5, 0.5, 0.36, 0.14, '#c8a468')
  const pot = fixture
  b.add(
    new CylinderGeometry(0.58, 0.58, 0.045, 28),
    '#8a6444',
    new Matrix4().makeTranslation(pot.x, at(0.76), pot.z),
  )
  b.bar(v3(pot.x, at(0), pot.z), v3(pot.x, at(0.75), pot.z), 0.05, '#2a2019', 8)
  b.add(
    new CylinderGeometry(0.19, 0.165, 0.2, 24, 1, true),
    '#8d9498',
    new Matrix4().makeTranslation(pot.x, at(0.885), pot.z),
  )
  b.add(
    new CylinderGeometry(0.183, 0.183, 0.01, 24),
    '#33424a',
    new Matrix4().makeTranslation(pot.x, at(0.92), pot.z),
  )
  for (const s of [-1, 1]) b.box(pot.x + s * 0.23, at(0.93), pot.z, 0.09, 0.02, 0.05, '#2a2019')
  b.bar(
    v3(pot.x - 0.36, at(0.79), pot.z + 0.24),
    v3(pot.x - 0.36, at(0.88), pot.z + 0.24),
    0.045,
    '#c1623a',
    12,
  )
  // Plant and small things on the sill.
  const plant = v3(-2.72, floor, -0.95)
  b.bar(plant.clone().setY(at(0)), plant.clone().setY(at(0.62)), 0.03, '#3b2a1e', 6)
  b.bar(plant.clone().setY(at(0.6)), plant.clone().setY(at(0.9)), 0.12, '#b0694a', 14, 0.16)
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2 * 2.6
    const reach = 0.16 + r() * 0.34
    const rise = 0.35 + r() * 0.62
    const from = plant.clone().setY(at(0.88))
    const tip = from.clone().add(v3(Math.cos(a) * reach, rise, Math.sin(a) * reach * 0.8))
    b.bar(from, tip, 0.008, '#3c5a35', 4)
    b.add(
      new SphereGeometry(1, 7, 5),
      ['#4c7040', '#3f6238', '#5d8249'][i % 3]!,
      new Matrix4()
        .makeRotationY(-a)
        .multiply(new Matrix4().makeRotationZ(0.7))
        .setPosition(tip)
        .scale(v3(0.15, 0.018, 0.075)),
    )
  }
  b.box(-6.75, at(0.96), -0.56, 0.34, 0.05, 0.2, '#3f5a63')
  b.box(-6.72, at(1.0), -0.56, 0.28, 0.04, 0.18, '#c7a874')
  b.bar(v3(-4.35, at(0.9), -0.55), v3(-4.35, at(1.02), -0.55), 0.042, '#d9d2c2', 12)
  group.add(new Mesh(b.build(), lit(true)))

  // Ceiling light: cord, rose and a shade that glows.
  const cord = new Batch()
  cord.bar(fixture.clone().setY(top), fixture.clone().setY(fixture.y + 0.2), 0.012, '#1a1512', 6)
  cord.add(
    new CylinderGeometry(0.09, 0.09, 0.04, 16),
    '#8d8674',
    new Matrix4().makeTranslation(fixture.x, top - 0.02, fixture.z),
  )
  group.add(new Mesh(cord.build(), lit(true)))
  const shade = new Mesh(
    new ConeGeometry(0.34, 0.3, 32, 1, true),
    new ShaderMaterial({
      uniforms,
      side: DoubleSide,
      vertexShader: `varying vec2 vU; void main(){ vU=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: `varying vec2 vU; uniform float uPower; void main(){ vec3 c=mix(vec3(2.6,1.5,.62),vec3(.85,.36,.12),vU.y)*uPower; gl_FragColor=vec4(c,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    }),
  )
  shade.position.copy(fixture).setY(fixture.y + 0.06)
  group.add(shade)
  const bulb = new Mesh(new SphereGeometry(0.085, 20, 14), shade.material)
  bulb.position.copy(fixture).setY(fixture.y - 0.07)
  group.add(bulb)

  // Maya: on the phone, one arm folded, looking up at the light.
  const skin = '#a8755a'
  const knit = '#4d5f78'
  const hair = '#1d1412'
  const limbs: Limb[] = [
    { a: v3(0.005, 1.545, 0.03), b: v3(0.008, 1.5, 0.045), r1: 0.084, r2: 0.066, color: skin, blend: 0.02 },
    { a: v3(0, 1.585, -0.018), b: v3(0, 1.545, -0.045), r1: 0.096, r2: 0.088, color: hair, blend: 0.015 },
    {
      a: v3(0, 1.52, -0.075),
      b: v3(0.012, 1.3, -0.088),
      r1: 0.072,
      r2: 0.05,
      color: hair,
      blend: 0.03,
      flat: [1.35, 1, 0.8],
    },
    { a: v3(0, 1.36, -0.018), b: v3(0, 1.47, -0.004), r1: 0.05, r2: 0.044, color: skin, blend: 0.03 },
    {
      a: v3(-0.15, 1.322, -0.014),
      b: v3(0.15, 1.322, -0.014),
      r1: 0.058,
      r2: 0.058,
      color: knit,
      blend: 0.05,
    },
    {
      a: v3(0, 1.24, 0),
      b: v3(0, 1.05, 0),
      r1: 0.125,
      r2: 0.112,
      color: knit,
      blend: 0.06,
      flat: [1.3, 1, 0.9],
    },
    {
      a: v3(0, 1.0, 0),
      b: v3(0, 0.62, 0),
      r1: 0.125,
      r2: 0.165,
      color: knit,
      blend: 0.07,
      flat: [1.22, 1, 0.95],
    },
    { a: v3(-0.19, 1.315, -0.01), b: v3(-0.285, 1.09, 0.1), r1: 0.056, r2: 0.05, color: knit, blend: 0.035 },
    { a: v3(-0.285, 1.09, 0.1), b: v3(-0.135, 1.43, 0.075), r1: 0.05, r2: 0.036, color: knit, blend: 0.025 },
    { a: v3(-0.128, 1.46, 0.066), b: v3(-0.108, 1.53, 0.05), r1: 0.033, r2: 0.03, color: skin, blend: 0.018 },
    {
      a: v3(-0.1, 1.45, 0.072),
      b: v3(-0.094, 1.575, 0.03),
      r1: 0.014,
      r2: 0.014,
      color: '#0c0f12',
      blend: 0.006,
      flat: [0.55, 1, 1.9],
    },
    { a: v3(0.19, 1.315, -0.01), b: v3(0.262, 1.07, 0.06), r1: 0.056, r2: 0.05, color: knit, blend: 0.035 },
    { a: v3(0.262, 1.07, 0.06), b: v3(-0.03, 1.085, 0.185), r1: 0.05, r2: 0.04, color: knit, blend: 0.025 },
    { a: v3(-0.06, 1.088, 0.19), b: v3(-0.15, 1.1, 0.185), r1: 0.033, r2: 0.03, color: skin, blend: 0.018 },
    { a: v3(-0.085, 0.62, 0), b: v3(-0.09, 0.08, 0), r1: 0.085, r2: 0.055, color: '#39352f', blend: 0.03 },
    { a: v3(0.085, 0.62, 0), b: v3(0.1, 0.08, 0.02), r1: 0.085, r2: 0.055, color: '#39352f', blend: 0.03 },
  ]
  const person = new Mesh(sculpt(limbs, 0.0165), lit(false))
  person.position.copy(stand)
  person.rotation.y = 0.5
  person.scale.setScalar(1.06)
  group.add(person)

  // Water running down the cord and into the pot.
  const drop = new InstancedBufferGeometry()
  const bead = new SphereGeometry(1, 8, 6)
  drop.index = bead.index
  drop.setAttribute('position', bead.attributes.position!)
  drop.setAttribute('normal', bead.attributes.normal!)
  drop.instanceCount = 7
  drop.setAttribute(
    'aDrop',
    new InstancedBufferAttribute(
      new Float32Array(Array.from({ length: 7 }, (_, i) => [i / 7, r(), r()]).flat()),
      3,
    ),
  )
  const drops = new Mesh(
    drop,
    new ShaderMaterial({
      uniforms,
      transparent: true,
      vertexShader: /* glsl */ `attribute vec3 aDrop; varying vec3 vN; varying float vA; uniform float uTime,uWet; uniform vec3 uLamp;
        void main(){ float t=fract(uTime*.62+aDrop.x+aDrop.y*.06); float fall=max(t-.36,0.)/.64; float hang=smoothstep(0.,.36,t);
          float y=-.13-fall*fall*1.52; vec3 s=vec3(.0105,.0135*(1.+fall*2.4),.0105)*mix(hang,1.,step(.36,t))*uWet;
          vec3 o=vec3((aDrop.z-.5)*.42,y,(aDrop.y-.5)*.3); vN=normalMatrix*normal; vA=step(fall,.99);
          gl_Position=projectionMatrix*viewMatrix*vec4(uLamp+o+position*s,1.); }`,
      fragmentShader: /* glsl */ `varying vec3 vN; varying float vA; uniform float uPower; void main(){ float f=pow(1.-abs(normalize(vN).z),2.); vec3 c=mix(vec3(.28,.34,.4),vec3(1.9,1.35,.8)*uPower,.25+f); gl_FragColor=vec4(c,vA*(.55+.45*f));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    }),
  )
  drops.frustumCulled = false
  group.add(drops)

  // Rain on the outside of the glass. It bends nothing, it only catches light, which is enough at this distance.
  const glass = new Mesh(
    new PlaneGeometry(pane.w, pane.h),
    new ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: `varying vec2 vU; varying vec3 vW; void main(){ vU=uv; vW=(modelMatrix*vec4(position,1.)).xyz; gl_Position=projectionMatrix*viewMatrix*vec4(vW,1.); }`,
      fragmentShader: /* glsl */ `varying vec2 vU; varying vec3 vW; uniform float uPower; ${airGLSL} ${noiseGLSL}
        float beads(vec2 p,float s,float seed){ vec2 g=p*s; vec2 id=floor(g); vec2 f=fract(g)-.5; vec2 o=(vec2(hash2(id+seed),hash2(id+seed+4.))-.5)*.6; float r=.06+.2*hash2(id+seed+8.); return step(.42,hash2(id+seed+12.))*smoothstep(r,r*.45,length((f-o)*vec2(1.,.82))); }
        void main(){
          vec3 v=normalize(vW-cameraPosition); vec3 rf=reflect(v,vec3(0.,0.,1.)); float fr=.045+.95*pow(1.-max(-v.z,0.),5.);
          vec2 p=vW.xy; float col=floor(p.x*3.3); float slide=fract(uTime*(.03+.05*hash1(col))+hash1(col+3.)); float yy=mix(12.5,9.5,slide); float wig=sin(p.y*9.+col*3.)*.035;
          float trail=step(.62,hash1(col+9.))*smoothstep(.035,.0,abs(fract(p.x*3.3)-.5+wig)*.3)*smoothstep(yy,yy+.05,p.y)*smoothstep(yy+1.3,yy,p.y);
          float d=(beads(p,13.,1.)*.8+beads(p,27.,5.)*.55)*uRain+trail*uRain;
          vec3 c=heaven(rf)*fr+vec3(1.,.66,.36)*uPower*d*.32+vec3(.5,.62,.8)*d*.07;
          gl_FragColor=vec4(c,clamp(fr+d*.5,0.,1.));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }),
  )
  glass.position.set(centre.x, centre.y, -0.27)
  glass.renderOrder = 4
  group.add(glass)
  return { group, uniforms, person, glass }
}

/** A flat soft glow used behind lamps and lit windows. */
export function createGlow(color: string, width: number, height: number, square = 0) {
  const g = new PlaneGeometry(width, height)
  const m = new ShaderMaterial({
    uniforms: {
      ...shared,
      uTint: { value: new Color(color) },
      uOn: { value: 1 },
      uSquare: { value: square },
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: 2,
    vertexShader: `varying vec2 vU; uniform vec2 uRes; void main(){ vU=uv*2.-1.; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `varying vec2 vU; uniform vec3 uTint; uniform float uOn,uSquare; uniform vec4 uAir; void main(){ vec2 a=abs(vU); float r=mix(length(vU),length(max(a-.42,0.))/.58,uSquare); float g=pow(max(1.-r,0.),2.4); gl_FragColor=vec4(uTint*g*uOn*mix(.35,1.,uAir.w),1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
  })
  const mesh = new Mesh(g, m)
  mesh.renderOrder = 6
  return { mesh, on: m.uniforms.uOn as { value: number }, tint: m.uniforms.uTint!.value as Color }
}

export function strip(points: number) {
  const g = new BufferGeometry()
  const t = new Float32Array(points * 2 * 2)
  for (let i = 0; i < points; i++) t.set([i / (points - 1), -1, i / (points - 1), 1], i * 4)
  const index: number[] = []
  for (let i = 0; i < points - 1; i++)
    index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2)
  g.setAttribute('position', new BufferAttribute(new Float32Array(points * 2 * 3), 3))
  g.setAttribute('aT', new BufferAttribute(t, 2))
  g.setIndex(index)
  return g
}
export type { Vector3 }
