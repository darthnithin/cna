import { broadside, horizontal, plan, section, sides, type Paint, type Point, type Profile, type Sculpt } from './parts.ts'

function wheel(m: Sculpt, p: Paint, x: number, y: number, z: number, r: number, width: number) {
  const dir = Math.sign(z)
  const face = z + dir * width / 2
  const disc = (c: number, a: number, b: number, radius: number, n: number) =>
    m.rod(c, [x, y, face + dir * a], [x, y, face + dir * b], radius, n)
  disc(p.rubber, -width, 0, r, 16)
  disc(p.shadow, -.01, .027, r * .67, 12)
  disc(p.body, .025, .05, r * .5, 12)
  disc(p.iron, .048, .10, r * .26, 8)
  disc(p.steel, .096, .115, r * .14, 6)
}

export function tank(m: Sculpt, p: Paint) {
  // Raised end sprockets, low idlers and the exposed shoes of the two tracks.
  const track: Profile = [
    [-2.48, .80], [-2.38, 1.04], [2.18, 1.04], [2.33, .84],
    [2.22, .49], [1.73, .02], [-1.86, .02], [-2.39, .49],
  ]
  m.box(p.iron, -.09, .79, 0, 4.2, .76, 2.15, .23)
  for (const s of sides) {
    m.loft(p.rubber, [.83, 1.32].map(z => broadside(z * s, track)))
    for (const y of [.06, 1.02]) {
      for (let x = -1.77; x <= 1.78; x += .32)
        m.box(p.iron, x, y, 1.09 * s, .22, .12, .55)
    }
    for (const end of sides) {
      for (let i = 0; i < 3; i++) {
        const x = -.08 + end * (1.89 + i * .18)
        m.beam(p.steel, [x, .10 + .18 * i, .81 * s], [x, .10 + .18 * i, 1.38 * s], .11)
      }
    }
    const gears = p.cw ? 4 : 6
    for (let i = 0; i < gears; i++) {
      const r = p.cw ? .415 : .29, x = -.09 + (i + .5 - gears / 2) * 3.43 / gears
      m.rod(p.shadow, [x, .13 + r, 1.30 * s], [x, .13 + r, 1.36 * s], r, 10)
      m.rod(p.body, [x, .13 + r, 1.36 * s], [x, .13 + r, 1.391 * s], r * .69, 8)
      m.rod(p.iron, [x, .13 + r, 1.39 * s], [x, .13 + r, 1.427 * s], r * .35, 6)
    }
    for (const x of [-2.12, 1.96]) {
      m.rod(p.steel, [x, .71, 1.31 * s], [x, .71, 1.37 * s], .275, 10)
      m.rod(p.iron, [x, .71, 1.37 * s], [x, .71, 1.42 * s], .13, 8)
    }
    m.box(p.light, -.08, 1.085, s * 1.09, 4.98, .15, .69, .085, .04)
  }

  // Sloped glacis and rear engine deck.
  m.loft(p.body, [
    horizontal(.97, plan(-.06, 0, 4.92, 2.12, .24)),
    horizontal(1.22, plan(-.09, 0, 4.9, 2.33, .22)),
    horizontal(1.63, plan(-.27, 0, 4.02, 2.09, .19)),
  ], [p.shadow, p.body])
  m.box(p.iron, -1.81, 1.65, 0, .79, .06, 1.39, .05)
  for (let i = 0; i < 6; i++) m.box(p.steel, -2.13 + i * .129, 1.69, 0, .069, .051, 1.30)
  m.rod(p.canvas, [-2.34, 1.66, -.9], [-2.34, 1.66, .9], .21)
  for (const s of sides) {
    const z = s * .77
    m.rod(p.leather, [-2.34, 1.66, .51 * s], [-2.34, 1.66, .62 * s], .222)
    m.box(p.shadow, -1.64, 1.36, s * 1.25, 1.2, .37, .33, .045)
    m.box(p.body, -1.64, 1.56, s * 1.25, 1.24, .08, .36)
    for (const x of [-1.99, -1.31]) m.box(p.leather, x, 1.38, s * 1.25, .082, .46, .355)
    m.box(p.accent, 1.59, 1.172, s * 1.245, .33, .025, .34)
    m.box(p.cream, 1.80, 1.172, s * 1.245, .076, .025, .34)
    m.rod(p.iron, [1.95, 1.44, z], [2.22, 1.48, z], .145)
    m.rod(p.cream, [2.22, 1.48, z], [2.25, 1.49, z], .108)
    m.box(p.shadow, 1.56, 1.67, s * .41, .29, .12, .48, .04)
    m.box(p.blue, 1.69, 1.705, s * .41, .055, .07, .374)
  }

  // Contrasting turret band and commander cupola. The two armies have
  // different turret castings and running gear, even in monochrome.
  m.drum(p.iron, .04, 1.70, 0, .97, .17, .97, 12)
  const cut = p.cw ? .54 : .21
  m.loft(p.body, [
    horizontal(1.74, plan(.01, 0, 2.27, 1.93, cut)),
    horizontal(1.92, plan(.03, 0, 2.27, 1.98, cut)),
    horizontal(2.22, plan(.04, 0, 2.09, 1.87, cut)),
    horizontal(2.39, plan(.04, 0, 2.00, 1.81, cut)),
    horizontal(2.49, plan(.04, 0, 1.81, 1.62, cut)),
  ], [p.shadow, p.body, p.accent, p.light])
  m.box(p.shadow, 1.11, 2.085, 0, .49, .63, .89, .13, .12)
  m.rod(p.iron, [1.24, 2.12, 0], [1.59, 2.145, 0], .238, 10, .20)
  m.rod(p.body, [1.56, 2.145, 0], [3.74, 2.275, 0], .145, 10, .115)
  m.rod(p.light, [1.59, 2.145, 0], [1.73, 2.153, 0], .17)
  m.rod(p.iron, [3.58, 2.265, 0], [3.88, 2.284, 0], p.cw ? .144 : .18)
  m.rod(p.soot, [3.88, 2.284, 0], [3.9, 2.285, 0], .094)
  m.drum(p.shadow, -.29, 2.51, .26, .413, .14)
  m.drum(p.iron, -.29, 2.61, .26, .378, .095)
  m.drum(p.light, -.29, 2.69, .26, .398, .10, .34)
  m.box(p.iron, -.29, 2.77, .26, .28, .065, .063)
  m.box(p.shadow, .39, 2.52, -.37, .47, .10, .45, .08)
  m.box(p.light, .39, 2.58, -.37, .425, .047, .407, .08)
  m.drum(p.iron, -.61, 2.59, -.5, .075, .23)
  m.rod(p.iron, [-.61, 2.67, -.5], [-.83, 3.51, -.5], .026, 5, .013)
}

export function truck(m: Sculpt, p: Paint) {
  // Chassis, differentials and mudguards.
  m.box(p.iron, 0, .80, 0, 5.14, .41, 1.34)
  m.box(p.shadow, -1.02, 1.03, 0, 3.25, .19, 2.07)
  for (const x of [-1.99, -.85, 1.90]) {
    m.rod(p.iron, [x, .535, -1], [x, .535, 1], .105)
    for (const s of sides) wheel(m, p, x, .54, .905 * s, .54, .375)
  }
  for (const s of sides) {
    m.box(p.body, 1.95, 1.126, .896 * s, 1.435, .16, .564, .115, .048)
    m.box(p.iron, .67, .593, .944 * s, 1.10, .116, .38)
    m.box(p.shadow, -.035, .787, .814 * s, .52, .42, .32, .04)
    m.box(p.iron, -2.56, .666, .893 * s, .087, .702, .407)
  }
  m.box(p.iron, 2.671, .687, 0, .235, .20, 2.19, .034)
  m.box(p.body, 2.692, .808, 0, .183, .08, 2.196)
  m.box(p.body, 1.979, 1.39, 0, 1.253, .88, 1.416, .079, .138)
  m.box(p.soot, 2.609, 1.346, 0, .034, .677, 1.153)
  for (let i = -4; i <= 4; i++) m.box(p.steel, 2.641, 1.341, .122 * i, .047, .637, .046)
  for (const s of sides) {
    m.rod(p.iron, [2.31, 1.349, .844 * s], [2.567, 1.349, .844 * s], .154)
    m.rod(p.cream, [2.563, 1.349, .844 * s], [2.594, 1.349, .844 * s], .122, 8, .107)
    for (let i = 0; i < 4; i++) m.box(p.shadow, 1.66 + i * .124, 1.484, .71 * s, .056, .283, .033)
  }

  // The panes form a solid wraparound insert under the overhanging cab roof.
  m.box(p.body, .843, 1.335, 0, 1.281, 1.15, 1.907, .09, .055)
  m.loft(p.blue, [
    horizontal(1.871, plan(.837, 0, 1.277, 1.841, .06)),
    horizontal(2.48, plan(.708, 0, 1.047, 1.798, .06)),
  ])
  for (const i of [-1, 0, 1]) m.beam(p.body, [1.472, 1.882, .871 * i], [1.228, 2.47, .832 * i], .077, .10)
  for (const s of sides) {
    m.box(p.body, .329, 2.188, .88 * s, .26, .651, .13)
    m.box(p.accent, .8, 1.64, .965 * s, .73, .195, .041)
    m.box(p.cream, .8, 1.766, .966 * s, .73, .051, .044)
    m.box(p.steel, .456, 1.44, .993 * s, .194, .045, .084)
    m.beam(p.iron, [1.28, 2.05, .873 * s], [1.289, 2.277, 1.19 * s], .045)
    m.box(p.iron, 1.28, 2.275, 1.198 * s, .08, .225, .155, .029)
    m.box(p.glint, 1.227, 2.279, 1.198 * s, .026, .175, .105)
  }
  m.box(p.body, .769, 2.54, 0, 1.399, .19, 2.034, .127, .068)
  m.box(p.accent, .745, 2.64, 0, .34, .022, 1.872)
  m.box(p.cream, .97, 2.64, 0, .076, .022, 1.872)

  // Arched canvas tilt held by four webbing straps over the wooden bed.
  const tilt = (k: number): Profile => [
    [-k, 1.55], [-k, 2.28], [-.81 * k, 2.58], [-.48, 2.71 + k - 1],
    [.48, 2.71 + k - 1], [.81 * k, 2.58], [k, 2.28], [k, 1.55],
  ]
  m.loft(p.canvas, [-2.61, .069].map(x => section(x, tilt(.99))))
  for (const x of [-2.513, -1.695, -.865, -.038])
    m.loft(p.webbing, [x - .045, x + .045].map(h => section(h, tilt(1.023))))
  m.box(p.shadow, -1.277, 1.415, 0, 2.857, .61, 2.15)
  for (const s of sides) {
    for (const y of [1.291, 1.564]) m.box(p.body, -1.28, y, s * 1.079, 2.805, .227, .026)
    for (const x of [-2.51, -1.692, -.865, -.037]) m.box(p.light, x, 1.421, s * 1.107, .084, .641, .06)
  }
  m.box(p.shadow, -2.628, 2.076, 0, .058, .666, 1.34)
  m.rod(p.webbing, [-2.659, 2.423, -.723], [-2.659, 2.423, .723], .108)
  m.rod(p.rubber, [-2.688, 1.349, 0], [-2.953, 1.349, 0], .464, 12)
  m.rod(p.body, [-2.943, 1.349, 0], [-2.982, 1.349, 0], .252)
  m.rod(p.iron, [-2.98, 1.349, 0], [-3.02, 1.349, 0], .117)
}

export function artillery(m: Sculpt, p: Paint) {
  // Split trails, ground spades, axle and central trunnion.
  for (const s of sides) {
    m.beam(p.shadow, [-.05, .78, .306 * s], [-2.9, .225, 1.18 * s], .31, .304)
    m.beam(p.body, [-.15, .915, .334 * s], [-2.86, .364, 1.162 * s], .27, .093)
    m.box(p.iron, -2.935, .174, 1.178 * s, .435, .348, .612, .085, .049)
    m.box(p.light, -2.978, .39, 1.184 * s, .263, .09, .384)
    m.beam(p.steel, [-2.31, .57, .993 * s], [-.75, .88, .532 * s], .077)
    wheel(m, p, 0, .704, 1.011 * s, .704, .385)
  }
  m.rod(p.iron, [0, .706, -1.159], [0, .706, 1.159], .208)
  m.drum(p.iron, -.17, .783, 0, .614, .225)
  m.drum(p.body, -.17, .989, 0, .572, .205, .472)
  m.box(p.shadow, -.237, 1.149, 0, 1.035, .581, .982, .09)
  m.rod(p.steel, [-.294, 1.346, -.721], [-.294, 1.346, .721], .272)

  // Sloping mantlet with a genuine opening on either side of the barrel.
  function shield(z: number, y: number, x: number): Point { return [x - .265 * (y - .7), y, z] }
  for (const s of sides) {
    const half: Profile = [
      [.318, .614], [1.211, .614], [1.36, .986], [1.36, 1.95],
      [1.03, 2.247], [.469, 2.247], [.318, 1.953],
    ]
    m.loft(p.body, [.56, .685].map(x => half.map(([z, y]) => shield(s * z, y, x))))
    for (const [y, h, tint] of [[1.666, .17, p.accent], [1.794, .056, p.cream]]) {
      m.loft(tint, [.671, .72].map(x => [
        shield(s * .326, y - h / 2, x), shield(s * 1.354, y - h / 2, x),
        shield(s * 1.354, y + h / 2, x), shield(s * .326, y + h / 2, x),
      ]))
    }
    m.beam(p.light, shield(s * .49, 2.247, .624), shield(s * 1.02, 2.247, .624), .136, .065)
    m.beam(p.shadow, [-1.043, .809, s * .575], shield(s * .886, 1.897, .57), .085)
    for (const z of [.467, 1.145]) m.rod(p.iron, shield(s * z, 1.076, .661), shield(s * z, 1.076, .736), .048, 6)
  }
  m.box(p.body, .566, .816, 0, .181, .437, .779)
  const bore = (x: number, off = 0): Point => [x, 1.495 + .225 * x + off, 0]
  m.rod(p.iron, bore(-1.43), bore(.851), .253, 10, .18)
  m.box(p.iron, -1.246, 1.228, 0, .526, .48, .593, .067, .05)
  m.rod(p.brass, bore(-1.588), bore(-1.484), .168)
  m.rod(p.shadow, bore(-1.036, -.317), bore(1.521, -.317), .138)
  m.rod(p.nickel, bore(1.521, -.317), bore(1.848, -.317), .097)
  m.rod(p.body, bore(.819), bore(3.425), .172, 10, .123)
  m.rod(p.light, bore(.914), bore(1.105), .211)
  m.rod(p.iron, bore(3.225), bore(3.658), .193, 10)
  m.rod(p.soot, bore(3.65), bore(3.678), .119)
  for (const x of [3.315, 3.524]) m.rod(p.soot, [x, bore(x)[1], -.202], [x, bore(x)[1], .202], .066)
  m.rod(p.iron, [-.863, 1.444, .081], [-.863, 1.444, .915], .076)
  m.rod(p.brass, [-.863, 1.444, .871], [-.863, 1.444, .929], .208, 10)
  m.rod(p.iron, [-.863, 1.444, .926], [-.863, 1.444, .942], .148, 10)
  m.rod(p.leather, [-.95, 1.55, .931], [-.95, 1.55, 1.132], .046)
}
