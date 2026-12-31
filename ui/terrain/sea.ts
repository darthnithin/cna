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

export function water() {
  const material = new THREE.MeshBasicMaterial({ map: seaChart(), toneMapped: false })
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
