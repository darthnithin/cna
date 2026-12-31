import { broadside, horizontal, plan, section, sides, type Paint, type Point, type Profile, type Sculpt } from './parts.ts'
import { gunCarrier } from './armor.ts'

export function wheel(m: Sculpt, p: Paint, x: number, y: number, z: number, r: number, width: number) {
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

// Convoys record origin, class and cargo, without prescribing a make.
// Use period cab families. A full canvas tilt conceals mixed deliveries,
// and an open bed distinguishes a return journey from a loaded truck.
export function truck(m: Sculpt, p: Paint, variant = '') {
  const [size, load] = variant.split(':')
  const light = size === 'light',
    heavy = size === 'heavy'
  const forward = p.cw || (p.nation === 'it' && size === 'medium')
  const back = light ? -2.16 : heavy ? -3.18 : -2.685
  const front = forward ? 0.579 : 0.096
  const tandem = heavy && p.nation !== 'it'
  const axles = tandem ? [-2.275, -1.124, 1.9] : [light ? -1.315 : heavy ? -2.02 : -1.68, 1.9]
  const mid = (back + 2.6) / 2
  m.box(p.iron, mid, 0.8, 0, 2.6 - back, 0.41, 1.34)
  for (const x of axles) {
    m.rod(p.iron, [x, 0.535, -1], [x, 0.535, 1], 0.105)
    for (const s of sides) {
      if (x < 0 && !light && !p.cw) m.rod(p.rubber, [x, 0.54, s * 0.438], [x, 0.54, s * 0.717], 0.539, 16)
      wheel(m, p, x, 0.54, 0.905 * s, 0.54, 0.375)
    }
  }
  for (const s of sides) {
    m.box(p.body, 1.95, 1.17, 0.938 * s, 1.435, 0.154, 0.532, 0.102, 0.048)
    m.box(p.iron, forward ? 0.98 : 0.67, 0.593, 0.944 * s, forward ? 0.627 : 1.1, 0.116, 0.38)
    m.box(p.shadow, -0.035, 0.787, 0.814 * s, 0.52, 0.42, 0.32, 0.04)
    m.box(p.iron, back + 0.144, 0.666, 0.893 * s, 0.087, 0.702, 0.407)
    m.box(p.soot, back - 0.058, 0.926, 0.77 * s, 0.094, 0.145, 0.276)
    m.box(0xa6362d, back - 0.109, 0.951, 0.79 * s, 0.035, 0.082, 0.162)
  }
  m.box(p.iron, 2.671, 0.687, 0, 0.235, 0.2, 2.19, 0.034)
  m.box(p.body, 2.692, 0.808, 0, 0.183, 0.08, 2.196)
  if (forward) forwardCab(m, p)
  else bonnet(m, p)
  truckBed(m, p, front, back, load)
}

// Fiat 626-style cab with rounded upper corners. The angular Commonwealth
// cab moves back behind a short radiator cowl in the early CMP configuration.
function forwardCab(m: Sculpt, p: Paint) {
  const cmp = p.cw
  const face = cmp ? 2.144 : 2.586
  const rear = 0.704
  const cut = cmp ? 0.06 : 0.161
  const top = cmp ? 2.462 : 2.531
  const rim = (x: number, y: number, w: number) => horizontal(y, plan((x + rear) / 2, 0, x - rear, w, cut))
  m.box(p.body, 1.645, 0.994, 0, 1.86, 0.5, 1.43, 0.12)
  m.box(p.body, 0.98, 1.051, 0, 0.595, 0.517, 2.008, 0.07)
  m.loft(p.body, [rim(face, 1.186, 2.043), rim(face, 1.741, 2.061), rim(face - 0.068, 1.909, 1.974)])
  m.loft(p.blue, [rim(face - 0.085, 1.907, 1.923), rim(face - 0.218, top, 1.845)])
  for (const s of sides) {
    const z = s * 0.943
    m.box(p.body, 0.842, 2.16, z, 0.305, 0.68, 0.095, 0.035)
    m.box(p.body, 1.073, 2.16, z, 0.076, 0.68, 0.089)
    m.beam(p.light, [face - 0.105, 1.89, z], [face - 0.241, top, z * 0.954], 0.122, 0.128)
    m.box(p.shadow, 1.429, 1.547, s * 1.032, 0.774, 0.569, 0.031)
    m.box(p.body, 1.43, 1.553, s * 1.056, 0.715, 0.521, 0.035)
    m.box(p.iron, 1.199, 1.713, s * 1.093, 0.167, 0.041, 0.053)
    m.beam(p.steel, [face - 0.179, 1.91, z], [face - 0.13, 2.196, s * 1.249], 0.045)
    m.box(p.iron, face - 0.127, 2.223, s * 1.252, 0.084, 0.194, 0.162, 0.024)
    m.box(p.glint, face - 0.179, 2.223, s * 1.252, 0.02, 0.144, 0.119)
    m.rod(p.body, [2.339, 1.372, 0.883 * s], [2.653, 1.372, 0.883 * s], 0.165, 10)
    m.rod(p.cream, [2.654, 1.372, 0.883 * s], [2.686, 1.372, 0.883 * s], 0.129, 10, 0.101)
    m.beam(p.soot, [face - 0.075, 1.933, 0.293 * s], [face - 0.127, 2.11, 0.661 * s], 0.027)
  }
  m.beam(p.body, [face - 0.076, 1.889, 0], [face - 0.218, top, 0], 0.074, 0.088)
  m.loft(cmp ? p.body : p.canvas, [
    rim(face - 0.08, top - 0.007, 2.078),
    rim(face - 0.08, top + 0.077, 2.078),
    rim(face - 0.17, top + 0.168, 1.894),
  ])
  if (cmp) {
    m.loft(p.body, [rim(2.656, 1.139, 1.388), rim(2.656, 1.643, 1.388), rim(2.156, 1.848, 1.37)])
    m.box(p.shadow, 1.312, top + 0.17, 0, 0.739, 0.036, 0.836, 0.081)
    m.box(p.body, 1.313, top + 0.205, 0, 0.681, 0.038, 0.757, 0.075)
    m.rod(0xd6a73f, [2.767, 0.778, 0.827], [2.818, 0.778, 0.827], 0.134, 10)
  }
  const grille = cmp ? 2.662 : 2.589
  const w = cmp ? 1.141 : 1.233
  m.box(p.steel, grille, 1.342, 0, 0.099, 0.827, w, 0.032)
  m.box(p.soot, grille + 0.051, 1.34, 0, 0.053, 0.754, w - 0.064)
  for (let i = -5; i <= 5; i++) {
    if (cmp) m.box(p.iron, grille + 0.089, 1.35 + i * 0.062, 0, 0.047, 0.032, w - 0.08)
    else m.box(p.steel, grille + 0.089, 1.337, i * 0.099, 0.039, 0.736, 0.028)
  }
  if (cmp) for (const s of sides) m.box(p.body, grille + 0.125, 1.34, 0.314 * s, 0.057, 0.807, 0.061)
  else m.box(0x8f422c, grille + 0.118, 1.612, 0, 0.033, 0.094, 0.221)
}

function bonnet(m: Sculpt, p: Paint) {
  m.box(p.body, 1.979, 1.39, 0, 1.253, 0.88, 1.416, 0.079, 0.138)
  m.box(p.soot, 2.609, 1.346, 0, 0.034, 0.677, 1.153)
  for (let i = -4; i <= 4; i++) m.box(p.steel, 2.641, 1.341, 0.122 * i, 0.047, 0.637, 0.046)
  for (const s of sides) {
    m.rod(p.iron, [2.31, 1.349, 0.844 * s], [2.567, 1.349, 0.844 * s], 0.154)
    m.rod(p.cream, [2.563, 1.349, 0.844 * s], [2.594, 1.349, 0.844 * s], 0.122, 8, 0.107)
    for (let i = 0; i < 4; i++) m.box(p.shadow, 1.66 + i * 0.124, 1.484, 0.71 * s, 0.056, 0.283, 0.033)
  }

  // The panes form a solid wraparound insert under the overhanging cab roof.
  m.box(p.body, 0.843, 1.335, 0, 1.281, 1.15, 1.907, 0.09, 0.055)
  m.loft(p.blue, [
    horizontal(1.871, plan(0.837, 0, 1.277, 1.841, 0.06)),
    horizontal(2.48, plan(0.708, 0, 1.047, 1.798, 0.06)),
  ])
  for (const i of [-1, 0, 1]) m.beam(p.body, [1.472, 1.882, 0.871 * i], [1.228, 2.47, 0.832 * i], 0.077, 0.1)
  for (const s of sides) {
    m.box(p.body, 0.329, 2.188, 0.88 * s, 0.26, 0.651, 0.13)
    m.box(p.shadow, 0.8, 1.64, 0.965 * s, 0.18, 0.15, 0.031)
    m.box(p.steel, 0.456, 1.44, 0.993 * s, 0.194, 0.045, 0.084)
    m.beam(p.iron, [1.28, 2.05, 0.873 * s], [1.289, 2.277, 1.19 * s], 0.045)
    m.box(p.iron, 1.28, 2.275, 1.198 * s, 0.08, 0.225, 0.155, 0.029)
    m.box(p.glint, 1.227, 2.279, 1.198 * s, 0.026, 0.175, 0.105)
  }
  m.box(p.body, 0.769, 2.54, 0, 1.399, 0.19, 2.034, 0.127, 0.068)
  m.box(p.shadow, 0.745, 2.64, 0, 0.731, 0.022, 0.796, 0.042)
  m.box(p.body, 0.745, 2.665, 0, 0.689, 0.033, 0.755, 0.042)

  if (p.nation === 'de') {
    m.beam(p.nickel, [2.685, 1.261, -0.439], [2.685, 1.428, 0.439], 0.046)
    m.box(p.body, 2.042, 1.832, 0, 1.034, 0.038, 0.027)
  }
}

function truckBed(m: Sculpt, p: Paint, front: number, back: number, load: string | undefined) {
  const length = front - back,
    x = (front + back) / 2
  const posts = [0.041, 0.347, 0.653, 0.959].map(t => back + t * length)
  m.box(p.shadow, x, 1.152, 0, length, 0.146, 2.116)
  for (let i = -4; i <= 4; i++) m.box(i % 2 ? p.boards : p.canvas, x, 1.223, i * 0.216, length - 0.049, 0.036, 0.21)
  for (const sign of sides) {
    for (const y of [1.344, 1.545, 1.746]) m.box(p.body, x, y, sign * 1.026, length, 0.19, 0.083)
    for (const h of posts) m.box(p.light, h, 1.481, sign * 1.087, 0.081, 0.746, 0.052)
    for (const dx of [back + 0.074, front - 0.074]) m.box(p.iron, dx, 1.231, sign * 0.632, 0.125, 0.11, 0.208)
  }
  for (const dx of [back, front]) for (const y of [1.344, 1.545, 1.746]) m.box(p.body, dx, y, 0, 0.077, 0.19, 2.073)
  if (load === 'open' || load === 'drums' || load === 'cases') {
    // A folded tilt rests against the headboard. Containers indicate
    // cargo type, never a one-for-one conversion from supply points.
    m.rod(p.canvas, [front - 0.232, 1.851, -0.986], [front - 0.232, 1.851, 0.986], 0.192, 10)
    for (const s of sides) m.rod(p.webbing, [front - 0.232, 1.851, 0.56 * s], [front - 0.232, 1.851, 0.659 * s], 0.203, 10)
    if (load === 'drums') {
      const count = length > 3.1 ? 4 : 3
      for (let i = 0; i < count; i++)
        for (const side of [-1, 0, 1]) {
          const h = back + 0.36 + (i * (length - 0.94)) / (count - 1),
            z = side * 0.63
          m.drum(p.trim, h, 1.688, z, 0.29, 0.887)
          for (const y of [1.502, 1.839, 2.121]) m.drum(p.iron, h, y, z, 0.298, 0.038)
          m.drum(p.nickel, h - 0.13, 2.153, z + 0.081, 0.048, 0.045)
        }
    } else if (load === 'cases') {
      for (const s of sides)
        for (let j = 0; j < 2; j++) {
          const w = (length - 0.486) * 0.5,
            h = back + 0.067 + w * (j + 0.5)
          m.box(p.boards, h, 1.663, 0.47 * s, w - 0.057, 0.817, 0.849, 0.024)
          for (const l of sides) m.box(p.webbing, h + l * w * 0.31, 1.695, 0.47 * s, 0.065, 0.844, 0.864)
        }
    }
  } else {
    const tilt = (k: number): Profile => [
      [-k, 1.796],
      [-k, 2.28],
      [-0.81 * k, 2.58],
      [-0.48, 2.71 + k - 1],
      [0.48, 2.71 + k - 1],
      [0.81 * k, 2.58],
      [k, 2.28],
      [k, 1.796],
    ]
    m.loft(
      p.canvas,
      [back + 0.02, front - 0.016].map(dx => section(dx, tilt(0.99)))
    )
    for (const dx of posts)
      m.loft(
        p.webbing,
        [dx - 0.039, dx + 0.039].map(h => section(h, tilt(1.023)))
      )
    m.box(p.shadow, back - 0.002, 2.076, 0, 0.056, 0.534, 1.34)
    m.rod(p.webbing, [back - 0.047, 2.423, -0.723], [back - 0.047, 2.423, 0.723], 0.108)
  }
  m.rod(p.rubber, [back - 0.047, 1.369, 0], [back - 0.302, 1.369, 0], 0.464, 16)
  m.rod(p.body, [back - 0.301, 1.369, 0], [back - 0.34, 1.369, 0], 0.252)
  m.rod(p.iron, [back - 0.338, 1.369, 0], [back - 0.381, 1.369, 0], 0.117)
}

export function artillery(m: Sculpt, p: Paint, variant = '') {
  if (/(^|-)sp(-|$)/.test(variant)) return gunCarrier(m,p,variant)
  if (/^(heavy|light|i-heavy|i-light)/.test(variant)) return antiAircraft(m,p,variant)
  if (variant==='2-pounder') return twoPounder(m,p)
  const platform=variant==='25-pounder-gun'
  const antitank=/pak|47-32|^6-pounder|^17-pounder/.test(variant)
  if (platform) {
    // Ring platform and radial spokes.
    for (let i = 0; i < 24; i++) {
      const a = i * Math.PI / 12, b = a + Math.PI / 12
      const point = (t: number): Point => [1.5 * Math.cos(t), .043, 1.5 * Math.sin(t)]
      m.beam(p.iron, point(a), point(b), .123, .082)
      if (!(i % 3)) m.beam(p.shadow, [0, .177, 0], point(a), .074, .053)
    }
    m.box(p.shadow,-2.98,.215,0,.547,.377,1.126,.084,.05)
    m.beam(p.body,[-.058,.726,0],[-2.964,.295,0],.709,.326)
    m.box(p.body,-2.998,.383,0,.218,.227,1.28,.055)
    m.box(p.iron,-3.351,.217,0,.229,.121,.254,.053)
  }
  // Split trails on general field guns, box trail on the 25-pdr.
  for (const s of sides) {
    wheel(m, p, 0, .704, 1.011 * s, .704, .385)
    if(platform){
      m.beam(p.light,[-.105,.906,s*.303],[-2.831,.501,s*.303],.071,.058)
      continue
    }
    m.beam(p.shadow, [-.05, .78, .306 * s], [-2.9, .225, 1.18 * s], .31, .304)
    m.beam(p.body, [-.15, .915, .334 * s], [-2.86, .364, 1.162 * s], .27, .093)
    m.box(p.iron, -2.935, .174, 1.178 * s, .435, .348, .612, .085, .049)
    m.box(p.light, -2.978, .39, 1.184 * s, .263, .09, .384)
    m.beam(p.steel, [-2.31, .57, .993 * s], [-.75, .88, .532 * s], .077)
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
    m.beam(p.light, shield(s * .49, 2.247, .624), shield(s * 1.02, 2.247, .624), .136, .065)
    m.beam(p.shadow, [-1.043, .809, s * .575], shield(s * .886, 1.897, .57), .085)
    for (const z of [.467, 1.145]) m.rod(p.iron, shield(s * z, 1.076, .661), shield(s * z, 1.076, .736), .048, 6)
  }
  m.box(p.body, .566, .816, 0, .181, .437, .779)
  const bore = (x: number, off = 0): Point => [x, 1.495 + (antitank ? 0.066:.225) * x + off, 0]
  m.rod(p.iron, bore(-1.43), bore(.851), .253, 10, .18)
  m.box(p.iron, -1.246, 1.228, 0, .526, .48, .593, .067, .05)
  m.rod(p.brass, bore(-1.588), bore(-1.484), .168)
  m.rod(p.shadow, bore(-1.036, -.317), bore(1.521, -.317), .138)
  m.rod(p.nickel, bore(1.521, -.317), bore(1.848, -.317), .097)
  const end=antitank?4.171:variant.includes('howitzer')?2.671:3.658
  m.rod(p.body, bore(.819), bore(end-.053), antitank ? 0.118:.162, 10, antitank ? 0.067:.117)
  m.rod(p.light, bore(.914), bore(1.105), .211)
  const brake=/pak-38|17-pounder|lefh18/.test(variant)
  m.rod(p.iron, bore(end-(brake ? 0.41:.147)), bore(end),brake ? 0.149:antitank ? 0.073:.124,10)
  m.rod(p.soot, bore(end-.013), bore(end+.016),antitank ? 0.046:.087)
  if(brake) for(const x of [end-.309,end-.14]) m.rod(p.soot,[x,bore(x)[1],-.154],[x,bore(x)[1],.154],.045)
  m.rod(p.iron, [-.863, 1.444, .081], [-.863, 1.444, .915], .076)
  m.rod(p.brass, [-.863, 1.444, .871], [-.863, 1.444, .929], .208, 10)
  m.rod(p.iron, [-.863, 1.444, .926], [-.863, 1.444, .942], .148, 10)
  m.rod(p.leather, [-.95, 1.55, .931], [-.95, 1.55, 1.132], .046)
}

function antiAircraft(m:Sculpt,p:Paint,id:string) {
  const heavy=id.startsWith('heavy') || id==='i-heavy', german=id.includes('88mm')
  const arm=heavy?2.598:1.716
  const level=heavy?1.721:1.316, r=heavy ? 0.126:.068, end=heavy?4.382:2.753
  // Fixed center jack, folding cruciform outriggers and leveling feet.
  for(const s of sides) {
    for(const [a,b] of [[1,0],[0,1]]) {
      const x=arm*s*a,z=arm*s*b
      m.beam(p.body,[0,.49,0],[x,.26,z],.285,.256)
      m.beam(p.shadow,[0,.537,0],[x,.386,z],.165,.087)
      m.drum(p.iron,x,.08,z,.225,.16,.152)
      m.drum(p.body,x,.349,z,.081,.446,.072)
      m.box(p.shadow,x,.591,z,.261,.055,.061)
    }
    if(!heavy && p.cw) {
      m.rod(p.shadow,[1.201*s,.387,-.916],[1.201*s,.387,.916],.089)
      m.box(p.body,1.201*s,.42,0,.297,.219,1.24,.046)
      for(const j of sides) wheel(m,p,1.201*s,.387,j*.874,.387,.175)
    }
    if(heavy) m.rod(p.shadow,[-.86,.468,.211*s],[.692,.51,s*.214],.139)
  }
  m.drum(p.shadow,0,.581,0,.801,.287,.639,12)
  m.drum(p.iron,0,.749,0,.652,.133,.689,16)
  m.drum(p.body,0,.912,0,.616,.264,.562,12)
  m.box(p.shadow,0,1.032,0,1.437,.323,1.411,.179,.063)
  for(const s of sides) {
    const z=s*.482
    m.loft(p.body,[z,z*1.391].map(q=>broadside(q,[[-.633,1.064],[.542,1.067],[.219,level+.166],[-.287,level+.224]])))
    m.rod(p.iron,[-.11,level,z],[-.11,level,z*1.549],.227,12)
    m.rod(p.body,[-.11,level,z*1.541],[-.11,level,z*1.651],.18,12)
    m.rod(p.shadow,[-.39,1.254,z*.953],[-.528,1.254,z*2.15],.045)
    m.rod(p.brass,[-.531,1.25,z*1.917],[-.531,1.25,z*1.978],.155,9)
    m.rod(p.iron,[-.533,1.25,z*1.975],[-.533,1.25,z*1.989],.104,9)
    m.beam(p.shadow,[-.348,.962,z],[-.871,.984,z*2.052],.093,.131)
    m.box(p.leather,-.871,1.111,z*2.039,.451,.122,.435,.066)
    if (german) {
      const outline:Profile=[[.286,.697],[1.371,.697],[1.379,1.937],[1.075,2.319],[.338,2.321]]
      m.loft(p.body,[.691,.783].map(dx=>outline.map(([zz,dy])=>[dx-.063*dy,dy,s*zz])))
      m.box(p.light,.593,2.313,s*.702,.106,.075,.783)
      m.rod(p.steel,[-.207,1.47,z],[.602,1.91,z*1.8],.062)
    }
  }
  const slope=heavy ? 0.382:.617
  const pt=(d:number,offset=0):Point=>[d,level+d*slope+offset,0]
  m.beam(p.shadow,pt(-1.18),pt(.45),heavy ? 0.51:.376,heavy ? 0.435:.341)
  m.rod(p.brass,pt(-1.231),pt(-1.177),r*1.281)
  m.rod(p.iron,pt(-.88),pt(1.607),r*1.372,12,r*1.067)
  m.rod(p.body,pt(.637),pt(end),r*1.233,12,r*.851)
  m.rod(p.light,pt(.689),pt(.879),r*1.599,9)
  m.rod(p.body,pt(-.967,r*2.6),pt(1.063,r*2.6),r*.941,9)
  m.rod(p.steel,pt(1.035,r*2.6),pt(1.436,r*2.6),r*.406,9)
  m.rod(p.iron,pt(end-.174),pt(end+.067),r*.919,10,r*1.178)
  m.rod(p.soot,pt(end+.064),pt(end+.071),r*.773,10)
}

function twoPounder(m:Sculpt,p:Paint) {
  for(let j=0;j<3;j++) {
    const angle=j*Math.PI*2/3,x=1.618*Math.cos(angle),z=1.618*Math.sin(angle)
    m.beam(p.body,[0,.309,0],[x,.129,z],.148,.132)
    m.drum(p.iron,x,.066,z,.118,.131)
  }
  m.drum(p.shadow,0,.331,0,.356,.348,.221)
  m.drum(p.body,0,.673,0,.191,.569,.28)
  m.box(p.body,0,.968,0,.806,.224,.752)
  for (const s of sides) {
    m.loft(p.body,[.326,.398].map(x=>[[.149,.38],[.764,.384],[.726,1.367],[.46,1.571],[.149,1.548]]
      .map(([z,y]):Point=>[x-y*.115,y,z*s])))
    m.box(p.shadow,-.083,1.144,.139*s,.572,.288,.106)
    m.beam(p.iron,[-.383,.915,.211*s],[.167,1.351,s*.488],.055)
  }
  m.box(p.iron,-.456,1.164,0,.564,.244,.281)
  m.beam(p.shadow,[-.612,1.033,0],[.85,1.099,0],.186,.131)
  m.rod(p.body,[-.269,1.187,0],[1.773,1.301,0],.086,10,.043)
  m.rod(p.iron,[1.725,1.298,0],[1.919,1.312,0],.049,10)
  m.rod(p.soot,[1.912,1.312,0],[1.923,1.312,0],.031,10)
}
