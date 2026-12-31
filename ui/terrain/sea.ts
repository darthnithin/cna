import * as THREE from 'three'
import { hash, mix, noise, smooth, type Point } from './geometry.ts'
import { boardTiles } from './layout.ts'

// The inset and the northern coast share a painted sea. Only the actual
// engine water cells enter the picking group.
const west = -149.5, north = -84, span = 299, depth = 120
const width = 1196, height = 480
const u = (x: number) => (x - west) / span
const v = (z: number) => (z - north) / depth
const deep = [28, 72, 80] // #1c4850, continuous with the scene background

function seaChart() {
  const d = new Float32Array(width * height).fill(200)
  for (const { p, cell } of boardTiles()) {
    if (!cell.coastal) continue
    const x = Math.floor(u(p.x) * width), y = Math.floor(v(p.z) * height)
    if (y >= 0 && y < height) d[y * width + x] = 0
  }
  // Shore distance in quarter-hex-radius samples. Two sweeps cover every
  // direction, including peninsulas, the Gulf of Sidra and the Malta inset.
  for (const dir of [1, -1]) {
    for (let y = 1; y < height - 1; y++) {
      let k = dir > 0 ? y * width + 1 : (height - y) * width - 2
      for (let x = 1; x < width - 1; x++, k += dir) {
        const above = k - dir * width
        d[k] = Math.min(d[k], d[k - dir] + 1, d[above] + 1,
          d[above + 1] + Math.SQRT2, d[above - 1] + Math.SQRT2)
      }
    }
  }
  const rgba = new Uint8Array(width * height * 4)
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const k = row * width + col
      const x = col / 4, y = row / 4
      const fade = smooth(0, 21, Math.min(col, width - col, row, height - row))
      const stroke = noise(x * 0.35, y * 1.9)
      const wash = noise(x / 7, y / 4) * 0.66 + noise(x / 3, y * 0.82) * 0.34
      const dist = Math.max(0, d[k] / 4 + 0.13 * stroke + 1.7 * (wash - 0.5))
      const coast = 1 - smooth(0.75, 3.75, dist)
      const shelf = 1 - smooth(0.7, 10, dist)
      const sea = 1 - smooth(1, 31, dist)
      const fleck = (hash(col, row) - 0.5) * 4 + (stroke - 0.5) * 4 + (wash - 0.5) * 12
      const glint = Math.max(0, stroke - 0.78) * 24
      const light = (fleck + glint) * sea
      rgba[4 * k] = deep[0] + fade * (9 * sea + 19 * shelf + 42 * coast + light)
      rgba[4 * k + 1] = deep[1] + fade * (33 * sea + 26 * shelf + 32 * coast + light)
      rgba[4 * k + 2] = deep[2] + fade * (32 * sea + 18 * shelf + 24 * coast + light)
      rgba[4 * k + 3] = 255
    }
  }
  const texture = new THREE.DataTexture(rgba, width, height)
  texture.name = 'Mediterranean • depth wash'
  texture.colorSpace = THREE.SRGBColorSpace
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.needsUpdate = true
  return texture
}

// Periodic wave slopes in two independent wind directions. Bake once and
// let the GPU select an appropriate mip level, even at theatre scale.
function rippleTexture() {
  const n = 256, data = new Uint8Array(n * n * 4)
  const k = Math.PI * 2 / n
  for (let i = 0; i < n * n; i++) {
    const x = i % n * k, y = Math.floor(i / n) * k
    const a = Math.sin(3*x + 11*y) + .7*Math.sin(9*x - 4*y)
    const b = Math.sin(4*x - 7*y) - .6*Math.sin(13*x + 7*y)
    const u = 7*x + 33*y + a*1.63
    const v = -9*x + 21*y + b*2.29
    data[i*4] = 127 + 55*Math.cos(u) - 38*Math.sin(v) + 18*a
    data[i*4+1] = 127 + 52*Math.sin(u+b) + 43*Math.cos(v+a) - 17*b
    data[i*4+2] = 127 + 39*Math.sin(v+u) + 37*Math.cos(v-u) + 26*a
    data[i*4+3] = 255
  }
  const texture = new THREE.DataTexture(data, n, n)
  texture.name = 'Mediterranean • wind ripples'
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.anisotropy = 4
  texture.needsUpdate = true
  return texture
}

export function water() {
  // A viewing-angle-dependent glint follows the eye as the board turns.
  // There is no idle animation loop or clock interrupting a paused order.
  const material = new THREE.ShaderMaterial({
    uniforms: {
      chart: {value:seaChart()},
      wind: {value:rippleTexture()},
    },
    vertexShader: `
      varying vec2 chartUV;
      varying vec3 world;
      void main(){
        chartUV = uv;
        world = (modelMatrix * vec4(position, 1.)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
      }
    `,
    fragmentShader: `
      varying vec2 chartUV;
      varying vec3 world;
      uniform sampler2D chart;
      uniform sampler2D wind;
      void main(){
        vec3 color = texture2D(chart,chartUV).rgb;
        vec2 uv = world.xz * mat2(.91,.415,-.415,.91);
        vec3 a = texture2D(wind, uv*.133).rgb - .5;
        vec3 b = texture2D(wind, uv*.262 + a.xy*.009).rgb - .5;
        vec3 c = texture2D(wind, uv*.531 + b.xy*.003).rgb - .5;
        vec3 eye = normalize(cameraPosition-world);
        vec3 sun = normalize(vec3(.50,.51,-.72));
        vec3 h = normalize(eye+sun);
        vec2 wave = a.xy*.31 + b.xy*.39 + c.xy*.28;
        vec3 n = normalize(vec3(wave.x,1.,wave.y));
        float facing = max(0.,dot(n,h));
        float shelf = smoothstep(.067,.164,color.g);
        float detail = 1.-smoothstep(28.,82.,distance(cameraPosition,world));
        float weight = shelf*detail;
        float sparkle = pow(facing,1270.) * .172 + pow(facing,126.) * .032;
        color *= 1. + weight * (.104*a.z + .124*b.z + .073*c.z);
        color += weight * (vec3(.009,.012,.012)*pow(facing,27.) + vec3(.98,.917,.758)*sparkle);
        gl_FragColor = vec4(color,1.);
        #include <colorspace_fragment>
      }
    `,
  })
  const geo = new THREE.PlaneGeometry(span, depth)
  geo.rotateX(-Math.PI / 2)
  const uv = geo.getAttribute('uv')
  for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i))
  const padding = new THREE.Mesh(geo, material)
  padding.name = 'Mediterranean • outside play'
  padding.position.set(0, -0.024, north + depth / 2)

  const xyz: number[] = [], coords: number[] = [], indices: number[] = []
  const vertex = (p: Point) => {
    xyz.push(p.x, 0, p.z)
    coords.push(u(p.x), v(p.z))
  }
  for (const { cell, corners } of boardTiles()) {
    if (cell.terrain !== 'sea') continue
    const i = xyz.length / 3
    corners.forEach(vertex)
    for (let j = 1; j < 5; j++) indices.push(i, i + j + 1, i + j)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(coords, 2))
  g.setIndex(indices)
  const surface = new THREE.Mesh(g, material)
  surface.name = 'Sea hexes'
  return { surface, padding }
}

/** Low-contrast paper fibers repeat in world space across hex boundaries. */
export function paper() {
  const size = 384
  const data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = 4 * (x + y * size)
      const rag = hash(x, y)
      const fiber = hash(x >> 2, y)
      const value = Math.min(255, 237 + 21 * mix(rag, fiber, 0.24))
      data[i] = value
      data[i + 1] = value
      data[i + 2] = value - 1
      data[i + 3] = 255
    }
  }
  const texture = new THREE.DataTexture(data, size, size)
  texture.name = 'Uncoated relief stock'
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.needsUpdate = true
  return texture
}
