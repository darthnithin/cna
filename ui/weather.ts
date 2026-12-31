import * as THREE from 'three'
import type { Frame } from './reel.ts'
import { hash } from './terrain/geometry.ts'

export const sheets = ['A', 'B', 'C', 'D', 'E'] as const
export type Sheet = (typeof sheets)[number]
export const weatherNames = { normal: 'Clear', hot: 'Hot', rain: 'Rain', sand: 'Sandstorm' }
// Each joined sheet spans 33 full hex widths. The first western center is
// q+r/2 = .5, and the last eastern center is 165.5 on the offset grid.
export const sheetWidth = 33 * Math.sqrt(3)
export const sheetEdge = -82.75 * Math.sqrt(3)
export const sheetCenter = (id: Sheet) => sheetEdge + (sheets.indexOf(id) + 0.5) * sheetWidth

function noiseMap() {
  const n = 128,
    data = new Uint8Array(n * n * 4)
  for (let i = 0; i < data.length; i++) data[i] = Math.floor(hash(i, 817) * 256)
  const map = new THREE.DataTexture(data, n, n)
  map.name = 'Weather • turbulence'
  map.wrapS = map.wrapT = THREE.RepeatWrapping
  map.magFilter = map.minFilter = THREE.LinearFilter
  map.needsUpdate = true
  return map
}

/** One transparent pass for all five weather sectors. Apparent drift is
 * parallax against two layers above the relief. No animation timer runs
 * when paused. Both the sheet and the condition come from the frame. */
export class Atmosphere {
  readonly #codes = sheets.map(() => new THREE.Vector3())
  readonly #screen = new THREE.Vector2()
  readonly veil = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms: {
        wind: { value: noiseMap() },
        weather: { value: this.#codes },
        pixels: { value: this.#screen },
        span: { value: sheetWidth },
        west: { value: sheetEdge },
      },
      depthTest: false,
      depthWrite: false,
      transparent: true,
      vertexShader: `
      varying vec3 ray;
      varying vec2 v;
      void main(){
        v=uv;
        vec3 eye=(inverse(projectionMatrix)*vec4(position.xy,1.,1.)).xyz;
        ray=(vec4(eye,0.)*viewMatrix).xyz;
        gl_Position=vec4(position.xy,0.,1.);
      }
    `,
      fragmentShader: `
      uniform sampler2D wind;
      uniform vec3 weather[5];
      uniform vec2 pixels;
      uniform float span;
      uniform float west;
      varying vec3 ray;
      varying vec2 v;
      void main() {
        vec2 heading = ray.xz / max(.03,-ray.y);
        vec2 p = cameraPosition.xz + heading * (cameraPosition.y-.23);
        float boundary = texture2D(wind,p*vec2(.0012,.0016)).g;
        float region = (p.x-west)/span + (boundary-.5)*.057;
        float edge = smoothstep(-.12,.08,region)*(1.-smoothstep(4.92,5.12,region));
        edge *= smoothstep(-51.,-19.+boundary*9.,p.y)*(1.-smoothstep(37.,49.,p.y));
        float a = region + .109;
        int next = int(floor(a));
        vec3 state = mix(weather[clamp(next-1,0,4)],weather[clamp(next,0,4)],smoothstep(0.,.218,fract(a)));
        if (edge<.001 || length(state)<.01) discard;
        float heat = state.x, sand = state.y, rain = state.z;
        vec2 q = (p - .518*heading) * mat2(.926,.378,-.378,.926);
        float cloud = texture2D(wind,q*vec2(.00079,.0028)).r;
        float grain = texture2D(wind,q*vec2(.0043,.021)).g;
        float dust = texture2D(wind,vec2(q.x*.0014,q.y*.014 + cloud*.012+grain*.0022)).r;
        float streak = texture2D(wind,q*vec2(.008,.112)).a;
        vec2 px=v*pixels;
        float drop=texture2D(wind,vec2(px.x*.0061+px.y*.0017,px.y*.00049)).b;
        float silver=smoothstep(.887,.984,drop);
        float plume=smoothstep(.24,.88,cloud*.24+grain*.19+dust*.49+streak*.08);
        plume=mix(plume,.4,.72*smoothstep(68.,245.,cameraPosition.y));
        vec3 tint=vec3(1.,.607,.193)*heat+
          mix(vec3(.61,.302,.084),vec3(1.,.706,.341),plume)*sand+
          mix(vec3(.025,.089,.143),vec3(.665,.846,.928),silver)*rain;
        float alpha=heat*(.047+.065*cloud)+sand*(.101+.31*plume)+rain*(.15+.121*cloud+.119*silver);
        gl_FragColor=vec4(tint,alpha*edge);
        #include <colorspace_fragment>
      }
    `,
    })
  )
  constructor() {
    this.veil.frustumCulled = false
    this.veil.renderOrder = 12
    this.veil.name = 'Weather over the joined sheets'
  }
  set(weather: Frame['weather'], enabled: boolean, width: number, height: number) {
    this.veil.visible = enabled && sheets.some(key => weather[key] !== 'normal')
    if (!this.veil.visible) return
    this.#screen.set(width, height)
    for (const [i, key] of sheets.entries()) {
      const w = weather[key]
      this.#codes[i].set(+(w === 'hot'), +(w === 'sand'), +(w === 'rain'))
    }
  }
}
