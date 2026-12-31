// Agent commands contain choices only. The rule layer accounts for the
// supplies, damaged vehicles, service crews and resulting replacement lots.
import { editUnits, rosterValues } from '../rosters.ts'
import { z } from 'zod'
import { other, sides, type Game, type Side, type Unit } from '../model.ts'
import { pair, roll } from '../random.ts'
import { issue } from '../registry.ts'
import { check, hex, id, positive, RuleError, unit, weatherAt } from '../rules.ts'
import { breakdownChecks, repairBatchKey } from '../rules/breakdown.ts'
import { repairSite } from '../rules/engineering.ts'
import { checkStack, offMapDistance, routePrice, type Step } from '../rules/movement.ts'
import { canWaterMove } from '../rules/rations.ts'
import { canFuelMove, tankCapacity, unlimitedBase } from '../rules/supply.ts'
import { scenarioData } from '../setup/scenario.ts'
import { makeUnit, spend } from '../units.ts'
import { boardIndex, controlled, recordOccupation, routeSteps } from '../world/board.ts'
import { country, distance, isLand, neighbors, place } from '../world/map.ts'
import { pathfinder } from '../world/paths.ts'
import { play, type PlayPack } from './types.ts'

const base = (side: Side) => side === 'cw' ? place('cairo')[0] : 'Tripoli'
function addCrews(s: Game, owner: Side, at: string) {
  for (const key of owner === 'cw' ? ['cw:A', 'cw:B', 'cw:C'] : ['de:M']) {
    const id = 'recovery:' + key
    if (s.units[id]) continue
    const u = editUnits(s)[id] = makeUnit(owner, { id, kind: 'recovery', hex: at, toe: 1, stacking: 0, cpa: 25 })
    if (s.logistics) u.stock.fuel = tankCapacity(s, u)
  }
}

type InitialDamage = {
  all_tanks?: boolean, weapon: string, points: number,
  placement: { hexes?: string[], place?: string },
}
function seventh(s: Game, u: Unit) {
  if (u.side !== 'cw' || u.kind !== 'armor' || u.id === 'unit:cw:6-rtr') return false
  if (u.id === 'unit:cw:4-rtr') return true // §61.38, September 1979 correction
  const assigned = s.registers.forces.assigned
  const seen = new Set<string>()
  for (let key = assigned[u.id]; key && !seen.has(key); key = assigned[key]) {
    if (key === 'unit:cw:7th-armored-div-hq') return true
    seen.add(key)
  }
  return !!s.registers.forces.profiles[u.id]?.seventhArmored &&
    place('alexandria').some(at => distance(u.hex, at) <= 1)
}

function seedBreakdowns(s: Game) {
  // §§60–63. Two non-OA crew types and the early Alexandria lots appear
  // only in the printed notes. The other starts carry structured damage.
  const start = scenarioData(s)
  const group = s.scenario === 'campaign' ? 1 : start.group
  if (group >= 2) addCrews(s, 'axis', group === 2 ? 'Tripolitania' : place('benghazi')[0])
  if (group >= 3) addCrews(s, 'cw', base('cw'))
  if (group === 1) {
    for (const [model, points] of [['weapon:cw:a9-cruiser', 2], ['weapon:cw:a10-cruiser', 1]] as const)
      issue(s, 'breakdown.seed', 'cw', { kind: 'tank', model, points, origin: 'cw', hex: place('alexandria')[0] })
  }
  for (const side of sides) {
    const lots: InitialDamage[] = start.sides[side].broken_down ?? []
    for (const lot of lots) {
      if (lot.all_tanks) {
        for (const u of rosterValues(s.units)) {
          if (!seventh(s, u)) continue
          const p = s.registers.forces.profiles[u.id]
          if (p) p.seventhArmored = true
          issue(s, 'breakdown.refit', 'cw', { unit: u.id })
        }
      } else {
        const site = lot.placement.hexes?.[0] ?? place(lot.placement.place!)[0]
        check(isLand(site), '§§62–63 Unknown initial repair site')
        issue(s, 'breakdown.seed', side, { hex: site, kind: 'tank', model: lot.weapon,
          points: lot.points, origin: side === 'cw' ? 'cw' : 'german' })
      }
    }
  }
}

// §4.43. These counters have a schedule entry without an OA record.
function arrivals(s: Game) {
  if (s.turn === 24 && s.stage === 3) addCrews(s, 'axis', base('axis'))
  if (s.turn === 29 && s.stage === 2) addCrews(s, 'cw', base('cw'))
  for (const [squad, due] of Object.entries(s.registers.breakdown.returns)) {
    if (s.turn < due) continue
    const u = s.units[squad]
    issue(s, 'breakdown.return', u.side, { squad, hex: base(u.side) })
    if (s.logistics) u.stock.fuel = tankCapacity(s, u)
  }
}

/** Also called at intermediate convoy and forced-movement stops. */
export function resolveWear(s: Game) {
  if (s.scenario === 'brevity') return
  if (!s.world || !['breakdown', 'trucks', 'retreat', 'assault'].includes(s.phase)) return
  for (const side of sides) {
    for (const g of breakdownChecks(s, side)) {
      const threatened = g.units.filter(k => s.registers.breakdown.wear[k].threatened)
      issue(s, 'breakdown.check', side, { unit: g.unit, dice: pair(s), threatened })
    }
  }
}

const parts = z.array(z.strictObject({ marker: id, points: positive })).min(1).max(1_000)
function marker(s: Game, actor: Side, key: string) {
  const m = s.registers.breakdown.markers[key]
  check(m?.side === actor, '§22.11 No friendly marker of that ID')
  return m
}

function facility(s: Game, side: Side, at: string) {
  const site = repairSite(s, at)
  if (!site || site.type === 'disabled') return false
  if (site.owner) return site.owner === side && !controlled(s, at, other(side))
  if (at === 'Tripoli') return side === 'axis'
  if (!isLand(at) || controlled(s, at, other(side))) return false
  if (controlled(s, at, side)) return true
  return country(at) === (side === 'axis' ? 'libya' : 'egypt')
}

function towTruck(side: Side) {
  const u = makeUnit(side, { id: 'Tow', kind: 'truck', cpa: 30, toe: 1, hex: 'Tow' })
  u.id = '#tow'
  return u
}

function availableCrew(s: Game, actor: Side, u: Unit) {
  return u.kind === 'recovery' && u.side === actor && u.status === 'active' && !u.italian && !u.reserve &&
    !u.railUsed && !u.work && !u.pinned && !s.registers.movement.transit[u.id] &&
    !s.registers.movement.transited.includes(u.id)
}

// A crew is a noncombat unit and changes ordinary control as it passes.
// Keep its final crossing for road stacking and later rain in the delta.
function recordCrewMovement(s: Game, u: Unit, path: Step[]) {
  for (const step of path) recordOccupation(s, step.to, u.side, false)
  const last = path.at(-1)!
  s.registers.movement.markers[u.id] = { hex: last.to, terrain: last.terrain, via: last.via }
}

function towable(s: Game, actor: Side) {
  const b = s.registers.breakdown
  let crews: Set<string> | undefined
  return Object.values(b.markers).some(m => {
    if (m.side !== actor || m.held || m.towed) return false
    if (m.hex.startsWith('#') && m.hex.endsWith(':') !== (s.phase === 'towing')) return false
    if (s.phase !== 'towing') {
      if (m.kind !== 'tank') return false
      crews ??= new Set(rosterValues(s.units).filter(u => availableCrew(s, actor, u) &&
        u.cp < 25 && b.crews[u.id] !== 'repair' && !b.towed.includes(u.id)).map(u => u.hex))
      if (!crews.has(m.hex)) return false
    }
    return !facility(s, actor, m.hex)
  })
}

/** Reconstruct the cheapest legal crossing for each consecutive pair.
 * The map supplies both the terrain and all possible routes. */
function itinerary(s: Game, side: Side, at: string, path: string[], kind: 'claim' | 'tow' | 'squad',
    squad?: Unit, budget = Infinity, board = boardIndex(s)) {
  let from = at
  const truck = towTruck(side), result: Step[] = []
  for (const to of path) {
    const strict = !!squad || kind === 'claim'
    check(!(strict ? board.zocs(to, other(side)).length : board.hostileZone(to, side)) &&
      !board.occupied(to, other(side)).length, '§§21.55, 21.64, 22.63 Enemy blocks this route')
    let best: Step | undefined
    let price = Infinity
    for (const step of routeSteps(s, from, to)) {
      const p = routePrice(s, kind === 'squad' ? squad! : truck, from, step, 'standard')
      if (!p || p.cp >= price) continue
      if (squad) {
        try {
          checkStack(s, step, board.occupied(to, side).filter(u => u !== squad), [squad], true)
        } catch (e) {
          if (e instanceof RuleError) continue // Try an off-road crossing if the road is full.
          throw e
        }
      }
      best = step
      price = p.cp
    }
    check(best, '§21.63 No traversable vehicle route')
    if (price > budget) break
    result.push(best)
    budget -= price
    from = to
  }
  return result
}

// §21.67. Compare the cost of reaching each available workshop as a
// medium truck. The Tripoli route includes the full western-box legs.
function towardShop(s: Game, actor: Side, at: string, squad: Unit | undefined, limit: number) {
  const west = actor === 'axis' && facility(s, actor, 'Tripoli')
  if (!isLand(at)) {
    check(west && (at.startsWith('#') || ['Tripolitania', 'Gabes', 'Tunis'].includes(at)),
      '§8.89 No western leg to a repair facility')
    return 'Tripoli'
  }
  const targets = Object.keys(s.registers.engineering.sites).filter(h => isLand(h) && facility(s, actor, h))
  const finder = pathfinder(s, actor, { towing: squad ? 'squad' : 'marker', towingOrigin: at })
  let dest = finder.nearest(at, targets, Infinity)
  const cp = squad ? 20 : 10
  const westernCost = offMapDistance('A2802', 'Tripoli', cp) * cp
  if (west && (dest?.cost ?? Infinity) > westernCost) {
    const start = finder.nearest(at, ['A2802'], (dest?.cost ?? Infinity) - westernCost)
    if (start && (!dest || start.cost + westernCost < dest.cost)) {
      if (!start.path.length) return 'Tripoli'
      dest = start
    }
  }
  check(dest?.path.length, '§21.67 Already at a repair facility or none reachable')
  const path = itinerary(s, actor, at, dest.path, 'tow', squad, limit)
  check(path.length > 0, '§21.63 Insufficient CP for the next towing step')
  return path
}

const tow = play('breakdown.tow', ['trucks', 'towing'], 'active', '21.61–67, 22.65',
  z.strictObject({ parts, squad: id.optional(), maxCP: z.number().positive().max(20).optional() }),
  (s, actor, d) => {
    const m = marker(s, actor, d.parts[0].marker)
    const q = d.squad ? unit(s, d.squad, actor) : undefined
    check((s.phase === 'trucks') === !!q, '§22.65 Only squadron towing moves in the convoy phase')
    check(!q || (q.kind === 'recovery' && q.hex === m.hex), '§22.65 Squadron must be present')
    const limit = Math.min(d.maxCP ?? 20, q ? Math.min(20, 25 - q.cp) : 10)
    const path = towardShop(s, actor, m.hex, q, limit)
    check(path !== 'Tripoli' || limit >= (q ? 20 : 10), '§8.89 Western towing requires a full stage')
    issue(s, 'breakdown.tow', actor, { squad: d.squad, parts: d.parts, path, clearTowardNearest: true })
    if (q && path !== 'Tripoli') recordCrewMovement(s, q, path)
  }, towable)

/** Solo squadron options for a commander's moves() query. Only inspect
 * stock, the current position and one adjacent step. No CP or fuel is paid. */
export function dispatchOptions(s: Game, actor: Side, unitId: string,
    probe?: { canFuelMove(u: Unit, cp: number, previousCp?: number): boolean }, board?: ReturnType<typeof boardIndex>): string[] {
  const u = s.units[unitId]
  if (!s.world || s.phase !== 'trucks' || s.phasing !== actor || s.confirmed.includes(actor) ||
    !u || !availableCrew(s, actor, u) || !isLand(u.hex) || !canWaterMove(s, u)) return []
  const budget = Math.min(25, u.cpa) - u.cp
  if (budget <= 0) return []
  const b = board ?? boardIndex(s), prior = s.registers.breakdown.dispatch[unitId] ?? 0
  return neighbors(u.hex).filter(to => {
    try {
      const [step] = itinerary(s, actor, u.hex, [to], 'squad', u, budget, b)
      if (!step) return false
      const cp = routePrice(s, u, u.hex, step, 'standard')!.cp
      spend({ ...u }, cp)
      return probe ? probe.canFuelMove(u, cp, prior) : canFuelMove(s, u, cp, prior)
    } catch (e) {
      if (e instanceof RuleError) return false
      throw e
    }
  })
}

const dispatch = play('breakdown.dispatch', 'trucks', 'active', '22.63, 22.7',
  z.strictObject({ squad: id, path: z.array(hex).min(1).max(50), source: id.optional() }),
  (s, actor, d) => {
    const u = unit(s, d.squad, actor)
    check(u.kind === 'recovery' && isLand(u.hex), '§22.63 A squadron on the map is required')
    const path = itinerary(s, actor, u.hex, d.path, 'squad', u)
    issue(s, 'breakdown.dispatch', actor, { squad: u.id, path, clear: true, source: d.source })
    recordCrewMovement(s, u, path)
  }, (s, actor) => rosterValues(s.units).some(u => availableCrew(s, actor, u) && u.cp < 25 && isLand(u.hex)))

// Entry has already changed ownership. Keeping it in place needs no order.
const relocate = play('breakdown.claim', ['movement', 'reaction', 'retreat', 'assault'], 'both', '14.52–53, 21.55',
  z.strictObject({ marker: id, scrap: z.boolean().default(false), path: z.array(hex).max(3).default([]) }),
  (s, actor, d) => {
    const m = marker(s, actor, d.marker), b = s.registers.breakdown
    check(b.claimed[m.id], '§21.55 Only a newly captured marker may be moved for free')
    if (d.scrap) {
      check(m.destroyed && !d.path.length, '§14.52 Only destroyed tank markers can be scrapped')
      delete b.markers[m.id]
    } else {
      const path = itinerary(s, actor, m.hex, d.path, 'claim')
      check(path.length, '§21.55 Supply a relocation path or keep the marker in place')
      m.hex = path.at(-1)!.to
    }
    delete b.claimed[m.id]
  }, (s, actor) => Object.keys(s.registers.breakdown.claimed).some(id => s.registers.breakdown.markers[id]?.side === actor))

function repairable(s: Game, actor: Side) {
  const b = s.registers.breakdown
  if (!Object.keys(b.markers).length) return false
  const board = boardIndex(s), enemy = other(actor)
  return Object.values(b.markers).some(m => {
    const at = m.hex
    if (m.side !== actor || m.held || m.towed || at.startsWith('#') || board.occupied(at, enemy).length ||
      b.jobs.some(j => j.key === repairBatchKey(m))) return false
    const storm = ['rain', 'sand'].includes(weatherAt(s, at))
    const controlled = !!board.zocs(at, enemy).length
    const site = repairSite(s, at)
    const shop = site && facility(s, actor, at) &&
      (site.type === 'major' || !storm && (!controlled || site.city))
    const field = !storm && !controlled && board.occupied(at, actor).some(u => {
      if (u.kind !== 'recovery') return !m.destroyed && !s.registers.movement.transit[u.id]
      return m.kind === 'tank' && availableCrew(s, actor, u) && b.crews[u.id] !== 'tow' &&
        !b.resting.includes(u.id) && (actor === 'cw' ? !m.destroyed || m.origin === 'cw' : m.origin === 'german')
    })
    if (!field && !shop) return false
    if (!s.logistics || unlimitedBase(s, actor, at)) return true
    let fuel = 0, stores = 0
    for (const d of Object.values(s.depots)) {
      if (d.hex !== at || d.side !== actor || d.kind === 'dummy' || d.kind === 'depot') continue
      fuel += d.stock.fuel
      stores += d.stock.stores
    }
    if (m.destroyed) return fuel >= 2 && stores >= 2
    if (field) return m.kind === 'truck' || m.kind === 'recce' || fuel >= 1
    return fuel >= 1 && stores >= 1
  })
}

const repair = play('breakdown.repair', 'repair', 'active', '22.11–44',
  z.strictObject({ parts, field: z.boolean().optional(), squad: id.optional(), source: id.optional() }),
  (s, actor, d) => {
    const m = marker(s, actor, d.parts[0].marker)
    const board = boardIndex(s)
    check(!board.occupied(m.hex, other(actor)).length, '§22.11 Enemy occupation prevents repairs')
    const shop = facility(s, actor, m.hex)
    const field = d.field ?? (!shop || !!d.squad)
    check(field || shop, '§22.31 No friendly working repair facility')
    const enemyZone = !!board.zocs(m.hex, other(actor)).length
    issue(s, 'breakdown.prepare', actor, { ...d, field, enemyZone })
  }, repairable)

export const breakdown: PlayPack = {
  plays: [tow, dispatch, relocate, repair],
  enter(s) {
    if (!s.world) return
    if (s.phase === 'setup') seedBreakdowns(s)
    if (s.phase === 'arrivals') arrivals(s)
  },
  auto(s) {
    if (!s.world) return
    resolveWear(s)
    if (s.phase !== 'repair') return
    const b = s.registers.breakdown
    while (b.jobs.length) {
      const dice = Array.from({ length: b.jobs[0].dice }, () => roll(s))
      issue(s, 'breakdown.roll', s.phasing!, { dice })
    }
  },
}
