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

export function truck(m: Sculpt, p: Paint, variant = '') {
  // Chassis, differentials and mudguards.
  m.box(p.iron, 0, .80, 0, 5.14, .41, 1.34)
  m.box(p.shadow, -1.02, 1.03, 0, 3.25, .19, 2.07)
  for (const x of variant === 'heavy' ? [-1.99, -.85, 1.90] : [-1.68, 1.90]) {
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
    m.box(p.shadow, .8, 1.64, .965 * s, .18, .15, .031)
    m.box(p.steel, .456, 1.44, .993 * s, .194, .045, .084)
    m.beam(p.iron, [1.28, 2.05, .873 * s], [1.289, 2.277, 1.19 * s], .045)
    m.box(p.iron, 1.28, 2.275, 1.198 * s, .08, .225, .155, .029)
    m.box(p.glint, 1.227, 2.279, 1.198 * s, .026, .175, .105)
  }
  m.box(p.body, .769, 2.54, 0, 1.399, .19, 2.034, .127, .068)
  m.box(p.shadow, .745, 2.64, 0, .731, .022, .796, .042)
  m.box(p.body, .745, 2.665, 0, .689, .033, .755, .042)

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
  const bore = (x: number, off = 0): Point => [x, 1.495 + (antitank?.066:.225) * x + off, 0]
  m.rod(p.iron, bore(-1.43), bore(.851), .253, 10, .18)
  m.box(p.iron, -1.246, 1.228, 0, .526, .48, .593, .067, .05)
  m.rod(p.brass, bore(-1.588), bore(-1.484), .168)
  m.rod(p.shadow, bore(-1.036, -.317), bore(1.521, -.317), .138)
  m.rod(p.nickel, bore(1.521, -.317), bore(1.848, -.317), .097)
  const end=antitank?4.171:variant.includes('howitzer')?2.671:3.658
  m.rod(p.body, bore(.819), bore(end-.053), antitank?.118:.162, 10, antitank?.067:.117)
  m.rod(p.light, bore(.914), bore(1.105), .211)
  const brake=/pak-38|17-pounder|lefh18/.test(variant)
  m.rod(p.iron, bore(end-(brake?.41:.147)), bore(end),brake?.149:antitank?.073:.124,10)
  m.rod(p.soot, bore(end-.013), bore(end+.016),antitank?.046:.087)
  if(brake) for(const x of [end-.309,end-.14]) m.rod(p.soot,[x,bore(x)[1],-.154],[x,bore(x)[1],.154],.045)
  m.rod(p.iron, [-.863, 1.444, .081], [-.863, 1.444, .915], .076)
  m.rod(p.brass, [-.863, 1.444, .871], [-.863, 1.444, .929], .208, 10)
  m.rod(p.iron, [-.863, 1.444, .926], [-.863, 1.444, .942], .148, 10)
  m.rod(p.leather, [-.95, 1.55, .931], [-.95, 1.55, 1.132], .046)
}

function antiAircraft(m:Sculpt,p:Paint,id:string) {
  const heavy=id.startsWith('heavy') || id==='i-heavy', german=id.includes('88mm')
  const arm=heavy?2.598:1.716
  const level=heavy?1.721:1.316, r=heavy?.126:.068, end=heavy?4.382:2.753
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
  const slope=heavy?.382:.617
  const pt=(d:number,offset=0):Point=>[d,level+d*slope+offset,0]
  m.beam(p.shadow,pt(-1.18),pt(.45),heavy?.51:.376,heavy?.435:.341)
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
