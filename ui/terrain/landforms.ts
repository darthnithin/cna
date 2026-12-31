import { Batch, hash, ink, lerp, offset, point, type Paint, type Point } from './geometry.ts'
import type { Tile } from './layout.ts'

const tau = Math.PI * 2

function along(p: Point, angle: number, x: number, z: number, rise = 0) {
  const c = Math.cos(angle), s = Math.sin(angle)
  return offset(p, x * c - z * s, rise, x * s + z * c)
}

/** Details sit between the six spokes used by roads, leaving room at center
 * for a unit base. The turns put corners of the hex along those free sectors. */
function spot(t: Tile, j: number, distance = 0.411) {
  const angle = (0.5 + Math.floor(6 * t.random) + j) * tau / 6
  return along(t.p, angle, distance, 0)
}

function rock(g: Batch, p: Point, radius: number, height: number, seed: number, color: Paint) {
  const n = height > 0.12 ? 6 : 4
  const top = g.vertex(offset(p, (seed - 0.5) * radius, height, radius * 0.17), color, 1.28)
  for (let i = 0; i < n; i++) {
    const a = tau * (i / n + seed)
    const r = radius * (0.76 + 0.32 * hash(i, seed * 100))
    g.vertex(offset(p, Math.cos(a) * r, -0.003, Math.sin(a) * r * 0.78), color, 0.78 + 0.2 * (i % 2))
  }
  for (let i = 0; i < n; i++) g.face(top, top + 1 + (i + 1) % n, top + 1 + i)
}

function dune(g: Batch, p: Point, angle: number, width: number, height: number, drift: number) {
  // One shallow windward face and a darker concave slip face. Both taper
  // to horns at the ends of a curved, asymmetric spine.
  const sand = ink(0xefc687)
  let prior = 0
  for (let i = 0; i < 6; i++) {
    const t = i * 0.4 - 1
    const v = 1 - t * t * 0.95
    const x = t * width
    const z = drift + 0.126 * t * t
    const left = g.vertex(along(p, angle, x, z - 0.19 * v, -0.003), sand, 0.91)
    g.vertex(along(p, angle, x, z, height * v), sand, 1.11)
    g.vertex(along(p, angle, x, z + 0.074 * v, -0.002), ink(0xc58450))
    if (i) {
      g.face(prior, prior + 1, left)
      g.face(left, prior + 1, left + 1)
      g.face(prior + 1, prior + 2, left + 1)
      g.face(left + 1, prior + 2, left + 2)
    }
    prior = left
  }
}

function box(g: Batch, p: Point, width: number, depth: number, rise: number, angle: number,
  wall: Paint, roof: Paint) {
  const a = along(p, angle, -width, -depth), b = along(p, angle, width, -depth)
  const c = along(p, angle, width, depth), d = along(p, angle, -width, depth)
  const e = offset(a, 0, rise, 0), f = offset(b, 0, rise, 0)
  const h = offset(c, 0, rise, 0), j = offset(d, 0, rise, 0)
  g.quad(a, b, f, e, wall, 0.95)
  g.quad(b, c, h, f, wall, 0.81)
  g.quad(c, d, j, h, wall)
  g.quad(d, a, e, j, wall)
  g.quad(e, j, h, f, roof)
}

function palm(g: Batch, base: Point, size: number, angle: number) {
  const h = size * 0.18
  box(g, base, 0.012, 0.012, h, angle, ink(0x855d37), ink(0x8b7035))
  const top = offset(base, 0, h, 0)
  for (let j = 0; j < 6; j++) {
    const a = angle + j * tau / 6
    const tip = along(top, a, 0.105 * size, 0, -0.044)
    const joint = along(top, a, 0.052 * size, 0.031 * size, 0.027)
    g.tri(top, joint, tip, ink(j % 2 ? 0x627748 : 0x7e8748))
    g.tri(top, tip, along(top, a, 0.042 * size, -0.025 * size, 0.024), ink(0x526c45))
  }
}

function settlement(g: Batch, t: Tile) {
  const kind = t.cell.settlement
  if (!kind) return
  if (kind === 'oasis' || kind === 'bir') {
    const oasis = kind === 'oasis'
    const well = spot(t, 0, 0.37)
    const size = oasis ? 0.144 : 0.075
    g.disk(offset(well, 0, 0.008, 0), size + 0.034, size + 0.018, ink(oasis ? 0x8a9d62 : 0x9f805f))
    g.disk(offset(well, 0, 0.012, 0), size, size * 0.82, ink(0x4d9286))
    palm(g, offset(well, -0.068, 0, 0.044), 1.14, t.random)
    if (oasis) palm(g, offset(well, 0.1, 0, -0.053), 0.8, t.random * 2)
    return
  }
  const urban = kind === 'major-city'
  const n = urban ? 12 : 3
  for (let j = 0; j < n; j++) {
    const hue = hash(j, t.random * 5000)
    const sector = (urban ? Math.floor(j / 2) : 0) + Math.floor(t.random * 6)
    const angle = (.5 + sector) * tau / 6
    const o = along(t.p, angle, .756, 0)
    const home = along(o, angle, (hue - .5) * .025, ((urban ? (j % 2) - 0.5 : j - 1) * .136), -.054)
    const height = urban ? 0.085 + 0.142 * hue : 0.062 + hue * 0.064
    const wall = ink(0xd3ad7f), roof = ink(hue > 0.27 ? 0xffedc7 : 0xce885b)
    box(g, home, .055, .049 + .012 * hue, height + .035, angle, wall, roof)
    const top = offset(home, 0, height + .035, 0)
    box(g, top, .059, .056 + .011*hue, .009, angle, wall, roof)
    for (const dir of [1,-1]) {
      box(g, along(top, angle, .055*dir, -.012, -.047), .002, .011, .031, angle, ink(0x694b39), wall)
      box(g, along(top, angle, .055*dir, .022, -.041), .002, .009, .025, angle, ink(0x79543f), wall)
    }
    if (urban && j === 3) {
      const tower = top
      box(g, tower, 0.03, 0.03, 0.134, angle, ink(0xf5ddb3), ink(0xc7a074))
      rock(g, offset(tower, 0, 0.134, 0), 0.051, 0.076, hue, ink(0x47817c))
    }
  }
}

function farm(g: Batch, t: Tile) {
  const a = 0.24 + 0.33 * t.random
  const crops = [0xbac682, 0x8d9d59, 0xc5bd7e, 0xa8b777, 0x9eac67]
  for (let i = 0; i < 4; i++) {
    const z = (i - 1.5) * 0.185
    const hue = Math.floor(hash(i, t.random * 1100) * crops.length)
    const x = 0.28 + 0.103 * hash(hue + 1, i)
    g.strip(along(t.p, a, -x, z), along(t.p, a, x, z), 0.166, ink(crops[hue]), 0.005)
    if (i % 2) g.strip(along(t.p, a, -x, z + 0.088), along(t.p, a, x, z + 0.088),
      0.013, ink(0x789789), 0.007)
  }
  if (t.random < 0.18) palm(g, spot(t, 3), 0.98, a)
}

function quay(g: Batch, t: Tile) {
  if (!t.cell.port) return
  const i = t.across.findIndex(n => n && !n.p.y)
  if (i < 0) return
  const m = lerp(t.corners[i], t.corners[(i + 1) % 6], 0.5)
  const dir = Math.atan2(m.z - t.p.z, m.x - t.p.x)
  for (const d of [-0.138, 0.1]) {
    const dock = along(m, dir, 0.154, d)
    dock.y = 0
    box(g, dock, 0.205, 0.041, m.y + 0.016, dir, ink(0x91745b), ink(0xe3d3ad))
  }
}

export function buildings(g: Batch, t: Tile) {
  if (t.cell.settlement !== 'oasis' && t.cell.settlement !== 'bir') settlement(g, t)
  quay(g, t)
}
export function landforms(g: Batch, t: Tile) {
  if (t.cell.settlement === 'oasis' || t.cell.settlement === 'bir') settlement(g, t)
  const r = t.random
  const type = t.cell.terrain
  if (type === 'mountain' || type === 'rough') {
    const peak = type === 'mountain'
    const n = peak ? 4 : 2 + Number(r > 0.76)
    for (let i = 0; i < n; i++) {
      const k = hash(i, r * 2343)
      const p = spot(t, (t.cell.settlement ? 2 : 0) + i, peak ? 0.392 : 0.417)
      const base = peak ? 0.209 + 0.056 * k : 0.091 + 0.125 * k
      const h = peak ? 0.228 + 0.359 * k : 0.055 + 0.124 * k
      rock(g, p, base, h, k, ink(peak ? 0xb7855e : 0xc99a6d))
      if (peak || i === 0) rock(g, offset(p, -0.064, 0, -0.12), 0.084, h * 0.51, r, ink(0xb67c54))
    }
  } else if (type === 'desert') {
    const angle = -0.34 + 0.41 * r
    dune(g, t.p, angle, 0.314 + 0.136 * r, 0.092 + r * 0.045, -0.24)
    if (r > 0.19) dune(g, t.p, angle, 0.389 - r * 0.072, 0.097, 0.197)
  } else if (type === 'gravel' || (type === 'clear' && r < 0.086 && !t.cell.settlement)) {
    const n = type === 'gravel' ? 7 : 3
    for (let i = 0; i < n; i++) {
      const k = hash(i, 1 + r * 7000)
      const p = spot(t, i, 0.34 + 0.16 * k)
      rock(g, p, 0.025 + 0.046 * k, 0.018 + 0.03 * k, k, ink(0xb3906b))
    }
  } else if (type === 'marsh') {
    // Polygonal salt crust, with the warmer dry silt showing through its cracks.
    for (let i = 0; i < 6; i++) {
      const p = spot(t, i, 0.32 + 0.06 * hash(i, 16))
      const q = spot(t, i + 1, 0.32 + 0.06 * hash((i + 1) % 6, 16))
      g.strip(p, q, 0.016, ink(0xb9ae89), 0.004)
      if (i % 2) g.strip(p, spot(t, i, 0.54), 0.013, ink(0xb9ae89), 0.004)
    }
  } else if (type === 'vegetation') {
    for (let j = 0; j < 6; j++) palm(g, spot(t, j), 0.81 + 0.42 * hash(j, 31), r + j)
  } else if (type === 'delta') farm(g, t)
  else if (type === 'swamp') {
    for (let j = 0; j < 4; j++) {
      const p = spot(t, j, 0.34)
      g.disk(point(p.x, p.y + 0.004, p.z), 0.132, 0.062, ink(0x8ba695))
      for (let i = -1; i <= 1; i++) {
        const x = p.x + i * 0.036
        g.tri(point(x, p.y, p.z), point(x + 0.013, p.y, p.z),
          point(x + i * 0.026, p.y + 0.12, p.z - 0.021), ink(0x758458))
      }
    }
  }
}
