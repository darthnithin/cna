/**
 * Original low-poly sculpts. Coordinates are approximate metres, nose +X,
 * starboard +Z. Silhouette sources and known abstractions: docs/viewer.md.
 * Keep all parts of one figure in a single indexed mesh.
 */
import { broadside, horizontal, plan, sides, type Paint, type Point, type Profile, type Sculpt } from './parts.ts'

type Body = 'tankette' | 'italian' | 'panzer' | 'cruiser' | 'infantry' | 'american'
type Spec = [family: Body, length: number, width: number, deck: number, wheels: number, gun: number]
const records: Record<string, Spec> = {
  'cv-33-l3-35': ['tankette', 3.15, 1.4, .97, 7, 0],
  'm-11-39': ['italian', 4.74, 2.18, 1.62, 8, .88],
  'l-6-40': ['italian', 3.78, 1.86, 1.36, 4, .91],
  'm-13-40': ['italian', 4.91, 2.28, 1.62, 8, 1.16],
  'm14-41': ['italian', 4.91, 2.28, 1.62, 8, 1.16],
  'pz-i': ['panzer', 4.02, 2.06, 1.2, 5, .49],
  'pz-ii': ['panzer', 4.81, 2.28, 1.35, 5, 1.07],
  'pz-iii-e': ['panzer', 5.38, 2.91, 1.56, 6, 1.33],
  'pz-iii-h': ['panzer', 5.38, 2.91, 1.56, 6, 1.6],
  'pz-iii-j-special': ['panzer', 5.52, 2.95, 1.56, 6, 2.3],
  'pz-iv-d': ['panzer', 5.92, 2.84, 1.68, 8, 1.19],
  'pz-iv-e': ['panzer', 5.92, 2.84, 1.68, 8, 1.19],
  'pz-iv-f2-special': ['panzer', 5.92, 2.88, 1.68, 8, 2.97],
  'mark-vi-light': ['cruiser', 4, 2.08, 1.41, 4, .73],
  'a9-cruiser': ['cruiser', 5.8, 2.54, 1.35, 6, 1.56],
  'a10-cruiser': ['cruiser', 5.55, 2.54, 1.38, 6, 1.55],
  'a13-cruiser': ['cruiser', 6, 2.54, 1.44, 4, 1.55],
  'crusader-mk-i': ['cruiser', 5.99, 2.77, 1.37, 5, 1.6],
  'crusader-mk-ii': ['cruiser', 5.99, 2.77, 1.37, 5, 1.6],
  'crusader-mk-iii': ['cruiser', 5.99, 2.77, 1.37, 5, 2.15],
  'churchill-ii': ['infantry', 7.45, 3.25, 1.67, 11, 1.51],
  'matilda-mk-ii': ['infantry', 5.61, 2.59, 1.61, 10, 1.48],
  'valentine-mk-ii': ['infantry', 5.41, 2.63, 1.43, 6, 1.48],
  scorpion: ['infantry', 5.61, 2.59, 1.61, 10, 1.48],
  'grant-m3': ['american', 5.64, 2.72, 1.67, 6, 1.4],
  'stuart-m3': ['american', 4.53, 2.31, 1.58, 4, 1.15],
  sherman: ['american', 5.84, 2.62, 1.79, 6, 2.34],
}

function smallGun(m: Sculpt, p: Paint, x: number, y: number, z: number, l: number) {
  m.rod(p.shadow, [x, y, z], [x + .16, y, z], .083, 9, .065)
  m.rod(p.iron, [x + .13, y, z], [x + l, y + .009, z], .035, 7, .024)
  m.rod(p.soot, [x + l - .053, y + .009, z], [x + l + .01, y + .009, z], .037, 7)
}
function cannon(m: Sculpt, p: Paint, x: number, y: number, z: number, length: number, r: number, brake = false) {
  const pt = (d: number): Point => [x + d, y + .035 * d, z]
  m.rod(p.shadow, pt(0), pt(.225), r * 2.12, 12, r * 1.55)
  m.rod(p.body, pt(.185), pt(length), r * 1.1, 10, r * .81)
  m.rod(p.light, pt(.235), pt(.28), r * 1.32)
  if (brake) {
    m.rod(p.body, pt(length - .18), pt(length + .01), r * 1.36, 10)
    m.rod(p.soot, [x + length - .09, y + .035 * length, z - r * 1.39],
      [x + length - .09, y + .035 * length, z + r * 1.39], .046)
  }
  m.rod(p.iron, pt(length - .02), pt(length + .025), r * .9, 10)
  m.rod(p.soot, pt(length + .025), pt(length + .03), r * .61)
}
function rivets(m: Sculpt, p: Paint, x: number, y: number, z: number, n: number, pitch: number) {
  for (let i = 0; i < n; i++) m.box(p.light, x + i * pitch, y, z, .034, .037, .034)
}

/** Mud chutes, exposed full-length tracks, escape doors and side
 * air intakes of the early A22. Neither the guarded Mk III track
 * run nor the armoured Matilda skirts fit this chassis. */
function churchillHull(m: Sculpt, p: Paint) {
  const outline: Profile = [[-3.72,1.26],[-3.47,1.58],[-2.84,1.725],
    [3.13,1.725],[3.619,1.536],[3.72,1.15],[3.472,.846],[2.535,0],
    [-2.62,0],[-3.49,.71]]
  m.box(p.shadow, -.01,.825,0,6.393,.917,2.266,.12)
  m.box(p.body, .03,1.432,0,5.858,.541,2.141,.136,.066)
  for (const s of sides) {
    const z=1.342*s, side=s*1.625
    m.loft(p.rubber, [broadside(z-.265,outline),broadside(z+.265,outline)])
    for (let j=0;j<37;j++) {
      const x=-2.84+j*.165
      m.box(p.iron,x,1.728,z,.119,.031,.536)
      m.box(p.steel,x,1.746,z,.032,.013,.556)
    }
    for (const dir of sides) {
      for (let i=0;i<7;i++) {
        const t=i/7
        m.box(p.iron,dir*(2.578+t*.956),.05+t*.815,z,.103,.065,.56)
      }
      m.rod(p.iron,[dir*3.15,1.184,side-.026*s],[dir*3.15,1.184,side],.405,16)
      m.rod(p.shadow,[dir*3.15,1.184,side],[dir*3.15,1.184,side+.022*s],.322,14)
      m.rod(p.body,[dir*3.15,1.184,side],[dir*3.15,1.184,side+.048*s],.154,10)
    }
    m.box(p.shadow,-.05,1.082,side,5.468,1.052,.08,.027)
    for(let i=-5;i<=5;i++){
      const x=i*.49,rise=Math.abs(i)===5 ? 0.102:0
      m.box(p.iron,x,.58+rise,side,.225,.477,.1)
      m.rod(p.steel,[x,.285+rise,side-.031*s],[x,.285+rise,side+.035*s],.227,12)
      m.rod(p.shadow,[x,.285+rise,side+.032*s],[x,.285+rise,side+.063*s],.165,10)
      m.rod(p.light,[x,.285+rise,side+.061*s],[x,.285+rise,side+.072*s],.067,7)
    }
    m.box(p.body,-.063,1.095,side+.061*s,5.457,.972,.061,.029)
    for (const x of [-2.457,-1.763,-.628,.935,1.6,2.26]) {
      m.box(p.shadow,x,1.383,side+.097*s,.461,.167,.042,.018)
      m.box(p.iron,x,1.362,side+.121*s,.398,.092,.019)
      m.box(p.light,x,1.253,side+.138*s,.483,.037,.119)
    }
    m.box(p.shadow,.158,1.083,side+.113*s,.847,.824,.041,.014)
    m.box(p.body,.162,1.083,side+.15*s,.779,.751,.046,.019)
    for(const y of [.858,1.308])m.box(p.light,.541,y,side+.181*s,.097,.086,.054)
    m.box(p.shadow,-1.511,1.04,side+.195*s,1.31,.625,.346,.117)
    m.box(p.body,-1.538,1.04,side+.326*s,1.158,.567,.17,.064)
    for(let i=-4;i<=4;i++)m.box(p.iron,-1.538+i*.119,1.329,side+.265*s,.058,.023,.194)
    m.box(p.light,2.923,1.441,s*.654,.145,.095,.352)
    m.box(p.iron,3.003,1.441,s*.654,.034,.043,.317)
  }
  m.rod(p.leather,[-2.608,1.78,-.843],[-2.608,1.78,.843],.109)
  for(let i=0;i<8;i++)m.box(p.iron,-2.351+i*.152,1.714,0,.051,.033,1.443)
  smallGun(m,p,2.931,1.294,-.397,.701)
}

function chassis(m: Sculpt, p: Paint, spec: Spec, id: string) {
  if (id === 'churchill-ii') return churchillHull(m, p)
  const [family, l, w, h, count] = spec
  const tiny = family === 'tankette', large = family === 'cruiser' && count <= 5 && l > 5
  const us = family === 'american', matilda = id === 'matilda-mk-ii' || id === 'scorpion'
  const track = w * (tiny ? .165 : .154), rim = w / 2 - .024
  const end = l / 2, top = h * (large ? .83 : tiny ? .61 : .68)
  const radius = Math.min(top * .39, l * .345 / count)
  const polygon: Profile = [
    [-end, top * .77], [-end + .1, top], [end - .11, top], [end, top * .72],
    [end - .08, top * .45], [l * .337, 0], [-l * .345, 0], [-end + .05, top * .46],
  ]
  m.box(p.shadow, 0, top * .78, 0, l * .88, top * .75, w - 1.78 * track, .11)
  for (const s of sides) {
    const z = rim * s
    m.loft(p.rubber, [rim - track, rim - .033].map(k => broadside(k * s, polygon)))
    // An inner run and distinct shoes on the sloping track ends.
    for (const dir of sides) {
      for (let i = 0; i < 5; i++) {
        const t = i / 5
        m.beam(p.iron, [dir * (l * .34 + l * .15 * t), t * top * .46 + .025, s * (rim - track)],
          [dir * (l * .34 + l * .15 * t), t * top * .46 + .025, z], .056)
      }
    }
    const roadwheel = (x: number, y: number, r: number, gear: boolean) => {
      const ring = (a: number, b: number, radius: number, c: number, n = 14) =>
        m.rod(c, [x, y, z + s * a], [x, y, z + s * b], radius, n)
      ring(-.04, 0, r, gear ? p.steel : p.rubber)
      ring(0, .022, r * .82, p.shadow)
      ring(.02, .028, r * .56, p.body, 10)
      ring(.027, .062, r * .27, p.iron, 8)
      ring(.058, .069, r * .14, p.light, 6)
    }
    for (let i = 0; i < count; i++) {
      const x = (i + .5 - count / 2) * l * .69 / count
      const r = radius * (i === 0 || i === count - 1 ? .99 : .946)
      roadwheel(x, .047 + r, r, false)
      if (i % 2 === 0 && i + 1 < count && !large && (us || family === 'italian' || count >= 8)) {
        const mid = x + l * .345 / count
        m.box(p.shadow, mid, radius * 2.21, z, r * 2.5, r * .76, .083, .025)
        m.box(p.body, mid, radius * 2.24, z + .05 * s, r * 1.25, r * 1.2, .1, .047)
        for (const dir of sides)
          m.beam(p.body, [mid, radius * 2.15, z + .092 * s], [mid + r * dir, r * 1.11, z + .092 * s], .072)
      }
    }
    for (const dir of sides) roadwheel(dir * (end - top * .34), top * .654, top * .28, true)
    if (!large && !tiny) for (const i of [-1, 0, 1]) roadwheel(i * l * .21, top * .822, top * .093, false)
    m.box(p.body, 0, top + .027, z - s * track * .48, l * .968, .059, track + .11, .044)
    if (matilda) {
      // The Matilda's five chutes are set in the armour over the bogies.
      const side = z + .087 * s
      m.box(p.body, 0, top * .75, side, l * .949, top * .727, .073, .023)
      for (let i = -2; i <= 2; i++) {
        m.box(p.shadow, i * l * .155, top * .795, side + .042 * s, l * .117, top * .245, .05)
        m.box(p.iron, i * l * .155, top * .794, side + .07 * s, l * .094, top * .166, .012)
      }
      m.box(p.light, 0, top * 1.13, side, l * .94, .063, .13)
      for (let i=-2;i<=2;i++) {
        m.box(p.light,i*l*.155,top*.658,side+.061*s,l*.104,.044,.069)
        rivets(m,p,i*l*.155-.258,top*1.027,side+.042*s,4,.168)
      }
      m.box(p.body,2.401,1.115,s*1.018,.632,.544,.623,.134,.099)
      m.rod(p.iron,[2.716,1.208,s*1.018],[2.769,1.208,s*1.018],.116)
      m.rod(p.cream,[2.769,1.208,s*1.018],[2.782,1.208,s*1.018],.092)
    }
  }
  // Rolled glacis, shallow engine deck and raised crew compartment.
  const mid = (w - 1.4 * track) / 2, slope = tiny ? .215 : .145
  m.loft(p.body, [
    horizontal(top * .81, plan(0, 0, l * .96, mid * 2, .08)),
    horizontal(top, plan(-.01 * l, 0, l * .97, mid * 2, .078)),
    horizontal(top + (h - top) * .39, plan(-l * .052, 0, l * (1 - slope), mid * 2, .086)),
    horizontal(h, plan(-l * .026, 0, l * (1 - slope * 2.3), mid * 1.86, .146)),
  ], [p.shadow, p.body, p.body])
  const rear = -.346 * l, deck = top + (h - top) * .65
  m.box(p.shadow, rear, deck, 0, .223 * l, .09, mid * 1.79, .034)
  for (let i = 0; i < 8; i++) {
    m.box(i % 2 ? p.canvas : p.body, -.434 * l + i * l * .025, deck + .049, 0, l * .014, .038, mid * 1.65)
  }
  m.rod(p.canvas, [-.474 * l, deck + .103, -mid * .84], [-.474 * l, deck + .103, mid * .84], .121, 10)
  for (const s of sides) {
    m.rod(p.leather, [-.474 * l, deck + .103, s * mid * .51], [-.474 * l, deck + .103, s * mid * .62], .131)
    const z = s * (rim - track * .5)
    const box = .187 * l
    m.box(p.shadow, -.246 * l, top + .158, z, box, .22, track * .93, .024)
    m.box(p.body, -.246 * l, top + .264, z, box + .023, .046, track * .98, .022)
    for (const i of sides) m.box(p.leather, -.246 * l + box * .328 * i, top + .17, z, .043, .25, track * .99)
    m.rod(p.iron, [l * .37, top + .161, z], [l * .42, top + .161, z], .078, 8, .092)
    m.rod(p.cream, [l * .42, top + .161, z], [l * .43, top + .161, z], .07)
    if (family === 'italian' || tiny) rivets(m, p, -.244 * l, h - .042, s * mid * .945, 8, .058 * l)
  }
  if(matilda){
    m.rod(p.body,[-2.897,1.133,-.889],[-2.897,1.133,.889],.243,14)
    for(const s of sides) m.rod(p.shadow,[-2.897,1.133,.61*s],[-2.897,1.133,.706*s],.25,14)
    m.box(p.body,1.783,1.483,0,.728,.487,.858,.117,.097)
    m.box(p.shadow,2.136,1.547,0,.077,.173,.484,.022)
    m.box(p.iron,2.176,1.552,0,.019,.052,.411)
  }
}

function cupola(m: Sculpt, p: Paint, x: number, y: number, z: number, radius = .284, height = .186) {
  m.drum(p.shadow, x, y + height * .44, z, radius, height, radius * .96, 12)
  m.drum(p.iron, x, y + height * .72, z, radius + .013, .039, radius, 12)
  m.drum(p.light, x, y + height, z, radius * 1.06, .066, radius * .92, 12)
  m.box(p.iron, x, y + height + .062, z, .233, .054, .045)
}

function hullMount(m: Sculpt, p: Paint, x: number, y: number, z: number, length: number, r: number) {
  m.box(p.body, x, y, z, .49, .53, .52, .104, .06)
  m.rod(p.shadow, [x + .223, y, z - .23], [x + .223, y, z + .23], .23, 12)
  cannon(m, p, x + .39, y, z, length, r)
}

function tankette(m: Sculpt, p: Paint) {
  // The L3 has no turret. Both weapons traverse together in a small frontal mount.
  m.loft(p.body, [
    horizontal(.76, plan(.009, 0, 1.78, 1.074, .106)),
    horizontal(1.034, plan(.011, 0, 1.55, .995, .121)),
    horizontal(1.236, plan(.008, 0, 1.216, .892, .131)),
  ])
  for (const s of sides) {
    m.box(p.shadow, -.005, 1.245, .211 * s, .845, .034, .384, .037)
    m.box(p.body, -.005, 1.269, .211 * s, .799, .031, .341, .032)
    m.box(p.iron, -.174, 1.306, .21 * s, .144, .045, .029)
    m.box(p.iron, .687, 1.151, .245 * s, .086, .051, .249)
    m.box(p.shadow, .077, 1.113, .49 * s, .319, .113, .039)
    m.box(p.iron, .077, 1.111, .511 * s, .201, .038, .017)
    rivets(m, p, -.61, .99, s * .506, 8, .171)
    m.rod(p.iron,[-.87,.783,.683*s],[-1.509,.756,.683*s],.083,9)
    m.rod(p.leather,[-.894,.786,.683*s],[-1.381,.762,.683*s],.093,9)
    m.rod(p.soot,[-1.454,.759,.683*s],[-1.645,.768,.683*s],.034,7)
    for (let i=0;i<2;i++)m.box(p.iron,-.304+i*.512,1.297,.388*s,.123,.048,.057)
    m.box(p.cream,-.35,1.101,.469*s,.189,.112,.026)
    m.box(0x98372a,-.35,1.101,.488*s,.151,.084,.015)
  }
  m.box(p.shadow, .792, .975, -.188, .258, .24, .36, .05)
  for (const z of [-.263, -.119]) smallGun(m, p, .894, .982, z, .64)
}

function turret(m: Sculpt, p: Paint, spec: Spec, id: string) {
  const [family, l, w, h, , gun] = spec
  const grant = id === 'grant-m3', stuart = id === 'stuart-m3', sherman = id === 'sherman'
  const m11 = id === 'm-11-39', small = id === 'mark-vi-light' || id === 'pz-i' || m11 || id === 'l-6-40'
  const panzer = family === 'panzer', cruiser = family === 'cruiser', it = family === 'italian'
  const crusader = id.startsWith('crusader'), churchill=id==='churchill-ii'
  const x = grant ? -.21 : id.startsWith('a9') || id.startsWith('a10') ? -.38 : id === 'mark-vi-light' ? -.51 : panzer ? -.17 : .12
  const z = grant || m11 ? -.298 : id === 'pz-i' ? .26 : 0
  const y = h + (grant ? .645 : 0)
  const width = w * (m11 ? .433 : small ? .551 : it ? .641 : crusader ? .789 : churchill ? .554 : .68)
  const length = width * (cruiser || it ? 1.086 : 1.16)
  const height = m11 ? .53 : small ? .62 : panzer ? .775 : grant ? .682 : sherman ? .816 : .743
  const gunY = y + height * .498
  if (grant) {
    m.loft(p.body, [
      horizontal(h - .32, plan(.14, 0, 3.83, 2.29, .391)),
      horizontal(h + .578, plan(.22, -.137, 2.98, 2.03, .32)),
      horizontal(h + .638, plan(.14, -.184, 2.71, 1.94, .28)),
    ])
    hullMount(m, p, 1.756, h + .29, .656, 1.39, .103)
    for (const s of sides) {
      const side=s*1.088-.091
      rivets(m, p, -.875, h + .421, side, 9, .24)
      m.box(p.shadow,-.037,h+.076,side,.797,.861,.079,.028)
      m.box(p.body,-.037,h+.076,side+.061*s,.73,.794,.07,.024)
      m.box(p.shadow,-.037,h+.257,side+.097*s,.391,.247,.057,.027)
      m.box(p.iron,-.037,h+.28,side+.134*s,.259,.046,.028)
      for (const y of [-.191,.345])m.box(p.light,.324,h+y,side+.114*s,.128,.106,.081)
    }
    m.box(p.shadow,1.692,h+.367,-.431,.151,.253,.548,.04)
    m.box(p.iron,1.779,h+.413,-.431,.04,.051,.383)
  }
  if (sherman || stuart || grant) {
    m.rod(p.body,[l*.389,.856,-w*.311],[l*.389,.856,w*.311],.426,15)
    for(const s of sides) m.rod(p.shadow,[l*.389,.856,-.349*s],[l*.389,.856,-.306*s],.439,15)
    if(!grant){
      for(const s of sides) {
        m.box(p.body,1.362,h-.102,s*.517,.558,.274,.51,.123,.072)
        m.box(p.shadow,1.362,h+.065,s*.517,.32,.073,.19,.034)
        m.box(p.iron,1.527,h+.077,s*.517,.039,.037,.168)
      }
      smallGun(m,p,l*.334,h-.371,.421,.663)
    }
  }
  if(panzer && !small){
    const end=l*.279
    m.box(p.body,.023,h-.18,0,2*end,.414,w*.738,.055,.037)
    m.box(p.shadow,end,h-.107,-.593,.151,.218,.511,.041)
    m.box(p.iron,end+.077,h-.107,-.593,.034,.047,.371)
    smallGun(m,p,end,h-.172,.637,.531)
    for(const s of sides) {
      const edge=w*.369*s
      m.box(p.shadow,end-.298,h-.119,edge,.412,.174,.066,.022)
      m.box(p.iron,end-.298,h-.101,edge+.035*s,.291,.042,.011)
      for(let i=-2;i<=2;i++)m.box(p.iron,-.975+.117*i,h-.211,edge,.035,.154,.057)
    }
  }
  if (it && id !== 'l-6-40') {
    // The M11 carries the 37 mm on the right of the hull. On the later
    // M13/M14 this position is taken by the machine-gun pair.
    if (m11) hullMount(m, p, l * .306, h - .21, .449, gun, .061)
    else for (const off of [-.067, .067]) smallGun(m, p, l * .335, h - .18, .389 + off, .508)
    m.box(p.shadow, l * .311, h - .069, -.454, .27, .218, .46, .045)
    m.box(p.rubber, l * .34, h - .065, -.454, .036, .044, .278)
  }
  if (id === 'a9-cruiser' || id === 'crusader-mk-i') {
    for (const s of sides) {
      if (crusader && s > 0) continue
      const front = l * .236, side = w * .221 * s
      m.drum(p.shadow, front, h + .075, side, .393, .16, .387, 10)
      m.drum(p.body, front, h + .258, side, .391, .359, .352, 10)
      m.drum(p.light, front, h + .445, side, .312, .043, .294, 10)
      smallGun(m, p, front + .342, h + .243, side, .61)
    }
  }
  if (id === 'scorpion') {
    // Matilda Scorpion I. Auxiliary engine and outboard operator's box.
    m.box(p.shadow,.19,1.042,1.557,1.925,1.15,.646,.124)
    m.box(p.body,.13,1.229,1.557,1.987,1.06,.688,.112)
    m.box(p.iron,.592,1.769,1.554,.779,.066,.513)
    for(let i=0;i<7;i++) m.box(p.iron,-.712+.086*i,1.335,1.91,.038,.409,.035)
    m.beam(p.iron,[.31,1.093,1.716],[3.94,.64,1.383],.102,.103)
    for (const s of sides) m.beam(p.body, [1.65, .824, s * 1.22], [3.94, .589, s * 1.345], .16, .203)
    m.rod(p.shadow, [3.98, .652, -1.41], [3.98, .652, 1.41], .194)
    for (let i = 0; i < 16; i++) {
      const z = 2.5 * i / 15 - 1.25
      m.rod(p.iron, [3.966, .556, z], [3.87 + .127 * Math.sin(i), .038, z], .034, 6)
    }
  }
  m.drum(p.iron, x, y + .049, z, width * .454, .126, width * .462, 16)
  const cut = sherman || grant ? .4 : panzer || crusader ? .245 : .153
  const taper = crusader ? .754 : panzer ? .889 : .924
  const section = (rise: number, k: number, dx = 0) => horizontal(y + rise, plan(x + dx, z, length * k, width * k, width * cut * k))
  if (sherman || grant || churchill || id === 'matilda-mk-ii' || id === 'scorpion') {
    // Cast rather than faceted turret. A shallow rear bustle holds the wireless.
    m.drum(p.shadow, x, y + .192, z, width * .513, .204, width * .517, 20)
    m.drum(p.body, x, y + (.262 + height) / 2, z, width * .517, height - .25, width * .411, 20)
    m.box(p.body, x - length * .385, y + .446, z, .84, .412, width * .767, .194, .089)
    m.box(p.shadow,x-length*.451,y+.675,z,.344,.052,width*.551,.046)
    for(const s of sides) {
      m.rod(p.shadow,[x-.08,gunY,z+width*.433*s],[x-.08,gunY,z+width*.503*s],.109,9)
      m.rod(p.body,[x-.08,gunY,z+width*.482*s],[x-.08,gunY,z+width*.527*s],.073,9)
    }
  } else {
    const lip = crusader || id === 'a13-cruiser'
    m.loft(p.body, [section(.078, lip ? .8 : .95), section(height * .395, 1),
      section(height * .948, taper, -.049), section(height, taper - .057, -.049)], [p.shadow, p.body, p.light])
  }
  const front = x + length * (sherman || grant ? .35 : .424)
  if (m11 || id === 'pz-i' || id === 'mark-vi-light') {
    m.box(p.shadow, front + .061, gunY, z, .254, .287, .417, .044)
    for (const s of sides) smallGun(m, p, front + .151, gunY, z + s * .089, m11 ? .394 : gun)
  } else {
    m.box(p.shadow, front + .075, gunY, z, .397, height * .65, width * .409, .059, .076)
    const broad = sherman || id.startsWith('pz-iv') || crusader && id.endsWith('iii')
    cannon(m, p, front + .212, gunY, z, gun, broad ? .09 : small ? .046 : .066, id.includes('f2-special'))
    smallGun(m, p, front + .24, gunY, z - width * .149, .339)
  }
  const roof = y + height
  if (panzer && !small || stuart) {
    cupola(m, p, x - length * .242, roof, z, .332, .239)
  } else {
    cupola(m, p, x - length * .119, roof, z + width * .135, width * .183, it ? .039 : .093)
  }
  if (!small) {
    m.box(p.shadow, x + .055, roof + .031, z - width * .206, .423, .068, .36, .064)
    m.box(p.light, x + .055, roof + .075, z - width * .206, .381, .036, .317, .047)
  }
  for (const s of sides) {
    const side = z + s * width * .477
    if (it) {
      rivets(m, p, x - length * .241, roof - .078, z + width * .47 * s, 6, length * .094)
      m.box(p.cream, x, gunY + .009, side, .26, .133, .044)
      m.box(0x9e3d2f, x, gunY + .009, side + .026 * s, .237, .113, .018)
    } else if (panzer) {
      const side = s * (w * (small ? .362 : .373))
      for (const [color, thick, off] of [[p.cream, .122, 0], [p.iron, .065, .017]]) {
        m.box(color, -.211, h - .176, side + s * off, .326, thick, .025)
        m.box(color, -.211, h - .176, side + s * off, thick, .326, .025)
      }
      if(!small) {
        const flank=z+s*width*.489
        m.box(p.shadow,x,gunY,flank,.626,.434,.055,.021)
        for(const e of sides) m.box(p.body,x+.148*e,gunY,flank+.038*s,.271,.377,.061,.019)
        m.box(p.iron,x+.147,gunY+.067,flank+.081*s,.129,.051,.034)
      }
    } else {
      const side = s * (w * .48)
      m.box(p.cream, l * .29, h * .683 + .073, side - .16 * s, .211, .031, .235)
      m.box(p.shadow, l * .29, h * .683 + .085, side - .16 * s, .104, .026, .108)
    }
  }
  if (id.startsWith('pz-iv') || id==='pz-iii-h' || id==='pz-iii-j-special') {
    const rear=x-length*.549
    m.box(p.shadow,rear,gunY,z,.51,.477,width*.744,.088)
    m.box(p.body,rear-.044,gunY+.015,z,.517,.426,width*.733,.085)
    m.box(p.light,rear-.052,gunY+.257,z,.529,.061,width*.752,.072)
    for(const s of sides)m.box(p.iron,rear-.322,gunY+.174,z+width*.212*s,.045,.181,.097)
  }
  if (panzer || cruiser || family === 'american' || family === 'infantry') {
    const behind = x - length * .29, right = z - width * .24
    m.drum(p.iron, behind, roof + .084, right, .059, .17)
    m.rod(p.iron, [behind, roof + .163, right], [behind - .168, roof + .933, right], .018, 5, .006)
  }
}

export function armor(m: Sculpt, p: Paint, id: string) {
  const spec = records[id]
  if (!spec) throw new Error('Unknown tank silhouette ' + id)
  // A representative early desert scheme for the vehicles in service
  // in 1940–41. The log has no per-vehicle paint or tactical markings.
  if (['matilda-mk-ii','a9-cruiser','a10-cruiser','a13-cruiser','mark-vi-light'].includes(id)) {
    const h=spec[3]
    m.masks.push(
      {normal:[-.209,1,-.374],offset:h*.979,
        colors:new Map([[p.body,0xa1aa8d],[p.shadow,0x687360],[p.light,0xc6c8a7]])},
      {normal:[-.123,1,-.329],offset:h*.627,
        colors:new Map([[p.body,0x596759],[p.shadow,0x414d42],[p.light,0x8b9677]])},
    )
  }
  chassis(m, p, spec, id)
  if (spec[0] === 'tankette') tankette(m, p)
  else turret(m, p, spec, id)
}
export const tankModels = Object.keys(records)

/** Families of tracked gun mounts. The engine sometimes specifies only
 * a caliber and “SP”, so no inferred chassis goes in the equipment record. */
export function gunCarrier(m:Sculpt,p:Paint,id:string) {
  const bishop=id==='sp-25-pounder-gun', priest=id==='105mm-sp-howitzer'
  const marder=id==='marder-iii-sp', small=id==='pzjg-1-sp'
  const base=bishop||id==='sp-6-pounder'?'valentine-mk-ii':priest?'grant-m3':small?'pz-i':marder?'pz-ii':'pz-iii-h'
  const spec:Spec=marder?['panzer',4.61,2.14,1.42,4,2.738]:records[base]
  const [,l,w,h]=spec
  chassis(m,p,spec,base)
  const x=(priest ? 0.061:marder || small?-.152:-.017)*l
  const length=small||marder ? 0.401*l:l*.551
  const width=w*.791,half=width/2
  const y=h+.587
  m.box(p.iron,x,h+.027,0,length,.107,width,.098)
  if(bishop) {
    m.loft(p.body,[horizontal(h,plan(x,0,length,width,.162)),
      horizontal(h+1.341,plan(x-.047,0,length-.111,width-.113,.131))])
    m.box(p.light,x-.047,h+1.364,0,length-.134,.059,width-.139,.093)
    m.box(p.shadow,x-.38,h+1.416,.099,.839,.08,.667,.049)
    for(const s of sides) {
      m.box(p.shadow,x-.416,h+.648,s*(half-.003),.723,.919,.046,.06)
      m.box(p.body,x-.416,h+.65,s*(half+.022),.668,.842,.037,.055)
      rivets(m,p,x-1.13,h+1.123,s*(half-.023),8,.275)
    }
  } else {
    // Open fighting compartment and flared gun shield.
    const low=priest ? 0.64:.161
    for(const s of sides) {
      const z=s*half
      const plate:Profile=[[-length*.5+x,h],[x+length*.483,h],[x+length*.403,h+1.168],
        [x-.126*length,h+1.163],[x-length*.49,h+low]]
      m.loft(p.body,[broadside(z*.863,plate),broadside(z*.927,plate)])
      m.box(p.shadow,x-.116,h+.306,z*.683,.409,.277,.283)
      for(let j=0;j<4;j++)m.drum(p.brass,x-.823+j*.134,h+.267,z*.654,.049,.391)
      m.box(p.body,x+length*.436,h+.622,s*half*.59,.152,1.157,half*.784,.029)
    }
    m.box(p.shadow,x+.112,y,0,1.068,.46,.511,.061)
    m.box(p.body,x-length*.488,h+.163,0,.123,.322,width*.86)
    if(priest) {
      // Raised circular AA position gives the Priest its distinctive profile.
      const bx=x+.732,bz=half*.664
      m.drum(p.body,bx,h+1.074,bz,.441,.579,.435,14)
      m.drum(p.soot,bx,h+1.364,bz,.363,.018,.358,14)
      m.rod(p.shadow,[bx,h+1.198,bz],[bx,h+1.685,bz],.04)
      m.box(p.iron,bx,h+1.733,bz,.396,.139,.142)
      m.rod(p.rubber,[bx,h+1.729,bz],[bx+.936,h+1.793,bz],.039)
    }
  }
  const front=x+length*.435
  m.box(p.shadow,front,y,0,.483,.583,.731,.056)
  cannon(m,p,front+.206,y+.054,0,marder?2.781:small?1.618:bishop?1.912:2.302,small ? 0.063:.104,marder||priest)
}
