import { horizontal, plan, sides, type Paint, type Point, type Profile, type Sculpt } from './parts.ts'
import fleet from '../../data/tables/cw-fleet-schedule.json' with { type: 'json' }

const types=new Map(fleet.rows.map(v=>[v.ship,v.type]))
export function shipType(name:string) {
  return types.get(name.toLowerCase().replaceAll(' ','-')) ?? (name.startsWith('Coastal') ? 'coast':'BB')
}
export function shipClass(name:string) {
  const type=shipType(name)
  if(type==='BB')return 'Battleship'
  if(type==='DD')return 'Destroyer'
  if(type==='CLAA')return 'Anti-aircraft cruiser'
  return type==='coast'?'Coastal vessel':'Cruiser'
}
export function ship(m: Sculpt, p: Paint, name='') {
  const type=shipType(name), destroyer=type==='DD', aa=type==='CLAA', capital=type==='BB'
  const coastal=type==='coast'
  const two=['Bedouin','Mohawk','Nubian'].includes(name)
  const hunt=['Ledbury','Airedale'].includes(name)
  const third=aa && name!=='Dido'
  const paired=capital || aa || ['Ajax','Fiji'].includes(name)
  const triple=name==='Fiji'
  p={...p,body:0x75858c,light:0xc4c6b9,shadow:0x52636b,boards:0xad956e,accent:0x334e60,blue:0x1b3742}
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
  if (coastal) {
    m.box(p.body,-2.118,1.034,0,1.947,.622,1.641,.184)
    m.box(p.blue,-1.899,1.635,0,1.242,.733,1.267,.166)
    m.box(p.light,-1.887,2.022,0,1.373,.155,1.484,.153)
    m.drum(p.iron,-2.913,1.824,0,.223,1.334)
    m.rod(p.iron,[1.016,.821,0],[1.016,2.69,0],.073)
    m.rod(p.steel,[1.016,2.21,0],[3.173,1.113,0],.028)
    for (const x of [-.51,2.204]) {
      m.box(p.shadow,x,.972,0,1.412,.186,1.447,.069)
      m.box(p.boards,x,1.081,0,1.24,.128,1.39,.069)
    }
    return
  }
  for (const s of sides) {
    for (let i = -4; i < 5; i++) {
      const x = i * .515
      m.rod(p.iron, [x, .503, .967 * s], [x, .503, .991 * s], .052, 6)
    }
    m.beam(p.iron, [4.813, .906, .127 * s], [4.028, .921, .275 * s], .046)
    m.drum(p.steel, 4.069, .959, .275 * s, .101, .115)
  }

  // Group the major mounts along the recognition manual's silhouettes.
  function turret(x: number, y: number, dir: number) {
    const k=capital?1:aa ? 0.679:destroyer ? 0.656:.813
    m.drum(p.shadow, x, y + .145, 0, .422*k, .29, .417*k, 12)
    m.loft(p.body, [
      horizontal(y + .209, plan(x, 0, .881*k, .886*k, .14)),
      horizontal(y + .542, plan(x - .054 * dir, 0, .75*k, .788*k, .136)),
      horizontal(y + .629, plan(x - .054 * dir, 0, .641*k, .66*k, .097)),
    ], [p.body, p.light])
    m.box(p.accent, x - .136 * dir, y + .643, 0, .189, .03, .57)
    for (const s of triple?[-1,0,1]:sides) {
      const bore = (d: number): Point => [x + d * dir*k, y + .409 + (aa ? 0.36:.104) * d, .156 * s*k]
      m.rod(p.shadow, bore(.261), bore(.675), .112*k, 8, .086*k)
      m.rod(p.iron, bore(.651), bore(1.413), .066*k, 8, .057*k)
      m.rod(p.light, bore(.732), bore(.855), .076*k, 6)
    }
  }
  turret(third?3.538:3.11, .883, 1)
  turret(-3.824, .745, -1)
  m.box(p.shadow, 1.823, 1.132, 0, 1.164, .497, 1.047, .134, .046)
  m.box(p.shadow, -2.596, .994, 0, 1.285, .482, 1.091, .119, .036)
  if(!hunt) turret(third?2.596:1.989, 1.355, 1)
  if(paired||hunt) turret(-2.721, 1.225, -1)
  if(third) {
    m.box(p.shadow,1.766,1.373,0,.626,.777,.951,.087)
    turret(1.815,1.722,1)
  }
  if(destroyer&&!hunt) {
    m.drum(p.shadow,-2.634,1.346,0,.426,.224)
    for (let j=-2;j<=2;j++) m.rod(p.iron,[-2.674+j*.173,1.482,-.621],[-2.674+j*.173,1.482,.621],.072)
  }

  // Stepped bridge, dark glazed wheelhouse and a short rangefinder.
  m.box(p.body, -.441, .984, 0, 3.864, .49, 1.298, .197, .058)
  m.box(p.light, .804, 1.555, 0, 1.219, .775, 1.187, .168, .053)
  m.box(p.shadow, .841, 1.95, 0, 1.188, .142, 1.431, .146)
  m.box(p.blue, .885, 2.122, 0, .932, .246, 1.202, .176)
  m.box(p.light, .867, 2.293, 0, 1.155, .114, 1.331, .188)
  for (const z of [-.276, 0, .276]) m.box(p.body, 1.359, 2.115, z, .048, .254, .041)
  m.drum(p.body, 1.057, 2.436, 0, .251, .211)
  m.rod(p.iron, [1.106, 2.551, -.352], [1.106, 2.551, .352], .077)
  for (const x of capital || destroyer&&!two ? [-.842] : [-.469, -1.606]) {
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
