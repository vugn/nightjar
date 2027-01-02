import {
  Color,
  MeshLambertMaterial,
  type MeshLambertMaterialParameters,
  Vector2,
  Vector3,
  Vector4,
} from 'three'

// Three keyframes of one day at the building: 2 AM, first light, hazy morning. Every colour in the scene blends from these.
type Key = {
  zenith: string
  middle: string
  horizon: string
  glow: string
  sun: string
  sunPower: number
  sky: string
  ground: string
  ambient: number
  fog: number
  water: string
  exposure: number
}
const keys: [Key, Key, Key] = [
  {
    zenith: '#050a12',
    middle: '#0d1c2d',
    horizon: '#213549',
    glow: '#4b3f3b',
    sun: '#a9c4e6',
    sunPower: 1.15,
    sky: '#2f4a6b',
    ground: '#1c1c22',
    ambient: 1.2,
    fog: 1,
    water: '#050c16',
    exposure: 1.12,
  },
  {
    zenith: '#22365c',
    middle: '#5d6a8e',
    horizon: '#d99a7c',
    glow: '#ffb376',
    sun: '#ffb27a',
    sunPower: 0.75,
    sky: '#7c8db5',
    ground: '#4d4247',
    ambient: 1.35,
    fog: 1.25,
    water: '#1b2c45',
    exposure: 1.0,
  },
  {
    zenith: '#6f9ac4',
    middle: '#aecadf',
    horizon: '#ece5dd',
    glow: '#ffe3b8',
    sun: '#ffdcae',
    sunPower: 3.5,
    sky: '#c6d8e8',
    ground: '#8d8478',
    ambient: 1.45,
    fog: 0.62,
    water: '#3a5f7c',
    exposure: 0.92,
  },
]

const scratch = [new Color(), new Color()] as const
function blend(out: Color, pick: (k: Key) => string, tod: number) {
  const [a, b] = tod < 0.5 ? [keys[0], keys[1]] : [keys[1], keys[2]]
  return out.copy(scratch[0].set(pick(a))).lerp(scratch[1].set(pick(b)), tod < 0.5 ? tod * 2 : tod * 2 - 1)
}
const ramp = (pick: (k: Key) => number, tod: number) => {
  const [a, b] = tod < 0.5 ? [keys[0], keys[1]] : [keys[1], keys[2]]
  const t = tod < 0.5 ? tod * 2 : tod * 2 - 1
  return pick(a) + (pick(b) - pick(a)) * t
}

const moonLight = new Vector3(-0.72, 0.52, 0.46).normalize()
const sunRise = new Vector3(0.93, 0.06, 0.36).normalize()
const sunHigh = new Vector3(0.72, 0.34, 0.6).normalize()

export const shared = {
  uTime: { value: 0 },
  uZenith: { value: new Color() },
  uMiddle: { value: new Color() },
  uHorizon: { value: new Color() },
  uGlow: { value: new Color() },
  uSunDir: { value: new Vector3() },
  uSunColor: { value: new Color() },
  uWater: { value: new Color() },
  // x fog density, y fog height falloff, z street lamps on, w night amount
  uAir: { value: new Vector4(0.0021, 0.022, 1, 1) },
  uRes: { value: new Vector2(1, 1) },
  uRain: { value: 1 },
}
export const ambient = { sky: new Color(), ground: new Color(), power: 1 }
export const sun = { color: new Color(), dir: new Vector3(), power: 1 }

/** Sets every shared colour and light for a time of day: 0 is 2 AM, 1 is morning. Returns the exposure. */
export function setDay(tod: number) {
  blend(shared.uZenith.value, (k) => k.zenith, tod)
  blend(shared.uMiddle.value, (k) => k.middle, tod)
  blend(shared.uHorizon.value, (k) => k.horizon, tod)
  blend(shared.uGlow.value, (k) => k.glow, tod)
  blend(shared.uWater.value, (k) => k.water, tod)
  blend(sun.color, (k) => k.sun, tod)
  blend(ambient.sky, (k) => k.sky, tod)
  blend(ambient.ground, (k) => k.ground, tod)
  ambient.power = ramp((k) => k.ambient, tod)
  // The moon fades out before the sun takes over the same light, so its direction never visibly jumps.
  const night = 1 - Math.min(1, tod / 0.3)
  const day = Math.max(0, (tod - 0.3) / 0.7)
  sun.power = tod < 0.3 ? keys[0].sunPower * night : ramp((k) => k.sunPower, tod) * Math.min(1, day * 3)
  if (tod < 0.3) sun.dir.copy(moonLight)
  else sun.dir.copy(sunRise).lerp(sunHigh, day).normalize()
  shared.uSunDir.value.copy(sunRise).lerp(sunHigh, day).normalize()
  shared.uSunColor.value.copy(sun.color).multiplyScalar(day)
  shared.uAir.value.set(
    0.0021 * ramp((k) => k.fog, tod),
    0.022,
    1 - Math.min(1, Math.max(0, tod - 0.45) / 0.25),
    1 - Math.min(1, tod / 0.7),
  )
  shared.uRain.value = Math.max(0, 1 - tod / 0.35)
  return ramp((k) => k.exposure, tod)
}

export const noiseGLSL = /* glsl */ `
float hash1(float n){ return fract(sin(n*127.1)*43758.5453); }
float hash2(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash2(i),hash2(i+vec2(1,0)),f.x),mix(hash2(i+vec2(0,1)),hash2(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ float a=.5,s=0.; for(int i=0;i<4;i++){ s+=a*vnoise(p); p=p*2.03+17.1; a*=.5; } return s; }
`

export const airGLSL = /* glsl */ `
uniform float uTime; uniform vec3 uZenith,uMiddle,uHorizon,uGlow,uSunDir,uSunColor,uWater; uniform vec4 uAir; uniform vec2 uRes; uniform float uRain;
const vec3 CITY=normalize(vec3(.55,0.,-.84));
vec3 haze(vec3 v){
  vec3 h=normalize(vec3(v.x,0.001,v.z));
  float city=pow(max(dot(h,CITY),0.),3.)*uAir.w;
  float sunny=pow(max(dot(h,normalize(vec3(uSunDir.x,0.,uSunDir.z))),0.),4.)*(1.-uAir.w);
  return mix(uHorizon,uGlow,city*.55+sunny*.75);
}
vec3 heaven(vec3 v){
  float y=max(v.y,0.);
  vec3 c=mix(haze(v),uMiddle,smoothstep(0.,.24,y));
  return mix(c,uZenith,smoothstep(.16,.78,y));
}
vec3 fogged(vec3 c,vec3 p){
  vec3 d=p-cameraPosition; float l=length(d); vec3 v=d/max(l,.001);
  float k=v.y*uAir.y;
  float path=abs(k*l)>.002?(1.-exp(-l*k))/k:l;
  float f=1.-exp(-uAir.x*(exp(-max(cameraPosition.y,0.)*uAir.y)*path+.3*l));
  return mix(c,haze(v),clamp(f,0.,.985));
}
float grain(vec2 p){ return (fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453)-.5)/255.; }
`

type Patch = {
  name: string
  uniforms?: Record<string, { value: unknown }>
  vertexPars?: string
  vertex?: string
  pars?: string
  /** Runs with `diffuseColor`, `vW` (world position) and `vN` (world normal) available. */
  color?: string
  /** Adds light to `totalEmissiveRadiance`. */
  glow?: string
  /** Changes `outgoingLight` just before fog. */
  final?: string
}

/** A Lambert material that knows its world position, shares the air of the scene and can be extended in GLSL. */
export function matte(params: MeshLambertMaterialParameters, patch: Patch = { name: 'plain' }) {
  const m = new MeshLambertMaterial(params)
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, patch.uniforms)
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying vec3 vW; varying vec3 vN;\n${patch.vertexPars ?? ''}`,
      )
      .replace(
        '#include <fog_vertex>',
        `vec4 wPos=vec4(transformed,1.); vec3 wNor=objectNormal;
        #ifdef USE_INSTANCING
          wPos=instanceMatrix*wPos; wNor=mat3(instanceMatrix)*wNor;
        #endif
        vW=(modelMatrix*wPos).xyz; vN=normalize(mat3(modelMatrix)*wNor);\n${patch.vertex ?? ''}`,
      )
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying vec3 vW; varying vec3 vN;\n${airGLSL}\n${noiseGLSL}\n${patch.pars ?? ''}`,
      )
      .replace('#include <color_fragment>', `#include <color_fragment>\n${patch.color ?? ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${patch.glow ?? ''}`)
      .replace(
        '#include <opaque_fragment>',
        `${patch.final ?? ''}\noutgoingLight=fogged(outgoingLight,vW);\n#include <opaque_fragment>`,
      )
      .replace('#include <dithering_fragment>', 'gl_FragColor.rgb+=grain(gl_FragCoord.xy+fract(uTime));')
  }
  m.customProgramCacheKey = () => patch.name
  return m
}
