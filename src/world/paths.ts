import { rosterValues } from '../rosters.ts'
import { other, type Game, type Side, type Unit } from '../model.ts'
import { RuleError, weatherAt } from '../rules.ts'
import { checkStack, routePrice } from '../rules/movement.ts'
import { makeUnit } from '../units.ts'
import { boardIndex, isCombat, routeSteps } from './board.ts'
import { distance, isLand, neighbors } from './map.ts'

type Travel = 'truck' | 'foot' | 'escape'
type RouteOptions = { ignoreUnits?: boolean, towing?: 'marker' | 'squad', towingOrigin?: string }
export type PathKind = Travel | 'patrol'
export type Path = { cost: number, path: string[] }
type Step = ReturnType<typeof routeSteps>[number]
type EdgeCost = (from: string, to: string) => number
type Allowed = (at: string) => boolean
type Entry = { at: string, cost: number }

function mainland(at: string) {
  return isLand(at) && at[0] !== 'M'
}

// Break equal costs by canonical hex ID so even unordered sets of goals give
// the same route on replay. We discard superseded queue entries at removal.
function precedes(a: Entry, b: Entry) {
  return a.cost < b.cost || a.cost === b.cost && a.at < b.at
}

class Frontier {
  items: Entry[] = []
  push(item: Entry) {
    const q = this.items
    let i = q.length
    while (i > 0) {
      const p = (i - 1) >> 1
      if (!precedes(item, q[p])) break
      q[i] = q[p]
      i = p
    }
    q[i] = item
  }
  pop() {
    const q = this.items, result = q[0], last = q.pop()!
    if (q.length) {
      let i = 0
      while (2 * i + 1 < q.length) {
        let j = 2 * i + 1
        if (j + 1 < q.length && precedes(q[j + 1], q[j])) j++
        if (!precedes(q[j], last)) break
        q[i] = q[j]
        i = j
      }
      q[i] = last
    }
    return result
  }
}

/** Dijkstra over directed edges of positive cost (Infinity for impassable).
 * With targets the search stops at the first settled goal, so only hit is
 * final. A reverse search prices entry into the current cell in the original
 * direction of travel, including its hexside. */
export function search(starts: Iterable<string>, budget: number, allowed: Allowed, price: EdgeCost,
                       targets?: ReadonlySet<string>, reverse = false) {
  const costs = new Map<string, number>()
  const previous = new Map<string, string>()
  const q = new Frontier()
  if (budget >= 0 && (!targets || targets.size)) {
    for (const at of starts) {
      if (!costs.has(at) && allowed(at)) {
        costs.set(at, 0)
        q.push({ at, cost: 0 })
      }
    }
  }
  while (q.items.length) {
    const { at, cost } = q.pop()
    if (costs.get(at) !== cost) continue
    if (targets?.has(at)) {
      const path: string[] = []
      for (let h = at; previous.has(h); h = previous.get(h)!) path.push(h)
      return { costs, hit: { to: at, cost, path: path.reverse() } }
    }
    if (cost >= budget) continue
    for (const next of neighbors(at)) {
      const old = costs.get(next) ?? Infinity
      if (old <= cost || !allowed(next)) continue
      const total = cost + (reverse ? price(next, at) : price(at, next))
      if (total < old && total <= budget) {
        costs.set(next, total)
        if (targets) previous.set(next, at)
        q.push({ at: next, cost: total })
      }
    }
  }
  return { costs, hit: null }
}

// A trace uses the loaded medium truck of §53.22 or a foot infantryman.
// Neither is a map counter. In particular it does not negate hostile ZOC,
// trigger mines, incur a breakdown roll or have a prior movement marker.
function tracer(side: Side, motorized: boolean) {
  return makeUnit(side, {
    id: motorized ? 'trace:truck' : 'trace:foot', kind: motorized ? 'truck' : 'infantry',
    hex: 'trace', cpa: motorized ? 30 : 10, toe: 1, motorized,
  })
}

function room(s: Game, step: Step, occupants: Unit[], moving: Unit[], stop: boolean) {
  try {
    checkStack(s, step, occupants, moving, stop)
    return true
  } catch (error) {
    if (error instanceof RuleError) return false
    throw error
  }
}

function pricing(s: Game, u: Unit, board?: ReturnType<typeof boardIndex>): EdgeCost {
  const cache = new Map<string, Map<string, number>>()
  return (from, to) => {
    let row = cache.get(from)
    if (!row) cache.set(from, row = new Map())
    const known = row.get(to)
    if (known !== undefined) return known
    let best = Infinity
    for (const step of routeSteps(s, from, to)) {
      const price = routePrice(s, u, from, step, 'standard')
      if (!price || price.cp >= best) continue
      // A convoy can leave a full road to go around if ordinary terrain
      // permits. Do not reject the entire crossing when only the road is full.
      if (board && (step.via === 'road' || step.via === 'track') &&
          !room(s, step, board.occupied(to, u.side), [u], false)) continue
      best = price.cp
    }
    row.set(to, best)
    return best
  }
}

function passable(s: Game, units: readonly Unit[], from: string, to: string) {
  return routeSteps(s, from, to).some(step => units.every(u => routePrice(s, u, from, step)))
}

/** Bind a batch of queries to one unchanged board. Create a new finder after
 * any changes (including a move, loss, repair or change in the weather). */
export function pathfinder(s: Game, side: Side, options: RouteOptions = {}) {
  const { ignoreUnits, towing, towingOrigin } = options
  const board = boardIndex(s), enemy = other(side)
  const truck = tracer(side, true), foot = tracer(side, false)
  const truckPrice = pricing(s, truck, s.logistics && !ignoreUnits && !towing ? board : undefined)
  const footPrice = pricing(s, foot)
  const open = new Map<string, boolean>()
  function land(at: string) {
    return mainland(at) && !(side === 'cw' && /^A\d\d0[0-8]$/.test(at))
  }
  // R-110 and R-119 apply at both ends as well as on every intervening hex.
  function accessible(at: string) {
    const known = open.get(at)
    if (known !== undefined) return known
    let ok = land(at) && !board.hostileZone(at, side)
    if (ok) {
      const foes = board.occupied(at, enemy)
      ok = towing ? !foes.length : !foes.some(u => isCombat(s, u))
      // §22.63. A squadron may leave a friendly-occupied enemy ZOC,
      // but cannot voluntarily enter one even with friendly cover.
      if (towing === 'squad' && at !== towingOrigin && board.zocs(at, enemy).length) ok = false
    }
    open.set(at, ok)
    return ok
  }
  const allowed = (kind: Travel) => kind === 'escape' || ignoreUnits ? land : accessible
  const price = (kind: Travel) => kind === 'truck' ? truckPrice : footPrice

  function nearest(from: string, targets: Iterable<string>, budget: number, kind: Travel = 'truck') {
    const goals = new Set<string>()
    for (const at of targets) {
      if (allowed(kind)(at) && distance(from, at) < Infinity) goals.add(at)
    }
    return search([from], budget, allowed(kind), price(kind), goals).hit
  }

  function calm(at: string) {
    const w = weatherAt(s, at)
    return w !== 'rain' && w !== 'sand'
  }
  function patrol(from: string, to: string, budget: number, units: readonly Unit[]) {
    const max = Math.min(budget, 5)
    if (from === to || !land(from) || !land(to) || distance(from, to) > max ||
        !calm(from) || !calm(to) || !board.occupied(to, enemy).length) return null
    // §16.22 permits transit in the target's own ZOC. A different enemy's
    // ZOC alone cannot provide that exception, even on the final approach.
    function approach(at: string) {
      if (!land(at)) return false
      return at === to || at === from ||
        (!board.occupied(at, enemy).length && !board.hostileZone(at, side)) ||
        board.zocs(at, enemy).some(z => z.hex === to)
    }
    const group = units.length ? units : [truck]
    return search([from], max, approach, (a, b) => passable(s, group, a, b) ? 1 : Infinity, new Set([to])).hit
  }

  function trace(from: string, to: string, budget: number, kind: PathKind = 'truck',
                 patrollers: readonly Unit[] = []): Path | null {
    const hit = kind === 'patrol' ? patrol(from, to, budget, patrollers) : nearest(from, [to], budget, kind)
    return hit && { cost: hit.cost, path: hit.path }
  }

  function distances(from: string, budget: number, kind: PathKind = 'truck', patrollers: readonly Unit[] = []) {
    if (kind !== 'patrol') return search([from], budget, allowed(kind), price(kind)).costs
    // Every patrol destination has its own ZOC exception. Only occupied
    // endpoints within five hexes merit a search.
    const goals = new Set<string>()
    for (const u of rosterValues(s.units)) {
      if (u.side === enemy && u.status === 'active' && distance(from, u.hex) <= 5) goals.add(u.hex)
    }
    const result = new Map<string, number>()
    for (const goal of goals) {
      const hit = patrol(from, goal, budget, patrollers)
      if (hit) result.set(goal, hit.cost)
    }
    return result
  }

  /** Minimum CP from every reachable origin to any one of the given destinations. */
  function toAny(destinations: Iterable<string>, budget: number, kind: Travel = 'truck') {
    return search(destinations, budget, allowed(kind), price(kind), undefined, true).costs
  }
  return { trace, distances, nearest, toAny }
}

/** Cost is in CP except for patrol, which counts hexes. The path omits its origin. */
export function trace(s: Game, side: Side, from: string, to: string, budget: number,
                      kind: PathKind = 'truck', patrollers?: readonly Unit[]): Path | null {
  return pathfinder(s, side).trace(from, to, budget, kind, patrollers)
}

export function distances(s: Game, side: Side, from: string, budget: number,
                          kind: PathKind = 'truck', patrollers?: readonly Unit[]) {
  return pathfinder(s, side).distances(from, budget, kind, patrollers)
}

/** §53.31 measures traversable hexes from the actual unit. Occupation of
 * the marsh is no obstacle to this proximity test. */
export function traversable(s: Game, u: Unit, maxHexes: number) {
  return search([u.hex], maxHexes, mainland, (a, b) => passable(s, [u], a, b) ? 1 : Infinity).costs
}

/** Same §53.31 test for one destination. Any path within the allowance
 * must fit the unobstructed distances to and from each intermediate hex. */
export function canTraverse(s: Game, u: Unit, to: string, maxHexes: number) {
  const allowed = (at: string) => mainland(at) && distance(u.hex, at) + distance(at, to) <= maxHexes
  const moving = [u]
  return !!search([u.hex], maxHexes, allowed, (a, b) => passable(s, moving, a, b) ? 1 : Infinity, new Set([to])).hit
}

/** All simple retreat routes up to the CRT distance. The combat resolver
 * applies §15.82's direction, city exception and loss choices to this list. */
export function retreatPaths(s: Game, side: Side, from: string, maxLength: number, units: readonly Unit[]) {
  type Retreat = Path & { steps: Step[] }
  const result: Retreat[] = []
  if (!units.length || !mainland(from) || !Number.isFinite(maxLength)) return result
  const board = boardIndex(s), enemy = other(side), moving = [...units]
  const queue: Retreat[] = [{ path: [], steps: [], cost: 0 }]
  for (const route of queue) {
    if (route.path.length + 1 > maxLength) break
    const at = route.path.at(-1) ?? from
    for (const to of neighbors(at)) {
      if (to === from || route.path.includes(to) || !isLand(to) || board.hostileZone(to, side) ||
          board.occupied(to, enemy).some(u => isCombat(s, u))) continue
      let best: Step | undefined, cost = Infinity
      for (const step of routeSteps(s, at, to)) {
        let cp = 0
        for (const u of units) cp = Math.max(cp, routePrice(s, u, at, step)?.cp ?? Infinity)
        if (cp >= cost) continue
        // §9.35 applies to transit as well as every possible stopping hex.
        if (!room(s, step, board.occupied(to, side), moving, true)) continue
        best = step
        cost = cp
      }
      if (best) {
        const next = { path: [...route.path, to], steps: [...route.steps, best], cost: route.cost + cost }
        queue.push(next)
        result.push(next)
      }
    }
  }
  return result.sort((a, b) => a.path.length - b.path.length || a.cost - b.cost)
}
