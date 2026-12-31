/** §§33–46. The commander chooses a mission, target, force and optional waypoints.
 * Distances, prohibited areas, manifests, dice and forced landings are engine facts.
 */
import { rosterValues } from '../rosters.ts'
import { z } from 'zod'
import airChart from '../../data/tables/air-off-map-distances.json' with {type:'json'}
import convoyChart from '../../data/tables/convoy-lanes.json' with {type:'json'}
import german from '../../data/oa/de.json' with {type:'json'}
import italian from '../../data/oa/it.json' with {type:'json'}
import { other, type Game, type Side } from '../model.ts'
import { roll, pair } from '../random.ts'
import { issue } from '../registry.ts'
import { check, hex, id, positive, RuleError, unit } from '../rules.ts'
import {
  assignment, badWeather, canLand, capacity, fighter, flying, home, planeList, returning, scrambleGroup, transferRange,
  type AirBase, type Plane,
} from '../rules/air.ts'
import { airSite, railAt, roadAt } from '../rules/engineering.ts'
import { canDepart, formation, isCommando } from '../rules/forces.ts'
import { checkStack } from '../rules/movement.ts'
import { supplied } from '../rules/rations.ts'
import { laneAvailable } from '../rules/shipping.ts'
import { availableStock } from '../rules/supply.ts'
import { isCombat, occupied, zocs } from '../world/board.ts'
import { cell, cells, distance, edge, neighbors } from '../world/map.ts'
import { search } from '../world/paths.ts'
import { play, type PlayPack } from './types.ts'

export interface ClassCounter {
  side: Side, target: string, night: boolean, kind: 'fighter' | 'bomber' | 'transport'
  strike: 'bombing' | 'strafing' | 'dual' | null
}
declare module '../model.ts' {
  interface World {
    airRoutes?: Record<string, string[]>
    airDiversions?: Record<string, string>
    deployedClasses?: ClassCounter[]
  }
}

const state = (s: Game) => s.registers.air
const roster = (s: Game) => rosterValues(state(s).planes)
const fields = (s: Game) => Object.values(state(s).bases)
const operational = (s: Game) => !!s.world && s.air
const seaBase = (b: AirBase) => b.kind === 'basin' || b.kind === 'alighting'
const europe = (b: AirBase) => b.region === 'crete' || b.region === 'sicily' || b.region === 'italy'
const inItaly = (b: AirBase) => b.region === 'italy' || b.region === 'sicily'
function aircraft(s: Game, side: Side, key: string) {
  const p = state(s).planes[key]
  check(p?.side === side, '§34 Choose a friendly aircraft')
  return p
}
function field(s: Game, side: Side, key: string) {
  const b = state(s).bases[key]
  check(b?.side === side, '§36 Choose a friendly facility')
  return b
}

// §37.4, R-168. The chart contributes at most one leg at each end. Going through
// another box cannot turn a prohibited or longer direct flight into a shortcut.
interface Anchor { at: string, cost: number }
interface Point { id: string, anchors: Anchor[], barred: string[] }
const boxes = new Map<string, Point>()
const direct = new Map<string, number>()
for (const p of airChart.places) {
  if (p.kind !== 'place') boxes.set(p.id, { id:p.id, anchors:[], barred:[] })
}
for (const {a, b, hexes} of airChart.rows) {
  for (const [from, to] of [[a,b], [b,a]]) {
    const origin = boxes.get(from)
    if (!origin) continue
    if (boxes.has(to)) direct.set(from + '/' + to, hexes ?? Infinity)
    const place = airChart.places.find(p => p.id === to)
    for (const at of place?.hexes ?? []) {
      if (hexes === null) origin.barred.push(at)
      else origin.anchors.push({ at, cost: hexes })
    }
  }
}
for (const b of airChart.commonwealth_bases) {
  boxes.set(b.id, { id:b.id, anchors:[{at:b.entry_hex, cost:b.hexes}], barred:[] })
}

function point(s: Game, value: string): Point | undefined {
  const b = state(s).bases[value]
  const at = b?.hex ?? value
  if (cells.get(at)?.sheet === 'M') return boxes.get('malta')
  if (cells.has(at)) return {id:at, anchors:[{at, cost:0}], barred:[]}
  return boxes.get(at.toLowerCase().replaceAll(' ', '-'))
}
function permitted(origin: Point, at: string) {
  return !origin.barred.length || Math.min(...origin.anchors.map(p => distance(p.at, at))) <=
    Math.min(...origin.barred.map(p => distance(p, at)))
}
type Leg = { cost: number, start?: string, end?: string }
function shortest(from: Point, to: Point): Leg {
  if (from.id === to.id) return { cost:0 }
  const listed = direct.get(from.id + '/' + to.id)
  if (listed !== undefined) return { cost:listed }
  let best: Leg = {cost: Infinity}
  for (const a of from.anchors) for (const b of to.anchors) {
    if (!permitted(from, b.at) || !permitted(to, a.at)) continue
    const cost = a.cost + distance(a.at, b.at) + b.cost
    if (cost < best.cost) best = {cost, start:a.at, end:b.at}
  }
  return best
}

function laneDistance(origin: Point, lane: number) {
  const chart = convoyChart.lanes.find(l => l.lane === lane)
  if (!chart) return Infinity
  const distances: Record<string, number | null> = chart.distances
  if (Object.hasOwn(distances, origin.id)) return distances[origin.id] ?? Infinity
  let best = Infinity
  for (const rally of convoyChart.rally_points) {
    if (!rally.hex) continue
    const coast: Point = {id:rally.hex, anchors:[{at:rally.hex, cost:0}], barred:[]}
    best = Math.min(best, shortest(origin, coast).cost + (distances[rally.id] ?? Infinity))
  }
  return best
}

/** Geometric distance only. The order also checks current weather and ownership. */
export function airDistance(s: Game, from: string, to: string): number {
  if (/^[1-6]$/.test(from) && /^[1-6]$/.test(to)) return Infinity
  if (/^[1-6]$/.test(from)) return airDistance(s, to, from)
  const start = point(s, from)
  if (!start) return Infinity
  if (/^[1-6]$/.test(to)) return laneDistance(start, Number(to))
  const end = point(s, to)
  return end ? shortest(start, end).cost : Infinity
}

function storm(s: Game, at: string): boolean {
  return badWeather(s, at, cells.get(at)?.terrain === 'delta')
}

/** Prefer a straight branch in printed map order. If an obstacle cuts the
 * branch, search the available airspace, including sea cells, for a detour.
 */
function mapLeg(s: Game, start: string, end: string, blocked: ReadonlySet<string>) {
  const allowed = (at: string) => !storm(s, at) && !blocked.has(at)
  check(allowed(start) && allowed(end), '§37.22 Storm or opposing fighter blocks route')
  let here = start
  const path: string[] = []
  while (here !== end) {
    const remaining = distance(here, end)
    const next = neighbors(here).find(n => distance(n, end) < remaining && allowed(n))
    if (!next) {
      const result = search([start], 5000, allowed, () => 1, new Set([end]))
      check(result.hit, '§§37.22,40.33 No clear flight path')
      return result.hit.path
    }
    path.push(next)
    here = next
  }
  return path
}
function route(s: Game, from: string, to: string, via: string[] = [], blocked = new Set<string>()) {
  const cost = airDistance(s, from, to)
  check(Number.isFinite(cost), '§37.4 No direct flight to that location')
  const path: string[] = []
  if (/^[1-6]$/.test(to) || /^[1-6]$/.test(from) || cells.get(to)?.sheet === 'M' && cells.get(from)?.sheet === 'M') {
    check(!via.length, '§§44.11,56.18 This route has a printed distance')
    return {cost, path}
  }
  const points = [from, ...via, to].map(at => {
    const p = point(s, at)
    check(p, '§37.12 Unknown waypoint')
    return p
  })
  let length = 0
  for (let i = 1; i < points.length; i++) {
    const leg = shortest(points[i-1], points[i])
    check(Number.isFinite(leg.cost), '§37.4 Prohibited flight leg')
    length += leg.cost
    if (!leg.start || !leg.end) continue
    const steps = mapLeg(s, leg.start, leg.end, blocked)
    if (leg.start !== points[i-1].id) path.push(leg.start)
    path.push(...steps)
    length += steps.length - distance(leg.start, leg.end)
  }
  return {cost:length, path}
}
export { route as airRoute }

/** Physical overflight hexes. An abstract box/lane leg has no interception hexes. */
export function getFlightPath(s: Game, p: Plane): readonly string[] {
  const f = p.flight
  if (!f) return []
  const path = s.world?.airRoutes?.[f.id] ?? []
  if (s.phase !== 'airReturn') return path
  const origin = state(s).bases[p.base].hex
  const inbound = path.at(-1) === f.target ? path.slice(0,-1) : path.slice()
  inbound.reverse()
  if (cells.has(origin) && origin !== f.target && cells.get(origin)?.sheet !== 'M') inbound.push(origin)
  return inbound
}

const airborne = new Set([
  ...german.formations.filter(f => f.id === 'fallschirmjaeger-bde-ramcke').flatMap(f => f.units.map(u => u.id)),
  ...italian.formations.filter(f => f.id === '185-folgore-div').flatMap(f => f.units.map(u => u.id)),
])
function landmark(s: Game, at: string) {
  const c = cell(at)
  if (c.terrain === 'city' || c.settlement === 'village' || c.settlement === 'oasis' ||
    airSite(s, at) || airSite(s, at, true) || roadAt(s, at) || railAt(s, at)) return true
  return neighbors(at).some(n => edge(at, n).features.some(f =>
    ['road', 'unfinished-road', 'railroad', 'unfinished-railroad'].includes(f)))
}
function landmarkDistance(s: Game, at: string) {
  if (landmark(s, at)) return 0
  if (neighbors(at).some(n => landmark(s, n))) return 1
  return neighbors(at).some(n => neighbors(n).some(m => landmark(s, m))) ? 2 : 3
}

function passengers(s: Game, side: Side, at: string, key: string) {
  const u = unit(s, key, side)
  check(!formation(s, u).length && canDepart(s, u) && !u.reserve && !u.pinned && !u.railUsed,
    '§42.37 Detach and release the unit before a flight')
  check(!s.registers.prisoners.guards[key] && !Object.values(s.registers.transport.trucks).some(t => t.host === key),
    '§42.37 Guards and attached vehicles cannot fly')
  const terrain = cells.get(at)?.terrain
  if (terrain && terrain !== 'sea') {
    const same = occupied(s, at)
    check(!same.some(x => x.side !== side), '§42.43 Enemy at destination')
    const pending = new Set<string>()
    for (const p of roster(s)) {
      const cargo = p.flight?.cargo
      if (p.side === side && cargo && 'unit' in cargo && p.flight!.target === at) pending.add(cargo.unit)
    }
    checkStack(s, { to:at, terrain, edge:'none', via:'open' }, same, [u,...[...pending].map(k => s.units[k])], true)
  } else check(!terrain && fields(s).some(b => b.hex === at && b.region === 'tripoli'),
    '§42.34 Land personnel only in North Africa')
  const motorcycle = s.registers.movement.profiles[u.id]?.mobility === 'motorcycle'
  return {unit:u.id, airborne:airborne.has(key) || isCommando(s, u) === 'sas', motorcycle}
}
function zone(s: Game, side: Side, at: string) {
  const c = cells.get(at)
  check(c && c.sheet !== 'M' && (c.terrain === 'clear' || c.terrain === 'gravel' || c.terrain === 'desert') &&
    !occupied(s, at, other(side)).length, '§42.43 Ineligible drop hex')
  return { terrain:c.terrain, inZoc:zocs(s,at,other(side)).length > 0,
    friendly:occupied(s,at,side).length > 0, legalStack:true, enemyFree:true, landmark:landmarkDistance(s,at) }
}

// §§43.1, 63.46. Check the projected fleet, including preceding transfer orders.
// Casualties can make a minimum unattainable. Never permit a transfer to deepen a deficit.
function basing(s: Game, selected: Plane[], dest: AirBase) {
  const all = roster(s).filter(p => p.side === 'axis' && !p.temporary && !p.damage)
  const german = all.filter(p => p.nation === 'german' &&
    /^(he111|ju88d|fw220|fw200)/.test(p.model.toLowerCase().replace(/^aircraft:[^:]+:/, '').replace(/[^a-z0-9]/g,'')))
  const current = (p: Plane) => state(s).bases[p.flight?.oneWay && p.flight.destination ? p.flight.destination : p.base]
  const moving = new Set(selected)
  const count = (fleet: Plane[], test: (x:AirBase) => boolean, next: boolean) =>
    fleet.filter(p => test(next && moving.has(p) ? dest : current(p))).length
  if (s.scenario === 'last-chance' || s.scenario === 'long-retreat') {
    check(count(all, inItaly, true) <= Math.max(Math.floor(all.length / 10), count(all, inItaly, false)),
      '§63.46 Italy and Sicily limited to 10% of Axis air strength')
  }
  function minimum(test: (x:AirBase) => boolean, share: number) {
    check(count(german, test, true) >= Math.min(Math.ceil(german.length * share), count(german, test, false)),
      '§43.1 German bomber basing minimum')
  }
  minimum(s.turn < 35 ? inItaly : europe, .75)
  if (s.turn >= 35) minimum(b => b.region === 'crete', .5)
}

const waypoints = z.array(hex).max(250).default([])
const cargoOrder = z.union([
  z.strictObject({unit:id}),
  z.strictObject({lot:id}),
  z.strictObject({source:id, destination:id.optional(), resource:z.enum(['fuel','ammo','stores','water']), amount:positive}),
])
const plan = assignment.omit({distance:true, cargo:true, zone:true, majorCity:true, targetDelta:true}).extend({
  via:waypoints, cargo:cargoOrder.optional(),
})
const assign = play('air.assign', ['strategicAssignment','convoyLanes','airAssignment'], 'both', '34.12,37,39,41–44',
  plan, (s, side, d) => {
    const group = d.planes.map(key => aircraft(s, side, key))
    const b = field(s, side, group[0].base)
    check(group.every(p => state(s).bases[p.base].hex === b.hex), '§37.12 Give each departure hex its own route')
    const dest = d.destination && field(s, side, d.destination)
    const target = d.target ?? (dest ? dest.hex : undefined)
    if (dest) {
      check(dest.id !== b.id && dest.hex === target, '§42.11 Transfer between different facilities')
      if (side === 'axis' && (d.mission === 'transfer' || d.oneWay)) basing(s, group, dest)
    }
    const { via, cargo, ...order } = d
    // Each side can name a secret mission without probing the opponent's orders.
    order.id = d.id.startsWith(side + ':') ? d.id : side + ':' + d.id
    if (d.mission === 'scramble') {
      check(!via.length && !target && !cargo, '§40.31 Assign scramble without a route or cargo')
      issue(s, 'air.assign', side, order)
      return
    }
    check(target, '§37.12 Choose a target')
    const location = cells.get(target)
    const lane = /^[1-6]$/.test(target)
    if (lane) check(laneAvailable(s,s.turn,Number(target)), '§56.14 Convoy lane closed')
    else check(location || fields(s).some(x => x.hex === target && x.region !== 'map'), '§37.12 Unknown target')
    check(via.every(h => cells.has(h) && cell(h).sheet !== 'M'), '§37.12 Waypoints must be on the African map')
    if (s.phase === 'airAssignment') {
      if (location?.sheet === 'M' && !dest) {
        // §§33 II.D & 48 II.D put attacks on warships in Valletta in land
        // support even when the scenario excludes strategic attacks on Malta.
        const fleet = target === 'M0805' && Object.values(s.registers.fleet.ships)
          .some(v => v.hex === target && v.guns > 0 && !v.crossing)
        const strike = d.objective === 'ship' && (d.mission === 'bombing' || d.mission === 'torpedo')
        const patrol = d.mission === 'capO' || d.mission === 'capD'
        check(fleet && (patrol || side === 'axis' && (strike || d.mission === 'suppression')),
          '§44.24 Raid Malta during the strategic stage except for warships at Valletta')
      }
      if (d.mission === 'recon') check(location && location.terrain !== 'sea', '§42.2 Reconnaissance requires a land hex')
      if (d.mission === 'transfer' || d.mission === 'transport') check(dest, '§42.33 Choose a landing facility')
      if (d.objective === 'airfield') check(fields(s).some(x => x.side !== side && x.hex === target &&
        !europe(x) && capacity(s,x) > 0), '§36.5 No eligible enemy facility')
    }
    const transfer = dest && d.mission === 'transfer' && europe(b) && europe(dest)
    const flight = transfer ? {cost:0,path:[]} : route(s, b.hex, target, via)
    check(!transfer || !via.length, '§43.14 Direct box transfer only')
    const payload = cargo && 'unit' in cargo ? passengers(s, side, target, cargo.unit) : cargo
    const drop = d.mission === 'drop' ? zone(s, side, target) : undefined
    issue(s, 'air.assign', side, {...order, target, distance:flight.cost, cargo:payload, zone:drop,
      majorCity:location?.terrain === 'city', targetDelta:location?.terrain === 'delta'})
    const routes = s.world!.airRoutes ??= {}
    routes[order.id] = flight.path
  }, operational)

const scramble = play('air.scramble', 'airDeployment', 'both', '40.31–34',
  z.strictObject({squadron:id, target:hex, via:waypoints}), (s, side, d) => {
    const group = roster(s).filter(p => p.side === side && p.squadron === d.squadron &&
      p.flight?.mission === 'scramble' && p.flight.status === 'assigned')
    check(group.length && d.via.every(h => cells.has(h) && cell(h).sheet !== 'M'), '§40.31 No standby fighters or invalid route')
    const b = field(s, side, group[0].base)
    check(group.every(p => p.base === b.id && !p.flight!.target), '§40.34 Scrambling squadron must be together and uncommitted')
    const night = group[0].flight!.night
    const blocked = new Set(flying(s).filter(p => fighter(p) && p.side !== side && p.flight!.night === night &&
      p.flight!.mission !== 'scramble' && p.flight!.target !== d.target).map(p => p.flight!.target))
    const flight = route(s, b.hex, d.target, d.via, blocked)
    scrambleGroup(s,side,d.squadron,d.target,flight.cost)
    // §40.33. Commit a secret destination now. No fighter changes position,
    // rolls for contact or blocks the other side's route until both reveal.
    const routes = s.world!.airRoutes ??= {}
    for (const p of group) {
      const f = p.flight!
      f.target = d.target
      f.distance = flight.cost
      routes[f.id] = flight.path
    }
  }, operational)

const evacuate = play('air.evacuate', 'reaction', 'opponent', '37.31–35',
  z.strictObject({base:id, escape:z.array(z.strictObject({plane:id,destination:id})).max(4096)}),
  (s, side, d) => {
    const b = field(s, side, d.base)
    check(state(s).threats.includes(b.id), '§37.35 No immediate threat at this field')
    // Check every promised landing before rolling. An overbooked destination
    // must not become a legal order only when a particular aircraft fails.
    const places = new Map<string, Set<string>>()
    const escape = d.escape.map(e => {
      const p = aircraft(s, side, e.plane)
      const dest = field(s, side, e.destination)
      const booked = places.get(dest.id) ?? new Set(dest.landings)
      booked.add(p.squadron)
      places.set(dest.id,booked)
      check(p.base === b.id && p.fueled && seaBase(dest) === (p.kind === 'boat') &&
        booked.size <= capacity(s,dest), '§37.32 No suitable escape')
      return { ...e, distance:route(s,b.hex,dest.hex).cost }
    })
    issue(s,'air.threat',side,{base:d.base, adjacent:true, escape:escape.map(e => ({...e,die:roll(s)}))})
  }, (s, side) => operational(s) && state(s).threats.some(k => state(s).bases[k].side === side))

const maintenance = ['airMaintenance','strategicMaintenance'] as const
const maintain = play('air.maintain', maintenance, 'both', '35.14,38,47.2',
  z.strictObject({ provider:id, planes:planeList, service:z.enum(['fuel','guns','bombs','refit']),
    source:id.optional(), tanks:z.boolean().optional(), individual:z.boolean().default(false) }),
  (s, side, d) => {
    const { individual, ...choices } = d
    check(!individual || d.service === 'refit', '§38.39 Individual option requires refit')
    const dice = d.service !== 'refit' ? {} : individual ? { individual:d.planes.map(() => pair(s)) } : { die:roll(s) }
    issue(s, 'air.maintain', side, {...choices, ...dice})
  }, operational)

function canRepair(s: Game, p: Plane, provider: string, source?: string) {
  const q = state(s).squadrons[provider]
  const b = state(s).bases[p.base]
  if (!q || q.side !== p.side || q.lostOn !== null || b.side !== p.side ||
      (q.base !== p.base && !(state(s).bases[q.base].region === 'malta' && b.region === 'malta')) ||
      !capacity(s,b) || (!b.providers.includes(provider) && b.providers.length >= capacity(s,b))) return false
  const u = s.units[q.id]
  if (b.region !== 'map') return !u || (u.status === 'active' && u.hex === b.hex)
  if (!u || u.hex !== b.hex || u.status !== 'active' || u.work || !supplied(s,u)) return false
  return s.logistics
    ? availableStock(s,u,'fuel',source) >= 1 && availableStock(s,u,'stores',source) >= 1
    : availableStock(s,u,'fuel') > 0 || availableStock(s,u,'ammo') > 0
}

const repair = play('air.repair', maintenance, 'both', '45.6',
  z.strictObject({plane:id, provider:id, source:id.optional()}), (s,side,d) => {
    const p = aircraft(s,side,d.plane)
    // Committing a recovery attempt requires enough supplies for success. A
    // failed roll never reveals a free trial that can be retried with another crew.
    check(canRepair(s,p,d.provider,d.source), '§45.6 Provide a supplied, local squadron for recovery')
    issue(s,'air.repair',side,{...d, die:roll(s)})
  }, operational)

function recoverFighters(s: Game) {
  for (const p of roster(s)) {
    if (p.damage !== 'shot') continue
    // §§45.63–64. A limping fighter must be repaired if possible. A crew
    // shortage can cost the plane but never cancels its pilot's survival roll.
    const die = roll(s)
    const provider = die === 1 && (canRepair(s,p,p.squadron) ? p.squadron :
      Object.keys(state(s).squadrons).find(key => canRepair(s,p,key)))
    issue(s,'air.repair',p.side,{plane:p.id, provider:provider || p.squadron, discard:!provider, die})
  }
}
export function flightCounter(p: Plane): ClassCounter {
  const {mission, target, night} = p.flight!
  const strike = mission === 'bombing' || mission === 'dual' || mission === 'strafing' ? mission : null
  const kind = mission === 'transport' || mission === 'drop' || p.kind === 'transport' ? 'transport' :
    fighter(p) && mission !== 'bombing' ? 'fighter' : 'bomber'
  return {side:p.side,target,night,kind,strike}
}
function deployment(s: Game) {
  for (const p of roster(s)) {
    const f = p.flight
    if (f?.mission !== 'scramble' || f.status !== 'assigned' || !f.target) continue
    // The private order launches the entire squadron on one contact roll.
    issue(s,'air.scramble',p.side,{squadron:p.squadron,target:f.target,distance:f.distance,
      clearRoute:true,die:roll(s)})
  }
  // §§34.73–74. Keep the public class counters even after every member is lost.
  const counters = new Map<string,ClassCounter>()
  for (const p of flying(s)) {
    const counter = flightCounter(p)
    counters.set(JSON.stringify(counter),counter)
  }
  s.world!.deployedClasses = [...counters.values()]
}

function diversionRange(p: Plane) {
  const f = p.flight!
  const tanks = f.tanks && !f.jettisoned
  return f.oneWay ? transferRange(p,tanks) - f.distance : tanks ? p.extendedRange! : p.range
}
function diversionDistance(s: Game, p: Plane, b: AirBase) {
  if (home(s,p).id === b.id || !canLand(s,p,b)) return Infinity
  const f = p.flight!
  try {
    const cost = f.theater === 'support' ? route(s,f.target,b.hex).cost : airDistance(s,f.target,b.hex)
    return cost <= diversionRange(p) ? cost : Infinity
  } catch (error) {
    if (!(error instanceof RuleError)) throw error
    return Infinity
  }
}
const divert = play('air.divert', ['airReturn','strategicReturn'], 'both', '37.23,45.7',
  z.strictObject({planes:planeList, destination:id}), (s, side, d) => {
    const b = field(s,side,d.destination)
    for (const key of d.planes) {
      const p = aircraft(s,side,key)
      check(returning(s,p) && Number.isFinite(diversionDistance(s,p,b)), '§37.23 No legal alternate here')
      const diversions = s.world!.airDiversions ??= {}
      diversions[key] = b.id
    }
  }, operational)

/** Executed after return interceptions. A preference cannot override an open
 * home field, and an alternate may fill up before this squadron gets there. */
function returnFlights(s: Game) {
  const pending = roster(s).filter(p => returning(s,p))
  const stranded: Plane[] = []
  for (const p of pending) {
    if (canLand(s,p,home(s,p))) issue(s,'air.return',p.side,{planes:[p.id]})
    else stranded.push(p)
  }
  for (const p of stranded) {
    const choices = fields(s).filter(b => b.side === p.side && seaBase(b) === (p.kind === 'boat') && capacity(s,b) > 0)
    const requested = s.world!.airDiversions?.[p.id]
    const compare = (a:AirBase,b:AirBase) => a.id < b.id ? -1 : a.id === b.id ? 0 : 1
    const alternatives = choices.map(b => ({b, cost:diversionDistance(s,p,b)})).filter(x => Number.isFinite(x.cost))
    alternatives.sort((a,b) => Number(b.b.id === requested) - Number(a.b.id === requested) ||
      a.cost - b.cost || compare(a.b,b.b))
    const first = alternatives[0]
    if (first) issue(s,'air.return',p.side,{planes:[p.id],alternate:first.b.id,distance:first.cost})
    else {
      const target = p.flight!.target
      const nearest = choices.sort((a,b) => airDistance(s,target,a.hex) - airDistance(s,target,b.hex) || compare(a,b))[0]
      const die = roll(s)
      const pilotDie = die > 3 && p.flight!.pilotId ? roll(s) : undefined
      issue(s,'air.crash',p.side,{plane:p.id,noAlternative:true,die,pilotDie,nearest:nearest?.id})
    }
  }
  delete s.world!.airDiversions
  delete s.world!.airRoutes
  delete s.world!.deployedClasses
}

const commission = play('air.commission','arrivals','both','34.82,35.13,35.18',
  z.strictObject({
    base:id, branch:z.enum(['cw','usa','german','italian']),
    kind:z.enum(['fighter','bomber','transport']), replace:id.optional(),
  }), (s,side,d) => {
    const b = field(s,side,d.base)
    const usa = d.branch === 'usa'
    const nation = d.branch === 'usa' ? 'cw' : d.branch
    check((nation === 'cw') === (side === 'cw') && b.region === (side === 'cw' ? 'map' : 'tripoli'),
      '§34.82 Choose a friendly branch and reception area')
    const a = state(s)
    let key = d.replace
    if (key) {
      check(a.squadrons[key]?.side === side && s.units[key]?.kind === 'sgsu',
        '§35.13 Select a friendly ground crew for replacement')
    } else {
      let serial = 0
      do { key = 'sgsu:commission:' + d.branch + ':' + ++serial }
      while (Object.hasOwn(s.units,key) || Object.hasOwn(a.squadrons,key))
    }
    issue(s,'air.squadron',side,{id:key,base:b.id,nation,kind:d.kind,usa,mobile:true})
  }, s => operational(s) && s.scenario !== 'last-chance')

const plays = [
  assign, scramble, evacuate, maintain, repair, divert, commission,
  play('air.designate', 'airDesignation', 'both', '39.16',
    z.strictObject({squadrons:planeList, role:z.enum(['strategic','support'])}),
    (s,side,d) => issue(s,'air.designate',side,d), operational),
  play('air.commit', 'maltaAllocation', 'axis', '44.2',
    z.strictObject({level:z.int().min(1).max(4)}),
    (s,side,d) => issue(s,'air.commit',side,{...d,dice:pair(s)}),
    s => operational(s) && s.scenario !== 'last-chance' && !state(s).commitment),
  play('air.abort', ['maltaRaid','convoyBattle','airCombat','suppression','flak','airMission'], 'both', '39.3',
    z.strictObject({planes:planeList}), (s,side,d) => issue(s,'air.abort',side,d), operational),
  play('air.relocate','reorganization','cw','44.15', z.strictObject({planes:planeList,destination:id}),
    (s,side,d) => issue(s,'air.relocate',side,d),operational),
  play('air.rebuild','construction','cw','44.13',z.strictObject({base:id}),
    (s,side,d) => issue(s,'air.rebuild',side,{...d,die:roll(s)}),operational),
  play('air.rebuildOffmap','construction','cw','36.5',z.strictObject({bases:z.array(id).min(1).max(2)}),
    (s,side,d) => {
      const die = roll(s)
      const remaining = new Map<string,number>()
      for (const k of d.bases) {
        const b = field(s,side,k)
        const room = remaining.get(k) ?? b.maximum - b.level
        check(b.region === 'offmap' && room > 0, '§36.5 Choose damaged off-map facilities')
        remaining.set(k,room - 1)
      }
      issue(s,'air.rebuildOffmap',side,{die,bases:d.bases.slice(0, die === 1 ? 0 : die === 6 ? 2 : 1)})
    }, operational),
  play('air.pilot','reorganization','both','40.13–14',z.strictObject({id,squadron:id,model:id}),
    (s,side,d) => {
      const pilot = state(s).pilots[d.id]
      check(pilot?.side === side && roster(s).some(p => p.squadron === d.squadron && p.model === d.model && fighter(p)),
        '§40.13 Assign your pilot to a fighter model in the destination squadron')
      issue(s,'air.pilot',side,{...d,rating:pilot.rating})
    },operational),
  play('air.reassign','reorganization','both','35.22',z.strictObject({planes:planeList,squadron:id}),
    (s,side,d) => issue(s,'air.reassign',side,d),operational),
  play('air.claim','reorganization','both','35.27',z.strictObject({plane:id,squadron:id.optional()}),
    (s,side,d) => issue(s,'air.claim',side,d),operational),
  play('air.destroy','movement','active','36.15',z.strictObject({base:id,unit:id}),
    (s,side,d) => issue(s,'air.capture',side,{...d,destroy:true}),operational),
]

function registerFields(s: Game) {
  for (const entry of s.world!.completedAirfields ?? []) {
    const {hex, kind, side} = entry
    const water = kind === 'basin' || kind === 'alighting'
    const site = airSite(s,hex,water)
    if (!site) continue
    const existing = fields(s).find(x => x.hex === hex && seaBase(x) === water)
    if (existing) {
      existing.kind = site.kind
      existing.side = side
      existing.level = site.level
      existing.maximum = site.kind === 'airfield' ? 6 : site.kind === 'basin' ? 3 : 1
    } else {
      const terrain = cell(hex).terrain
      // An owner-placed runway can retain the ID of its original starting
      // hex. Building on the vacated site must not overwrite that base.
      const root = kind + ':' + hex
      let key = root
      for (let n = 2; state(s).bases[key]; n++) key = root + ':' + n
      issue(s,'air.base',side,{id:key,hex,kind,level:site.level,delta:terrain === 'delta',majorCity:terrain === 'city'})
    }
  }
}

export const air: PlayPack = {
  plays,
  enter(s) {
    if (!operational(s)) return
    if (s.phase === 'constructionComplete') registerFields(s)
  },
  auto(s) {
    if (!operational(s)) return
    if (s.phase === 'airReturn' || s.phase === 'strategicReturn') returnFlights(s)
    if (s.phase === 'airDeployment') deployment(s)
    if (s.phase === 'airMaintenance' || s.phase === 'strategicMaintenance') recoverFighters(s)
  },
}
