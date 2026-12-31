import { section, sides, type Paint, type Point, type Profile, type Sculpt } from './parts.ts'

/** A framed packing case, with corner cleats, stencilled bands and diagonal braces. */
function crate(m: Sculpt, p: Paint, x: number, floor: number, z: number, w: number, h: number, d: number) {
  const y = floor + h / 2
  m.box(p.boards, x, y, z, w, h, d, .038, .022)
  for (const s of sides) {
    const u = x + s * (w / 2 - .126)
    m.box(p.iron, u, y, z, .077, h + .018, d + .027)
    const side = z + s * (d / 2 + .023)
    for (const lift of [-1, 1]) m.box(p.grain, x, y + lift * (h / 2 - .058), side, w, .116, .055)
    m.beam(p.grain, [x - w / 2 + .199, floor + .125, side], [x + w / 2 - .199, floor + h - .125, side], .058, .105)
    m.box(p.hide, x, floor + h + .005, z + s * d / 6, w - .34, .011, .024)
  }
  m.box(p.accent, x, floor + h + .016, z, .246, .024, d - .048)
  m.box(p.cream, x + .154, floor + h + .017, z, .047, .025, d - .048)
}

function barrel(m: Sculpt, p: Paint, x: number, z: number, c: number) {
  m.drum(c, x, .559, z, .375, 1.118, .375, 12)
  for (const y of [.041, .399, .757, 1.109])
    m.drum(y === .757 ? p.webbing : p.iron, x, y, z, .399, .054, .399, 12)
  m.drum(c, x, 1.139, z, .345, .018, .345, 12)
  m.drum(p.brass, x + .198, 1.173, z - .076, .073, .056, .073, 6)
}

export function depot(m: Sculpt, p: Paint) {
  // Crates, rolled tarps, drums and jerry cans form a compact stepped pile.
  crate(m, p, -.591, .009, -.727, 2.118, .884, 1.322)
  crate(m, p, -.771, .009, .719, 1.756, .711, 1.268)
  crate(m, p, -.501, .914, -.667, 1.697, .769, 1.059)
  for (const z of [.421, .976]) {
    m.rod(p.shadow, [-1.489, .991, z], [-.048, .991, z], .273, 10)
    m.rod(p.canvas, [-1.522, .991, z], [-1.478, .991, z], .215, 10)
    for (const x of [-1.261, -.392]) m.rod(p.webbing, [x, .991, z], [x + .088, .991, z], .291, 10)
  }
  barrel(m, p, .979, -1.022, p.shadow)
  barrel(m, p, 1.261, -.178, p.accent)
  barrel(m, p, 1.162, .713, p.body)
  for (const z of [.395, .857, 1.319]) {
    m.box(p.shadow, .461, .411, z, .482, .822, .364, .039, .075)
    m.box(p.body, .461, .852, z, .418, .069, .292, .042)
    for (const v of sides)
      m.beam(p.light, [.222, .165, z - v * .112], [.222, .641, z + v * .112], .039)
    for (const x of [.329, .583]) m.box(p.iron, x, .917, z, .053, .136, .088)
    m.box(p.iron, .456, .981, z, .305, .049, .088)
  }
}

export function hq(m: Sculpt, p: Paint) {
  // Field command marquee. The canvas sags a little between supported ribs.
  const rib = (x: number, drop: number, width: number): Point[] => section(x, [
    [-width, 0], [-width, 1.055], [-.978, 1.237], [-.061, 1.892 - drop],
    [.061, 1.892 - drop], [.978, 1.237], [width, 1.055], [width, 0],
  ])
  m.loft(p.canvas, [rib(-1.623, 0, 1.106), rib(-.909, .073, 1.075), rib(-.143, 0, 1.106),
    rib(.571, .073, 1.075), rib(1.261, 0, 1.106)])
  for (const s of sides) {
    m.box(p.shadow, -.18, .096, s * 1.089, 2.91, .168, .068)
    m.rod(p.webbing, [-1.65, 1.068, s * 1.10], [1.276, 1.068, s * 1.10], .057)
    for (const x of [-1.553, -.143, 1.19]) {
      m.beam(p.webbing, [x, .071, s * 1.11], [x, 1.091, s * 1.11], .084, .052)
      m.beam(p.webbing, [x, 1.083, s * 1.124], [x, 1.939, 0], .09, .062)
      const peg: Point = [x + .11 * Math.sign(x), .046, s * 1.584]
      m.rod(p.cream, [x, 1.119, s * 1.108], peg, .017, 5)
      m.rod(p.iron, [peg[0], 0, peg[2]], [peg[0], .143, peg[2]], .032, 5)
    }
    for (const x of [-.851, .547]) {
      m.box(p.shadow, x, .646, s * 1.094, .739, .474, .046)
      m.box(p.blue, x, .651, s * 1.128, .652, .373, .037)
      m.box(p.webbing, x, .651, s * 1.157, .057, .383, .026)
      m.rod(p.webbing, [x - .39, .928, s * 1.138], [x + .39, .928, s * 1.138], .064)
    }
    m.beam(p.shadow, [-1.626, .083, s * 1.047], [-1.626, 1.119, s * 1.047], .079)
  }
  m.beam(p.webbing, [-1.671, 1.911, 0], [1.297, 1.911, 0], .094, .081)
  const door: Profile = [[-.49, .013], [-.49, 1.134], [0, 1.48], [.49, 1.134], [.49, .013]]
  m.loft(p.soot, [section(1.249, door), section(1.279, door)])
  for (const s of sides) {
    const flap: Profile = [[.501 * s, .054], [.072 * s, 1.424], [.586 * s, 1.137], [.751 * s, .042]]
    m.loft(p.webbing, [section(1.247, flap), section(1.35, flap)])
    m.box(p.leather, 1.357, .391, .569 * s, .037, .085, .362)
  }

  // Signal pennant and a small field radio on a packing case at the door.
  const z = -1.209
  m.rod(p.iron, [1.603, 0, z], [1.603, 3.108, z], .038, 8, .027)
  m.oval(p.brass, 1.603, 3.153, z, .074, .074, .074, 7)
  const flag = (x: number, y: number, h: number, dz: number): Point[] => [
    [x, y, z + dz], [x, y + h, z + dz], [x, y + h, z + dz + .036], [x, y, z + dz + .036],
  ]
  m.loft(p.accent, [
    flag(1.584, 2.437, .588, 0), flag(1.468, 2.44, .573, -.042),
    flag(1.089, 2.513, .531, -.152), flag(.682, 2.507, .498, -.016),
    flag(.49, 2.512, .479, -.01), flag(.304, 2.533, .456, -.055),
  ], [p.cream, p.accent, p.trim, p.cream, p.accent])
  crate(m, p, 1.874, .009, .832, .89, .604, .827)
  m.box(p.iron, 1.832, .856, .853, .434, .48, .646, .045, .042)
  m.box(p.shadow, 2.059, .835, .852, .034, .276, .542)
  for (const side of sides) m.rod(p.brass, [2.072, .824, .849 + side * .12], [2.112, .824, .849 + side * .12], .063)
  m.rod(p.iron, [1.82, 1.035, 1.062], [1.883, 1.79, 1.186], .017, 5)
}
