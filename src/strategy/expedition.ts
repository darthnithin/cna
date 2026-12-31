/** Long-range plans for two printed openings. Each proposal is checked
 * against the current player port, including after any intervening orders. */
import type { Decision, PlayerPort } from '../match.ts'
import type { Observation } from '../observation.ts'
import { cell, distance, edge, isLand, neighbors, place } from '../world/map.ts'
import { search } from '../world/paths.ts'
import { marchPlanner } from './march.ts'
import { cargoByPoints } from './supply.ts'

type Plan = Generator<Decision>
type Truck = Observation['registers']['transport']['trucks'][string]
const pass = { name: 'pass' }

// §60.82. Two dispersed detachments can go around the concentrations
// at Tobruk and Benghazi. Each needs a real dump and a path back to Cairo.
const west = [
  { unit: 'unit:cw:2-rflbde', goal: place('agedabia')[0] },
  { unit: 'unit:cw:1-fr-mtr-marine', goal: place('mersa-brega')[0] },
]

function destination(truck: string) {
  // §59.43. The Marine Company's starting air facility is a legal
  // destination for the air allocation. It becomes cargo in reorganization.
  if (truck.startsWith('truck:cw:air:3:heavy:')) return west[1]
  if (truck.startsWith('truck:cw:convoy:2:medium:') || truck.startsWith('truck:cw:convoy:2:heavy:')) return west[0]
}

function* westwardLift(p: PlayerPort, opening: boolean): Plan {
  const v = p.view(['transport'])
  const carriers = Object.entries(v.registers.transport.trucks)
  for (const { unit } of west) {
    const to = v.units[unit]?.hex
    if (!to || !isLand(to)) continue
    const trucks = carriers.filter(([id, t]) => destination(id)?.unit === unit && t.duty === 'convoy' &&
      v.units[id].status === 'active' && (opening || v.units[id].hex === to)).map(([id]) => id)
    if (opening) {
      for (const truck of trucks) if (v.units[truck].hex !== to) yield { name: 'setup.convoy', data: { truck, to } }
    } else if (trucks.length) yield { name: 'transport.assign', data: { trucks, target: unit, duty: 'cargo' } }
  }
  if (!opening) return
  for (const [truck, t] of carriers) {
    if (!destination(truck) && !west.some(w => t.host === w.unit)) continue
    if (t.duty !== 'cargo' && t.duty !== 'convoy') continue
    // Keep small carriers for stores. The two detachments carry ready
    // ammunition on the combat counters and avoid contact when moving.
    const n = v.units[truck].toe, heavy = t.type === 'heavy'
    const fuel = n < 20 ? 0 : Math.round(n * (heavy ? .65 : .45))
    const water = n < 20 ? 0 : Math.ceil(n * (heavy ? .20 : .26))
    yield { name: 'setup.load', data: { truck, cargo: cargoByPoints(t, n, fuel, water, 0) } }
  }
}

// Estimate movement and breakdown exposure on a dry route (§8.37).
// Use the engine for actual weather, crossings, wear, fuel and charges.
function crossing(from: string, to: string) {
  const f = edge(from, to).features, terrain = cell(to).terrain
  const road = f.includes('road')
  if (f.includes('sea') || f.includes('lake') || (f.includes('escarpment') && !road) ||
      terrain === 'swamp' || terrain === 'marsh') return { cp: Infinity, bp: Infinity }
  if (road) return { cp: .5, bp: .5 }
  let cp = terrain === 'mountain' ? 6 : terrain === 'rough' || terrain === 'desert' ? 4 : 2
  let bp = terrain === 'mountain' ? 12 : terrain === 'desert' ? 24 : terrain === 'rough' ? 8 :
    terrain === 'gravel' ? 6 : terrain === 'vegetation' ? 3 : terrain === 'city' ? .5 : 4
  if (f.includes('slope') || f.includes('ridge')) { cp += 4; bp += 2 }
  if (f.includes('wadi')) { cp += 4; bp += 8 }
  return f.includes('track') ? { cp: cp / 2, bp: bp / 2 } : { cp, bp }
}

function* westwardMarch(p: PlayerPort): Plan {
  for (const { unit, goal } of west) {
    const v = p.view([]), u = v.units[unit]
    if (!u || u.status !== 'active' || u.hex === goal || !isLand(u.hex)) continue
    const moves = p.moves(unit)
    if (!moves.length) continue
    const danger = new Set(v.enemy.units.flatMap(e => [e.hex, ...neighbors(e.hex)]))
    const allowed = (h: string) => isLand(h) && (h === u.hex || !danger.has(h))
    const price = (from: string, to: string) => {
      if (from === u.hex && !moves.includes(to)) return Infinity
      const { cp, bp } = crossing(from, to)
      return cp + .48 * bp
    }
    const route = search([u.hex], 500, allowed, price, new Set([goal])).hit
    if (!route) continue
    // §21. Double-check short legs before committing cargo to a long
    // off-road movement. Lost trucks can strand the whole force.
    let from = u.hex, wear = 0, room = Math.min(20, u.cpa) - u.cp
    const path: string[] = []
    for (const to of route.path) {
      const { cp, bp } = crossing(from, to)
      if (path.length && (cp > room || wear + bp > 20)) break
      wear += bp
      room -= cp
      path.push(to)
      from = to
    }
    for (let n = path.length; n; n = Math.floor(n / 2)) {
      const move = { name: 'movement.move', data: { unit, path: path.slice(0, n) } }
      if (!p.validate(move).ok) continue
      yield move
      break
    }
  }
}

function* establish(p: PlayerPort): Plan {
  for (const { unit, goal } of west) {
    const v = p.view([])
    if (v.units[unit]?.status === 'active' && v.units[unit].hex === goal &&
        !Object.values(v.depots).some(d => d.hex === goal && d.kind === 'dump')) {
      yield { name: 'supply.build', data: { unit } }
    }
  }
}

// §61.8. The divisions need to reach Tobruk to have a chance at victory.
// Alternate available convoy groups between their actual assembly areas.
const columns = ['unit:de:5le-div-hq', 'unit:it:ariete-132nd-div-hq']
const tobruk = place('tobruk')[0]
function lineLoad(t: Truck, n: number) {
  return cargoByPoints(t, n, Math.floor(.39 * n), Math.ceil(.31 * n), Math.ceil(.073 * n))
}

function* eastwardLift(p: PlayerPort, opening: boolean): Plan {
  const v = p.view(['transport'])
  const carriers = Object.entries(v.registers.transport.trucks)
  let next = 0
  for (const [truck, t] of carriers) {
    const u = v.units[truck]
    if (u.status !== 'active' || u.toe < 6 || t.type === 'light' || !isLand(u.hex)) continue
    if (t.duty !== 'convoy' && !(t.duty === 'cargo' && t.host && columns.includes(t.host))) continue
    if (opening) {
      const target = t.host ?? columns[next++ % columns.length]
      const to = v.units[target]?.hex
      if (to && u.hex !== to && !truck.includes(':air:')) yield { name: 'setup.convoy', data: { truck, to } }
      yield { name: 'setup.load', data: { truck, cargo: lineLoad(t, u.toe) } }
    } else if (!t.host) {
      const target = columns.find(id => v.units[id]?.hex === u.hex)
      if (target) yield { name: 'transport.assign', data: { trucks: [truck], target, duty: 'cargo' } }
    }
  }
  // Light trucks incur extra breakdown points off the road.
  if (!opening) for (const target of columns) {
    const trucks = carriers.filter(([, t]) => t.type === 'light' && t.host === target && t.duty === 'cargo')
      .map(([id]) => id)
    if (trucks.length) yield { name: 'transport.assign', data: { trucks, duty: 'convoy' } }
  }
}

function* approach(p: PlayerPort): Plan {
  const v = p.view(['forces'])
  for (const u of Object.values(v.units)) {
    // §§10.29 and 23.11. Keep engineers out of the unsupported approach to the perimeter.
    if (u.kind !== 'engineer' || u.status !== 'active' || !isLand(u.hex) || distance(u.hex, tobruk) > 4) continue
    const links = v.registers.forces.attached
    let root = u.id
    while (links[root]) root = links[root]
    if (columns.includes(root)) yield { name: 'forces.detach', data: { unit: u.id } }
  }
}

export function expeditionPlanner(east: boolean) {
  let attached = false, key = '', queue: Plan | undefined
  const march = marchPlanner(undefined, 'race')
  return (p: PlayerPort, s: ReturnType<PlayerPort['status']>): Decision | undefined => {
    if (s.interrupt) return
    const movement = s.phase === 'movement' && s.orders.includes('movement.move')
    if (east && movement) return march(p)
    const phase = s.turn + '.' + s.stage + '.' + s.phase
    if (key !== phase) {
      key = phase
      queue = undefined
      if (s.phase === 'setup') queue = east ? eastwardLift(p, true) : westwardLift(p, true)
      else if (s.phase === 'reorganization' && !attached && s.orders.includes('transport.assign')) {
        queue = east ? eastwardLift(p, false) : westwardLift(p, false)
        attached = true
      } else if (east && s.phase === 'reorganization' && s.orders.includes('forces.detach')) queue = approach(p)
      else if (!east && movement) queue = westwardMarch(p)
      else if (!east && s.phase === 'construction' && s.orders.includes('supply.build')) queue = establish(p)
    }
    while (queue) {
      const order = queue.next()
      if (order.done) { queue = undefined; break }
      // The march already checked the complete path against the port.
      if (movement || p.validate(order.value).ok) return order.value
    }
    if (movement || s.phase === 'setup') return pass
  }
}
