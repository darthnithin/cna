import { broadside, horizontal, plan, section, sides, tau, type Paint, type Point, type Profile, type Sculpt } from './parts.ts'

export function fighter(m: Sculpt, p: Paint) {
  // Monocoque spine. Each ordinate is [station, height, half beam, half depth].
  function frame([x, y, w, h]: number[]): Point[] {
    return Array.from({ length: 12 }, (_, i) => [
      x, y + Math.sin(tau * i / 12) * h, Math.cos(tau * i / 12) * w,
    ])
  }
  m.loft(p.body, [
    [-3.56, .096, .056, .076], [-3.12, .125, .119, .18], [-2.48, .124, .206, .286],
    [-2.36, .125, .223, .30], [-2.04, .123, .268, .354], [-.832, .07, .416, .528],
    [.401, .026, .49, .565], [1.824, 0, .45, .512], [2.27, 0, .418, .454],
    [2.4, 0, .406, .437], [2.598, 0, .334, .36],
  ].map(frame), [p.shadow, p.body, p.cream, p.accent, p.body, p.body, p.body, p.body, p.cream, p.accent])

  for (const s of sides) {
    // Thin cambered wing profiles are joined across the span. One army
    // has rounded wingtips, the other a squared planform.
    function foil([span, rear, front, y, thickness]: number[]) {
      const chord = front - rear
      return broadside(s * span, [
        [rear, y], [rear + .22 * chord, y + .694 * thickness],
        [front - .285 * chord, y + thickness], [front - .057 * chord, y + thickness * .615],
        [front, y], [front - .16 * chord, y - .54 * thickness],
        [rear + .25 * chord, y - .33 * thickness],
      ])
    }
    const stations = [
      [.254, -1.07, 1.216, -.232, .244], [.741, -.926, 1.202, -.188, .221],
      [2.32, -.704, 1.033, -.009, .155], [2.464, -.679, 1.01, .007, .146],
      [2.839, -.603, .959, .047, .127], [2.94, -.576, .943, .059, .12],
      ...(p.cw ? [[3.471, -.291, .794, .122, .104], [3.775, -.022, .571, .155, .078],
        [3.891, .142, .368, .167, .05]] : [[3.525, -.425, .845, .13, .096],
        [3.8, -.34, .792, .161, .079], [3.884, -.269, .648, .17, .065]]),
    ]
    m.loft(p.accent, stations.map(foil), [p.body, p.body, p.cream, p.accent, p.cream, p.body, p.body, p.accent])
    for (let i = 1; i <= 4; i++) {
      const a = foil(stations[i])[1], b = foil(stations[i + 1])[1]
      m.beam(p.shadow, a, b, .022, .018)
    }
    m.loft(p.body, [[.07, -3.49, -2.016, .14, .103], [1.036, -3.417, -2.392, .169, .075],
      [1.258, -3.307, -2.635, .184, .057], [1.319, -3.221, -2.829, .192, .045]].map(foil),
    [p.body, p.accent, p.accent])
    for (const z of [1.405, 1.764])
      m.rod(p.iron, [1.016, -.098, z * s], [1.302, -.098, z * s], .035, 6)
    // A bank of short exhaust stubs above each wing root.
    m.box(p.iron, 1.451, .146, s * .419, .849, .116, .094)
    for (let i = 0; i < 5; i++) {
      const x = 1.168 + i * .153
      m.rod(p.steel, [x, .148, s * .433], [x - .075, .132, s * .514], .057, 6)
    }
    m.oval(s === 1 ? 0x9c351e : 0x44765e, .416, .17, s * 3.827, .126, .052, .069, 6)
  }
  m.box(p.shadow, .037, -.519, 0, 1.08, .307, .607, .096, .06)
  m.box(p.soot, .581, -.535, 0, .045, .166, .474)

  const tail: Profile = [
    [-3.477, .157], [-3.42, .984], [-3.256, 1.184], [-3.021, 1.211],
    [-2.728, .99], [-2.155, .274],
  ]
  m.loft(p.body, [-.058, .058].map(z => broadside(z, tail)))
  for (const s of sides) {
    m.loft(p.accent, [.058, .071].map(z => broadside(s * z,
      [[-3.387, .439], [-3.36, .923], [-3.196, 1.126], [-3.144, .444]])))
  }
  // Raised canopy with stepped windscreen, segmented glazing and metal hoops.
  function canopy([x, w, h]: number[]) {
    const y = .409
    return section(x, [[-w, y], [-w, y + h * .41], [-w * .613, y + h * .878], [0, y + h],
      [w * .613, y + h * .878], [w, y + h * .41], [w, y]])
  }
  m.loft(p.glass, [
    [-1.271, .123, .175], [-.768, .31, .437], [-.703, .322, .45],
    [-.204, .36, .508], [-.145, .368, .509], [.389, .344, .463],
    [.45, .331, .432], [.741, .298, .138],
  ].map(canopy), [p.body, p.light, p.blue, p.light, p.glass, p.light, p.glass])
  m.beam(p.light, [-.726, .861, 0], [.414, .882, 0], .048, .053)
  m.beam(p.glint, [.469, .811, -.172], [.70, .604, -.161], .055, .039)
  m.rod(p.iron, [-1.023, .629, 0], [-1.135, 1.105, 0], .036, 5, .016)

  // Three pitched blades with picked-out tips. The plane is in flight.
  m.rod(p.iron, [2.55, 0, 0], [2.833, 0, 0], .10)
  for (let i = 0; i < 3; i++) {
    const t = tau * i / 3 + .319
    const blade = (r: number, w: number): Point[] => {
      const chord = (x: number, v: number): Point =>
        [x + v * .31, Math.sin(t) * r - v * Math.cos(t), Math.cos(t) * r + v * Math.sin(t)]
      return [chord(2.656, -w), chord(2.656, w), chord(2.723, w), chord(2.723, -w)]
    }
    m.loft(p.brass, [blade(.135, .049), blade(.672, .136), blade(1.248, .088), blade(1.398, .065)],
      [p.rubber, p.rubber, p.brass])
  }
  m.rod(p.accent, [2.677, 0, 0], [2.884, 0, 0], .286, 12, .221)
  m.rod(p.cream, [2.884, 0, 0], [3.046, 0, 0], .221, 12, .063)
}

export function ship(m: Sculpt, p: Paint) {
  // The ship is a waterline sculpt. Dark boot topping, flared hull,
  // raised forecastle and separate teak deck.
  const hull = (y: number, k: number) => horizontal(y, ([
    [-5, -.48], [-4.79, -.764], [-3.647, -.925], [-2.136, -.987],
    [2.306, -.987], [3.682, -.739], [4.591, -.382], [5.372, 0],
    [4.591, .382], [3.682, .739], [2.306, .987], [-2.136, .987],
    [-3.647, .925], [-4.79, .764], [-5, .48],
  ] as Profile).map(([x, z]) => [x * k, z * k]))
  m.loft(p.body, [
    hull(0, .925), hull(.143, .95), hull(.229, .96), hull(.653, 1), hull(.732, .996),
  ], [p.iron, p.accent, p.body, p.light])
  m.loft(p.boards, [hull(.732, .936), hull(.761, .936)])
  const forecastle: Profile = [
    [1.087, -.908], [2.334, -.908], [3.668, -.674], [4.509, -.367], [5.235, 0],
    [4.509, .367], [3.668, .674], [2.334, .908], [1.087, .908],
  ]
  m.loft(p.light, [.741, .899].map(y => horizontal(y, forecastle)))
  for (const s of sides) {
    for (let i = -4; i < 5; i++) {
      const x = i * .515
      m.rod(p.iron, [x, .503, .967 * s], [x, .503, .991 * s], .052, 6)
    }
    m.beam(p.iron, [4.813, .906, .127 * s], [4.028, .921, .275 * s], .046)
    m.drum(p.steel, 4.069, .959, .275 * s, .101, .115)
  }

  // Two forward twin mounts in a superfiring pair, two aft.
  function turret(x: number, y: number, dir: number) {
    m.drum(p.shadow, x, y + .145, 0, .422, .29, .417, 12)
    m.loft(p.body, [
      horizontal(y + .209, plan(x, 0, .881, .886, .14)),
      horizontal(y + .542, plan(x - .054 * dir, 0, .75, .788, .136)),
      horizontal(y + .629, plan(x - .054 * dir, 0, .641, .66, .097)),
    ], [p.body, p.light])
    m.box(p.accent, x - .136 * dir, y + .643, 0, .189, .03, .57)
    for (const s of sides) {
      const bore = (d: number): Point => [x + d * dir, y + .409 + .104 * d, .156 * s]
      m.rod(p.shadow, bore(.261), bore(.675), .112, 8, .086)
      m.rod(p.iron, bore(.651), bore(1.413), .066, 8, .057)
      m.rod(p.light, bore(.732), bore(.855), .076, 6)
    }
  }
  turret(3.11, .883, 1)
  turret(-3.824, .745, -1)
  m.box(p.shadow, 1.823, 1.132, 0, 1.164, .497, 1.047, .134, .046)
  m.box(p.shadow, -2.596, .994, 0, 1.285, .482, 1.091, .119, .036)
  turret(1.989, 1.355, 1)
  turret(-2.721, 1.225, -1)

  // Stepped bridge, dark glazed wheelhouse and a short rangefinder.
  m.box(p.body, -.441, .984, 0, 3.864, .49, 1.298, .197, .058)
  m.box(p.light, .804, 1.555, 0, 1.219, .775, 1.187, .168, .053)
  m.box(p.shadow, .841, 1.95, 0, 1.188, .142, 1.431, .146)
  m.box(p.blue, .885, 2.122, 0, .932, .246, 1.202, .176)
  m.box(p.light, .867, 2.293, 0, 1.155, .114, 1.331, .188)
  for (const z of [-.276, 0, .276]) m.box(p.body, 1.359, 2.115, z, .048, .254, .041)
  m.drum(p.body, 1.057, 2.436, 0, .251, .211)
  m.rod(p.iron, [1.106, 2.551, -.352], [1.106, 2.551, .352], .077)
  for (const x of [-.469, -1.606]) {
    const top = x > -1 ? 2.35 : 2.166
    const pipe = (y: number): Point => [x - .109 * (y - 1.2), y, 0]
    m.rod(p.body, pipe(1.211), pipe(top - .348), .355, 12, .324)
    m.rod(p.accent, pipe(top - .36), pipe(top - .154), .336, 12)
    m.rod(p.iron, pipe(top - .156), pipe(top), .37, 12)
    m.rod(p.soot, pipe(top), pipe(top + .025), .282, 12)
    for (const s of sides) {
      const z = s * .706
      m.loft(p.cream, [
        horizontal(1.182, plan(x - .069, z, .792, .215, .102)),
        horizontal(1.388, plan(x - .069, z, 1.022, .334, .163)),
      ])
      m.box(p.hide, x - .069, 1.401, z, .717, .034, .197, .091)
      m.box(p.light, x - .069, 1.428, z, .073, .041, .267)
    }
  }
  for (const s of sides) {
    m.rod(p.steel, [.305, 2.28, s * .449], [.175, 3.30, 0], .039, 6)
    m.rod(p.steel, [-1.927, 1.258, s * .459], [-2.039, 2.699, 0], .033, 6)
    m.rod(p.iron, [-2.04, 2.674, 0], [.173, 3.31, s * .061], .016, 5)
  }
  m.rod(p.iron, [.174, 2.246, 0], [.174, 3.703, 0], .064, 6, .03)
  m.rod(p.iron, [.174, 3.129, -.843], [.174, 3.129, .843], .04, 6)
  m.rod(p.iron, [-2.039, 2.569, -.527], [-2.039, 2.569, .527], .035, 6)
  m.box(p.accent, .003, 3.488, 0, .345, .186, .063)
  m.box(p.cream, -.17, 3.488, 0, .056, .186, .064)
}
