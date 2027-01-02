import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  type Object3D,
  OctahedronGeometry,
  PlaneGeometry,
  Points,
  Quaternion,
  ShaderMaterial,
  type Texture,
  type Vector3,
} from 'three'
import { Batch, rng, v3 } from './kit.ts'
import { airGLSL, matte, noiseGLSL, shared } from './look.ts'

// Streets run every 64 m (north-south) and 44 m (east-west). Pine Street passes the building at z = 8.5.
export const pitch = { x: 64, z: 44 }
export const roadX = (k: number) => 32 + pitch.x * k
export const roadZ = (j: number) => 8.5 - pitch.z * j
// The building stands on a point: harbour in front of it and to its left, the city behind and to the right.
export const shore = { x: -25, z: 19.5 }
export const isLand = (x: number, z: number) => z < shore.z && x > shore.x

const lampGLSL = /* glsl */ `
// Pools of light under the street lamps, which stand every 32 m on alternating sides.
float lampPool(vec2 p){
  float glow=0.;
  vec2 a=vec2(mod(p.x-32.+16.,32.)-16.,p.y-(8.5-44.*floor((8.5-p.y)/44.+.5)));
  float s=mod(floor((p.x-32.+16.)/32.),2.)*2.-1.; a.y-=s*5.2; glow+=1./(1.+dot(a,a)*.045)*smoothstep(15.5,2.,length(a));
  if(p.x<0.) return glow;
  vec2 b=vec2(p.x-(32.+64.*floor((p.x-32.)/64.+.5)),mod(p.y-8.5+22.+11.,22.)-11.);
  float s2=mod(floor((p.y-8.5+33.)/22.),2.)*2.-1.; b.x-=s2*5.2; glow+=1./(1.+dot(b,b)*.045)*smoothstep(13.,2.,length(b));
  return glow;
}
`

export type Mirror = { uMirror: { value: Texture | null }; uMirrorOn: { value: number } }

/** Streets, pavements and yards in one shader, wet at night. */
export function createGround(mirror: Mirror) {
  const g = new PlaneGeometry(1, 1)
  g.rotateX(-Math.PI / 2)
  const material = matte(
    { color: '#ffffff' },
    {
      name: 'ground',
      uniforms: mirror,
      pars: `${lampGLSL} uniform sampler2D uMirror; uniform float uMirrorOn; float gWet;`,
      color: /* glsl */ `
        vec2 p=vW.xz; float aa=max(fwidth(p.x),fwidth(p.y));
        if(p.y>19.5||p.x<-25.) discard;
        float rx=p.x<0.?99.:p.x-(32.+64.*floor((p.x-32.)/64.+.5)), rz=p.y-(8.5-44.*floor((8.5-p.y)/44.+.5));
        float dx=abs(rx), dz=abs(rz);
        float road=max(1.-smoothstep(4.2-aa,4.2+aa,dx),1.-smoothstep(4.2-aa,4.2+aa,dz));
        float curb=max(1.-smoothstep(4.5-aa,4.5+aa,dx),1.-smoothstep(4.5-aa,4.5+aa,dz))-road;
        float walk=max(1.-smoothstep(7.2-aa,7.2+aa,dx),1.-smoothstep(7.2-aa,7.2+aa,dz));
        if(p.y>13.||p.x<-18.) walk=1.; if(p.x<-20.5) { road=0.; curb=0.; }
        float n=fbm(p*.33), fine=vnoise(p*7.)*.6+vnoise(p*19.)*.4;
        vec3 asphalt=vec3(.052,.056,.062)*(.72+.55*n)*(.86+.28*mix(.5,fine,1.-smoothstep(.02,.3,aa)));
        vec2 slab=fract(p/vec2(1.5,1.5)); float joint=1.-smoothstep(.0,.02+aa*.6,min(min(slab.x,1.-slab.x),min(slab.y,1.-slab.y)));
        vec3 paving=vec3(.17,.165,.155)*(.72+.5*n)*(1.-.38*joint*(1.-smoothstep(.1,.5,aa)))*(.92+.16*hash2(floor(p/1.5)));
        vec3 yard=mix(vec3(.055,.062,.045),vec3(.09,.085,.078),smoothstep(.35,.6,n));
        vec3 c=mix(yard,paving,walk);
        c=mix(c,vec3(.24,.235,.22),curb); c=mix(c,asphalt,road);
        // Lane paint and crossings.
        bool ew=dz<4.2, ns=dx<4.2; float junction=(ew&&dx<8.)||(ns&&dz<8.)?1.:0.;
        float dash=ew?step(.45,fract(p.x/5.))*(1.-smoothstep(.06,.06+aa,abs(rz))):ns?step(.45,fract(p.y/5.))*(1.-smoothstep(.06,.06+aa,abs(rx))):0.;
        float zebra=0.;
        if(ew&&dx>4.9&&dx<7.1) zebra=smoothstep(.0,.05,abs(fract(p.y/1.1)-.5)-.25);
        if(ns&&dz>4.9&&dz<7.1) zebra=smoothstep(.0,.05,abs(fract(p.x/1.1)-.5)-.25);
        float worn=smoothstep(.25,.6,vnoise(p*2.3)+.25);
        c=mix(c,vec3(.42,.41,.37),max(dash*(1.-junction),zebra)*.75*worn*(1.-smoothstep(.6,2.2,aa)));
        float puddle=smoothstep(.5,.62,fbm(p*.19+11.))*(road+walk*.35);
        gWet=clamp((road*.55+walk*.3+puddle*.6)*(.25+.75*uRain),0.,1.);
        c*=1.-.35*gWet; diffuseColor.rgb=c;`,
      glow: `totalEmissiveRadiance+=diffuseColor.rgb*vec3(1.,.5,.19)*lampPool(vW.xz)*3.4*uAir.z;`,
      final: /* glsl */ `
        vec3 gv=normalize(vW-cameraPosition); float gf=.05+.95*pow(1.-max(-gv.y,0.),4.);
        vec2 suv=gl_FragCoord.xy/uRes; suv.y=1.-suv.y; vec3 mir=vec3(0.);
        if(uMirrorOn>.5){
          float spread=.014+.05*(1.-gWet); vec2 wob=(vec2(vnoise(vW.xz*3.1),vnoise(vW.xz*3.1+9.))-.5)*.012;
          for(int i=0;i<7;i++){ float k=(float(i)+hash2(gl_FragCoord.xy+float(i)))/7.-.5; mir+=texture2D(uMirror,suv+wob+vec2(k*.006,k*spread*2.)).rgb; }
          mir/=7.;
        } else mir=heaven(reflect(gv,vec3(0.,1.,0.)));
        outgoingLight=mix(outgoingLight,mir,clamp(gf*gWet*1.5,0.,.92));`,
    },
  )
  const mesh = new Mesh(g, material)
  mesh.scale.set(1500, 1, 1100)
  mesh.position.set(300, 0, -400)
  mesh.receiveShadow = true
  return mesh
}

/** Harbour water with long broken reflections. */
export function createWater(mirror: Mirror) {
  const g = new PlaneGeometry(1, 1)
  g.rotateX(-Math.PI / 2)
  const m = new ShaderMaterial({
    uniforms: { ...shared, ...mirror },
    vertexShader: `varying vec3 vW; void main(){ vW=(modelMatrix*vec4(position,1.)).xyz; gl_Position=projectionMatrix*viewMatrix*vec4(vW,1.); }`,
    fragmentShader: /* glsl */ `
      varying vec3 vW; uniform sampler2D uMirror; uniform float uMirrorOn; ${airGLSL} ${noiseGLSL}
      float waves(vec2 p){ float t=uTime; return vnoise(p*vec2(.34,.8)+vec2(t*.22,t*.16))*.55+vnoise(p*vec2(.9,2.1)-vec2(t*.34,t*-.2))*.3+vnoise(p*vec2(2.6,5.4)+vec2(t*.5,0.))*.15; }
      void main(){
        vec3 d=vW-cameraPosition; float l=length(d); vec3 v=d/l;
        vec2 p=vW.xz; float e=.05+l*.0015; float h=waves(p); float calm=1./(1.+l*.012);
        vec2 s=vec2(waves(p+vec2(e,0.))-h,waves(p+vec2(0.,e))-h)/e*mix(.05,.16,calm);
        // Rings where the rain lands, only close enough to see.
        if(uRain>.01&&l<48.){ vec2 c=floor(p*1.6); vec2 f=fract(p*1.6)-.5; float ph=fract(uTime*.9+hash2(c)*7.); vec2 o=(vec2(hash2(c+1.),hash2(c+2.))-.5)*.5; float r=length(f-o);
          s+=normalize(f-o+1e-4)*sin((r-ph*.45)*60.)*smoothstep(.06,.0,abs(r-ph*.45))*(1.-ph)*.07*uRain*smoothstep(48.,16.,l); }
        vec3 n=normalize(vec3(-s.x,1.,-s.y)); vec3 r=reflect(v,n); r.y=abs(r.y);
        float fr=.02+.98*pow(1.-max(dot(-v,n),0.),5.); fr*=mix(.3,1.,smoothstep(18.,95.,l));
        vec3 refl;
        if(uMirrorOn>.5){ vec2 suv=gl_FragCoord.xy/uRes; suv.y=1.-suv.y; refl=vec3(0.);
          for(int i=0;i<5;i++){ float k=(float(i)+hash2(gl_FragCoord.xy+float(i)))/5.-.5; refl+=texture2D(uMirror,suv+vec2(s.x*.13,s.y*.34+k*.022)).rgb; } refl/=5.; }
        else refl=heaven(r);
        vec3 md=normalize(vec3(-.79,.2,-.58));
        float glint=pow(max(dot(r,md),0.),260.)*.9*uAir.w;
        vec3 c=mix(uWater,refl,clamp(fr*1.1+.03,0.,1.))+vec3(.75,.85,1.)*glint+uSunColor*pow(max(dot(r,uSunDir),0.),260.)*2.4;
        // Aerial views read the harbour as a dark sheet with a little texture.
        c+=(h-.5)*.02*(1.-calm);
        gl_FragColor=vec4(fogged(c,vW),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb+=grain(gl_FragCoord.xy+fract(uTime));
      }`,
  })
  const mesh = new Mesh(g, m)
  mesh.scale.set(2400, 1, 2000)
  mesh.position.set(-200, -1.7, -300)
  return mesh
}

const windowsGLSL = /* glsl */ `
  vec2 wp=abs(vN.x)>.5?vec2(vW.z,vW.y):vec2(vW.x,vW.y);
  float top=step(.5,vN.y); vec2 cell=vec2(3.1,3.3)+vec2(vSeed.y*1.3,vSeed.z*.5); vec2 g=(wp+vSeed.xy*50.)/cell; vec2 gid=floor(g), gf=fract(g);
  float fw=max(fwidth(g.x),fwidth(g.y)); float sharp=1.-smoothstep(.25,.9,fw);
  vec2 half1=vec2(.22+.16*vSeed.z,.24+.1*vSeed.x); vec2 dw=abs(gf-.5)-half1; float win=(1.-smoothstep(-.02,.03+fw,max(dw.x,dw.y)))*(1.-top)*step(1.2,vW.y);
  float r1=hash2(gid+vSeed.xy*91.+floor(vN.xz+2.)*13.), r2=hash2(gid*1.7+vSeed.yz*57.);
  float lit=step(1.-vSeed.w,r1);
`

/** A few hundred buildings in one draw call. Most of the city is asleep, so few windows are lit. */
export function createCity(homes: readonly { x: number; z: number }[]) {
  const r = rng(214)
  const m = new Matrix4()
  const q = new Quaternion()
  const mats: Matrix4[] = []
  const seeds: number[] = []
  const tints: number[] = []
  const palette = ['#4a3d38', '#5a4a42', '#3d444d', '#544f4c', '#66574a', '#3a3f46', '#5e4238', '#49525a']
  const tint = new Color()
  const put = (x: number, z: number, w: number, h: number, d: number, lit: number) => {
    mats.push(m.compose(v3(x, 0, z), q, v3(w, h, d)).clone())
    seeds.push(r(), r(), r(), lit)
    tint.set(palette[Math.floor(r() * palette.length)]!)
    tints.push(tint.r, tint.g, tint.b)
  }
  for (let j = 0; j < 13; j++)
    for (let k = 0; k < 11; k++) {
      const x0 = Math.max(roadX(k - 1) + 7.4, -16)
      const z1 = roadZ(j) - 7.4
      const bw = roadX(k) - 7.4 - x0
      const bd = pitch.z - 14.8
      const cx = x0 + bw / 2
      const cz = z1 - bd / 2
      if (k === 0 && j === 0) continue
      if (homes.some((h) => Math.abs(h.x - cx) < 31 && Math.abs(h.z - cz) < 21)) continue
      // Towers gather downtown, a few blocks north-east.
      const core = Math.exp(-(((cx - 290) / 120) ** 2) - ((cz + 330) / 130) ** 2)
      const rim = Math.min(1, Math.max(0, (j - 1) / 4))
      const cols = core > 0.25 ? 2 : 2 + Math.floor(r() * 3)
      const rows = core > 0.25 ? 1 : 1 + Math.floor(r() * 1.7)
      for (let a = 0; a < cols; a++)
        for (let b = 0; b < rows; b++) {
          const w = bw / cols
          const d = bd / rows
          const h = (5 + r() * 7 + rim * r() * 8 + core * (26 + r() * 74)) * (k === 1 && j === 0 ? 0.8 : 1)
          const gw = w - 0.3 - r() * (w * 0.14)
          const gd = d - 0.6 - r() * (d * 0.22)
          const x = x0 + w * (a + 0.5)
          const z = z1 - d * (b + 0.5) + (r() - 0.5) * 1.5
          const lit = 0.035 + r() * 0.1 + core * 0.16
          put(x, z, gw, h, gd, lit)
          if (r() < 0.5)
            put(
              x + (r() - 0.5) * gw * 0.4,
              z + (r() - 0.5) * gd * 0.3,
              gw * 0.24,
              h + 1.4 + r() * 2.4,
              gd * 0.24,
              0,
            )
        }
    }
  // The far shore, seen across the water from the front of the building.
  for (let i = 0; i < 120; i++) {
    const t = r()
    const x = -640 + t * 560 + r() * 20
    const z = -160 - t * 330 - r() * 90
    const peak = Math.exp(-(((t - 0.36) / 0.15) ** 2))
    put(x, z, 12 + r() * 22, 8 + r() * 18 + peak * (22 + r() * 48), 14 + r() * 16, 0.1 + r() * 0.16)
  }
  const box = new BoxGeometry(1, 1, 1)
  box.translate(0, 0.5, 0)
  const material = matte(
    { color: '#ffffff' },
    {
      name: 'city',
      vertexPars: 'attribute vec4 aSeed; attribute vec3 aTint; varying vec4 vSeed; varying vec3 vTint;',
      vertex: 'vSeed=aSeed; vTint=aTint;',
      pars: `varying vec4 vSeed; varying vec3 vTint;`,
      color: /* glsl */ `${windowsGLSL}
        vec3 c=vTint*(.72+.4*vnoise(wp*.23+vSeed.xy*9.))*mix(.5,1.,smoothstep(0.,7.,vW.y));
        vec2 rg=vW.xz; float gravel=vnoise(rg*1.7)*.5+vnoise(rg*.21+vSeed.xy*30.)*.5;
        c=mix(c,mix(vec3(.10,.105,.115),vec3(.24,.235,.23),vSeed.x)*(.6+.7*gravel)*mix(1.7,1.,uAir.w),top);
        c=mix(c,mix(vec3(.025,.032,.045),vec3(.10,.135,.17)*(.8+.5*r1),1.-uAir.w),win*mix(.55,1.,sharp));
        diffuseColor.rgb=c;`,
      glow: /* glsl */ `
        vec3 lampc=mix(vec3(1.,.5,.2),mix(vec3(1.,.66,.36),vec3(.55,.72,1.),step(.9,r2)),step(.55,r2));
        float on=mix(vSeed.w*1.1,lit,sharp)*win;
        totalEmissiveRadiance+=lampc*on*(.2+.75*r2*r2)*mix(.16,1.,uAir.w);
        totalEmissiveRadiance+=diffuseColor.rgb*vec3(1.,.55,.24)*exp(-vW.y*.2)*(1.-top)*.85*uAir.z;`,
    },
  )
  const mesh = new InstancedMesh(box, material, mats.length)
  for (const [i, mat] of mats.entries()) mesh.setMatrixAt(i, mat)
  box.setAttribute('aSeed', new InstancedBufferAttribute(new Float32Array(seeds), 4))
  box.setAttribute('aTint', new InstancedBufferAttribute(new Float32Array(tints), 3))
  mesh.castShadow = true
  mesh.receiveShadow = true
  mesh.frustumCulled = false
  return mesh
}

/** Soft round lights drawn as points: street lamps, far windows, harbour lights. */
export function createLights(list: { at: Vector3; color: string; size: number; always?: boolean }[]) {
  const g = new BufferGeometry()
  const c = new Color()
  g.setAttribute('position', new BufferAttribute(new Float32Array(list.flatMap((l) => l.at.toArray())), 3))
  g.setAttribute(
    'aColor',
    new BufferAttribute(new Float32Array(list.flatMap((l) => c.set(l.color).toArray())), 3),
  )
  g.setAttribute(
    'aSize',
    new BufferAttribute(new Float32Array(list.flatMap((l) => [l.size, l.always ? 1 : 0])), 2),
  )
  const m = new ShaderMaterial({
    uniforms: shared,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute vec3 aColor; attribute vec2 aSize; varying vec3 vC; varying float vCore; ${airGLSL}
      void main(){
        vec4 mv=viewMatrix*modelMatrix*vec4(position,1.); float d=-mv.z;
        float px=aSize.x*projectionMatrix[1][1]*uRes.y*.5/max(d,.1);
        gl_PointSize=clamp(px,2.,uRes.y*.5); float small=min(1.,px/2.);
        float air=exp(-uAir.x*.55*d);
        // Seen along the street, far lamps line up into one bar of light. Thin them out.
        vec3 w=(modelMatrix*vec4(position,1.)).xyz-cameraPosition;
        air*=mix(1.,.1+.9*smoothstep(0.,.14,abs(w.y)/d),smoothstep(50.,140.,d)*(1.-aSize.y));
        vC=aColor*air*mix(small*small,1.,.35)*mix(uAir.z,uAir.w,aSize.y); vCore=clamp(4./gl_PointSize,.02,1.);
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vC; varying float vCore;
      void main(){ float r=length(gl_PointCoord-.5)*2.; float halo=pow(max(1.-r,0.),2.6); float core=smoothstep(.12+vCore,.0,r);
        gl_FragColor=vec4(vC*(halo*.42+core*1.25),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  const p = new Points(g, m)
  p.frustumCulled = false
  p.renderOrder = 5
  return p
}

function lampPost(b: Batch, x: number, z: number, toward: number, axis: 'x' | 'z') {
  const iron = '#1a2127'
  b.bar(v3(x, 0, z), v3(x, 6.1, z), 0.085, iron, 8, 0.055)
  b.bar(v3(x, 0, z), v3(x, 0.9, z), 0.15, iron, 8, 0.11)
  const ax = axis === 'x' ? toward * 1.5 : 0
  const az = axis === 'z' ? toward * 1.5 : 0
  b.bar(v3(x, 6.0, z), v3(x + ax, 6.45, z + az), 0.045, iron, 6)
  b.box(x + ax * 1.12, 6.4, z + az * 1.12, axis === 'x' ? 0.72 : 0.3, 0.12, axis === 'x' ? 0.3 : 0.72, iron)
  return v3(x + ax * 1.12, 6.28, z + az * 1.12)
}

// Cross-sections along a vehicle, tail to nose: x, sill height, belt height, roof height, half width, half roof width.
type Rib = readonly [number, number, number, number, number, number]
const sedan: Rib[] = [
  [-2.24, 0.46, 0.76, 0.8, 0.7, 0.6],
  [-2.14, 0.34, 0.86, 0.91, 0.82, 0.7],
  [-1.72, 0.29, 0.91, 0.98, 0.88, 0.73],
  [-1.36, 0.29, 0.92, 1.03, 0.9, 0.7],
  [-0.72, 0.29, 0.92, 1.4, 0.9, 0.58],
  [-0.1, 0.29, 0.92, 1.45, 0.9, 0.58],
  [0.36, 0.29, 0.91, 1.39, 0.9, 0.57],
  [1.08, 0.29, 0.89, 0.99, 0.89, 0.7],
  [1.6, 0.29, 0.84, 0.91, 0.87, 0.7],
  [2.06, 0.32, 0.74, 0.79, 0.81, 0.64],
  [2.24, 0.44, 0.6, 0.64, 0.7, 0.56],
]
const van: Rib[] = [
  [-2.7, 0.52, 1.3, 2.24, 0.88, 0.8],
  [-2.6, 0.38, 1.3, 2.38, 0.97, 0.87],
  [-1.9, 0.33, 1.3, 2.43, 1, 0.88],
  [0.52, 0.33, 1.3, 2.43, 1, 0.88],
  [0.56, 0.33, 1.3, 2.43, 1, 0.88],
  [1.16, 0.33, 1.28, 2.33, 1, 0.84],
  [1.98, 0.33, 1.2, 1.42, 0.97, 0.84],
  [2.3, 0.34, 1.06, 1.14, 0.94, 0.8],
  [2.62, 0.4, 0.9, 0.96, 0.87, 0.72],
  [2.7, 0.52, 0.76, 0.82, 0.78, 0.64],
]

/** A car or van lofted through its ribs, with glass, wheels and lamps. Faces +x. */
export function vehicle(b: Batch, lamps: Batch, paint: string, at: Matrix4, kind: 'car' | 'van' = 'car') {
  const ribs = kind === 'van' ? van : sedan
  const ring = (r: Rib) => {
    const [x, sill, belt, roof, w, wr] = r
    const half = [
      [0, sill],
      [w * 0.84, sill],
      [w * 0.97, sill + 0.1],
      [w, (sill + belt) / 2],
      [w * 0.985, belt],
      [wr, roof - 0.05],
      [wr * 0.82, roof],
      [0, roof + 0.015],
    ] as const
    return [
      ...half,
      ...half
        .slice(1, -1)
        .reverse()
        .map(([z, y]) => [-z, y] as const),
    ].map(([z, y]) => v3(x, y, z))
  }
  const rings = ribs.map(ring)
  const n = rings[0]!.length
  const g = new BufferGeometry()
  const index: number[] = []
  const glassy: boolean[] = []
  for (let i = 0; i < rings.length - 1; i++)
    for (let j = 0; j < n; j++) {
      const a = i * n + j
      const c = i * n + ((j + 1) % n)
      index.push(a, c + n, c, a, a + n, c + n)
      const tall = (k: number) => ribs[k]![3] - ribs[k]![2]
      const side = j === 4 || j === n - 5
      const upper = j >= 5 && j < n - 5
      const step = Math.abs(ribs[i]![3] - ribs[i + 1]![3])
      const open = kind === 'van' ? i >= 4 && i < 6 : i >= 3 && i < 7
      glassy.push((side && open && Math.max(tall(i), tall(i + 1)) > 0.3) || (upper && step > 0.3))
    }
  for (const [ends, flip] of [
    [0, false],
    [(rings.length - 1) * n, true],
  ] as const)
    for (let j = 1; j < n - 1; j++) {
      index.push(...(flip ? [ends, ends + j + 1, ends + j] : [ends, ends + j, ends + j + 1]))
    }
  g.setAttribute(
    'position',
    new BufferAttribute(new Float32Array(rings.flat().flatMap((p) => p.toArray())), 3),
  )
  g.setIndex(index)
  g.computeVertexNormals()
  const flat = g.toNonIndexed()
  const pick = (want: boolean) => {
    const pos: number[] = []
    const nor: number[] = []
    const P = flat.attributes.position!.array
    const N = flat.attributes.normal!.array
    for (let t = 0; t < index.length / 3; t++) {
      if ((glassy[Math.floor(t / 2)] ?? false) !== want) continue
      for (let k = t * 9; k < t * 9 + 9; k++) {
        pos.push(P[k]!)
        nor.push(N[k]!)
      }
    }
    const part = new BufferGeometry()
    part.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
    part.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3))
    return part
  }
  b.add(pick(false), paint, at)
  b.add(pick(true), '#0a0f14', at)
  // Painted pillars between the side glass and the screens, and between a car's doors.
  const pillar = (p: Vector3, q: Vector3) =>
    b.bar(p.clone().applyMatrix4(at), q.clone().applyMatrix4(at), 0.035, paint, 6)
  for (const [belt, top] of [
    [4, 5],
    [n - 4, n - 5],
  ] as const) {
    for (let i = 0; i < rings.length - 1; i++)
      if (Math.abs(ribs[i]![3] - ribs[i + 1]![3]) > 0.3) pillar(rings[i]![top]!, rings[i + 1]![top]!)
    if (kind === 'car') pillar(rings[5]![belt]!, rings[5]![top]!)
  }
  const put = (into: Batch, geo: BufferGeometry, color: string, m: Matrix4) =>
    into.add(geo, color, m.premultiply(at))
  const first = ribs[0]!
  const last = ribs.at(-1)!
  const wide = ribs[Math.floor(ribs.length / 2)]![4]
  const wheel = kind === 'van' ? 0.36 : 0.33
  for (const x of [first[0] + 0.88, last[0] - 0.86])
    for (const s of [-1, 1]) {
      // The wheel arch: a dark half disc just proud of the body.
      put(
        b,
        new CylinderGeometry(wheel + 0.07, wheel + 0.07, 0.2, 20, 1, false, Math.PI / 2, Math.PI),
        '#030405',
        new Matrix4().makeRotationX(Math.PI / 2).setPosition(x, wheel, s * (wide - 0.09)),
      )
      put(
        b,
        new CylinderGeometry(wheel, wheel, 0.22, 20),
        '#08090b',
        new Matrix4().makeRotationX(Math.PI / 2).setPosition(x, wheel, s * (wide - 0.08)),
      )
      put(
        b,
        new CylinderGeometry(wheel * 0.58, wheel * 0.58, 0.235, 12),
        '#6f757a',
        new Matrix4().makeRotationX(Math.PI / 2).setPosition(x, wheel, s * (wide - 0.08)),
      )
    }
  for (const s of [-1, 1]) {
    put(
      lamps,
      new BoxGeometry(0.16, 0.13, 0.3),
      '#fff1d2',
      new Matrix4().makeTranslation(last[0] - 0.055, last[2] - 0.02, s * (last[4] - 0.14)),
    )
    put(
      lamps,
      new BoxGeometry(0.1, kind === 'van' ? 0.34 : 0.13, 0.22),
      '#7c110c',
      new Matrix4().makeTranslation(first[0] + 0.02, first[2] - 0.08, s * (first[4] - 0.13)),
    )
  }
}

/** Painted metal: matte colour plus a little of the sky. */
export const paintwork = () =>
  matte(
    { vertexColors: true },
    {
      name: 'paintwork',
      final: `vec3 cv=normalize(vW-cameraPosition); vec3 cn=normalize(vN); vec3 cr=reflect(cv,cn); float cf=.06+.7*pow(1.-max(dot(-cv,cn),0.),4.); outgoingLight+=heaven(vec3(cr.x,max(cr.y,0.),cr.z))*cf*smoothstep(-.12,.2,cr.y); float cs=pow(max(dot(cr,normalize(vec3(-.3,.5,.3))),0.),40.); outgoingLight+=vec3(1.,.6,.3)*cs*.35*uAir.z;`,
    },
  )

/** Everything within walking distance of the front door. */
export function createFrontage(homes: readonly { x: number; z: number }[]) {
  const group = new Group()
  const iron = new Batch()
  const stone = new Batch()
  const cars = new Batch()
  const lamps = new Batch()
  const lights: { at: Vector3; color: string; size: number; always?: boolean }[] = []
  const sodium = '#ff9440'
  const posts: Vector3[] = []
  for (const [x, side] of [
    [-16, 1],
    [20.5, -1],
    [48, 1],
  ] as const) {
    const z = side > 0 ? 13.6 : 3.3
    const at = lampPost(iron, x, z, side > 0 ? -1 : 1, 'z')
    posts.push(at)
    lights.push({ at, color: sodium, size: 9 })
  }
  // Lamps along every other street are only ever seen from above, so a point is enough.
  for (let j = 0; j < 12; j++)
    for (let x = 0; x < 660; x += 32) {
      const z = roadZ(j)
      const s = (((Math.round((x - 32) / 32) % 2) + 2) % 2) * 2 - 1
      if (j > 0 || x > 60) lights.push({ at: v3(x, 6.2, z + s * 4.4), color: sodium, size: 5.4 })
    }
  for (let k = 0; k < 10; k++)
    for (let j = 0; j < 22; j++) {
      const z = 8.5 - 22 * j - 11
      const s = (j % 2) * 2 - 1
      lights.push({ at: v3(roadX(k) + s * 4.4, 6.2, z), color: sodium, size: 5.4 })
    }
  for (const h of homes) {
    const at = lampPost(iron, h.x - 9, h.z + 20.2, 1, 'z')
    lights.push({ at, color: sodium, size: 8 })
  }

  // Kerbs, sea wall, railings and bollards.
  stone.box(2.4, 0.07, 1.9, 45, 0.14, 4.6, '#6b6862')
  stone.box(320, 0.07, 16.2, 690, 0.14, 6.4, '#625f59')
  stone.box(-22.8, 0.07, -250, 4.4, 0.14, 540, '#625f59')
  for (let y = 0; y < 3; y++) {
    const tone = ['#4e4c47', '#57554f', '#5f5c56'][y]!
    stone.box(320, -1.55 + y * 0.62, 19.5 + 0.12 - y * 0.05, 690.6, 0.58, 0.5, tone)
    stone.box(-25 - 0.12 + y * 0.05, -1.55 + y * 0.62, -250, 0.5, 0.58, 539.6, tone)
  }
  stone.box(320, 0.2, 19.45, 691, 0.16, 0.8, '#77736b')
  stone.box(-25, 0.2, -250, 0.8, 0.16, 539.8, '#77736b')
  const rail = (a: Vector3, b: Vector3, gap: number) => {
    const n = Math.round(a.distanceTo(b) / gap)
    for (let i = 0; i <= n; i++) {
      const p = a.clone().lerp(b, i / n)
      iron.bar(p, p.clone().setY(1.28), 0.04, '#1d242a', 5)
    }
    for (const y of [0.5, 0.86, 1.28])
      iron.bar(a.clone().setY(y), b.clone().setY(y), y > 1 ? 0.05 : 0.02, '#1d242a', 5)
  }
  rail(v3(-24.9, 0.2, 19.3), v3(78, 0.2, 19.3), 2.1)
  rail(v3(-24.9, 0.2, 19.3), v3(-24.9, 0.2, -60), 2.1)
  for (let x = -20; x < 60; x += 8) {
    iron.bar(v3(x, 0.14, 20), v3(x, 0.62, 20), 0.17, '#12171b', 10, 0.13)
    iron.bar(v3(x, 0.6, 20), v3(x, 0.72, 20), 0.22, '#12171b', 10)
  }
  // Bench, hydrant and post box.
  for (const x of [-9, 6]) {
    for (const d of [-0.12, 0.06, 0.24]) stone.box(x, 0.55, 15.6 + d, 1.9, 0.05, 0.13, '#5b4331')
    for (const d of [0.72, 0.9]) stone.box(x, d, 15.95, 1.9, 0.12, 0.05, '#5b4331')
    for (const s of [-0.75, 0.75]) iron.box(x + s, 0.35, 15.75, 0.06, 0.5, 0.5, '#1d242a')
  }
  iron.bar(v3(-3.9, 0.14, 3.2), v3(-3.9, 0.78, 3.2), 0.13, '#8d2c22', 10)
  iron.bar(v3(-4.13, 0.58, 3.2), v3(-3.67, 0.58, 3.2), 0.06, '#8d2c22', 8)
  iron.box(9.4, 0.8, 2.9, 0.55, 1.2, 0.5, '#21405f')

  const spot = (x: number, z: number, turn: number) => new Matrix4().makeRotationY(turn).setPosition(x, 0, z)
  vehicle(cars, lamps, '#2f4250', spot(-10.9, 5.5, Math.PI))
  vehicle(cars, lamps, '#4b2a26', spot(10.9, 5.5, Math.PI))
  vehicle(cars, lamps, '#62676a', spot(16.6, 5.5, Math.PI))

  const mat = matte({ vertexColors: true })
  const add = (b: Batch, m = mat) => {
    const mesh = new Mesh(b.build(), m)
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
    return mesh
  }
  add(iron)
  add(
    stone,
    matte({ vertexColors: true }, { name: 'stone', color: 'diffuseColor.rgb*=.74+.5*fbm(vW.xz*.9+vW.y);' }),
  )
  add(cars, paintwork())
  add(lamps)

  // Street trees: dark branches with small clustered leaves.
  const trunk = new Batch()
  const leaf = new OctahedronGeometry(1, 0)
  const r = rng(77)
  const leaves: Matrix4[] = []
  const grow = (x: number, z: number, h: number) => {
    const crown = v3(x, h * 0.72, z)
    trunk.bar(v3(x, 0, z), v3(x + 0.1, h * 0.5, z), 0.14, '#2a221d', 7, 0.08)
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * 6.28 + r()
      trunk.bar(
        v3(x + 0.1, h * (0.38 + r() * 0.12), z),
        v3(x + Math.cos(a) * h * 0.24, h * (0.66 + r() * 0.2), z + Math.sin(a) * h * 0.24),
        0.05,
        '#2a221d',
        5,
        0.015,
      )
    }
    for (let i = 0; i < 720; i++) {
      const a = r() * 6.28
      const b = Math.acos(2 * r() - 1)
      const q = Math.cbrt(r()) * (0.78 + 0.2 * Math.sin(a * 3 + b * 2) + 0.16 * Math.sin(a * 7 - b * 5))
      const p = v3(
        Math.sin(b) * Math.cos(a) * h * 0.3,
        Math.cos(b) * h * 0.27,
        Math.sin(b) * Math.sin(a) * h * 0.3,
      )
        .multiplyScalar(q)
        .add(crown)
      const s = 0.05 + r() * 0.1
      leaves.push(
        new Matrix4().compose(
          p,
          new Quaternion().set(r() - 0.5, r() - 0.5, r() - 0.5, r()).normalize(),
          v3(s * 1.7, s * 0.3, s),
        ),
      )
    }
  }
  for (const [x, z, h] of [
    [-19.6, 0.4, 6.6],
    [-20.4, -8.5, 7.8],
    [-19.2, -17, 7.1],
    [-20.2, -27, 8.2],
    [-20.4, -52, 7.2],
    [-20.4, -74, 7.9],
    [-20.4, -98, 7.4],
    [28.5, 1.5, 7.2],
    [-12.5, 16.4, 5.6],
    [25, 16.4, 6.1],
    [41, 16.4, 5.8],
  ] as const)
    grow(x, z, h)
  for (const h of homes) {
    grow(h.x + 10.5, h.z + 11, 6.4)
    grow(h.x - 13, h.z + 9, 7.4)
    grow(h.x - 15, h.z - 6, 8.4)
    grow(h.x + 14, h.z - 5, 7.8)
  }
  add(trunk)
  const foliage = new InstancedMesh(
    leaf,
    matte(
      { color: '#ffffff' },
      {
        name: 'leaves',
        color: 'diffuseColor.rgb=mix(vec3(.05,.085,.045),vec3(.15,.17,.07),hash2(floor(vW.xz*5.)));',
      },
    ),
    leaves.length,
  )
  for (const [i, m] of leaves.entries()) foliage.setMatrixAt(i, m)
  foliage.castShadow = true
  foliage.receiveShadow = true
  foliage.frustumCulled = false
  group.add(foliage)

  // A long bridge across the harbour, drawn mostly by its lights.
  const deckA = v3(-560, 15, -40)
  const deckB = v3(-210, 15, -520)
  const span = new Batch()
  span.bar(deckA, deckB, 1.1, '#1a2430', 4)
  const along = (t: number) => deckA.clone().lerp(deckB, t)
  for (const t of [0.3, 0.68]) {
    const p = along(t)
    span.box(p.x, 33, p.z, 4, 74, 4, '#222d3a')
    lights.push({ at: v3(p.x, 72, p.z), color: '#ff4a38', size: 11, always: true })
  }
  for (let i = 0; i <= 90; i++) {
    const t = i / 90
    const p = along(t)
    lights.push({ at: v3(p.x, 17, p.z), color: '#ffc27d', size: 6.5, always: true })
    const d = t < 0.3 ? (0.3 - t) / 0.3 : t > 0.68 ? (t - 0.68) / 0.32 : Math.abs((t - 0.49) / 0.19)
    const y = t < 0.3 || t > 0.68 ? 70 - 53 * d : 24 + 46 * d * d
    lights.push({ at: v3(p.x, y, p.z), color: '#cfe0ff', size: 3.6, always: true })
  }
  add(span)
  group.add(createLights(lights))
  return { group, posts }
}

export function dispose(root: Object3D) {
  root.traverse((o) => {
    const m = o as Mesh
    m.geometry?.dispose()
    for (const x of Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) x.dispose()
  })
}
