import { rosterValues } from '../rosters.ts'
import { z } from 'zod'
import { other, sides, supplies, type Game, type Phase, type Side, type Unit } from '../model.ts'
import { check, count, die, hex, id, order, positive, side, unit, type RulePack } from '../rules.ts'
import { pair } from '../random.ts'
import { lose } from '../units.ts'
import { distance as boardDistance } from '../world/map.ts'
import { table } from '../setup/scenario.ts'
import { counterBlocks, counterProfile, removeCounterPoints } from '../setup/oa.ts'
import {
  badWeather, capacity, damageBase, destroyPlane, fighter, flying, grounded, shootDown, strafePlane,
  type Flight, type Plane,
} from './air.ts'
import { destroyed } from './breakdown.ts'
import { canDamageSite, damageSite, fortLevel, railAt } from './engineering.ts'
import { damageShip, shipAA } from './fleet.ts'
import { divertAA } from './forces.ts'
import { distance } from './movement.ts'
import { destroyPipeline, pipelineAt } from './rations.ts'
import { convoyAA, convoyLocated, damagePort, locateConvoy, portId, portInfo, strikeConvoy } from './shipping.ts'
import { ammoCost, draw, normalize } from './supply.ts'
import { attachedTrucks, firstLine, truckLoss, truckType } from './transport.ts'

const rangeTo = (s: Game, a: string, b: string) => s.world ? boardDistance(a, b) : distance(a, b)

// Sequential dice skip 17–20. Read the patched chart by range, including
// explicit no-effect entries, so the charts and the engine have one source.
const d66 = z.int().min(11).max(66).refine(n => n % 10 >= 1 && n % 10 <= 6, 'Use two d6 in order')
type Band = { from: number | null, to: number | null }
type Chart = { result: number | string, dice: (Band | null)[] }[]
type Weapon = 'bomb' | 'torpedo' | 'barrage'
const bombs: { columns: Record<Weapon, Band>[], groups: { id: string, rows: Chart }[] } = table('air-bombardment')
const strafe: { columns: Band[], rows: Chart } = table('strafing')
const aa: { columns: Band[], fighter_missions: Chart, other_missions: { destroyed: Chart, aborted: Chart },
  density_shift: { planes: Band, shift: number }[] } = table('anti-aircraft-results')
const kill: { differential: Band, kill_max: number | null }[] = table('tacair-kill').rows
const bonus: { differential: Band, adjustment: number }[] = table('maneuver-adjustment').rows
const mine: { bombload: Band, mined: number }[] = table('harbour-mining').rows
const naval: { planes: Band, respond: number }[] = table('convoy-reconnaissance').rows
const land: { planes_per_plus_one: number, rows: { roll: Band, reveal: number, all: boolean }[] } = table('air-reconnaissance')
const includes = (b: Band | null, n: number) => !!b && (b.from === null || n >= b.from) && (b.to === null || n <= b.to)
function read(rows: Chart, column: number, roll: number) {
  d66.parse(roll)
  if (column < 0) return 0
  const index = Math.min(column, rows[0].dice.length - 1)
  const row = rows.find(r => includes(r.dice[index], roll))
  check(row, 'No chart result for column ' + (index + 1) + ' and dice ' + roll)
  return typeof row.result === 'number' ? row.result : Number(row.result !== 'no-effect')
}

// §41.5 and the corrected secondary barrage alignment (E-056).
const bombEffects = {
  ship: 'units', truck: 'units', personnel: 'units', flak: 'units', airfield: 'air-facility-port',
  port: 'air-facility-port', road: 'road', rail: 'railroad', fort: 'fortification',
  dump: 'supply-dump', convoy: 'axis-naval-convoy',
}
type BombTarget = keyof typeof bombEffects

/** Ship damage, pins, destroyed points or levels. Dump and convoy results are percentages. */
export function bombardment(
  target: BombTarget, points: number, roll: number, weapon: Weapon | 'column' = 'bomb', shift = 0,
): number {
  check(Object.hasOwn(bombEffects, target), '§41.5 Unknown bombing target')
  check(weapon === 'column' || Object.hasOwn(bombs.columns[0], weapon), '§41.5 Unknown weapon')
  check(weapon !== 'torpedo' || target === 'ship', '§41.7 Only fleet strikes use the torpedo row')
  check(Number.isSafeInteger(points) && points >= 0 && Number.isSafeInteger(shift), '§41.5 Invalid points or shift')
  const column = weapon === 'column' ? points - 1 : bombs.columns.findIndex(c => includes(c[weapon], points))
  const group = bombs.groups.find(g => g.id === bombEffects[target])!
  return read(group.rows, points ? column + shift : -1, roll)
}

export function strafing(points: number, roll: number, shift = 0): number {
  check(Number.isSafeInteger(points) && points >= 0 && Number.isSafeInteger(shift), '§40.8 Invalid TacAir points')
  const column = strafe.columns.findIndex(b => includes(b, points))
  return read(strafe.rows, points ? column + shift : -1, roll)
}

export function flakResult(
  points: number, fighterMission: boolean, night: boolean, bombersAndTransports: number,
  killRoll: number, abortRoll?: number,
): { destroyed: number, aborted: number } {
  count.parse(points)
  count.parse(bombersAndTransports)
  const shift = fighterMission ? 0 : aa.density_shift.find(b => includes(b.planes, bombersAndTransports))?.shift ?? 0
  const i = aa.columns.findIndex(b => includes(b, points))
  const column = points ? Math.min(aa.columns.length - 1, i + shift) - Number(night) : -1
  const destroyed = read(fighterMission ? aa.fighter_missions : aa.other_missions.destroyed, column, killRoll)
  const aborted = fighterMission ? 0 : read(aa.other_missions.aborted, column, d66.parse(abortRoll))
  return { destroyed, aborted }
}

export function maneuverBonus(difference: number): number {
  check(Number.isInteger(difference), '§45.4 Maneuver difference must be an integer')
  return Math.sign(difference) * bonus.find(row => includes(row.differential, Math.abs(difference)))!.adjustment
}

export function killThreshold(difference: number): number {
  check(Number.isInteger(difference), '§45.5 TacAir difference must be an integer')
  return kill.find(row => includes(row.differential, difference))!.kill_max ?? 0
}

type Pair = { attacker: string, defender: string }
type Fight = {
  at: string
  side: Side
  wave: 'cap' | 'screen'
  group: string[]
  attackers: string[]
  defenders: string[]
  /** Zero in the first wave. A positive excess limits attacks on the screen. */
  excess: number
  optional: boolean
  line: Pair[]
  fired: string[]
  formation: Record<string, number>
}
type AirStep = 'combat' | 'suppression' | 'flak' | 'mission'
type Battery = { light: number, heavy: number }
type Malta = { month: number, batteries: Record<string, Battery> }
interface AirCombatState {
  malta: Malta
  step: AirStep
  engagement: Fight | null
  met: string[]
  intercepted: string[]
  suppressed: Record<string, number>
  fired: string[]
  struck: string[]
  nightFlak: boolean
  recon: { side: Side, target: string, reveals: { kind: string, toe: number }[] }[]
  located: number[]
  last: { kind: string, target: string, amount: number, rolls?: number[] } | null
}
declare module '../model.ts' {
  interface Registers { aircombat: AirCombatState }
}

function initial(malta: Malta = { month: -1, batteries: {} }): AirCombatState {
  return {
    malta, step: 'combat', engagement: null, met: [], intercepted: [], suppressed: {},
    fired: [], struck: [], nightFlak: false, recon: [], located: [], last: null,
  }
}

const strategic: Phase[] = ['maltaRaid', 'convoyBattle']
const combatPhases: Phase[] = [...strategic, 'airCombat', 'airReturn']
const strikePhases: Phase[] = [...strategic, 'airMission']
const unique = (items: string[]) => new Set(items).size === items.length
const active = (p: Plane) => !p.damage && (p.flight?.status === 'flying' || p.flight?.status === 'complete')
export function onSortie(s: Game): Plane[] {
  if (s.phase !== 'airReturn') return flying(s)
  return rosterValues(s.registers.air.planes).filter(p => active(p) && p.flight!.theater === 'support' && !p.flight!.oneWay)
}
export const cap = (p: Plane) => ['capO', 'capD', 'scramble'].includes(p.flight!.mission)
const offensive = (p: Plane) => cap(p) && p.flight!.mission !== 'capD'
export const strike = (p: Plane) => ['bombing', 'dual', 'torpedo', 'mining', 'strafing'].includes(p.flight!.mission)
const name = (p: Plane) => p.id
export const atSite = (s: Game, at: string, night: boolean) =>
  onSortie(s).filter(p => p.flight!.target === at && p.flight!.night === night)
const stamp = (p: Plane, at: string) => p.id + ':' + at
const air = (s: Game) => s.air
const combatOpen = (s: Game) => s.air && s.registers.aircombat.step === 'combat'
const canEngage = (s: Game) => combatOpen(s) && !s.registers.aircombat.engagement
const hasEngagement = (s: Game) => combatOpen(s) && !!s.registers.aircombat.engagement

// §§44.18, 60.46, 61.34, 62.36, 63.37. AA is a permanent ledger at the
// Maltese sites, while the other air combat records expire each sortie.
function total(batteries: Record<string, Battery>): Battery {
  return Object.values(batteries).reduce((a, b) => ({ light: a.light + b.light, heavy: a.heavy + b.heavy }), { light: 0, heavy: 0 })
}
const maltaAA = order('aircombat.maltaAA', ['setup', 'reorganization'], 'cw', '44.18, 60.46, 61.34, 62.36, 63.37',
  z.strictObject({ allocations: z.array(z.strictObject({ base: id, light: count, heavy: count.default(0) })).min(1) }),
  (s, _, { allocations }) => {
    const ledger = s.registers.aircombat.malta
    const next: Record<string, Battery> = {}
    for (const { base, light, heavy } of allocations) {
      const b = s.registers.air.bases[base]
      check(b?.region === 'malta' && !next[b.hex], '§44.18 Allocate once at each Maltese field')
      next[b.hex] = { light, heavy }
    }
    const old = total(ledger.batteries), sum = total(next)
    const limit = { graziani: 17, italian: 17, tobruk: 26, crusader: 24, 'last-chance': 48, 'long-retreat': 48, fox: 26, campaign: 17, brevity: 0 }
    if (s.phase === 'setup') check(sum.light + sum.heavy <= limit[s.scenario], '§44.18 Scenario Malta AA allowance exceeded')
    else check(sum.light === old.light && sum.heavy === old.heavy, '§44.18 Redeploy existing Malta AA only')
    ledger.batteries = next
  }, air)
const divert = order('aircombat.divert', 'reorganization', 'cw', '44.18',
  z.strictObject({ base: id, pool: id, weight: z.enum(['light', 'heavy']) }), (s, _, d) => {
    const b = s.registers.air.bases[d.base]
    const ledger = s.registers.aircombat.malta
    const month = Math.floor((s.turn + 1) / 4)
    check(b?.region === 'malta' && ledger.month !== month, '§44.18 One replacement per month for Malta')
    const points = d.weight === 'light' ? 1 : 4
    const all = total(ledger.batteries)
    check(all.light + all.heavy + points <= 48, '§44.18 Malta AA limit of 48')
    divertAA(s, d.pool, d.weight)
    const at = ledger.batteries[b.hex] ??= { light: 0, heavy: 0 }
    at[d.weight] += points
    ledger.month = month
  }, air)

function current(s: Game, planeId: string, owner?: Side): Plane {
  const p = onSortie(s).find(x => x.id === planeId)
  check(p && (!owner || p.side === owner), '§39 Required flight is not on this mission: ' + planeId)
  return p
}

// A daytime three-fighter offensive patrol must contest at least one occupied
// hex in its seven-hex zone. A contested home hex takes precedence.
export function projected(s: Game) {
  if (s.phase !== 'airCombat') return []
  const planes = flying(s).filter(p => !p.flight!.night)
  const seen = new Set(s.registers.aircombat.met)
  const zones = new Map<string, Plane[]>()
  for (const p of planes) {
    if (p.flight!.mission !== 'capO' || p.flight!.engaged) continue
    const origin = p.flight!.target
    if (!zones.has(origin)) zones.set(origin, [])
    zones.get(origin)!.push(p)
  }
  const patrols = []
  for (const [origin, members] of zones) {
    if (members.length < 3) continue
    const enemies = planes.filter(p => p.side !== members[0].side)
    if (enemies.some(p => p.flight!.target === origin)) continue
    const options = new Set(enemies.filter(p => !seen.has(stamp(p, p.flight!.target))
      && rangeTo(s, origin, p.flight!.target) === 1).map(p => p.flight!.target))
    if (options.size) patrols.push({ members, options })
  }
  return patrols
}

// §§40.26,45.14. A path interception is separate from the destination.
export function outstanding(s: Game, night?: boolean): Plane | undefined {
  const planes = flying(s)
  const seen = new Set(s.registers.aircombat.met)
  return planes.find(p => cap(p) && (night === undefined || p.flight!.night === night)
    && !seen.has(stamp(p, p.flight!.target))
    && planes.some(q => q.side !== p.side && q.flight!.target === p.flight!.target && q.flight!.night === p.flight!.night))
    ?? (night ? undefined : projected(s)[0]?.members[0])
}

function endCombat(s: Game) {
  check(!s.registers.aircombat.engagement, '§45 Finish the assigned air matchups')
  const contact = outstanding(s)
  check(!contact, '§45.14 Resolve opposed CAP at ' + contact?.flight?.target)
}
function endSuppression(s: Game) {
  const pending = flying(s).find(p => p.flight!.mission === 'suppression')
  check(!pending, '§40.73 Resolve fighter suppression at ' + pending?.flight?.target)
}
function endFlak(s: Game) {
  // §§41.65F,44.24. Strategic defensive fire uses the tracked AA ledger.
  if (!strategic.includes(s.phase)) return
  for (const p of flying(s)) {
    if (p.flight!.mission === 'suppression') continue
    const at = p.flight!.target
    if (s.phase === 'convoyBattle' && p.side === 'cw' && convoyAA(s, Number(at)) > suppressed(s, p)) {
      check(s.registers.aircombat.fired.includes(targetGroup(p)), '§41.65 Resolve convoy flak in lane ' + at)
    } else if (s.phase === 'maltaRaid' && p.side === 'axis') {
      const battery = s.registers.aircombat.malta.batteries[at]
      if (battery && (battery.heavy || battery.light > suppressed(s, p))) {
        check(s.registers.aircombat.fired.includes(targetGroup(p)), '§44.24 Resolve Maltese flak at ' + at)
      }
    }
  }
}

// Strategic raids contain the four tactical substeps inside a single phase.
// Allow forward progress over empty substeps only, never return to an earlier one.
function advanceTo(s: Game, next: AirStep) {
  const r = s.registers.aircombat
  const sequence: AirStep[] = ['combat', 'suppression', 'flak', 'mission']
  check(sequence.indexOf(next) >= sequence.indexOf(r.step), '§39 Air step has already closed')
  if (strategic.includes(s.phase)) {
    if (r.step === 'combat' && next !== 'combat') { endCombat(s); r.step = 'suppression' }
    if (r.step === 'suppression' && next !== 'suppression') { endSuppression(s); r.step = 'flak' }
    if (r.step === 'flak' && next === 'mission') endFlak(s)
  }
  r.step = next
}

function wave(
  at: string, side: Side, attackers: Plane[], defenders: Plane[],
  excess: number, optional: boolean,
): Fight {
  const formation: Record<string, number> = {}
  if (excess > 0) {
    for (const p of defenders) {
      if (p.kind !== 'bomber' || p.flight!.night) continue
      const n = defenders.filter(q => q.kind === 'bomber' && q.flight!.id === p.flight!.id).length
      formation[p.id] = n >= 18 ? 2 : n >= 6 ? 1 : 0
    }
  }
  return {
    at, side, group: [], wave: excess === 0 ? 'cap' : 'screen', attackers: attackers.map(name),
    defenders: defenders.map(name), excess, optional, line: [], fired: [], formation,
  }
}

function screen(at: string, planes: Plane[], optional: boolean): Fight | null {
  const remaining = planes.filter(active)
  const escorts = remaining.filter(cap)
  const delta = escorts.filter(p => p.side === 'axis').length * 2 - escorts.length
  if (delta === 0) return null
  const winner = delta > 0 ? 'axis' : 'cw'
  const opponents = remaining.filter(p => p.side !== winner && !cap(p))
  if (!opponents.length) return null
  return wave(at, winner, escorts.filter(p => p.side === winner), opponents, Math.abs(delta), optional)
}

const encounter = order('aircombat.encounter', combatPhases, 'referee', '39.4, 40.23–27, 41.47, 45.1', z.strictObject({
  at: hex, night: z.boolean().default(false), delta: z.boolean().default(false),
  // Unopposed choices are adjudicated together. Offensive CAP always initiates.
  initiate: z.array(side).max(2).default([]),
  search: z.record(id, die).default({}),
  // The play resolver looks up routes on the board. Check each contributing
  // patrol's origin, strength, time of day and previous interceptions.
  adjacent: z.array(id).default([]),
  intercept: z.strictObject({ side, mission: id }).optional(),
}), (s, _, d) => {
  const r = s.registers.aircombat
  check(!d.night || !outstanding(s, false), '§41.44 Resolve daytime contacts first')
  check(!d.night || (!d.adjacent.length && !d.intercept), '§39.44 Night flights cannot be intercepted')
  check(s.phase !== 'airReturn' || d.intercept, '§41.22 Only crossing interceptions occur on return')
  check(!strategic.includes(s.phase) || (!d.intercept && !d.adjacent.length), '§40.27 Use tactical interception on the map')
  if (!strategic.includes(s.phase)) {
    check(!badWeather(s, d.at, d.delta), '§29.4–5 Combat site closed to flight')
  }
  const planes = onSortie(s)
  const deflected = d.adjacent.map(key => current(s, key))
  check(unique(d.adjacent), '§40.23 Duplicate aircraft')
  for (const p of deflected) {
    const from = p.flight!.target
    check(p.flight!.mission === 'capO' && !p.flight!.night && from !== d.at && !p.flight!.engaged, '§40.23 Requires unused daytime offensive CAP')
    check((rangeTo(s, from, d.at) ?? 1) === 1, '§40.23 Target is outside the adjacent zone')
    const origin = atSite(s, from, false)
    check(origin.filter(q => q.side === p.side && q.flight!.mission === 'capO').length >= 3, '§40.23 Need three fighters to project a zone')
    check(!origin.some(q => q.side !== p.side), '§45.11 Engage enemies in the assigned hex first')
  }
  if (!d.night && !d.intercept) {
    for (const { members, options } of projected(s)) {
      if (options.size === 1 && options.has(d.at)) {
        check(members.some(p => deflected.includes(p)), '§40.26 Include an offensive patrol from ' + members[0].flight!.target)
      }
    }
    for (const p of deflected) p.flight!.target = d.at
  }
  let group = atSite(s, d.at, d.night)
  if (d.intercept) {
    const { side: guard, mission } = d.intercept
    check(deflected.every(p => p.side === guard), '§40.27 Only the intercepting patrol may project its zone')
    const hunters = [...group.filter(p => p.side === guard && p.flight!.mission === 'capO'), ...deflected]
    const travelers = planes.filter(p => p.side !== guard && p.flight!.id === mission && !p.flight!.night)
    check(hunters.length && travelers.length && travelers.every(p => p.flight!.target !== d.at), '§40.27 Requires crossing mission and offensive CAP')
    check(hunters.every(p => !r.intercepted.includes(p.id)), '§40.27 Only one interception per fighter')
    const destination = travelers[0].flight!.target
    const escorts = planes.filter(p => p.side !== guard && p.flight!.target === destination && !p.flight!.night && p.flight!.mission === 'capD')
    group = [...new Set([...hunters, ...travelers, ...escorts, ...(s.phase === 'airReturn' ? [] : group)])]
    r.intercepted.push(...hunters.map(name))
  }
  check(group.some(cap) && sides.every(who => group.some(p => p.side === who)), '§45.12 Need CAP and opposing aircraft at this site')
  check(unique(d.initiate) && d.initiate.every(who => group.some(p => cap(p) && p.side === who)), '§45.12 Only fighters on CAP can initiate')
  check(group.every(p => !r.met.includes(stamp(p, d.at))), '§40.27 Cannot engage twice at one site')
  r.met.push(...group.map(p => stamp(p, d.at)))
  if (d.night) {
    for (const p of group.filter(q => cap(q) && (offensive(q) || !group.some(a => a.side === q.side && !cap(a))))) {
      const roll = d.search[p.squadron]
      check(roll, '§41.47 Supply a night search die for squadron ' + p.squadron)
      if (roll > (p.nightFighter ? 3 : 1)) p.flight!.status = 'aborted'
    }
    group = group.filter(active)
    if (!group.some(cap) || !sides.every(who => group.some(p => p.side === who))) return
  }
  const guards = group.filter(cap)
  if (!guards.some(offensive) && !guards.some(p => d.initiate.includes(p.side))) {
    for (const p of group) p.flight!.status = 'aborted'
    return
  }
  const a = guards.filter(p => p.side === 'axis')
  const b = guards.filter(p => p.side === 'cw')
  for (const p of guards) p.flight!.engaged = true
  if (!a.length || !b.length) {
    r.engagement = screen(d.at, group, false)
    return
  }
  const attacker = a.length === b.length ? s.initiative : a.length > b.length ? 'axis' : 'cw'
  check(attacker, '§45.16 Equal forces need initiative')
  r.engagement = wave(d.at, attacker, attacker === 'axis' ? a : b, attacker === 'axis' ? b : a, 0, false)
  // Keep the entire group, including any passing escorts, for the second wave.
  r.engagement.group = group.map(name)
}, canEngage)

const match = order('aircombat.match', combatPhases, 'both', '45.19, 45.23–24, 45.31–34', z.strictObject({
  pairs: z.array(z.strictObject({ attacker: id, defender: id })),
}), (s, actor, { pairs }) => {
  const f = s.registers.aircombat.engagement
  check(f && f.side === actor && !f.line.length, '§45.16 Only the attacker may allocate this wave')
  const attackers = pairs.map(pair => pair.attacker)
  const defenders = new Set(pairs.map(pair => pair.defender))
  check(unique(attackers) && pairs.every(p => f.attackers.includes(p.attacker) && f.defenders.includes(p.defender)),
    '§45.19 Each available fighter is assigned once, against an eligible target')
  if (f.wave === 'cap') {
    check(defenders.size === f.defenders.length && f.attackers.every(key => attackers.includes(key) || !offensive(current(s, key))),
      '§45.23 Assign offensive fighters and cover every opposing fighter')
  } else {
    check(pairs.length <= f.excess && (pairs.length > 0 || f.optional), '§45.31–33 Use only the fighter excess against screened aircraft')
  }
  if (!pairs.length) { s.registers.aircombat.engagement = null; return }
  for (const p of pairs) {
    current(s, p.attacker).flight!.engaged = true
    current(s, p.defender).flight!.engaged = true
  }
  f.line = pairs
}, (s, actor) => hasEngagement(s) && s.registers.aircombat.engagement?.side === actor && !s.registers.aircombat.engagement.line.length)

const jettison = order('aircombat.jettison', combatPhases, 'both', '41.16, 45.7',
  z.strictObject({ plane: id, load: z.enum(['tanks', 'bombs']) }), (s, actor, d) => {
    const f = s.registers.aircombat.engagement!
    const p = current(s, d.plane, actor)
    check(f.line.some(pair => pair.attacker === p.id || pair.defender === p.id) && !f.fired.includes(p.id),
      '§45.7 Jettison after allocation and before firing')
    const flight = p.flight!
    if (d.load === 'tanks') {
      check(flight.tanks && !flight.jettisoned, '§45.7 Extended tanks unavailable')
      flight.jettisoned = true
    } else {
      check(p.kind === 'fighterBomber' && p.loaded && flight.status === 'flying' && flight.mission === 'bombing',
        '§45.7 Requires a fighter-bomber still carrying its bombload')
      p.loaded = false
    }
  }, s => hasEngagement(s) && !!s.registers.aircombat.engagement?.line.length)

const fire = order('aircombat.fire', combatPhases, 'referee', '45.0, 45.24, 45.34–36, 45.4–6', z.strictObject({
  attacker: d66.optional(), defender: d66.optional(),
}), (s, _, dice) => {
  const r = s.registers.aircombat
  const f = r.engagement
  check(f && f.line.length, '§45.19 Lock all matchups before firing')
  const { attacker, defender } = f.line.shift()!
  const a = current(s, attacker)
  const b = current(s, defender)
  const strength = (p: Plane) => p.tacAir + (fighter(p) ? p.pilot : f.formation[p.id] ?? 0)
  const diff = strength(a) - strength(b) + maneuverBonus(effectiveManeuver(a) - effectiveManeuver(b))
  const unloaded = b.kind === 'fighterBomber' && b.flight!.mission === 'bombing' && (!b.loaded || b.flight!.status === 'complete')
  const singleReply = f.wave === 'cap' || b.kind === 'dive' || (fighter(b) && (b.flight!.mission !== 'bombing' || unloaded))
  const replies = !singleReply || !f.fired.includes(defender)
  const defenderFirst = f.wave === 'screen' || f.line.some(pair => pair.defender === defender)
    || diff > 0 || (diff === 0 && b.pilot > a.pilot)
  const rolls: number[] = []
  r.last = { kind: 'airCombat', target: f.at, amount: 0, rolls }
  const shot = (p: Plane, target: Plane, rating: number, roll?: number): boolean => {
    if (!p.armed || (p === b && !replies)) return false
    // A first-shot kill cancels the reply, including its random draws.
    if (s.world) {
      const [tens, ones] = pair(s)
      roll = 10 * tens + ones
    }
    check(roll !== undefined, '§45.5 Roll for ' + p.id)
    rolls.push(roll)
    if (roll > killThreshold(rating)) return false
    shootDown(s, target, p)
    r.last = { kind: 'airLoss', target: target.id, amount: 1, rolls }
    return true
  }
  const attack = () => shot(a, b, diff, dice.attacker)
  const defend = () => shot(b, a, -diff, dice.defender)
  if (defenderFirst) { if (!defend()) attack() }
  else if (!attack()) defend()
  if (singleReply) f.fired.push(defender)
  // No retargeting after a kill, even for fighters that never got to fire.
  if (!s.registers.air.planes[b.id] || !active(b)) f.line = f.line.filter(pair => pair.defender !== defender)
  else if (unloaded && b.flight!.status === 'flying' && !f.line.some(pair => pair.defender === defender)) b.flight!.status = 'aborted'
  if (!f.line.length) {
    r.engagement = f.wave === 'cap' ? screen(f.at, f.group.map(key => s.registers.air.planes[key]).filter(Boolean), true) : null
  }
}, s => hasEngagement(s) && !!s.registers.aircombat.engagement?.line.length)

export const airframe = (p: Plane) => p.model.toLowerCase().replace(/^aircraft:[^:]+:/, '').replace(/[^a-z0-9]/g, '')

/** §40.92. The explicit Bf 110 correction in §4.44c supersedes the generic shift. */
export function effectiveManeuver(p: Plane): number {
  const model = airframe(p)
  const f = p.flight
  const interceptor = fighter(p) && (!f || cap(p) || !['bombing', 'mining', 'recon', 'torpedo'].includes(f.mission) || !p.loaded || f.status === 'complete')
  let rating = interceptor ? p.maneuver : f?.maneuver ?? p.maneuver
  if (interceptor && /^(bf|me)110/.test(model)) rating = f?.night ? 32 : 30
  if (f?.tanks && !f.jettisoned && p.extendedManeuver !== undefined) rating = Math.min(rating, p.extendedManeuver)
  if (f?.status === 'flying' && f.mission === 'bombing' && p.loaded && p.loadedManeuver !== undefined) {
    rating = Math.min(rating, p.loadedManeuver)
  }
  const dayPenalty = !p.flight?.night && /^(blenheim(?:mk)?(?:iv|4)f|ju88c)/.test(model)
  return rating - (dayPenalty ? 4 : 0)
}

function suppressionKey(p: Plane) {
  return p.side + ':' + Number(p.flight!.night) + ':' + p.flight!.target
}
function suppressed(s: Game, p: Plane) {
  return s.registers.aircombat.suppressed[suppressionKey(p)] ?? 0
}

const suppress = order('aircombat.suppress', [...strategic, 'suppression'], 'both', '40.71–77', z.strictObject({
  at: hex,
}), (s, actor, { at }) => {
  advanceTo(s, 'suppression')
  const fighters = atSite(s, at, false).filter(p => p.side === actor && p.flight!.mission === 'suppression')
  check(fighters.length > 0, '§40.71 No flak suppression fighters over this target')
  const r = s.registers.aircombat
  const n = Math.floor(fighters.length / 3)
  r.suppressed[suppressionKey(fighters[0])] = n
  for (const p of fighters) { p.flight!.engaged = true; p.flight!.status = 'complete' }
  r.last = { kind: 'suppressed', target: at, amount: n }
}, s => s.air && ['combat', 'suppression'].includes(s.registers.aircombat.step))

export function lowAttack(p: Plane) {
  return ['strafing', 'dual'].includes(p.flight!.mission) || (p.kind === 'dive' && p.flight!.mission === 'bombing')
}

export function targetGroup(p: Plane): string {
  const f = p.flight!
  const mission = cap(p) ? 'patrol' : lowAttack(p) ? 'low'
    : f.theater === 'convoy' ? 'convoy' : f.mission + ':' + (f.objective ?? '')
  return suppressionKey(p) + ':' + mission
}

function prioritized<T extends {id: string}>(all: T[], priority: string[]): T[] {
  check(unique(priority) && priority.every(k => all.some(v => v.id === k)), 'Invalid or repeated choice of losses')
  const byKey = new Map(all.map(v => [v.id, v]))
  return [...priority.map(k => byKey.get(k)!), ...all.filter(v => !priority.includes(v.id))]
}

const flak = order('aircombat.flak', [...strategic, 'flak'], 'both', '40.74–75, 41.48, 46, 47.21, 50.2', z.strictObject({
  against: id,
  guns: z.array(z.strictObject({
    unit: id, toe: positive, rating: positive, heavy: z.boolean().default(false), source: id.optional(),
  })).default([]),
  ships: z.array(id).default([]),
  // Only intrinsic AA unrepresented by a land unit or warship (e.g. Malta).
  fixedLight: count.default(0), fixedHeavy: count.default(0),
  kill: d66, abort: d66.optional(), priority: z.array(id).default([]),
}), (s, actor, d) => {
  advanceTo(s, 'flak')
  const r = s.registers.aircombat
  const p = current(s, d.against, other(actor))
  const f = p.flight!
  check(f.mission !== 'suppression' && f.theater !== 'recon', '§46.24 Immune flak target')
  check(!r.nightFlak || f.night, '§41.44 Daytime flak is finished')
  const key = targetGroup(p)
  check(!r.fired.includes(key), '§46.26 This target group has already undergone flak')
  const group = prioritized(flying(s).filter(q => targetGroup(q) === key), d.priority)
  const convoy = s.phase === 'convoyBattle'
  check(!convoy || (actor === 'axis' && !(d.fixedLight || d.fixedHeavy || d.guns.length || d.ships.length)),
    '§41.65 Convoy AA is intrinsic to the lane')
  const battery = s.phase === 'maltaRaid' && s.registers.aircombat.malta.batteries[f.target]
  if (s.phase === 'maltaRaid') {
    check(actor === 'cw' && !d.guns.length && (!battery || !(d.fixedLight || d.fixedHeavy)),
      '§44.18 Use registered Maltese flak where allocated')
  }
  check(unique(d.guns.map(g => g.unit)) && unique(d.ships), '§46.11 Duplicate battery or ship')
  let light = convoy ? convoyAA(s, Number(f.target)) : battery ? battery.light : d.fixedLight
  let heavy = battery ? battery.heavy : d.fixedHeavy
  for (const g of d.guns) {
    const u = unit(s, g.unit, actor)
    check(u.hex === f.target && g.toe <= u.toe && !['truck', 'recovery'].includes(u.kind), '§46.21 Guns must be available at the target')
    if (['armor', 'infantry', 'recce'].includes(u.kind)) check(lowAttack(p), '§46.22 Only strafers and dive bombers')
    draw(s, u, 'ammo', ammoCost(s, u, 'flak', g.toe), g.source)
    if (g.heavy) heavy += g.toe * g.rating
    else light += g.toe * g.rating
  }
  for (const key of d.ships) {
    const ship = s.registers.fleet.ships[key]
    check(key === 'San Giorgio' ? actor === 'axis' && f.target === 'C4807' : actor === 'cw' && ship?.hex === f.target,
      '§30.38 Flak ship outside this hex')
    light += shipAA(s, key)
  }
  check(heavy + light > 0, '§46 No AA points declared')
  const points = heavy + Math.max(0, light - suppressed(s, p))
  const dense = group.filter(q => q.kind === 'bomber' || q.kind === 'transport').length
  const tally = flakResult(points, cap(p) || lowAttack(p), f.night, dense, d.kill, d.abort)
  // Work from a fixed group snapshot. Kills precede compulsory aborts.
  for (const q of group.slice(0, tally.destroyed)) shootDown(s, q)
  for (const q of group.slice(tally.destroyed, tally.destroyed + tally.aborted)) q.flight!.status = 'aborted'
  r.fired.push(key)
  r.nightFlak = f.night
  r.last = { kind: 'flakLoss', target: f.target, amount: Math.min(group.length, tally.destroyed) }
}, s => s.air && s.registers.aircombat.step !== 'mission')

export function navalReconnaissance(planes: number, roll: number): boolean {
  positive.parse(planes)
  return d66.parse(roll) <= naval.find(row => includes(row.planes, planes))!.respond
}

export function reconnaissance(planes: number, roll: number): number | 'all' {
  const adjusted = die.parse(roll) + Math.floor(positive.parse(planes) / land.planes_per_plus_one)
  const result = land.rows.find(row => includes(row.roll, adjusted))!
  return result.all ? 'all' : result.reveal
}

// §§3.62, 16.53, 42.24. Even a complete result does not reveal the size
// of a truck convoy or the contents of an attached transport record.
export function reconnaissanceTargets(s: Game, actor: Side, at: string, quota: number | 'all') {
  const combat = hostile(s, actor, at).filter(u => u.toe && !['truck', 'sgsu', 'recovery'].includes(u.kind))
  if (quota === 'all') return combat
  const battalions = combat.filter(u => {
    const size = s.registers.forces.profiles[u.id]?.level
    return size ? size === 'battalion' : u.stacking === 1
  })
  return battalions.length || s.registers.recon.dummies[at]?.side === other(actor) ? battalions : combat
}

const recon = order('aircombat.recon', ['convoyRecon', 'airMission'], 'both', '42.2, 42.5', z.strictObject({
  at: hex, roll: z.union([die, d66]), majorCity: z.boolean().default(false),
  reports: z.array(z.union([
    z.strictObject({ unit: id, toe: count }), z.strictObject({ dummy: z.literal(true), toe: count }),
  ])).default([]),
}), (s, actor, d) => {
  const r = s.registers.aircombat
  const flights = atSite(s, d.at, false)
  const scouts = flights.filter(p => p.side === actor && p.flight!.mission === 'recon')
  check(scouts.length, '§42 No active reconnaissance mission at this site')
  if (s.phase === 'convoyRecon') {
    check(actor === 'cw' && !d.reports.length, '§42.5 Only Commonwealth convoy search is resolved here')
    const lane = Number(d.at)
    if (navalReconnaissance(scouts.length, d.roll) && locateConvoy(s, lane)) r.located.push(lane)
    r.last = { kind: 'navalRecon', target: d.at, amount: Number(r.located.includes(lane)) }
  } else {
    check(!d.majorCity && !s.registers.engineering.sites[d.at]?.city && !s.bombarded.includes(d.at) && !flights.some(p => strike(p) && p.flight!.mission !== 'strafing'),
      '§42.22–25 No major cities or bombed sites')
    const quota = reconnaissance(scouts.length, d.roll)
    const targets: Pick<Unit, 'kind' | 'id' | 'toe'>[] = reconnaissanceTargets(s, actor, d.at, quota)
    const dummy = s.registers.recon.dummies[d.at]
    if (dummy && dummy.side !== actor) targets.push({ id: ':dummy', kind: 'armor', toe: 3 })
    check(d.reports.length === (quota === 'all' ? targets.length : Math.min(quota, targets.length)), '§42.27 Incorrect number of units reported')
    const rank = (u: Pick<Unit, 'kind'>) => u.kind === 'armor' ? 0 : u.kind === 'infantry' ? 1 : u.kind === 'gun' ? 2 : 3
    const ordered = prioritized(targets, d.reports.map(item => 'unit' in item ? item.unit : ':dummy'))
    const ranking = targets.map(rank).sort((a, b) => a - b)
    const reveals = d.reports.map(({toe}, i) => {
      const target = ordered[i]
      check(rank(target) === ranking[i] && Math.abs(target.toe - toe) <= 2, '§42.24 Report armor first and within two TOE')
      return { kind: target.kind, toe }
    })
    r.recon.push({ side: actor, target: d.at, reveals })
    r.last = { kind: 'landRecon', target: d.at, amount: reveals.length }
  }
  for (const p of scouts) p.flight!.status = 'complete'
}, (s, actor) => air(s) && (s.phase === 'airMission' || actor === 'cw'))

const strikeInput = z.strictObject({
  planes: z.array(id).min(1).max(4096), target: id.optional(),
  roll: d66.optional(), strafe: d66.optional(), dice: z.array(die).default([]),
  priority: z.array(id).default([]), majorCity: z.boolean().default(false),
  coastal: z.boolean().default(false), repair: z.boolean().default(false), protection: z.number().positive().max(1_000_000).optional(),
})
type Strike = z.output<typeof strikeInput>
export type Objective = NonNullable<Flight['objective']>
export const hostile = (s: Game, who: Side, at: string) => rosterValues(s.units)
  .filter(u => u.status === 'active' && u.side !== who && u.hex === at && u.kind !== 'raider' && u.id !== s.registers.recon.escort?.sas)

// §41.31 refers to the §12.22 list of battalion and company targets.
export function personnel(s: Game, u: Unit) {
  if (['truck', 'recovery', 'sgsu', 'raider'].includes(u.kind)) return false
  if (u.kind !== 'hq') return true
  const profile = counterProfile(s, u)
  return !!profile && !profile.parenthesized && !!(profile.attack || profile.defense || profile.barrage || profile.antiArmor || profile.augmented)
}

function checkObjective(s: Game, actor: Side, d: Strike, flight: Flight, group: Plane[]) {
  const at = flight.target
  const objective = flight.objective!
  const site = s.registers.engineering.sites[at]
  const city = site?.city || d.majorCity
  const fort = fortLevel(s, at)
  const strafers = group.filter(p => ['strafing', 'dual'].includes(p.flight!.mission))
  const bombers = group.filter(p => p.flight!.mission !== 'strafing')
  if (strafers.length) {
    check(!city && !flight.night, '§40.55 Strafing not permitted in a city or at night')
    check(['personnel', 'truck', 'attachedTruck', 'dump', 'grounded', 'tank', 'port', 'pipeline'].includes(objective),
      '§40.54 Unavailable strafing target')
    if (objective === 'tank') {
      check(actor === 'cw' && strafers.every(p => p.nation === 'cw' && /^hurricane(?:mk)?(?:ii|2)d/.test(airframe(p))),
        '§40.65 Requires Commonwealth Hurricane IID')
    }
  }
  if (bombers.length) {
    check(!['grounded', 'pipeline', 'tank'].includes(objective), '§41.3 Illegal bombing target')
    check(fort < 3 || !['personnel', 'truck', 'attachedTruck', 'flak', 'dump'].includes(objective),
      '§25.23 Reduce the level-three city before attacking its occupants')
    if (objective === 'personnel') check(!city || fort <= 1, '§41.31 Reduce city defenses first')
    if (objective === 'truck' || objective === 'attachedTruck') {
      check(!city || fort === 0, '§41.32 Reduce city defenses to zero first')
      if (objective === 'attachedTruck') check(bombers.every(p => p.capabilities.includes('dual')), '§41.32 Requires dual capability')
    }
    if (flight.night) {
      check((objective === 'fort' && city) || objective === 'port' ||
        (['road', 'rail'].includes(objective) && (d.coastal || site?.coastal)), '§41.37–38 Ineligible night target')
    }
    if (['Tripoli', 'Tunis', 'Bizerta', 'Tripolitania', 'Gabes'].includes(at)) {
      check(actor === 'cw' && ['port', 'airfield'].includes(objective), '§41.81 Only ports and grounded aircraft')
    }
    if (objective === 'mines') check(bombers.every(p => p.flight!.mission === 'mining'), '§41.39 Harbor mines required')
  }
  return { fort, strafers, bombers }
}

// §§40.62,41.32. Balance truck classes and cargoes separately. The defender's
// priority list breaks ties. A single truck counter can carry several cargoes.
function reduceTrucks(s: Game, targets: Unit[], amount: number) {
  const lost = new Map<string, number>()
  const tally = (key: string) => lost.get(key) ?? 0
  while (amount-- > 0) {
    const choices = targets.filter(u => u.toe).map(u => {
      const t = s.registers.transport.trucks[u.id]
      const type = truckType(s, u)
      const resource = supplies.filter(r => t?.cargo[r]).sort((a, b) => tally(a) - tally(b))[0]
      const cargo = resource ?? t?.duty ?? 'convoy'
      return { u, type, resource, cargo, score: tally(type) + tally(cargo) }
    })
    if (!choices.length) return
    const { u, type, resource, cargo } = choices.sort((a, b) => a.score - b.score || tally(a.cargo) - tally(b.cargo))[0]
    truckLoss(s, u, 1, u.hex, true, resource)
    lose(u, 1)
    lost.set(type, tally(type) + 1)
    lost.set(cargo, tally(cargo) + 1)
  }
}

function loseArmor(s: Game, u: Unit, points: number, model?: string) {
  if (u.kind === 'armor' && points) destroyed(s, u, points)
  lose(u, points)
  if (model && points) removeCounterPoints(s, u, model, points)
}

function strikeUnits(s: Game, actor: Side, d: Strike, at: string, objective: Objective, hits: number, strafed: number) {
  const targets = hostile(s, actor, at)
  const trucks = targets.filter(u => u.kind === 'truck')
  switch (objective) {
    case 'personnel': {
      const group = prioritized(targets.filter(u => personnel(s, u)), d.priority)
      check(group.length, '§41.31 No personnel here')
      if (d.strafe !== undefined) {
        const victim = group.find(p => p.id === d.target)
        check(victim && ['infantry', 'engineer'].includes(victim.kind), '§40.61 Strafe an infantry-type battalion')
        let n = Math.min(victim.toe, strafed)
        const mounts = attachedTrucks(s, victim).filter(u => s.registers.transport.trucks[u.id].duty === 'infantry')
        lose(victim, n)
        for (const mount of mounts) {
          if (n <= 0) break
          const seats = { light: 0.5, medium: 1, heavy: 2 }[truckType(s, mount)]
          const quantity = Math.min(mount.toe, Math.ceil(n / seats))
          truckLoss(s, mount, quantity, mount.hex, true)
          lose(mount, quantity)
          n -= quantity * seats
        }
      }
      let points = hits
      for (const u of group) {
        if (u.airPinned || !u.toe) continue
        const weight = ['armor', 'gun'].includes(u.kind) ? 2 : 1
        if (weight > points) continue
        points -= weight
        u.airPinned = true
      }
      break
    }
    case 'truck': case 'attachedTruck': {
      const selected = trucks.filter(u => firstLine(s, u) === (objective === 'attachedTruck')
        && (!d.target || u.id === d.target || s.registers.transport.trucks[u.id]?.host === d.target))
      check(selected.length, '§41.32 No trucks in the designated group')
      reduceTrucks(s, prioritized(selected, d.priority), hits + strafed)
      break
    }
    case 'flak': {
      if (s.phase === 'maltaRaid') {
        const b = s.registers.aircombat.malta.batteries[at]
        check(b && b.light + b.heavy, '§44.18 No Maltese flak here')
        const light = Math.min(b.light, hits)
        b.light -= light
        b.heavy = Math.max(0, b.heavy - (hits - light))
        break
      }
      // The resolver supplies the current AA-capable counters in priority order.
      check(d.priority.length, '§41.33 Specify the anti-aircraft units')
      const batteries = prioritized(targets.filter(u => !['truck', 'recovery'].includes(u.kind)), d.priority)
      for (const battery of batteries.slice(0, d.priority.length)) {
        if (!hits) break
        if (s.world) {
          for (const b of counterBlocks(s, battery)) {
            if (!hits || !b.antiAir) continue
            const loss = Math.min(hits, b.points)
            loseArmor(s, battery, loss, b.model)
            hits -= loss
          }
          continue
        }
        const loss = Math.min(hits, battery.toe)
        loseArmor(s, battery, loss)
        hits -= loss
      }
      break
    }
    case 'tank': {
      const dummy = s.registers.recon.dummies[at]
      if (!d.target && dummy && dummy.side !== actor) delete s.registers.recon.dummies[at]
      if (d.target) {
        const u = unit(s, d.target, other(actor))
        const listed = counterProfile(s, u)?.protection
        const protection = listed ?? d.protection
        check(u.hex === at && protection && (!d.protection || d.protection === protection),
          '§40.65 Identify the armored target and its protection rating')
        const armored = counterBlocks(s, u).filter(b => b.protection > 0)
        if (!armored.length) loseArmor(s, u, Math.min(Math.ceil(strafed / protection), u.toe))
        for (const block of armored) {
          if (strafed <= 0) break
          const loss = Math.min(block.points, Math.ceil(strafed / block.protection))
          loseArmor(s, u, loss, block.model)
          strafed -= loss * block.protection
        }
      } else check(dummy && dummy.side !== actor, '§40.65 No armored target')
      break
    }
    case 'dump': {
      const depot = d.target && s.depots[d.target]
      check(depot && depot.hex === at && depot.side !== actor, '§41.35 Select an enemy dump in this hex')
      // R-171. In abstract supply the bombing target represents every
      // counter in the hex. A strafing sortie still picks just one.
      const all = !s.logistics && d.roll !== undefined
        ? Object.values(s.depots).filter(x => x.hex === at && x.side !== actor) : [depot]
      for (const target of all) {
        if (target.kind === 'dummy') { delete s.depots[target.id]; continue } // §54.12
        const percent = Math.min(100, hits + (target === depot ? 10 * strafed : 0))
        for (const key of supplies) target.stock[key] = Math.max(0, target.stock[key] - Math.ceil(target.stock[key] * percent / 100))
        normalize(s, target)
      }
      if (hits) reduceTrucks(s, prioritized(trucks.filter(u => !firstLine(s, u)), d.priority), Math.ceil(hits / 10))
      break
    }
  }
}

export function strafeShift(objective: Objective, fort: number) {
  if (objective === 'dump' || objective === 'truck') return 1 - fort
  if (objective === 'attachedTruck') return -fort
  // The §40.8 modifiers already include fort level for these two targets.
  if (objective === 'personnel') return fort >= 2 ? -2 : -1
  return objective === 'tank' && fort >= 2 ? -1 : 0
}

function completeStrike(s: Game, actor: Side, d: Strike) {
  advanceTo(s, 'mission')
  check(unique(d.planes), '§41.12 A plane attacks only once')
  const group = d.planes.map(key => current(s, key, actor))
  const f = group[0].flight!
  const at = f.target
  const objective = f.objective
  check(objective && group.every(p => strike(p) && p.flight!.target === at && p.flight!.night === f.night &&
    p.flight!.objective === objective), '§41.12 All aircraft must have the same declared objective, time and target')
  if (f.night) check(!flying(s).some(p => !p.flight!.night && (strike(p) || p.flight!.mission === 'recon')), '§41.44 Resolve day missions before night')
  const { fort, strafers, bombers } = checkObjective(s, actor, d, f, group)
  const torpedoes = group.filter(p => p.flight!.mission === 'torpedo').length
  let bombs = bombers.reduce((total, p) => {
    const load = p.flight!.bombs ?? p.bombs
    return total + (p.flight!.mission === 'torpedo' ? p.torpedoPoints ?? load : load)
  }, 0)
  if (f.night) bombs = Math.floor(bombs / 2)
  const tac = strafers.reduce((total, p) => total + p.tacAir, 0)
  if (objective === 'port') bombs += Math.floor(tac / 2)
  if (objective === 'convoy') {
    check(actor === 'cw' && s.phase === 'convoyBattle' && convoyLocated(s, Number(at)), '§41.64 Must locate convoy')
    check(atSite(s, at, false).filter(strike).length === group.length, '§41.66 Total all bombs attacking the lane')
    if (2 * torpedoes >= group.length) bombs = Math.ceil(bombs * 5 / 4)
  }
  const torpedoAttack = objective === 'ship' && torpedoes > 0
  check(!torpedoAttack || torpedoes === group.length, '§41.72 Bomb and torpedo attacks against ships use separate rolls')

  if (strafers.length || objective === 'port') {
    const key = [actor, at, Number(f.night), objective, d.target ?? ''].join(':')
    check(!s.registers.aircombat.struck.includes(key), '§40.53 Resolve a single combined attack on this target')
    if (objective === 'port') {
      check(!atSite(s, at, f.night).some(p => p.side === actor && strike(p) && p.flight!.objective === objective && !group.includes(p)),
        '§40.66 Combine all attacking port aircraft')
    }
    s.registers.aircombat.struck.push(key)
  }
  let hits = 0
  if (objective === 'mines') {
    check(group.length === 6 && d.dice.length === 1, '§41.39 Roll one die per group of six bombers')
    hits = Number(d.dice[0] <= mine.find(row => includes(row.bombload, Math.ceil(bombs / 6)))!.mined)
  } else if (bombs) {
    const target = objective === 'attachedTruck' ? 'truck' : objective
    check(target !== 'pipeline' && target !== 'tank' && target !== 'grounded', '§41.3 Invalid target')
    // §25.23 protects contents. E-045 specifically calls for only one
    // column against troops at level two outside a city.
    const shift = target === 'personnel' && fort === 2 ? -1 : ['personnel', 'flak', 'truck', 'dump'].includes(target) ? -fort : 0
    hits = bombardment(target, bombs, d66.parse(d.roll), torpedoAttack ? 'torpedo' : 'bomb', shift)
  }
  let strafed = 0
  if (strafers.length && objective !== 'port') {
    strafed = strafing(tac, d66.parse(d.strafe), strafeShift(objective, fort))
    if (objective === 'grounded' || objective === 'tank') {
      check(d.dice.length === strafed, '§40.63–65 Supply ' + strafed + ' secondary dice')
      strafed = d.dice.reduce((a, b) => a + b, 0)
    }
  }
  switch (objective) {
    case 'port': case 'mines': {
      const key = portId.parse(d.target)
      const port = portInfo(s, key)
      check(port.hex === at && port.side !== actor, '§41.39 Choose a hostile port at the target')
      damagePort(s, key, hits, objective === 'mines')
      break
    }
    case 'airfield': case 'grounded': {
      const base = d.target && s.registers.air.bases[d.target]
      check(base && base.side !== actor && base.hex === at && !['italy', 'sicily', 'crete'].includes(base.region), '§41.36 Select a hostile target field')
      const planes = prioritized(rosterValues(s.registers.air.planes).filter(p => p.base === base.id && grounded(p)), d.priority)
      if (objective === 'grounded') {
        check(base.region !== 'tripoli', '§41.84 Bomb rather than strafe the Tripoli boxes')
        for (const p of planes.slice(0, strafed)) strafePlane(s, p)
      } else {
        const levels = base.region === 'tripoli' ? hits : Math.min(hits, capacity(s, base))
        if (base.region !== 'tripoli' && levels > 0) damageBase(s, base, levels)
        for (const p of planes.slice(0, Math.floor(planes.length * levels / 10))) destroyPlane(s, p)
      }
      break
    }
    case 'fort': case 'road': case 'rail': {
      const target = objective === 'fort' && d.repair ? 'repair' : objective
      check(canDamageSite(s, at, target), '§41.37–38 Target missing or already neutralized this stage')
      if (hits) damageSite(s, at, target, hits)
      break
    }
    case 'pipeline':
      check(pipelineAt(s, at) && railAt(s, at) !== 'built', '§52.25 Select an intact pipeline outside the railway')
      if (strafed >= 2) destroyPipeline(s, at)
      break
    case 'ship':
      check(actor === 'axis' && d.target && !f.night, '§41.34 Designate a Commonwealth ship by day')
      damageShip(s, d.target, hits, at)
      break
    case 'convoy':
      strikeConvoy(s, Number(at), hits, d.roll)
      break
    default: strikeUnits(s, actor, d, at, objective, hits, strafed)
  }
  if (bombers.length && f.theater === 'support' && !s.bombarded.includes(at)) s.bombarded.push(at)
  for (const p of group) p.flight!.status = 'complete'
  s.registers.aircombat.last = { kind: objective, target: d.target ?? at, amount: hits + (objective === 'dump' ? 10 : 1) * strafed }
}

const attack = order('aircombat.strike', strikePhases, 'both', '39.2, 40.5–6, 41.2–9', strikeInput, completeStrike, air)

// §39.0. The plotted objective may prove empty or ineligible after the aircraft arrive.
// This is an exhausted sortie, not a voluntary abort or a chance to retarget.
const noTarget = order('aircombat.noTarget', ['maltaRaid', 'airMission'], 'both', '39.0, 41.12',
  z.strictObject({ flight: id, reason: z.enum(['empty', 'ineligible']) }), (s, actor, d) => {
    advanceTo(s, 'mission')
    const group = flying(s).filter(p => p.side === actor && p.flight!.id === d.flight && strike(p))
    check(group.length, '§39 No active strike')
    const f = group[0].flight!
    if (f.night) check(!flying(s).some(p => !p.flight!.night && (strike(p) || p.flight!.mission === 'recon')), '§41.44 Resolve daytime strikes first')
    for (const p of group) p.flight!.status = 'complete'
    s.registers.aircombat.last = { kind: d.reason, target: f.target, amount: 0 }
  }, air)

export const aircombat: RulePack = {
  initial: () => ({ aircombat: initial() }),
  orders: [maltaAA, divert, encounter, match, jettison, fire, suppress, flak, recon, attack, noTarget],
  enter(s) {
    if (!s.air) return
    if (s.phase === 'airReturn') s.registers.aircombat.step = 'combat'
    else if (combatPhases.includes(s.phase) || s.phase === 'convoyRecon') s.registers.aircombat = initial(s.registers.aircombat.malta)
    if (s.phase === 'reserve' && s.phasing !== s.first) {
      for (const u of rosterValues(s.units)) if (u.side === s.first) u.airPinned = false
    }
  },
  leave(s) {
    if (!s.air) return
    if (s.phase === 'airCombat') endCombat(s)
    if (s.phase === 'airReturn') check(!s.registers.aircombat.engagement, '§41.22 Resolve the return interception')
    if (s.phase === 'suppression') endSuppression(s)
    if (s.phase === 'flak') endFlak(s)
    if (strategic.includes(s.phase)) advanceTo(s, 'mission')
    if (strikePhases.includes(s.phase) || s.phase === 'convoyRecon') {
      const pending = flying(s).find(p => strike(p) || p.flight!.mission === 'recon')
      check(!pending, '§39 Resolve the remaining flight: ' + pending?.flight?.id)
    }
    if (s.phase === 'stageEnd') {
      for (const u of rosterValues(s.units)) if (u.airPinned) u.airPinned = false
      s.registers.aircombat = initial(s.registers.aircombat.malta)
    }
  },
}
