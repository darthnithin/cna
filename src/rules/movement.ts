import { rosterValues } from '../rosters.ts'
import { z } from 'zod'
import { other, type Game, type Side, type Unit } from '../model.ts'
import { check, count, die, hex, id, order, unit, weatherAt, RuleError, type RulePack } from '../rules.ts'
import { changeCohesion, effectiveCPA, lose, spend } from '../units.ts'
import { isCombat, stackLoad, stackLimit, hexHasAmmo, recordOccupation } from '../world/board.ts'
import { cells, edge as mapEdge, neighbors } from '../world/map.ts'
import { canTravel, resolveVehicleCapture, travel } from './breakdown.ts'
import { airSite, mineAt, mineEngineer, railAt, revealMine, roadAt, terrainAt } from './engineering.ts'
import { canDepart, formation, formationRoot, stacking } from './forces.ts'
import { recapture, surrenderUnit } from './prisoners.ts'
import { isHalfRationed, requireWater } from './rations.ts'
import { availableStock, captureAt, fuelMove } from './supply.ts'
import { attachedTrucks, isLightTruck, moveAttached, truckLoss } from './transport.ts'

// §8.37. Columns are leg CP, motor CP, vehicle breakdown points, stacking limit.
// Swamp uses the crossing (road or railroad) cost. Additional hexside costs follow.
const ground = {
  clear: [2, 2, 4, 6], gravel: [2, 2, 6, 6], marsh: [3, 2, 6, 6],
  vegetation: [3, 3, 3, 6], rough: [3, 4, 8, 6], mountain: [4, 6, 12, 3],
  delta: [2, 4, 2, 6], desert: [3, 4, 24, 6], city: [1, 0.5, 0.5, 8],
  swamp: [1, 0.5, 0.5, 6],
} as const
const crossing = {
  none: [0, 0, 0], ridge: [2, 4, 2], upSlope: [2, 4, 2], downSlope: [1, 2, 2],
  upEscarpment: [6, 0, 0], downEscarpment: [4, 8, 6], wadi: [1, 4, 8],
  majorRiver: [8, 0, 0], minorRiver: [3, 6, 1], sea: [0, 0, 0], lake: [0, 0, 0],
} as const
const terrains = z.enum(Object.keys(ground) as (keyof typeof ground)[])
const edges = z.enum(Object.keys(crossing) as (keyof typeof crossing)[])
const mobility = z.enum(['standard', 'lightTruck', 'camel', 'motorcycle', 'unarmored'])
const termini = ['Tunis', 'Gabes', 'Tripoli', 'Tripolitania', 'A2802'] as const
const endpoint = z.enum(termini)
type Mobility = z.infer<typeof mobility>
type Terrain = z.infer<typeof terrains>
type Endpoint = z.infer<typeof endpoint>
const stepSchema = z.strictObject({
  to: hex, terrain: terrains.default('clear'), edge: edges.default('none'),
  via: z.enum(['open', 'road', 'track', 'railroad', 'unfinished']).default('open'),
  mine: z.enum(['friendly', 'enemy', 'dummy']).optional(),
})
export type Step = z.infer<typeof stepSchema>
export function routeStepSchema() { return stepSchema }

// Committing a route attests the printed hexes, connections and enemy information.
// The non-phasing side can also report ZOCs on a stationary unit under §10.16.
const zone = z.strictObject({
  hex, battalions: count.default(1),
  // §10.16 permits a yes/no declaration without revealing enemy strengths.
  basis: z.strictObject({
    stacking: z.number().nonnegative(), raw: z.number().nonnegative(),
    edge: edges.default('none'), canEnter: z.boolean().default(true),
  }).optional(),
})
export type Zone = z.infer<typeof zone>
const zones = z.array(zone).max(6).default([])
const pathStep = stepSchema.extend({ zones, mineRolls: z.record(id, die).optional() })
const march = z.strictObject({
  unit: id, stack: z.array(id).max(2000).default([]), source: id.optional(),
  path: z.array(pathStep).min(1).max(2000), contact: z.boolean().optional(),
  engineer: z.boolean().default(false),
})
const moveOrder = march.extend({
  near: z.boolean().optional(), adjacent: z.array(id).max(2000).default([]),
  declareAssault: z.union([z.boolean(), hex]).default(false),
})
type March = z.output<typeof march>
type Profile = { mobility: Mobility, garrison?: string, flak: boolean }
type Marker = { hex: string, terrain: Terrain, via: Step['via'] }
type Progress = { cp: number, stopped: boolean, near: boolean, zones: Zone[] }
type Obligation = { units: string[], minimum: number, fired: number, assault?: string[] }
type Transit = { origin: Endpoint, destination: Endpoint, total: number, position: number }
type Movement = {
  profiles: Record<string, Profile>, markers: Record<string, Marker>,
  transit: Record<string, Transit>, transited: string[],
  eligible: string[], advances: string[], vacated: string[], started: boolean,
  probes: Record<string, string[]>,
  progress: Record<string, Progress>, hold: Record<string, Obligation>,
  trigger: { mover: string, stack: string[], adjacent: string[], ground: string[], declared: string | null, rommel: boolean } | null,
}
declare module '../model.ts' {
  interface Registers { movement: Movement }
  interface World { stackAllowance?: Record<string, number> }
}

function initial(): Movement {
  return {
    profiles: {}, markers: {}, transit: {}, transited: [], eligible: [], advances: [], vacated: [],
    progress: {}, probes: {}, hold: {}, started: false, trigger: null,
  }
}

function coordinate(location: string) {
  const m = /^([A-E])\s?(\d{2})(\d{2})$/.exec(location)
  if (!m) return null
  const row = Number(m[2])
  const col = Number(m[3]) + 33 * (m[1].charCodeAt(0) - 65)
  return { row, q: col - Math.ceil(row / 2) }
}

// The printed maps have 33 columns each (§56.26). Named locations retain
// referee-supplied adjacency where a board coordinate is unavailable.
export function distance(a: string, b: string): number | null {
  if (a === b) return 0
  const p = coordinate(a), q = coordinate(b)
  if (!p || !q) return null
  const x = p.q - q.q, y = p.row - q.row
  return Math.max(Math.abs(x), Math.abs(y), Math.abs(x + y))
}

function adjacent(a: string, b: string) {
  check((distance(a, b) ?? 1) === 1, '§8.13 Expected adjoining hexes: ' + a + ' and ' + b)
}

function route(s: Game, from: string, step: Step): Step['via'] {
  const points = [from, step.to]
  if (step.via === 'railroad') {
    check(!points.some(h => railAt(s, h) === 'destroyed' || (!s.world && railAt(s, h) === 'unfinished')), '§8.47 No intact railroad')
  }
  if (step.via === 'road') {
    const roads = points.map(h => roadAt(s, h))
    if ((!s.world && roads.includes('unfinished')) || roads.includes('destroyed')) return 'track' // §24.52
  }
  return step.via === 'unfinished' ? 'track' : step.via
}

function mineType(s: Game, u: Unit, step: Step) {
  const known = mineAt(s, step.to)
  if (!known) return step.mine
  const type = known.side === u.side ? 'friendly' : known.dummy ? 'dummy' : 'enemy'
  check(!step.mine || step.mine === type, '§26.1 Minefield differs from the registered field')
  return type
}

export function profileOf(s: Game, u: Unit): Mobility {
  const kind = s.registers.forces.profiles[u.id]?.specialty
  if (kind === 'motorcycle' || kind === 'camel') return kind
  if (kind === 'unarmoredRecce') return 'unarmored'
  if (u.kind === 'truck' && isLightTruck(s, u)) return 'lightTruck'
  return s.registers.movement.profiles[u.id]?.mobility ?? 'standard'
}

/** One traversed hex and its entering hexside, excluding the cost of breaking contact. */
export function cost(s: Game, u: Unit, from: string, data: unknown, profile = profileOf(s, u), engineer = false) {
  return price(s, u, from, stepSchema.parse(data), profile, engineer)
}

function price(s: Game, u: Unit, from: string, step: Step, profile: Mobility, engineer: boolean, mixed = false) {
  adjacent(from, step.to)
  const via = route(s, from, step)
  return routePrice(s, u, from, { ...step, via }, profile, engineer, true, mixed)!
}

/** The world supplies an adjacent, normalized step with the actual route.
 * Avoid schema work and exceptions during pathfinding. */
export function routePrice(s: Game, u: Unit, from: string, step: Step, profile = profileOf(s, u), engineer = false, explain = false, mixed = false) {
  const { to, edge, via } = step
  const terrain = s.world ? step.terrain : terrainAt(s, to) ?? step.terrain
  function blocked(message: string): null {
    if (explain) throw new RuleError(message)
    return null
  }
  const motor = u.motorized && profile !== 'camel'
  const road = via === 'road', rail = via === 'railroad', track = via === 'track'
  const weather = weatherAt(s, to)
  const rain = weather === 'rain', sand = weather === 'sand' && terrain !== 'delta'
  const previous = s.registers.movement.markers[u.id]
  const origin = (s.world && cells.get(from)?.terrain) ?? terrainAt(s, from) ?? (previous?.hex === from ? previous.terrain : null)
  const extraWadi = s.world && (edge.endsWith('Slope') || edge.endsWith('Escarpment')) &&
    mapEdge(from, to).features.includes('wadi')
  const wadi = edge === 'wadi' || extraWadi
  const light = profile === 'lightTruck' || profile === 'motorcycle'

  if (termini.slice(0, 4).some(h => from === h || to === h)) return blocked('§8.8 Use movement.transit for the western boxes')
  if (u.side === 'cw' && /^A\s?\d{2}0[0-8]$/.test(to)) return blocked('§8.19 West of Marble Arch')
  if (edge === 'lake' || edge === 'sea') return blocked('§8.32 Impassable hexside')
  if (terrain === 'swamp' && !road && !rail) return blocked('§8.37 Swamp requires a road or railroad')
  if (terrain === 'desert' && light) return blocked('§8.45 Light trucks and motorcycles cannot enter desert')
  if (motor && (terrain === 'marsh' || origin === 'marsh') && !road && !track && !light && u.kind !== 'recce')
    return blocked('§8.44 Salt marsh requires a road or track')
  if (motor && edge === 'upEscarpment') return blocked('§8.42 Vehicles cannot climb an escarpment')
  const descent = motor && edge === 'downEscarpment'
  if (descent && !track) return blocked('§8.42 Vehicles descend escarpments only by track')
  const river = edge === 'majorRiver' || edge === 'minorRiver'
  if (river && (rain || (motor && edge === 'majorRiver')) && !road && !rail)
    return blocked('§§8.37, 29.57 River crossing requires a bridge')
  if (rain && wadi && !road && !rail) return blocked('§§8.41, 29.55 Flooded wadi')
  if (rain && terrain === 'delta' && motor && !road && !rail) return blocked('§29.58 Vehicles require a road or railroad in the delta')
  if (origin === 'delta' && weatherAt(s, from) === 'rain' && u.hex === from &&
      !(previous?.hex === from && (previous.via === 'road' || previous.via === 'railroad')))
    return blocked('§29.58 Immobilized in the flooded delta')

  const idx = motor ? 1 : 0
  const base = ground[terrain], side = crossing[edge]
  // Errata §8.37 replaces the printed flat track CP with half the underlying cost.
  const factor = track || (road && rain) ? 0.5 : 1
  const entry = mixed ? Math.max(base[0], base[1]) : base[idx]
  let cp = road && !rain ? (motor && !mixed ? 0.5 : 1) : entry * factor
  let bp = road && !rain ? 0.5 : base[2] * factor
  if (wadi && rain) cp += 2
  if (!(road && !rain) && !((road || rail) && river) && !(edge === 'wadi' && rain)) {
    cp += (mixed ? Math.max(side[0], side[1]) : side[idx]) * (descent ? 1 : factor)
    bp += side[2] * (descent ? 1 : factor)
    if (extraWadi && !rain) {
      cp += crossing.wadi[mixed ? 1 : idx] * factor
      bp += crossing.wadi[2] * factor
    }
  }
  const field = mineType(s, u, step)
  if (field === 'friendly') cp += engineer ? 0 : motor ? 4 : 1
  else if (field) {
    cp += engineer ? (motor ? 4 : 2) : (motor ? u.cpa : 4)
    bp += 2
  }
  if (profile === 'lightTruck' && !road) bp += edge === 'none' ? 1 : 2
  if (sand) cp *= 2
  return { cp, bp: motor ? bp : 0, sandCp: sand ? cp : 0 }
}

export function fighters(u: Unit) {
  return u.toe > 0 && !['engineer', 'truck', 'sgsu', 'recovery', 'raider'].includes(u.kind) && (u.kind !== 'hq' || u.stacking > 0)
}

function fighter(s: Game, u: Unit) {
  return s.world ? isCombat(s, u) : fighters(u)
}

function activeAt(s: Game, at: string) {
  return rosterValues(s.units).filter(v => v.status === 'active' && v.hex === at && v.kind !== 'raider' && v.id !== s.registers.recon.escort?.sas)
}

export function qualifyingZones(at: string, list: Zone[]): Zone[] {
  check(new Set(list.map(z => z.hex)).size === list.length, '§10.28 Report each source hex once')
  for (const z of list) adjacent(at, z.hex)
  return list.filter(({ basis }) => !basis || (basis.stacking > 1 && basis.raw >= 10 && basis.canEnter &&
    !['sea', 'lake', 'majorRiver', 'upEscarpment', 'downEscarpment'].includes(basis.edge)))
}

function roadPoints(s: Game, u: Unit) {
  if (u.work === 'construction') return 0
  if (u.kind === 'truck') return s.registers.transport.trucks[u.id]?.host ? 0 : Math.ceil(u.toe / 5) / 2
  return stacking(s, u)
}

export function checkStack(s: Game, step: Step, occupants: Unit[], moving: Unit[], stop: boolean) {
  const profiles = s.registers.movement.profiles
  const terrain = terrainAt(s, step.to) ?? step.terrain
  if (s.logistics && ['track', 'road', 'unfinished'].includes(step.via) && moving.some(u => u.motorized)) {
    const onRoad = occupants.filter(u => {
      const at = s.registers.movement.markers[u.id]
      return at?.hex !== step.to || ['road', 'track'].includes(at.via)
    })
    const load = [...onRoad, ...moving].reduce((sum, u) => sum + roadPoints(s, u), 0)
    check(load <= 5, '§9.33 Road/track limit exceeded — take the terrain route')
  }
  if (!stop) return
  const all = [...occupants, ...moving]
  if (s.world) {
    const { points, companies } = stackLoad(s, step.to, all)
    check(points <= Math.max(stackLimit(step.to), s.world.stackAllowance?.[step.to] ?? 0), '§9.31 Terrain stacking limit exceeded')
    check(terrain === 'city' || companies <= 5, '§9.25 More than five unattached companies')
    return
  }
  const field = airSite(s, step.to)
  let freeFlak = field?.kind === 'airfield' ? 3 : field ? 1 : 0
  let points = 0, companies = 0
  for (const u of all) {
    const info = profiles[u.id]
    if (u.kind === 'truck' || u.kind === 'sgsu' || info?.garrison === step.to) continue
    if ((info?.flak || s.registers.forces.profiles[u.id]?.specialty === 'antiAir') && (terrain === 'city' || freeFlak-- > 0)) continue
    const sp = stacking(s, { ...u, hex: step.to })
    points += sp
    if (sp === 0 && u.stacking === 0 && u.kind !== 'hq' && !formation(s, u).length) companies++
  }
  check(points <= ground[terrain][3], '§9.31 Terrain stacking limit exceeded')
  check(terrain === 'city' || companies <= 5, '§9.25 More than five unattached companies')
}

export function progress(s: Game, u: Unit): Progress {
  return s.registers.movement.progress[u.id] ??= { cp: 0, near: false, stopped: false, zones: [] }
}

export function recordNear(s: Game, u: Unit, near: boolean) {
  progress(s, u).near = near
}

function unprotected(s: Game, u: Unit) {
  return u.kind === 'sgsu' && !activeAt(s, u.hex).some(v => v.side === u.side && fighter(s, v))
}

// An unsupported ground crew which missed its evasion is lost (§35.12).
function closeWindow(s: Game) {
  const m = s.registers.movement
  for (const key of m.trigger?.ground ?? []) {
    const v = s.units[key]
    if (v.status === 'active' && unprotected(s, v)) lose(v, v.toe)
  }
  m.trigger = null
}

// §15.93. A probing counter may leave without breaking contact with that
// particular opponent. It still cannot step straight from one ZOC to another.
export function probeContact(s: Game, attackIds: string[], defenseIds: string[], target: string) {
  const m = s.registers.movement
  for (const key of [...attackIds, ...defenseIds]) {
    const exemptions = m.probes[key] ??= []
    const sources = attackIds.includes(key) ? [target] : attackIds.map(k => s.units[k].hex)
    for (const location of sources) if (!exemptions.includes(location)) exemptions.push(location)
  }
}

export function assertMayMove(s: Game, u: Unit, march: {path: unknown[], contact?: boolean}) {
  const state = s.registers.movement
  const prior = state.progress[u.id]
  check(canTravel(s, u), '§21.24 Resolve pending wear')
  check(canDepart(s, u), '§61.38 This force cannot leave yet')
  check(!state.transit[u.id] && !state.transited.includes(u.id), '§8.83 In transit or already moved off-map this stage')
  check(!u.railUsed && u.cpa > 0 && u.cohesion > -26, '§§3.4, 6.26, 8.73 Immobile unit')
  check(u.kind !== 'raider' && s.registers.recon.escort?.sas !== u.id, '§27 Move raiders and escorted SAS by their own rules')
  if (s.phase === 'assault') return // §10.36 imposed withdrawal
  check(u.reserve !== 2 && (!u.reserve || (!prior?.cp && march.path.length === 1)), '§18.22 Reserve movement limit')
  check(!u.pinned, '§12.44 Pinned unit cannot move')
  if (s.phase === 'reaction') {
    const trigger = state.trigger
    check(trigger && trigger.adjacent.includes(u.id), '§8.51 No new adjacent enemy move to react to')
    const approaching = unit(s, trigger.mover, s.phasing!)
    check(!u.airPinned && !u.engaged && !march.contact, '§§8.53, 41.92 Pinned, engaged or already in an enemy ZOC')
    check(u.motorized || s.registers.prisoners.guards[u.id], '§8.53 Unit cannot react')
    if (u.kind === 'sgsu') check(unprotected(s, u), '§35.12 Only an unprotected ground crew may react')
    if (u.kind === 'recovery') {
      check(!u.hex.startsWith('#') && activeAt(s, u.hex).some(v => v.side === u.side && fighter(s, v)),
        '§22.63 Delivery squadron requires combat protection')
    }
    if (u.kind === 'truck') {
      check(!s.registers.transport.trucks[u.id]?.host, '§8.98 Attached trucks move with the host')
      check(activeAt(s, u.hex).some(v => v.side === u.side && fighter(s, v)), '§8.53 Convoy must be stacked with a combat unit')
    }
    const p = stacking(s, approaching), d = stacking(s, u)
    const tooSmall = (p <= 1 && d >= 5) || (p === 0 && d >= 2)
    check(tooSmall || trigger.declared !== u.hex || effectiveCPA(approaching) < effectiveCPA(u) + 6, '§8.53 Faster attacker has declared assault')
  } else {
    check(!u.work, '§§5, 24 Training or construction prohibits voluntary movement')
    if (s.phase === 'trucks') {
      check(u.kind === 'sgsu', '§35.12 Move only ground crews in this order')
      return
    }
    check(!['truck', 'recovery', 'sgsu'].includes(u.kind) && !s.registers.prisoners.guards[u.id],
      '§§5, 8.18, 28, 35 Use the convoy or towing phase')
    check(!prior?.stopped, '§10.23 Already stopped in an enemy ZOC')
    check(!s.repeat || u.freshRelease || state.eligible.includes(u.id), '§8.23 Previous movement did not finish near an enemy')
    if (u.airPinned) check(!march.contact && !prior?.zones.length, '§41.91 Air pin prevents leaving a ZOC')
  }
}

function marchUnits(s: Game, actor: Side, data: March) {
  const members = [data.unit, ...data.stack].map(i => unit(s, i, actor))
  const origin = members[0].hex
  check(new Set(members).size === members.length, '§8.0 Duplicate unit in stack')
  for (const u of members) {
    check(u.hex === origin, '§8.0 A moving stack must start together')
    check(formation(s, u).every(v => members.includes(v)), '§19 Detach unit or move the whole formation')
    assertMayMove(s, u, data)
    requireWater(s, u, 'move')
  }
  return members
}

function exposed(s: Game, step: z.output<typeof pathStep>, u: Unit, engineer: boolean) {
  const mine = mineType(s, u, step)
  if (!mine || mine === 'friendly') return false
  if (mineAt(s, step.to)) revealMine(s, step.to)
  if (mine === 'dummy' || engineer || !u.toe || !u.motorized || !['armor', 'infantry', 'truck'].includes(u.kind)) return false
  const roll = step.mineRolls?.[u.id]
  check(roll, '§26.25 Supply a mine roll for ' + u.id)
  return roll >= 5
}

export function crossesZoc(s: Game, u: Unit, step: z.output<typeof pathStep>, occupants: Unit[], movers: Unit[]) {
  if (!step.zones.length) return false
  check(s.phase !== 'assault', '§10.36 Surrender instead of entering an enemy ZOC')
  check(u.kind !== 'recovery', '§22.63 Delivery squadron may not enter an enemy ZOC')
  const supported = occupants.some(v => fighter(s, v))
  if (s.logistics && !availableStock(s, u, 'ammo') && !(s.world && hexHasAmmo(s, step.to, u.side))) {
    const ammo = [...occupants, ...movers].some(v => availableStock(s, v, 'ammo') > 0)
    const dump = Object.values(s.depots).some(d => d.side === u.side && d.hex === step.to && d.kind !== 'dummy')
    check(ammo || dump, '§50.12 Out of ammunition entering enemy control')
  }
  if (supported) return false // §10.26
  check(s.phase !== 'reaction', '§8.55 Cannot react into enemy control')
  check(!u.reserve && !u.airPinned && !isHalfRationed(s, u), '§§18, 41, 51 Restricted unit cannot enter enemy control')
  check(fighter(s, u) || (u.kind === 'engineer' && occupants.length), '§10.29 No unsupported noncombat entry')
  return true
}

export function departure(s: Game, u: Unit, reported = false) {
  const before = s.registers.movement.progress[u.id]
  const ordinary = s.phase !== 'assault' && s.phase !== 'reaction'
  const contact = ordinary && !before?.cp && (reported || !!before?.zones.length)
  const exemptions = s.registers.movement.probes[u.id]
  const mustBreak = reported || before?.zones.some(z => !exemptions?.includes(z.hex))
  return { contact, breakCost: !ordinary ? 0 : u.engaged ? 4 : contact && mustBreak ? 2 : 0 }
}

function runMarch(s: Game, actor: Side, data: March) {
  const m = s.registers.movement, reacting = s.phase === 'reaction', forced = s.phase === 'assault'
  const movers = marchUnits(s, actor, data)
  const origin = movers[0].hex
  const end = data.path.at(-1)!
  const engineer = data.engineer || movers.some(u => {
    const kind = mineEngineer(s, u)
    return kind === 'battalion' || (kind === 'hq' && u.side === 'cw')
  })
  const plans = movers.map(u => {
    const { contact, breakCost } = departure(s, u, data.contact)
    const companions = formation(s, u)
    const mixed = companions.some(v => v.motorized !== u.motorized)
    const peers = companions.map(v => movers.indexOf(v))
    return { u, contact, breakCost, mixed, peers, cp: 0, bp: 0, sandCp: 0, losses: 0, stop: false, profile: profileOf(s, u) }
  })

  let from = origin
  for (const [index, step] of data.path.entries()) {
    const final = index === data.path.length - 1
    const here = activeAt(s, step.to).filter(v => !movers.includes(v))
    check(here.every(v => v.side === actor), '§8.13 Enemy-occupied hex')
    if (!s.world) step.terrain = terrainAt(s, step.to) ?? step.terrain
    step.via = route(s, from, step)
    step.zones = qualifyingZones(step.to, step.zones)
    checkStack(s, step, here, movers, final || forced)
    // R-004. An attached mixed formation moves as one counter. Standalone
    // counters that happen to march together still pay their own rates.
    const rates = plans.map(({u, profile, mixed}) =>
      price(s, u, from, step, profile, engineer || !!mineEngineer(s, u), mixed))
    for (const [i, plan] of plans.entries()) {
      const u = plan.u
      plan.stop = crossesZoc(s, u, step, here, movers)
      check(!plan.stop || final, '§10.23 Stop immediately on entering an enemy ZOC')
      if (plan.stop && plan.contact && index === 0)
        check(m.advances.includes(step.to), '§10.24 No direct movement between controlled hexes')
      const helped = engineer || !!mineEngineer(s, u)
      const p = rates[i]
      const cp = Math.max(p.cp, ...plan.peers.map(j => rates[j].cp))
      plan.cp += cp
      plan.bp += p.bp
      plan.sandCp += p.sandCp ? cp : 0
      const over = Math.max(0, u.cp + plan.breakCost + plan.cp - Math.max(u.cp, effectiveCPA(u)))
      check(forced || final || u.cohesion - over > -26, '§6.26 Cannot move further after disorganization')
      if (exposed(s, step, u, helped)) plan.losses++
      check(!plan.losses || plan.losses < u.toe || final, '§26.25 Unit eliminated before the end of its route')
      m.markers[u.id] = { hex: step.to, terrain: step.terrain, via: step.via }
    }
    from = step.to
  }

  for (const p of plans) {
    const u = p.u
    const record = progress(s, u)
    spend(u, p.breakCost)
    u.engaged = false
    delete m.probes[u.id]
    fuelMove(s, u, p.cp, forced ? 0 : record.cp, data.source)
    // The entire stack draws at its origin. A lead truck must not carry the
    // remaining water away from the troops still being charged for this move.
    moveAttached(s, u, origin, p.cp, p.bp, p.sandCp, data.path)
    if (u.status !== 'active') continue
    spend(u, p.cp, forced, reacting)
    if (s.world || (p.profile !== 'motorcycle' && p.profile !== 'camel' && p.profile !== 'unarmored'))
      travel(s, u, p.bp, p.cp, p.sandCp)
    record.cp += p.cp
    record.stopped = p.stop || !!u.reserve
    record.zones = end.zones
    if (reacting) {
      const trigger = m.trigger!
      trigger.adjacent = trigger.adjacent.filter(i => i !== u.id)
      trigger.ground = trigger.ground.filter(i => i !== u.id)
    }
  }
  const escorts = movers.flatMap(u => attachedTrucks(s, u))
  const moving = movers.filter(v => v.status === 'active')
  for (const step of data.path) {
    for (const v of [...moving, ...escorts]) v.hex = step.to
    if (s.world) recordOccupation(s, step.to, actor, moving.some(v => isCombat(s, v)))
    for (const u of moving) {
      if (s.world) resolveVehicleCapture(s, u)
      captureAt(s, u, u.hex)
      recapture(s, u)
    }
  }
  for (const { u, losses } of plans) {
    if (!losses || u.status !== 'active') continue
    if (u.kind === 'truck') truckLoss(s, u, losses, u.hex, true)
    lose(u, losses)
  }
  m.started = true
  if (reacting && !activeAt(s, origin).length) satisfy(s, origin, 'vacated')
  return movers
}

// §10.3. A single threatened hex may have several approaching forces. Holding
// fire adds across batteries, but the requirement is per enemy hex, not per gun.
export function satisfy(s: Game, target: string, kind: 'barrage' | 'assault' | 'probe' | 'vacated', value = 0, attackers?: string[]) {
  if (!Object.hasOwn(s.registers.movement.hold, target) && kind !== 'vacated') return
  const m = s.registers.movement
  if (kind === 'vacated') {
    if (!m.vacated.includes(target)) m.vacated.push(target)
    for (const p of Object.values(m.progress)) p.zones = p.zones.filter(zone => zone.hex !== target)
  }
  const h = m.hold[target]
  if (kind === 'barrage') {
    h.fired += value
    if (h.fired < h.minimum) return
    if (h.assault?.length) {
      h.units = [...h.assault]
      return
    }
  }
  if (kind === 'assault' || kind === 'probe') {
    if (h.assault && attackers) h.assault = h.assault.filter(k => !attackers.includes(k))
    if (kind === 'probe' && value < -4 && h.minimum > h.fired) return
    if (h.assault?.length && attackers) {
      h.units = [...h.assault]
      return
    }
  }
  delete m.hold[target]
}

function finishMovement(s: Game) {
  const m = s.registers.movement
  const counters = rosterValues(s.units).filter(v => v.status === 'active')
  const opponents = counters.filter(v => v.side !== s.phasing && fighter(s, v) && v.id !== s.registers.recon.escort?.sas)
  m.eligible = []
  for (const u of counters) {
    if (u.side !== s.phasing) continue
    const p = m.progress[u.id]
    if (p?.near || p?.zones.length || !s.world && opponents.some(v => (distance(u.hex, v.hex) ?? Infinity) <= 2))
      m.eligible.push(u.id)
    if (!p || !fighter(s, u) || u.kind === 'gun' || (s.world && u.kind === 'hq')) continue
    for (const z of p.zones) {
      const h = m.hold[z.hex] ??= { units: [], minimum: 0, fired: 0 }
      h.minimum = Math.max(h.minimum, z.battalions)
      if (!h.units.includes(u.id)) h.units.push(u.id)
    }
  }
}

const move = order('movement.move', 'movement', 'active', '8–10, 18, 26, 29', moveOrder, (s, actor, data) => {
  closeWindow(s)
  // A promise to assault belongs to the individual approaching counter.
  // A mine casualty does not transfer that promise to another unit.
  const promised = data.declareAssault && [data.unit, ...data.stack].find(k => fighter(s, unit(s, k, actor)))
  const movers = runMarch(s, actor, data)
  const m = s.registers.movement
  const lead = movers.find(v => v.status === 'active' && fighter(s, v)) ?? movers[0]
  const adjacentIds = new Set(data.adjacent)
  for (const v of rosterValues(s.units)) {
    if (v.status === 'active' && v.side !== actor && v.kind !== 'raider' && v.id !== s.registers.recon.escort?.sas && distance(lead.hex, v.hex) === 1)
      adjacentIds.add(v.id)
  }
  // Recompute distances after all reactions, including those vacating this hex.
  for (const u of movers) progress(s, u).near = !!data.near
  m.trigger = null
  if (lead.status !== 'active' || !fighter(s, lead)) return
  const eligible: string[] = []
  for (const key of adjacentIds) {
    const v = unit(s, key, other(actor))
    check(v.kind !== 'raider' && v.id !== s.registers.recon.escort?.sas, '§27 Use raider spotting')
    adjacent(lead.hex, v.hex)
    if (v.cohesion <= -26) surrenderUnit(s, v)
    else eligible.push(key)
  }
  let declared: string | null = null
  if (data.declareAssault && promised === lead.id) {
    const targets = [...new Set(eligible.map(key => s.units[key].hex))]
    declared = typeof data.declareAssault === 'string' ? data.declareAssault : targets.length === 1 ? targets[0] : null
    check(declared && targets.includes(declared) && !lead.reserve && !lead.airPinned, '§8.53 Select one legal adjacent assault target')
    const h = m.hold[declared] ??= { units: [], minimum: 0, fired: 0 }
    if (!h.units.includes(lead.id)) h.units.push(lead.id)
    ;(h.assault ??= []).push(lead.id)
    progress(s, lead).stopped = true
  }
  m.trigger = {
    mover: lead.id, stack: movers.map(u => u.id), adjacent: eligible, declared, rommel: false,
    ground: eligible.filter(i => unprotected(s, s.units[i])),
  }
})

const observe = order('movement.observe', 'movement', 'opponent', '8.23, 10.16', z.strictObject({
  unit: id, near: z.boolean(), zones,
}), (s, actor, data) => {
  const u = unit(s, data.unit, other(actor))
  const valid = qualifyingZones(u.hex, data.zones)
  check(data.near || !data.zones.length, '§10.1 A ZOC source must be adjacent')
  const record = progress(s, u)
  record.zones = valid
  record.near = data.near
  if (record.cp && valid.length) record.stopped = true
})

const resolve = order('movement.resolve', ['barrage', 'retreat', 'assault'], 'referee', '10.31–35', z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('barrage'), target: hex, actual: count.positive() }),
  z.strictObject({ kind: z.literal('vacated'), target: hex }),
  z.strictObject({ kind: z.literal('assault'), target: hex }),
  z.strictObject({ kind: z.literal('probe'), target: hex, basic: z.int() }),
]), (s, _, d) => {
  const phase = d.kind === 'vacated' ? 'retreat' : d.kind === 'barrage' ? 'barrage' : 'assault'
  check(s.phase === phase && s.registers.movement.hold[d.target], '§10.3 No matching tabletop obligation')
  if (phase === 'assault') s.fought[s.phasing!] = true
  if (d.kind === 'probe') probeContact(s, s.registers.movement.hold[d.target].units, [], d.target)
  if (phase === 'barrage' && !s.bombarded.includes(d.target)) s.bombarded.push(d.target)
  satisfy(s, d.target, d.kind, d.kind === 'barrage' ? d.actual : d.kind === 'probe' ? d.basic : 0)
}, s => !!Object.keys(s.registers.movement.hold).length)

const withdraw = order('movement.withdraw', 'assault', 'active', '10.36', z.union([
  march.extend({ target: hex, path: z.array(pathStep).length(3) }),
  z.strictObject({ unit: id, target: hex, blockedByZoc: z.literal(true) }),
]), (s, actor, d) => {
  const m = s.registers.movement
  const obligation = m.hold[d.target]
  const u = unit(s, d.unit, actor)
  check(obligation?.units.includes(u.id), '§10.36 No outstanding requirement against this hex')
  let withdrawn: Unit[]
  if ('blockedByZoc' in d) {
    surrenderUnit(s, u)
    withdrawn = [u]
  } else {
    check(d.stack.every(key => obligation.units.includes(key) || formation(s, u).some(v => v.id === key)), '§10.36 Stack is not required to withdraw')
    check(new Set([u.hex, ...d.path.map(step => step.to)]).size === 4 &&
      (distance(d.target, d.path[2].to) ?? 3) >= 3, '§10.36 Retreat three hexes away')
    withdrawn = runMarch(s, actor, d)
    for (const v of withdrawn) {
      v.cp = Math.max(v.cp, effectiveCPA(v)) // R-118. Any unspent balance is forfeited.
      changeCohesion(v, -3)
    }
  }
  for (const [target, h] of Object.entries(m.hold)) {
    h.units = h.units.filter(key => !withdrawn.some(v => v.id === key))
    if (h.assault) h.assault = h.assault.filter(key => h.units.includes(key))
    if (!h.units.length) delete m.hold[target]
  }
}, s => !!Object.keys(s.registers.movement.hold).length)

// §8.89. Adjacent legs are additive. Track progress from the original
// endpoint so a halt or reversal never resets the distance already travelled.
export function offMapDistance(from: string, to: string, cpa: number) {
  const a = termini.indexOf(endpoint.parse(from)), b = termini.indexOf(endpoint.parse(to))
  const positions = cpa >= 25 ? [0, 1, 2, 3, 4] : cpa >= 15 ? [0, 2, 3, 4, 5] : [0, 5, 8, 11, 14]
  return Math.abs(positions[a] - positions[b])
}

export function enterMap(s: Game, u: Unit) {
  let prior = ''
  let current = 'A2802'
  for (let n = 2; n <= 33; n++) {
    const key = s.world ? current : 'A28' + String(n).padStart(2, '0')
    const at = activeAt(s, key)
    check(at.every(v => v.side === 'axis'), '§8.85 Entry blocked by enemy')
    const next = at.reduce((total, v) => total + roadPoints(s, v), roadPoints(s, u))
    if (next <= 5) {
      s.registers.movement.markers[u.id] = { hex: key, terrain: 'clear', via: 'road' }
      return key
    }
    if (s.world) {
      const following = neighbors(key).find(h => h !== prior && mapEdge(key, h).features.includes('road'))
      if (!following) break
      prior = key
      current = following
    }
  }
  throw new RuleError('§8.85 No road capacity to enter the map')
}

export function advanceTransit(s: Game, u: Unit, to: Endpoint, source?: string, speed = u.cpa, landing?: string) {
  const m = s.registers.movement
  check(u.side === 'axis' && !u.pinned && u.cohesion > -26 && u.cpa > 0 && u.cp === 0 && u.kind !== 'raider' && !u.work && !u.reserve &&
    !u.railUsed && !m.transited.includes(u.id), '§8.83 Need a free Axis unit with all CPs available')
  check((['truck', 'sgsu'].includes(u.kind) || s.registers.prisoners.guards[u.id] ? 'trucks' : u.kind === 'recovery' ? (s.world ? 'trucks' : 'towing') : 'movement') === s.phase,
    '§8.8 Wrong transit phase')
  if (s.phase === 'movement') check(!s.repeat || u.freshRelease || m.eligible.includes(u.id), '§8.23 Ineligible on repeat')
  check(!s.registers.transport.trucks[u.id]?.host, '§8.98 Attached vehicles travel with their host')
  const t = m.transit[u.id] ?? {
    origin: endpoint.parse(u.hex), destination: to,
    total: offMapDistance(u.hex, to, speed), position: 0,
  }
  check(t.total > 0 && (to === t.origin || to === t.destination), '§8.84 Select the current or reverse destination')
  t.position += to === t.origin ? -1 : 1
  const arrived = t.position === 0 || t.position === t.total
  const at = arrived ? (to === 'A2802' ? landing ?? enterMap(s, u) : to)
    : 'Transit ' + t.origin + '-' + t.destination + ' ' + t.position
  requireWater(s, u, 'move')
  fuelMove(s, u, u.cpa, 0, source)
  moveAttached(s, u, at, u.cpa, 0, 0)
  spend(u, u.cpa)
  u.hex = at
  if (arrived && to === 'A2802') m.markers[u.id] = { hex: at, terrain: 'clear', via: 'road' }
  if (arrived) delete m.transit[u.id]
  else m.transit[u.id] = t
  m.transited.push(u.id)
  m.started = true
}

const transit = order('movement.transit', ['movement', 'trucks', 'towing'], 'active', '8.8, 21.15',
  z.strictObject({ unit: id, to: endpoint, source: id.optional() }), (s, actor, d) => {
    const u = unit(s, d.unit, actor)
    const root = formationRoot(s, u)
    const group = [root, ...formation(s, root)]
    check(group.every(v => v.hex === u.hex && v.side === actor), '§19 A formation in transit must stay together')
    check(group.every(v => !s.registers.prisoners.guards[v.id]), '§28 Use prisoners.transit for guards')
    const speed = Math.min(...group.map(v => v.cpa))
    // The parent occupies the road space. Keep all attached counters at the
    // same waypoint even when individual CP allowances differ.
    for (const v of group) {
      advanceTransit(s, v, d.to, d.source, speed, v === root ? undefined : root.hex)
      check(v.hex === root.hex, '§8.84 Formation members are on different transit legs')
    }
  }, s => s.phasing === 'axis')

const profile = order('movement.profile', ['setup', 'arrivals', 'reorganization'], 'both', '8.44, 8.45, 9.16',
  z.strictObject({
    unit: id, mobility: mobility.default('standard'), flak: z.boolean().default(false), garrison: hex.optional(),
    terrain: terrains.default('clear'), via: stepSchema.shape.via,
  }), (s, actor, d) => {
    const u = unit(s, d.unit, actor)
    const m = s.registers.movement
    check(!m.profiles[u.id], 'Movement profile already recorded')
    check(d.mobility === 'standard' ||
      (d.mobility === 'lightTruck' && u.kind === 'truck' && isLightTruck(s, u)) ||
      (u.kind === 'recce' && d.mobility !== 'lightTruck') ||
      (u.kind === 'infantry' && d.mobility === 'motorcycle'), '§8.9 Incompatible mobility')
    const { unit: _, terrain, via, ...props } = d
    m.profiles[u.id] = props
    m.markers[u.id] = { hex: u.hex, terrain, via }
  })

export const movement: RulePack = {
  initial: () => ({ movement: initial() }),
  orders: [profile, move, observe, transit, resolve, withdraw,
    order('movement.relocate', 'trucks', 'active', '35.12', march, (s, actor, d) => {
      runMarch(s, actor, d)
    }, s => s.air),
    order('movement.react', 'reaction', 'opponent', '8.5', march, (s, actor, d) => {
      runMarch(s, actor, d)
    }, s => !!s.registers.movement.trigger?.adjacent.length)],
  enter(s) {
    const m = s.registers.movement
    if (s.phase === 'reserve' || s.phase === 'release') {
      m.started = false
      m.trigger = null
      m.advances = s.phase === 'release' ? m.vacated : []
      m.vacated = []
      if (s.phase === 'reserve') {
        m.eligible = []
        m.progress = {}
      } else {
        for (const p of Object.values(m.progress)) {
          p.cp = 0
          p.stopped = false
          p.near = false
        }
      }
    }
    if (s.phase === 'breakdown') finishMovement(s)
  },
  leave(s) {
    const m = s.registers.movement
    if (s.phase === 'movement' || s.phase === 'reaction') closeWindow(s)
    if (s.phase === 'movement') {
      for (const key of Object.keys(m.probes)) {
        // §20.42 Temporary replacement defenders can disappear after combat.
        if (!s.units[key] || s.units[key].side === s.phasing) delete m.probes[key]
      }
    }
    if (s.phase === 'assault') {
      for (const [target, h] of Object.entries(m.hold)) {
        const required = h.units.filter(key => s.units[key].status === 'active' && !s.units[key].pinned)
        check(!required.length, '§10.3 Hold off, assault or withdraw from ' + target)
      }
      m.hold = {}
    }
    if (s.phase === 'stageEnd') {
      m.transited = []
      m.probes = {}
    }
  },
}
