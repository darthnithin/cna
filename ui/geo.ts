import { cell, cells } from '../src/world/map.ts'

/** One shared pointy-top grid, with Malta as a separate inset north of A.
 * X increases east, Z south, Y above the board. The map's axial q already
 * accounts for all five sheet joins and odd rows. */
export const HEX_RADIUS = 1
const width = Math.sqrt(3) * HEX_RADIUS
const height = 1.5 * HEX_RADIUS
export function center(id: string) {
  const c = cell(id), inset = c.sheet === 'M'
  return {
    x: width * (c.q + c.row / 2 + (inset ? 18 : 0) - 83),
    z: height * (31 - c.row - (inset ? 56 : 0)),
  }
}

/** Cube rounding avoids per-mousemove triangle scans of the terrain.
 * Test both grids, then reject missing, cropped and exterior cells. */
const reverse = new Map<string, string>()
for (const c of cells.values()) reverse.set((c.sheet === 'M' ? 'M' : '') + c.q + '/' + c.row, c.id)
export function atPoint(x: number, z: number): string | null {
  for (const inset of [false, true]) {
    const r = 31 - z / height - (inset ? 56 : 0)
    const q = x / width + 83 - (inset ? 18 : 0) - r / 2
    const s = -q - r
    let a = Math.round(q), b = Math.round(r)
    const c = Math.round(s)
    const da = Math.abs(a - q), db = Math.abs(b - r), dc = Math.abs(c - s)
    if (da > db && da > dc) a = -b - c
    else if (db > dc) b = -a - c
    const hit = reverse.get((inset ? 'M' : '') + a + '/' + b)
    if (hit) return hit
  }
  return null
}
