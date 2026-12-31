import { rosterValues } from '../rosters.ts'
import { z } from 'zod'
import { gunLots } from '../auxiliary.ts'
import {
  emptyStock, organization, phases, supplies,
  type Actor, type Depot, type Game, type Side, type Stock, type Supply, type Unit,
} from '../model.ts'
import { check, count, die, hex, id, order, positive, unit, weatherAt, type RulePack } from '../rules.ts'
import { spend } from '../units.ts'
import { counterBlocks, weaponBlock, type CounterBlock } from '../setup/oa.ts'
import { hexHasAmmo, isCombat } from '../world/board.ts'
import { cells, distance, isLand, place } from '../world/map.ts'
import { pathfinder } from '../world/paths.ts'
import { airBusy, airSite, fortBusy } from './engineering.ts'
import { effectiveLevel, stacking } from './forces.ts'
import { fighters, profileOf } from './movement.ts'
import { freeSupply } from './recon.ts'
import { firstLine, firstLineStock, truckType } from './transport.ts'

const siteSchema = z.enum(['city', 'village', 'other', 'box', 'loose'])
export type Site = z.infer<typeof siteSchema>

interface SupplyState {
  sites: Record<string, Site>
  excess: Record<string, Partial<Stock>>
  traces: Record<string, Record<string, { from: string, to: string, cost: number }>>
  emergencies: Record<string, Side>
  origins: Record<string, string>
  fuelPaid: Record<string, { rate: number, excess: boolean }>
  captured: string[]
  demolished: string[]
  attempted: string[]
  mustRetreat: Record<string, string>
  received: Record<Side, number>
  dummies: Record<Side, number>
}
declare module '../model.ts' {
  interface Registers { supply: SupplyState }
}

const stockSchema = z.strictObject({ fuel: count, ammo: count, stores: count, water: count }).partial()
const opPhases = phases.slice(phases.indexOf('organization'), phases.indexOf('stageEnd'))
const logistics = (s: Game) => s.logistics
const movingSide = (s: Game, actor: Actor) =>
  s.logistics && (s.phase === 'distribution' || (s.phase === 'reaction' ? actor !== s.phasing : actor === s.phasing))
const simplified = (s: Game) => !s.logistics
const normalized = (location: string) => location.replaceAll(' ', '').toUpperCase()
const baseHexes = [...place('cairo'), ...place('alexandria')]
const bases = new Set(['CAIRO', 'ALEXANDRIA', ...baseHexes])
const cities = new Set([...bases, 'BARDIA', 'C4321', 'BENGHAZI', 'A4827', 'HELWAN', 'E1430', 'TOBRUK', 'C4807'])

export function unlimitedBase(s: Game, side: Side, location: string): boolean {
  return s.logistics && side === 'cw' && bases.has(normalized(location))
}

export function siteAt(s: Game, location: string): Site {
  const key = normalized(location)
  const terrain = s.registers.engineering.sites[location]
  const mapped = s.world && cells.get(key)
  if (cities.has(key) || mapped?.terrain === 'city' || terrain?.city) return 'city'
  if (['TRIPOLI', 'TRIPOLITANIA', 'GABES', 'TUNIS', 'BIZERTA'].includes(key)) return 'box'
  if (s.registers.supply.sites[location] === 'loose') return 'loose'
  if (mapped) return mapped.settlement === 'village' ? 'village' : 'other'
  return s.registers.supply.sites[location] ?? (terrain?.village ? 'village' : 'other')
}

function facility(s: Game, location: string): boolean {
  return s.air && s.logistics && !!(airSite(s, location) || airSite(s, location, true))
}

function canUseField(s: Game, u: Unit, location: string): boolean {
  return u.kind === 'sgsu' || !facility(s, location) || s.registers.supply.emergencies[location] === u.side
}

function updateFields(s: Game) {
  if (!s.air || !s.logistics) return
  for (const d of Object.values(s.depots)) if (facility(s, d.hex)) {
    check(d.kind !== 'dummy', '§59.53 — cannot place an air facility over a dummy dump')
    if (isLoose(s, d)) delete s.registers.supply.sites[d.hex]
  }
}

export function isLoose(s: Game, depot: Depot): boolean {
  return siteAt(s, depot.hex) === 'loose'
}

const capacities: Partial<Record<Site | Depot['kind'], Stock>> = {
  village: { ammo: 2500, fuel: 8000, stores: 3000, water: 1000 },
  other:   { ammo: 1500, fuel: 5000, stores: 1000, water: 1000 },
  loose:   { ammo: 50, fuel: 0, stores: 50, water: 0 },
  regular: { ammo: 40, fuel: 60, stores: 0, water: 0 },
  depot:   { ammo: 40, fuel: 180, stores: 0, water: 0 },
  dummy: emptyStock(),
}

export function assertCapacity(s: Game, depot: Depot): void {
  const capacity = capacities[depot.kind === 'dump' ? siteAt(s, depot.hex) : depot.kind]
  for (const key of supplies) {
    const amount = depot.stock[key]
    check(Number.isSafeInteger(amount) && amount >= 0, 'Invalid ' + key + ' quantity in ' + depot.id)
    const opening = s.registers.supply.excess[depot.id]?.[key] ?? 0
    check(!capacity || amount <= Math.max(capacity[key], opening), '§§32.15, 47.14, 54.13 — ' + key + ' exceeds the capacity of ' + depot.id)
  }
}

export function checkStack(s: Game, location: string): void {
  const site = siteAt(s, location)
  if (site === 'box') return
  const stack = Object.values(s.depots).filter(d => d.hex === location)
  const extraDepot = Number(s.air && stack.some(d => d.kind === 'depot'))
  check(stack.length <= (site === 'city' ? 5 : 3) + extraDepot, '§§32.14, 47.82 — supply stack is full')
}

// Keep an air depot distinct from a regular supply counter only while it exceeds 60 FP.
export function normalize(s: Game, d: Depot): void {
  if (d.kind === 'depot' && d.stock.fuel <= 60) d.kind = 'regular'
  if (d.kind === 'regular' && d.stock.fuel === 0 && d.stock.ammo === 0) delete s.depots[d.id]
}

export function addDepot(s: Game, d: Depot, site?: Site, exception = false): void {
  check(!Object.hasOwn(s.depots, d.id) && !Object.hasOwn(s.registers.fleet.aboard, d.id), 'Supply ID already in use')
  check(d.kind === 'dummy' || (s.logistics ? d.kind === 'dump' : d.kind === 'regular' || (s.air && d.kind === 'depot')),
    '§§32, 47, 54 — supply counter does not belong to this mode')
  if (s.logistics) {
    check(!/(?:^|[ _-])(?:in[ _-]?)?transit(?:$|[ _-]|\d)/i.test(d.hex), '§54.13 — no supply dumps in transit boxes')
    check(d.kind !== 'dummy' || (site !== 'box' && siteAt(s, d.hex) !== 'box'), '§54.13 — no dummy dumps in holding boxes')
    check(!Object.values(s.depots).some(x => x.hex === d.hex), '§59.52 — combine supplies in one dump per hex')
    check(!facility(s, d.hex) || (d.kind !== 'dummy' && site !== 'loose'), '§59.53 — air facilities have real dumps')
  } else {
    check(d.kind === 'dummy' || d.stock.fuel + d.stock.ammo > 0, '§32.15 — empty supply counters are removed')
    check(site !== 'loose', '§32.15 — abstract supplies must be on a counter')
  }
  if (site) {
    check(site !== 'box' || !/^[A-E]\s?\d{4}$/i.test(d.hex), '§54.13 — map hex cannot be a holding box')
    const existing = s.registers.supply.sites[d.hex]
    check(!existing || existing === site || (s.logistics && (site === 'loose' || existing === 'loose')),
      'Supply location already has a terrain classification')
    s.registers.supply.sites[d.hex] = site
  }
  // §60.44 can exceed the normal capacity at set-up, e.g. 4,000 stores at Mersa Matruh.
  if (s.logistics && exception && s.phase === 'setup' && d.kind === 'dump' && !isLoose(s, d)) {
    const cap = capacities[siteAt(s, d.hex)]
    if (cap) for (const item of supplies) if (d.stock[item] > cap[item]) {
      (s.registers.supply.excess[d.id] ??= {})[item] = d.stock[item]
    }
  }
  assertCapacity(s, d)
  s.depots[d.id] = d
  normalize(s, d)
  if (!s.logistics) {
    if (!(exception && s.phase === 'setup')) checkStack(s, d.hex)
    if (d.kind === 'dummy') {
      const state = s.registers.supply
      check(state.dummies[d.side] < Math.floor(state.received[d.side] / 3) || (exception && s.phase === 'setup'),
        '§32.18 — add three real supply counters per dummy first')
      state.dummies[d.side]++
    } else s.registers.supply.received[d.side]++
  }
}

export function dumpRoom(s: Game, d: Depot, resource: Supply): number {
  if (d.kind === 'depot' || d.kind === 'dummy') return 0
  const limit = capacities[d.kind === 'dump' ? siteAt(s, d.hex) : d.kind]
  return Math.max(0, (limit?.[resource] ?? Number.MAX_SAFE_INTEGER) - d.stock[resource])
}

export function deposit(s: Game, d: Depot, resource: Supply, amount: number): void {
  check(Number.isSafeInteger(amount) && amount >= 0, 'Expected whole supply points')
  check(d.kind !== 'depot' && d.kind !== 'dummy', '§§47.14, 54.12 — depots and dummies cannot absorb supplies')
  check(amount <= dumpRoom(s, d, resource), '§54.13 — exceeds storage capacity')
  d.stock[resource] += amount
  assertCapacity(s, d)
}

const range = (u: Unit) => u.kind === 'sgsu' ? 15 : Math.ceil(u.cpa / 2)

// Only isolated rule tests use explicit path records. Matches price the real board.
function recordedTrace(s: Game, u: Unit, source: string, location: string): boolean {
  if (location === u.hex) return true
  if (s.logistics) return false
  const trace = s.registers.supply.traces[u.id]?.[source]
  return !!trace && trace.from === u.hex && trace.to === location && trace.cost <= range(u)
}

function specialSupply(s: Game, u: Unit): boolean {
  if (s.scenario === 'brevity') return true
  return s.phase !== 'construction' && (u.kind === 'raider' || freeSupply(s, u))
}

function airBase(s: Game, u: Unit, source?: string): boolean {
  if (!s.air || s.logistics || u.kind !== 'sgsu' || u.side !== 'cw') return false
  if (!source && bases.has(normalized(u.hex))) return true
  if (s.world) {
    const choices = source ? baseHexes.filter(h => normalized(source) === h) : baseHexes
    const near = choices.filter(h => distance(u.hex, h) <= 4 * range(u))
    return !!near.length && !!pathfinder(s, u.side).nearest(u.hex, near, 15)
  }
  const traced = s.registers.supply.traces[u.id] ?? {}
  return (source ? [source] : Object.keys(traced)).some(key =>
    bases.has(normalized(key)) && recordedTrace(s, u, key, key))
}

interface Pool { stock: Stock, depot?: Depot }

function payable(resource: Supply, amount: number, enough: boolean) {
  check(Number.isSafeInteger(amount) && amount >= 0, 'Expected whole supply points')
  check(enough, '§§32.16, 49–52 — insufficient accessible ' + resource + ' (need ' + amount + ')')
}

// Plan all debits first, so a rejected split draw cannot partially consume stock.
function debit(s: Game, pools: Pool[], resource: Supply, amount: number, next = 0): void {
  const available = pools.reduce((n, p) => n + p.stock[resource], 0)
  payable(resource, amount, available >= amount)
  if (next) {
    payable(resource, next, available - amount >= next)
    amount += next
  }
  for (const p of pools) {
    if (amount === 0) break
    const used = Math.min(amount, p.stock[resource])
    p.stock[resource] -= used
    amount -= used
    if (p.depot) normalize(s, p.depot)
  }
}

/** A query-local directory for a batch of draws with stationary units and
 * depots. Keep IDs in ledger order and look up live stock on every draw.
 * Abstract supply can draw remotely, so it always uses the full search. */
export function supplyIndex(s: Game) {
  if (!s.logistics) return
  const trucks = new Map<string, string[]>(), depots = new Map<string, string[]>()
  function add(to: Map<string, string[]>, at: string, key: string) {
    const list = to.get(at)
    if (list) list.push(key)
    else to.set(at, [key])
  }
  const fleet = s.registers.transport.trucks
  for (const key of Object.keys(fleet)) {
    const u = s.units[key]
    if (u && fleet[key].duty === 'cargo') add(trucks, u.hex, key)
  }
  for (const key of Object.keys(s.depots)) add(depots, s.depots[key].hex, key)
  return { trucks, depots }
}
export type SupplyIndex = ReturnType<typeof supplyIndex>

/** One bounded search covers every eligible remote depot. For an actual debit,
 * stop early when personal and local stocks suffice, or at the first goal
 * when every candidate has the necessary quantity. */
export function accessibleDepots(s: Game, u: Unit, source?: string, resource?: Supply, need = Infinity, index?: SupplyIndex): Depot[] {
  const local: Depot[] = [], remote: Depot[] = []
  const budget = range(u)
  const candidates = source ? [s.depots[source]]
    : index ? (index.depots.get(u.hex) ?? []).map(key => s.depots[key]) : Object.values(s.depots)
  for (const d of candidates) {
    if (!d || d.side !== u.side || d.kind === 'dummy' || (d.kind === 'depot' && u.kind !== 'sgsu')) continue
    if (resource && !d.stock[resource]) continue
    if (d.hex === u.hex) {
      if (canUseField(s, u, d.hex)) {
        local.push(d)
        if (resource) need -= d.stock[resource]
      }
    } else if (!s.logistics) {
      if (!s.world && recordedTrace(s, u, d.id, d.hex)) remote.push(d)
      // E-031 can halve a half-CP city entry on a track.
      if (s.world && distance(u.hex, d.hex) <= 4 * budget) remote.push(d)
    }
  }
  if (need <= 0 || !remote.length) return local
  if (!s.world) return local.concat(remote)
  if (!isLand(u.hex)) return local
  const finder = pathfinder(s, u.side)
  const mode = u.kind === 'infantry' && !u.motorized ? 'foot' : 'truck'
  if (resource && remote.every(d => d.stock[resource] >= need)) {
    const target = finder.nearest(u.hex, remote.map(d => d.hex), budget, mode)
    if (target) local.push(remote.find(d => d.hex === target.to)!)
    return local
  }
  const costs = finder.distances(u.hex, budget, mode)
  return local.concat(remote.filter(d => costs.has(d.hex)).sort((a, b) => costs.get(a.hex)! - costs.get(b.hex)!))
}

function poolsFor(s: Game, u: Unit, resource: Supply, source?: string, need = Infinity, index?: SupplyIndex): Pool[] {
  const pools: Pool[] = []
  // §59.66B attached initial supplies have priority even over an explicit source.
  if (!s.logistics) {
    for (const stock of firstLineStock(s, u, resource)) pools.push({ stock })
  }
  if (!source || !s.logistics) pools.push({ stock: u.stock })
  if (!source && s.logistics) {
    if (u.stock[resource] >= need) return pools
    // A split route draws from its original dump. Its own trucks move with it.
    const host = s.units[u.id] ?? u
    const trucks = index && (index.trucks.get(host.hex) ?? [])
    for (const stock of firstLineStock(s, host, resource, trucks)) pools.push({ stock })
  }
  for (const pool of pools) need -= pool.stock[resource]
  if (need > 0) for (const depot of accessibleDepots(s, u, source, resource, need, index)) pools.push({ stock: depot.stock, depot })
  return pools
}

export function availableStock(s: Game, u: Unit, resource: Supply, source?: string, index?: SupplyIndex): number {
  if (specialSupply(s, u) || airBase(s, u, source) || (!source && unlimitedBase(s, u.side, u.hex))) return Number.MAX_SAFE_INTEGER
  return poolsFor(s, u, resource, source, Infinity, index).reduce((n, p) => n + p.stock[resource], 0)
}

export function hasStock(s: Game, u: Unit, resource: Supply, amount: number, source?: string, index?: SupplyIndex): boolean {
  if (!amount || specialSupply(s, u) || airBase(s, u, source) || (!source && unlimitedBase(s, u.side, u.hex))) return true
  return poolsFor(s, u, resource, source, amount, index).reduce((n, pool) => n + pool.stock[resource], 0) >= amount
}

/** Reject a prospective charge with the same diagnostic as a real draw. */
export function checkDraw(s: Game, u: Unit, resource: Supply, amount: number, source?: string) {
  payable(resource, amount, hasStock(s, u, resource, amount, source))
}

export function draw(s: Game, u: Unit, resource: Supply, amount: number, source?: string, index?: SupplyIndex): void {
  if (amount === 0 || specialSupply(s, u) || airBase(s, u, source) || (!source && unlimitedBase(s, u.side, u.hex))) return
  debit(s, poolsFor(s, u, resource, source, amount, index), resource, amount)
}

/** A force with both gun and close-assault assignments makes two charges
 * against the same ordered local stores. Preserve which charge failed,
 * and debit neither until both fit. Abstract supply bills a unit just once. */
export function drawCombatAmmo(s: Game, u: Unit, guns: number, close: number, source?: string) {
  check(s.logistics, 'Separate ammunition charges require the logistics game')
  if (specialSupply(s, u) || (!source && unlimitedBase(s, u.side, u.hex))) return
  debit(s, poolsFor(s, u, 'ammo', source, guns + close), 'ammo', guns, close)
}

export function drawAt(s: Game, side: Side, location: string, resource: Supply, amount: number, source?: string): void {
  if (!source && unlimitedBase(s, side, location)) return
  const pools = Object.values(s.depots)
    .filter(d => d.side === side && d.hex === location && (!source || source === d.id) && d.kind !== 'depot' && d.kind !== 'dummy')
    .map(depot => ({ stock: depot.stock, depot }))
  debit(s, pools, resource, amount)
}

function company(s: Game, u: Unit): boolean {
  return effectiveLevel(s, u) === 'company'
}

function blocks(s: Game, u: Unit): CounterBlock[] {
  if (!s.registers.oa?.[u.id]) return []
  const list = counterBlocks(s, u)
  const guns = s.registers.forces.guns[u.id]
  if (guns?.quantity) for (const {model,points} of gunLots(guns)) list.push(weaponBlock(s, u, model, points))
  return list
}

/** §50.17, R-194. Each weapon carries one use of its most expensive action. */
export function ammoCapacity(s: Game, u: Unit): number {
  if (['truck', 'recovery', 'sgsu', 'raider'].includes(u.kind)) return 0
  const equipment = blocks(s, u)
  if (equipment.length) return equipment.reduce((sum, b) => {
    const heavy = b.heavyInfantry || ['tank', 'artillery', 'anti-tank', 'anti-air'].includes(b.type)
    const cost = b.barrage ? 4 : b.antiArmor ? 3 : b.antiAir || heavy ? 2 :
      b.attack || b.defense || b.type === 'infantry' ? 1 : 0
    return sum + b.points * cost
  }, 0)
  const p = s.registers.combat.profiles[u.id]
  const heavy = p?.heavyInfantry || u.kind === 'armor' || u.kind === 'gun'
  const cost = p?.barrage ? 4 : p?.antiArmor ? 3 : p?.flak || heavy ? 2 :
    p?.attack || p?.defense || u.kind === 'infantry' || u.kind === 'recce' ? 1 : 0
  return u.toe * cost
}

export function owesAmmo(s: Game, u: Unit): boolean {
  if (u.status !== 'active' || specialSupply(s, u)) return false
  if (s.registers.forces.guns[u.id]?.quantity) return true
  if (!u.toe) return false
  if (['infantry', 'gun', 'armor', 'recce'].includes(u.kind)) return true
  const p = s.registers.combat.profiles[u.id]
  return (u.kind === 'engineer' || u.kind === 'other' || (s.logistics && u.kind === 'hq')) &&
    !!(p?.attack || p?.defense || p?.barrage || p?.antiArmor || p?.flak)
}

export function outOfAmmo(s: Game, u: Unit): boolean {
  if (!owesAmmo(s, u)) return false
  if (s.world && s.logistics) return !hexHasAmmo(s, u.hex, u.side)
  return !hasStock(s, u, 'ammo', s.logistics ? 1 : ammoCost(s, u, 'assault', 1))
}

export function ammoCost(s: Game, u: Unit, kind: 'barrage' | 'antiArmor' | 'assault' | 'flak',
                         toe: number, heavyInfantry = false, halfSpent = false): number {
  if (!toe || specialSupply(s, u)) return 0
  if (!s.logistics) {
    if (kind === 'flak') return Number(u.kind === 'gun')
    if (!owesAmmo(s, u)) return 0
    const rate = (kind === 'barrage' ? 2 : 1) * (u.side === s.phasing ? 2 : 1)
    return company(s, u) ? (halfSpent ? Math.floor : Math.ceil)(rate / 2) : rate
  }
  const heavy = heavyInfantry || u.kind === 'gun' || u.kind === 'armor'
  return toe * ({ barrage: 4, antiArmor: 3, assault: heavy ? 2 : 1, flak: 2 })[kind]
}

function abstractRate(s: Game, u: Unit): number {
  if (u.kind === 'armor') return company(s, u) ? 1 : 2
  if (company(s, u)) return 0
  // Transport charges real supply units independently in transport.motor.
  return Number(u.kind === 'gun' || u.kind === 'recce' ||
    (u.motorized && (u.kind === 'infantry' || u.kind === 'engineer')))
}

export function fuelCost(s: Game, u: Unit, cp: number, previousCp = 0): number {
  if (cp === 0 || specialSupply(s, u)) return 0
  check(cp > 0 && previousCp >= 0, '§49.13 — invalid movement cost')
  if (!s.logistics) {
    const paid = s.registers.supply.fuelPaid[u.id]
    const over = u.cp + cp > u.cpa
    return (Number(!paid?.excess && over) + Number(!paid)) * liveRate(s, u)
  }
  // §49.13–16. Splitting a route for an interrupt must not restart the five-CP block.
  const blocks = Math.ceil((previousCp + cp) / 5) - Math.ceil(previousCp / 5)
  return blocks * fuelPerBlock(s, u)
}

function atOrigin(s: Game, u: Unit, previousCp: number): Unit {
  const origin = s.logistics && previousCp > 0 && s.registers.supply.origins[u.id]
  return origin ? { ...u, hex: origin } : u
}

export function canFuelMove(s: Game, u: Unit, cp: number, previousCp = 0, source?: string): boolean {
  return hasStock(s, atOrigin(s, u, previousCp), 'fuel', fuelCost(s, u, cp, previousCp), source)
}

/** Evaluate many move options on one unmodified board. Reverse searches price
 * every origin once. Only a charge requiring several depots needs a forward
 * search. Never reuse a probe across orders, even when the unit stays put. */
export function supplyProbe(s: Game, side: Side) {
  let finder: ReturnType<typeof pathfinder> | undefined
  const stock = supplyIndex(s)
  let max = 25
  if (!stock) for (const u of rosterValues(s.units)) if (u.side === side) max = Math.max(max, range(u))
  const sources = new Map<Supply, Map<string, number>>()
  const coverage = new Map<string, Map<string, number>>()
  const personal = new Map<string, number>()
  const travel = new Map<string, Map<string, number>>()

  function enough(u: Unit, resource: Supply, amount: number, source?: string): boolean {
    if (!amount) return true
    if (!s.world || s.logistics || source || u.side !== side || u.kind === 'sgsu' || range(u) > max) {
      return hasStock(s, u, resource, amount, source, stock)
    }
    if (specialSupply(s, u)) return true
    const key = u.id + '|' + u.hex + '|' + resource
    if (!personal.has(key)) personal.set(key, firstLineStock(s, u, resource)
      .reduce((n, stock) => n + stock[resource], u.stock[resource]))
    let need = amount - personal.get(key)!
    if (need <= 0) return true
    let totals = sources.get(resource)
    if (!totals) {
      totals = new Map<string, number>()
      for (const d of Object.values(s.depots)) {
        if (d.kind !== 'regular' || d.side !== side || !d.stock[resource]) continue
        totals.set(d.hex, (totals.get(d.hex) ?? 0) + d.stock[resource])
      }
      sources.set(resource, totals)
    }
    if ((totals.get(u.hex) ?? 0) >= need) return true
    if (!totals.size || !isLand(u.hex)) return false
    const mode = u.kind === 'infantry' && !u.motorized ? 'foot' : 'truck'
    const budget = range(u)
    finder ??= pathfinder(s, side)
    const targets: string[] = []
    for (const [at, total] of totals) if (total >= need) targets.push(at)
    // For most games every source can satisfy either a one- or two-point
    // charge. Reuse that search across charges and both supply types.
    const label = mode + ':' + targets.join('|')
    if (!coverage.has(label)) {
      coverage.set(label, finder.toAny(targets, max, mode))
    }
    if ((coverage.get(label)!.get(u.hex) ?? Infinity) <= budget) return true
    if (targets.length === totals.size || totals.size === 1) return false
    const start = mode + ':' + u.hex
    if (!travel.has(start)) travel.set(start, finder.distances(u.hex, max, mode))
    const costs = travel.get(start)!
    for (const [at, total] of totals) {
      if (at === u.hex || (costs.get(at) ?? Infinity) <= budget) need -= total
      if (need <= 0) return true
    }
    return false
  }
  return {
    stock,
    hasStock: enough,
    canFuelMove(u: Unit, cp: number, previousCp = 0, source?: string) {
      return enough(atOrigin(s, u, previousCp), 'fuel', fuelCost(s, u, cp, previousCp), source)
    },
  }
}

export function fuelMove(s: Game, u: Unit, cp: number, previousCp: number, source?: string): void {
  const cost = fuelCost(s, u, cp, previousCp)
  const reg = s.registers.supply
  if (cost) draw(s, atOrigin(s, u, previousCp), 'fuel', cost, source)
  if (s.logistics && cp > 0 && previousCp === 0) reg.origins[u.id] = u.hex
  if (!s.logistics && cost) reg.fuelPaid[u.id] = { rate: liveRate(s, u), excess: u.cp + cp > u.cpa }
}

export function evaporation(s: Game, side: Side, stock: Stock, location: string): void {
  if (!s.logistics) return
  const weekly = s.phase === 'stores'
  if (!weekly && (s.weather.A !== 'hot' || siteAt(s, location) === 'box')) return
  const rate = weekly ? (side === 'cw' && s.turn <= 46 ? 9 : 6) : 5
  for (const key of ['fuel', 'water'] as const) stock[key] -= Math.floor(stock[key] * rate / 100)
}

export function convertCaptured(s: Game, stock: Stock): void {
  if (!s.logistics) return
  stock.ammo = Math.ceil(stock.ammo / 3)
  stock.stores = Math.ceil(stock.stores / 2)
}

export function captureAt(s: Game, u: Unit, location: string): void {
  if (s.logistics && siteAt(s, location) === 'box') return
  for (const d of Object.values(s.depots)) {
    if (d.hex !== location || d.side === u.side) continue
    if (d.kind === 'dummy') delete s.depots[d.id]
    else if (s.world ? isCombat(s, u) : fighters(u)) {
      d.side = u.side
      convertCaptured(s, d.stock)
      s.registers.supply.captured.push(d.id)
    }
  }
}

function owned(s: Game, side: Side, key: string): Depot {
  const d = s.depots[key]
  check(d?.side === side, 'Requires a friendly supply counter: ' + key)
  return d
}

function liveRate(s: Game, u: Unit): number {
  const mobility = profileOf(s, u)
  if (mobility === 'camel' || (s.logistics && mobility === 'motorcycle')) return 0
  return s.logistics ? u.fuelRate : abstractRate(s, u)
}

function fuelPerBlock(s: Game, u: Unit): number {
  const rate = liveRate(s, u)
  if (!rate && !s.registers.forces.guns[u.id]?.quantity) return 0
  const equipment = blocks(s, u)
  return equipment.length ? equipment.reduce((n, b) => n + b.points * b.fuelRate, 0) : Math.round(u.toe * rate)
}

const add = order('supply.add', ['setup', 'arrivals'], 'both', '32.1, 47.1, 54.1, 59.5–6',
  z.strictObject({
    id, hex, kind: z.enum(['dump', 'regular', 'depot', 'dummy']),
    site: siteSchema.optional(), stock: stockSchema.default({}), scenarioException: z.boolean().default(false),
  }), (s, actor, data) => {
    check(s.phase === 'setup' || (!s.logistics && data.kind === 'dummy' && !data.scenarioException),
      '§32.18 — only earned dummies can be added by hand after setup')
    const initial = data.kind === 'regular' || data.kind === 'depot' ? capacities[data.kind] : emptyStock()
    const stock = { ...emptyStock(), ...initial, ...data.stock }
    addDepot(s, { id: data.id, hex: data.hex, side: actor, kind: data.kind, stock }, data.site, data.scenarioException)
  }, (s, actor) => s.phase === 'setup' || (!s.logistics && actor !== 'referee' &&
    3 * (s.registers.supply.dummies[actor] + 1) <= s.registers.supply.received[actor]))

// §24.9 permits leaving limited loose supplies without first constructing a dump.
const cache = order('supply.cache', ['distribution', 'movement', 'trucks'], 'both', '24.9, 54.11–13',
  z.strictObject({ id, unit: id }), (s, actor, data) => {
    const u = unit(s, data.unit, actor)
    const site = siteAt(s, u.hex)
    addDepot(s, { id: data.id, side: actor, hex: u.hex, kind: 'dump', stock: emptyStock() },
      site === 'city' || site === 'box' || facility(s, u.hex) ? site : 'loose')
  }, movingSide)

const build = order('supply.build', 'construction', 'both', '24.9, 54.1', z.strictObject({
  unit: id, id, dummy: z.boolean().default(false), site: z.enum(['other', 'village']).default('other'),
  clearOfEnemyZoc: z.literal(true),
}), (s, actor, data) => {
  const u = unit(s, data.unit, actor)
  check(u.toe > 0, '§24.9 — needs a builder with at least one TOE point')
  check(!u.work && !u.pinned && !u.airPinned && !fortBusy(s, u.hex),
    '§24 — construction precluded by work in progress or pinning')
  check(!['rain', 'sand'].includes(weatherAt(s, u.hex)), '§24.22 — no construction in storms')
  check(!['box', 'city'].includes(siteAt(s, u.hex)) && !facility(s, u.hex), '§§36.17, 54.11 — use the natural dump')
  const existing = Object.values(s.depots).find(d => d.hex === u.hex)
  if (existing) check(existing.id === data.id && existing.side === actor && isLoose(s, existing) && !data.dummy,
    '§24.9 — only a friendly loose cache can be upgraded')
  if (data.dummy) {
    check(!airBusy(s, u.hex), '§59.53 — air facility under construction here')
    const all = Object.values(s.depots).filter(d => d.side === actor)
    const real = all.filter(d => d.kind === 'dump' && !isLoose(s, d) && siteAt(s, d.hex) !== 'box').length
    check((all.filter(d => d.kind === 'dummy').length + 1) * 2 <= real, '§24.17 — too many dummy dumps')
  } else draw(s, u, 'stores', 10)
  spend(u, data.dummy ? 2 : 3)
  if (existing) s.registers.supply.sites[u.hex] = data.site
  else addDepot(s, { id: data.id, side: actor, hex: u.hex, kind: data.dummy ? 'dummy' : 'dump', stock: emptyStock() }, data.site)
}, logistics)

const emergency = order('supply.emergency', ['stores', ...opPhases, 'stageEnd'], 'both', '36.17',
  z.strictObject({ depot: id, emergency: z.literal(true) }), (s, actor, data) => {
    const d = owned(s, actor, data.depot)
    check(facility(s, d.hex), '§36.17 — requires an air facility')
    s.registers.supply.emergencies[d.hex] = actor
  }, (s, actor) => s.logistics && s.air && Object.values(s.depots).some(d => d.side === actor && facility(s, d.hex)))

const trace = order('supply.trace', [...opPhases, 'strategicMaintenance'], 'both', '32.16, 47.12–13',
  z.strictObject({ unit: id, source: id, cp: z.number().positive().max(1000), clearRoute: z.literal(true) }),
  (s, actor, data) => {
    const u = unit(s, data.unit, actor)
    const isBase = u.kind === 'sgsu' && s.air && actor === 'cw' && bases.has(normalized(data.source))
    const d = isBase ? null : owned(s, actor, data.source)
    check(!d || (d.kind !== 'dummy' && (d.kind !== 'depot' || u.kind === 'sgsu')),
      '§47.14 — this counter cannot supply that unit')
    const to = d?.hex ?? data.source
    check(to !== u.hex, '§32.16 — no trace needed in the same hex')
    check(data.cp <= (u.kind === 'sgsu' ? 15 : Math.ceil(u.cpa / 2)), '§§32.16, 47.13 — supply line too long')
    const traces = s.registers.supply.traces[u.id] ??= {}
    traces[data.source] = { from: u.hex, to, cost: data.cp }
  }, s => !s.world && simplified(s))

const transfer = order('supply.transfer', ['organization', 'distribution', 'reorganization'], 'both', '32.15, 47.14, 48',
  z.strictObject({ from: id, to: id, resource: z.enum(supplies), amount: positive }), (s, actor, data) => {
    const from = owned(s, actor, data.from)
    const to = owned(s, actor, data.to)
    check(from !== to && from.hex === to.hex, '§32.15 — use distinct counters in the same hex')
    check(from.kind !== 'depot' && from.kind !== 'dummy', '§47.14 — depots cannot redistribute stock')
    const carried = s.registers.transport.carried[from.id]
    check(carried !== 'air' && carried !== 'rail', '§§32.37, 54.35 — may consume but not redistribute newly airlifted or railed stock')
    drawAt(s, actor, from.hex, data.resource, data.amount, from.id)
    deposit(s, to, data.resource, data.amount)
  }, simplified)

export function tankCapacity(s: Game, u: Unit): number {
  if (u.kind === 'truck') return u.toe * (truckType(s, u) === 'light' ? 8 : 6)
  if (!liveRate(s, u) && !s.registers.forces.guns[u.id]?.quantity) return 0
  const equipment = blocks(s, u)
  if (equipment.length) return equipment.reduce((sum, b) => sum + b.points * Math.ceil(b.cpa / 5) * b.fuelRate, 0)
  return Math.ceil(u.cpa / 5) * fuelPerBlock(s, u)
}

const refill = order('supply.refill', ['distribution', 'movement', 'reaction', 'trucks'], 'both', '49.14–16, 50.17',
  z.strictObject({
    unit: id, source: id.optional(), resource: z.enum(['fuel', 'ammo']), amount: positive,
    action: z.enum(['barrage', 'antiArmor', 'assault', 'flak']).default('assault'), heavyInfantry: z.boolean().default(false),
  }), (s, actor, data) => {
    const u = unit(s, data.unit, actor)
    if (s.phase !== 'distribution') {
      check(data.resource === 'fuel', '§48 — reload ammunition in distribution')
      const origin = s.registers.supply.origins[u.id]
      check(!origin || origin === u.hex, '§49.16 — refuel before leaving the segment origin')
    }
    check(data.resource !== 'ammo' || u.kind !== 'truck', '§53.24 — use transport.load for truck cargo')
    const cap = data.resource === 'fuel' ? tankCapacity(s, u) :
      s.world ? ammoCapacity(s, u) : ammoCost(s, u, data.action, u.toe, data.heavyInfantry)
    check(data.amount + u.stock[data.resource] <= cap, '§§49.14, 50.17 — cannot carry that much')
    if (data.source || !unlimitedBase(s, actor, u.hex)) {
      // Replenishment can use first-line loads, but must never debit the
      // recipient's existing personal stock and then credit it straight back.
      const cargo = data.source ? [] : firstLineStock(s, u, data.resource)
      const pools: Pool[] = cargo.map(stock => ({ stock }))
      if (cargo.reduce((n, stock) => n + stock[data.resource], 0) < data.amount) {
        check(canUseField(s, u, u.hex), '§36.17 — declare an emergency to draw on an airfield dump')
        for (const depot of accessibleDepots(s, u, data.source, data.resource)) pools.push({ stock: depot.stock, depot })
      }
      debit(s, pools, data.resource, data.amount)
    }
    u.stock[data.resource] += data.amount
  }, movingSide)

const siphon = order('supply.siphon', ['movement', 'reaction', 'trucks'], 'both', '49.17', z.strictObject({
  from: id, marker: z.boolean().default(false), to: id, amount: positive, emergency: z.literal(true),
}), (s, actor, data) => {
  const receiver = unit(s, data.to, actor)
  check(receiver.stock.fuel === 0 && data.amount <= tankCapacity(s, receiver), '§49.17 — empty tank with sufficient capacity required')
  check(!availableStock(s, receiver, 'fuel'), '§49.17 — use the fuel already available here')
  if (data.marker) {
    const m = s.registers.breakdown.markers[data.from]
    check(m && !m.destroyed && m.hex === receiver.hex && m.fuel >= data.amount, '§49.17 — requires fuel in a local disabled vehicle')
    m.fuel -= data.amount
  } else {
    const donor = unit(s, data.from, actor)
    check(donor.hex === receiver.hex && donor.stock.fuel >= data.amount, '§49.17 — needs enough fuel in a local donor')
    spend(donor, 3)
    donor.stock.fuel -= data.amount
  }
  spend(receiver, 3)
  receiver.stock.fuel += data.amount
}, movingSide)

// Resolve all counters in the hex in one event. The half-CPA cost applies once.
const scuttle = order('supply.scuttle', 'movement', 'active', '32.17', z.strictObject({
  hex, rolls: z.record(id, die),
}), (s, actor, data) => {
  check(!s.registers.movement.started, '§32.17 — scuttle before moving any unit')
  const targets = Object.values(s.depots).filter(d => d.side === actor && d.hex === data.hex)
  const crew = rosterValues(s.units).filter(u => u.side === actor && u.status === 'active' && u.hex === data.hex)
  check(targets.length && targets.length === Object.keys(data.rolls).length && crew.length,
    '§32.17 — a unit and one die per counter are required')
  const mod = Number(crew.reduce((n, u) => n + stacking(s, u), 0) <= 1)
  for (const u of crew) spend(u, Math.ceil(u.cpa / 2))
  for (const d of targets) {
    check(data.rolls[d.id] && !s.registers.supply.attempted.includes(d.id), '§32.17 — one attempt per counter per movement')
    s.registers.supply.attempted.push(d.id)
    if (data.rolls[d.id] + mod <= 3) delete s.depots[d.id]
  }
}, simplified)

const blow = order('supply.demolish', opPhases, 'both', '54.14, 54.17', z.strictObject({
  unit: id, depot: id, die, thirds: z.int().min(1).max(3).default(1), distantEnemy: z.boolean(),
}), (s, actor, data) => {
  const u = unit(s, data.unit, actor)
  const d = owned(s, actor, data.depot)
  const state = s.registers.supply
  const retreating = actor !== (s.phasing ?? s.first)
  check(!retreating || (s.phase === 'retreat' && data.thirds === 1 && !u.pinned && !u.airPinned &&
    !firstLine(s, u) && u.kind !== 'raider' && !s.registers.combat.retreated.includes(u.id)),
    '§54.14 — non-phasing demolition only by a unit still eligible to retreat')
  check(d.hex === u.hex && d.kind === 'dump' && !isLoose(s, d) && siteAt(s, d.hex) !== 'box' && u.kind !== 'gun' && u.cpa > 0,
    '§54.14 — non-gun unit required at the supply dump')
  check(!state.demolished.includes(d.id), '§54.14 — attempt already made in this player turn')
  const cp = Math.ceil(u.cpa * data.thirds / 3)
  check(u.cp + cp <= u.cpa, '§54.14 — demolition cannot exceed CPA')
  spend(u, cp)
  state.demolished.push(d.id)
  if (retreating) state.mustRetreat[u.id] = u.hex
  const total = supplies.reduce((n, key) => n + d.stock[key], 0)
  const size = stacking(s, u) <= 1 ? -1 : effectiveLevel(s, u) === 'division' ? 1 : 0
  const site = siteAt(s, d.hex) === 'city' ? -2 : total <= 500 ? 1 : total >= 4000 ? -1 : 0
  const contact = state.captured.includes(d.id) ? 1 : data.distantEnemy ? -1 : 0
  const roll = data.die + data.thirds - 1 + size + site + contact
  // September errata zeroes the -1 column and restores 100% at +7.
  const pct = [0, 10, 20, 33, 50, 75, 100][Math.max(0, Math.min(6, roll))]
  for (const key of supplies) d.stock[key] -= Math.floor(d.stock[key] * pct / 100)
}, (s, actor) => s.logistics && (s.phase === 'retreat' || actor === (s.phasing ?? s.first)) &&
  Object.values(s.depots).some(d => d.side === actor && d.kind === 'dump' && !isLoose(s, d) && siteAt(s, d.hex) !== 'box'))

// Orders and phase exits can both spend CPs (e.g. simultaneous combat).
function settleOverrun(s: Game) {
  if (s.logistics) return
  for (const [key, fuel] of Object.entries(s.registers.supply.fuelPaid)) {
    const u = s.units[key]
    if (!fuel.excess && u?.status === 'active' && u.cp > u.cpa) {
      draw(s, u, 'fuel', fuel.rate)
      fuel.excess = true
    }
  }
}

function stageState() {
  return { traces: {}, emergencies: {}, origins: {}, fuelPaid: {}, captured: [], demolished: [], attempted: [], mustRetreat: {} }
}

export const supply: RulePack = {
  initial: () => ({
    supply: { ...stageState(), sites: {}, excess: {}, received: { axis: 0, cw: 0 }, dummies: { axis: 0, cw: 0 } },
  }),
  orders: [add, cache, build, emergency, trace, transfer, refill, siphon, scuttle, blow],
  enter(s) {
    const state = s.registers.supply
    if (s.phase === 'constructionComplete') updateFields(s)
    if (s.phase === 'reserve' && s.first !== s.phasing) state.demolished = []
    if (s.phase === 'reserve' || s.phase === 'release') {
      state.origins = {}
      state.attempted = []
    }
    if (s.phase === 'organization' && s.logistics && s.pending.length === organization.length) {
      // §29.34 excludes fuel in vehicle tanks and water already in radiators.
      for (const d of Object.values(s.depots)) evaporation(s, d.side, d.stock, d.hex)
    }
  },
  afterOrder(s, name) {
    settleOverrun(s)
    if (name === 'air.base' || name === 'engineering.site') updateFields(s)
  },
  leave(s) {
    settleOverrun(s)
    const state = s.registers.supply
    if (s.phase === 'stores' && s.logistics) {
      for (const d of Object.values(s.depots)) evaporation(s, d.side, d.stock, d.hex)
      for (const u of rosterValues(s.units)) if (u.status === 'active') evaporation(s, u.side, u.stock, u.hex)
      for (const m of Object.values(s.registers.breakdown.markers)) {
        const stock = { ...emptyStock(), fuel: m.fuel }
        evaporation(s, m.side, stock, m.hex)
        m.fuel = stock.fuel
      }
    }
    if (s.phase === 'retreat') {
      for (const [key, location] of Object.entries(state.mustRetreat)) {
        const u = s.units[key]
        check(u?.status !== 'active' || u.hex !== location, '§54.14 — ' + key + ' must vacate after demolition')
      }
      state.mustRetreat = {}
    }
    state.captured = []
    if (s.phase === 'stageEnd') Object.assign(state, stageState())
  },
}
