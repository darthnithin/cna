// Commanders choose cargo, carriers and a route. All map, weather, enemy,
// engineering, historical and dice inputs to those orders come from the game.
import { rosterValues } from '../rosters.ts'
import { z } from 'zod'
import { other, type Game, type Side, type Unit } from '../model.ts'
import { roll } from '../random.ts'
import { issue } from '../registry.ts'
import { check, hex, id, positive, RuleError, unit } from '../rules.ts'
import { mineAt, railAt } from '../rules/engineering.ts'
import { checkStack, routePrice, type Step } from '../rules/movement.ts'
import {
  abandonTruck, closed, convoyBudget, convoyProfile, convoyTrack, easting, railManifest, transportChoices,
} from '../rules/transport.ts'
import { counterBlocks, historicalMotorization, oaCounters } from '../setup/oa.ts'
import { boardIndex, isCombat, recordOccupation, routeSteps, stackLimit, stackLoad, tryRouteStep } from '../world/board.ts'
import { cell, cells, distance, edge, isLand, neighbors } from '../world/map.ts'
import { canTraverse } from '../world/paths.ts'
import { resolveWear } from './breakdown.ts'
import { interceptionStop } from './recon.ts'
import { play, type PlayPack } from './types.ts'

const way = z.enum(['auto', 'open', 'road', 'track', 'railroad'])
const route = z.strictObject({
  path: z.array(hex).min(1).max(400), via: z.array(way).max(400).optional(), source: id.optional(),
})
const convoy = route.extend({ truck: id, with: z.array(id).max(2000).default([]) })
const supply = route.extend({ depot: id })
const byRail = z.strictObject({ route: z.array(hex).min(2).max(1000), load: railManifest })

function gunStatus(s: Game, u: Unit) {
  const card = oaCounters.get(u.id)
  const armament = counterBlocks(s, u)
  const aaOnly = armament.length > 0 && armament.every(b => b.type === 'anti-air')
  return {
    fixed: card?.nation === 'it' && card.id_code === 'pp' && !aaOnly,
    aa: s.registers.forces.profiles[u.id]?.specialty === 'antiAir' || aaOnly,
  }
}

export function assigned(s: Game, actor: Side, data: z.output<typeof transportChoices.assignment>) {
  const target = data.target && data.duty !== 'supply' ? unit(s, data.target, actor) : null
  if (target) {
    check(target.kind !== 'truck' && !target.work && !target.airLift && !s.registers.movement.transit[target.id],
      '§8.97 Parent unavailable for attachment')
    if (data.duty === 'infantry') {
      check(target.kind === 'infantry' && s.registers.forces.profiles[target.id]?.specialty !== 'camel',
        '§8.92 Requires foot infantry')
    }
    if (data.duty === 'aa' || data.duty === 'guns') {
      const { fixed, aa } = gunStatus(s, target)
      check(target.kind === 'gun' && oaCounters.has(target.id) && !fixed &&
        (data.duty === 'aa') === aa, '§§3.4, 6.17 Select the correct type of sited gun')
    }
  }
  for (const key of data.trucks) {
    const u = unit(s, key, actor)
    check(u.kind === 'truck' && !u.work && !u.railUsed && !u.airLift, '§8.97 Truck group unavailable')
  }
  issue(s, 'transport.assign', actor, { ...data, historicalPriority: true, sited: true })
  // Check after assignment, so moving the actual last truck off an historical
  // battalion cannot pass the priority test by inspecting its old status.
  if (target && !s.logistics && data.duty === 'infantry' && !historicalMotorization(s, target))
    check(!rosterValues(s.units).some(u => u.status === 'active' && u.side === actor && !u.motorized &&
      historicalMotorization(s, u)), '§32.54 Supply all historically motorized infantry first')
}

// Try the cheapest passable way across an edge. A blocked road can be
// bypassed through open terrain only if that terrain is legal for this group.
function routeOf(s: Game, u: Unit, data: z.output<typeof route>, b = boardIndex(s), movers: Unit[] = [u]): Step[] {
  check(!data.via || data.via.length === data.path.length, '§8.3 Select one route type for each step')
  let from = u.hex
  const steps: Step[] = []
  const rated = movers.map(v => convoyProfile(s, v))
  for (let i = 0; i < data.path.length; i++) {
    const to = data.path[i], via = data.via?.[i] ?? 'auto'
    const occupants = b.occupied(to).filter(v => !movers.includes(v))
    check(occupants.every(v => v.side === u.side), '§8.13 Enemy occupies the route')
    check(!b.hostileZone(to, u.side), '§10.29 Convoy cannot enter an unsupported enemy ZOC')
    let best: Step | null = null, cp = Infinity, bp = Infinity
    for (const step of routeSteps(s, from, to)) {
      if (via !== 'auto' && via !== step.via) continue
      const costs = rated.map(v => routePrice(s, v, from, step))
      if (costs.some(c => !c)) continue
      const slowest = Math.max(...costs.map(c => c!.cp)), wear = Math.max(...costs.map(c => c!.bp))
      if (slowest > cp || slowest === cp && wear >= bp) continue
      try {
        checkStack(s, step, occupants, movers, false)
      } catch (e) {
        if (!(e instanceof RuleError) || via !== 'auto') throw e
        continue
      }
      best = step
      cp = slowest
      bp = wear
    }
    check(best, '§§8.13, 8.37, 9.33 No passable convoy route from ' + from + ' to ' + to)
    steps.push(best)
    from = to
  }
  return steps
}

/** The movement port lists legal adjacent steps before any mine or wear roll. */
export function convoyOptions(s: Game, actor: Side, unitId: string,
  probe?: Parameters<typeof convoyBudget>[2], board?: ReturnType<typeof boardIndex>): string[] {
  const u = s.units[unitId]
  if (!s.world || !s.phasing || s.confirmed.includes(actor) ||
      !(s.phase === 'trucks' ? s.phasing === actor : s.phase === 'reaction' && s.phasing !== actor) ||
      u?.status !== 'active' || u.side !== actor || u.kind !== 'truck' || !isLand(u.hex) ||
      !s.registers.transport.trucks[u.id]) return []
  try {
    const budget = convoyBudget(s, u, probe)
    const b = board ?? boardIndex(s)
    const rated = convoyProfile(s, u)
    return neighbors(u.hex).filter(to => {
      if (!isLand(to)) return false
      try {
        const [step] = routeOf(s, u, { path: [to] }, b)
        if (s.registers.transport.trucks[u.id].duty === 'convoy') convoyTrack(s, u, [step])
        return budget(to, routePrice(s, rated, u.hex, step)!.cp)
      } catch (e) {
        if (e instanceof RuleError) return false
        throw e
      }
    })
  } catch (e) {
    if (e instanceof RuleError) return []
    throw e
  }
}

function drive(s: Game, actor: Side, data: z.output<typeof convoy>) {
  const movers = [data.truck, ...data.with].map(id => unit(s, id, actor))
  const u = movers[0]
  check(new Set(movers).size === movers.length && movers.every(v => v.kind === 'truck' && v.hex === u.hex &&
    !s.registers.transport.trucks[v.id]?.host), '§8.98 Requires distinct independent truck groups in the same hex')
  const route = routeOf(s, u, data, boardIndex(s), movers)
  const path = route.slice(0, Math.min(...movers.map(v => interceptionStop(s, v, data.path))))
  const mineRolls: number[] = []
  if (s.logistics) for (const step of path) {
    const m = mineAt(s, step.to)
    if (m && m.side !== actor && !m.dummy) mineRolls.push(roll(s))
  }
  issue(s, 'transport.move', actor, { truck: u.id, with: data.with, path, source: data.source, clearOfEnemyZoc: true, mineRolls })
  for (const step of path) recordOccupation(s, step.to, actor, false)
  resolveWear(s)
}

function motor(s: Game, actor: Side, data: z.output<typeof supply>) {
  const d = s.depots[data.depot]
  check(d && d.side === actor, '§32.32 Requires a friendly supply counter')
  const manifest = s.registers.transport.trucks
  const carrier = rosterValues(s.units).find(u => u.side === actor && u.status === 'active' &&
    manifest[u.id]?.host === d.id && manifest[u.id].duty === 'supply')
  check(carrier, '§32.32 No motorization points assigned')
  const path = routeOf(s, carrier, data)
  const enemy = s.phase === 'reaction' ? s.registers.movement.trigger?.mover : undefined
  issue(s, 'transport.motor', actor, { depot: d.id, path, source: data.source, clearOfEnemyZoc: true, enemy })
  for (const step of path) recordOccupation(s, step.to, actor, false)
}

/** The movement handler calls this on its draft, after moving the escort.
 * The supply counter necessarily follows the same route on the same order. */
export function moveSupplies(s: Game, escort: Unit, path: Step[], depots: string[], origin: string) {
  if (!depots.length) return
  check(!s.logistics && s.phase === 'movement' && isCombat(s, escort) && escort.hex === path.at(-1)?.to &&
    new Set(depots).size === depots.length, '§32.33 Requires distinct supply counters and a moving combat escort')
  const steps = path.map(({ to, terrain, via, edge }) => ({ to, terrain, via, edge }))
  for (const depot of depots) {
    const d = s.depots[depot]
    check(d && d.hex === origin && d.side === escort.side, '§32.33 Supply counter must start with its escort')
    issue(s, 'transport.motor', escort.side, {
      depot, path: steps, escort: escort.id, stackedThroughout: true, clearOfEnemyZoc: true,
    })
  }
}

function landingSite(at: string) {
  const settlement = cells.get(at)?.settlement
  return settlement === 'major-city' || settlement === 'village' || ['Tunis', 'Gabes', 'Tripoli', 'Tripolitania'].includes(at)
}
function front(at: string) {
  const off = ['Tunis', 'Gabes', 'Tripoli', 'Tripolitania'].indexOf(at)
  return off < 0 ? easting(at) : off - 4
}
const lift = z.strictObject({ depot: id, to: hex, source: id.optional(), flight: id.optional() })
function airlift(s: Game, actor: Side, data: z.output<typeof lift>) {
  const d = s.depots[data.depot]
  check(d && d.side === actor, '§32.37 Select a friendly supply counter')
  check(!boardIndex(s).occupied(data.to, other(actor)).length, '§32.37 Enemy occupies the proposed landing site')
  if (s.air) {
    check(!data.source && data.flight, '§47.35 Use the assigned transport flight')
    const flight = data.flight.startsWith(actor + ':') ? data.flight : actor + ':' + data.flight
    issue(s, 'transport.airlift', actor, { ...data, flight })
    return
  }
  const units = rosterValues(s.units).filter(u => u.status === 'active')
  const hqs = units.filter(u => u.side === actor && u.kind === 'hq')
  const level = (u: Unit) => oaCounters.get(u.id)?.echelon
  const hq = hqs.find(u => u.hex === data.to && (level(u) === 'brigade' || level(u) === 'division'))
  const dest = front(data.to)
  check(hq && !data.flight && landingSite(d.hex) && landingSite(data.to), '§32.37 Need two valid sites and a brigade or division HQ')
  const limit = hqs.some(u => {
    const at = front(u.hex)
    return level(u) === 'division' && at !== null && dest !== null && (actor === 'axis' ? at >= dest : at <= dest)
  })
  check(limit, '§32.37 Destination is beyond the foremost division HQ')
  check(!units.some(u => u.side !== actor && isCombat(s, u) && distance(d.hex, u.hex) <= 5),
    '§32.37 An enemy combat unit is within five hexes')
  issue(s, 'transport.airlift', actor, { ...data, hq: hq.id, eligibleSites: true, withinFront: true, clearRadius: true })
}

// Build a static graph of all printed operational and buildable rail edges.
// Temporary damage stops trains, but ownership survives until combat units pass.
const network = new Map<string, string[]>()
for (const [h, c] of cells) {
  if (!['C', 'D', 'E'].includes(c.sheet) || c.terrain === 'sea') continue
  const next = neighbors(h).filter(to => isLand(to) && edge(h, to).features.some(f => f === 'railroad' || f === 'unfinished-railroad'))
  if (next.length) network.set(h, next)
}
function built(s: Game, from: string, to: string) {
  return edge(from, to).features.includes('railroad') ||
    [from, to].every(h => ['built', 'destroyed'].includes(railAt(s, h) ?? ''))
}
function railHex(s: Game, h: string) {
  return network.get(h)?.some(to => built(s, h, to)) ?? false
}
function syncRail(s: Game) {
  const b = boardIndex(s)
  const owned = new Set([...network.keys()].filter(h => b.railControlled(h, 'axis')))
  const sections: { hexes: string[], lots: number }[] = []
  for (const h of owned) {
    const part = [h]
    owned.delete(h)
    for (const p of part) for (const next of network.get(p) ?? []) {
      if (owned.has(next) && built(s, p, next)) {
        owned.delete(next)
        part.push(next)
      }
    }
    if (part.length >= 5) sections.push({ hexes: part, lots: 0 })
  }
  const r = s.registers.transport
  // A cut cannot duplicate rolling stock or put it on an unrelated railway.
  // Retain it on the longest qualifying remainder. Reconnected sections pool.
  sections.sort((a, b) => b.hexes.length - a.hexes.length)
  for (const old of r.railStocks) {
    if (!old.lots) continue
    const reachable = sections.find(next => next.hexes.some(h => old.hexes.includes(h)))
    if (reachable) reachable.lots += old.lots
  }
  r.railStocks = sections
  r.axisTrack = sections.flatMap(c => c.hexes)
  r.rollingStock = sections.reduce((n, c) => n + c.lots, 0)
  return b
}

const activation = z.strictObject({ depot: id, sets: positive })
function activate(s: Game, actor: Side, data: z.output<typeof activation>) {
  syncRail(s)
  const imported = s.registers.shipping.imported
  const total = s.registers.transport.activated + data.sets
  check(total * 250 <= imported.stores && total * 100 <= imported.fuel,
    '§54.43 Import the required stores and fuel by convoy before activating rolling stock')
  issue(s, 'transport.activate', actor, { ...data, imported: true })
}

function rail(s: Game, actor: Side, data: z.output<typeof byRail>) {
  const b = syncRail(s)
  const { route } = data
  for (let i = 0; i < route.length; i++) {
    const at = route[i]
    check(!i || tryRouteStep(s, route[i - 1], at, 'railroad'), '§§8.71, 8.76 Need continuous intact operative rail')
    check(!b.occupied(at, other(actor)).length && !b.zocs(at, other(actor)).length, '§8.73 Enemy on or controlling the rail route')
  }
  if (actor === 'cw') {
    const west = Math.min(...route.map(h => easting(h)!))
    check(!rosterValues(s.units).some(u => u.side === 'axis' && isCombat(s, u) && railHex(s, u.hex) && easting(u.hex)! > west),
      '§8.78 Axis combat units cut the railway')
  }
  const first = route[0], last = route.at(-1)!
  const direction = (easting(last)! - easting(first)! || cell(last).row - cell(first).row) > 0 ? 'east' : 'west'
  const passengers = data.load.kind === 'troops' || data.load.kind === 'mixed' ? data.load.passengers : []
  for (const p of passengers)
    check(!gunStatus(s, unit(s, p.unit, actor)).fixed, '§3.4 Emplaced coastal guns cannot travel by rail')
  issue(s, 'transport.rail', actor, { ...data, direction, clearCoastalLine: true })
  const after = boardIndex(s)
  for (const at of new Set(passengers.map(p => p.to ?? last))) {
    const here = after.occupied(at, actor)
    const { points, companies } = stackLoad(s, at, here)
    const terrain = cell(at).terrain
    check(points <= stackLimit(at) && (terrain === 'city' || companies <= 5),
      '§9.31 Disembarking passengers would overstack the destination')
    recordOccupation(s, at, actor, here.some(u => isCombat(s, u)))
  }
}

function abandon(s: Game) {
  for (const [key, t] of Object.entries(s.registers.transport.trucks)) {
    const u = s.units[key]
    if (!u || u.status !== 'active' || t.type === 'light' || cells.get(u.hex)?.terrain !== 'marsh') continue
    const marker = s.registers.movement.markers[t.host ?? key]
    if (marker?.hex === u.hex && (marker.via === 'track' || marker.via === 'road')) continue
    if (!marker && neighbors(u.hex).some(h => tryRouteStep(s, h, u.hex, 'road') || tryRouteStep(s, h, u.hex, 'track'))) continue
    const near = (side: Side) => rosterValues(s.units).some(v => v.side === side && v.id !== t.host &&
      distance(v.hex, u.hex) <= 3 && isCombat(s, v) && canTraverse(s, v, u.hex, 3))
    abandonTruck(s, u, () => !near(u.side) && near(other(u.side)))
  }
}

const recovery = z.strictObject({ engineer: id, unit: id.optional(), hex: hex.optional() })
function recover(s: Game, actor: Side, data: z.output<typeof recovery>) {
  check(!!data.unit !== !!data.hex, '§53.32 Select an abandoned unit or marker hex')
  const engineer = unit(s, data.engineer, actor)
  const u = data.unit ? s.units[data.unit] : Object.keys(s.registers.transport.abandoned)
    .map(k => s.units[k]).find(v => v.hex === data.hex && v.side !== actor)
  check(u && (!data.unit || u.side === actor), '§3.62 Identify enemy abandonment by hex')
  check(u && cells.get(u.hex)?.terrain === 'marsh' && isLand(engineer.hex) && cell(engineer.hex).terrain !== 'marsh' &&
    distance(engineer.hex, u.hex) === 1, '§53.32 Need an engineer on dry land beside the marsh')
  check(!rosterValues(s.units).some(v => v.side !== actor && isCombat(s, v) &&
    (distance(v.hex, u.hex) <= 1 || distance(v.hex, engineer.hex) <= 1)), '§53.32 Enemy blocks recovery')
  issue(s, 'transport.recover', actor, { unit: u.id, engineer: engineer.id, safeDryAdjacentHex: true })
}

const logisticsOwner = (s: Game, side: Side) => s.logistics && (s.phase === 'distribution' || side === s.phasing)
export const transport: PlayPack = {
  plays: [
    play('transport.assign', 'reorganization', 'both', '8.9, 32.32, 53.1', transportChoices.assignment, assigned),
    play('transport.split', ['reorganization', 'trucks'], 'both', '8.98',
      z.strictObject({ truck: id, points: positive, cargo: transportChoices.quantities.default({}) }),
      (s, actor, d) => {
        const prefix = 'convoy:' + actor + ':'
        let n = 1
        while (s.units[prefix + n]) n++
        issue(s, 'transport.split', actor, { ...d, id: prefix + n })
      }, (s, actor) => s.phase === 'reorganization' || actor === s.phasing),
    ...(['transport.load', 'transport.unload'] as const).map(name =>
      play(name, ['distribution', 'movement', 'trucks'], 'both', '53.24–25', transportChoices.handling,
        (s, actor, d) => issue(s, name, actor, d), logisticsOwner)),
    play('transport.move', 'trucks', 'active', '8.18, 10.29, 53.21–25', convoy, drive),
    play('transport.salvage', ['breakdown', 'retreat', 'assault', 'trucks'], 'both', '21.43–45',
      z.strictObject({ broken: id, truck: id, resource: z.enum(['ammo', 'fuel', 'water', 'stores']), amount: positive }),
      (s, actor, d) => issue(s, 'transport.salvage', actor, d),
      (s, actor) => s.logistics && s.registers.transport.stranded.some(x => x.side === actor)),
    play('transport.recover', 'movement', 'active', '53.32', recovery, recover,
      s => s.logistics && !!Object.keys(s.registers.transport.abandoned).length),
    play('transport.motor', ['trucks', 'reaction'], 'both', '32.32–33, 32.58, 47.31–32', supply, motor,
      (s, actor) => !s.logistics && (s.phase === 'reaction' ? s.phasing !== actor : s.phasing === actor)),
    play('transport.transit', 'trucks', 'axis', '8.8, 32.32, 47.31',
      z.strictObject({ depot: id, to: transportChoices.endpoint, source: id.optional() }),
      (s, actor, d) => issue(s, 'transport.transit', actor, d), s => !s.logistics && s.phasing === 'axis'),
    play('transport.airlift', ['reorganization', 'airMission'], 'both', '32.37, 47.35', lift, airlift,
      s => !s.logistics && s.phase === (s.air ? 'airMission' : 'reorganization')),
    play('transport.activate', 'trucks', 'axis', '54.43–45', activation, activate,
      s => s.logistics && s.phasing === 'axis' && !closed(s)),
    play('transport.rail', 'rail', 'active', '8.7, 32.34, 54.3–4', byRail, rail,
      (s, actor) => !closed(s) && (actor === 'cw' || s.logistics)),
  ],
  auto(s) {
    if (!s.world || !s.logistics) return
    if (['movement', 'reaction', 'retreat', 'assault', 'trucks'].includes(s.phase)) abandon(s)
    if (s.registers.transport.rollingStock && ['movement', 'reaction', 'assault', 'retreat', 'trucks', 'rail'].includes(s.phase))
      syncRail(s)
  },
  enter(s) {
    if (s.world && s.logistics && s.phase === 'rail') syncRail(s)
  },
}
