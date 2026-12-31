import { cells, edge, neighbors, type Cell, type Edge, type Terrain } from '../../src/world/map.ts'
import { center, HEX_RADIUS } from '../geo.ts'
import { hash, ink, mix, noise, point, smooth, type Paint, type Point } from './geometry.ts'

export const apothem = Math.sqrt(3) * HEX_RADIUS / 2
export const flat = 0.64

const pigment: Record<Terrain, [number, number, number]> = {
  // height, dry pigment, shade under the next layer of paper
  clear: [0.246, 0xf1dab0, 0xe3c697],
  desert: [0.29, 0xe6ba75, 0xd8a262],
  gravel: [0.275, 0xd9b889, 0xcbaa82],
  marsh: [0.127, 0xd9d7b4, 0xc0c6aa],
  rough: [0.374, 0xd3ab7a, 0xc4986c],
  mountain: [0.565, 0xc09369, 0x996643],
  vegetation: [0.318, 0xa6ad77, 0x969860],
  delta: [0.157, 0xb5c28a, 0x98ad78],
  city: [0.235, 0xe4c598, 0xd1b78b],
  swamp: [0.118, 0xa7b89b, 0x8da78e],
  sea: [0, 0x66a29a, 0x327170],
}

export interface Tile {
  cell: Cell
  p: Point
  tone: Paint
  corners: Point[]
  random: number
  /** Neighbor across each side, clockwise from east. */
  across: (Tile | undefined)[]
}

export interface Side {
  a: Tile
  b?: Tile
  start: Point
  end: Point
  lowStart: Point
  lowEnd: Point
  data?: Edge
}

const tiles = new Map<string, Tile>()

function tile(c: Cell): Tile {
  const { x, z } = center(c.id)
  const random = hash(Math.round(x * 100), Math.round(z * 100))
  const [base, light, dark] = pigment[c.terrain]
  const wash = noise(x / 6, z / 5)
  const relief = 0.095 * (noise(x / 11, z / 7) - 0.5) + 0.055 * (wash - 0.5)
  const height = c.terrain === 'sea' ? 0 : base + relief + 0.018 * (random - 0.5)
  const tone = ink(light).clone().lerp(ink(dark), 0.75 * wash + 0.25 * random)
  return { cell: c, p: point(x, height, z), random, tone, corners: [], across: new Array(6) }
}

const horizontal = [apothem, apothem, 0, -apothem, -apothem, 0]
const vertical = [-0.5, 0.5, 1, 0.5, -0.5, -1].map(y => y * HEX_RADIUS)

function layout() {
  const grades: { high: Tile, low: Tile, rise: number }[] = []
  for (const c of cells.values()) tiles.set(c.id, tile(c))
  for (const t of tiles.values()) {
    for (const id of neighbors(t.cell.id)) {
      const n = tiles.get(id)!
      const angle = Math.atan2(n.p.z - t.p.z, n.p.x - t.p.x)
      const i = (6 + Math.round(3 * angle / Math.PI)) % 6
      t.across[i] = n
      if (id < t.cell.id || !t.p.y || !n.p.y) continue
      const { features, up } = edge(t.cell.id, id)
      if (up) grades.push({
        high: up === id ? n : t, low: up === id ? t : n,
        rise: features.includes('escarpment') ? 0.31 : 0.13,
      })
    }
  }
  // The chart records local high sides, not absolute altitudes. Relax pairs
  // together so a long escarpment reads as a plateau instead of a row of fins.
  for (let pass = 0; pass < 10; pass++) {
    for (const { high, low, rise } of grades) {
      const deficit = low.p.y + rise - high.p.y
      if (deficit <= 0) continue
      low.p.y = Math.max(0.092, low.p.y - 0.44 * deficit)
      high.p.y = Math.min(0.88, high.p.y + deficit * 0.56)
    }
  }
  for (const t of tiles.values()) {
    for (let i = 0; i < 6; i++) {
      const p = t.p
      if (!p.y) {
        t.corners.push(point(p.x + horizontal[i], 0, p.z + vertical[i]))
        continue
      }
      // Three hexes meet at a corner. Fit a common level on gentle ground and
      // leave a vertical face where the difference in grade is substantial.
      const heights = [p.y, t.across[i]?.p.y, t.across[(i + 5) % 6]?.p.y]
      const land = heights.filter((y): y is number => !!y)
      const spread = Math.max(...land) - Math.min(...land)
      const avg = land.reduce((sum, y) => sum + y, 0) / land.length
      const high = smooth(0.065, 0.23, spread)
      const level = mix(avg, p.y, high * 0.84)
      const y = heights.includes(0) ? level * 0.77 : level
      t.corners.push(point(p.x + horizontal[i], y, p.z + vertical[i]))
    }
  }
}
layout()

/** Ground directly below an order marker. The interior of each hex is level. */
export function elevation(id: string) {
  const t = tiles.get(id)
  if (!t) throw new RangeError('Unknown hex ' + id)
  return t.p.y
}

export function boardTiles() {
  return tiles.values()
}

/** Visit each physical wall once. Face it from the higher tile down. */
export function visitSides(draw: (s: Side) => void) {
  for (const a of tiles.values()) {
    for (let i = 0; i < 6; i++) {
      const b = a.across[i]
      if (b && (a.p.y < b.p.y || (a.p.y === b.p.y && a.cell.id < b.cell.id))) continue
      const start = a.corners[i], end = a.corners[(i + 1) % 6]
      const lowStart = b?.corners[(i + 4) % 6] ?? point(start.x, -0.46, start.z)
      const lowEnd = b?.corners[(i + 3) % 6] ?? point(end.x, -0.46, end.z)
      const data = b ? edge(a.cell.id, b.cell.id) : undefined
      draw({ a, b, start, end, lowStart, lowEnd, data })
    }
  }
}
