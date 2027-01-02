import { BackSide, Mesh, ShaderMaterial, SphereGeometry } from 'three'
import { airGLSL, noiseGLSL, shared } from './look.ts'

export const moonDir = [-0.79, 0.2, -0.58] as const

export function createSky() {
  const m = new ShaderMaterial({
    uniforms: shared,
    side: BackSide,
    depthWrite: false,
    vertexShader: /* glsl */ `varying vec3 vD; void main(){ vD=position; vec4 p=projectionMatrix*mat4(mat3(viewMatrix))*vec4(position,1.); gl_Position=p.xyww; }`,
    fragmentShader: /* glsl */ `
      varying vec3 vD; ${airGLSL} ${noiseGLSL}
      void main(){
        vec3 v=normalize(vD); vec3 c=heaven(v);
        float y=max(v.y,0.);
        // Two slow cloud layers, lit from below by the city at night and by the sun in the morning.
        vec2 p=v.xz/(y+.16); float drift=uTime*.006;
        float a=fbm(p*.9+vec2(drift,0.)), b=fbm(p*2.1-vec2(drift*1.6,3.));
        float cloud=smoothstep(.46,.86,a*.72+b*.36)*smoothstep(.02,.2,y)*(1.-smoothstep(.6,.95,y)*.6);
        vec3 under=mix(haze(v)*1.25,vec3(1.,.97,.93),(1.-uAir.w)*.75);
        c=mix(c,under,cloud*mix(.5,.34,uAir.w));
        vec3 md=normalize(vec3(${moonDir.join(',')}));
        float m=dot(v,md); float night=uAir.w*uAir.w;
        float disc=smoothstep(.99955,.99968,m);
        vec2 q=(v.xy-md.xy)*34.; float sea=.72+.28*smoothstep(.35,.6,fbm(q*1.4+7.));
        c+=night*(vec3(.95,.93,.86)*disc*sea*1.25*(1.-cloud*.5)+vec3(.42,.55,.78)*(pow(max(m,0.),900.)*.34+pow(max(m,0.),60.)*.12));
        vec2 sp=vec2(atan(v.z,v.x)*210.,v.y*240.); vec2 id=floor(sp); vec2 so=vec2(hash2(id+5.),hash2(id+8.))*.6+.2;
        float sz=max(fwidth(sp.y)*.8,.05); float star=step(.9962,hash2(id))*smoothstep(sz*1.6,sz*.4,length(fract(sp)-so))*smoothstep(.06,.4,y);
        c+=night*star*(1.-cloud)*(.18+.5*hash2(id+3.))*vec3(.8,.9,1.);
        float s=max(dot(v,uSunDir),0.);
        c+=uSunColor*(pow(s,700.)*1.4+pow(s,24.)*.10+pow(s,5.)*.035);
        gl_FragColor=vec4(c,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb+=grain(gl_FragCoord.xy+fract(uTime));
      }`,
  })
  const sky = new Mesh(new SphereGeometry(1, 48, 24), m)
  sky.frustumCulled = false
  sky.renderOrder = -10
  return sky
}
