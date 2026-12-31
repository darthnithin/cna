import { editUnits, rosterValues } from '../rosters.ts'
import { z } from 'zod'
import {
  emptyStock, organization, phases, supplies, type Depot, type Game, type Side, type Stock, type Supply, type Unit,
} from '../model.ts'
import { check, count, die, hex, id, order, positive, unit, weatherAt, type RulePack } from '../rules.ts'
import { effectiveCPA, lose, makeUnit, spend } from '../units.ts'
import { deliver, flying } from './air.ts'
import { canTravel, immobilize, travel } from './breakdown.ts'
import { generalEngineer, mineAt, railAt, revealMine, terrainAt } from './engineering.ts'
import { canDepart, formation, formationRoot, stacking } from './forces.ts'
import { checkStack, cost, distance, enterMap, offMapDistance, routeStepSchema, satisfy } from './movement.ts'
import { surrenderUnit } from './prisoners.ts'
import { canWaterMove, requireWater } from './rations.ts'
import { canFuelMove, checkStack as supplyStack, deposit, drawAt, evaporation, fuelMove, isLoose, normalize, unlimitedBase } from './supply.ts'

// §§53.1, 54.2. A group is a homogeneous lot of truck points, on a single duty.
// Unit.stock is the vehicle's own reserve. Cargo is a separate manifest.
const types = ['light', 'medium', 'heavy'] as const
type TruckType = typeof types[number]
type Origin = 'cw' | 'german' | 'italian'
const capacity = {
  light:  { infantry: 0.5, guns: 0, aa: 1, fuel: 50,  ammo: 2, stores: 6,  water: 40  },
  medium: { infantry: 1,   guns: 1, aa: 2, fuel: 120, ammo: 4, stores: 15, water: 100 },
  heavy:  { infantry: 2,   guns: 1, aa: 4, fuel: 250, ammo: 8, stores: 30, water: 200 },
}
type Mount = 'infantry' | 'guns' | 'aa'
type Duty = 'convoy' | 'cargo' | 'supply' | Mount
type Truck = {
  type: TruckType
  origin: Origin
  duty: Duty
  host: string | null
  cargo: Stock
  // §53.25. Tightest outstanding CP limit on each onboard commodity.
  remaining: Partial<Stock>
  moved: number
  handledInBox: boolean
}
type Batch = { depot: string, resource: Supply, amount: number, remaining: number }
type Stranded = { truck: string, side: Side, hex: string, cargo: Stock, remaining: Partial<Stock>, eligible: string[] }
type Transport = {
  trucks: Record<string, Truck>
  byHost: Record<string, string[]>
  lastConvoy: { truck: string, group?: string[], replacements: 'none' | 'some' | 'all' } | null
  routes: Record<string, string>
  mounts: Record<string, { cpa: number, fuelRate: number }>
  stranded: Stranded[]
  abandoned: Record<string, number>
  batches: Batch[]
  // A force starting an OpStage off the rails may not move onto a train for free.
  starts: Record<string, string> | null
  rail: Record<Side, { east: boolean, west: boolean }>
  axisTrack: string[]
  railStocks: { hexes: string[], lots: number }[]
  rollingStock: number
  activated: number
  carried: Record<string, 'movement' | 'trucks' | 'rail' | 'sea' | 'air'>
  airlift: Side[]
}
declare module '../model.ts' {
  interface Registers { transport: Transport }
}

function emptyRail() {
  return { cw: { east: false, west: false }, axis: { east: false, west: false } }
}
function initial(): Transport {
  return {
    trucks: {}, byHost: {}, mounts: {}, lastConvoy: null, routes: {}, stranded: [], abandoned: {}, batches: [], starts: null, rail: emptyRail(),
    axisTrack: [], railStocks: [], rollingStock: 0, activated: 0, carried: {}, airlift: [],
  }
}
function newTruck(type: TruckType, origin: Origin): Truck {
  return { type, origin, duty: 'convoy', host: null, cargo: emptyStock(), remaining: {}, moved: 0, handledInBox: false }
}
function basic(type: TruckType) { return type === 'light' ? 25 : 20 }
function extended(type: TruckType) { return type === 'light' ? 40 : 30 }
/** §§26.21–25. Rate terrain and mine entry against the basic allowance.
 * The extended convoy limit governs total expenditure afterwards (§53.22). */
export function convoyProfile(s: Game, u: Unit): Unit {
  return s.phase === 'trucks' && s.registers.transport.trucks[u.id]?.duty === 'convoy'
    ? { ...u, cpa: basic(truckType(s, u)) } : u
}
function isMounted(duty: Duty): duty is Mount {
  return duty === 'infantry' || duty === 'guns' || duty === 'aa'
}
function hasCargo(t: { cargo: Stock }) { return supplies.some(r => t.cargo[r] > 0) }
function inBox(location: string) { return ['Tripoli', 'Tripolitania', 'Gabes', 'Tunis'].includes(location) }
function roadSpace(points: number) { return Math.ceil(points / 5) / 2 }
function truck(s: Game, u: Unit) {
  check(u.kind === 'truck' && u.status === 'active', '§53 Requires a working truck group')
  // A truck registered via unit.add without a type is a medium convoy.
  const reg = s.registers.transport
  if (!reg.trucks[u.id]) {
    u.cpa = 30
    u.stacking = roadSpace(u.toe)
    u.fuelRate = 1
    u.motorized = true
    reg.trucks[u.id] = newTruck('medium', truckOrigin(s, u))
  }
  return reg.trucks[u.id]
}

export function addTrucks(s: Game, side: Side, key: string, location: string, type: TruckType, quantity: number,
  origin: Origin = side === 'cw' ? 'cw' : 'german') {
  check(!Object.hasOwn(s.units, key), 'Truck ID already in use')
  check(s.logistics || type === 'medium', '§32.51 Motorization points use the medium truck profile')
  const u = makeUnit(side, { id: key, kind: 'truck', hex: location, toe: quantity,
    cpa: extended(type), fuelRate: 1, stacking: roadSpace(quantity), italian: side === 'axis' && origin === 'italian' })
  check(u.id === key && u.hex === location, 'Use trimmed truck ID and location')
  editUnits(s)[key] = u
  s.registers.transport.trucks[key] = newTruck(type, origin)
}
export function truckOrigin(s: Game, u: Unit): Origin {
  return s.registers.transport.trucks[u.id]?.origin ?? (u.side === 'cw' ? 'cw' : u.italian ? 'italian' : 'german')
}
export function truckType(s: Game, u: Unit): TruckType {
  return s.registers.transport.trucks[u.id]?.type ?? 'medium'
}
export function isLightTruck(s: Game, u: Unit) { return truckType(s, u) === 'light' }
export function firstLine(s: Game, u: Unit) {
  const t = s.registers.transport.trucks[u.id]
  return !!t && t.host !== null && t.duty !== 'supply'
}
function unlinkTruck(s: Game, key: string, t: Truck) {
  if (!t.host || t.duty === 'supply') return
  const index = s.registers.transport.byHost
  const groups = index[t.host]
  if (!groups) return
  const i = groups.indexOf(key)
  if (i >= 0) groups.splice(i, 1)
  if (!groups.length) delete index[t.host]
}
function indexTruck(s: Game, key: string, t: Truck) {
  if (t.host && t.duty !== 'supply') (s.registers.transport.byHost[t.host] ??= []).push(key)
}
export function attachedTrucks(s: Game, u: Unit): Unit[] {
  const reg = s.registers.transport
  const trucks: Unit[] = []
  const ids = reg.byHost[u.id]
  if (ids) for (const key of ids) {
    const v = s.units[key]
    if (v?.status === 'active' && v.side === u.side && reg.trucks[key].host === u.id) trucks.push(v)
  }
  return trucks
}
// §8.96. Only links to physically attached, active superiors transfer
// ownership. Walking the short chain avoids enumerating an entire division
// and its subordinate tree on every ammunition, water or fuel draw.
export function firstLineStock(s: Game, u: Unit, resource?: Supply, candidates?: readonly string[]): Stock[] {
  const trucks = s.registers.transport.trucks
  const t = trucks[u.id]
  if (u.kind === 'truck' && t?.duty === 'convoy' && resource === 'fuel') return [t.cargo]
  if (!s.logistics && (resource === 'stores' || resource === 'water')) return []
  const host = t?.host && t.duty !== 'supply' ? s.units[t.host] : u
  if (!host || host.hex !== u.hex) return []
  const owner = formationRoot(s, host)
  const stocks: Stock[] = []
  for (const key of candidates ?? Object.keys(trucks)) {
    const group = trucks[key]
    if (group.duty !== 'cargo' || !group.host || (resource && !group.cargo[resource])) continue
    const v = s.units[key]
    if (v?.hex !== u.hex || v.side !== u.side || v.status !== 'active') continue
    const parent = s.units[group.host]
    if (parent?.status === 'active' && formationRoot(s, parent).id === owner.id) stocks.push(group.cargo)
  }
  return stocks
}
export function forfeitCargo(s: Game, u: Unit): Stock {
  const t = s.registers.transport.trucks[u.id]
  if (!t) return emptyStock()
  const cargo = t.cargo
  unlinkTruck(s, u.id, t)
  t.cargo = emptyStock()
  t.remaining = {}
  t.duty = 'convoy'
  t.host = null
  return cargo
}

function ownDepot(s: Game, owner: Side, key: string) {
  const d = s.depots[key]
  check(d && d.side === owner, 'Supply counter must be friendly')
  return d
}
function loadSize(s: Game, host: Unit) {
  return host.toe + (host.kind === 'infantry' ? s.registers.forces.guns[host.id]?.quantity ?? 0 : 0)
}
function mountCapacity(type: TruckType, duty: Mount) {
  // §6.17 and R-123 distinguish a sited AA unit from replacement AA cargo.
  return capacity[type][duty === 'aa' ? 'guns' : duty]
}
function seats(s: Game, host: Unit, loss?: { truck: Unit, quantity: number }) {
  return attachedTrucks(s, host).reduce((n, u) => {
    const t = truck(s, u)
    if (!isMounted(t.duty)) return n
    return n + (u.toe - (loss?.truck === u ? loss.quantity : 0)) * mountCapacity(t.type, t.duty)
  }, 0)
}

// §§21.43–45. First-line spares have been with the parent throughout the
// move. Keep the unit mounted only if they can cover its entire shortfall.
function replaceCarriers(s: Game, host: Unit, duty: Mount, shortfall: number) {
  const spares = attachedTrucks(s, host).flatMap(u => {
    const t = truck(s, u)
    const available = u.toe * mountCapacity(t.type, duty)
    return t.duty === 'cargo' && !hasCargo(t) && u.hex === host.hex && available > 0 ? [{ u, available }] : []
  }).sort((a, b) => b.available - a.available)
  if (spares.reduce((sum, v) => sum + v.available, 0) < shortfall) return false
  for (const { u, available } of spares) {
    configure(s, u, duty, host.id)
    shortfall -= available
    if (shortfall <= 0) break
  }
  return true
}
function onFoot(s: Game, u: Unit, breakdown: boolean) {
  const reg = s.registers.transport
  const original = reg.mounts[u.id]
  if (!original) return
  u.motorized = false
  u.cpa = original.cpa
  u.fuelRate = original.fuelRate
  delete reg.mounts[u.id]
  for (const v of attachedTrucks(s, u)) {
    const t = truck(s, v)
    if (isMounted(t.duty)) {
      t.duty = 'cargo'
      v.cpa = basic(t.type)
    }
  }
  if (breakdown && u.kind !== 'gun') {
    u.cp = Math.min(u.cp, u.cpa)
    spend(u, 1, true)
  }
}
export function configure(s: Game, u: Unit, duty: Duty, host: string | null) {
  const t = truck(s, u)
  unlinkTruck(s, u.id, t)
  t.duty = duty
  t.host = host
  indexTruck(s, u.id, t)
  u.cpa = duty === 'convoy' ? extended(t.type) : ['guns', 'aa', 'supply'].includes(duty) ? 15 : basic(t.type)
  u.stacking = firstLine(s, u) ? 0 : roadSpace(u.toe)
  if (host && firstLine(s, u)) u.cohesion = s.units[host].cohesion
}

function subsidiary(s: Game, parent: Unit, child: Unit): boolean {
  let key = child.id
  const seen = new Set<string>()
  while (s.registers.forces.attached[key] && !seen.has(key)) {
    key = s.registers.forces.attached[key]
    if (key === parent.id) return true
    seen.add(key)
  }
  return false
}

// §8.97 addendum. Called just before detachment while the parent relation
// still exists. Transfer existing groups without creating any new trucks.
export function takeTrucks(s: Game, parent: Unit, child: Unit, groups: string[]) {
  check(subsidiary(s, parent, child) && child.side === parent.side && child.hex === parent.hex &&
    new Set(groups).size === groups.length, '§8.97 Expected distinct groups and an attached subsidiary')
  const moved = groups.map(key => unit(s, key, parent.side))
  for (const v of moved) {
    const t = truck(s, v)
    check(firstLine(s, v) && t.host === parent.id && v.hex === child.hex, '§8.97 Only the parent’s own trucks can follow')
    if (isMounted(t.duty) && child.motorized) configure(s, v, 'cargo', child.id)
    else configure(s, v, t.duty, child.id)
  }
  if (moved.length && !attachedTrucks(s, parent).length) check(parent.cohesion > -5, '§8.97 Cannot detach all trucks')
  if (seats(s, parent) < loadSize(s, parent)) onFoot(s, parent, false)
  if (moved.some(v => isMounted(truck(s, v).duty))) {
    check(!child.motorized && seats(s, child) >= loadSize(s, child) && moved.every(v => {
      const duty = truck(s, v).duty
      return !isMounted(duty) || (duty === 'infantry' ? child.kind === 'infantry' : child.kind === 'gun')
    }), '§8.91 Detachment must retain a valid, complete motorized load')
    s.registers.transport.mounts[child.id] = { cpa: child.cpa, fuelRate: child.fuelRate }
    child.motorized = true
    child.fuelRate = 0
    child.cpa = Math.min(...attachedTrucks(s, child).map(v => v.cpa))
  }
}

const assignment = z.strictObject({
  trucks: z.array(id).min(1).max(2000), duty: z.enum(['convoy', 'cargo', 'infantry', 'guns', 'aa', 'supply']),
  target: id.optional(), historicalPriority: z.boolean().optional(), sited: z.boolean().optional(),
})
export function assignTrucks(s: Game, owner: Side, data: z.output<typeof assignment>) {
  const { duty, target } = data
  check((duty === 'convoy') === !target, '§8.97 Specify a target for first-line trucks or supply transport only')
  const group = data.trucks.map(key => unit(s, key, owner))
  check(new Set(group).size === group.length, 'Truck listed twice')
  const host = target && duty !== 'supply' ? unit(s, target, owner) : null
  const d = target && duty === 'supply' ? ownDepot(s, owner, target) : null
  check(!host || host.kind !== 'truck', '§8.96 Trucks attach to a designated unit')
  if (d) check(!s.logistics && d.kind !== 'dump' && !s.registers.transport.carried[d.id], '§32.32 Requires a stationary supply counter')
  const oldHosts = new Set<Unit>()
  for (const u of group) {
    const t = truck(s, u)
    check(u.hex === (host ?? d ?? group[0]).hex, '§8.97 Truck and target must share a hex')
    check(!s.registers.movement.transit[u.id], '§8.83 No reassignment in transit')
    if (s.phase !== 'setup' && (t.duty === 'supply' || duty === 'supply') && (t.duty !== duty || t.host !== target))
      markHandling(s, u, t)
    if (!s.logistics && (hasCargo(t) || duty === 'cargo')) {
      check(hasCargo(t) && host && t.host && duty === 'cargo' &&
        (host.id === t.host || subsidiary(s, unit(s, t.host, owner), host)),
        '§59.66 Consume initial supply loads before repurposing attached points')
    }
    if (t.host && firstLine(s, u)) {
      const old = s.units[t.host]
      if (old?.status === 'active') {
        check(old.cohesion > -5 || (host === old && t.duty === duty), '§53.23 Cannot detach from a disorganized unit')
        oldHosts.add(old)
      }
    }
    if (isMounted(duty)) check(!hasCargo(t) && mountCapacity(t.type, duty) > 0,
      '§§6.17, 54.2 Incompatible truck or existing supply load')
    configure(s, u, duty, target ?? null)
  }
  for (const old of oldHosts) {
    if (seats(s, old) < loadSize(s, old)) onFoot(s, old, false)
  }
  if (host && isMounted(duty)) {
    const mounts = s.registers.transport.mounts
    check(!host.motorized || mounts[host.id], '§8.91 Organic vehicles cannot be replaced')
    if (duty === 'infantry') {
      check(['infantry', 'engineer', 'raider'].includes(host.kind) && host.cpa > 0, '§8.92 Requires leg infantry')
      if (!s.logistics) check(data.historicalPriority, '§32.54 Cover historically motorized infantry first')
    } else {
      check(host.kind === 'gun' && (mounts[host.id]?.cpa ?? host.cpa) === 0 && data.sited,
        '§3.4 Only sited (0+) guns may be motorized')
    }
    check(seats(s, host) >= loadSize(s, host), '§8.91 Insufficient trucks to motorize the whole unit')
    mounts[host.id] ??= { cpa: host.cpa, fuelRate: host.fuelRate }
    host.motorized = true
    host.fuelRate = 0 // The registered carriers pay for their own fuel.
    host.cpa = Math.min(...attachedTrucks(s, host).map(v => v.cpa))
  }
}

// Cargo has to retain its movement budget across unload, reload and breakdown.
// Untracked stocks at a depot can always be taken before a restricted lot.
function takeBatch(s: Game, d: Depot, resource: Supply, amount: number, limit: number): number {
  const reg = s.registers.transport
  const lots = reg.batches.filter(b => b.depot === d.id && b.resource === resource)
    .sort((a, b) => b.remaining - a.remaining)
  const tagged = lots.reduce((total, b) => total + b.amount, 0)
  let need = Math.max(0, amount - Math.max(0, d.stock[resource] - tagged))
  for (const b of lots) {
    if (need === 0) break
    const used = Math.min(need, b.amount)
    b.amount -= used
    need -= used
    limit = Math.min(limit, b.remaining)
  }
  reg.batches = reg.batches.filter(b => b.amount > 0)
  return limit
}
function useBudget(t: Truck, cp: number) {
  for (const resource of supplies) {
    if (!t.cargo[resource]) { delete t.remaining[resource]; continue }
    const left = t.remaining[resource]
    if (left === undefined) continue
    check(left >= cp, '§53.25 Cargo would exceed the original truck allowance')
    t.remaining[resource] = left - cp
  }
}
export function checkCapacity(t: Truck, points: number) {
  const required = supplies.reduce((n, key) => n + Math.ceil(t.cargo[key] / capacity[t.type][key]), 0)
  check(required <= points, '§54.2 Cargo exceeds the truck group capacity')
}
export function truckRoom(s: Game, u: Unit, resource: Supply): number {
  const t = s.registers.transport.trucks[u.id]
  if (!s.logistics || u.status !== 'active' || !t || (t.duty !== 'convoy' && t.duty !== 'cargo')) return 0
  const cap = capacity[t.type]
  const used = supplies.reduce((n, r) => r === resource ? n : n + Math.ceil(t.cargo[r] / cap[r]), 0)
  return Math.max(0, (u.toe - used) * cap[resource] - t.cargo[resource])
}
function markHandling(s: Game, u: Unit, t: Truck) {
  check(!s.registers.movement.transit[u.id], '§8.83 Cannot handle supplies in transit')
  if (inBox(u.hex)) {
    check(t.moved === 0 && !s.registers.movement.transited.includes(u.id),
      '§8.88 Cannot handle supplies after off-map movement')
    t.handledInBox = true
  }
}
export function collectWater(s: Game, u: Unit, amount: number) {
  const t = truck(s, u)
  check(s.logistics && (t.duty === 'cargo' || t.duty === 'convoy') && Number.isSafeInteger(amount) && amount > 0,
    '§52.45 Water needs a free truck')
  markHandling(s, u, t)
  t.cargo.water += amount
  checkCapacity(t, u.toe)
}
export function chargeConvoy(s: Game, u: Unit, cp: number, forced = false) {
  const t = truck(s, u)
  if (t.duty === 'convoy' && u.cp + cp > extended(t.type)) {
    check(forced && s.logistics, '§53.22 Convoy exceeds its extended CPA')
    immobilize(s, u, u.toe, u.hex)
    return
  }
  if (cp > 0 && s.logistics) requireWater(s, u, 'move')
  useBudget(t, cp)
  spend(u, cp, forced)
}

const handling = z.strictObject({
  truck: id, depot: id.optional(), resource: z.enum(supplies), amount: positive,
})
function handle(s: Game, owner: Side, data: z.output<typeof handling>, load: boolean) {
  const { amount, resource } = data
  const u = unit(s, data.truck, owner)
  const t = truck(s, u)
  const d = data.depot ? ownDepot(s, owner, data.depot) : null
  check(t.duty === 'cargo' || t.duty === 'convoy', '§53.1 Truck group already transporting troops')
  if (s.phase !== 'distribution') check(s.phasing === owner, '§53.24 Wrong phasing side')
  if (s.phase === 'trucks') check(t.duty === 'convoy', '§53.21 Only unattached trucks in this phase')
  if (s.phase === 'movement') check(t.duty === 'cargo', '§8.98 Only attached trucks in movement')
  if (d) check(d.kind === 'dump' && d.hex === u.hex && (!load || !isLoose(s, d)), '§54.1 Requires a dump in the same hex')
  else check(load && unlimitedBase(s, owner, u.hex), '§54.1 Choose a source or destination dump')
  markHandling(s, u, t)
  const cp = s.phase === 'distribution' ? 0 : 2
  chargeConvoy(s, u, cp)
  if (load) {
    const budget = d ? takeBatch(s, d, resource, amount, u.cpa - u.cp + cp) - cp : u.cpa - u.cp
    check(budget >= 0, '§§53.25,54.35 Cargo cannot be relayed this stage')
    drawAt(s, owner, u.hex, resource, amount, d?.id)
    t.remaining[resource] = Math.min(t.remaining[resource] ?? budget, budget)
    t.cargo[resource] += amount
    checkCapacity(t, u.toe)
  } else {
    check(d && t.cargo[resource] >= amount, '§53.24 Insufficient cargo to unload')
    const remaining = t.remaining[resource] ?? Math.max(0, u.cpa - u.cp)
    deposit(s, d, resource, amount)
    s.registers.transport.batches.push({ depot: d.id, resource, amount, remaining })
    t.cargo[resource] -= amount
    if (!t.cargo[resource]) delete t.remaining[resource]
  }
}

// §21.43. Remove loaded points first in the order of the manifest. Every affected
// point takes its own load with it, never more than a single truck can carry.
export function truckLoss(s: Game, u: Unit, quantity: number, at: string, destroyed = false, preferred?: Supply) {
  check(quantity > 0 && quantity <= u.toe, 'Invalid number of truck losses')
  const t = truck(s, u)
  if (t.host && isMounted(t.duty)) {
    const host = s.units[t.host]
    if (host?.status === 'active') {
      const shortfall = loadSize(s, host) - seats(s, host, { truck: u, quantity })
      if (shortfall > 0 && (destroyed || !replaceCarriers(s, host, t.duty, shortfall))) onFoot(s, host, !destroyed)
    }
  }
  const cargo = emptyStock()
  let points = quantity
  if (preferred) check(t.cargo[preferred] > 0, '§27.58 Chosen cargo is not on this truck')
  const order = preferred ? [preferred, ...supplies.filter(r => r !== preferred)] : supplies
  for (const r of order) {
    const cap = capacity[t.type][r]
    cargo[r] = Math.min(t.cargo[r], points * cap)
    t.cargo[r] -= cargo[r]
    points -= Math.ceil(cargo[r] / cap)
  }
  if (!destroyed && hasCargo({ cargo })) {
    const eligible = rosterValues(s.units).filter(v =>
      v.status === 'active' && v.side === u.side && v.kind === 'truck' && v.hex === at).map(v => v.id)
    const remaining = { ...t.remaining }
    for (const r of supplies) if (cargo[r]) remaining[r] ??= Math.max(0, u.cpa - u.cp)
    s.registers.transport.stranded.push({ truck: u.id, side: u.side, hex: at, cargo, remaining, eligible })
  }
  for (const r of supplies) u.stock[r] -= Math.floor(u.stock[r] * quantity / u.toe)
  if (!firstLine(s, u)) u.stacking = roadSpace(u.toe - quantity)
}

const salvage = order('transport.salvage', ['breakdown', 'retreat', 'assault', 'trucks'], 'both', '21.43–45',
  z.strictObject({ broken: id, truck: id, resource: z.enum(supplies), amount: positive }), (s, actor, data) => {
    const u = unit(s, data.truck, actor)
    const t = truck(s, u)
    const { resource, amount } = data
    const cargo = s.registers.transport.stranded.find(x =>
      x.side === actor && x.hex === u.hex && x.truck === data.broken && x.eligible.includes(u.id) && x.cargo[resource] >= amount)
    check(cargo && (t.duty === 'convoy' || t.duty === 'cargo'), '§21.45 No matching disabled cargo or working trucks')
    chargeConvoy(s, u, 2)
    const left = (cargo.remaining[resource] ?? u.cpa) - 2
    check(left >= 0, '§53.25 Cargo already at its movement limit')
    t.remaining[resource] = Math.min(left, t.remaining[resource] ?? Math.max(0, u.cpa - u.cp))
    t.cargo[resource] += amount
    cargo.cargo[resource] -= amount
    checkCapacity(t, u.toe)
  }, s => s.logistics && s.registers.transport.stranded.some(hasCargo))

function mayDrive(s: Game, u: Unit) {
  const t = truck(s, u)
  check(!u.railUsed && !u.work && !u.pinned && !u.reserve && !t.handledInBox && canDepart(s, u),
    '§§8.73, 8.88, 12, 18, 61.38 Truck group unavailable')
  check(!s.registers.movement.transit[u.id] && !s.registers.movement.transited.includes(u.id), '§8.83 Truck in off-map transit')
  check(canTravel(s, u), '§21.24 First resolve the breakdown check')
  return t
}

function drive(s: Game, u: Unit, to: string, cp: number, bp: number, sandCp: number, source?: string) {
  const t = mayDrive(s, u)
  if (s.logistics) fuelMove(s, u, cp, t.moved, source)
  chargeConvoy(s, u, cp)
  t.moved += cp
  travel(s, u, bp, cp, sandCp)
  u.hex = to
  if (s.phase === 'trucks' && t.duty === 'convoy')
    s.registers.transport.lastConvoy = { truck: u.id, replacements: 'none' }
}

/** Called by the movement pack after pricing the route and before changing the host location. */
export function moveAttached(s: Game, u: Unit, to: string, cp: number, bp: number, sandCp: number,
  path: { terrain?: string, via?: string, edge?: string }[] = []) {
  if (u.kind === 'truck') {
    const t = truck(s, u)
    check(t.duty === 'convoy' && !t.handledInBox, '§§8.88, 8.98 Truck group may not depart independently')
    if (u.cp + cp > extended(t.type)) {
      check(s.logistics && s.phase !== 'reaction', '§53.22 Truck movement exceeds the convoy limit')
      immobilize(s, u, u.toe, u.hex)
      return
    }
    useBudget(t, cp)
    t.moved += cp
    return
  }
  for (const v of attachedTrucks(s, u)) {
    check(v.hex === u.hex, '§8.98 First-line trucks must be with their parent')
    let extra = 0
    if (isLightTruck(s, v)) {
      for (const step of path) {
        check(step.terrain !== 'desert', '§8.45 Light truck cannot traverse desert')
        if (step.via !== 'road') extra += step.edge && step.edge !== 'none' ? 2 : 1
      }
    } else check(path.every(step => step.terrain !== 'marsh' || ['track', 'road'].includes(step.via ?? '')),
      '§8.44 Heavy or medium truck cannot traverse a salt marsh off road or track')
    drive(s, v, to, cp, bp + extra, sandCp)
  }
}

export function requireSeats(s: Game, u: Unit, people: number) {
  const t = truck(s, u)
  check(t.duty === 'convoy' && !hasCargo(t) && capacity[t.type].infantry * u.toe >= people,
    '§§28.18,54.2 Not enough empty truck points for the passengers')
}

/** One convoy load, journey and unload. The calling pack checks origin and custody. */
export function carryPeople(s: Game, u: Unit, people: number, to: string, cp: number, bp: number, sandCp: number) {
  requireSeats(s, u, people)
  chargeConvoy(s, u, 2)
  drive(s, u, to, cp, bp, sandCp)
  chargeConvoy(s, u, 2)
}

const path = z.array(z.lazy(() => routeStepSchema())).min(1).max(400)
type Route = z.output<typeof path>
// §8.98. Continuing after a common stop is legal. Moving the same route
// separately to the same stop would grant a series of extra wear checks.
export function convoyTrack(s: Game, u: Unit, steps: Route, moving: Unit[] = [u]) {
  const tracks = s.registers.transport.routes
  const track = (tracks[u.id] ?? u.hex) + steps.map(step => '>' + step.via + ':' + step.to).join('')
  for (const id in tracks) {
    const other = s.units[id]
    if (tracks[id] === track && other?.side === u.side && other.status === 'active')
      check(moving.includes(other), '§8.98 Move truck groups following the same route to the same stop together')
  }
  return track
}

function price(s: Game, u: Unit, steps: Route, engineer: boolean, rolls: number[], moving: Unit[] = [u]) {
  let from = u.hex
  const rated = convoyProfile(s, u)
  const strength = moving.reduce((n, v) => n + v.toe, 0)
  let cp = 0, bp = 0, sandCp = 0, losses = 0, n = 0
  for (const step of steps) {
    check(!inBox(from) && !inBox(step.to) && !/^Transit /.test(step.to), '§8.83 Use off-map transit for the western boxes')
    const here = rosterValues(s.units).filter(v => v.status === 'active' && v.hex === step.to && v.kind !== 'raider' && !moving.includes(v))
    check(here.every(v => v.side === u.side), '§8.13 Enemy occupies convoy route')
    checkStack(s, step, here, moving, false)
    const c = cost(s, rated, from, step, undefined, engineer)
    cp += c.cp
    bp += c.bp
    sandCp += c.sandCp
    const field = mineAt(s, step.to)
    if (field && field.side !== u.side) revealMine(s, step.to)
    if (s.logistics && !engineer && (field ? field.side !== u.side && !field.dummy : step.mine === 'enemy')) {
      check(n < rolls.length, '§26.25 Supply a die for the enemy minefield')
      if (rolls[n++] >= 5) losses++
    }
    from = step.to
    s.registers.movement.markers[u.id] = { hex: from, terrain: step.terrain, via: step.via }
    check(losses < strength || step === steps.at(-1), '§26.25 No surviving truck to continue along this route')
  }
  check(n === rolls.length, '§26.25 Too many minefield dice')
  return { to: from, cp, bp, sandCp, losses }
}

const move = order('transport.move', 'trucks', 'active', '8.18, 8.98, 53.21–25', z.strictObject({
  truck: id, with: z.array(id).max(2000).default([]), path, clearOfEnemyZoc: z.literal(true), source: id.optional(),
  engineer: z.boolean().default(false), mineRolls: z.array(die).max(400).default([]),
}), (s, actor, data) => {
  const reg = s.registers.transport
  const group = [data.truck, ...data.with].map(id => unit(s, id, actor))
  check(new Set(group).size === group.length, '§8.98 Each group can move only once per order')
  const plans = group.map(u => {
    const t = mayDrive(s, u)
    check(t.duty === 'convoy', '§8.98 Attached trucks move with the unit they serve')
    check(u.hex === group[0].hex, '§8.98 Convoy groups must start together')
    reg.routes[u.id] = convoyTrack(s, u, data.path, group)
    return price(s, u, data.path, data.engineer, data.mineRolls, group)
  })
  // §26.25 makes one roll per minefield for all second- and third-line
  // trucks in the column. The owning player orders the loss preference.
  let losses = plans[0].losses
  for (const [i, u] of group.entries()) {
    const p = plans[i]
    drive(s, u, p.to, p.cp, p.bp, p.sandCp, data.source)
    if (losses) {
      const lost = Math.min(losses, u.toe)
      truckLoss(s, u, lost, u.hex, true)
      lose(u, lost)
      losses -= lost
    }
  }
  const survivors = group.filter(u => u.status === 'active').map(u => u.id)
  reg.lastConvoy = survivors.length ? { truck: survivors[0], replacements: 'none' } : null
  if (reg.lastConvoy && survivors.length > 1) reg.lastConvoy.group = survivors
})

const quantities = z.strictObject({ ammo: count, fuel: count, water: count, stores: count }).partial()
const split = order('transport.split', ['reorganization', 'trucks'], 'both', '8.98', z.strictObject({
  truck: id, id, points: positive, cargo: quantities.default({}),
}), (s, actor, data) => {
  const u = unit(s, data.truck, actor)
  const t = truck(s, u)
  check(s.phase === 'reorganization' || s.phasing === actor, '§8.98 Wrong convoy turn')
  check((s.phase === 'reorganization' || t.duty === 'convoy') && canTravel(s, u) && !s.registers.movement.transit[u.id],
    '§8.98 Divide attached groups during reorganization and settle transit first')
  check(!s.units[data.id] && u.toe > data.points, '§8.98 Split requires new ID and fewer than all points')
  const v: Unit = { ...structuredClone(u), id: data.id, toe: data.points, maxToe: data.points, stacking: roadSpace(data.points) }
  const detached = structuredClone(t)
  for (const r of supplies) {
    const amount = data.cargo[r] ?? 0
    check(amount <= t.cargo[r], '§8.98 Insufficient supplies in original convoy')
    detached.cargo[r] = amount
    t.cargo[r] -= amount
    v.stock[r] = Math.floor(u.stock[r] * data.points / u.toe)
    u.stock[r] -= v.stock[r]
  }
  u.toe -= data.points
  u.maxToe -= data.points
  u.stacking = firstLine(s, u) ? 0 : roadSpace(u.toe)
  if (firstLine(s, u)) v.stacking = 0
  if (!s.logistics) check(t.cargo.ammo + Math.ceil(t.cargo.fuel / 3) <= u.toe &&
    detached.cargo.ammo + Math.ceil(detached.cargo.fuel / 3) <= v.toe,
    '§59.66 Keep sufficient motorization points with initial loads')
  checkCapacity(t, u.toe)
  checkCapacity(detached, v.toe)
  editUnits(s)[v.id] = v
  s.registers.transport.trucks[v.id] = detached
  const tracks = s.registers.transport.routes
  if (tracks[u.id]) tracks[v.id] = tracks[u.id]
  indexTruck(s, v.id, detached)
  // Splitting must not reset wear, rationing, movement, origin or consumed fuel blocks.
  const { breakdown, rations, movement, supply } = s.registers
  if (breakdown.wear[u.id]) breakdown.wear[v.id] = structuredClone(breakdown.wear[u.id])
  if (rations.units[u.id]) rations.units[v.id] = structuredClone(rations.units[u.id])
  if (movement.markers[u.id]) movement.markers[v.id] = structuredClone(movement.markers[u.id])
  if (movement.transited.includes(u.id)) movement.transited.push(v.id)
  if (supply.origins[u.id]) supply.origins[v.id] = supply.origins[u.id]
  const starts = s.registers.transport.starts
  if (starts?.[u.id]) starts[v.id] = starts[u.id]
})

export function abandonTruck(s: Game, u: Unit, cutOff: () => boolean) {
  const t = truck(s, u)
  check(t.type !== 'light', '§8.44 Light trucks can cross salt marshes')
  if (t.host && isMounted(t.duty)) {
    const host = unit(s, t.host, u.side)
    // §53.31 Proximity only determines the fate of mounted troops. Test
    // against the original formation, before dismount changes its mobility.
    const surrounded = cutOff()
    onFoot(s, host, false)
    if (surrounded) surrenderUnit(s, host)
    else if (host.kind === 'gun') {
      s.registers.transport.abandoned[host.id] = host.toe
      lose(host, host.toe)
    }
  }
  s.registers.transport.abandoned[u.id] = u.toe
  configure(s, u, 'convoy', null)
  lose(u, u.toe)
}
const abandon = order('transport.abandon', ['movement', 'reaction', 'retreat', 'assault', 'trucks'], 'both',
  '8.44, 53.31', z.strictObject({
    truck: id, offRoadSaltMarsh: z.literal(true), enemyWithinThree: z.boolean(), friendlyWithinThree: z.boolean(),
  }), (s, actor, data) => {
    abandonTruck(s, unit(s, data.truck, actor), () => data.enemyWithinThree && !data.friendlyWithinThree)
  }, s => s.logistics)

const recover = order('transport.recover', 'movement', 'active', '53.32', z.strictObject({
  unit: id, engineer: id, safeDryAdjacentHex: z.literal(true),
}), (s, actor, data) => {
  const u = s.units[data.unit]
  const amount = s.registers.transport.abandoned[data.unit]
  const engineer = unit(s, data.engineer, actor)
  check(u && u.status === 'eliminated' && amount && generalEngineer(s, engineer) &&
    u.hex !== engineer.hex && (distance(u.hex, engineer.hex) ?? 1) === 1 && terrainAt(s, engineer.hex) !== 'marsh',
    '§53.32 Requires adjacent engineers and abandoned equipment')
  check(s.world || !rosterValues(s.units).some(v => isCombat(v) && v.side !== actor &&
    [engineer.hex, u.hex].some(h => (distance(h, v.hex) ?? 2) <= 1)), '§53.32 Enemy blocks recovery')
  spend(engineer, 10)
  u.toe = amount
  u.status = 'active'
  u.side = actor
  u.hex = engineer.hex
  u.cp = 0
  if (u.kind === 'truck') configure(s, u, 'cargo', engineer.id)
  spend(u, 10)
  delete s.registers.transport.abandoned[u.id]
}, s => s.logistics && Object.keys(s.registers.transport.abandoned).length > 0)

function carriers(s: Game, d: Depot) {
  return Object.entries(s.registers.transport.trucks)
    .filter(([, t]) => t.duty === 'supply' && t.host === d.id)
    .map(([key]) => s.units[key]).filter(u => u?.status === 'active' && u.side === d.side)
}
function freeSupply(s: Game, d: Depot) {
  check(!s.registers.transport.carried[d.id] && !carriers(s, d).length,
    '§§32.32–37 Detach motorization points and use a supply counter that has not already moved')
}
export function shipSupply(s: Game, d: Depot) {
  freeSupply(s, d)
  s.registers.transport.carried[d.id] = 'sea'
}
export function carryBySea(s: Game, u: Unit, to: string) {
  for (const v of attachedTrucks(s, u)) {
    check(v.hex === u.hex && !v.cp && !v.railUsed && canDepart(s, v), '§30.55 Attached truck cannot be shipped')
    spend(v, v.cpa)
    v.hex = to
  }
}

function supplyCarriers(s: Game, d: Depot) {
  const movers = carriers(s, d)
  const required = d.kind === 'depot' ? 50 : d.kind === 'dummy' ? 6 : 30
  check(movers.every(u => u.hex === d.hex) && movers.reduce((n, u) => n + u.toe, 0) >= required,
    '§§32.32, 47.31 Missing motorization points for this supply counter')
  return movers
}
function motorFuel(s: Game, d: Depot, movers: Unit[], source?: string) {
  if (d.kind === 'dummy' || movers.some(u => truck(s, u).moved > 0)) return
  if (d.kind === 'depot' && (!source || source === d.id)) {
    check(d.stock.fuel > 0, '§47.14 No fuel in the depot')
    d.stock.fuel--
    normalize(s, d)
  } else drawAt(s, d.side, d.hex, 'fuel', 1, source)
}

function authorizedCarriers(s: Game, d: Depot, enemy?: string) {
  const movers = supplyCarriers(s, d)
  const prior = s.registers.transport.carried[d.id]
  check(!s.logistics && (d.kind !== 'depot' || s.phase === 'trucks'), '§47.32 Air depot moves in truck phase only')
  check(!prior || prior === 'movement' || prior === 'trucks', '§32.37 Supply counter already transported')
  if (s.phase === 'reaction') {
    const m = s.registers.movement.trigger
    check(s.phasing && s.phasing !== d.side && enemy && m?.mover === enemy &&
      movers.every(u => !u.airPinned && !u.engaged && m.adjacent.includes(u.id)) &&
      effectiveCPA(unit(s, enemy, s.phasing)) < 35 && (distance(d.hex, s.units[enemy].hex) ?? 1) === 1,
      '§32.58 Reaction requires a newly adjacent opponent below 35 CPA')
  } else {
    check(d.side === s.phasing && (s.phase === 'movement' || s.phase === 'trucks') &&
      (!prior || prior === s.phase), '§32.33 Choose a single friendly phase')
  }
  return movers
}

/** Build a read-only cost check for one independent convoy or supply counter.
 * A single fuel point can exhaust the counter, or change its stacking value,
 * so preview that payment once on a private copy of the depot ledger. */
export function convoyBudget(s: Game, u: Unit, probe?: { canFuelMove(u: Unit, cp: number, prior: number): boolean }) {
  const t = mayDrive(s, u)
  if (t.duty === 'supply' && t.host) {
    const d = ownDepot(s, u.side, t.host)
    const movers = authorizedCarriers(s, d, s.registers.movement.trigger?.mover)
    for (const v of movers) mayDrive(s, v)
    const copy = { ...s, depots: structuredClone(s.depots) }
    motorFuel(copy, copy.depots[d.id], movers)
    return (to: string, cp: number) => {
      for (const v of movers) {
        if (v.cp + cp > 15) return false
        spend({ ...v }, cp)
      }
      if (copy.depots[d.id]) {
        copy.depots[d.id].hex = to
        supplyStack(copy, to)
      }
      return true
    }
  }
  check(t.duty === 'convoy' && s.phase === 'trucks' && canWaterMove(s, u), '§§8.98, 52.5 Convoy unavailable')
  return (_to: string, cp: number) => {
    if (u.cp + cp > extended(t.type)) return false
    spend({ ...u }, cp)
    useBudget({ ...t, remaining: { ...t.remaining } }, cp)
    return !s.logistics || (probe ? probe.canFuelMove(u, cp, t.moved) : canFuelMove(s, u, cp, t.moved))
  }
}

// Abstract supply counters and all their assigned motorization points travel
// together. Record each point group in movement's usual transit ledger, so
// losing or consuming the counter does not teleport its vehicles.
const endpoint = z.enum(['Tunis', 'Gabes', 'Tripoli', 'Tripolitania', 'A2802'])
const transit = order('transport.transit', 'trucks', 'axis', '8.8, 32.32, 47.31',
  z.strictObject({ depot: id, to: endpoint, source: id.optional() }), (s, actor, data) => {
    const d = ownDepot(s, actor, data.depot)
    const movers = supplyCarriers(s, d)
    const m = s.registers.movement
    const r = s.registers.transport
    check(!r.carried[d.id], '§8.83 Supply counter already moved this stage')
    for (const u of movers) {
      check(!u.cp && !u.work && !u.railUsed && !u.pinned && !u.reserve && !m.transited.includes(u.id) &&
        !truck(s, u).handledInBox && canDepart(s, u), '§§8.83, 8.88 Need a full allowance and no loading in the boxes')
      check(!r.starts || r.starts[u.id] === d.hex, '§8.85 Must begin the stage at the point of departure')
    }
    const { to } = data
    const t = m.transit[movers[0].id] ?? {
      origin: endpoint.parse(d.hex), destination: to, total: offMapDistance(d.hex, to, 15), position: 0,
    }
    check(t.total > 0 && (to === t.origin || to === t.destination), '§8.84 Select the original or reverse destination')
    t.position += to === t.origin ? -1 : 1
    const arrived = t.position === 0 || t.position === t.total
    const at = arrived ? (to === 'A2802' ? enterMap(s, movers[0]) : to)
      : 'Transit ' + t.origin + '-' + t.destination + ' ' + t.position
    motorFuel(s, d, movers, data.source)
    for (const u of movers) {
      spend(u, 15)
      u.hex = at
      truck(s, u).moved = 15
      if (arrived) delete m.transit[u.id]
      else m.transit[u.id] = { ...t }
      m.transited.push(u.id)
    }
    m.started = true
    r.carried[d.id] = 'trucks'
    if (s.depots[d.id]) {
      d.hex = at
      if (arrived) supplyStack(s, at)
    }
  }, s => !s.logistics && s.phasing === 'axis')

const motor = order('transport.motor', ['movement', 'trucks', 'reaction'], 'both', '32.32–33, 32.58, 47.31–32',
  z.strictObject({
    depot: id, path, source: id.optional(), clearOfEnemyZoc: z.literal(true),
    escort: id.optional(), stackedThroughout: z.boolean().optional(), enemy: id.optional(),
  }), (s, actor, data) => {
    const d = ownDepot(s, actor, data.depot)
    const movers = authorizedCarriers(s, d, data.enemy)
    const end = data.path.at(-1)!.to
    if (s.phase === 'trucks' || s.phase === 'movement') {
      if (s.phase === 'movement') {
        const escort = data.escort && unit(s, data.escort, actor)
        check(escort && !['truck', 'sgsu', 'recovery'].includes(escort.kind) && escort.hex === end && data.stackedThroughout,
          '§32.33 Move the combat escort over this route first')
      }
      s.registers.transport.carried[d.id] = s.phase
    }
    const p = price(s, movers[0], data.path, false, [])
    motorFuel(s, d, movers, data.source)
    for (const u of movers) {
      check(u.cp + p.cp <= 15, '§32.58 End the route at the last affordable hex')
      drive(s, u, p.to, p.cp, 0, 0)
    }
    if (s.phase === 'reaction') {
      const trigger = s.registers.movement.trigger!
      const ids = new Set(movers.map(u => u.id))
      trigger.adjacent = trigger.adjacent.filter(id => !ids.has(id))
      trigger.ground = trigger.ground.filter(id => !ids.has(id))
      if (!rosterValues(s.units).some(u => u.status === 'active' && u.hex === d.hex && u.kind !== 'raider'))
        satisfy(s, d.hex, 'vacated')
    }
    if (s.depots[d.id]) {
      d.hex = p.to
      supplyStack(s, d.hex)
    }
  }, (s, actor) => !s.logistics && (s.phase === 'reaction' ? s.phasing !== actor : s.phasing === actor))

const airlift = order('transport.airlift', ['reorganization', 'airMission'], 'both', '32.37, 47.35',
  z.strictObject({
    depot: id, to: hex, source: id.optional(), hq: id.optional(), flight: id.optional(),
    eligibleSites: z.boolean().optional(), clearRadius: z.boolean().optional(), withinFront: z.boolean().optional(),
  }), (s, actor, data) => {
    const d = ownDepot(s, actor, data.depot)
    const reg = s.registers.transport
    freeSupply(s, d)
    check(d.hex !== data.to && (d.kind === 'regular' || d.kind === 'dummy'), '§47.35 Only regular or dummy counters may fly')
    if (s.air) {
      check(data.flight, '§47.35 Name a deployed transport flight')
      const planes = flying(s).filter(p => p.side === actor && p.flight?.mission === 'transport' &&
        p.flight.id === data.flight && p.flight.cargo === null && p.flight.target === data.to &&
        s.registers.air.bases[p.base].hex === d.hex)
      const light = actor === 'axis' ? d.stock.ammo <= 8 && d.stock.fuel <= 20 : d.stock.ammo <= 10 && d.stock.fuel <= 25
      const needed = d.kind === 'dummy' ? 10 : actor === 'axis' ? (light ? 30 : 60) : (light ? 20 : 50)
      check(planes.length >= needed, '§47.35 Not enough surviving transport aircraft')
      for (const p of planes.slice(0, needed)) deliver(s, p)
    } else {
      const hq = data.hq && unit(s, data.hq, actor)
      check(!reg.airlift.includes(actor) && data.eligibleSites && data.clearRadius && data.withinFront &&
        hq && hq.kind === 'hq' && hq.hex === data.to && (s.world || hq.stacking >= 2),
        '§32.37 Requires legal sites, five clear hexes, a brigade/division HQ, and unused weekly airlift')
      check([d.hex, data.to].every(h => !['rain', 'sand'].includes(weatherAt(s, h))), '§29 Storm prevents flight')
      check(s.world || !rosterValues(s.units).some(u => u.side !== actor && u.status === 'active' &&
        !['truck', 'sgsu', 'recovery', 'raider'].includes(u.kind) && (distance(u.hex, d.hex) ?? 6) <= 5),
        '§32.37 An enemy combat unit is within five hexes')
      drawAt(s, actor, d.hex, 'fuel', 12, data.source)
      check(s.depots[d.id], '§32.15 Airlift would consume the last cargo of the supply unit')
      reg.airlift.push(actor)
    }
    reg.carried[d.id] = 'air'
    d.hex = data.to
    supplyStack(s, data.to)
  }, s => !s.logistics && s.phase === (s.air ? 'airMission' : 'reorganization'))

// The play layer verifies the operative edges, enemy ZOCs and the coastal
// line. Keep occupancy and leg checks here for all train and activation orders.
const track = z.array(hex).max(1000)
function checkLine(s: Game, line: string[], actor: Side, operating = true) {
  const seen = new Set<string>()
  const occupied = new Set(rosterValues(s.units).filter(u => u.status === 'active' &&
    u.side !== actor && u.kind !== 'raider').map(u => u.hex))
  for (let i = 0; i < line.length; i++) {
    const here = line[i]
    check(!seen.has(here) && (!i || (distance(line[i-1], here) ?? 1) === 1), '§8.72 Trace a continuous rail line')
    check(!/^(?:A|B)\s?\d{4}$|^(?:Barce|Benghazi|Soluch)$/i.test(here) && !inBox(here),
      '§8.71 Only the Alexandria line and its extensions are operative')
    check(!occupied.has(here), '§8.73 Enemy occupies the line')
    const status = railAt(s, here)
    check(!status || status === 'built' || (!operating && status === 'destroyed'),
      '§8.76 Railroad unavailable')
    seen.add(here)
  }
}
export function easting(at: string) {
  const m = /^([A-E])\s?\d{2}(\d{2})$/.exec(at)
  return m ? (m[1].charCodeAt(0) - 65) * 33 + Number(m[2]) : null
}
function isCombat(u: Unit) {
  return u.status === 'active' && !['truck', 'sgsu', 'raider', 'recovery'].includes(u.kind)
}

// Isolated rules fixtures have a single track and no dynamic board. The
// commander engine instead computes the controlled sections in syncRail.
function reconcileTrack(s: Game) {
  const r = s.registers.transport
  if (s.world || !r.axisTrack.length) return
  const blocked = new Set(rosterValues(s.units).filter(u => isCombat(u) && u.side === 'cw').map(u => u.hex))
  if (!r.axisTrack.some(h => blocked.has(h))) return
  let best: string[] = [], segment: string[] = []
  for (const h of r.axisTrack) {
    if (blocked.has(h)) segment = []
    else segment.push(h)
    if (segment.length > best.length) best = segment
  }
  r.axisTrack = best
  if (best.length < 5) r.rollingStock = 0
}
export function closed(s: Game) {
  return s.logistics && s.turn === s.railClosure?.turn && s.stage === s.railClosure.stage
}

const control = order('transport.control',
  ['setup', ...phases.slice(phases.indexOf('organization'), phases.indexOf('stageEnd') + 1)], 'referee',
  '54.41, 54.45', z.strictObject({ controlled: track, coastalLine: z.literal(true) }), (s, _, data) => {
    checkLine(s, data.controlled, 'axis', false)
    const r = s.registers.transport
    // Disconnected captured stretches cannot inherit rolling stock from a lost one.
    if (data.controlled.length < 5 || !data.controlled.some(at => r.axisTrack.includes(at))) r.rollingStock = 0
    r.axisTrack = data.controlled
  }, s => s.logistics && !s.world)

const activate = order('transport.activate', 'trucks', 'axis', '54.43–45',
  z.strictObject({ depot: id, sets: positive, imported: z.literal(true) }), (s, actor, data) => {
    const r = s.registers.transport
    const d = ownDepot(s, actor, data.depot)
    check(r.axisTrack.length >= 5 && r.axisTrack.includes(d.hex) && d.kind === 'dump' && !isLoose(s, d),
      '§54.43 Deliver imported rolling stock to a controlled rail hex')
    checkLine(s, [d.hex], actor)
    drawAt(s, actor, d.hex, 'stores', 250 * data.sets, d.id)
    drawAt(s, actor, d.hex, 'fuel', 100 * data.sets, d.id)
    if (s.world) {
      const line = r.railStocks.find(component => component.hexes.includes(d.hex))
      check(line, '§54.43 Deliver the rolling stock to a contiguous controlled line')
      line.lots += data.sets
    }
    r.rollingStock += data.sets
    r.activated += data.sets
  }, s => s.logistics && s.phasing === 'axis' && !closed(s))

const ticket = z.strictObject({ unit: id, to: hex.optional() })
const freight = z.enum(['fuel', 'stores', 'ammo'])
const shipment = z.strictObject({ from: id.optional(), to: id, amount: positive })
export const railManifest = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('troops'), passengers: z.array(ticket).max(2000).default([]),
    replacements: z.array(id).max(2000).default([]),
  }),
  z.strictObject({ kind: z.literal('cargo'), from: id.optional(), to: id,
    resource: freight, amount: positive }),
  z.strictObject({ kind: z.literal('freight'), resource: freight, deliveries: z.array(shipment).min(1).max(2000) }),
  z.strictObject({ kind: z.literal('mixed'), passengers: z.array(ticket).max(2000).default([]),
    replacements: z.array(id).max(2000).default([]),
    counters: z.array(z.strictObject({ depot: id, to: hex.optional() })).min(1).max(2000) }),
  z.strictObject({ kind: z.literal('counters'), depots: z.array(id).min(1).max(2) }),
])
const railOrder = z.strictObject({
  direction: z.enum(['east', 'west']), route: track.min(2), clearCoastalLine: z.literal(true), load: railManifest,
})

function railPassenger(s: Game, u: Unit, from: string, to: string) {
  const starts = s.registers.transport.starts
  check(u.cohesion > -26, '§6.26 Disorganized units cannot move by rail')
  check(!u.railUsed && u.cp === 0 && !u.airLift && !u.work && !u.pinned && !u.reserve && canDepart(s, u) &&
    (!starts || starts[u.id] === from) && u.hex === from, '§8.73 Must start the stage here with no prior activity')
  u.hex = to
  u.railUsed = true
}
function lotsAt(s: Game, at: string) {
  const reg = s.registers.transport
  return s.world ? reg.railStocks.find(c => c.hexes.includes(at))?.lots ?? 0 : reg.rollingStock
}
function moveTroops(s: Game, actor: Side, route: string[], data: Extract<z.output<typeof railManifest>, { kind: 'troops' }>) {
  // Tenths of one stacking point avoid 0.1 floating-point drift for trucks.
  const allowed = actor === 'cw' ? 20 : Math.min(20, Math.floor(lotsAt(s, route[0]) * 10 / 3))
  const segments = Array<number>(route.length - 1).fill(0)
  const finish = route.at(-1)!
  const tickets = new Map(data.passengers.map(t => [t.unit, t.to ?? finish]))
  check(tickets.size === data.passengers.length && tickets.size + data.replacements.length > 0, '§8.77 Missing or duplicate passenger')
  for (const [key, destination] of tickets) {
    const u = unit(s, key, actor)
    const origin = u.hex
    const from = route.indexOf(origin), to = route.indexOf(destination)
    check(from >= 0 && to > from, '§8.77 Pickup and unloading must follow the route')
    check(formation(s, u).every(v => tickets.get(v.id) === destination), '§19 Move the whole attachment or detach first')
    const extra = attachedTrucks(s, u)
    let load = u.kind === 'sgsu' ? 5 : stacking(s, u) * 10
    if (u.kind === 'truck') {
      check(!truck(s, u).host, '§54.5 Attached truck points travel with their parent')
      check(!hasCargo(truck(s, u)), '§54.31 Unload convoy freight before a personnel train')
      load = u.toe
    }
    load += Math.max(0, extra.reduce((n, v) => n + v.toe, 0) - u.toe)
    for (let i = from; i < to; i++) segments[i] += load
    for (const v of [u, ...extra]) railPassenger(s, v, origin, destination)
  }
  for (const key of data.replacements) {
    const lot = s.registers.forces.lots[key]
    check(lot && lot.side === actor && lot.state === 'landed' && lot.ready && !lot.trainer && !lot.cp &&
      !lot.locked && lot.target && s.units[lot.target]?.side === actor && lot.hex === route[0],
      '§§20.44, 54.5 Requires available trained replacement points')
    lot.hex = finish
    lot.cp = Math.max(1, s.units[lot.target].cpa)
    for (let i = 0; i < segments.length; i++) segments[i] += lot.quantity * 2
  }
  check(segments.every(n => n <= allowed), '§§8.75, 54.44 Not enough rail capacity for this stack')
}
function rail(s: Game, actor: Side, data: z.output<typeof railOrder>) {
  const r = s.registers.transport
  const { route, direction, load } = data
  const source = route[0], destination = route.at(-1)!
  check(!closed(s), '§54.34 Railroad is carrying its own water')
  check(!r.rail[actor][direction], '§8.74 Already used this direction this stage')
  checkLine(s, route, actor)
  const west = easting(source), east = easting(destination)
  if (west !== null && east !== null && east !== west) {
    check((direction === 'east') === (east > west), '§8.74 Rail direction disagrees with the map')
  }
  if (actor === 'cw' && !s.world) {
    const positions = route.map(easting).filter(x => x !== null)
    const axisRail = rosterValues(s.units).filter(u => isCombat(u) && u.side === 'axis' &&
      (r.axisTrack.includes(u.hex) || railAt(s, u.hex) === 'built'))
    check(!axisRail.some(u => positions.some(x => x < (easting(u.hex) ?? -1))),
      '§8.78 Cannot use rail west of an Axis combat unit on the line')
  }
  if (actor === 'axis') {
    const start = r.axisTrack.indexOf(source)
    const delta = r.axisTrack.indexOf(route[1]) - start
    check(s.logistics && lotsAt(s, source) > 0 && r.axisTrack.length >= 5 && start >= 0 &&
      (s.world ? route.every(h => r.axisTrack.includes(h)) : Math.abs(delta) === 1 && route.every((h, i) => r.axisTrack[start + i * delta] === h)), '§54.41–43 Need rolling stock and five contiguous controlled hexes')
  }
  if (load.kind === 'troops') {
    moveTroops(s, actor, route, load)
  } else if (load.kind === 'counters' || load.kind === 'mixed') {
    check(!s.logistics && actor === 'cw', '§32.34 Requires simplified supply and Commonwealth rail')
    if (load.kind === 'mixed' && (load.passengers.length || load.replacements.length))
      moveTroops(s, actor, route, { ...load, kind: 'troops' })
    const points = Array<number>(route.length - 1).fill(0)
    const tickets = load.kind === 'counters' ? load.depots.map(depot => ({ depot, to: destination })) : load.counters
    const stops = new Set<string>()
    for (const ticket of tickets) {
      const d = ownDepot(s, actor, ticket.depot)
      freeSupply(s, d)
      const from = route.indexOf(d.hex), to = route.indexOf(ticket.to ?? destination)
      check(from >= 0 && to > from, '§32.34 Supply counters must travel forward on the route')
      for (let i = from; i < to; i++) points[i] += d.kind === 'depot' ? 2 : 1
      d.hex = route[to]
      stops.add(d.hex)
      r.carried[d.id] = 'rail'
    }
    check(points.every(n => n <= 2), '§47.33 A depot takes the entire train supply allowance')
    for (const at of stops) supplyStack(s, at)
  } else {
    check(s.logistics, '§54.32 Individual supply points require logistics rules')
    const { resource } = load
    const max = actor === 'cw' ? 1500 : Math.min(1500, lotsAt(s, source) * 300)
    const segments = Array<number>(route.length - 1).fill(0)
    const deliveries = load.kind === 'cargo' ? [load] : load.deliveries
    const schedule = deliveries.map(row => {
      const d = ownDepot(s, actor, row.to)
      const from = row.from ? ownDepot(s, actor, row.from) : null
      const pickup = from?.hex ?? source
      const a = route.indexOf(pickup), b = route.indexOf(d.hex)
      check(d.kind === 'dump' && a >= 0 && b > a, '§54.35 Freight must travel forward between rail stops')
      if (from) check(from.kind === 'dump' && !isLoose(s, from), '§54.35 Invalid source dump')
      else check(unlimitedBase(s, actor, pickup), '§54.35 Specify a supply source')
      for (let i = a; i < b; i++) segments[i] += row.amount * { ammo: 4, fuel: 1 / 8, stores: 1 }[resource]
      return { d, pickup, from, amount: row.amount }
    })
    check(segments.every(n => n <= max), '§54.32 Train tonnage exceeded')
    // Debit every pickup first. A train cannot relay the stock it just dropped.
    for (const { from, pickup, amount } of schedule) {
      if (from) check(takeBatch(s, from, resource, amount, 0) >= 0, '§54.35 Cannot forward supplies just received by rail')
      drawAt(s, actor, pickup, resource, amount, from?.id)
    }
    for (const { d, amount } of schedule) {
      deposit(s, d, resource, amount)
      r.batches.push({ depot: d.id, resource, amount, remaining: -1 })
    }
  }
  r.rail[actor][direction] = true
}

// A lost parent cannot continue allocating first-line trucks. In abstract
// games the points follow the fate of the unit or supply counter (§32.56).
function reconcileAttachments(s: Game) {
  const r = s.registers.transport
  for (const key in r.trucks) {
    const t = r.trucks[key], u = s.units[key]
    if (!t.host || u?.status !== 'active') continue
    if (t.duty === 'supply') {
      const d = s.depots[t.host]
      if (d && d.side !== u.side) u.side = d.side
      if (!d) configure(s, u, 'convoy', null)
      continue
    }
    const host = s.units[t.host]
    if (host?.status === 'active' && host.side === u.side) continue
    configure(s, u, 'convoy', null)
    if (!s.logistics && host?.status === 'eliminated') lose(u, u.toe)
    if (!s.logistics && host?.status === 'captured') u.side = u.side === 'cw' ? 'axis' : 'cw'
  }
  for (const key of Object.keys(r.mounts)) {
    const host = s.units[key]
    if (host?.status !== 'active' || seats(s, host) < loadSize(s, host)) {
      if (host) onFoot(s, host, false)
      else delete r.mounts[key]
    } else host.cpa = Math.min(...attachedTrucks(s, host).map(u => u.cpa))
  }
}

function evaporateCargo(s: Game) {
  for (const [key, t] of Object.entries(s.registers.transport.trucks)) {
    const u = s.units[key]
    if (u?.status === 'active') evaporation(s, u.side, t.cargo, u.hex)
  }
}

export const transportChoices = {
  assignment: assignment.omit({ historicalPriority: true, sited: true }),
  handling, quantities, endpoint,
}
export const transport: RulePack = {
  initial: () => ({ transport: initial() }),
  orders: [
    order('transport.profile', ['setup', 'arrivals'], 'both', '53, 54.2, 59.45',
      z.strictObject({ truck: id, type: z.enum(types), cargo: quantities.default({}), host: id.optional() }), (s, actor, data) => {
        const u = unit(s, data.truck, actor)
        check(!s.registers.transport.trucks[u.id] && u.kind === 'truck', 'Requires a newly registered truck group')
        check(s.logistics || data.type === 'medium', '§32.51 Motorization points use the medium profile')
        const t = newTruck(data.type, truckOrigin(s, u))
        Object.assign(t.cargo, data.cargo)
        check(!hasCargo(t) || s.phase === 'setup', '§59.45 Free initial cargo only at setup')
        if (!s.logistics && hasCargo(t)) {
          check(data.host && t.cargo.stores === 0 && t.cargo.water === 0 &&
            t.cargo.ammo + Math.ceil(t.cargo.fuel / 3) <= u.toe, '§59.66 Attached initial loads are one ammo or three fuel per point')
        } else check(!data.host, '§59.66 Reserve host for initial motorization point loads')
        if (data.host) {
          const host = unit(s, data.host, actor)
          check(host.kind !== 'truck' && host.hex === u.hex, '§59.66 Require a parent at the same location')
        }
        checkCapacity(t, u.toe)
        u.motorized = true
        u.fuelRate = 1
        s.registers.transport.trucks[u.id] = t
        configure(s, u, data.host ? 'cargo' : 'convoy', data.host ?? null)
      }),
    order('transport.assign', ['setup', 'reorganization'], 'both', '8.9, 32.32, 53.1', assignment, assignTrucks),
    order('transport.load', ['distribution', 'movement', 'trucks'], 'both', '53.24–25', handling,
      (s, actor, d) => handle(s, actor, d, true), (s, a) => s.logistics && (s.phase === 'distribution' || a === s.phasing)),
    order('transport.unload', ['distribution', 'movement', 'trucks'], 'both', '53.24–25', handling,
      (s, actor, d) => handle(s, actor, d, false), (s, a) => s.logistics && (s.phase === 'distribution' || a === s.phasing)),
    split, move, salvage, abandon, recover, motor, transit, airlift, control, activate,
    order('transport.rail', 'rail', 'active', '8.7, 32.34, 54.3–4', railOrder, rail,
      (s, actor) => !closed(s) && (actor === 'cw' || s.logistics)),
  ],
  afterOrder(s, name, data) {
    const last = s.registers.transport.lastConvoy
    if (last?.group) {
      last.group = last.group.filter(id => s.units[id]?.status === 'active')
      if (last.group.length) last.truck = last.group[0]
      else s.registers.transport.lastConvoy = null
    }
    if (name === 'forces.deliver') {
      const { truck: key, lot } = data as { truck?: string, lot: string }
      const convoy = s.registers.transport.lastConvoy
      if (key && convoy?.truck === key) {
        const u = s.units[key]
        convoy.replacements = s.registers.forces.lots[lot].quantity >= Math.floor(u.toe * capacity[truckType(s, u)].infantry)
          ? 'all' : 'some'
      }
    }
    reconcileTrack(s)
    reconcileAttachments(s)
  },
  enter(s) {
    const r = s.registers.transport
    if (s.phase === 'declaration') {
      r.starts = {}
      for (const u of rosterValues(s.units)) if (u.status === 'active') r.starts[u.id] = u.hex
    }
    if (s.phase === 'organization' && s.logistics && s.pending.length === organization.length) evaporateCargo(s)
    if (s.phase === 'reserve' || s.phase === 'release' || s.phase === 'trucks') {
      for (const t of Object.values(r.trucks)) if (t.duty !== 'supply') t.moved = 0
    }
  },
  leave(s) {
    reconcileTrack(s)
    reconcileAttachments(s)
    const r = s.registers.transport
    if (s.phase === 'trucks') {
      r.lastConvoy = null
      r.routes = {}
    }
    if (s.phase === 'stores') evaporateCargo(s)
    if (s.phase === 'turnEnd') r.airlift = []
    if (s.phase === 'setup' || s.phase === 'arrivals') {
      r.byHost = {}
      for (const u of rosterValues(s.units)) if (u.kind === 'truck' && u.status === 'active') indexTruck(s, u.id, truck(s, u))
    }
    if (s.phase === 'stageEnd') {
      r.rail = emptyRail()
      r.starts = null
      r.carried = {}
      r.batches = []
      r.stranded = []
      for (const t of Object.values(r.trucks)) {
        t.remaining = {}
        t.handledInBox = false
        t.moved = 0
      }
    }
  },
}
