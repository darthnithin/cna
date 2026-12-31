/** §§33–46. Aircraft move through assignment, flight, recovery and maintenance.
 * The play layer derives terrain, routes, distances and dice for these private events. */
import { editUnits, editPlanes, editSquadrons, airRoster, rosterValues } from '../rosters.ts'
import { z } from 'zod'
import availability from '../../data/tables/axis-malta-availability.json' with {type:'json'}
import refitChart from '../../data/tables/aircraft-refit.json' with {type:'json'}
import scrambleChart from '../../data/tables/scramble.json' with {type:'json'}
import { emptyStock, type Depot, type Game, type Side, type Supply, type Unit } from '../model.ts'
import { check, count, die, hex, id, order, positive, unit, weatherAt, type RulePack } from '../rules.ts'
import { lose, makeUnit, spend } from '../units.ts'
import { effectiveManeuver } from './aircombat.ts'
import { airSite, damageAirSite, setAirSite, terrainAt } from './engineering.ts'
import { distance as mapDistance, fighters } from './movement.ts'
import { isCommando } from './forces.ts'
import { recordLanding } from './recon.ts'
import { supplied } from './rations.ts'
import { convoyLocated } from './shipping.ts'
import { addDepot, availableStock, draw, deposit, dumpRoom, siteAt } from './supply.ts'
import { isCombat } from '../world/board.ts'
import { cells } from '../world/map.ts'

const nation = z.enum(['italian', 'german', 'cw'])
const type = z.enum(['fighter', 'fighterBomber', 'bomber', 'dive', 'recon', 'transport', 'boat'])
const mission = z.enum(['capO', 'capD', 'scramble', 'strafing', 'suppression', 'bombing', 'dual',
  'mining', 'torpedo', 'recon', 'transfer', 'transport', 'drop'])
const objective = z.enum(['personnel', 'truck', 'attachedTruck', 'flak', 'ship', 'dump', 'airfield',
  'fort', 'road', 'rail', 'port', 'pipeline', 'tank', 'grounded', 'convoy', 'mines'])
const region = z.enum(['map', 'italy', 'sicily', 'crete', 'tripoli', 'malta', 'offmap'])
const site = z.enum(['airfield', 'strip', 'basin', 'alighting'])
export const planeList = z.array(id).min(1).max(4096).refine(xs => new Set(xs).size === xs.length, 'Duplicate ID')
const list = planeList
const distance = count.max(5000)
const flag = z.boolean().default(false)
const airGame = (s: Game) => s.air
const atCWCenter = (b: AirBase) => /^(?:Alexandria|Cairo|E(?:3613|3714|1730|1829|1830|1930|1931))$/i.test(b.hex.replaceAll(' ', ''))
const ord = (s: Game) => 3 * (s.turn - 1) + s.stage
const month = (s: Game) => Math.floor((s.turn + 1) / 4)
type Nation = z.infer<typeof nation>
type Mission = z.infer<typeof mission>
type Theater = 'support' | 'malta' | 'recon' | 'convoy'
type Service = 'fuel' | 'guns' | 'bombs' | 'refit'
type SupplyCargo = { source: string, destination: string, resource: Supply, amount: number, newSite?: boolean }
type Cargo = { unit: string, toe: number } | { lot: string, quantity: number } | SupplyCargo

export interface AirBase {
  id: string, side: Side, hex: string, region: z.infer<typeof region>, kind: z.infer<typeof site>
  majorCity: boolean, delta: boolean, adjacent: boolean, level: number, maximum: number
  occupiedOn?: number
  departures: string[], landings: string[], providers: string[]
}
interface Squadron {
  id: string, side: Side, nation: Nation, kind: 'fighter' | 'bomber' | 'transport'
  base: string, role: 'support' | 'strategic', lostOn: number | null, usa: boolean
}
interface Pilot {
  id: string, side: Side, squadron: string, model: string, rating: number, available: number
  kills?: number
}
export interface Flight {
  id: string, mission: Mission, theater: Theater, target: string, night: boolean
  status: 'assigned' | 'flying' | 'aborted' | 'complete', engaged: boolean, screening: boolean
  objective?: z.infer<typeof objective>, distance: number, destination: string | null
  oneWay: boolean, cargo: Cargo | null, pilotId: string | null
  tanks: boolean, jettisoned: boolean
  bombs?: number, maneuver?: number
}
export interface Plane {
  id: string, side: Side, nation: Nation, squadron: string, base: string, kind: z.infer<typeof type>
  model: string, range: number, fuelRate: number, tacAir: number, maneuver: number, bombs: number
  extendedRange?: number, extendedManeuver?: number, loadedManeuver?: number
  loadedRange?: number, transferRange?: number, extendedFuelRate?: number, torpedoPoints?: number
  nightScrambleOnly?: boolean, nightBombingOnly?: boolean, tankReady: boolean
  loadouts?: { range: number, bombs: number, maneuver: number }[], paratroops?: boolean
  transportToe: number, transportTons: number, nightFighter: boolean, nightBomber: boolean
  capabilities: Mission[], pilot: number, flight: Flight | null, refitted: boolean
  fueled: boolean, armed: boolean, loaded: boolean, reserve: boolean, available: number
  damage: 'strafed' | 'shot' | 'crashed' | 'raid' | null, temporary: boolean, flown: boolean
}
interface AirState {
  bases: Record<string, AirBase>, squadrons: Record<string, Squadron>
  planes: Record<string, Plane>, pilots: Record<string, Pilot>
  attempts: Record<string, Record<Service, string[]>>
  threats: string[], captured: Record<string, { by: Side, plane: Plane, after: number }>
  drops: Record<string, number>, delivered: (SupplyCargo & { side: Side, hex: string })[]
  replacements: Record<string, string>
  freight: Record<string, Depot>
  repairedBases: string[], repairRoll: boolean, maltaUses: number[], commitment: null | { level: number, aircraft: Record<string, { own: number, extra: number }> }
  suez: { month: number, active: number }, deployment: Record<string, string>
}
declare module '../model.ts' {
  interface Registers { air: AirState }
  interface World {
    /** §40.18. The target plane keys unreconciled losses through §45.65. */
    earnedAces?: { sequence: Record<Side, number>, pending: Record<string, string> }
  }
}

const state = (s: Game) => s.registers.air
const planes = (s: Game) => rosterValues(state(s).planes)
const units = (s: Game) => rosterValues(state(s).squadrons)
const fields = (s: Game) => Object.values(state(s).bases)
const water = (kind: AirBase['kind']) => kind === 'basin' || kind === 'alighting'
const mediterranean = (b: AirBase) => ['italy', 'sicily', 'crete'].includes(b.region)
export function badWeather(s: Game, location: string, delta = false) {
  const w = weatherAt(s, location)
  if (w !== 'sand') return w === 'rain'
  return !(delta || s.world && cells.get(location)?.terrain === 'delta' ||
    terrainAt(s, location) === 'delta' || fields(s).some(b => b.hex === location && b.delta) ||
    Object.values(s.registers.movement.markers).some(m => m.hex === location && m.terrain === 'delta'))
}
const storm = (s: Game, b: AirBase) => b.region === 'map' ? badWeather(s, b.hex) :
  b.region === 'offmap' && b.side === 'cw' && ['rain', 'sand'].includes(s.weather.E)
const pilotReady = (s: Game, pilot: string) => !planes(s).some(p => p.flight?.pilotId === pilot)
const inPlay = (p: Plane) => p.damage === null
export const fighter = (p: Plane) => p.kind === 'fighter' || p.kind === 'fighterBomber'
export const grounded = (p: Plane) => inPlay(p) && (!p.flight || p.flight.status === 'assigned')
const bombing = (m: Mission) => ['bombing', 'dual', 'torpedo', 'mining'].includes(m)
const cap = (m: Mission) => m === 'capO' || m === 'capD' || m === 'scramble'
const transport = (m: Mission) => m === 'transport' || m === 'drop'
const ordnance = (p: Plane) => p.bombs > 0 || (p.torpedoPoints ?? 0) > 0
// §4.44A legend. The ** figure is the transfer-only radius and still doubles.
export const transferRange = (p: Plane, tanks = false) => 2 * (tanks ? p.extendedRange! : p.transferRange ?? p.range)
function theater(s: Game): Theater {
  if (s.phase === 'maltaRaid') return 'malta'
  if (s.phase === 'convoyRecon') return 'recon'
  if (s.phase === 'convoyBattle') return 'convoy'
  return 'support'
}
export function flying(s: Game): Plane[] {
  return planes(s).filter(p => inPlay(p) && p.flight?.status === 'flying' && p.flight.theater === theater(s))
}
function owned<T extends {side: Side}>(entities: Record<string, T>, key: string, side: Side): T {
  check(Object.hasOwn(entities, key) && entities[key].side === side, 'No friendly air asset ' + key)
  return entities[key]
}
function base(s: Game, side: Side, key: string): AirBase { return owned(state(s).bases, key, side) }
function squad(s: Game, side: Side, key: string): Squadron {
  const q = owned(state(s).squadrons, key, side)
  check(q.lostOn === null, '§35.13 SGSU is out of action')
  return q
}
const members = (s: Game, q: Squadron) => planes(s).filter(p => p.squadron === q.id)
function airframes(s: Game, side: Side, keys: string[]): Plane[] {
  return keys.map(key => owned(state(s).planes, key, side))
}

// §§24.79, 36. On-map capacity always comes from engineering, including current damage/upgrades.
export function capacity(s: Game, b: AirBase): number {
  return b.region === 'map' ? airSite(s, b.hex, water(b.kind))?.level ?? 0 : b.level
}
export function damageBase(s: Game, b: AirBase, amount: number) {
  check(Number.isSafeInteger(amount) && amount >= 0 && !mediterranean(b), '§36.5 Invalid airfield damage')
  if (b.region === 'map') damageAirSite(s, b.hex, amount, water(b.kind))
  else b.level = Math.max(0, b.level - amount)
}
function room(s: Game, b: AirBase, q: string, use: 'departures' | 'providers' | 'landings') {
  return capacity(s, b) > 0 && (b[use].includes(q) || b[use].length < capacity(s, b))
}
function allocate(s: Game, b: AirBase, q: string, use: 'departures' | 'providers' | 'landings') {
  check(room(s, b, q, use), '§§36,37.24 Air base capacity exhausted or unavailable')
  if (!b[use].includes(q)) b[use].push(q)
}
function limit(s: Game, q: Squadron) {
  const b = state(s).bases[q.base]
  // §35.23 erratum and §44.14. Virtual Malta squadrons are 18-plane groups.
  const malta = b.region === 'malta'
  const ready = malta ? 18 : q.nation === 'italian' ? 9 : q.nation === 'cw' && s.turn >= 39 ? 18 : 12
  return { ready, total: malta ? 18 : ready * 4 / 3 }
}
function accepts(s: Game, q: Squadron, p: Plane, assigned = members(s, q)) {
  check(assigned.length < limit(s, q).total, '§35.23 Squadron full')
  check(q.nation !== 'german' || p.nation !== 'italian', '§35.28 Italian planes cannot join a German squadron')
  check(assigned.every(a => a.nation === p.nation || a.nation === 'cw' || p.nation === 'cw'), '§35.28 Separate German and Italian planes')
  const b = state(s).bases[q.base]
  check((p.kind === 'boat') === water(b.kind), '§34.4 Flying boats need a water base')
  check(b.region === 'malta' || p.kind === 'recon' || p.kind === 'boat' ||
    (fighter(p) && q.kind === 'fighter') || (q.kind === 'bomber' && ['bomber', 'dive', 'fighterBomber'].includes(p.kind)) ||
    (q.kind === 'transport' && p.kind === 'transport'), '§35.21 Squadron class mismatch')
}
export {limit as squadronLimit, accepts as acceptsPlane}
function available(s: Game, p: Plane) {
  return grounded(p) && !p.flight && !p.flown && p.available <= ord(s)
}

/** §§34.82,35.13. A crew lost less than three stages ago still reserves a
 * counter and a place under the national ceiling. Changing its ID cannot help. */
export function canCommission(s: Game, nation: Nation, usa = false): boolean {
  if (s.scenario === 'last-chance' || usa && (nation !== 'cw' || s.turn < 91)) return false
  const a = state(s)
  const pool = units(s).filter(q => q.nation === nation && s.units[q.id]?.kind === 'sgsu' &&
    (q.lostOn === null || ord(s) < q.lostOn + 3))
  const roster = planes(s).filter(p => !p.temporary && (p.side === 'cw' ? nation === 'cw' :
    (p.nation === 'cw' ? a.squadrons[p.squadron].nation : p.nation) === nation))
  const mapped = roster.filter(p => a.bases[p.base].region === 'map').length
  const ceiling = nation === 'cw' ? Math.ceil(mapped / 12) + 2 : Math.ceil(mapped / 10)
  if (pool.length >= ceiling) return false
  // Counter sections 2–4 and 6. Extra counters require the off-map test.
  if (nation !== 'cw') return pool.length < (nation === 'german' ? 38 : 41) ||
    (roster.length - mapped) * 10 >= 3 * roster.length
  if (usa) return pool.filter(q => q.usa).length < 3
  if (pool.filter(q => !q.usa).length < 50) return true
  // Ethiopia has no printed limit. Only the finite North African boxes count.
  const african = fields(s).filter(b => b.region === 'offmap' && b.id !== 'ethiopia')
  const maximum = african.reduce((n,b) => n + b.maximum,0) * (s.turn >= 39 ? 24 : 16)
  const boxes = new Set(african.map(b => b.id))
  return maximum > 0 && roster.filter(p => boxes.has(p.base)).length >= maximum
}

const setup = [
  order('air.base', ['setup', 'constructionComplete', 'reorganization', 'arrivals'], 'both', '24.79,36,44.12',
    z.strictObject({ id, hex, kind: site.default('airfield'), region: region.default('map'), majorCity: flag, delta: flag,
      level: count.optional(), maximum: positive.optional() }), (s, side, d) => {
      check(!Object.hasOwn(state(s).bases, d.id), 'Air base ID in use')
      const onMap = d.region === 'map'
      check(onMap || s.phase === 'setup' || (s.world && s.phase === 'arrivals' &&
        ((s.turn >= 35 && (d.region === 'crete' || d.hex === 'Ethiopia')) ||
        (d.region === 'tripoli' && water(d.kind)))), '§36.5 Off-map bases are scenario assets')
      check(onMap || (side === 'cw') === (d.region === 'malta' || d.region === 'offmap'), '§36.5 Off-map base belongs to the other side')
      check(!fields(s).some(b => b.hex === d.hex && water(b.kind) === water(d.kind)), '§24.79 Duplicate facility in a hex')
      const printed = { airfield: 6, strip: 1, basin: 3, alighting: 1 }[d.kind]
      const maximum = onMap || d.region === 'malta' ? printed : d.maximum ?? printed
      const level = d.level ?? maximum
      check(level <= maximum, '§36 Excess capacity')
      if (onMap) {
        const existing = airSite(s, d.hex, water(d.kind))
        if (existing) check(existing.kind === d.kind && (d.level === undefined || existing.level === level), '§36 Existing site mismatch')
        else {
          check(s.phase === 'setup' && level > 0, '§24.7 Construct the facility first')
          setAirSite(s, d.hex, d.kind, level)
        }
      }
      state(s).bases[d.id] = { ...d, majorCity: d.majorCity || siteAt(s, d.hex) === 'city', side, maximum, level, adjacent: false, landings: [], departures: [], providers: [] }
    }, airGame),
  order('air.squadron', ['setup', 'arrivals'], 'both', '34.82,35,43.21,44.14',
    z.strictObject({ id, base: id, nation, kind: z.enum(['fighter', 'bomber', 'transport']), usa: flag, mobile: flag }),
    (s, side, d) => {
      const b = base(s, side, d.base)
      const prior = state(s).squadrons[d.id]
      check(!prior || (prior.side === side && prior.nation === d.nation && prior.usa === d.usa && prior.kind === d.kind &&
        prior.lostOn !== null && ord(s) >= prior.lostOn + 3), '§34.82 Squadron ID in use or not yet replaceable')
      check((d.nation === 'cw') === (side === 'cw') && (!d.usa || (side === 'cw' && s.turn >= 91)), '§§34.82,35.18 Invalid squadron nationality or date')
      check(b.region !== 'crete' || s.turn >= 35, '§43.1 Crete is unavailable')
      check(!d.mobile || b.region === 'map' || b.region === 'tripoli', '§34.82 Mobile SGSUs use the map or Tripoli/Tunisia boxes')
      const here = units(s).filter(q => q.lostOn === null && q.base === b.id &&
        (!s.units[q.id] || s.units[q.id].hex === b.hex))
      const slots = s.phase === 'arrivals' && d.mobile ? b.maximum : capacity(s,b)
      check(here.length < slots, '§§36.12,36.14,59.35 No squadron slot')
      if (b.region === 'map' || d.mobile) {
        if (s.phase === 'arrivals') {
          check(side === 'cw' ? atCWCenter(b) : b.region === 'tripoli', '§34.82 Arrive in Alexandria/Cairo or Tripoli/Tunisia')
          check(canCommission(s,d.nation,d.usa), '§34.82 SGSU counter or on-map aircraft limit reached')
        }
        if (!s.units[d.id] || prior) editUnits(s)[d.id] = makeUnit(side, {id: d.id, kind: 'sgsu', hex: b.hex, cpa: d.usa ? 30 : d.nation === 'italian' ? 20 : 25, toe: 1, stacking: 0, motorized: true, italian: d.nation === 'italian'})
        const u = unit(s, d.id, side)
        check(u.kind === 'sgsu' && u.hex === b.hex, '§35.11 SGSU unit and base must match')
        if (prior) delete s.registers.rations.units[d.id]
      } else check(!s.units[d.id], '§35.11 Virtual squadron ID conflicts with a ground counter')
      editSquadrons(s)[d.id] = { ...d, side, role: 'support', lostOn: null }
    }, airGame),
  order('air.add', ['setup', 'arrivals'], 'both', '34,35,59.32',
    z.strictObject({ ids: list, squadron: id, kind: type, model: id, range: positive, nation: nation.optional(),
      fuelRate: positive.default(1), maneuver: count.default(0), tacAir: count.default(0), bombs: count.default(0),
      extendedRange: positive.optional(), extendedManeuver: count.optional(), loadedManeuver: count.optional(),
      loadedRange: positive.optional(), transferRange: positive.optional(), extendedFuelRate: positive.optional(),
      torpedoPoints: count.optional(), nightScrambleOnly: z.boolean().optional(), nightBombingOnly: z.boolean().optional(),
      loadouts: z.array(z.strictObject({range: positive, bombs: positive, maneuver: count})).min(1).max(10).optional(),
      paratroops: z.boolean().optional(), transportToe: z.number().multipleOf(0.25).min(0).max(1000).default(0),
      transportTons: z.number().min(0).max(1000).default(0),
      capabilities: z.array(mission).default([]), nightFighter: flag, nightBomber: flag,
      refitted: z.boolean().default(true), reserve: flag }), (s, side, d) => {
      const q = squad(s, side, d.squadron)
      const b = base(s, side, q.base)
      check(!d.extendedRange || d.extendedRange > d.range, '§38.26 Extended range must exceed normal range')
      if (s.phase === 'setup' && s.turn === 1) check(!mediterranean(b), '§60.32 No opening deployment in the Mediterranean')
      if (s.phase === 'arrivals') {
        check((b.region !== 'map' || (side === 'cw' && atCWCenter(b))) && !/^Ethiopia$/i.test(b.hex),
          '§34.81 Ineligible reinforcement field')
        check(s.scenario !== 'last-chance', '§63.47 No air reinforcements')
      }
      const { ids, ...card } = d
      const roster = airRoster(s)
      const assigned = roster ? roster.get(q.id) ?? [] : members(s, q)
      roster?.set(q.id, assigned)
      const ready = limit(s, q).ready
      let active = assigned.filter(x => !x.reserve).length
      for (const key of ids) {
        check(!Object.hasOwn(state(s).planes, key) && !Object.hasOwn(state(s).captured, key), 'Plane ID in use')
        const p: Plane = { ...card, id: key, side, nation: d.nation ?? q.nation, base: q.base,
          flight: null, pilot: 0, fueled: true, armed: true, loaded: d.bombs > 0 || !!d.torpedoPoints, tankReady: !!d.extendedRange,
          damage: null, available: 0, temporary: false, flown: false }
        accepts(s, q, p, assigned)
        if (active >= ready) p.reserve = true
        if (!p.reserve) active++
        assigned.push(p)
        editPlanes(s)[key] = p
      }
    }, airGame),
  order('air.pilot', ['setup', 'arrivals', 'reorganization'], 'both', '34.83,40.1',
    z.strictObject({ id, squadron: id, model: id, rating: z.int().nonnegative() }),
    (s, side, d) => {
      const q = squad(s, side, d.squadron)
      const prior = state(s).pilots[d.id]
      if (s.world?.earnedAces) check(prior, '§40.18 No historical pilot arrivals')
      else {
        check([1, 2, 3, 4, 6].includes(d.rating), '§40.15 Invalid pilot rating')
        check(d.rating !== 6 || (q.nation === 'german' && s.turn >= 29 && !Object.values(state(s).pilots).some(x => x.rating === 6 && x.id !== d.id)), '§40.15 Unique ace')
      }
      if (!prior) check(s.phase !== 'reorganization' && (s.phase === 'setup' || (s.stage === 1 && (s.turn + 1) % 4 === 0) || (d.rating === 6 && s.turn === 29)), '§34.83 Pilot arrival timing')
      else check(prior.side === side && prior.rating === d.rating && prior.available <= ord(s) && pilotReady(s, d.id), '§40.13 Pilot unavailable')
      state(s).pilots[d.id] = { ...prior, ...d, side, available: prior ? ord(s) + (d.model === prior.model ? 1 : 3) : 0 }
    }, airGame),
]


function adjacentEnemy(s: Game, b: AirBase) {
  return b.region === 'map' && rosterValues(s.units).some(u => u.status === 'active' && u.side !== b.side &&
    mapDistance(u.hex, b.hex) === 1 && (s.world ? isCombat(s,u) : fighters(u)))
}
function vulnerable(s: Game, b: AirBase, at: string) {
  return !b.majorCity && !b.adjacent && b.region === 'map' && mapDistance(at, b.hex) === 1 &&
    planes(s).some(p => p.base === b.id && p.fueled && available(s, p))
}
export function airEvacuation(s: Game, at: string): boolean {
  return s.air && !!s.phasing && fields(s).some(b => b.side !== s.phasing && vulnerable(s, b, at))
}
function capturePlane(s: Game, p: Plane) {
  state(s).captured[p.id] = { plane: p, by: p.side === 'cw' ? 'axis' : 'cw', after: ord(s) + 3 }
  p.flight = null
  p.pilot = 0
  delete editPlanes(s)[p.id]
}
function takeField(s: Game, b: AirBase, side: Side) {
  for (const p of planes(s)) if (p.base === b.id && p.side !== side && grounded(p)) capturePlane(s, p)
  b.side = side
  b.adjacent = false
  b.occupiedOn = ord(s)
}
function checkOccupation(s: Game) {
  if (!s.world) return
  const byHex = new Map<string,Side>()
  const sites = fields(s).filter(b => b.region === 'map')
  const watched = new Set(sites.map(b => b.hex))
  // §§27.82–88. A lone SAS party may raid and leave the field. Another
  // occupying combat unit still takes it under the general §36.15 rule.
  for (const u of rosterValues(s.units)) {
    if (watched.has(u.hex) && isCombat(s,u) && isCommando(s,u) !== 'sas') byHex.set(u.hex,u.side)
  }
  for (const b of sites) {
    const side = byHex.get(b.hex)
    if (side && b.side !== side) takeField(s,b,side)
    if (b.adjacent && !adjacentEnemy(s,b)) b.adjacent = false
  }
}
function syncSquadrons(s: Game) {
  for (const q of units(s)) {
    const b = state(s).bases[q.base]
    const u = s.units[q.id]
    if (u?.kind !== 'sgsu' || q.lostOn !== null) continue
    if (u.status !== 'active') {
      q.lostOn = ord(s)
      for (const p of members(s, q)) if (grounded(p) && state(s).bases[p.base].hex === u.hex) capturePlane(s, p)
    } else if (u.hex !== b.hex) {
      const destination = fields(s).find(x => x.hex === u.hex && x.side === q.side && water(b.kind) === water(x.kind))
      if (destination) q.base = destination.id
    }
  }
}
function afterGroundAction(s: Game, name: string) {
  if (!s.air || name.startsWith('air.')) return
  if (['movement','reaction','retreat','assault','antiArmor','trucks','rail'].includes(s.phase)) checkOccupation(s)
  syncSquadrons(s)
  if (name === 'movement.relocate' || name === 'movement.transit' || name === 'movement.react') {
    const stationed = new Map<string,number>()
    for (const q of units(s)) {
      const u = s.units[q.id], b = state(s).bases[q.base]
      if (q.lostOn !== null || !u || u.hex !== b.hex || b.region !== 'map') continue
      const n = (stationed.get(b.id) ?? 0) + 1
      check(n <= b.maximum, '§§36.12,36.14 Too many ground crews at ' + b.hex)
      stationed.set(b.id,n)
    }
  }
  if (name !== 'movement.move') return
  const a = state(s)
  check(!a.threats.length, '§37.35 Allow emergency flight before the next move')
  const key = s.registers.movement.trigger?.mover
  if (!key) return
  const mover = s.units[key]
  for (const b of fields(s)) {
    if (b.region !== 'map' || b.majorCity || b.side === mover.side) continue
    if (b.adjacent) {
      const distance = mapDistance(mover.hex, b.hex)
      if (distance !== null && distance > 1 && !adjacentEnemy(s, b)) b.adjacent = false
    }
    if (vulnerable(s, b, mover.hex)) a.threats.push(b.id)
  }
}
const management = [
  order('air.reassign', 'reorganization', 'both', '35.22,35.25',
    z.strictObject({ planes: list, squadron: id }), (s, side, d) => {
      const q = squad(s, side, d.squadron)
      const thin = members(s, q).length < limit(s, q).ready / 2
      for (const p of airframes(s, side, d.planes)) {
        const prior = state(s).squadrons[p.squadron]
        check(p.squadron !== q.id && p.base === q.base && available(s, p), '§35.25 Use a transfer first')
        check((prior.lostOn !== null || thin) && prior.role === q.role, '§§35.22,39.16 Reassignment exception required')
        accepts(s, q, p)
        p.squadron = q.id
        p.reserve = members(s, q).length > limit(s, q).ready
      }
    }, airGame),
  order('air.capture', 'movement', 'active', '36.15',
    z.strictObject({ base: id, unit: id, destroy: flag }), (s, side, d) => {
      const b = state(s).bases[d.base]
      const u = unit(s, d.unit, side)
      check(b && (b.side !== side || d.destroy && b.occupiedOn === ord(s)) && b.region === 'map' &&
        u.hex === b.hex && (s.world ? isCombat(s,u) : fighters(u)), '§36.15 Occupy the enemy field with a combat unit')
      takeField(s,b,side)
      if (d.destroy && capacity(s, b)) damageBase(s, b, capacity(s, b))
    }, airGame),
  order('air.claim', 'reorganization', 'both', '35.27',
    z.strictObject({ plane: id, squadron: id.optional() }), (s, side, d) => {
      const c = state(s).captured[d.plane]
      check(c && c.by === side, '§35.27 No such captured aircraft')
      if (d.squadron) {
        const q = squad(s, side, d.squadron)
        const p = c.plane
        check(c.after <= ord(s) && q.base === p.base, '§35.27 Wait a week and provide a local SGSU')
        accepts(s, q, p)
        p.side = side
        p.squadron = q.id
        editPlanes(s)[p.id] = p
      }
      delete state(s).captured[d.plane]
    }, airGame),
  order('air.withdraw', 'arrivals', 'cw', '34.85',
    z.strictObject({ squadron: id }), (s, side, d) => {
      const q = squad(s, side, d.squadron)
      const b = base(s, side, q.base)
      check(s.stage === 1 && ((s.turn + 1) % 4 === 0 || s.turn === 8) &&
        (s.world || b.region === 'malta' || /^E/.test(b.hex)), '§34.85 Withdraw at scheduled time and base')
      for (const p of members(s, q)) destroyPlane(s, p)
      for (const pilot of Object.values(state(s).pilots)) if (pilot.squadron === q.id) delete state(s).pilots[pilot.id]
    }, airGame),
]

// §§44.23–29, 44.41–42. Numbers of uses for levels II through IV. I is unlimited.
const quotas = {
  brevity: [0, 0, 0],
  graziani: [0, 0, 0], italian: [0, 0, 0], tobruk: [6, 3, 1], crusader: [4, 2, 2],
  'last-chance': [0, 0, 0], 'long-retreat': [3, 0, 0], fox: [25, 12, 12], campaign: [25, 12, 12],
}
const inItaly = (s: Game, p: Plane) => ['italy', 'sicily'].includes(state(s).bases[p.base].region)
const malta = [
  order('air.commit', 'maltaAllocation', 'axis', '44.2,44.41–42',
    z.strictObject({ level: z.int().min(1).max(4), dice: z.tuple([die, die]) }), (s, _, { level, dice }) => {
      const a = state(s)
      check(!a.commitment, '§44.29 Availability has already been drawn')
      check(level === 1 || a.maltaUses[level - 1] < quotas[s.scenario][level - 2], '§44.23 No such commitment remaining')
      a.maltaUses[level - 1]++
      const entry = availability.rows[dice[0] + dice[1] - 2].levels[level - 1]
      const own = entry?.in_play ?? 0, extra = entry?.strategic ?? 0
      const pool = planes(s).filter(p => p.side === 'axis' && inItaly(s, p) && inPlay(p))
      const byModel = new Map<string, Plane[]>()
      for (const p of pool) {
        if (!byModel.has(p.model)) byModel.set(p.model, [])
        byModel.get(p.model)!.push(p)
      }
      a.commitment = { level, aircraft: {} }
      let sequence = 0
      for (const [model, group] of byModel) {
        const quota = { own: Math.ceil(group.length * own / 100), extra: Math.ceil(group.length * extra / 100) }
        a.commitment.aircraft[model] = quota
        // Temporary airframes can participate in this raid only. No material is added to Italy.
        for (let i = 0; i < quota.extra; i++) {
          let key: string
          do { key = 'Malta-' + ++sequence } while (Object.hasOwn(a.planes, key))
          const p = group[i % group.length]
          editPlanes(s)[key] = { ...p, id: key, available: 0, temporary: true, fueled: true, refitted: true,
            reserve: false, armed: true, loaded: ordnance(p), tankReady: !!p.extendedRange, pilot: 0, flight: null, flown: false }
        }
      }
    }, s => s.air && s.scenario !== 'last-chance'),
  order('air.rebuild', 'construction', 'cw', '44.13,44.5,60.46,61.34',
    z.strictObject({ base: id, die }), (s, side, d) => {
      const b = base(s, side, d.base)
      check(b.region === 'malta' && b.level < b.maximum, '§44.13 Only Maltese fields below capacity')
      check(s.turn >= 3 && (!['tobruk', 'fox'].includes(s.scenario) || s.turn >= 27), '§§60.46,61.34 Malta construction not yet permitted')
      check(!state(s).repairedBases.includes(b.id), '§44.13 Roll once per Maltese facility per week')
      b.level = Math.min(b.maximum, b.level + (d.die === 1 ? 0 : d.die === 6 ? 2 : 1))
      state(s).repairedBases.push(b.id)
    }, airGame),
  order('air.rebuildOffmap', 'construction', 'cw', '36.5,44.5',
    z.strictObject({ die, bases: z.array(id).max(2) }), (s, side, d) => {
      check(!state(s).repairRoll && d.bases.length <= (d.die === 1 ? 0 : d.die === 6 ? 2 : 1), '§44.5 Exceeded weekly repair allowance')
      for (const key of d.bases) {
        const b = base(s, side, key)
        check(b.region === 'offmap' && b.level < b.maximum, '§36.5 Only damaged African off-map bases')
        b.level++
      }
      state(s).repairRoll = true
    }, airGame),
  order('air.relocate', 'reorganization', 'cw', '44.15',
    z.strictObject({ planes: list, destination: id }), (s, side, d) => {
      const b = base(s, side, d.destination)
      check(b.region === 'malta', '§44.15 Move only between Maltese bases')
      const group = airframes(s, side, d.planes)
      for (const p of group) {
        check(available(s, p) && state(s).bases[p.base].region === 'malta' && (p.kind === 'boat') === water(b.kind), '§44.15 Invalid Malta relocation')
        p.base = b.id
      }
      check(planes(s).filter(p => p.base === b.id).length <= 18 * capacity(s, b), '§44.14 Malta capacity exceeded')
    }, airGame),
]

function reconcileRaid(s: Game) {
  // §44.28. Allocate a proportion of the raid's losses to permanent aircraft.
  const a = state(s)
  const raid = planes(s).filter(p => p.side === 'axis' && p.flight?.theater === 'malta')
  for (const model of new Set(raid.map(p => p.model))) {
    const group = raid.filter(p => p.model === model)
    const real = group.filter(p => !p.temporary).sort((x, y) => Number(y.damage === 'raid') - Number(x.damage === 'raid'))
    const losses = Math.ceil(real.length * group.filter(p => p.damage === 'raid').length / group.length)
    for (let i = 0; i < real.length; i++) {
      const p = real[i]
      if (i < losses) markLost(s, p)
      else if (p.damage === 'raid') {
        // The loss belongs to a European reinforcement, with no repair.
        confirmKill(s, p)
        p.damage = null
        p.flight!.status = 'aborted'
      }
    }
  }
  for (const p of planes(s)) if (p.temporary) {
    confirmKill(s, p)
    delete editPlanes(s)[p.id]
  }
}

const cargo = z.union([
  z.strictObject({ unit: id, airborne: flag, motorcycle: flag }),
  z.strictObject({ lot: id }),
  z.strictObject({ source: id, destination: id.optional(), resource: z.enum(['fuel', 'ammo', 'stores', 'water']), amount: positive }),
])
export const assignment = z.strictObject({
  id, planes: list, mission, target: hex.optional(), distance: distance.optional(), objective: objective.optional(),
  night: flag, pilots: z.record(id, id).default({}), destination: id.optional(), oneWay: flag,
  cargo: cargo.optional(), majorCity: flag, targetDelta: flag, tanks: flag, loadout: count.max(9).optional(),
  zone: z.strictObject({ terrain: z.enum(['clear', 'gravel', 'desert']), inZoc: z.boolean(), landmark: count,
    friendly: z.boolean(), legalStack: z.literal(true), enemyFree: z.literal(true) }).optional(),
})
type Assignment = z.infer<typeof assignment>

function load(s: Game, group: Plane[], d: Assignment) {
  const c = d.cargo
  const first = group[0]
  const origin = state(s).bases[first.base].hex
  check(group.every(p => state(s).bases[p.base].hex === origin), '§42.32 Transport group starts together')
  if (!c) {
    check(!s.logistics && d.mission === 'transport', '§42.32 Declare cargo before takeoff')
    return
  }
  const drop = d.mission === 'drop'
  if (drop) {
    const terrain = terrainAt(s, d.target!)
    check(d.zone && !d.majorCity && siteAt(s, d.target!) !== 'city' && (!terrain || terrain === d.zone.terrain) &&
      (!d.zone.inZoc || ('resource' in c && d.zone.friendly)) &&
      (d.zone.landmark <= 2 || ('resource' in c && d.zone.friendly && d.zone.inZoc)), '§42.43–46 Invalid drop zone')
    check(!rosterValues(s.units).some(u => u.side !== first.side && u.hex === d.target && u.status === 'active'),
      '§42.43 Enemy ground units occupy the drop zone')
  }
  if ('lot' in c) {
    const lot = owned(s.registers.forces.lots, c.lot, first.side)
    check(!drop && lot.state === 'landed' && lot.ready && !lot.locked && !lot.trainer && !lot.cp &&
      lot.kind === 'infantry' && lot.hex === origin && state(s).replacements[lot.id] === origin &&
      !s.world?.forces?.transit[lot.id], '§54.5 Requires a ready infantry replacement lot present at stage start')
    check(!planes(s).some(p => p.flight?.cargo && 'lot' in p.flight.cargo && p.flight.cargo.lot === lot.id),
      '§42 Replacement lot already loaded')
    let remaining = lot.quantity
    for (const p of group) {
      const quantity = Math.min(remaining, p.transportToe, p.transportTons / 2)
      if (quantity) p.flight!.cargo = {lot:lot.id, quantity}
      remaining -= quantity
    }
    check(!remaining, '§54.5 Insufficient replacement capacity')
  } else if ('unit' in c) {
    const u = unit(s, c.unit, first.side)
    const sas = isCommando(s, u) === 'sas'
    check(u.hex === origin && state(s).deployment[u.id] === u.hex && !u.work && !u.airLift && !u.cp &&
      ((u.kind === 'infantry' && (!u.motorized || c.motorcycle)) || (u.kind === 'recce' && c.motorcycle) ||
        ((sas || c.airborne) && !u.motorized)), '§42.32–37 Transport only eligible personnel present at stage start')
    check(!planes(s).some(p => p.flight?.cargo && 'unit' in p.flight.cargo && p.flight.cargo.unit === c.unit), '§42 Unit already loaded')
    // §27.83 specifically permits the SAS to jump from Commonwealth transports.
    // No Commonwealth row carries the Axis chart's P code (§4.44A).
    if (drop) check((c.airborne || sas) && group.every(p => p.paratroops !== false ||
      sas && p.nation === 'cw' && p.transportToe > 0) &&
      (state(s).drops[u.id] ?? -12) <= ord(s) - 12, '§42.41,48 Requires an eligible airborne unit')
    let remaining = u.toe
    for (const p of group) {
      const toe = Math.min(p.transportToe, remaining)
      if (toe) p.flight!.cargo = { unit: u.id, toe }
      remaining -= toe
    }
    check(!remaining, '§34.52 Insufficient troop capacity')
  } else {
    check(s.logistics && (!drop || ['stores', 'ammo'].includes(c.resource)), '§42.46 Only ammunition and stores can be airdropped')
    const source = owned(s.depots, c.source, first.side)
    const existing = c.destination ? owned(s.depots, c.destination, first.side) :
      Object.values(s.depots).find(x => x.hex === d.target)
    const dest: Depot = existing ?? {
      id:'air-cache:' + first.side + ':' + d.target, hex:d.target!, side:first.side, kind:'dump', stock:emptyStock(),
    }
    check(dest.side === first.side && (existing || !s.depots[dest.id]), '§42.32 Ineligible receiving dump')
    const start = state(s).freight[c.source]
    check(start && start.side === first.side && start.hex === origin && start.stock[c.resource] >= c.amount,
      '§42.32 Cargo must be present at stage start')
    check(source.kind === 'dump' && source.hex === origin && source.hex !== dest.hex && dest.kind === 'dump' && dest.hex === d.target &&
      source.stock[c.resource] >= c.amount, '§42.32 Invalid cargo depot or insufficient supply')
    const projected = { ...dest, stock: { ...dest.stock } }
    let committed = 0
    for (const p of planes(s)) {
      const pending = p.flight?.cargo
      if (pending && 'resource' in pending && pending.destination === dest.id && pending.resource === c.resource) committed += pending.amount
    }
    deposit(s, projected, c.resource, c.amount + committed)
    if (!existing && drop && !airSite(s,dest.hex) && !airSite(s,dest.hex,true))
      check(projected.stock[c.resource] <= 50, '§24.9 Loose airdrop exceeds 50 points of this resource')
    let remaining = c.amount
    for (const p of group) {
      const amount = Math.min(remaining, p.transportTons * { fuel: 8, water: 6, stores: 1, ammo: .25 }[c.resource])
      if (amount) p.flight!.cargo = { ...c, destination:dest.id, amount, newSite:!existing }
      remaining -= amount
    }
    check(!remaining, '§54.5 Aircraft tonnage exceeded')
    source.stock[c.resource] -= c.amount
    start.stock[c.resource] -= c.amount
  }
}

function capable(p: Plane, f: Flight) {
  const m = f.mission
  check(m === 'transfer' || p.capabilities.includes(m), '§34.18 Missing aircraft capability: ' + m)
  check(f.night || !(m === 'scramble' && p.nightScrambleOnly) &&
    !(bombing(m) && p.nightBombingOnly && f.theater !== 'convoy'),
    '§39.4 Aircraft limited to night missions in this role')
  if (cap(m) || m === 'suppression') check(fighter(p), '§40 Fighter required')
  if (bombing(m)) check(p.loaded && (m === 'torpedo' ? p.torpedoPoints ?? p.bombs : p.bombs) > 0 && p.armed, '§38.41 Bombs not loaded')
  if (m === 'strafing' || m === 'dual' || m === 'suppression') check(p.armed, '§38.43 Guns not armed')
  if (p.kind === 'bomber' && m !== 'transfer') check(p.armed, '§41.14 Bomber not armed')
  if (m === 'strafing' || bombing(m)) check(f.objective, '§§40.52,41.12 Choose objective before flight')
  if (bombing(m)) check(!['grounded','pipeline','tank'].includes(f.objective!) &&
    (f.objective !== 'mines' || m === 'mining'), '§41.3 Illegal bombing target')
  if (m === 'torpedo') check(['ship', 'port', 'convoy'].includes(f.objective!), '§41.17 Torpedoes require sea targets')
  if (m === 'mining') check(f.objective === 'mines', '§41.39 Name a harbor')
  if (f.night) {
    check(f.theater === 'support' && ((cap(m) && (m === 'capO' || p.nightFighter)) ||
      ((m === 'bombing' || m === 'torpedo') && p.nightBomber && ['fort', 'port', 'road', 'rail'].includes(f.objective!))),
    '§39.4–5 Night capability and eligible night mission required')
  }
  if (m === 'dual' || m === 'strafing') {
    const allowed = ['personnel', 'truck', 'attachedTruck', 'dump', 'port']
    if (m === 'strafing') allowed.push('grounded', 'pipeline', 'tank')
    check(allowed.includes(f.objective!), '§40.54 Select a legal strafing target')
  }
  if (m === 'dual') check(p.kind !== 'fighterBomber' && !/^bf109e/.test(modelCode(p)), '§41.16, §4.44c erratum No dual capability')
}
function modelCode(p: Plane) {
  return p.model.toLowerCase().replace(/^aircraft:[^:]+:/, '').replace(/[^a-z0-9]/g, '')
}

function checkTheater(s: Game, p: Plane, f: Flight, delta: boolean) {
  const b = state(s).bases[p.base]
  const m = f.mission
  if (f.theater === 'convoy' || f.theater === 'recon') {
    check(/^[1-6]$/.test(f.target), '§56.18 Use a lane 1–6')
    if (f.theater === 'recon') check(p.side === 'cw' && m === 'recon', '§42.5 Only CW recon can search lanes')
    else if (p.side === 'axis') {
      check(m === 'capO' && mediterranean(b), '§§39.5,41.63 Convoy protection needs Mediterranean CAP')
    } else {
      check(convoyLocated(s, Number(f.target)), '§41.64 Convoy has not been located')
      if (cap(m)) check(b.region === 'malta', '§40.24 R-196 Only Malta may fly Commonwealth convoy CAP')
      check(m === 'capD' || m === 'suppression' || (['bombing', 'torpedo'].includes(m) && f.objective === 'convoy'), '§39.5 Invalid convoy mission')
    }
  } else if (f.theater === 'malta') {
    check(s.scenario !== 'last-chance' && fields(s).some(b => b.region === 'malta' && b.hex === f.target), '§44 Select a Maltese air base')
    check((cap(m) && m !== 'scramble') || (p.side === 'axis' && (m === 'suppression' ||
      (m === 'bombing' && (f.objective === 'airfield' || f.objective === 'flak')) ||
      (m === 'strafing' && f.objective === 'grounded'))), '§44.24 Ineligible Malta raid mission')
    if (p.side === 'axis') {
      const allowed = state(s).commitment?.aircraft[p.model]
      check(allowed && b.region !== 'crete', '§44.27 Malta commitment required for this model')
      if (!p.temporary) {
        const local = inItaly(s, p)
        const assigned = planes(s).filter(x => x.model === p.model && x.side === 'axis' && !x.temporary &&
          x.flight?.theater === 'malta' && inItaly(s, x) === local).length
        check(assigned < allowed.own + (local ? 0 : allowed.extra), '§44.27 Aircraft exceed raid allowance')
        if (!local) check(assigned < planes(s).filter(x => x.model === p.model && x.side === 'axis' &&
          x.flight?.theater === 'malta' && inItaly(s,x)).length, '§44.26 Assign Italy/Sicily aircraft before matching aircraft from Africa')
      }
    }
  } else {
    check(f.objective !== 'convoy' && !/^[1-6]$/.test(f.target), '§39.13 Convoys require strategic missions')
    check(!storm(s, b) && !badWeather(s, f.target, delta), '§37.22 Flight prohibited by storm')
    // Check both assignment orders. Offensive CAP is an independent sweep, not an escort.
    if (p.side === 'axis') {
      const crete = (origin: AirBase, mission: Mission) => origin.region === 'crete' && bombing(mission)
      const escort = (origin: AirBase, mission: Mission) => !mediterranean(origin) && mission === 'capD'
      check(!planes(s).some(x => {
        const other = x.flight
        if (x.side !== p.side || other?.theater !== 'support' || other.target !== f.target || other.night !== f.night) return false
        const origin = state(s).bases[x.base]
        return (crete(b, m) && escort(origin, other.mission)) || (escort(b, m) && crete(origin, other.mission))
      }), '§43.24 African fighters cannot escort bombers from Crete')
    }
    if (b.region === 'crete' && bombing(m)) {
      const a = state(s)
      if (a.suez.month !== month(s)) a.suez = {month: month(s), active: 0}
      if (!planes(s).some(x => x.flight?.theater === 'support' && bombing(x.flight.mission) && state(s).bases[x.base].region === 'crete')) {
        check(++a.suez.active <= 8, '§43.23 Reserve four stages for Suez this month')
      }
    }
  }
}

function assign(s: Game, side: Side, d: Assignment) {
  const group = airframes(s, side, d.planes)
  const where = s.phase === 'airAssignment' ? 'support' : s.phase === 'convoyLanes' ? 'convoy' :
    d.mission === 'recon' ? 'recon' : 'malta'
  const scramble = d.mission === 'scramble'
  const length = d.distance ?? 0
  check(!planes(s).some(p => p.flight?.id === d.id), '§39 Duplicate mission ID')
  check(scramble ? !d.target && length === 0 : !!d.target && d.distance !== undefined,
    '§§37.12,40.31 Scramble waits for deployment. Other missions need a target and distance')
  check(!d.pilots || Object.keys(d.pilots).every(k => d.planes.includes(k)), '§40.1 Pilot assigned outside mission')
  check(!d.oneWay || d.mission === 'transport', '§42.32 One-way option only on transport')
  check(!d.cargo || transport(d.mission), '§42.3 Cargo requires a transport mission')
  if (d.mission === 'recon' || d.mission === 'strafing' || d.mission === 'dual') {
    check(!d.majorCity && siteAt(s, d.target!) !== 'city', '§§40.55,42.22 Ineligible major city')
  }
  if (d.mission === 'recon' || bombing(d.mission)) {
    // §42.25. Neither side may probe a sealed opposing order by testing
    // assignment legality. Cross-side conflicts wait for simultaneous launch.
    check(!planes(s).some(x => x.side === side && x.flight && x.flight.target === d.target &&
      x.flight.theater === where && x.flight.night === d.night &&
      (d.mission === 'recon' ? bombing(x.flight.mission) : x.flight.mission === 'recon')), '§42.25 Cannot reconnoiter a bombardment target')
  }
  const landing = d.mission === 'transfer' || d.mission === 'transport'
  check(landing === !!d.destination, '§42 Specify a destination base only for a transfer or landing')
  for (const p of group) {
    const q = owned(state(s).squadrons, p.squadron, side)
    const b = base(s, side, p.base)
    check(q.lostOn === null || d.mission === 'transfer', '§35.22 Transfer to another SGSU after loss')
    check(p.temporary ? where === 'malta' : q.role === (where === 'support' ? 'support' : 'strategic'), '§39.16 Squadron has the wrong mission designation')
    check(available(s, p) && p.fueled && (p.refitted || d.mission === 'transfer'), '§37.15 Aircraft not ready or already assigned')
    check(b.majorCity || (!b.adjacent && !adjacentEnemy(s, b)), '§37.31 Enemy adjacent to base')
    check(!d.target || where !== 'support' || b.region !== 'map' || length >= (mapDistance(b.hex, d.target) ?? 0), '§37.12 Route shorter than map distance')
    check(!d.tanks || (p.extendedRange && p.tankReady && (d.mission === 'capD' ||
      d.mission === 'capO' || d.mission === 'transfer')), '§38.26 Extended tanks unavailable for this mission')
    const loadout = d.loadout === undefined ? undefined : p.loadouts?.[d.loadout]
    check(d.loadout === undefined || (loadout && bombing(d.mission) && !d.tanks), '§34.12 Unknown or incompatible bomb loadout')
    const range = d.mission === 'transfer' || d.oneWay ? transferRange(p, d.tanks) :
      d.tanks ? p.extendedRange! : bombing(d.mission) ? loadout?.range ?? p.loadedRange ?? p.range : p.range
    check(length <= range, '§37.21 Flight out of range')
    if (d.destination) {
      const dest = base(s, side, d.destination)
      check(dest.hex === d.target && capacity(s, dest) > 0 && !storm(s, dest) &&
        (p.kind === 'boat') === water(dest.kind), '§§34.4,42.33 Ineligible destination')
    }
    if (!p.temporary) {
      const committed = members(s, q).filter(x => !x.temporary && x.flight)
      check(committed.length < limit(s, q).ready && !(scramble && p.reserve), '§§35.26,37.24 Squadron ready ceiling or reserve scramble')
      if (scramble) check(!committed.some(x => x.flight?.mission === 'scramble' && x.flight.night !== d.night), '§40.34 Cannot split scramble')
      allocate(s, b, q.id, 'departures')
    }
    const f: Flight = {
      id: d.id, mission: d.mission, theater: where, target: d.target ?? '', distance: length, night: d.night,
      tanks: d.tanks, jettisoned: false,
      status: 'assigned', engaged: false, screening: false, cargo: null, pilotId: d.pilots[p.id] ?? null,
      destination: d.destination ?? null, oneWay: d.oneWay || d.mission === 'transfer',
    }
    if (d.objective) f.objective = d.objective
    if (loadout) {
      f.bombs = loadout.bombs
      f.maneuver = loadout.maneuver
    }
    if (f.pilotId) {
      const pilot = owned(state(s).pilots, f.pilotId, side)
      check(fighter(p) && !p.temporary && pilot.squadron === q.id && pilot.model === p.model &&
        pilot.available <= ord(s) && pilotReady(s, pilot.id), '§40.1 Pilot unqualified or unavailable')
      p.pilot = pilot.rating
    }
    capable(p, f)
    checkTheater(s, p, f, d.targetDelta)
    p.flight = f
  }
  if (transport(d.mission)) load(s, group, d)
}

function launch(p: Plane) {
  p.flight!.status = 'flying'
  if (p.flight!.mission === 'recon' || transport(p.flight!.mission)) p.loaded = false
  p.fueled = p.refitted = p.tankReady = false
  p.flown = true
}
export function scrambleGroup(s: Game, side: Side, key: string, target: string, length: number) {
  const q = squad(s, side, key)
  const group = members(s, q).filter(p => p.flight?.mission === 'scramble' && p.flight.status === 'assigned')
  check(group.length && !badWeather(s, target), '§40.3 No scramble or invalid target weather')
  const night = group[0].flight!.night
  check(flying(s).some(x => x.side !== side && x.flight!.target === target && x.flight!.night === night &&
    x.flight!.mission !== 'scramble'), '§40.32 No opposite mission to intercept')
  for (const p of group) {
    const origin = state(s).bases[p.base]
    check(length >= (mapDistance(origin.hex, target) ?? 0), '§37.12 Route shorter than map distance')
    check(length <= 15 && length <= (p.flight!.tanks ? p.extendedRange! : p.range), '§37.21 Out of range')
  }
  return group
}
function mayAbort(s: Game, p: Plane, withdrawing: Plane[]) {
  const f = p.flight!
  check(!f.engaged && !f.screening && f.mission !== 'capO' && f.mission !== 'scramble', '§§39.31,40.26 Flight committed to combat')
  const patrols = flying(s).filter(x => x.flight!.target === f.target && x.flight!.night === f.night && cap(x.flight!.mission))
  const hostile = patrols.filter(x => x.side !== p.side)
  if (!hostile.length) return
  const fastest = Math.max(...hostile.map(effectiveManeuver))
  if (fighter(p)) check(effectiveManeuver(p) >= fastest - 10, '§39.35 Enemy CAP too fast')
  else if (effectiveManeuver(p) <= fastest) {
    const screen = patrols.filter(x => x.side === p.side && !withdrawing.includes(x))
    const needed = Math.ceil(hostile.length / 4)
    check(screen.length >= needed, '§39.37 Insufficient fighter screen')
    for (const x of screen.slice(0, needed)) x.flight!.screening = true
  }
}
const missions = [
  order('air.designate', 'airDesignation', 'both', '33 II,39.16',
    z.strictObject({ squadrons: list, role: z.enum(['support', 'strategic']) }),
    (s, actor, d) => {
      for (const key of d.squadrons) squad(s, actor, key).role = d.role
    }, airGame),
  order('air.assign', ['strategicAssignment', 'convoyLanes', 'airAssignment'], 'both', '37,39,41,42', assignment, assign, airGame),
  order('air.scramble', 'airDeployment', 'both', '40.3,40.4,40.91',
    z.strictObject({ squadron: id, target: hex, distance: distance.max(15), die, clearRoute: z.literal(true) }),
    (s, side, d) => {
      const group = scrambleGroup(s,side,d.squadron,d.target,d.distance)
      const night = group[0].flight!.night
      const threshold = scrambleChart.rows.find(r => d.distance <= r.distance.to)!.scramble
      const success = d.die + (night ? 2 : 0) <= threshold
      for (const p of group) {
        launch(p)
        p.flight!.distance = d.distance
        p.flight!.target = d.target
        if (!success) p.flight!.status = 'aborted'
      }
    }, airGame),
  order('air.abort', ['maltaRaid', 'convoyBattle', 'airCombat', 'suppression', 'flak', 'airMission'], 'both', '39.3',
    z.strictObject({ planes: list }), (s, side, d) => {
      check(!s.registers.aircombat.engagement, '§45 Resolve the current engagement first')
      const group = airframes(s, side, d.planes)
      const active = flying(s)
      for (const p of group) {
        check(active.includes(p), '§39.31 No active flight')
        mayAbort(s, p, group)
      }
      for (const p of group) p.flight!.status = 'aborted'
    }, airGame),
  order('air.threat', ['reaction', 'trucks', 'reorganization'], 'both', '37.31–35,39.11',
    z.strictObject({ base: id, adjacent: z.boolean(), escape: z.array(z.strictObject({
      plane: id, destination: id, distance, die,
    })).default([]) }), (s, side, d) => {
      const b = base(s, side, d.base)
      if (d.adjacent) check(s.phase === 'reaction' && s.phasing !== side && !b.adjacent, '§37.35 Emergency flight is an immediate reaction')
      else check(!d.escape.length, '§37.31 No threat')
      check(!b.majorCity && b.region === 'map', '§37.31 erratum Major cities and off-map fields are immune')
      if (d.adjacent) {
        const mover = s.registers.movement.trigger?.mover
        check(!mover || (mapDistance(s.units[mover].hex, b.hex) ?? 1) === 1, '§37.31 Airfield not threatened by current move')
        state(s).threats = state(s).threats.filter(x => x !== b.id)
      } else check(!adjacentEnemy(s, b), '§39.11 Enemy still adjacent')
      b.adjacent = d.adjacent
      const attempted = new Set<string>()
      for (const e of d.escape) {
        const p = owned(state(s).planes, e.plane, side)
        const dest = base(s, side, e.destination)
        check(!attempted.has(p.id) && p.base === b.id && available(s, p) && p.fueled && e.distance <= transferRange(p),
          '§37.32 Requires a fueled aircraft at the threatened field')
        check(e.distance >= (mapDistance(b.hex, dest.hex) ?? 0), '§37.34 Escape route shorter than map distance')
        check(dest.id !== b.id && !storm(s, b) && !storm(s, dest) && (p.kind === 'boat') === water(dest.kind), '§37.34 Illegal transfer')
        attempted.add(p.id)
        if (e.die <= (fighter(p) ? 3 : 2)) {
          allocate(s, dest, p.squadron, 'landings')
          p.fueled = p.refitted = p.loaded = p.tankReady = false
          p.flown = true
          p.base = dest.id
        }
      }
    }, airGame),
]

// A cargo manifest is attached to the individual aircraft, so partial losses
// have a well-defined effect before the surviving transports land.
function discardCargo(s: Game, p: Plane) {
  const c = p.flight?.cargo
  if (c && 'lot' in c) {
    const lot = s.registers.forces.lots[c.lot]
    if (lot) {
      const left = planes(s).reduce((total, other) => {
        const load = other.flight?.cargo
        return other !== p && load && 'lot' in load && load.lot === c.lot ? total + load.quantity : total
      }, 0)
      lot.quantity = Math.min(lot.quantity, Math.floor(left))
      if (!lot.quantity) delete s.registers.forces.lots[c.lot]
    }
  }
  if (c && 'unit' in c) {
    const u = s.units[c.unit]
    // A fractional transport rating requires several planes to carry one TOE point.
    // Retain only complete points among the remaining manifests.
    const left = planes(s).reduce((total, other) => {
      const load = other.flight?.cargo
      return other !== p && load && 'unit' in load && load.unit === u.id ? total + load.toe : total
    }, 0)
    if (u.status === 'active' && u.toe > Math.floor(left)) lose(u, u.toe - Math.floor(left))
  }
  if (p.flight) p.flight.cargo = null
}
/** A zero-rated fighter pilot needs an identity only on first success.
 * A plane merely shot down might still get home. Membership of pending is
 * private to the host until the fate of that airframe is resolved. */
function claimKill(s: Game, shooter: Plane, victim: Plane) {
  const book = s.world?.earnedAces
  if (!book || !shooter.flight || shooter.temporary || !fighter(shooter) || shooter.side === victim.side) return
  if (!shooter.flight.pilotId) {
    const id = 'pilot:earned:' + shooter.side + ':' + ++book.sequence[shooter.side]
    shooter.flight.pilotId = id
    state(s).pilots[id] = {
      id, side: shooter.side, squadron: shooter.squadron, model: shooter.model, rating: 0, kills: 0, available: 0,
    }
  }
  book.pending[victim.id] = shooter.flight.pilotId
}
function confirmKill(s: Game, victim: Plane) {
  const book = s.world?.earnedAces
  if (!book || !Object.hasOwn(book.pending, victim.id)) return
  const pilot = state(s).pilots[book.pending[victim.id]]
  delete book.pending[victim.id]
  if (pilot) {
    pilot.kills = (pilot.kills ?? 0) + 1
    pilot.rating = Math.floor(pilot.kills / 5)
  }
}
export function destroyPlane(s: Game, p: Plane) {
  confirmKill(s, p)
  discardCargo(s, p)
  if (p.flight) p.flight.status = 'aborted'
  delete editPlanes(s)[p.id]
}
export function strafePlane(s: Game, p: Plane) {
  check(grounded(p), '§40.63 Select a grounded plane')
  p.damage = 'strafed'
  p.flight = null
}
function markLost(s: Game, p: Plane) {
  if (!fighter(p)) destroyPlane(s, p)
  else {
    discardCargo(s, p)
    p.damage = 'shot'
    if (p.flight) p.flight.status = 'aborted'
  }
}
export function shootDown(s: Game, p: Plane, shooter?: Plane) {
  if (shooter) claimKill(s, shooter, p)
  if (p.side === 'axis' && p.flight?.theater === 'malta') {
    p.damage = 'raid'
    p.flight.status = 'aborted'
  } else markLost(s, p)
}

export function deliver(s: Game, p: Plane) {
  const f = p.flight!
  const c = f.cargo
  const drop = f.mission === 'drop'
  if (f.destination) allocate(s, base(s, p.side, f.destination), p.squadron, 'landings')
  if (c && 'unit' in c) {
    const u = s.units[c.unit]
    if (u.status === 'active' && !u.airLift) {
      u.hex = f.target
      if (drop) {
        u.airLift = 'dropped'
        spend(u, 5)
        if (isCommando(s, u) === 'sas') recordLanding(s, u)
        state(s).drops[u.id] = ord(s)
      } else {
        u.cp = u.cpa
        u.airLift = 'landed'
      }
    }
  } else if (c && 'lot' in c) {
    const lot = s.registers.forces.lots[c.lot]
    if (lot) {
      lot.hex = f.target
      lot.cp = 100
    }
  } else if (c) {
    if (c.amount && c.newSite && !s.depots[c.destination]) {
      const site = drop && !airSite(s,f.target) && !airSite(s,f.target,true) ? 'loose' : siteAt(s,f.target)
      addDepot(s, {id:c.destination, kind:'dump', hex:f.target, side:p.side, stock:emptyStock()}, site)
    }
    if (c.amount && drop) deposit(s, owned(s.depots, c.destination, p.side), c.resource, c.amount)
    else if (c.amount) state(s).delivered.push({ ...c, side: p.side, hex: f.target })
  }
  f.cargo = null
  f.status = 'complete'
}
function finishLifts(s: Game) {
  const active = flying(s).filter(p => transport(p.flight!.mission) || p.flight!.mission === 'transfer')
  const recalled = new Set<string>()
  const unavailable = new Set<string>()
  const occupiedDrops = new Map<string, Side>()
  active.sort((a,b) => Number(b.side === s.first) - Number(a.side === s.first))
  // Reserve the destination for each surviving transport squadron. A late airfield
  // hit can close the runway even after an engagement precluded voluntary abort.
  for (const p of active) {
    const f = p.flight!
    if (f.mission === 'drop') {
      const prior = occupiedDrops.get(f.target)
      if (prior && prior !== p.side) recalled.add(f.id)
      else if (f.cargo) occupiedDrops.set(f.target,p.side)
    }
    if (f.mission !== 'transport') continue
    const dest = state(s).bases[f.destination!]
    if (!canLand(s, p, dest) || (!s.logistics && !f.cargo)) {
      unavailable.add(p.id)
      if (f.cargo && !('resource' in f.cargo)) recalled.add(f.id)
    } else allocate(s, dest, p.squadron, 'landings')
  }
  for (const p of planes(s)) {
    const c = p.flight?.cargo
    if (c && !('resource' in c) && p.flight!.status === 'aborted') recalled.add(p.flight!.id)
  }
  for (const p of active) {
    const f = p.flight!
    if (unavailable.has(p.id) || recalled.has(f.id)) f.status = 'aborted'
  }
  // Split a four-ton ammunition point across small transports when necessary.
  // Only whole points reaching the same destination actually enter its stock.
  const fractions = new Map<string,number>()
  for (const p of planes(s)) {
    const f = p.flight
    const c = f?.cargo
    if (!f || !c || !('resource' in c)) continue
    const key = f.status + ':' + f.id
    const qty = c.amount + (fractions.get(key) ?? 0)
    c.amount = Math.floor(qty)
    fractions.set(key, qty - c.amount)
  }
  for (const p of active) {
    const f = p.flight!
    if (f.status === 'aborted') continue
    if (f.mission === 'transfer') f.status = 'complete'
    else deliver(s, p)
  }
}

function role(s: Game) {
  return s.phase === 'strategicReturn' || s.phase === 'strategicMaintenance' ? 'strategic' : 'support'
}
export function returning(s: Game, p: Plane) {
  return p.flight && inPlay(p) && (p.flight.theater === 'support') === (role(s) === 'support')
}
export function home(s: Game, p: Plane) {
  const f = p.flight!
  return state(s).bases[f.oneWay && f.status === 'complete' ? f.destination! : p.base]
}
export function canLand(s: Game, p: Plane, b: AirBase) {
  const f = p.flight!
  if (b.id === home(s, p).id) {
    const oneWay = f.oneWay && f.status === 'complete'
    const tanks = f.tanks && !f.jettisoned
    const range = oneWay ? transferRange(p, tanks) : tanks ? p.extendedRange! : p.range
    if (f.distance > range) return false
  }
  return b.side === p.side && (p.kind === 'boat') === water(b.kind) && room(s, b, p.squadron, 'landings') &&
    (f.theater !== 'support' || !storm(s, b))
}
function finishFlight(s: Game, p: Plane) {
  const f = p.flight!
  // Aborted supply cargo comes back unless the aircraft was lost.
  if (f.cargo && 'resource' in f.cargo) {
    const d = s.depots[f.cargo.source]
    if (d?.side === p.side) deposit(s, d, f.cargo.resource, Math.min(f.cargo.amount, dumpRoom(s,d,f.cargo.resource)))
  }
  p.loaded = false
  if (f.engaged || ['suppression', 'strafing', 'dual'].includes(f.mission)) p.armed = false
  p.pilot = 0
  p.flight = null
}
function land(s: Game, p: Plane, b: AirBase) {
  check(canLand(s, p, b), '§37.23 No room at destination. Resolve diversion or crash before returning')
  allocate(s, b, p.squadron, 'landings')
  p.base = b.id
  finishFlight(s, p)
}
function pilotFate(s: Game, p: Plane, survives: boolean) {
  const pilot = p.flight?.pilotId
  if (!pilot) return
  if (survives) state(s).pilots[pilot].available = ord(s) + 3
  else delete state(s).pilots[pilot]
}

const recovery = [
  order('air.return', ['airReturn', 'strategicReturn'], 'both', '37.23,42.13',
    z.strictObject({ planes: list, alternate: id.optional(), distance: distance.optional() }), (s, side, d) => {
      check(!s.registers.aircombat.engagement, '§45 Resolve the current engagement first')
      for (const p of airframes(s, side, d.planes)) {
        check(returning(s, p), '§37.23 Aircraft not returning in this phase')
        const original = home(s, p)
        if (!d.alternate) land(s, p, original)
        else {
          check(!canLand(s, p, original), '§37.23 Must return to assigned destination if possible')
          const f = p.flight!
          const radius = f.tanks && !f.jettisoned ? p.extendedRange! : p.range
          const range = f.oneWay ? transferRange(p, f.tanks && !f.jettisoned) - f.distance : radius
          const dest = base(s, side, d.alternate)
          check(d.distance !== undefined && d.distance <= range && d.distance >= (mapDistance(f.target, dest.hex) ?? 0),
            '§§37.21,45.7 Alternate landing beyond range or shorter than map distance')
          land(s, p, dest)
        }
      }
    }, airGame),
  order('air.crash', ['airReturn', 'strategicReturn'], 'both', '37.23',
    z.strictObject({ plane: id, noAlternative: z.literal(true), die, pilotDie: die.optional(), nearest: id.optional() }),
    (s, side, d) => {
      const p = owned(state(s).planes, d.plane, side)
      check(!s.registers.aircombat.engagement, '§45 Resolve the current engagement first')
      check(returning(s, p) && !canLand(s, p, home(s, p)), '§37.23 Normal landing available or aircraft not in flight')
      if (d.die <= 3) {
        if (d.nearest) p.base = base(s, side, d.nearest).id
        if (p.flight?.pilotId) state(s).pilots[p.flight.pilotId].available = ord(s) + 2
        p.available = ord(s) + 2
        p.damage = 'crashed'
        finishFlight(s, p)
      } else {
        check(!p.flight?.pilotId || d.pilotDie, '§37.23 Roll for pilot survival')
        pilotFate(s, p, (d.pilotDie ?? 6) <= 2)
        destroyPlane(s, p)
      }
    }, airGame),
]

function provider(s: Game, side: Side, key: string, group: Plane[], recovery = false) {
  const q = squad(s, side, key)
  const normal = base(s, side, q.base)
  const b = normal.region === 'malta' ? base(s, side, group[0].base) : normal
  check(normal.region !== 'malta' || b.region === 'malta', '§44.14 Malta servicing stays on Malta')
  const counter = b.region === 'map' || s.units[q.id]?.kind === 'sgsu' ? unit(s, q.id, side) : null
  const ground = b.region === 'map' ? counter : null
  if (counter) check(counter.hex === b.hex && (!ground || supplied(s, ground)), '§35.14 Supply and position the SGSU first')
  if (ground && s.world && !s.logistics) check(availableStock(s, ground, 'fuel') || availableStock(s, ground, 'ammo'),
    '§47.13 R-173 SGSU needs an accessible source')
  const permitted = role(s)
  check(group.every(p => p.base === b.id && (recovery || state(s).squadrons[p.squadron].role === permitted)),
    '§38.24 Service only this phase’s planes at their current base')
  if (b.region === 'map') check(!ground?.work, '§35.16 SGSU already engaged')
  allocate(s, b, q.id, 'providers')
  return { q, ground, attempts: state(s).attempts[key] ??= { fuel: [], guns: [], bombs: [], refit: [] } }
}
function pay(s: Game, u: Unit | null, resource: Supply, amount: number, source?: string) {
  if (u && (s.logistics || resource !== 'stores')) draw(s, u, resource, amount, source)
}
function refit(s: Game, q: Squadron, group: Plane[], result?: number, individual?: [number, number][]) {
  const p = group[0]
  const foreign = p.squadron !== q.id
  check(group.every(x => x.nation === p.nation && x.squadron === p.squadron), '§38.34 Roll separately for each squadron')
  check(Boolean(result) !== Boolean(individual), '§38.34 Supply one die or individual pairs')
  if (individual) {
    check(individual.length === group.length, '§38.39 One pair per plane')
    const limit = { cw: 8, german: 7, italian: 6 }[p.nation] - (foreign ? 2 : 0)
    individual.forEach(([a, b], i) => { group[i].refitted = a + b <= limit })
  } else {
    const roll = result! + { cw: 0, german: 1, italian: 2 }[p.nation] + Number(foreign)
    const percent = refitChart.by_squadron.find(r => roll <= r.die.to)!.percent_refitted
    for (const x of group.slice(0, Math.ceil(group.length * percent / 100))) x.refitted = true
  }
}
const services = [
  order('air.maintain', ['airMaintenance', 'strategicMaintenance'], 'both', '35.14,38,47.2',
    z.strictObject({ provider: id, planes: list, service: z.enum(['fuel', 'guns', 'bombs', 'refit']),
      source: id.optional(), tanks: flag, die: die.optional(), individual: z.array(z.tuple([die, die])).optional() }),
    (s, side, d) => {
      const group = airframes(s, side, d.planes)
      const {q, ground, attempts} = provider(s, side, d.provider, group)
      const assigned = group[0].squadron
      const log = attempts[d.service]
      const touched = Object.values(state(s).attempts).flatMap(a => a[d.service])
      check(log.length + group.length <= limit(s, q).total && group.every(p => grounded(p) && !p.flight &&
        p.available <= ord(s) && p.squadron === assigned && !touched.includes(p.id)), '§38 Service unavailable, duplicate or over capacity')
      check(d.service === 'refit' || (!d.die && !d.individual), '§38 Only refit requires dice')
      check(!d.tanks || (d.service === 'fuel' && group.every(p => p.extendedRange)), '§38.26 Extended fuel requires tank capability')
      const prior = (service: Service) => Object.values(state(s).attempts)
        .some(a => a[service].some(k => state(s).planes[k]?.squadron === assigned))
      switch (d.service) {
        case 'refit':
          check(!prior('refit') && group.every(p => !p.refitted), '§38.34 One refit roll per squadron')
          pay(s, ground, 'stores', 1, d.source)
          refit(s, q, group, d.die, d.individual)
          break
        case 'fuel': {
          check(group.every(p => !p.fueled), '§38.25 Already fueled')
          const price = s.logistics ? group.reduce((sum, p) => sum + (d.tanks ? p.extendedFuelRate ?? p.fuelRate : p.fuelRate), 0) :
            prior('fuel') ? 0 : fighter(group[0]) ? 1 : side === 'axis' ? 2 : 3
          pay(s, ground, 'fuel', price, d.source)
          for (const p of group) {
            p.fueled = true
            p.tankReady = !!p.extendedRange && (d.tanks || !s.logistics || !p.extendedFuelRate || p.extendedFuelRate <= p.fuelRate)
          }
          break
        }
        case 'guns':
        case 'bombs': {
          const guns = d.service === 'guns'
          check(group.every(p => guns ? !p.armed : ordnance(p) && !p.loaded), '§38.4 Already armed or cannot load bombs')
          const price = s.logistics ? (guns ? Number(!prior('guns')) : group.length) :
            Number(!fighter(group[0]) && !prior('guns') && !prior('bombs'))
          pay(s, ground, 'ammo', price, d.source)
          for (const p of group) {
            if (guns) p.armed = true
            else p.loaded = true
          }
          break
        }
      }
      log.push(...d.planes)
    }, airGame),
  order('air.repair', ['airMaintenance', 'strategicMaintenance'], 'both', '45.6',
    z.strictObject({ plane: id, provider: id, die, source: id.optional(), discard: flag }),
    (s, side, d) => {
      const p = owned(state(s).planes, d.plane, side)
      check(p.damage === 'shot' || p.damage === 'strafed', '§45.6 Requires a lost fighter or strafed plane')
      if (p.damage === 'shot') pilotFate(s, p, d.die <= 2)
      if (d.discard || d.die > (p.damage === 'shot' ? 1 : 2)) {
        destroyPlane(s, p)
        return
      }
      const { ground } = provider(s, side, d.provider, [p], true)
      if (s.logistics) pay(s, ground, 'fuel', 1, d.source)
      pay(s, ground, 'stores', 1, d.source)
      if (s.world?.earnedAces) delete s.world.earnedAces.pending[p.id]
      p.flight = p.damage = null
      p.armed = p.loaded = p.refitted = p.fueled = p.tankReady = false
      p.pilot = 0
      p.available = ord(s) + 3
    }, airGame),
]

function clearOperations(s: Game) {
  for (const b of fields(s)) {
    b.departures = []
    b.landings = []
    b.providers = []
  }
  state(s).attempts = {}
}

// §38.37, not the §38.38 refit chart. Interleave squadrons and round up per hex.
function weatherDamage(s: Game) {
  const exposed = planes(s).filter(p => {
    const b = state(s).bases[p.base]
    return grounded(p) && p.refitted && storm(s, b) &&
      (b.region === 'offmap' ? s.weather.E : weatherAt(s, b.hex)) === 'sand'
  })
  for (const h of new Set(exposed.map(p => state(s).bases[p.base].hex))) {
    const group = exposed.filter(p => state(s).bases[p.base].hex === h)
    const slots = new Map<string, number>()
    const ranked = group.map(p => {
      const rank = slots.get(p.squadron) ?? 0
      slots.set(p.squadron, rank + 1)
      return { p, rank }
    })
    ranked.sort((a, b) => a.rank - b.rank)
    for (const { p } of ranked.slice(0, Math.ceil(group.length / 5))) p.refitted = false
  }
}
function provisionMalta(s: Game) {
  for (const p of planes(s)) {
    if (grounded(p) && p.available <= ord(s) && state(s).bases[p.base].region === 'malta') {
      p.fueled = p.armed = true
      p.loaded = ordnance(p)
      p.tankReady = !!p.extendedRange
    }
  }
}
function enter(s: Game) {
  if (!s.air) return
  const a = state(s)
  syncSquadrons(s)
  switch (s.phase) {
    case 'airDesignation':
    case 'declaration':
      clearOperations(s)
      for (const p of planes(s)) {
        if (p.damage === 'crashed' && p.available <= ord(s)) p.damage = null
      }
      provisionMalta(s)
      if (s.phase === 'declaration') {
        a.deployment = Object.fromEntries(rosterValues(s.units).map(u => [u.id, u.hex]))
        a.replacements = Object.fromEntries(Object.values(s.registers.forces.lots)
          .filter(l => l.state === 'landed' && l.ready && l.kind === 'infantry').map(l => [l.id,l.hex]))
        a.freight = s.logistics ? structuredClone(s.depots) : {}
      }
      break
    case 'construction':
      for (const b of fields(s)) if (b.region === 'map') {
        const updated = airSite(s, b.hex, water(b.kind))
        if (updated) b.kind = updated.kind
      }
      break
    case 'distribution':
      // §42.35. The aircraft unloaded in the previous OpStage. Goods lost if the dump is gone.
      for (const c of a.delivered) {
        const dest = s.depots[c.destination]
        if (dest?.kind === 'dump' && dest.side === c.side && dest.hex === c.hex) {
          deposit(s, dest, c.resource, Math.min(c.amount, dumpRoom(s, dest, c.resource)))
        }
      }
      a.delivered = []
      break
    case 'airDeployment':
    case 'maltaRaid':
    case 'convoyRecon':
    case 'convoyBattle': {
      const departures = planes(s).filter(p => p.flight?.status === 'assigned' &&
        p.flight.theater === theater(s) && p.flight.mission !== 'scramble')
      const bombed = new Set(departures.filter(p => bombing(p.flight!.mission) && !p.flight!.night)
        .map(p => p.flight!.target))
      for (const p of departures) {
        launch(p)
        // Recon is always by day. An opposing daylight raid sends the scout home.
        const f = p.flight!
        if (f.mission === 'recon' && bombed.has(f.target)) f.status = 'aborted'
      }
      break
    }
    case 'convoySchedule':
      if (a.commitment || planes(s).some(p => p.damage === 'raid')) reconcileRaid(s)
      break
    case 'strategicReturn':
      clearOperations(s)
      break
  }
}

function leave(s: Game) {
  if (!s.air) return
  const a = state(s)
  if (s.phase === 'movement' || s.phase === 'assault' || s.phase === 'retreat') checkOccupation(s)
  syncSquadrons(s)
  switch (s.phase) {
    case 'movement':
      check(!a.threats.length, '§37.35 Open a reaction window for emergency flight')
      break
    case 'reaction':
      for (const key of a.threats) a.bases[key].adjacent = true
      a.threats = []
      break
    case 'stormLocation':
      weatherDamage(s)
      break
    case 'airDeployment':
      for (const p of planes(s)) if (p.flight?.mission === 'scramble' && p.flight.status === 'assigned') {
        p.flight = null
        p.pilot = 0
      }
      break
    case 'airMission':
      finishLifts(s)
      break
    case 'airReturn':
    case 'strategicReturn':
      for (const p of planes(s)) if (returning(s, p)) land(s, p, home(s, p))
      provisionMalta(s)
      break
    case 'airMaintenance':
    case 'strategicMaintenance':
      for (const p of planes(s)) if (p.damage === 'strafed' || p.damage === 'shot') {
        // Declining recovery loses the plane, but may never bypass a named pilot's survival roll.
        check(!p.flight?.pilotId, '§45.66 Resolve pilot survival with air.repair for ' + p.id)
        destroyPlane(s, p)
      }
      break
    case 'stageEnd':
      for (const p of planes(s)) if (!p.flight) p.flown = false
      break
    case 'turnEnd':
      a.repairedBases = []
      a.repairRoll = false
      a.commitment = null
      for (const q of units(s)) q.role = 'support'
      for (const p of planes(s)) p.flown = false
      break
  }
}

export const air: RulePack = {
  orders: [...setup, ...management, ...malta, ...missions, ...recovery, ...services],
  initial: () => ({ air: {
    bases: {}, squadrons: {}, planes: {}, pilots: {}, attempts: {}, drops: {}, delivered: [], threats: [], captured: {}, freight: {}, replacements: {},
    repairedBases: [], repairRoll: false, maltaUses: [0,0,0,0], commitment: null, suez: {month: -1, active: 0}, deployment: {},
  } }),
  enter, leave, afterOrder: afterGroundAction,
}
