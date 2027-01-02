import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  Matrix4,
  Mesh,
  Path,
  PlaneGeometry,
  ShaderMaterial,
  Shape,
  SRGBColorSpace,
  Vector4,
} from 'three'
import { Batch, rng, v3 } from './kit.ts'
import { airGLSL, matte, noiseGLSL, shared } from './look.ts'

// Harborview Lofts: three floors of four units either side of a stair, front wall at z = 0.
export const size = { width: 28, depth: 13, floor: 4.2, base: 0.35, top: 14.5 }
const bays = { A: -11, B: -5, C: 5, D: 11 } as const
export const pane = { w: 4.5, h: 2.75, sill: 0.9 }
export const floorY = (n: number) => size.base + (n - 1) * size.floor
/** Centre of a unit's window on the front wall, for example "3B". */
export function unitAt(unit: string) {
  const bay = bays[unit[1] as keyof typeof bays] ?? 0
  return v3(bay, floorY(Number(unit[0]) || 1) + pane.sill + pane.h / 2, 0)
}
export const order = ['1A', '1B', '1C', '1D', '2A', '2B', '2C', '2D', '3A', '3B', '3C', '3D']

export const brick = (name: string) =>
  matte(
    { vertexColors: true },
    {
      name,
      color: /* glsl */ `
      vec2 bp=abs(vN.x)>.5?vec2(vW.z,vW.y):abs(vN.y)>.5?vW.xz:vec2(vW.x,vW.y);
      vec2 q=bp/vec2(.25,.083); q.x+=mod(floor(q.y),2.)*.5; vec2 id=floor(q), f=fract(q);
      float fine=1.-smoothstep(.3,.95,max(fwidth(q.x),fwidth(q.y)));
      vec2 e=smoothstep(vec2(0.),vec2(.05,.14),f)*smoothstep(vec2(0.),vec2(.05,.14),1.-f);
      float solid=mix(.86,e.x*e.y,fine);
      float tone=mix(.5,hash2(id),fine*.8)+ (vnoise(bp*vec2(.9,1.7))-.5)*.5;
      vec3 b=mix(vec3(.205,.08,.056),vec3(.40,.168,.108),clamp(tone,0.,1.));
      float soot=fbm(vec2(bp.x*1.3,bp.y*.16)+3.1);
      b*=mix(1.12,.62,smoothstep(.42,.72,soot))*(.86+.3*vnoise(bp*.23));
      b*=mix(.66,1.,smoothstep(0.,2.4,vW.y));
      diffuseColor.rgb*=mix(vec3(.27,.225,.2)*.85,b,solid);`,
    },
  )

/** Per window: lamp power, warmth, how far the curtains are drawn, and screen light. Slots 12 to 14 are the technicians' bedrooms. */
export const units = Array.from({ length: 15 }, () => new Vector4(0, 0.5, 0.4, 0))

// Rooms behind glass are ray-traced in the shader, so every window has depth without any furniture geometry.
const rooms = () =>
  new ShaderMaterial({
    uniforms: { ...shared, uUnits: { value: units } },
    vertexShader: /* glsl */ `
      attribute vec4 aRoom; attribute vec3 aSeed; varying vec3 vW; varying vec3 vP; varying vec3 vSize; flat varying vec3 vSeed; varying vec2 vUvw; varying vec3 vN; varying vec3 vT;
      void main(){ vW=(modelMatrix*vec4(position,1.)).xyz; vUvw=uv; vSeed=aSeed; vSize=vec3(aRoom.zw,5.6);
        vP=vec3(aRoom.xy,0.); vN=normalize(mat3(modelMatrix)*normal); vT=normalize(cross(vec3(0.,1.,0.),vN));
        gl_Position=projectionMatrix*viewMatrix*vec4(vW,1.); }`,
    fragmentShader: /* glsl */ `
      varying vec3 vW; varying vec3 vP; varying vec3 vSize; flat varying vec3 vSeed; varying vec2 vUvw; varying vec3 vN; varying vec3 vT;
      uniform vec4 uUnits[15];
      ${airGLSL} ${noiseGLSL}
      float box(vec2 p,vec2 a,vec2 b){ vec2 s=step(a,p)*step(p,b); return s.x*s.y; }
      void main(){
        int id=int(vSeed.x+.5); float seed=vSeed.y*37.;
        vec4 u=id<15?uUnits[id]:vec4(vSeed.z,.55,.15,0.);
        vec3 view=normalize(vW-cameraPosition);
        vec3 rd=vec3(dot(view,vT),view.y,-dot(view,vN));
        vec3 ro=vP; vec3 S=vSize;
        vec3 inv=1./max(abs(rd),vec3(1e-4));
        vec3 t3=vec3(rd.x>0.?S.x-ro.x:ro.x,rd.y>0.?S.y-ro.y:ro.y,S.z)*inv;
        float t=min(t3.x,min(t3.y,t3.z)); vec3 h=ro+rd*t;
        vec3 n=t3.z<=t?vec3(0,0,-1):t3.x<=t?vec3(-sign(rd.x),0,0):vec3(0,-sign(rd.y),0);
        float warm=u.y;
        vec3 wall=mix(vec3(.62,.58,.52),mix(vec3(.5,.36,.27),vec3(.36,.43,.42),hash1(seed+2.)),hash1(seed+1.)*.8);
        vec3 alb=wall;
        if(n.y>.5) alb=vec3(.28,.17,.1)*(.8+.3*step(.5,fract(h.x*2.)));
        if(n.y<-.5) alb=vec3(.72,.69,.64);
        if(n.z<-.5){
          float door=box(h.xy,vec2(S.x*.72,0.),vec2(S.x*.72+1.05,2.15));
          alb=mix(alb,vec3(.2,.13,.09),door*step(.35,hash1(seed+5.)));
          float art=box(h.xy,vec2(S.x*.2,1.35),vec2(S.x*.2+.9+hash1(seed),2.3));
          alb=mix(alb,mix(vec3(.12,.17,.24),vec3(.5,.25,.15),hash1(seed+7.)),art);
          float shelf=box(h.xy,vec2(S.x*.48,.0),vec2(S.x*.66,2.5))*step(.45,hash1(seed+9.));
          float book=hash2(floor(vec2(h.x*16.,h.y*2.6))+seed)*step(.16,fract(h.y*2.6));
          alb=mix(alb,mix(vec3(.07,.05,.04),vec3(.45,.25,.16),book),shelf);
        }
        vec3 L=vec3(S.x*(.3+.4*hash1(seed+3.)),S.y*.78,S.z*.45);
        vec3 ld=L-h; float d2=dot(ld,ld);
        float lit=(max(dot(normalize(ld),n),0.)*.9+.28)/(1.+d2*.16);
        vec3 lamp=mix(vec3(.62,.75,1.),mix(vec3(1.,.52,.2),vec3(1.,.72,.42),hash1(seed+4.)),step(.25,warm));
        vec3 col=alb*lamp*lit*3.1*u.x;
        // Furniture silhouettes halfway into the room.
        float tm=S.z*.42*inv.z; vec3 m=ro+rd*tm;
        if(tm<t){
          float sofa=box(m.xy,vec2(S.x*.1,0.),vec2(S.x*.1+2.1,.78))*step(.3,hash1(seed+11.));
          vec2 pc=m.xy-vec2(S.x*.84,1.1); float leaf=smoothstep(.1,.0,length(pc*vec2(1.,.75))-.45-.25*vnoise(m.xy*9.+seed))*step(.5,hash1(seed+12.));
          float stand=(box(m.xy,vec2(L.x-.015,0.),vec2(L.x+.015,1.5))+smoothstep(.34,.3,length((m.xy-vec2(L.x,1.62))*vec2(1.,1.4))))*step(.55,hash1(seed+13.));
          col=mix(col,vec3(.05,.035,.03)*(1.+2.*u.x)*lamp,clamp(sofa+leaf,0.,1.)*.88);
          col=mix(col,lamp*2.6*u.x,clamp(stand,0.,1.)*.8);
        }
        float flick=u.w*(.55+.45*vnoise(vec2(uTime*3.1,seed))*step(.3,vnoise(vec2(uTime*.9,seed+4.))));
        col+=vec3(.16,.28,.5)*flick*(.5+.5*n.z*-1.)*alb*1.6;
        col+=alb*mix(vec3(.011,.017,.028),vec3(.30,.33,.36),1.-uAir.w)*(.45+.55*vUvw.y);
        // Curtains catch the lamp behind them.
        float side=abs(vUvw.x-.5)*2.; float drawn=smoothstep(1.-u.z-.04,1.-u.z+.01,side+.05*vnoise(vec2(vW.y*1.4,seed)));
        float fold=.62+.38*sin(vW.x*26.+vW.z*26.+3.*vnoise(vec2(vW.x*3.,seed)));
        vec3 cloth=mix(vec3(.62,.52,.42),vec3(.42,.46,.5),hash1(seed+8.));
        vec3 drape=cloth*fold*(lamp*.62*u.x*(.55+.45*vUvw.y)+mix(vec3(.012,.018,.03),vec3(.36,.38,.4),1.-uAir.w));
        col=mix(col,drape,drawn);
        // Each pane leans a little, so the sky breaks up across the grid.
        vec2 cell=floor(vec2(vUvw.x*9.,vUvw.y*4.)); vec3 nn=normalize(vN+.02*(vec3(hash2(cell+seed),hash2(cell+seed+9.),0.)-.5));
        vec3 rf=reflect(view,nn); float fr=.05+.95*pow(1.-max(dot(-view,nn),0.),5.);
        col=col*(1.-fr)+heaven(rf)*fr*1.15+uSunColor*pow(max(dot(rf,uSunDir),0.),600.)*6.;
        gl_FragColor=vec4(fogged(col,vW),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb+=grain(gl_FragCoord.xy+fract(uTime));
      }`,
  })

export type Glass = {
  x: number
  y: number
  z: number
  w: number
  h: number
  /** Slot in `units`, or any number from 20 up for a window that always has the same light. */
  id: number
  lit?: number
  span?: number
  sill?: number
  /** Faces -x instead of +z. */
  side?: boolean
}

export function createGlass(list: Glass[]) {
  const pos: number[] = []
  const nor: number[] = []
  const uv: number[] = []
  const room: number[] = []
  const seed: number[] = []
  const idx: number[] = []
  for (const g of list) {
    const base = pos.length / 3
    const span = g.span ?? 5.7
    for (const [u, v] of [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ] as const) {
      const along = (u - 0.5) * g.w
      pos.push(g.side ? g.x : g.x + along, g.y + (v - 0.5) * g.h, g.side ? g.z + along : g.z)
      nor.push(g.side ? -1 : 0, 0, g.side ? 0 : 1)
      uv.push(u, v)
      room.push(span / 2 + along, (g.sill ?? pane.sill) + v * g.h, span, 3.75)
      seed.push(g.id, Math.abs(g.id * 0.37 + (g.side ? 0.2 : 0)) % 1, g.lit ?? 0)
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
  geo.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3))
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2))
  geo.setAttribute('aRoom', new BufferAttribute(new Float32Array(room), 4))
  geo.setAttribute('aSeed', new BufferAttribute(new Float32Array(seed), 3))
  geo.setIndex(idx)
  return new Mesh(geo, rooms())
}

function paint(width: number, height: number, draw: (c: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  draw(canvas.getContext('2d')!)
  const t = new CanvasTexture(canvas)
  t.colorSpace = SRGBColorSpace
  t.anisotropy = 8
  return t
}

const face = '"Atkinson Hyperlegible Next Variable", sans-serif'
const bird = 'M0 31 26 22 12 4Q30 8 36 13L43 20Q49 16 54 22L60 24 53 25Q45 39 12 46L29 32 19 30Z'

export function windowGrid(
  steel: Batch,
  x: number,
  y: number,
  w: number,
  h: number,
  cols: number,
  rows: number,
  sash: number,
  z = -0.24,
  dark = '#10161c',
) {
  for (let c = 0; c <= cols; c++) {
    const main = c % sash === 0
    steel.box(x - w / 2 + (w * c) / cols, y, z, main ? 0.1 : 0.04, h, main ? 0.09 : 0.05, dark)
  }
  for (let r = 0; r <= rows; r++) {
    const main = r === 0 || r === rows
    steel.box(x, y - h / 2 + (h * r) / rows, z, w, main ? 0.1 : 0.04, main ? 0.09 : 0.05, dark)
  }
}

export function createBuilding() {
  const group = new Group()
  const walls = new Batch()
  const trim = new Batch()
  const steel = new Batch()
  const stone = '#6d6a66'
  const { width: W, depth: D, top } = size

  // The front wall is one sheet with real openings, so every window sits in a deep brick reveal.
  const front = new Shape()
  front
    .moveTo(-W / 2, 0)
    .lineTo(W / 2, 0)
    .lineTo(W / 2, top)
    .lineTo(-W / 2, top)
    .closePath()
  const hole = (x: number, y: number, w: number, h: number) => {
    const p = new Path()
    p.moveTo(x - w / 2, y - h / 2)
      .lineTo(x - w / 2, y + h / 2)
      .lineTo(x + w / 2, y + h / 2)
      .lineTo(x + w / 2, y - h / 2)
      .closePath()
    front.holes.push(p)
  }
  const glass: Glass[] = []
  for (const [id, unit] of order.entries()) {
    const c = unitAt(unit)
    hole(c.x, c.y, pane.w, pane.h)
    if (unit !== '3B') glass.push({ x: c.x, y: c.y, z: -0.27, w: pane.w, h: pane.h, id })
    windowGrid(steel, c.x, c.y, pane.w, pane.h, 9, 4, 3)
    trim.box(c.x, c.y - pane.h / 2 - 0.1, 0.1, pane.w + 0.5, 0.2, 0.34, stone)
    trim.box(c.x, c.y + pane.h / 2 + 0.17, 0.03, pane.w + 0.6, 0.34, 0.14, stone)
  }
  for (const n of [2, 3]) {
    const y = floorY(n) + 1.35
    hole(0, y, 1.7, 2.6)
    glass.push({ x: 0, y, z: -0.27, w: 1.7, h: 2.6, id: 20 + n, lit: 0.62, span: 3.2, sill: 0.1 })
    windowGrid(steel, 0, y, 1.7, 2.6, 4, 5, 4)
    trim.box(0, y - 1.4, 0.1, 2.1, 0.2, 0.34, stone)
    trim.box(0, y + 1.46, 0.03, 2.2, 0.32, 0.14, stone)
  }
  hole(0, 1.75, 2.7, 2.8)
  glass.push({ x: 0, y: 1.75, z: -0.27, w: 2.7, h: 2.8, id: 30, lit: 1.15, span: 3.4, sill: 0.1 })
  windowGrid(steel, 0, 1.75, 2.7, 2.8, 4, 3, 2)
  const sheet = new ExtrudeGeometry(front, { depth: 0.42, bevelEnabled: false })
  walls.add(sheet, '#ffffff', new Matrix4().makeTranslation(0, 0, -0.42))
  walls.box(-W / 2 + 0.2, top / 2, -D / 2 - 0.2, 0.4, top, D - 0.42, '#ffffff')
  walls.box(W / 2 - 0.2, top / 2, -D / 2 - 0.2, 0.4, top, D - 0.42, '#ffffff')
  walls.box(0, top / 2, -D + 0.2, W, top, 0.4, '#f2e6dc')
  for (const x of [-13.62, -8, -2, 2, 8, 13.62])
    walls.box(x, top / 2 - 0.6, 0.11, 0.76, top - 2, 0.24, '#f4ece6')

  // Stone courses, cornice and its brackets.
  trim.box(0, 0.25, 0.1, W + 0.3, 0.5, 0.5, '#565350')
  trim.box(-W / 2 - 0.02, 0.25, -D / 2, 0.3, 0.5, D, '#565350')
  for (const y of [floorY(2) - 0.02, floorY(3) - 0.02]) trim.box(0, y, 0.14, W + 0.24, 0.26, 0.34, stone)
  trim.box(0, top - 1.5, 0.16, W + 0.24, 0.22, 0.42, stone)
  trim.box(0, top + 0.06, 0.26, W + 0.9, 0.3, 0.95, '#77736d')
  trim.box(-W / 2 - 0.14, top + 0.06, -D / 2, 0.68, 0.3, D + 0.4, '#77736d')
  trim.box(W / 2 + 0.14, top + 0.06, -D / 2, 0.68, 0.3, D + 0.4, '#77736d')
  for (let x = -W / 2 + 0.3; x < W / 2; x += 0.8) trim.box(x, top - 0.2, 0.3, 0.24, 0.26, 0.5, stone)

  // Roof, stair house, vents and the water tower the bird likes.
  trim.box(0, top - 1.1, -D / 2, W - 0.5, 0.2, D - 0.5, '#4b4e53')
  walls.box(0, top + 0.5, -8.4, 4.4, 3, 4.2, '#d9c7ba')
  trim.box(0, top + 2.05, -8.4, 4.8, 0.16, 4.6, '#3a3c40')
  for (const [x, z, h] of [
    [-10, -4, 1.5],
    [-9.2, -4.6, 1.1],
    [-4, -9.5, 1.8],
    [3.6, -3.6, 1.2],
    [12, -10, 1.6],
  ] as const)
    steel.bar(v3(x, top - 1, z), v3(x, top - 1 + h + 0.6, z), 0.16, '#3d444b', 8)
  trim.box(-6.4, top - 0.35, -7.5, 2.6, 1.3, 1.7, '#4b535a')
  trim.box(-6.4, top + 0.34, -7.5, 1.9, 0.1, 1.2, '#22262a')
  const tx = 8.2
  const tz = -7.4
  const deck = top + 2.5
  for (const [sx, sz] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ] as const) {
    steel.bar(
      v3(tx + sx * 1.75, top - 1, tz + sz * 1.75),
      v3(tx + sx * 1.35, deck, tz + sz * 1.35),
      0.11,
      '#2a2f34',
    )
    steel.bar(
      v3(tx + sx * 1.75, top - 0.8, tz + sz * 1.75),
      v3(tx - sx * 1.35, deck, tz + sz * 1.35),
      0.045,
      '#2a2f34',
      5,
    )
    steel.bar(
      v3(tx + sx * 1.75, top - 0.8, tz + sz * 1.75),
      v3(tx + sx * 1.35, deck, tz - sz * 1.35),
      0.045,
      '#2a2f34',
      5,
    )
  }
  trim.box(tx, deck + 0.08, tz, 4.3, 0.18, 4.3, '#3b2f27')
  const r = rng(4)
  for (let i = 0; i < 30; i++) {
    const a = (i / 30) * Math.PI * 2
    const wood = ['#5a4032', '#4d372b', '#654a39', '#45322a'][Math.floor(r() * 4)]!
    trim.box(tx + Math.cos(a) * 1.9, deck + 1.9, tz + Math.sin(a) * 1.9, 0.12, 3.5, 0.42, wood, -a)
  }
  trim.add(
    new CylinderGeometry(1.88, 1.88, 3.4, 30),
    '#3c2b22',
    new Matrix4().makeTranslation(tx, deck + 1.9, tz),
  )
  for (const y of [0.5, 1.5, 2.5, 3.3])
    steel.add(
      new CylinderGeometry(1.99, 1.99, 0.07, 30, 1, true),
      '#1f2327',
      new Matrix4().makeTranslation(tx, deck + y, tz),
    )
  trim.add(new ConeGeometry(2.25, 1.5, 30), '#3a3f45', new Matrix4().makeTranslation(tx, deck + 4.35, tz))
  steel.bar(v3(-12.4, top - 1, -11), v3(-12.4, top + 5.4, -11), 0.05, '#2c3136')
  for (const y of [3.4, 4.2, 5])
    steel.bar(v3(-13.4, top + y, -11), v3(-11.4, top + y, -11), 0.025, '#2c3136', 4)

  // Entrance: canopy, lamps, steps.
  steel.box(0, 3.62, 1.05, 4.9, 0.3, 2.1, '#1b2227')
  steel.box(0, 3.45, 1.05, 4.6, 0.05, 1.9, '#d9c9ae')
  for (const x of [-2.1, 2.1]) steel.bar(v3(x, 3.75, 1.9), v3(x, 6.1, 0), 0.03, '#1b2227', 5)
  trim.box(0, 0.12, 0.9, 3.8, 0.24, 1.7, '#5f5d5a')
  trim.box(0, 0.26, 0.55, 3.4, 0.2, 1.1, '#6a6865')
  for (const x of [-1.75, 1.75]) steel.box(x, 2.5, 0.16, 0.2, 0.5, 0.2, '#14191d')

  // Fire escape across the right-hand bay.
  const fx = bays.C
  const iron = '#171d22'
  for (const n of [2, 3]) {
    const y = floorY(n) + 0.55
    steel.box(fx, y, 0.95, 5.2, 0.07, 1.25, iron)
    for (let x = -2.5; x <= 2.5; x += 0.25) steel.box(fx + x, y + 0.55, 1.55, 0.03, 1.05, 0.03, iron)
    for (const z of [0.35, 0.65, 0.95, 1.25])
      for (const s of [-2.58, 2.58]) steel.box(fx + s, y + 0.55, z, 0.03, 1.05, 0.03, iron)
    steel.box(fx, y + 1.08, 1.55, 5.2, 0.05, 0.06, iron)
    for (const s of [-2.58, 2.58]) steel.box(fx + s, y + 1.08, 0.95, 0.05, 0.05, 1.25, iron)
    for (const s of [-2.3, 2.3]) steel.bar(v3(fx + s, y, 1.5), v3(fx + s, y - 1.1, 0), 0.04, iron, 5)
  }
  const a = v3(fx - 1.9, floorY(2) + 0.55, 1.2)
  const b = v3(fx + 1.7, floorY(3) + 0.55, 1.2)
  for (const dz of [-0.3, 0.3]) steel.bar(a.clone().setZ(1.2 + dz), b.clone().setZ(1.2 + dz), 0.05, iron, 5)
  for (let i = 1; i < 16; i++) {
    const p = a.clone().lerp(b, i / 16)
    steel.box(p.x, p.y, p.z, 0.3, 0.03, 0.6, iron)
  }
  for (const dx of [-0.25, 0.25])
    steel.bar(v3(fx + 2.2 + dx, 1.9, 1.6), v3(fx + 2.2 + dx, floorY(2) + 0.55, 1.6), 0.03, iron, 5)
  for (let y = 2.1; y < floorY(2) + 0.5; y += 0.32) steel.box(fx + 2.2, y, 1.6, 0.5, 0.03, 0.03, iron)

  // Left wall, the one that looks at the harbour: small windows and the old painted sign.
  const side = -W / 2
  for (const n of [1, 2, 3]) {
    const y = floorY(n) + 2.25
    glass.push({ x: side - 0.012, y, z: -10.4, w: 1.5, h: 2.1, id: [0, 4, 8][n - 1]!, side: true })
    trim.box(side - 0.04, y - 1.14, -10.4, 0.22, 0.16, 1.9, stone)
    trim.box(side - 0.02, y + 1.18, -10.4, 0.12, 0.26, 2, stone)
    for (const z of [-0.75, 0, 0.75]) steel.box(side - 0.03, y, -10.4 + z, 0.06, 2.1, 0.06, '#10161c')
    for (const dy of [-1.05, 0, 1.05]) steel.box(side - 0.03, y + dy, -10.4, 0.06, 0.06, 1.5, '#10161c')
  }
  steel.bar(v3(side - 0.1, 0.4, -0.5), v3(side - 0.1, top - 0.2, -0.5), 0.07, '#2a3036', 8)

  const wallMesh = new Mesh(walls.build(), brick('brick'))
  const trimMesh = new Mesh(
    trim.build(),
    matte(
      { vertexColors: true },
      {
        name: 'trim',
        color: 'diffuseColor.rgb*=.82+.34*fbm(vW.xy*1.7+vW.z*1.3);',
      },
    ),
  )
  const steelMesh = new Mesh(steel.build(), matte({ vertexColors: true }))
  for (const m of [wallMesh, trimMesh, steelMesh]) {
    m.castShadow = true
    m.receiveShadow = true
  }
  group.add(wallMesh, trimMesh, steelMesh)

  group.add(createGlass(glass))

  // Hand-painted letters, worn through to the brick.
  const faded = (map: CanvasTexture, strength: number, name: string) =>
    matte(
      {
        map,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        side: DoubleSide,
      },
      {
        name,
        color: `vec2 sp=vW.xy+vW.zz; float wear=smoothstep(.3,.62,fbm(sp*1.9)+.32*vnoise(sp*vec2(4.,.7))); diffuseColor.a*=mix(.34,${strength.toFixed(2)},wear);`,
      },
    )
  const name = paint(2048, 128, (c) => {
    c.fillStyle = '#efe6d4'
    c.font = `800 104px ${face}`
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.letterSpacing = '40px'
    c.fillText('HARBORVIEW LOFTS', 1044, 68)
  })
  const nameSign = new Mesh(new PlaneGeometry(17.6, 1.1), faded(name, 0.92, 'paint'))
  nameSign.position.set(0, top - 0.86, 0.015)
  const mural = paint(1024, 1024, (c) => {
    c.fillStyle = '#e9dfca'
    c.save()
    c.translate(190, 150)
    c.scale(10.8, 10.8)
    c.fill(new Path2D(bird))
    c.restore()
    c.font = `800 128px ${face}`
    c.textAlign = 'center'
    c.fillText('Nightjar', 512, 792)
    c.font = `600 62px ${face}`
    c.fillText('answers all night', 512, 884)
  })
  const muralSign = new Mesh(new PlaneGeometry(7.6, 7.6), faded(mural, 0.8, 'paint-side'))
  muralSign.rotation.y = -Math.PI / 2
  muralSign.position.set(side - 0.02, 8.1, -4.9)
  nameSign.receiveShadow = true
  muralSign.receiveShadow = true
  const number = paint(512, 192, (c) => {
    c.fillStyle = '#ffd9a0'
    c.font = `700 168px ${face}`
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillText('214', 256, 104)
  })
  const house = new Mesh(
    new PlaneGeometry(1.5, 0.56),
    matte(
      { map: number, transparent: true },
      { name: 'number', glow: 'totalEmissiveRadiance+=diffuseColor.rgb*(.15+1.5*uAir.z);' },
    ),
  )
  house.position.set(0, 4.06, 2.02)
  steelMesh.geometry.computeBoundingSphere()
  group.add(nameSign, muralSign, house)

  return {
    group,
    /** Top of the water tower, where the bird waits. */
    perch: v3(tx, deck + 5.15, tz),
  }
}
