import type { Side } from '../../src/model.ts'

export type Placement = [string, string]
export type Move = { pieces: string[], path: string[], assault?: boolean, reject?: boolean }
export type Fire = { piece: string, points: number, at: string, kind: 'gun' | 'armor' | 'infantry', number: number }
export type Assignment = { unit: string, target: string, close?: number, anti?: number }
export type Half = {
  moves?: Move[], fires?: Partial<Record<Side, Fire[]>>, forces?: Partial<Record<Side, Assignment[]>>,
  retreat?: Move[], targets?: string[], fallback?: string[],
}
export type Script = {
  name: string, seed: number, setup: Placement[], arrivals: Placement[],
  /** First and second halves of GT32.1, then first and second halves of GT32.2. */
  halves: [Half, Half, Half, Half],
}
export const sequence: Side[] = ['cw','axis','cw','axis']
export const mark = (i: number) => ['1A','1B','2A','2B'][i]
export const posts = ['C4321','C4021','C4020','C3922']

const garrison = 'unit:it:ii-20-infantry-bn'
const field = 'unit:cw:8-fld'
const guards = 'unit:cw:3-cldgds'
const column: Placement[] = [['unit:de:i-8-pz-bn','C3714'], ['unit:de:33-pzjg-bn','C3814']]
const opening: Placement[] = [
  [garrison,'C3922'], ['unit:it:57th-artillery-regt','C4021'], ['unit:de:ii-5-pz-bn','C4020'],
  ['unit:de:3-aufkl-bn','C3918'], ['unit:de:i-75-arty-bn','C4217'], ['unit:de:33-aufkl-bn','C4017'],
  ['unit:de:15-krad-bn','C3817'], ['unit:it:i-62-bn','C4321'], ['unit:cw:2-3-aus-at','C3824'],
]
const none = {}
const shell: Fire = { piece: field, at:'C3922', kind:'infantry', number:1, points:6 }
const fire: Half = {
  moves: [{ pieces:[field], path:['C3823','C3822'] }],
  fires: { cw: [shell] },
}
const assault: Half = {
  moves: [{ pieces:[guards], path:['C3822'], assault:true }],
  forces: { cw:[{ unit:guards, target:'C3922', close:6 }], axis:[{ unit:garrison, target:'C3922', close:7 }] },
  targets: ['C3922'], fallback: ['C3923'],
}
const withdraw: Half = { moves:[
  { pieces:['unit:de:ii-5-pz-bn'], path:['C4019','C3919'] },
  { pieces:['unit:it:57th-artillery-regt'], path:['C4020','C4120','C4119'] },
  { pieces:[garrison], path:['C3821','C3820','C3819'] },
] }
const occupy: Half = { moves:[
  { pieces:['unit:cw:11-hus'], path:['C3620','C3720','C3820','C3920','C4020','C4021'] },
  { pieces:['unit:cw:2-rflbde'], path:['C3823','C3822','C3922'] },
] }
// Pause at each possible encounter on the exact same path. The two hosts
// can stop a long request at different points to ask about reactions.
const waypoints: Half = { moves:[
  { pieces:['unit:cw:11-hus'], path:['C3620','C3720'] },
  { pieces:['unit:cw:11-hus'], path:['C3820'] },
  { pieces:['unit:cw:11-hus'], path:['C3920'] },
  { pieces:['unit:cw:11-hus'], path:['C4020','C4021'] },
  { pieces:['unit:cw:2-rflbde'], path:['C3823','C3822','C3922'] },
] }
const retake: Half = { moves:[{ pieces:['unit:de:ii-5-pz-bn'], path:['C3920','C4020'] }] }
const evacuate: Half = { moves:[
  ...withdraw.moves!.map(m => m.pieces.includes('unit:it:57th-artillery-regt')
    ? { ...m, path:[...m.path,'C4118'] } : m),
  { pieces:['unit:it:ii-62-bn','unit:it:i-62-bn'], path:['C4420','C4419','C4418'] },
] }
const advance: Half = { moves:[
  ...waypoints.moves!,
  ...['C4121','C4220','C4321'].map(at => ({ pieces:['unit:cw:11-hus'],path:[at] })),
] }
const cruiser = 'unit:cw:2-rtr', panzer = 'unit:de:ii-5-pz-bn'
const armour: Placement[] = opening.map(([u, at]) => [u, u === panzer ? 'C3922' : u === garrison ? 'C4020' : at])
const duel: Half = {
  moves:[{ pieces:[cruiser], path:['C3620','C3721','C3821'] }],
  forces:{ cw:[{ unit:cruiser, target:'C3922', anti:10 }], axis:[{ unit:panzer, target:'C3922', anti:14 }] },
}
const desert = ['C3520','C3519','C3418','C3319','C3318','C3217','C3117','C3016']
const endurance: Half = {
  moves:[
    { pieces:[cruiser], path:[...desert,'C2916','C2815','C2715','C2614','C2514','C2413'] },
    { pieces:['unit:cw:4-rtr'], path:['C3722','C3621','C3521',...desert.slice(0,6)] },
    { pieces:['unit:cw:4-rha'], path:desert },
  ],
}

export const scripts: Script[] = [
  { name:'stand-fast', seed:1979, setup:opening, arrivals:column, halves:[none, none, none, none] },
  { name:'maneuver', seed:1941, setup:opening, arrivals:column, halves:[
    { moves:[
      { pieces:['unit:cw:11-hus'], path:['C4321'], reject:true },
      { pieces:['unit:cw:4-rtr'], path:['C3822'], reject:true },
      { pieces:['unit:cw:11-hus'], path:['C3620','C3720','C3719'] },
      { pieces:['unit:cw:4-rtr'], path:['C3722'] },
    ] },
    { moves:[{ pieces:['unit:de:15-krad-bn'], path:['C3717'] }] },
    { moves:[{ pieces:['unit:cw:11-hus'], path:['C3619','C3519'] }] },
    { moves:[{ pieces:['unit:de:i-8-pz-bn'], path:['C3715','C3716'] }] },
  ] },
  { name:'shell-halfaya', seed:1979, setup:opening, arrivals:column, halves:[fire,none,none,none] },
  { name:'take-halfaya', seed:1979, setup:opening, arrivals:column, halves:[assault,none,none,none] },
  { name:'long-approach', seed:1942, setup:opening, arrivals:column, halves:[none,withdraw,occupy,none] },
  { name:'take-the-road', seed:1942, setup:opening, arrivals:column, halves:[none,withdraw,waypoints,none] },
  { name:'tank-duel', seed:7, setup:armour, arrivals:column, halves:[duel,none,none,none] },
  { name:'stand-at-halfaya', seed:2, setup:opening, arrivals:column, halves:[{...assault, fallback:[]},none,none,none] },
  { name:'endurance', seed:1941, setup:opening, arrivals:column, halves:[endurance,none,none,none] },
  { name:'recapture', seed:1942, setup:opening, arrivals:column, halves:[none,withdraw,waypoints,retake] },
  { name:'drive-to-bardia', seed:1942, setup:opening, arrivals:column, halves:[none,evacuate,advance,none] },
]

// Same operations, different dice. The extra case repeats seed 2 with the
// specific choice to stand, as opposed to the specified retreat route.
export const seeds = [...Array.from({ length:16 }, (_, i) => i), 42, 1940, 1941, 1942, 1978, 1979, 2026]
export const runs = scripts.flatMap(p => ['shell-halfaya','take-halfaya','tank-duel'].includes(p.name)
  ? seeds.map(seed => ({ ...p, seed })) : [p])
