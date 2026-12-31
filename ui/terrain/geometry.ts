import * as THREE from 'three'

export type Point = { x: number, y: number, z: number }
export type Paint = THREE.Color
export const point = (x: number, y: number, z: number): Point => ({ x, y, z })
export const offset = (p: Point, x: number, y: number, z: number) => point(p.x + x, p.y + y, p.z + z)
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export const lerp = (a: Point, b: Point, t: number) =>
  point(mix(a.x, b.x, t), mix(a.y, b.y, t), mix(a.z, b.z, t))
export function smooth(a: number, b: number, t: number) {
  const u = Math.max(0, Math.min(1, (t - a) / (b - a)))
  return u * u * (3 - 2 * u)
}

// The painting has its own reproducible noise, independent of the game's dice.
export function hash(x: number, z: number) {
  let n = Math.imul(x, 0x1f1f1f1f) ^ Math.imul(z, 0x45d9f3b)
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d)
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}

export function noise(x: number, z: number) {
  const i = Math.floor(x), j = Math.floor(z)
  const tx = smooth(0, 1, x - i), tz = smooth(0, 1, z - j)
  return mix(mix(hash(i, j), hash(i + 1, j), tx), mix(hash(i, j + 1), hash(i + 1, j + 1), tx), tz)
}

const colors = new Map<number, Paint>()
export function ink(rgb: number): Paint {
  let c = colors.get(rgb)
  if (!c) {
    c = new THREE.Color(rgb)
    colors.set(rgb, c)
  }
  return c
}

/** All ornaments of one material are baked into one indexed buffer. */
export class Batch {
  private positions: number[] = []
  private colors: number[] = []
  private indices: number[] = []
  get count() { return this.positions.length / 3 }

  vertex(p: Point, tint: Paint, value = 1) {
    const index = this.positions.length / 3
    this.positions.push(p.x, p.y, p.z)
    this.colors.push(tint.r * value, tint.g * value, tint.b * value)
    return index
  }

  face(a: number, b: number, c: number) {
    this.indices.push(a, b, c)
  }

  tri(a: Point, b: Point, c: Point, tint: Paint, value = 1) {
    this.face(this.vertex(a, tint, value), this.vertex(b, tint, value), this.vertex(c, tint, value))
  }

  quad(a: Point, b: Point, c: Point, d: Point, tint: Paint, value = 1) {
    const first = this.vertex(a, tint, value)
    this.vertex(b, tint, value)
    this.vertex(c, tint, value)
    this.vertex(d, tint, value)
    this.indices.push(first, first + 1, first + 2, first, first + 2, first + 3)
  }

  strip(a: Point, b: Point, width: number, tint: Paint, lift = 0, taper = 1) {
    const dx = b.x - a.x, dz = b.z - a.z
    const m = width / (2 * Math.hypot(dx, dz))
    const x = -dz * m, z = dx * m
    this.quad(offset(a, -x, lift, -z), offset(a, x, lift, z),
      offset(b, x * taper, lift, z * taper), offset(b, -x * taper, lift, -z * taper), tint)
  }

  disk(p: Point, rx: number, rz: number, tint: Paint, count = 7) {
    const first = this.vertex(offset(p, rx, 0, 0), tint)
    for (let i = 1; i < count; i++) {
      const a = i * 2 * Math.PI / count
      const next = this.vertex(offset(p, rx * Math.cos(a), 0, rz * Math.sin(a)), tint)
      if (i > 1) this.face(first, next, next - 1)
    }
  }

  finish(name: string, texture?: THREE.Texture, unlit = false) {
    const g = new THREE.BufferGeometry()
    const xyz = new THREE.Float32BufferAttribute(this.positions, 3)
    g.setAttribute('position', xyz)
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3))
    g.setIndex(this.indices)
    this.positions = []
    this.colors = []
    this.indices = []
    if (texture) {
      const uv = new Float32Array(2 * xyz.count)
      for (let i = 0; i < xyz.count; i++) {
        uv[2 * i] = xyz.getX(i) / 11
        uv[2 * i + 1] = xyz.getZ(i) / 11
      }
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
    }
    if (!unlit) g.computeVertexNormals()
    g.computeBoundingSphere()
    const opts = { side: THREE.DoubleSide, vertexColors: true, map: texture ?? null } as const
    const material = unlit ? new THREE.MeshBasicMaterial(opts)
      : new THREE.MeshLambertMaterial({ ...opts, flatShading: true })
    const mesh = new THREE.Mesh(g, material)
    mesh.name = name
    mesh.receiveShadow = !unlit
    return mesh
  }
}
