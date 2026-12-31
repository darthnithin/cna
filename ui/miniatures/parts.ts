import { BufferGeometry, Color, Float32BufferAttribute } from 'three'

export type Point = [number, number, number]
export type Profile = [number, number][]
export const sides = [-1, 1] as const
export const tau = Math.PI * 2

// Pigments used throughout the set. Hulls and canvas have separate values
// so silhouettes remain distinct when the sun is nearly overhead.
export type Nation = 'cw' | 'it' | 'de'
export function paint(side: 'cw' | 'axis', nation: Nation = side === 'cw' ? 'cw' : 'it') {
  const cw = nation === 'cw', italian = nation === 'it'
  return {
    cw, nation,
    body: cw ? 0xc9af76 : italian ? 0xb98e59 : 0xb69b6c,
    light: cw ? 0xedd6a3 : italian ? 0xdec28d : 0xd8c18c,
    shadow: cw ? 0x87734d : italian ? 0x745137 : 0x736749,
    canvas: cw ? 0xa48d5d : italian ? 0x8e7956 : 0x8b885f,
    webbing: cw ? 0xd8bd87 : 0xb5a479,
    accent: cw ? 0x34496a : italian ? 0x9a3e2b : 0x343a35,
    trim: cw ? 0x668181 : 0x74744b,
    iron: 0x424944, steel: 0x78827b, nickel: 0xbfc6b7,
    rubber: 0x252a29, soot: 0x151d20,
    blue: 0x315360, glass: 0x54808a, glint: 0xb0d3cc,
    cream: 0xf3e2b8, leather: 0x6a4028, hide: 0xa56b41,
    brass: 0xe1ae5d, boards: 0xb78550, grain: 0xe1b579,
    skin: 0xd5986b, tan: 0xa9694b,
  }
}
export type Paint = ReturnType<typeof paint>

export const add = (a: Point, b: Point): Point => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const mul = (a: Point, k: number): Point => [a[0] * k, a[1] * k, a[2] * k]
const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Point, b: Point): Point => [
  a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0],
]
const unit = (p: Point) => mul(p, 1 / Math.hypot(...p))
const center = (ring: Point[]) => mul(ring.reduce(add), 1 / ring.length)
const up: Point = [0, 1, 0]

/** An octagonal plan view. The last parameter cuts each corner in plan. */
export function plan(x: number, z: number, w: number, d: number, cut = 0): Profile {
  const a = x - w / 2, b = x + w / 2, l = z - d / 2, r = z + d / 2
  if (!cut) return [[a, l], [b, l], [b, r], [a, r]]
  const t = Math.min(cut, w * .49, d * .49)
  return [[a + t, l], [b - t, l], [b, l + t], [b, r - t],
    [b - t, r], [a + t, r], [a, r - t], [a, l + t]]
}
export const horizontal = (y: number, shape: Profile): Point[] => shape.map(([x, z]) => [x, y, z])
export const broadside = (z: number, shape: Profile): Point[] => shape.map(([x, y]) => [x, y, z])
export const section = (x: number, shape: Profile): Point[] => shape.map(([z, y]) => [x, y, z])

/**
 * A model is built directly into one indexed array. Each face owns its
 * edge normals, preserving crisp folds in painted sheet metal and canvas.
 * All measurements are local to the sculpt until the final normalization.
 */
export class Sculpt {
  private positions: number[] = []
  private normals: number[] = []
  private colors: number[] = []
  private indices: number[] = []
  private pigments = new Map<number, Color>()
  // A hard-edged camouflage stripe is a plane through the entire model.
  // This keeps the edge aligned on hatches, hull plates, skirts and rivets
  // without a separate texture, UV map or material for every piece of kit.
  readonly masks: { normal: Point; offset: number; colors: Map<number, number> }[] = []

  private facet(tint: number, ring: Point[], inside: Point) {
    const normal = unit(cross(sub(ring[1], ring[0]), sub(ring[2], ring[0])))
    const backwards = dot(normal, sub(ring[0], inside)) < 0
    const n = backwards ? mul(normal, -1) : normal
    for (const mask of this.masks) {
      const pigment = mask.colors.get(tint)
      if (pigment === undefined) continue
      const distances = ring.map(p => dot(mask.normal, p) - mask.offset)
      if (distances.every(d => d <= 1e-6)) continue
      if (distances.every(d => d >= -1e-6)) {
        this.face(pigment, ring, backwards, n)
        return
      }
      const painted: Point[] = [], rest: Point[] = []
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = distances[j], b = distances[i]
        if (a * b < 0) {
          const t = a / (a - b)
          const p = add(ring[j], mul(sub(ring[i], ring[j]), t))
          painted.push(p)
          rest.push(p)
        }
        if (b >= 0) painted.push(ring[i])
        if (b <= 0) rest.push(ring[i])
      }
      this.face(pigment, painted, backwards, n)
      ring = rest
    }
    this.face(tint, ring, backwards, n)
  }

  private face(tint: number, ring: Point[], backwards: boolean, [nx, ny, nz]: Point) {
    let color = this.pigments.get(tint)
    if (!color) this.pigments.set(tint, color = new Color(tint))
    const start = this.positions.length / 3
    for (const p of ring) {
      this.positions.push(...p)
      this.normals.push(nx, ny, nz)
      this.colors.push(color.r, color.g, color.b)
    }
    for (let i = 2; i < ring.length; i++) {
      if (backwards) this.indices.push(start, start + i, start + i - 1)
      else this.indices.push(start, start + i - 1, start + i)
    }
  }

  /** Join equal-length convex cross sections. The two end faces are capped. */
  loft(tint: number, rings: Point[][], bands: number[] = []) {
    const centers = rings.map(center)
    const end = rings.length - 1
    this.facet(tint, rings[0], centers[1])
    for (let i = 0; i < end; i++) {
      const a = rings[i], b = rings[i + 1]
      const inside = mul(add(centers[i], centers[i + 1]), .5)
      for (let j = 0; j < a.length; j++) {
        const k = (j + 1) % a.length
        this.facet(bands[i] ?? tint, [a[j], a[k], b[k], b[j]], inside)
      }
    }
    this.facet(tint, rings[end], centers[end - 1])
  }

  box(tint: number, x: number, y: number, z: number, w: number, h: number, d: number, cut = 0, bevel = 0) {
    const outline = plan(x, z, w, d, cut)
    const rings = [horizontal(y - h / 2, outline), horizontal(y + h / 2 - bevel, outline)]
    if (bevel) rings.push(horizontal(y + h / 2, plan(x, z, w - 2 * bevel, d - 2 * bevel, cut)))
    this.loft(tint, rings)
  }

  /** Section normal to an arbitrary shaft. Side and height follow the horizon. */
  private axes(a: Point, b: Point) {
    const axis = unit(sub(b, a))
    const side = unit(cross(axis, Math.abs(axis[1]) > .99 ? [1, 0, 0] : up))
    return [side, cross(side, axis)]
  }

  beam(tint: number, a: Point, b: Point, width: number, height = width) {
    const [s, h] = this.axes(a, b)
    const u = mul(s, width / 2), v = mul(h, height / 2)
    const offsets = [add(u, v), sub(u, v), mul(add(u, v), -1), sub(v, u)]
    this.loft(tint, [a, b].map(p => offsets.map(o => add(p, o))))
  }

  rod(tint: number, a: Point, b: Point, r: number, segments = 8, endRadius = r) {
    const [s, h] = this.axes(a, b)
    const ring = Array.from({ length: segments }, (_, i) => {
      const angle = tau * i / segments
      return add(mul(s, Math.cos(angle)), mul(h, Math.sin(angle)))
    })
    this.loft(tint, [ring.map(o => add(a, mul(o, r))), ring.map(o => add(b, mul(o, endRadius)))])
  }

  drum(tint: number, x: number, y: number, z: number, radius: number, height: number, top = radius, n = 10) {
    this.rod(tint, [x, y - height / 2, z], [x, y + height / 2, z], radius, n, top)
  }

  oval(tint: number, x: number, y: number, z: number, rx: number, ry: number, rz: number, n = 10) {
    const rings: Point[][] = []
    for (const t of [-.96, -.65, 0, .65, .96]) {
      const k = Math.sqrt(1 - t * t)
      rings.push(Array.from({ length: n }, (_, i) => [
        x + k * rx * Math.cos(i * tau / n), y + t * ry, z + k * rz * Math.sin(i * tau / n),
      ]))
    }
    this.loft(tint, rings)
  }

  geometry() {
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(this.positions, 3))
    g.setAttribute('normal', new Float32BufferAttribute(this.normals, 3))
    g.setAttribute('color', new Float32BufferAttribute(this.colors, 3))
    g.setIndex(this.indices)
    g.computeBoundingBox()
    const { min, max } = g.boundingBox!
    const k = 1 / Math.max(max.x - min.x, max.z - min.z)
    g.translate(-(min.x + max.x) / 2, -min.y, -(min.z + max.z) / 2)
    g.scale(k, k, k)
    g.computeBoundingSphere()
    return g
  }
}
