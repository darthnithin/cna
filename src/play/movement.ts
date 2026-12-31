// Agents choose a destination, route and companions. Everything observable on
// the game board, including contact before an approach, comes from the draft.
import { rosterValues } from '../rosters.ts'
import { copyGame } from '../copy.ts'
import { z } from 'zod'
import { other, type Game, type Side, type Unit } from '../model.ts'
import { roll } from '../random.ts'
import { issue } from '../registry.ts'
import { check, hex, id, RuleError, unit } from '../rules.ts'
import { effectiveCPA, lose, spend, changeCohesion } from '../units.ts'
import { separate } from '../rules/command.ts'
import { airEvacuation } from '../rules/air.ts'
import { mineAt, mineEngineer, revealMine } from '../rules/engineering.ts'
import { canDepart, formation, stacking } from '../rules/forces.ts'
import {
  assertMayMove, checkStack, crossesZoc, departure, progress, routePrice, type Step, type Zone,
} from '../rules/movement.ts'
import { canWaterMove, requireWater } from '../rules/rations.ts'
import { canFuelMove, fuelCost, fuelMove, supplyIndex, supplyProbe, type SupplyIndex } from '../rules/supply.ts'
import { attachedTrucks, chargeConvoy } from '../rules/transport.ts'
import { boardIndex, isCombat, recordOccupation, routeSteps, stackLimit } from '../world/board.ts'
import { distance, isLand, neighbors } from '../world/map.ts'
import { dispatchOptions } from './breakdown.ts'
import { checkDeclaredAssault } from './combat.ts'
import { inspectZoc } from './prisoners.ts'
import { interceptWindow } from './recon.ts'
import { convoyOptions, moveSupplies } from './transport.ts'
import { play, type PlayPack } from './types.ts'

type Board = ReturnType<typeof boardIndex>
type Leg = Step & { zones: Zone[], mineRolls?: Record<string, number> }
type Via = 'open' | 'road' | 'track' | 'railroad' | 'auto'
const path = z.array(hex).min(1).max(2000)
const march = z.strictObject({
  unit: id, path, stack: z.array(id).max(2000).default([]),
  via: z.array(z.enum(['open', 'road', 'track', 'railroad', 'auto'])).max(2000).optional(),
})
const movementOrder = march.extend({
  declareAssault: z.union([z.boolean(), hex]).default(false),
  depots: z.array(id).max(2000).default([]),
})
type March = z.output<typeof march>
type Approach = { adjacent: string[], rommel: boolean, air: boolean }

function group(s: Game, actor: Side, unitId: string, stack: string[] = []) {
  const lead = unit(s, unitId, actor)
  const chosen = [unitId, ...stack]
  check(new Set(chosen).size === chosen.length, '§8.0 Duplicate unit in stack')
  const all = new Set<Unit>()
  for (const key of chosen) {
    const u = unit(s, key, actor)
    if (all.has(u)) continue
    all.add(u)
    for (const v of formation(s, u)) all.add(v)
  }
  const result = [...all]
  check(result.every(u => u.hex === lead.hex && u.side === actor), '§19 Move an attached formation together')
  return result
}

function helps(s: Game, units: Unit[]) {
  return units.some(u => {
    const kind = mineEngineer(s, u)
    return kind === 'battalion' || kind === 'hq' && u.side === 'cw'
  })
}

function exposed(s: Game, u: Unit, step: Step, engineer: boolean) {
  const m = mineAt(s, step.to)
  return !!m && m.side !== u.side && !m.dummy && !engineer && !mineEngineer(s, u) && u.toe > 0 &&
    u.motorized && ['infantry', 'armor', 'truck'].includes(u.kind)
}

/** §26.25. Used by combat for retreats, which have their own CP ledger. */
export function mineLoss(s: Game, u: Unit, step: Step, engineer: boolean): number {
  const field = mineAt(s, step.to)
  if (field && field.side !== u.side) revealMine(s, step.to)
  return exposed(s, u, step, engineer) && roll(s) >= 5 ? 1 : 0
}

function mineDice(s: Game, units: Unit[], legs: Leg[]) {
  const engineer = helps(s, units)
  for (const leg of legs) {
    for (const u of units) if (exposed(s, u, leg, engineer)) (leg.mineRolls ??= {})[u.id] = roll(s)
  }
}

// R-189. Forced setup excess can only shrink. Once it expires it cannot
// be recreated by moving a unit back later in the same player turn.
function allowances(s: Game, b: Board) {
  const world = s.world!
  if (!world.stackAllowance) {
    const raised: Record<string, number> = {}
    const spots = new Set(rosterValues(s.units).filter(u => u.status === 'active' && isLand(u.hex)).map(u => u.hex))
    for (const at of spots) {
      const n = Math.max(b.stackValue(at, 'cw'), b.stackValue(at, 'axis'))
      if (n > stackLimit(at)) raised[at] = n
    }
    world.stackAllowance = raised
    return
  }
  for (const [at, ceiling] of Object.entries(world.stackAllowance)) {
    const n = Math.max(b.stackValue(at, 'cw'), b.stackValue(at, 'axis'))
    check(n <= ceiling, '§9.14 A forced setup stack may not grow at ' + at)
    if (n <= stackLimit(at)) delete world.stackAllowance[at]
    else world.stackAllowance[at] = n
  }
}

function occupants(b: Board, units: Unit[], at: string) {
  return b.occupied(at).filter(v => !units.includes(v))
}

// Inspect all legal route types, which matters when the road is congested
// but the terrain beside it is passable, or a storm cuts the track.
function legAt(s: Game, b: Board, units: Unit[], from: string, to: string, stop: boolean,
               via: Via = 'auto', convoy = units.flatMap(u => attachedTrucks(s, u))) {
  const actor = units[0].side, here = occupants(b, units, to)
  check(isLand(from) && isLand(to) && neighbors(from).includes(to), '§8.13 Need adjacent land hexes')
  check(here.every(v => v.side === actor) && !(actor === 'cw' && s.rommel === 'present' &&
    s.registers.command?.hex === to), '§8.13 Enemy-occupied hex')
  const routes = routeSteps(s, from, to).filter(p => via === 'auto' || p.via === via)
  const engineer = helps(s, units)
  let best: Step | undefined, least = Infinity, wear = Infinity
  for (const step of routes) {
    const rates = units.map(u => routePrice(s, u, from, step, undefined, engineer || !!mineEngineer(s, u)))
    if (rates.some(v => !v) || convoy.some(u => !routePrice(s, u, from, step))) continue
    const cp = rates.reduce((n, v) => n + v!.cp, 0)
    const bp = rates.reduce((n, v) => n + v!.bp, 0)
    if (cp > least || cp === least && bp >= wear) continue
    try {
      checkStack(s, step, here, units, stop)
    } catch (e) {
      if (!(e instanceof RuleError) || routes.length === 1) throw e
      continue
    }
    best = step
    least = cp
    wear = bp
  }
  check(best, '§§8.3, 9 No passable route from ' + from + ' to ' + to)
  const zones = b.zocs(to, other(actor))
  return { leg: { ...best, zones } as Leg, here }
}

/** §§9.35, 10.23, 13, 15. The combat system handles results and CP. */
export function retreatRoute(s: Game, units: Unit[], path: string[], forced: boolean): Step[] {
  check(units.length && path.length, '§13 Retreat requires units and a destination')
  const actor = units[0].side, b = boardIndex(s)
  let from = units[0].hex
  check(units.every(v => v.status === 'active' && v.hex === from && v.side === actor), '§13 Invalid retreating stack')
  return path.map((to, i) => {
    const { leg, here } = legAt(s, b, units, from, to, forced || i === path.length - 1)
    check(!leg.zones.length || !units.some(u => u.kind === 'recovery'), '§22.63 Delivery squadron may not enter an enemy ZOC')
    check(!leg.zones.length || here.some(v => isCombat(s, v)), '§10.23 Retreat into enemy control')
    from = to
    const { zones: _, ...step } = leg
    return step
  })
}

function mayReact(s: Game, b: Board, u: Unit, approaching: Unit, declared: boolean): boolean {
  const truck = s.registers.transport.trucks[u.id]
  if (!canDepart(s, u) || u.airPinned || u.engaged || u.pinned || !u.cpa || u.cohesion <= -26 || u.railUsed || u.reserve === 2 ||
      s.registers.movement.transit[u.id] || s.registers.movement.transited.includes(u.id) ||
      !u.motorized && !s.registers.prisoners.guards[u.id] || u.kind === 'raider' ||
      truck?.host && truck.duty !== 'supply' || s.registers.recon.escort?.sas === u.id) return false
  if (s.registers.movement.progress[u.id]?.zones.length || b.zocs(u.hex, approaching.side).length) return false
  // §32.58 D gives motorization points carrying a supply counter their own
  // reaction threshold. §47.32 still restricts air depots to the truck phase.
  if (truck?.duty === 'supply') {
    const load = truck.host && s.depots[truck.host]
    return !s.logistics && !!load && load.kind !== 'depot' && u.cp < 15 && effectiveCPA(approaching) < 35
  }
  const friends = b.occupied(u.hex, u.side)
  const protectedByCombat = friends.some(v => isCombat(s, v))
  if ((u.kind === 'truck' || u.kind === 'recovery') && !protectedByCombat) return false
  if (u.kind === 'recovery' && u.cp >= 25) return false
  if (u.kind === 'sgsu' && protectedByCombat) return false
  const a = stacking(s, approaching), d = stacking(s, u)
  return !declared || a <= 1 && d >= 5 || !a && d >= 2 || effectiveCPA(approaching) < effectiveCPA(u) + 6
}

// R-139. Evaluate the ZOC against a pre-move board, never the position
// containing the approaching force at its destination.
function approach(s: Game, b: Board, lead: Unit, at: string, declared: boolean | string): Approach {
  const enemy = other(lead.side)
  const adjacent = neighbors(at).flatMap(loc => b.occupied(loc, enemy))
    .filter(v => mayReact(s, b, v, lead, declared === true || declared === v.hex)).map(v => v.id)
  const commander = s.registers.command?.hex
  const rommel = enemy === 'axis' && s.rommel === 'present' && !!commander &&
    distance(at, commander) === 1 && !b.zocs(commander, lead.side).length
  return { adjacent, rommel, air: airEvacuation(s, at) }
}

export function needsReaction(s: Game): boolean {
  const t = s.registers.movement.trigger
  return !!(s.world && s.phase === 'movement' && (
    Object.values(s.registers.recon.raiders).some(party => party.reaction) ||
    t && (t.rommel || t.adjacent.length || airEvacuation(s, s.units[t.mover].hex))
  ))
}

// Raw contact is determined once at the start, and recomputed before the
// hold-off check. A reaction interrupt must not erase spending or stops.
function observe(s: Game, b: Board, start: boolean) {
  const near = new Map<string, boolean>()
  for (const u of rosterValues(s.units)) {
    if (u.status !== 'active' || !isLand(u.hex) || !start && u.side !== s.phasing) continue
    const p = progress(s, u)
    if (start && (p.cp || p.stopped)) continue
    const enemy = other(u.side)
    p.zones = b.zocs(u.hex, enemy)
    if (start || u.side !== s.phasing) continue
    if (!near.has(u.hex)) {
      const hostile = (at: string) => b.occupied(at, enemy).some(v => isCombat(s, v))
      near.set(u.hex, neighbors(u.hex).some(h => hostile(h) || neighbors(h).some(hostile)))
    }
    p.near = near.get(u.hex)!
  }
}

function stops(s: Game, units: Unit[], leg: Leg, here: Unit[], first: boolean) {
  let halt = false
  for (const u of units) {
    if (!crossesZoc(s, u, leg, here, units)) continue
    if (first && departure(s, u).contact)
      check(s.registers.movement.advances.includes(leg.to), '§10.24 Cannot move directly between ZOCs')
    halt = true
  }
  return halt
}

function marchOrder(s: Game, actor: Side, d: March, declare: boolean | string = false, depots: string[] = []) {
  check(s.world && !needsReaction(s), '§8.5 Resolve the pending reaction first')
  check(!d.via || d.via.length === d.path.length, '§8.33 Choose one route per ordered hex')
  const units = group(s, actor, d.unit, d.stack)
  const b = boardIndex(s), origin = units[0].hex
  const lead = units.find(u => isCombat(s, u))
  check(!depots.length || lead === units[0], '§32.33 Lead with the combat unit escorting the supply counter')
  const phasing = s.phase === 'movement'
  // §§27.43–44. Raiders never obstruct travel. Entering their hex opens
  // an optional search for each combat counter still entitled to one.
  const recon = s.registers.recon
  const search = phasing && lead && units.some(v => isCombat(s, v) && v.kind !== 'hq' && !recon.spotters.includes(v.id))
  const sightings = new Set(search ? Object.keys(recon.raiders).map(key => s.units[key])
    .filter(v => v.status === 'active' && v.side !== actor).map(v => v.hex) : [])
  // Validate even the part beyond the first stop. Otherwise a commander
  // could append an impossible crossing and ask whether validation passed
  // to learn that a concealed encounter had interrupted the march.
  const plan: Leg[] = [], convoy = units.flatMap(v => attachedTrucks(s, v))
  let from = origin, trigger: Approach | null = null, until = d.path.length, halted = false
  for (const [i, to] of d.path.entries()) {
    const last = i === d.path.length - 1
    const { leg, here } = legAt(s, b, units, from, to, last, d.via?.[i], convoy)
    from = to
    if (halted) continue
    plan.push(leg)
    halted = stops(s, units, leg, here, i === 0) || mineAt(s, to)?.side === other(actor)
    if (phasing && lead) {
      const threat = approach(s, b, lead, to, last && declare)
      // Visible counters and minefield markers define the intended end.
      // The actual march can be cut short by a raider or an air evacuation.
      halted ||= threat.rommel || neighbors(to).some(h => b.occupied(h, other(actor)).length > 0)
      if (!trigger && (last || halted || threat.air || sightings.has(to))) {
        // §§9.31–32. A counter may pass through a full friendly stack.
        // An optional search cannot turn that march into an illegal stop.
        if (!last && !halted && !threat.air) {
          try {
            checkStack(s, leg, here, units, true)
          } catch (e) {
            if (e instanceof RuleError) continue
            throw e
          }
        }
        trigger = threat
        until = i + 1
      }
    }
  }
  check(!declare || lead && plan.length === d.path.length, '§8.53 Declare an assault only at the intended end of movement')
  const name = phasing ? 'movement.move' : s.phase === 'reaction' ? 'movement.react' : 'movement.relocate'
  function apply(game: Game, legs: Leg[], promise: boolean | string, verify: boolean) {
    issue(game, name, actor, {
      unit: d.unit, stack: units.slice(1).map(v => v.id), path: legs,
      ...(phasing ? { declareAssault: promise } : {}),
    })
    if (depots.length) moveSupplies(game, game.units[d.unit], legs, depots, origin)
    const t = game.registers.movement.trigger
    if (verify && promise && t?.declared) checkDeclaredAssault(game, game.units[t.mover], t.declared)
    return t
  }
  // A long, unaffordable route or impossible declaration must fail even
  // if a hidden raider would shorten the route or mines would kill the
  // declaring unit. Rehearse such orders without casualties or live dice.
  const interrupted = until < plan.length
  const field = mineAt(s, plan.at(-1)!.to)?.side === other(actor)
  const rehearse = interrupted || (field && !!declare)
  if (rehearse) {
    const safe = Object.fromEntries(units.map(u => [u.id, 1]))
    const path = plan.map((leg, i) => field && i === plan.length - 1 ? { ...leg, mineRolls: safe } : leg)
    apply(copyGame(s), path, declare, true)
  }
  const legs = plan.slice(0, until)
  mineDice(s, units, legs)
  const end = legs.at(-1)!
  if (phasing && lead && end.mineRolls) {
    const survivor = units.find(v => isCombat(s, v) && !(v.toe === 1 && end.mineRolls![v.id] >= 5))
    if (survivor && survivor !== lead) trigger = approach(s, b, survivor, end.to, false)
  }
  const t = apply(s, legs, interrupted ? false : declare, !rehearse)
  if (phasing && t && trigger) {
    t.adjacent = t.adjacent.filter(k => trigger!.adjacent.includes(k))
    t.rommel = trigger.rommel
  }
  inspectZoc(s)
  if (t) t.adjacent = t.adjacent.filter(k => s.units[k].status === 'active')
  if (Object.keys(s.world.stackAllowance ?? {}).length) allowances(s, boardIndex(s))
}

// Unlike issuing an order, a legal-destination query cannot draw dice, spend
// supply or set a progress marker. It examines at most the six adjoining cells.
type FuelProbe = { canFuelMove(u: Unit, cp: number, previousCp?: number): boolean, stock?: SupplyIndex }
export function moveOptions(s: Game, actor: Side, unitId: string, probe?: FuelProbe): string[] {
  return options(s, actor, unitId, probe)
}

/** Shared, read-only inquiry for one immutable Match position. A submitted
 * order replaces that position. Never retain this function across orders. */
export function movementProbe(s: Game, actor: Side) {
  const board = boardIndex(s), fuel = supplyProbe(s, actor)
  const memo = new Map<string, string[]>()
  return (unitId: string) => {
    const saved = memo.get(unitId)
    if (saved) return [...saved]
    const result = options(s, actor, unitId, fuel, board)
    const u = s.units[unitId]
    if (u?.status === 'active' && u.side === actor) {
      memo.set(u.id, result)
      for (const member of formation(s, u)) memo.set(member.id, result)
    }
    return [...result]
  }
}

// Only the logistics game uses this shared-stock trial. The complete
// formation and its trucks can draw from personal stocks, cargo and dumps
// at their current or split-route origins. No other ledgers can pay.
function provisioned(s: Game, units: Unit[], convoy: Unit[], cp: number, together: boolean,
  index: NonNullable<SupplyIndex>) {
  const r = s.registers
  const t: Game = {
    ...s, units: {}, depots: {},
    registers: {
      ...r,
      supply: { ...r.supply, origins: {} },
      rations: { ...r.rations, units: {} },
      transport: { ...r.transport, trucks: {} },
    },
  }
  const origins = new Set<string>()
  const trucks = t.registers.transport.trucks
  function copyTruck(key: string) {
    const truck = r.transport.trucks[key]
    trucks[key] = { ...truck, cargo: { ...truck.cargo }, remaining: { ...truck.remaining } }
  }
  const party = [...units, ...convoy]
  for (const u of party) {
    const k = u.id
    t.units[k] = { ...u, stock: { ...u.stock } }
    origins.add(u.hex)
    const from = r.supply.origins[k]
    if (from) {
      origins.add(from)
      t.registers.supply.origins[k] = from
    }
    if (r.rations.units[k]) t.registers.rations.units[k] = { ...r.rations.units[k] }
    if (u.commandBonus && !together) separate(t.units[k])
  }
  // Draw shared cargo in ledger order, even when the lead unit changes.
  for (const key of index.trucks.get(units[0].hex) ?? []) if (t.units[key]) copyTruck(key)
  for (const { id } of party) if (r.transport.trucks[id] && !trucks[id]) copyTruck(id)
  for (const at of origins) for (const id of index.depots.get(at) ?? []) {
    const d = s.depots[id]
    t.depots[id] = { ...d, stock: { ...d.stock } }
  }
  for (const u of units) requireWater(t, t.units[u.id], 'move')
  for (const u of units) {
    const v = t.units[u.id]
    spend(v, departure(t, v).breakCost)
    fuelMove(t, v, cp, r.movement.progress[v.id]?.cp ?? 0)
    for (const truck of attachedTrucks(t, v)) {
      const manifest = t.registers.transport.trucks[truck.id]
      if (truck.hex !== v.hex || truck.railUsed || truck.work || truck.pinned || truck.reserve || manifest.handledInBox)
        return false
      fuelMove(t, truck, cp, manifest.moved)
      chargeConvoy(t, truck, cp)
    }
    spend(v, cp, false, t.phase === 'reaction')
  }
  return true
}

function options(s: Game, actor: Side, unitId: string, probe?: FuelProbe, board?: Board): string[] {
  if (!s.world || !s.phasing || !['movement', 'reaction', 'trucks'].includes(s.phase) ||
      s.confirmed.includes(actor) || (s.phase === 'reaction' ? other(s.phasing) : s.phasing) !== actor ||
      needsReaction(s)) return []
  const u = s.units[unitId]
  if (!u || u.status !== 'active' || u.side !== actor || !isLand(u.hex)) return []
  if (s.phase === 'trucks' && interceptWindow(s)) return []
  if (u.kind === 'recovery' && s.phase === 'trucks') return dispatchOptions(s, actor, unitId, probe, board)
  if (u.kind === 'truck' && (s.phase === 'trucks' || s.registers.transport.trucks[u.id]?.duty === 'supply'))
    return convoyOptions(s, actor, unitId, probe, board)
  let units: Unit[]
  try {
    units = group(s, actor, u.id)
    for (const v of units) {
      assertMayMove(s, v, { path: [null] })
      if (!canWaterMove(s, v, probe?.stock)) return []
    }
  } catch (e) {
    if (e instanceof RuleError) return []
    throw e
  }
  const b = board ?? boardIndex(s), engineer = helps(s, units)
  const mixed = units.some(v => v.motorized !== u.motorized)
  const convoy = units.flatMap(v => attachedTrucks(s, v))
  const following = s.registers.command?.follow
  const together = following && [...units, ...convoy].some(v => v.id === following)
  const fuel = new Map<string, Map<number, boolean>>()
  const combined = new Map<number, boolean>()
  let stock = probe?.stock
  function fueled(v: Unit, cp: number, prior: number) {
    const need = fuelCost(s, v, cp, prior)
    if (!need || v.stock.fuel >= need) return true
    let costs = fuel.get(v.id)
    if (!costs) fuel.set(v.id, costs = new Map())
    if (!costs.has(need)) costs.set(need,
      probe ? probe.canFuelMove(v, cp, prior) : canFuelMove(s, v, cp, prior))
    return costs.get(need)!
  }
  return neighbors(u.hex).filter(to => {
    if (!isLand(to)) return false
    try {
      const { leg, here } = legAt(s, b, units, u.hex, to, true, 'auto', convoy)
      stops(s, units, leg, here, true)
      const costs = units.map(v => routePrice(s, v, u.hex, leg, undefined, engineer || !!mineEngineer(s, v), false, mixed)!.cp)
      const cp = Math.max(...costs)
      if (s.logistics && units.length + convoy.length > 1) {
        if (!combined.has(cp)) {
          try {
            stock ??= supplyIndex(s)
            combined.set(cp, provisioned(s, units, convoy, cp, !!together, stock!))
          } catch (e) {
            if (!(e instanceof RuleError)) throw e
            combined.set(cp, false)
          }
        }
        return combined.get(cp)!
      }
      return units.every(v => {
        const copy = { ...v }
        if (v.commandBonus && !together) separate(copy)
        spend(copy, departure(s, v).breakCost)
        const prior = s.registers.movement.progress[v.id]?.cp ?? 0
        if (!fueled(copy, cp, prior)) return false
        spend(copy, cp, false, s.phase === 'reaction')
        return true
      })
    } catch (e) {
      if (e instanceof RuleError) return false
      throw e
    }
  })
}

function flee(s: Game, actor: Side, target: string, party: Unit[], steps: Step[]) {
  const legs = steps.map(v => ({ ...v, zones: [] as Zone[] }))
  mineDice(s, party, legs)
  issue(s, 'movement.withdraw', actor, {
    target, unit: party[0].id, stack: party.slice(1).map(u => u.id), path: legs,
  })
}

function threeHexes(s: Game, party: Unit[], target: string, path: string[]) {
  check(new Set([party[0].hex, ...path]).size === 4 && distance(target, path[2]) >= 3,
    '§10.36 Move three hexes away without doubling back')
  const b = boardIndex(s), enemy = other(party[0].side)
  check(path.every(at => !b.zocs(at, enemy).length), '§10.36 The escape route must be completely outside enemy control')
  return retreatRoute(s, party, path, true)
}

// §10.36. A bot may pick its own qualifying path. Otherwise search every
// three-edge exit, preferring the least CP and then the least vehicle wear.
function exits(s: Game, party: Unit[], target: string) {
  const b = boardIndex(s), start = party[0].hex
  const mixed = party.some(u => u.motorized !== party[0].motorized), engineer = helps(s, party)
  const convoy = party.flatMap(u => attachedTrucks(s, u))
  const routes: { path: Step[], cp: number, bp: number }[] = []
  let blockedByZoc = false
  function visit(from: string, path: Step[], cp: number, bp: number, forbidden = false) {
    // A single enemy-controlled dead end does not prove surrender. There
    // must be a complete exit if one ignores control, but none respecting it.
    if (forbidden && (blockedByZoc || routes.length)) return
    if (path.length === 3) {
      if (forbidden) blockedByZoc = true
      else routes.push({ path, cp, bp })
      return
    }
    for (const to of neighbors(from)) {
      if (!isLand(to) || to === start || path.some(p => p.to === to)) continue
      if (distance(target, to) < path.length + 1) continue
      let step: Leg
      try {
        step = legAt(s, b, party, from, to, true, 'auto', convoy).leg
      } catch (e) {
        if (e instanceof RuleError) continue
        throw e
      }
      const rates = party.map(u => routePrice(s, u, from, step, undefined, engineer || !!mineEngineer(s, u), false, mixed)!)
      visit(to, [...path, step], cp + Math.max(...rates.map(v => v.cp)),
        bp + rates.reduce((n, v) => n + v.bp, 0), forbidden || !!step.zones.length)
    }
  }
  visit(start, [], 0, 0)
  routes.sort((a, b) => a.cp - b.cp || a.bp - b.bp)
  return { routes, blockedByZoc, convoy }
}

function clearStand(s: Game, party: Unit[]) {
  for (const u of party) {
    if (u.status !== 'active') continue
    if (u.toe > 0) lose(u, Math.ceil(u.toe * 0.3))
    u.cp = Math.max(u.cp, effectiveCPA(u))
    changeCohesion(u, -3)
  }
  const holds = s.registers.movement.hold
  for (const [target, h] of Object.entries(holds)) {
    h.units = h.units.filter(k => !party.includes(s.units[k]))
    if (h.assault) h.assault = h.assault.filter(k => h.units.includes(k))
    if (!h.units.length) delete holds[target]
  }
}

function forcedExits(s: Game) {
  const actor = s.phasing!
  for (const target of Object.keys(s.registers.movement.hold)) {
    const initial = s.registers.movement.hold[target]
    if (!initial) continue
    for (const key of initial.units) {
      const u = s.units[key]
      if (!s.registers.movement.hold[target]?.units.includes(key) || u.status !== 'active' || u.pinned) continue
      const party = group(s, actor, key)
      const { routes, blockedByZoc, convoy } = exits(s, party, target)
      if (!routes.length && blockedByZoc) {
        issue(s, 'movement.withdraw', actor, { unit: u.id, target, blockedByZoc: true })
        continue
      }
      // Every three-hex route draws water at the same origin, including
      // first-line drivers. Check after adjudicating ZOC surrender. Passing
      // these individual checks still requires a trial for competing draws.
      if (s.logistics && (party.some(v => !canWaterMove(s, v)) || convoy.some(v => !canWaterMove(s, v)))) {
        clearStand(s, party)
        continue
      }
      let moved = false
      for (const { path, cp } of routes) {
        if (!party.every(v => canFuelMove(s, v, cp))) continue
        // A failed attempt cannot consume water, rolls, stock or prisoners.
        const trial = copyGame(s)
        try {
          flee(trial, actor, target, party.map(v => trial.units[v.id]), path)
        } catch (e) {
          if (e instanceof RuleError) continue
          throw e
        }
        Object.assign(s, trial)
        moved = true
        break
      }
      if (!moved) clearStand(s, party)
    }
  }
}

const transit = z.strictObject({
  unit: id, to: z.enum(['Tunis', 'Gabes', 'Tripoli', 'Tripolitania', 'A2802']),
})

export const movement: PlayPack = {
  plays: [
    play('movement.move', 'movement', 'active', '8–10, 18, 26, 29', movementOrder, (s, actor, d) => {
      marchOrder(s, actor, d, d.declareAssault, d.depots)
    }),
    play('movement.react', 'reaction', 'opponent', '8.5', march, (s, actor, d) => {
      marchOrder(s, actor, d)
    }, s => !!s.registers.movement.trigger?.adjacent.length),
    play('movement.relocate', 'trucks', 'active', '35.12', march, (s, actor, d) => {
      marchOrder(s, actor, d)
    }, s => s.air),
    play('movement.transit', ['movement', 'trucks'], 'active', '8.8', transit, (s, actor, d) => {
      check(!needsReaction(s), '§8.5 Resolve the pending reaction first')
      issue(s, 'movement.transit', actor, d)
      const u = unit(s, d.unit, actor)
      if (isLand(u.hex)) recordOccupation(s, u.hex, actor, isCombat(s, u))
    }, s => s.phasing === 'axis'),
    play('movement.withdraw', 'assault', 'active', '10.36',
      z.strictObject({ unit: id, target: hex, path: path.length(3) }), (s, actor, d) => {
        check(canWithdraw(s), '§10.36 Complete the assaults and their retreats before withdrawing')
        const party = group(s, actor, d.unit)
        flee(s, actor, d.target, party, threeHexes(s, party, d.target, d.path))
      }, canWithdraw),
  ],
  enter(s) {
    if (!s.world || s.phase !== 'movement') return
    observe(s, boardIndex(s), true)
  },
  auto(s) {
    if (!s.world) return
    if (s.phase === 'setup') allowances(s, boardIndex(s))
    if (s.phase === 'movement') {
      check(!needsReaction(s), '§8.5 Resolve the pending reaction first')
      const b = boardIndex(s)
      observe(s, b, false)
      allowances(s, b)
    }
    if (s.phase === 'assault') forcedExits(s)
    if (['assault','retreat','rail','stageEnd'].includes(s.phase) && Object.keys(s.world.stackAllowance ?? {}).length)
      allowances(s, boardIndex(s))
  },
}

function canWithdraw(s: Game) {
  const { pending, assaultTargets } = s.registers.combat
  return !pending && !assaultTargets.length && !!Object.keys(s.registers.movement.hold).length
}
