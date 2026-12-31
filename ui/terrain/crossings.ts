import { Batch, ink, lerp, mix, offset, point, type Point } from './geometry.ts'
import { apothem, flat, type Side, type Tile } from './layout.ts'

function channel(line: Batch, p: Point, q: Point, width: number, river: boolean) {
  const bank = ink(river ? 0x84ae9d : 0xb4b199)
  const wash = ink(river ? 0x35878a : 0x898c6b)
  const lit = ink(river ? 0x77b9b4 : 0xc8bf9d)
  line.strip(p, q, width * 1.47, bank, 0.016)
  line.strip(p, q, width, wash, 0.021)
  line.strip(p, q, width * 0.42, lit, 0.025)
  if (river) {
    for (const v of [p, q]) line.disk(offset(v, 0, 0.022, 0), width * 0.51, width * 0.51, wash)
  }
}

function hachures(line: Batch, s: Side, ground: Tile, cliff: boolean, ridge: boolean) {
  const level = cliff ? 0xa86637 : ridge ? 0xb1804d : 0xbe9058
  const color = ink(level)
  const { start, end, lowStart, lowEnd } = s
  line.strip(start, end, cliff ? 0.063 : 0.034, color, 0.012)
  const n = cliff ? 8 : ridge ? 6 : 5
  for (let i = 0; i < n; i++) {
    const from = ground === s.a
      ? lerp(start, end, (i + 0.5) / n)
      : lerp(lowStart, lowEnd, (i + 0.5) / n)
    const t = (cliff ? 0.19 : 0.11) * (i % 2 ? 0.69 : 1)
    const to = lerp(from, ground.p, t)
    to.y = mix(from.y, ground.p.y, t / (1 - flat))
    line.strip(from, to, cliff ? 0.057 : 0.049, color, 0.014, 0.18)
  }
}

/** Transport follows the line joining two centers. A river follows the
 * perpendicular printed side. Only an actual crossing gets bridge decking. */
export function drawCrossing(s: Side, line: Batch, transport: Batch) {
  const { a, b, data, start, end, lowStart, lowEnd } = s
  if (!b || !data || !a.p.y) return
  const f = data.features
  if (b.p.y && a.cell.country !== b.cell.country) {
    for (let i = 0; i < 3; i++)
      line.strip(lerp(start, end, i / 3), lerp(start, end, (i + 0.63) / 3), 0.042, ink(0x9b5841), 0.018)
  }
  if (!f.length) return
  const major = f.includes('major-river'), minor = f.includes('minor-river')
  const inlet = f.includes('lake') || f.includes('coast')
  const width = major ? 0.184 : minor ? 0.103 : inlet ? 0.155 : 0
  if (width) channel(line, start, end, width, true)
  if (f.includes('wadi')) channel(line, start, end, 0.045, false)
  const cliff = f.includes('escarpment'), ridge = f.includes('ridge')
  // Keep coastal cliff markings on the dry rim of the model.
  if (cliff || ridge || f.includes('slope')) hachures(line, s, b.p.y ? b : a, cliff, ridge)
  if (!b.p.y) return

  const road = f.includes('road'), rail = f.includes('railroad')
  const future = f.includes('unfinished-road'), extension = f.includes('unfinished-railroad')
  const track = f.includes('track')
  if (!(road || rail || future || extension || track)) return
  const dx = (b.p.x - a.p.x) / (2 * apothem)
  const dz = (b.p.z - a.p.z) / (2 * apothem)
  const high = (start.y + end.y) / 2, low = (lowStart.y + lowEnd.y) / 2
  const sharing = (rail || extension) && (road || future || track)
  const slot = sharing ? (dx > 0 ? 0.071 : -0.071) : 0
  const at = (t: number, lateral: number, rise: number, gauge = 0) => {
    const centerDistance = 2 * Math.min(t, 1 - t)
    const edgeFraction = Math.max(0, (centerDistance - flat) / (1 - flat))
    // A narrow ramp carries the road across a high side. Use the higher lip
    // until it can meet the flat center of the lower hex without clipping.
    const y = t <= 0.5 ? mix(a.p.y, high, edgeFraction)
      : mix(b.p.y, Math.max(low, high), edgeFraction)
    // Parallel routes converge at junctions. The two irons keep their gauge.
    const w = lateral * Math.min(1, centerDistance / flat) + gauge
    const camber = Math.min(0.048, (Math.abs(end.y - start.y) + Math.abs(high - low)) * 0.24)
    return point(mix(a.p.x, b.p.x, t) - dz * w, y + rise + camber * centerDistance,
      mix(a.p.z, b.p.z, t) + dx * w)
  }
  const bar = (t: number, w: number, length: number, thickness: number, color: number, y: number) => {
    const p = at(t, w, y)
    transport.strip(offset(p, -dz * length, 0, dx * length),
      offset(p, dz * length, 0, -dx * length), thickness, ink(color))
  }
  const trace = (lateral: number, y: number, size: number, color: number, gauge = 0) => {
    let from = at(0, lateral, y, gauge)
    for (const t of [flat / 2, 0.5, 1 - flat / 2, 1]) {
      const to = at(t, lateral, y, gauge)
      transport.strip(from, to, size, ink(color))
      from = to
    }
  }
  if (width && (road || rail || track)) {
    const run = width * 0.57 + 0.035
    const left = 0.5 - run, right = 0.5 + run
    const deck = sharing ? 0.28 : 0.164
    for (const t of [left, right]) {
      transport.strip(at(t, 0, 0.033), at(0.5, 0, 0.033), deck, ink(0x665240))
      transport.strip(at(t, 0, 0.036), at(0.5, 0, 0.036), deck - 0.031, ink(0xd8b980))
      bar(t, 0, deck * 0.57, 0.05, 0x714c36, 0.038)
    }
  }
  const floor = width ? 0.042 : 0.023
  if (road) {
    trace(-slot, floor, 0.101, 0x905233)
    trace(-slot, floor + 0.005, 0.047, 0xf7d49a)
  } else if (future || track) {
    const n = future ? 6 : 7
    for (let i = 0; i < n; i++) {
      const p = at((i + 0.13) / n, -slot, floor), q = at((i + 0.78) / n, -slot, floor)
      transport.strip(p, q, future ? 0.062 : 0.028, ink(future ? 0x995632 : 0x9d794f))
      if (future) transport.strip(p, q, 0.019, ink(0xf7d49a), 0.005)
    }
  }
  if (rail || extension) {
    const steel = rail ? 0x302f2a : 0x6d6552
    if (rail) {
      trace(slot, floor + 0.003, 0.093, 0xc6ad82)
      for (let i = 0; i < 14; i++) bar((i + 0.5) / 14, slot, 0.064, 0.023, 0x4a3929, floor + 0.008)
      trace(slot, floor + 0.012, 0.018, steel, -0.026)
      trace(slot, floor + 0.012, 0.018, steel, 0.026)
    } else {
      for (let i = 0; i < 8; i++) {
        transport.strip(at(i / 8, slot, floor), at((i + 0.68) / 8, slot, floor), 0.034, ink(steel))
        bar((i + 0.34) / 8, slot, 0.047, 0.018, steel, floor + 0.004)
      }
    }
  }
}
