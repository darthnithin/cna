import chart from '../../data/tables/truck-characteristics.json' with { type: 'json' }
import type { Decision, PlayerPort } from '../match.ts'
import { other, supplies, type Stock, type Supply, type Unit } from '../model.ts'
import type { Observation } from '../observation.ts'
import { cell, isLand, distance } from '../world/map.ts'
import { objectives } from './goals.ts'

type Truck = Observation['registers']['transport']['trucks'][string]
type Board = Pick<Observation, 'actor' | 'units' | 'enemy' | 'scenario' | 'control' | 'deployment'> & {
  registers: Pick<Observation['registers'], 'transport' | 'forces'>
}
const capacities = new Map(chart.rows.map(row => [row.truck, row.supply_points]))
const combat = (u: Unit) => u.status === 'active' && u.toe > 0 &&
  (u.kind === 'infantry' || u.kind === 'armor' || u.kind === 'recce' || u.kind === 'gun')
const carrier = (v: Pick<Board, 'units'>, id: string) => v.units[id].status === 'active' && isLand(v.units[id].hex)

// §54.2 rounds each commodity up separately. Allocate entire truck points
// first, then price the manifest. The vehicle's own tank is a separate stock.
export function manifest(t: Truck, points: number, stationary: boolean): Stock {
  const water = Math.ceil(points * (stationary ? .34 : .19))
  const fuel = Math.ceil(points * (stationary ? .07 : .14))
  const ammo = Math.ceil(points * .14)
  return cargoByPoints(t, points, fuel, water, ammo)
}

export function cargoByPoints(t: Truck, points: number, fuel: number, water: number, ammo: number): Stock {
  const cap = capacities.get(t.type)!
  const stores = points - water - fuel - ammo
  return { fuel: fuel * cap.fuel, water: water * cap.water, ammo: ammo * cap.ammo, stores: stores * cap.stores }
}

function root(v: Board, id: string) {
  const links = v.registers.forces.attached
  while (links[id]) id = links[id]
  return id
}

function screens(v: Board, goals: readonly string[]) {
  const result: Decision[] = []
  const fixed = new Set<string>()
  const groups = (v.deployment ?? []).map(d => ({ ids: d.unitIds, area: new Set(d.hexes) }))
  const parents = new Set(Object.values(v.registers.forces.attached))
  const own = Object.values(v.units).filter(combat)
  // Prefer a small, independent detachment for an uncontested post. Never
  // abandon a different objective or silently take its parent on the march.
  for (const hex of goals) {
    if (own.some(u => u.hex === hex) || v.control[hex] === other(v.actor) ||
        v.enemy.units.some(u => distance(hex, u.hex) < 2)) continue
    const candidates = groups.filter(g => g.area.has(hex)).flatMap(g => g.ids.map(id => v.units[id]))
      .filter(u => combat(u) && !u.work && !fixed.has(u.id) && !goals.includes(u.hex) &&
        !parents.has(u.id) && root(v, u.id) === u.id)
    const cost = (u: Unit) => u.toe * 4 + Number(u.kind !== 'infantry') * 3 + u.cpa / 10
    const garrison = candidates.sort((a, b) => cost(a) - cost(b))[0]
    if (garrison) {
      fixed.add(garrison.id)
      result.push({ name: 'setup.deploy', data: { placements: [{ unit: garrison.id, hex }] } })
    }
  }
  return result
}

function* convoys(p: PlayerPort, goals: readonly string[]): Generator<Decision> {
  const v = p.view(['transport','forces','air'])
  const airfields = new Set(Object.values(v.registers.air.bases).map(b => b.hex))
  const supply = Object.entries(v.registers.transport.trucks).filter(([id, t]) => t.duty === 'convoy' && carrier(v, id))
  const reserved = new Set<string>()
  for (const to of goals) {
    if (!Object.values(v.units).some(u => u.hex === to && combat(u)) ||
        supply.some(([id]) => v.units[id].hex === to) || v.enemy.units.some(u => distance(to, u.hex) < 2)) continue
    // Try one representative per printed allotment and truck class before
    // another from the same pool. Let the host check area and quota rules.
    const pool = (id: string) => id.split(':').slice(0, 4).join(':')
    const candidates = supply.filter(([id]) => !reserved.has(id) && !goals.includes(v.units[id].hex) &&
      (airfields.has(to) || !id.includes(':air:')))
    const capacity = ([id, t]: [string, Truck]) => v.units[id].toe * capacities.get(t.type)!.stores
    candidates.sort((a,b) => capacity(b) - capacity(a) || distance(v.units[a[0]].hex, to) - distance(v.units[b[0]].hex, to))
    const seen = new Set<string>()
    for (const [truck, t] of candidates) {
      const key = pool(truck) + ':' + t.type
      if (seen.has(key)) continue
      seen.add(key)
      const order = { name: 'setup.convoy', data: { truck, to } }
      if (!p.validate(order).ok) continue
      reserved.add(truck)
      yield order
      break
    }
  }
}

function loads(v: Board, goals: readonly string[]) {
  const trucks = v.registers.transport.trucks
  const priority = (id: string) => (goals.includes(v.units[id].hex) ? 100 : 0) + v.units[id].toe
  const selected = Object.keys(trucks).filter(id => carrier(v, id) && v.units[id].toe >= 8 &&
    (trucks[id].duty === 'cargo' || trucks[id].duty === 'convoy'))
    .sort((a, b) => priority(b) - priority(a)).slice(0, 42)
  return selected.map(truck => {
    const u = v.units[truck]
    const cargo = manifest(trucks[truck], u.toe, goals.includes(u.hex))
    return { name: 'setup.load', data: { truck, cargo } }
  })
}

// Recheck the position after deployments and again after choosing truck
// locations. Only use the carriers actually present at each location.
function* legal(p: PlayerPort, orders: Decision[]) {
  for (const order of orders) if (p.validate(order).ok) yield order
}

function* opening(p: PlayerPort, goals: readonly string[]): Generator<Decision> {
  const view = () => p.view(['transport', 'forces'])
  yield* legal(p, screens(view(), goals))
  yield* convoys(p, goals)
  yield* legal(p, loads(view(), goals))
}

function assign(v: Board, goals: readonly string[]) {
  const orders: Decision[] = []
  const trucks = Object.entries(v.registers.transport.trucks)
  const covered = new Set(trucks.flatMap(([id, t]) => t.host && t.duty === 'cargo' && t.cargo.stores >= 40 &&
    carrier(v, id) ? [root(v, t.host)] : []))
  for (const hex of goals) {
    const posts = Object.values(v.units).filter(u => u.hex === hex && combat(u) && !u.work)
      .sort((a,b) => a.toe - b.toe || a.cpa - b.cpa)
    const supply = trucks.filter(([id, t]) => t.duty === 'convoy' && t.cargo.stores > 0 &&
      v.units[id].hex === hex && carrier(v, id)).sort((a, b) => b[1].cargo.stores - a[1].cargo.stores)
    for (const u of posts) {
      if (covered.has(root(v, u.id))) continue
      const next = supply.shift()
      if (!next) break
      covered.add(root(v, u.id))
      orders.push({ name: 'transport.assign', data: { trucks: [next[0]], duty: 'cargo', target: u.id } })
    }
  }
  return orders
}

function urgent(p: PlayerPort, goals: readonly string[]) {
  const v = p.view(['rations','supply','engineering'])
  // §36.17. Preserve air supplies unless a garrison would go short.
  return Object.values(v.depots).filter(d => goals.includes(d.hex) && d.kind === 'dump' &&
      (d.stock.water || d.stock.stores) && !v.registers.supply.emergencies[d.hex] &&
      v.registers.engineering.sites[d.hex]?.air &&
      Object.values(v.units).some(u => u.hex === d.hex && combat(u) &&
        (v.registers.rations.units[u.id]?.stores === 'short' || v.registers.rations.units[u.id]?.water === 'short')))
    .map(d => ({ name: 'supply.emergency', data: { depot: d.id } }))
}

export function quartermaster(posts: Set<string>) {
  let goals: string[] | undefined, enabled = false
  let key = '', queue: Iterator<Decision>
  return (p: PlayerPort, s: ReturnType<PlayerPort['status']>): Decision | undefined => {
    if (s.interrupt || !['setup', 'reorganization', 'stores', 'water'].includes(s.phase)) return
    if (!goals) {
      const v = p.view([])
      enabled = v.logistics && v.scenario !== 'last-chance'
      goals = objectives(v.scenario, p.side).sort((a,b) => b.weight - a.weight).map(g => g.hex)
    }
    if (!enabled) return
    const phase = [s.turn, s.stage, s.phase].join('/')
    if (key !== phase) {
      key = phase
      if (s.phase === 'setup') queue = opening(p, goals)
      else if (s.phase === 'reorganization' && s.orders.includes('transport.assign')) {
        const v = p.view(['transport','forces'])
        queue = legal(p, assign(v, goals))
      } else queue = legal(p, s.orders.includes('supply.emergency') ? urgent(p, goals) : [])
    }
    const next = queue.next()
    if (next.done) return { name: 'pass' }
    const order = next.value
    if (order.name === 'transport.assign' && typeof order.data?.target === 'string') posts.add(order.data.target)
    return order
  }
}

// Restore first-line stocks during distribution. A unit can survive the
// current stage by drawing directly from an air facility during an emergency,
// but its attached column must be ready when the emergency ends.
function* replenish(p: PlayerPort, goals: Set<string>): Generator<Decision> {
  const v = p.view(['transport','engineering','supply','rations'])
  if (!v.logistics) return
  const carriers = Object.entries(v.registers.transport.trucks)
    .filter(([id, t]) => t.duty === 'cargo' && t.host && carrier(v, id) && goals.has(v.units[id].hex) &&
      v.units[t.host]?.status === 'active' && v.units[t.host].hex === v.units[id].hex && v.units[id].toe >= 4)
    .sort(([a], [b]) => v.units[b].toe - v.units[a].toe)
  const budget = new Map<string, number>()
  const authorized = new Set(Object.keys(v.registers.supply.emergencies))
  const sources = new Map(Object.values(v.depots).filter(d => d.kind === 'dump').map(d => [d.hex, d]))
  const order: Supply[] = ['stores', 'ammo', 'water', 'fuel']
  for (const [truck, t] of carriers) {
    const { hex, toe } = v.units[truck]
    const n = budget.get(hex) ?? 0
    if (n >= 2) continue
    budget.set(hex, n + 1)
    const depot = sources.get(hex), site = v.registers.engineering.sites[hex]
    const well = v.registers.rations.wells[hex]
    const collect = !well?.depleted && !well?.poisoned && (cell(hex).settlement ||
      v.registers.rations.pipes[hex] || site?.rail)
    const cargo = { ...t.cargo }, target = manifest(t, toe, true), cap = capacities.get(t.type)!
    for (const resource of order) {
      if (2 * cargo[resource] > target[resource]) continue
      const otherSlots = supplies.reduce((total, k) =>
        total + (resource === k ? 0 : Math.ceil(cargo[k] / cap[k])), 0)
      const amount = Math.min(target[resource], (toe - otherSlots) * cap[resource]) - cargo[resource]
      if (amount <= 0) continue
      if (resource === 'water' && collect) {
        const draw = { name: 'rations.draw', data: { unit: truck, truck, amount } }
        if (p.validate(draw).ok) {
          yield draw
          // A well may have yielded less than requested. Reserve the whole
          // space until the next inspection instead of predicting the die.
          cargo.water += amount
          continue
        }
      }
      if (!depot?.stock[resource]) continue
      if (v.air && (site?.air || site?.boat) && !authorized.has(hex)) {
        const request = { name: 'supply.emergency', data: { depot: depot.id } }
        if (!p.validate(request).ok) continue
        yield request
        authorized.add(hex)
      }
      const take = Math.min(depot.stock[resource], amount)
      const action = { name: 'transport.load', data: { truck, depot: depot.id, resource, amount: take } }
      if (p.validate(action).ok) {
        yield action
        cargo[resource] += take
        depot.stock[resource] -= take
      }
    }
  }
}

export function distributionPlanner() {
  let goals: Set<string> | undefined
  let phase = '', queue: Iterator<Decision>
  return (p: PlayerPort, s: ReturnType<PlayerPort['status']>): Decision | undefined => {
    if (s.interrupt || s.phase !== 'distribution' || !s.orders.includes('transport.load')) return
    const key = s.turn + '.' + s.stage
    if (phase !== key) {
      phase = key
      goals ??= new Set(objectives(p.view([]).scenario, p.side).map(g => g.hex))
      queue = replenish(p, goals)
    }
    const action = queue.next()
    if (!action.done) return action.value
    return { name: 'pass' }
  }
}
