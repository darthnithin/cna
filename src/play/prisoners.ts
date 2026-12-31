/** §§17, 28. Human and bot choices consist of units, routes and quantities.
 * Material, map evidence, search results and dice are resolved here. */
import { rosterValues } from '../rosters.ts'
import { z } from 'zod'
import { other, sides, type Game, type Side, type Unit } from '../model.ts'
import { roll } from '../random.ts'
import { issue } from '../registry.ts'
import { check, hex, id, positive, RuleError, unit, weatherAt } from '../rules.ts'
import { counterProfile } from '../setup/oa.ts'
import { lose, makeUnit, spend } from '../units.ts'
import { eliminateCrew } from '../rules/breakdown.ts'
import { mineAt, revealMine } from '../rules/engineering.ts'
import { isReplacement } from '../rules/forces.ts'
import { checkStack, offMapDistance, routePrice, satisfy, type Step } from '../rules/movement.ts'
import {
  assess, column, departure, guardHome, prisonerPhases, rescue, settleIntake, surrenderPhases,
  surrenderUnit, watch, type Party,
} from '../rules/prisoners.ts'
import { drawWell, unlimited } from '../rules/rations.ts'
import { ammoCapacity, captureAt } from '../rules/supply.ts'
import { convoyProfile, truckLoss } from '../rules/transport.ts'
import { boardIndex, controlled, isCombat, recordOccupation, routeSteps, stackLimit, stackLoad } from '../world/board.ts'
import { adjacent, cells, distance, isLand, neighbors, place } from '../world/map.ts'
import { pathfinder } from '../world/paths.ts'
import { resolveWear } from './breakdown.ts'
import { play, type PlayPack } from './types.ts'

const book = (s: Game) => s.registers.prisoners
const parties = (s: Game) => Object.values(book(s).parties)
const field = (u: Unit) => u.status === 'active' && u.kind !== 'raider' && isLand(u.hex)
function locations(s: Game, side: Side, units = rosterValues(s.units)) {
  const result = new Set<string>()
  const escort = s.registers.recon.escort?.sas
  for (const u of units) if (u.side === side && field(u) && u.id !== escort) result.add(u.hex)
  return result
}
const byName = (a: string, b: string) => a < b ? -1 : a === b ? 0 : 1

// §28.12. An outstanding group suspends the normal turn. Both armies can
// take prisoners during one assault. The phasing army chooses first.
export function intakeWindow(s: Game): Side | null {
  if (!s.world || !prisonerPhases.includes(s.phase)) return null
  const first = s.phasing ?? s.initiative ?? 'axis'
  let second = false
  for (const g of parties(s)) if (g.state === 'intake') {
    if (g.side !== first) return first
    second = true
  }
  return second ? other(first) : null
}

export function intakeOrder(name: string) {
  return name === 'prisoners.detail' || name === 'prisoners.secure' || name === 'prisoners.camp'
}

/** A commitment to simultaneous orders still stands during this interrupt. */
function disposition(s: Game, name: string, actor: Side, data: unknown) {
  const locked = s.confirmed
  const window = intakeWindow(s)
  check(!window || window === actor, '§28.12 Waiting for the capturing player')
  if (window === actor && locked.includes(actor)) s.confirmed = locked.filter(a => a !== actor)
  try {
    issue(s, name, actor, data)
  } finally {
    s.confirmed = locked
  }
}

// A western location's coordinate is its number of slow movement stages from the gate.
const west = 'A2802'
const boxes = new Set([west, 'Tripolitania', 'Tripoli', 'Gabes', 'Tunis'])
function westernOffset(at: string) {
  if (boxes.has(at)) return offMapDistance(west, at, 8)
  const transit = /^Transit (\w+)-(\w+) (\d+)$/.exec(at)
  if (!transit || !boxes.has(transit[1]) || !boxes.has(transit[2])) return null
  const start = offMapDistance(west, transit[1], 8)
  return start + Math.sign(offMapDistance(west, transit[2], 8) - start) * Number(transit[3])
}

function range(a: string, b: string) {
  if (a === b) return 0
  const x = westernOffset(a), y = westernOffset(b)
  if (x !== null && y !== null) return Math.abs(x - y)
  return distance(x === null ? a : west, y === null ? b : west) + (x ?? y ?? 0)
}

/** §§28.15, 51.12, 51.17 permit the nearest stocked dump without a supply line. */
export function nearestStores(s: Game, side: Side, at: string): string[] {
  return Object.values(s.depots)
    .filter(d => d.side === side && d.kind === 'dump' && d.stock.stores > 0)
    .map(d => ({ id: d.id, distance: range(at, d.hex) }))
    .filter(d => Number.isFinite(d.distance))
    .sort((a, b) => a.distance - b.distance || byName(a.id, b.id))
    .map(d => d.id)
}

function baseDistance(s: Game, side: Side, at: string) {
  if (side === 'axis') return Infinity
  const bases = [...place('alexandria'), ...place('cairo')].filter(h => controlled(s, h, 'cw'))
  return Math.min(...bases.map(h => range(at, h)))
}

export function nearestRations(s: Game, side: Side, at: string) {
  const base = baseDistance(s, side, at)
  const dumps = nearestStores(s, side, at).filter(key => range(at, s.depots[key].hex) < base)
  return { dumps, base: Number.isFinite(base) }
}

export function autoFeed(s: Game) {
  if (!s.world || !s.logistics || !['stores', 'organization', 'water'].includes(s.phase)) return
  assess(s)
  for (const side of sides) {
    const meals = book(s).meals[side]
    for (const at of Object.keys(meals).sort()) {
      const n = meals[at]
      const oasis = s.registers.rations.wells[at]?.kind === 'oasis' || cells.get(at)?.settlement === 'oasis'
      const { dumps, base } = nearestRations(s, side, at)
      let due = oasis ? 0 : n
      if (due) for (const key of dumps) {
        const d = s.depots[key]
        const paid = Math.min(d.stock.stores, due)
        d.stock.stores -= paid
        due -= paid
        if (!due) break
      }
      if (due && !base) watch(s, side, at, 5 * (n - due))
      delete meals[at]
    }
  }
}

// Only an actually strengthless counter is subject to the automatic ZOC capture.
// The special surrender thresholds on assault are owned by the combat pack.
function defenseless(s: Game, u: Unit) {
  if (s.registers.forces.guns[u.id]?.quantity) return false
  if (u.toe === 0 && s.registers.breakdown.depleted.includes(u.id)) return true
  if (u.kind !== 'hq' && u.kind !== 'engineer' && u.kind !== 'truck' && u.kind !== 'recovery') return false
  const p = counterProfile(s, u)
  return !p || !(p.attack || p.defense || p.barrage || p.antiArmor || p.flak || p.parenthesized || p.parenthesizedAnti)
}

/** Called after movement and reaction, and at movement/combat phase boundaries. */
export function inspectZoc(s: Game, closingReaction = false) {
  if (!s.world || !s.phasing || s.registers.combat.pending) return
  // §3.36 applies immediately, even if a reaction created the enemy ZOC.
  // §10.29 applies to the other exposed units only in the enemy's phase.
  const units = rosterValues(s.units)
  const sites = { axis: locations(s, 'axis', units), cw: locations(s, 'cw', units) }
  const candidates = units.filter(u => (u.side !== s.phasing || u.kind === 'hq') &&
    field(u) && neighbors(u.hex).some(h => sites[other(u.side)].has(h)) && defenseless(s, u))
  if (!candidates.length) return
  const board = boardIndex(s)
  for (const u of candidates) {
    // §32.58D lets an unescorted supply carrier attempt an immediate
    // reaction. Capture a stranded carrier only after that opportunity.
    if (!closingReaction && !s.logistics && s.registers.transport.trucks[u.id]?.duty === 'supply' &&
        s.registers.movement.trigger?.adjacent.includes(u.id)) continue
    const support = board.occupied(u.hex, u.side)
    if (support.some(v => v !== u && !defenseless(s, v) && isCombat(s, v))) continue
    if (u.kind === 'recovery' && support.some(v => v !== u && v.status === 'active')) continue
    const source = board.zocs(u.hex, other(u.side))[0]
    if (!source) continue
    if (!eliminateCrew(s, u)) surrenderUnit(s, u, source.hex)
    if (support.every(v => v.status !== 'active')) satisfy(s, u.hex, 'vacated')
  }
}

const friendlyCity = (s: Game, side: Side, h: string) => cells.get(h)?.terrain === 'city' && controlled(s, h, side)

function recoverNearby(s: Game) {
  for (const side of sides) {
    const escaped = parties(s).filter(g => g.state === 'escaped' && g.side === side)
    if (!escaped.length) continue
    const friends = locations(s, side)
    const finder = pathfinder(s, side)
    for (const g of escaped) {
      if (friendlyCity(s, side, g.hex) || friends.has(g.hex) ||
        (g.freshEscape && finder.nearest(g.hex, friends, 8, 'escape'))) rescue(s, g)
      else g.freshEscape = false
    }
  }
}

function drink(s: Game, groups = parties(s), passing?: string) {
  if (!s.logistics) return
  const remaining = new Map<string, number>()
  for (const g of groups) {
    if (g.state !== 'escaped' || g.watered) continue
    const at = passing ?? g.hex
    if (unlimited(s, { side: g.side, hex: at }) || /^Transit /.test(at)) {
      g.watered = true
      continue
    }
    const amount = weatherAt(s, at) === 'hot' ? 2 : 1
    const source = Object.values(s.depots).find(d => d.side === g.side && d.hex === at &&
      d.kind === 'dump' && d.stock.water >= amount)
    if (source) {
      source.stock.water -= amount
      g.watered = true
    } else {
      const available = remaining.get(at) ?? drawWell(s, g.side, at)
      g.watered = available >= amount
      remaining.set(at, g.watered ? available - amount : available)
    }
  }
}

/** Select the cheapest passable road, track or terrain option from the board. */
function stepFor(s: Game, u: Unit, from: string, to: string, traffic?: { here: Unit[], moving: Unit[] }) {
  check(isLand(from) && isLand(to) && adjacent(from, to), '§8.13 Expected adjoining land hexes')
  const choices = routeSteps(s, from, to).map(step => ({ step, price: routePrice(s, u, from, step) }))
    .filter(c => c.price !== null).sort((a, b) => a.price!.cp - b.price!.cp || a.price!.bp - b.price!.bp)
  for (const { step } of choices) {
    if (traffic) try {
      checkStack(s, step, traffic.here, traffic.moving, false)
    } catch (e) {
      if (!(e instanceof RuleError)) throw e
      continue
    }
    return step
  }
  throw new RuleError('§§8.3, 9.33 Impassable or congested approach')
}

function prisoner(s: Game, key: string, side: Side, state: Party['state']) {
  const g = book(s).parties[key]
  check(g?.side === side && g.state === state, '§28 Party unavailable')
  return g
}

function enemyPresent(s: Game, board: ReturnType<typeof boardIndex>, actor: Side, at: string) {
  return !!board.occupied(at, other(actor)).length ||
    (actor === 'cw' && s.rommel === 'present' && s.registers.command.hex === at)
}

const choice = z.array(z.strictObject({
  unit: id, points: positive, augmentation: z.boolean().optional(),
})).min(1).max(2000)

function accepts(s: Game, u: Unit) {
  if (!isCombat(s, u)) return false
  try {
    spend({ ...u }, 2, false, s.phasing !== null && u.side !== s.phasing)
    return true
  } catch (e) {
    if (e instanceof RuleError) return false
    throw e
  }
}

function surrenderAvailable(s: Game, actor: Side) {
  if (!s.world || s.registers.recon.patrol) return false
  const units = rosterValues(s.units)
  const here = locations(s, actor, units)
  for (const lot of Object.values(s.registers.forces.lots)) {
    if (lot.side === actor && lot.state === 'landed') here.add(lot.hex)
  }
  // A stack can have dozens of counters, all with the same neighbors.
  const distant = new Set<string>()
  for (const u of units) {
    if (u.side === actor || !field(u) || distant.has(u.hex)) continue
    if (!neighbors(u.hex).some(h => here.has(h))) distant.add(u.hex)
    else if (isCombat(s, u)) return true
  }
  return false
}

const surrender = play('prisoners.surrender', surrenderPhases, 'both', '17.51–56', z.strictObject({
  hex, to: hex, recipient: id.optional(), weapons: choice.optional(), trucks: choice.optional(),
}), (s, actor, d) => {
  check(adjacent(d.hex, d.to), '§17.52 Adjacent enemy position required')
  const receiver = rosterValues(s.units).find(u => u.side !== actor && u.hex === d.to &&
    (!d.recipient || u.id === d.recipient && !book(s).guards[u.id] && !s.registers.forces.attached[u.id]) && accepts(s, u))
  check(receiver, '§17.54 No eligible receiving unit')
  const stack = rosterValues(s.units).filter(u => u.side === actor && field(u) && u.hex === d.hex)
  for (const u of stack) {
    check(u.kind !== 'gun' || u.cpa > 0, '§§3.4, 17.52 Emplaced guns cannot cross into the receiving hex')
    stepFor(s, u, d.hex, receiver.hex)
  }
  if (!stack.length) stepFor(s, makeUnit(actor, { id: 'rp', hex: d.hex, kind: 'infantry', toe: 1, cpa: 8 }), d.hex, receiver.hex)
  issue(s, 'prisoners.surrender', actor, {
    hex: d.hex, recipient: receiver.id, adjacentAndPassable: true,
    ...(d.weapons ? { weapons: { selected: d.weapons, roll: roll(s) } } : {}),
    ...(d.trucks ? { trucks: { selected: d.trucks, roll: roll(s) } } : {}),
  })
}, surrenderAvailable)

const secure = play('prisoners.secure', prisonerPhases, 'both', '28.12–17', z.strictObject({
  party: id, points: positive.optional(), path: z.array(hex).max(3).default([]), camp: z.boolean().default(false),
}), (s, actor, d) => {
  const g = prisoner(s, d.party, other(actor), 'intake')
  const walker = makeUnit(actor, { id: 'pow:escort', kind: 'infantry', hex: g.hex, cpa: 8, toe: 1 })
  const board = boardIndex(s)
  let from = g.hex
  for (const to of d.path) {
    check(!departure(actor, from), '§28.16 Stop at the point of departure')
    stepFor(s, walker, from, to)
    check(!board.zocs(to, g.side).length && !enemyPresent(s, board, actor, to), '§28.12 Enemy control or occupation')
    from = to
  }
  check(departure(actor, from) || board.occupied(from, actor).some(u => book(s).guards[u.id]),
    '§28.17 Detail a guard before securing these prisoners')
  disposition(s, 'prisoners.secure', actor, {
    party: d.party, points: d.points, camp: d.camp,
    ...(d.path.length ? { transfer: { path: d.path, clearAndPassable: true } } : {}),
  })
  recoverNearby(s)
}, (s, actor) => parties(s).some(g => g.side !== actor && g.state === 'intake'))

const guardAvailable = (s: Game, actor: Side) =>
  Object.keys(book(s).guards).some(key => s.units[key]?.side === actor && s.units[key].status === 'active')

// A capture can be created inside a locked simultaneous phase. If there is
// no guard in the receiving hex, use §28.12 for a nearby guarded site.
function defaultPlacement(s: Game, actor: Side) {
  if (!prisonerPhases.includes(s.phase)) return
  for (const g of parties(s)) {
    if (g.state !== 'intake' || g.side === actor || !isLand(g.hex)) continue
    if (departure(actor, g.hex)) continue
    const guards = new Set(Object.keys(book(s).guards)
      .map(k => s.units[k]).filter(u => u?.side === actor && field(u)).map(u => u.hex))
    const count = (at: string) => parties(s).filter(p => p.state === 'held' && p.side === g.side && p.hex === at)
      .reduce((sum, p) => sum + p.points, 0)
    if (guards.has(g.hex)) {
      const n = count(g.hex), points = Math.min(g.points, 40 - n)
      if (points > 0) disposition(s, 'prisoners.secure', actor, { party: g.id, points, camp: n + points > 5 })
      if (g.state !== 'intake') continue
      guards.delete(g.hex)
    }
    if (!guards.size && actor === 'axis') continue
    const board = boardIndex(s)
    const walker = makeUnit(actor, { id: 'pow:escort', kind: 'infantry', hex: g.hex, cpa: 8, toe: 1 })
    const seen = new Set([g.hex])
    const queue = [{ at: g.hex, path: [] as string[], room: g.points }]
    for (const pos of queue) {
      if (pos.path.length >= 3) continue
      for (const at of neighbors(pos.at)) {
        if (seen.has(at) || board.zocs(at, g.side).length || enemyPresent(s, board, actor, at) ||
          !routeSteps(s, pos.at, at).some(step => routePrice(s, walker, pos.at, step))) continue
        seen.add(at)
        const n = count(at)
        const exit = departure(actor, at)
        const room = exit ? pos.room : Math.min(pos.room, 40 - n)
        if (!room) continue
        const path = [...pos.path, at]
        if (exit || guards.has(at)) {
          disposition(s, 'prisoners.secure', actor, { party: g.id, points: Math.min(room, g.points),
            camp: !exit && n + Math.min(room, g.points) > 5,
            transfer: { path, clearAndPassable: true } })
          if (g.state !== 'intake' || !book(s).parties[g.id]) break
        } else queue.push({ at, path, room })
      }
      if (g.state !== 'intake' || !book(s).parties[g.id]) break
    }
  }
}

export function passIntake(s: Game, actor: Side) {
  check(intakeWindow(s) === actor, '§28.12 No prisoner intake for this player')
  defaultPlacement(s, actor)
  settleIntake(s, actor)
  recoverNearby(s)
  if (['water', 'distribution', 'trucks', 'stageEnd'].includes(s.phase)) drink(s)
}

const escort = column.omit({ from: true })
const march = play('prisoners.escort', 'trucks', 'active', '28.13–18', escort.extend({
  path: z.array(hex).min(1).max(128), camp: z.boolean().default(false),
}), (s, actor, d) => {
  const lead = unit(s, d.guards[0], actor)
  const mover = d.truck ? unit(s, d.truck, actor) : lead
  const rated = d.truck ? convoyProfile(s, mover) : mover
  const moving = [...new Set([mover, ...d.guards.map(key => unit(s, key, actor))])]
  const board = boardIndex(s)
  let from = lead.hex
  const path: Step[] = []
  for (const to of d.path) {
    const here = board.occupied(to).filter(u => !moving.includes(u))
    const step = stepFor(s, rated, from, to, { here, moving })
    check(!board.hostileZone(to, actor) && !enemyPresent(s, board, actor, to), '§10.29 Enemy controls the convoy route')
    path.push(step)
    from = to
    // Resolve the first hostile field before another leg can be ordered.
    if (mineAt(s, to)?.side === other(actor)) break
  }
  issue(s, 'prisoners.escort', actor, { ...d, from: lead.hex, path })
  for (const step of path) {
    recordOccupation(s, step.to, actor, true)
    captureAt(s, lead, step.to)
    const mine = mineAt(s, step.to)
    if (mine && mine.side !== actor) {
      revealMine(s, step.to)
      if (d.truck && s.logistics && !mine.dummy && roll(s) >= 5) {
        truckLoss(s, mover, 1, step.to, true)
        lose(mover, 1)
      }
    }
  }
  if (d.truck) resolveWear(s)
}, guardAvailable)

const transit = play('prisoners.transit', 'trucks', 'active', '8.85, 28.16', escort.extend({
  to: z.enum(['A2802', 'Tripolitania']),
}), (s, actor, d) => {
  const lead = unit(s, d.guards[0], actor)
  issue(s, 'prisoners.transit', actor, { ...d, from: lead.hex })
  if (isLand(lead.hex)) recordOccupation(s, lead.hex, actor, true)
}, (s, actor) => actor === 'axis' && Object.keys(book(s).guards).some(k => {
  const u = s.units[k]
  return u?.side === actor && u.status === 'active' && !u.cp &&
    (u.hex === west || u.hex === 'Tripolitania' || !!s.registers.movement.transit[u.id])
}))

const escape = play('prisoners.escapeMove', 'trucks', 'active', '28.24', z.strictObject({
  party: id, path: z.array(hex).min(1).max(16),
}), (s, actor, d) => {
  const g = prisoner(s, d.party, actor, 'escaped')
  const walker = makeUnit(actor, { id: g.id, kind: 'infantry', hex: g.hex, cpa: 8, toe: g.points })
  const safe = locations(s, actor)
  for (const c of cells.values()) if (c.terrain === 'city' && controlled(s, c.id, actor)) safe.add(c.id)
  const finder = pathfinder(s, actor)
  const target = finder.nearest(g.hex, safe, Infinity, 'escape')
  check(target?.cost, '§28.24 No route toward friendly lines')
  let remaining = target.cost
  let from = g.hex
  drink(s, [g])
  const path = d.path.map(to => {
    const step = stepFor(s, walker, from, to)
    const cost = finder.nearest(to, safe, remaining, 'escape')?.cost
    check(cost !== undefined && cost < remaining, '§28.24 Escapees must move toward friendly lines')
    remaining = cost
    drink(s, [g], to)
    from = to
    return step
  })
  issue(s, 'prisoners.escapeMove', actor, { party: g.id, path, towardFriendly: true })
  recoverNearby(s)
}, (s, actor) => parties(s).some(g => g.side === actor && g.state === 'escaped'))

function canDetail(s: Game, side: Side) {
  if (!s.world || s.registers.recon.patrol || s.registers.combat.pending) return false
  if (!['reorganization', 'movement', 'position', 'trucks'].includes(s.phase) &&
    !parties(s).some(g => g.side !== side && g.state === 'intake')) return false
  return rosterValues(s.units).some(u => u.side === side && u.kind === 'infantry' && field(u) && u.toe && !isReplacement(s, u) &&
    !book(s).guards[u.id] && !u.work && !u.reserve && !u.pinned && !u.engaged && u.cohesion > -26)
}

function canReturn(s: Game, side: Side) {
  return Object.keys(book(s).guards).some(key => s.units[key]?.side === side && guardHome(s, s.units[key]))
}

function canCamp(s: Game, side: Side) {
  const here = new Map<string, number>()
  for (const g of parties(s)) if (g.state === 'held' && g.side !== side && !book(s).camps[g.hex]) {
    const n = (here.get(g.hex) ?? 0) + g.points
    if (n > 5) return true
    here.set(g.hex, n)
  }
  return false
}

function checkGuardStack(s: Game, side: Side, at: string) {
  const here = boardIndex(s).occupied(at, side)
  const { companies, points } = stackLoad(s, at, here)
  check(cells.get(at)?.terrain === 'city' || companies <= 5, '§9.25 Too many independent companies')
  check(points <= Math.max(stackLimit(at), s.world?.stackAllowance?.[at] ?? 0), '§9.31 Terrain stacking limit exceeded')
}

export const prisoners: PlayPack = {
  plays: [
    surrender, secure, march, transit, escape,
    play('prisoners.detail', prisonerPhases, 'both', '28.22', z.strictObject({ unit: id }), (s, actor, d) => {
      check(field(unit(s, d.unit, actor)), '§28.22 Detail an on-map infantry unit')
      let guard: string
      do guard = 'guard:' + actor + ':' + ++book(s).guardSerial[actor]
      while (s.units[guard])
      disposition(s, 'prisoners.detail', actor, { ...d, guard })
      checkGuardStack(s, actor, s.units[guard].hex)
    }, canDetail),
    play('prisoners.return', surrenderPhases, 'both', '28.22', z.strictObject({ guard: id }),
      (s, actor, d) => {
        const at = unit(s, d.guard, actor).hex
        issue(s, 'prisoners.return', actor, d)
        if (isLand(at)) checkGuardStack(s, actor, at)
      }, canReturn),
    play('prisoners.camp', prisonerPhases, 'both', '28.14', z.strictObject({ hex }),
      (s, actor, d) => disposition(s, 'prisoners.camp', actor, d), canCamp),
  ],
  enter(s) {
    if (!s.world) return
    if (s.phase === 'setup' && ['tobruk', 'fox'].includes(s.scenario) && !book(s).benghazi) {
      issue(s, 'prisoners.benghazi', 'cw', { guard: 'guard:cw:benghazi' })
      const guard = s.units['guard:cw:benghazi']
      if (s.logistics) guard.stock.ammo = ammoCapacity(s, guard)
    }
    if (s.phase === 'movement' || s.phase === 'position') inspectZoc(s)
    autoFeed(s)
    recoverNearby(s)
  },
  auto(s) {
    if (!s.world) return
    if (s.phase === 'movement' || s.phase === 'assault') inspectZoc(s)
    if (s.phase === 'reaction') inspectZoc(s, true)
    autoFeed(s)
    recoverNearby(s)
    if (['water', 'distribution', 'trucks', 'stageEnd'].includes(s.phase)) drink(s)
  },
}
