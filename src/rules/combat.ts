/**
 * Land combat, §§10.3–15 and 17.2. A target is a battalion for barrage and a
 * non-phasing hex for assault. The full registers remain private to the engine.
 */
import { rosterValues } from '../rosters.ts'
import { z } from 'zod'
import { other, sides, supplies, type Game, type Side, type Unit } from '../model.ts'
import { check, count, die, hex, id, order, positive, unit, type RulePack } from '../rules.ts'
import { changeCohesion, effectiveCPA, lose, spend } from '../units.ts'
import { roll as rollDie } from '../random.ts'
import { isCombat } from '../world/board.ts'
import { counterBlocks, gunRatings, landBarrageLimit, removeCounterPoints } from '../setup/oa.ts'
import { gunLots } from '../auxiliary.ts'
import * as charts from '../charts.ts'
import { destroyPlane, grounded } from './air.ts'
import { bombardment } from './aircombat.ts'
import { destroyed, resolveVehicleCapture, travel } from './breakdown.ts'
import { canDamageSite, damageSite, fortLevel, generalEngineer, mineAt } from './engineering.ts'
import { firingAtShips, navalBarrage, noteBarrage, recoverLayforce } from './fleet.ts'
import { combatSize, isReplacement, loseGuns } from './forces.ts'
import { cost, distance, probeContact, routeStepSchema, satisfy } from './movement.ts'
import { recapture, recordCapture, surrenderUnit } from './prisoners.ts'
import { requireWater } from './rations.ts'
import { exposeDummy } from './recon.ts'
import { ammoCost, availableStock, captureAt, checkDraw, draw, drawCombatAmmo, fuelMove, normalize, outOfAmmo, owesAmmo } from './supply.ts'
import { attachedTrucks, firstLine, moveAttached, truckLoss, truckType } from './transport.ts'

const dice = z.tuple([die, die])
const rating = count.max(1000).default(0)
const flag = z.boolean().default(false)
// Aggregate counter characteristics. Use counterBlocks for individual weapons.
const profile = z.strictObject({
  attack: rating, defense: rating, barrage: rating, antiArmor: rating,
  protection: rating, vulnerability: rating,
  parenthesized: flag, parenthesizedAnti: flag, halftrack: flag,
  flak: flag, heavyInfantry: flag,
  augmented: z.strictObject({ antiArmor: positive, protection: rating, vulnerability: positive }).optional(),
})
type Profile = z.output<typeof profile>
const place = z.strictObject({ unit: id, ratings: profile.optional(), position: z.enum(['front', 'back']).default('front') })
const terrain = z.enum(['clear', 'rough', 'mountain', 'vegetation', 'salt', 'city']).default('clear')
const facility = z.enum(['fort', 'road', 'rail', 'air', 'boat', 'dump', 'repair'])
const target = z.union([z.strictObject({ unit: id, group: z.enum(['gun', 'armor']).optional() }), z.strictObject({ dummy: hex }), z.strictObject({ hex, facility, depot: id.optional() })])
export const barrageGuns = z.strictObject({
  unit: id, toe: positive, models: z.array(z.strictObject({ model: id, toe: positive })).min(1).max(100).optional(),
})
const plan = z.strictObject({
  id, target,
  guns: z.array(barrageGuns.extend({ source: id.optional() })).max(2000).default([]),
  ships: z.array(z.strictObject({ ship: id, adjacent: flag })).max(100).default([]),
})
const fire = z.strictObject({
  id, dice, terrain, trucks: dice.optional(),
  truckOrder: z.array(id).max(2000).default([]),
})
type Barrage = z.output<typeof plan> & {
  side: Side, at: string, raw: number, actual: number,
  result: { loss: number, pin: boolean, trucks: number, truckOrder: string[] } | null,
}
const path = z.strictObject({
  to: hex, hexes: positive.max(1000), cp: z.number().positive().max(10000),
  bp: z.number().nonnegative().max(100000).default(0),
  sandCp: z.number().nonnegative().max(10000).default(0),
  source: id.optional(),
  route: z.array(z.lazy(() => routeStepSchema())).min(1).max(1000).optional(),
})
const retreat = path.extend({ unit: id, adjacent: z.boolean(), fromZoc: flag, intoZoc: flag })
export const components = z.array(z.strictObject({
  model: id, anti: count.default(0), close: count.default(0),
})).min(1).max(100)
const allocation = z.strictObject({
  unit: id, target: hex, anti: count.default(0), close: count.default(0), guns: count.default(0),
  gunModels: z.array(id).min(1).max(6).optional(),
  source: id.optional(), reassign: count.default(0), models: components.optional(),
  // The map supplies these facts for each approach. Numeric shifts apply only
  // once per hex when resolving an attack, not once per contributing unit.
  upEscarpment: flag, saltMarsh: flag, noAntiFire: flag,
})
type Allocation = z.output<typeof allocation> & { side: Side }
const force = z.strictObject({ assignments: z.array(allocation).max(12000) })
const armorFire = z.strictObject({
  target: hex, attacker: dice.optional(), defender: dice.optional(), terrain,
  edge: count.max(2).default(0), downEscarpment: flag,
})
export type ArmorLoss = { unit: string, model?: string, role: 'anti' | 'close' | 'retreated' | 'guns', toe: number }
const armorChoice = z.strictObject({
  target: hex,
  losses: z.array(z.strictObject({ unit: id, model: id.optional(), role: z.enum(['anti', 'close', 'retreated', 'guns']), toe: positive })).max(4000),
})
type Damage = {
  victim: Side, target: string, points: number, losses: ArmorLoss[] | null,
}
const roll = z.strictObject({ morale: dice, dice, prisoners: die.optional() })
const assault = z.strictObject({
  target: hex, attacker: roll, defender: roll, terrain,
  // §15.35 accounts for compound hexsides, including offsets in §15.36.
  edge: z.int().min(-12).max(2).default(0),
  engineer: id.optional(), rommel: id.optional(),
})
type Roll = z.output<typeof roll>
const priorities = z.array(id).max(2000)
const resolve = z.strictObject({
  attacker: priorities.default([]), defender: priorities.default([]),
  // A refusal to move is an explicit choice and may incur 10% per hex.
  fallback: z.union([path, z.literal('stand')]).optional(), majorCity: flag, layforce: id.optional(),
})
type Strength = {
  units: string[], committed: number, raw: number, actual: number,
  unsupported: number, size: number, morale: number | 'surrender',
}
type Assault = {
  target: string, probe: boolean, basic: number, adjusted: number,
  attack: Strength, defense: Strength,
  attackerLoss: number, defenderLoss: number, attackerCaptives: number, defenderCaptives: number,
  engaged: boolean, retreat: number, overrun: boolean, collapse: boolean, captureRest: boolean,
}
type Combat = {
  profiles: Record<string, Profile>, positions: Record<string, 'front' | 'back'>,
  charged: Record<string, number>, received: Record<string, number>, penalized: string[],
  barraged: string[], barrages: Barrage[],
  pinned: string[], retreated: string[], debited: string[], forces: Allocation[], halfAmmo: Record<string, boolean>,
  probes: string[], antiTargets: string[], damage: Damage[], assaultTargets: string[],
  pending: Assault | null,
}
declare module '../model.ts' { interface Registers { combat: Combat } }

function fresh(profiles: Combat['profiles'] = {}, penalized: string[] = []): Combat {
  return {
    profiles, positions: {}, charged: {}, received: {}, penalized, barraged: [], barrages: [],
    pinned: [], retreated: [], debited: [], forces: [], halfAmmo: {}, probes: [], antiTargets: [], damage: [],
    assaultTargets: [], pending: null,
  }
}

const book = (s: Game) => s.registers.combat
const unique = <T>(list: T[]) => [...new Set(list)]
const sum = <T>(list: T[], f: (x: T) => number) => list.reduce((n, x) => n + f(x), 0)
const stack = (s: Game, at: string, side: Side) => rosterValues(s.units).filter(
  u => u.status === 'active' && u.hex === at && u.side === side && u.kind !== 'raider' && u.id !== s.registers.recon.escort?.sas)
const fields = (s: Game, at: string, side: Side) =>
  book(s).forces.filter(f => f.target === at && f.side === side && s.units[f.unit].status === 'active' && f.anti + f.close + f.guns)
const guarded = (s: Game, u: Unit) => Boolean(s.registers.prisoners.guards[u.id])
function stats(s: Game, u: Unit): Profile {
  const p = book(s).profiles[u.id]
  check(p, '§11.1 Assign ratings in combat.position before using ' + u.id)
  if (guarded(s, u)) return { ...p, attack: 0, defense: 1, protection: p.halftrack && !u.motorized ? 0 : p.protection }
  if (p.halftrack && !u.motorized) return { ...p, protection: 0 }
  if (s.registers.forces.upgraded.includes(u.id)) {
    if (u.kind === 'recce') return { ...p, antiArmor: 1, attack: 3 }
    if (u.kind === 'infantry') return { ...p, attack: 2 }
  }
  return p
}
const rated = (s: Game, at: string, side: Side) => stack(s, at, side).filter(u =>
  (u.toe || s.registers.forces.guns[u.id]?.quantity) && book(s).profiles[u.id])
const artillery = (u: Unit, p: Profile) => u.kind === 'gun' || p.vulnerability > 0
const protectedArmor = (u: Unit, p: Profile) => u.kind === 'armor' || (p.protection > 0 && !p.halftrack)
const inMinefield = (s: Game, at: string, owner: Side) => {
  const m = mineAt(s, at)
  return !!m && !m.dummy && m.side === owner
}

function setPosition(s: Game, actor: Side, d: z.output<typeof place>) {
  const u = unit(s, d.unit, actor), b = book(s)
  check(u.id !== s.registers.recon.escort?.sas && !['raider', 'truck', 'sgsu'].includes(u.kind), '§§12.22, 27 This counter cannot be assigned a combat role')
  if (d.ratings) b.profiles[u.id] = d.ratings
  const p = stats(s, u)
  check(!(p.halftrack && u.motorized || u.kind === 'armor') || p.protection > 0, '§14.4 Missing armor protection')
  check(!artillery(u, p) || p.flak || p.vulnerability > 0 || (s.world && !u.cpa), '§15.84 Give each gun its vulnerability rating')
  check(d.position === 'front' || artillery(u, p) || p.barrage, '§12.1 Only artillery can be placed back')
  b.positions[u.id] = d.position
}

function fueled(s: Game, u: Unit) {
  if (s.registers.transport.mounts[u.id]) {
    const carriers = attachedTrucks(s, u).filter(t => s.registers.transport.trucks[t.id]?.duty === 'infantry')
    if (carriers.length) return carriers.every(t => availableStock(s, t, 'fuel') > 0)
  }
  return availableStock(s, u, 'fuel') > 0
}

// §49.4/E-050. Dry passengers defend on the allowance they had on
// foot. Keep the mount, since the defender has not ordered a dismount.
function defenseCPA(s: Game, u: Unit) {
  if (s.logistics && u.side !== s.phasing && u.kind === 'infantry' && u.motorized && !fueled(s, u))
    return s.registers.transport.mounts[u.id]?.cpa ?? Math.min(u.cpa, 10)
  return u.cpa
}

// §11.24–25. Repeated involvement increases the bill only to the highest
// applicable cost. A unit that changed hex keeps its own running total.
function charge(s: Game, side: Side, at: string, cp: number, participants: string[], barrage = false) {
  const b = book(s)
  for (const u of stack(s, at, side)) {
    const previous = b.charged[u.id] ?? 0
    const cost = Math.max(0, cp - previous)
    const engaged = participants.includes(u.id)
    if (previous && engaged && (side === s.phasing || barrage)) {
      // The voluntary cap tests this role against the precombat balance.
      // A different counter's five-CP assault can already have charged
      // the whole hex, including a unit volunteering only a two-CP probe.
      spend({ ...u, cp: u.cp - previous }, cp, false, side !== s.phasing)
    }
    if (cost) {
      const cpa = u.cpa
      u.cpa = defenseCPA(s, u)
      try { spend(u, cost, !engaged || (side !== s.phasing && !barrage), side !== s.phasing) }
      finally { u.cpa = cpa }
      b.charged[u.id] = cp
      // A simultaneous barrage imposes these CP in the leave hook, outside
      // the normal after-order water sweep. Settle the use immediately to
      // avoid leaking a later sealed plan through a bystander's water bill.
      if (s.registers.rations.units[u.id]?.water === 'idle') requireWater(s, u, 'defend')
    }
    if (barrage && !participants.length) {
      if (cost) {
        noteBarrage(s, u, cost)
        b.received[u.id] = cost
      }
    } else if (b.received[u.id]) {
      // §30.55. A defense with no additional charge still disqualifies a
      // counter from the exception for merely suffering an enemy barrage.
      noteBarrage(s, u, -b.received[u.id])
      delete b.received[u.id]
    }
    if (barrage && !b.barraged.includes(u.id)) b.barraged.push(u.id)
    if (engaged && (side === s.phasing || barrage) && u.released === 2 && !b.penalized.includes(u.id)) {
      b.penalized.push(u.id)
      changeCohesion(u, -1)
    }
  }
}

// §§12.46, 14.48. A transported infantry loss destroys its actual
// carriers. Apply a collateral truck roll separately across the stack.
function loseCarriers(s: Game, u: Unit, infantry: number) {
  for (const t of attachedTrucks(s, u)) {
    if (infantry <= 0 || s.registers.transport.trucks[t.id]?.duty !== 'infantry') continue
    const seats = { light: 0.5, medium: 1, heavy: 2 }[truckType(s, t)]
    const lost = Math.min(Math.ceil(infantry / seats), t.toe)
    if (!lost) continue
    truckLoss(s, t, lost, t.hex, true)
    lose(t, lost)
    infantry -= lost * seats
  }
}

function takeLoss(s: Game, u: Unit, n: number, at: string, captured = 0, model?: string) {
  if (!n) return
  if (!model && s.world && s.registers.oa?.[u.id]) {
    // Keep the O/A inventory and the model on each wreck in agreement
    // even for undirected hits on a mixed tank battalion.
    const blocks = counterBlocks(s, u)
    if (blocks.length) {
      for (const p of blocks.reverse()) {
        const amount = Math.min(n, p.points), taken = Math.min(amount, captured)
        takeLoss(s, u, amount, at, taken, p.model)
        n -= amount
        captured -= taken
        if (!n) break
      }
      return
    }
  }
  if (captured) recordCapture(s, u, captured, at, model)
  if (n > captured && (u.kind === 'armor' || model)) destroyed(s, u, n - captured, at, model)
  lose(u, n)
  if (model) removeCounterPoints(s, u, model, n)
  // §§3.34–35 Shooting away the HQ's organic weapons leaves the staff.
  if (u.kind === 'hq' && !u.toe && s.world && s.registers.oa?.[u.id]) u.status = 'active'
}

function batteryRaw(s: Game, u: Unit, g: z.output<typeof barrageGuns>) {
  const parts = counterBlocks(s, u).filter(x => x.barrage)
  if (!parts.length) {
    check(!g.models, '§12.15 No such gun model')
    return g.toe * stats(s, u).barrage
  }
  const used = book(s).barrages.flatMap(b => b.guns.filter(x => x.unit === u.id).flatMap(x => x.models ?? []))
  const available = parts.map(p => ({ ...p, points: p.points - sum(used.filter(x => x.model === p.model), x => x.toe) }))
  if (!g.models) {
    g.models = []
    let left = g.toe
    for (const p of available.sort((a, b) => b.barrage - a.barrage)) {
      const n = Math.min(p.points, left)
      if (n) g.models.push({ model: p.model, toe: n })
      left -= n
    }
  }
  check(sum(g.models, m => m.toe) === g.toe, '§12.15 Insufficient uncommitted guns with a barrage rating')
  return sum(g.models, m => {
    const lot = available.find(p => p.model === m.model)
    check(lot && lot.points >= m.toe, '§12.15 Battery lacks the specified gun points')
    lot.points -= m.toe
    return m.toe * lot.barrage
  })
}

export function firingAtLand(s: Game, unitId: string): boolean {
  return book(s).barrages.some(b => b.guns.some(g => g.unit === unitId))
}

function barrageCost(s: Game, u: Unit, toe: number, alreadyFired = false) {
  check(book(s).positions[u.id] && stats(s, u).barrage > 0, '§12.1 Position the battery before fire')
  check(!u.pinned && !u.airPinned && !u.reserve && u.cohesion > -26, '§§6, 18, 41.9 Battery may not fire')
  check(toe > 0 && toe <= u.toe, '§12.15 Invalid battery portion')
  return s.logistics || !(alreadyFired || firingAtLand(s, u.id)) ? ammoCost(s, u, 'barrage', toe) : 0
}

function chargeBattery(s: Game, u: Unit, cost: number, source?: string) {
  draw(s, u, 'ammo', cost, source)
  charge(s, u.side, u.hex, u.side === s.phasing ? 5 : 3, [u.id], true)
}

export function fireBarrage(s: Game, u: Unit, toe: number, source?: string, alreadyFired = false) {
  chargeBattery(s, u, barrageCost(s, u, toe, alreadyFired), source)
}

function planFire(s: Game, actor: Side, d: z.output<typeof plan>, draft?: () => Game) {
  const b = book(s), enemy = other(actor)
  check(!b.barrages.some(p => p.id === d.id), 'Duplicate barrage order')
  check(d.guns.length + d.ships.length > 0, '§12.0 No guns or warships assigned')
  check(d.ships.every(x => (x.ship === 'San Giorgio') === (actor === 'axis')),
    '§30.17 San Giorgio is the sole Axis naval battery')
  let at: string
  const t = d.target
  if ('unit' in t) {
    const u = unit(s, t.unit, enemy)
    check(!['truck', 'sgsu', 'raider'].includes(u.kind) && !(u.kind === 'hq' && stats(s, u).parenthesized && !s.registers.forces.guns[u.id]),
      '§12.22 Ineligible primary barrage target')
    if (t.group) check(counterBlocks(s, u).some(m => !!m.protection === (t.group === 'armor')), '§12.22 Missing gun target')
    at = u.hex
  } else if ('dummy' in t) {
    check(s.registers.recon.dummies[t.dummy]?.side === enemy, '§16.4 No dummy at this location')
    at = t.dummy
  } else {
    at = t.hex
    if (t.facility === 'dump') {
      const depot = t.depot && s.depots[t.depot]
      check(depot && depot.hex === at && depot.side === enemy, '§12.54 Missing enemy supply target')
    } else {
      check(!t.depot, 'Specify a depot only for a dump target')
      check(canDamageSite(s, t.hex, t.facility), '§12.5 No eligible facility at that hex')
    }
  }
  const guns = d.guns.map(g => unit(s, g.unit, actor))
  check(unique(guns).length === guns.length, '§12.15 Combine the same battery into one entry')
  const origins = unique(guns.map(g => g.hex))
  check(origins.every(from => (distance(from, at) ?? 1) === 1), '§12.31 The battery must be in an adjacent hex')
  check(origins.length < 2 || !guns.some(u => u.italian), '§12.14 Italian coordinated fire must come from one hex')
  let raw = 0
  for (const g of d.guns) {
    const u = s.units[g.unit]
    const previous = b.barrages.flatMap(p => p.guns).filter(x => x.unit === g.unit)
    check(!firingAtShips(s, u.id), '§12.32 Battery already committed against a ship')
    check(sum(previous, x => x.toe) + g.toe <= landBarrageLimit(s, u), '§12.15 Battery strength already committed')
    check(b.positions[u.id] !== 'back' || (!previous.length && guns.length === 1 && !d.ships.length),
      '§12.16 A back battery cannot split or coordinate')
    check(!b.barrages.some(p => p.at === at && ('unit' in t
      ? 'unit' in p.target && p.target.unit === t.unit && p.target.group === t.group
      : 'dummy' in t ? 'dummy' in p.target
      : 'facility' in p.target && p.target.facility === t.facility && p.target.depot === t.depot)
      && p.guns.some(x => s.units[x.unit].hex === u.hex)),
    '§12.32 No second barrage on the same target from the same hex')
    const cost = barrageCost(s, u, g.toe)
    // The plan is read-only up to the first debit. A rejected target or
    // unaffordable battery needs no draft. Later guns share the running bill.
    if (draft) {
      checkDraw(s, u, 'ammo', cost, g.source)
      s = draft()
      draft = undefined
    }
    const battery = s.units[g.unit]
    chargeBattery(s, battery, cost, g.source)
    raw += batteryRaw(s, battery, g)
  }
  if (draft) s = draft() // Naval fire without a land battery.
  for (const ship of d.ships) raw += 10 * navalBarrage(s, ship.ship, at, ship.adjacent)
  raw = Math.round(raw)
  book(s).barrages.push({ ...d, side: actor, at, raw, actual: charts.actual(raw), result: null })
}

function rollBarrage(s: Game, d: z.output<typeof fire>) {
  const p = book(s).barrages.find(x => x.id === d.id)
  check(p && !p.result, '§12.0 No such unresolved barrage')
  const t = p.target, enemy = other(p.side)
  const result = p.result = { loss: 0, pin: false as boolean, trucks: 0, truckOrder: d.truckOrder }
  if (!('facility' in t)) {
    const u = 'unit' in t ? unit(s, t.unit, enemy) : null
    const rating = u ? book(s).profiles[u.id] ?? profile.parse({}) : null
    const type = 'group' in t && t.group ? t.group : !u || u.kind === 'recovery' || protectedArmor(u, rating!) ? 'armor'
      : u.kind === 'gun' || rating!.barrage || u.kind === 'hq' && rating!.augmented ? 'gun' : 'infantry'
    const level = fortLevel(s, p.at)
    const terrainBenefit = d.terrain === 'rough' ? 1 : d.terrain === 'mountain' ? 2 : 0
    const fort = type === 'armor' && d.terrain !== 'city' && !s.registers.engineering.sites[p.at]?.city ? 0 : Math.min(2, level)
    const hit = charts.barrage(p.actual, type, d.dice, -Math.max(fort, terrainBenefit))
    result.loss = hit.loss
    result.pin = level !== 3 && hit.pinned
    const trucks = stack(s, p.at, enemy).filter(x => x.kind === 'truck')
    if (s.logistics && trucks.length) {
      check(d.trucks, '§12.46 Roll separately for collateral truck damage')
      result.trucks = charts.barrage(p.actual, 'truck', d.trucks).loss
    }
  } else {
    const bomb = t.facility === 'dump' || t.facility === 'air' || t.facility === 'boat'
    const chart = t.facility === 'air' || t.facility === 'boat' ? 'airfield' : t.facility === 'repair' ? 'fort' : t.facility
    result.loss = bombardment(chart, bomb ? p.raw : p.actual, d.dice[0] * 10 + d.dice[1], bomb ? 'bomb' : 'barrage')
    if (t.facility === 'dump' && s.logistics) result.trucks = Math.ceil(result.loss / 10)
  }
  check(d.truckOrder.every(key => stack(s, p.at, enemy).some(x => x.id === key && x.kind === 'truck')),
    '§12.46 Truck loss order must name trucks in the target stack')
}

function applyBarrages(s: Game) {
  const b = book(s)
  check(b.barrages.every(p => p.result), '§12 Resolve every planned barrage before taking casualties')
  for (const p of b.barrages) {
    if (!s.bombarded.includes(p.at)) s.bombarded.push(p.at)
    if ('facility' in p.target) continue
    if (p.side === s.phasing) satisfy(s, p.at, 'barrage', p.actual)
    charge(s, other(p.side), p.at, 3, [], true)
  }
  for (const p of b.barrages) {
    const hit = p.result!, t = p.target
    if ('unit' in t) {
      const u = s.units[t.unit]
      const guns = s.registers.forces.guns[u.id]
      const carried = u.motorized && (u.kind === 'infantry' || u.kind === 'engineer') ? Math.min(hit.loss, u.toe) : 0
      if (u.kind === 'hq' && !u.toe && guns && hit.loss) loseGuns(s, u, Math.min(guns.quantity, hit.loss))
      else if (t.group) {
        // §3.22 Mixed guns have two target classes. Only the class hit suffers.
        let left = hit.loss
        for (const m of counterBlocks(s, u).reverse()) {
          if (!left || !!m.protection !== (t.group === 'armor')) continue
          const n = Math.min(left, m.points)
          takeLoss(s, u, n, p.at, 0, m.model)
          left -= n
        }
      } else takeLoss(s, u, Math.min(u.toe, hit.loss), p.at)
      if (carried) loseCarriers(s, u, carried)
      if (hit.pin && u.toe && !u.pinned) {
        u.pinned = true
        b.pinned.push(u.id)
      }
    } else if ('dummy' in t) {
      // §16.46. No real armor loss or exposure from barrage alone.
    } else if (hit.loss && t.facility === 'dump') {
      const depot = s.depots[t.depot!]
      if (depot) {
        for (const k of supplies) depot.stock[k] -= Math.ceil(depot.stock[k] * hit.loss / 100)
        normalize(s, depot)
      }
    } else if (hit.loss && t.facility !== 'dump' && canDamageSite(s, p.at, t.facility)) {
      if (t.facility === 'air' || t.facility === 'boat') {
        for (const base of Object.values(s.registers.air.bases)) {
          if (base.hex !== p.at || ['basin', 'alighting'].includes(base.kind) !== (t.facility === 'boat')) continue
          const parked = rosterValues(s.registers.air.planes).filter(plane => plane.base === base.id && grounded(plane))
          for (const plane of parked.slice(0, Math.floor(parked.length * hit.loss / 10))) destroyPlane(s, plane)
        }
      }
      damageSite(s, p.at, t.facility, hit.loss)
    }
  }
  for (const p of b.barrages) {
    const hit = p.result!
    const trucks = stack(s, p.at, other(p.side)).filter(x => x.kind === 'truck')
    const priority = unique([...hit.truckOrder, ...trucks.map(u => u.id)])
    for (let i = 0; i < hit.trucks; i++) {
      const key = priority.find(k => s.units[k].toe)
      if (!key) break
      truckLoss(s, s.units[key], 1, p.at, true)
      lose(s.units[key], 1)
      priority.splice(priority.indexOf(key), 1)
      priority.push(key)
    }
    if (p.side === s.phasing && !stack(s, p.at, other(p.side)).length) satisfy(s, p.at, 'vacated')
  }
}

function moveBack(s: Game, u: Unit, d: z.output<typeof path>, forced: boolean, breakCost = 0) {
  check(u.hex !== d.to && !stack(s, d.to, other(u.side)).length, '§§8.13, 13.2 Illegal retreat destination')
  check(d.sandCp <= d.cp, '§29 Invalid sandstorm cost')
  check(forced || u.cpa > 0, '§3.4 An emplaced gun cannot retreat voluntarily')
  check((distance(u.hex, d.to) ?? 1) <= d.hexes, '§13 Retreat distance too small for these endpoints')
  if (d.route) {
    let from = u.hex, cp = 0, bp = 0, sandCp = 0
    for (const step of d.route) {
      const price = cost(s, u, from, step)
      check(!stack(s, step.to, other(u.side)).length, '§8.13 Retreat through occupied hex')
      cp += price.cp
      bp += price.bp
      sandCp += price.sandCp
      from = step.to
    }
    if (forced && s.world) Object.assign(d, { cp, bp, sandCp })
    check(d.route.length === d.hexes && from === d.to && d.cp === cp && d.bp === bp && d.sandCp === sandCp,
      '§8.37 Reported retreat costs or endpoints do not match the route')
    const last = d.route.at(-1)!
    s.registers.movement.markers[u.id] = { hex: d.to, terrain: last.terrain, via: last.via }
  }
  if (!forced) requireWater(s, u, 'move')
  if (breakCost) spend(u, breakCost, false, true)
  fuelMove(s, u, d.cp, 0, d.source)
  moveAttached(s, u, d.to, d.cp, d.bp, d.sandCp, d.route)
  if (u.status !== 'active') return
  spend(u, d.cp, forced, u.side !== s.phasing)
  travel(s, u, d.bp, d.cp, d.sandCp)
  if (s.world) for (const step of d.route ?? []) {
    u.hex = step.to
    resolveVehicleCapture(s, u)
    captureAt(s, u, u.hex)
    recapture(s, u)
  }
  u.hex = d.to
  u.engaged = false
  captureAt(s, u, d.to)
  recapture(s, u)
}

function retreatBefore(s: Game, actor: Side, d: z.output<typeof retreat>) {
  const u = unit(s, d.unit, actor), from = u.hex
  check(u.kind !== 'raider' && !firstLine(s, u) && !u.pinned && !u.airPinned && u.cohesion > -26 && !book(s).retreated.includes(u.id),
    '§13.1 Unit is pinned, disorganized or already retreated')
  check(!d.fromZoc || d.adjacent, '§10.1 Enemy ZOC implies adjacency')
  check(!(d.fromZoc && d.intoZoc && d.hexes === 1), '§13.26 Cannot withdraw directly between enemy ZOCs')
  check(d.adjacent || d.hexes === 1 || d.cp <= 4, '§13.24 Without adjacency retreat one hex or spend at most 4 CP')
  moveBack(s, u, d, false, u.engaged ? 4 : d.fromZoc ? 2 : 0)
  book(s).retreated.push(u.id)
  if (!stack(s, from, actor).length) satisfy(s, from, 'vacated')
}

// §§14.26, 15.16, 15.25. Replace a side's complete sealed plan, so a split
// unit's 50% test is independent of the order in which its attacks were entered.
function isProbe(s: Game, at: string) {
  const all = book(s).forces.filter(f => f.side === s.phasing)
  const attackers = unique(all.filter(f => f.target === at && f.close).map(f => f.unit))
  const committed = sum(all.filter(f => attackers.includes(f.unit)), f => f.close)
  return 2 * committed < sum(attackers, k => s.units[k].toe)
}

function attackingFuel(s: Game, u: Unit, assault: boolean) {
  const mechanized = u.motorized && u.kind === 'infantry' && stats(s, u).halftrack
  if (s.logistics && (u.kind === 'armor' || u.kind === 'recce' || mechanized ||
    u.motorized && u.kind === 'infantry' && assault))
    check(fueled(s, u), '§49.4 Fuel required to attack. Dismount infantry first if out of fuel')
}

export const heavyAssault = (p: Profile) => p.heavyInfantry || p.protection > 0 && !p.halftrack

function payAmmo(s: Game, f: Allocation, role: 'anti' | 'close') {
  const amountUsed = f[role] + (role === 'anti' ? f.guns : 0)
  if (!amountUsed) return
  const b = book(s), u = s.units[f.unit]
  if (!s.logistics && b.debited.includes(u.id)) return
  const p = stats(s, u)
  const key = u.side + ':' + f.target
  const kind = role === 'anti' ? 'antiArmor' : 'assault'
  const heavy = heavyAssault(p)
  const amount = ammoCost(s, u, kind, amountUsed, heavy, b.halfAmmo[key])
  draw(s, u, 'ammo', amount, f.source)
  if (!s.logistics) {
    b.debited.push(u.id)
    if (ammoCost(s, u, kind, amountUsed, heavy, true) !== ammoCost(s, u, kind, amountUsed, heavy, false))
      b.halfAmmo[key] = !b.halfAmmo[key]
  }
}

// Shares immutable board facts. Only CP/cohesion in the committing stacks,
// their rations, and consumable stocks are mutable during a force reservation.
// Never clone the aircraft, the map, or several hundred uninvolved counters.
function reservation(s: Game, actor: Side, participants: { unit: string }[]): Game {
  const b = book(s), r = s.registers
  const units = { ...s.units }, rations = { ...r.rations.units }
  const origins = new Set(participants.map(f => s.units[f.unit]?.hex))
  for (const u of rosterValues(s.units)) if (u.side === actor && origins.has(u.hex)) {
    units[u.id] = { ...u, stock: { ...u.stock } }
    if (rations[u.id]) rations[u.id] = { ...rations[u.id] }
  }
  const depots = { ...s.depots }
  for (const d of Object.values(s.depots)) if (d.side === actor)
    depots[d.id] = { ...d, stock: { ...d.stock } }
  const trucks = { ...r.transport.trucks }
  for (const [key, t] of Object.entries(trucks)) if (t.host && origins.has(s.units[key]?.hex))
    trucks[key] = { ...t, cargo: { ...t.cargo } }
  return { ...s, units, depots, registers: { ...r,
    rations: { ...r.rations, units: rations }, transport: { ...r.transport, trucks },
    fleet: { ...r.fleet, barrageCp: { ...r.fleet.barrageCp } },
    combat: { ...b, charged: { ...b.charged }, received: { ...b.received }, penalized: [...b.penalized],
      debited: [...b.debited], halfAmmo: { ...b.halfAmmo } },
  } }
}

/** Test the real battery, ammunition and CP charges on local ledgers. A
 * rejected shot cannot debit a truck, mark a ship or change a sealed plan. */
export function checkBarrage(s: Game, actor: Side, data: unknown) {
  const order = plan.parse(data)
  planFire(s, actor, order, () => {
    const trial = reservation(s, actor, order.guns)
    trial.registers.combat.barrages = [...book(s).barrages]
    trial.registers.combat.barraged = [...book(s).barraged]
    if (order.ships.length) trial.registers.fleet.ships = structuredClone(s.registers.fleet.ships)
    return trial
  })
}

// Auxiliary guns are outside the host's organic TOE. Reserve explicit choices
// across all targets before filling unspecified assignments in order.
function allocateGuns(s: Game, u: Unit, orders: Allocation[]) {
  const guns = s.registers.forces.guns[u.id]
  if (!guns?.secondModel && !orders.some(f => f.gunModels)) return
  check(guns, '§19.9 No auxiliary guns')
  const available = gunLots(guns).flatMap(g => Array<string>(g.points).fill(g.model))
    .sort((a,b) => gunRatings(b).antiArmor - gunRatings(a).antiArmor)
  for (const f of orders) if (f.gunModels) {
    check(f.gunModels.length === f.guns, '§19.9 Name each firing gun once')
    for (const model of f.gunModels) {
      const i = available.indexOf(model)
      check(i >= 0, '§19.9 Auxiliary gun not available')
      available.splice(i, 1)
    }
  }
  for (const f of orders) if (f.guns && !f.gunModels) f.gunModels = available.splice(0, f.guns)
}

// Each model may fire or assault once per TOE point. Reserve named choices
// first. For omitted models allocate the best available weapons to each role.
function allocateModels(s: Game, u: Unit, orders: Allocation[]) {
  const blocks = counterBlocks(s, u)
  if (!orders.some(f => f.models) && blocks.length < 2) return
  const close = u.side === s.phasing ? 'attack' : 'defense'
  for (const f of orders) if (f.models) {
    check(unique(f.models.map(m => m.model)).length === f.models.length &&
      sum(f.models, m => m.anti) === f.anti && sum(f.models, m => m.close) === f.close,
      '§14.26 Model allocation does not match the committed totals')
    for (const m of f.models) {
      const p = blocks.find(x => x.model === m.model)
      check(p && p.points >= m.anti + m.close && m.anti + m.close > 0 &&
        (!m.anti || p.antiArmor) && (!m.close || p[close] || u.side !== s.phasing),
        '§14.26 Invalid role or insufficient points of this model')
      p.points -= m.anti + m.close
    }
  }
  const auto = orders.filter(f => !f.models && (f.anti || f.close))
  for (const role of ['anti', 'close'] as const) {
    const field = role === 'anti' ? 'antiArmor' : close
    blocks.sort((a, b) => b[field] - a[field])
    for (const f of auto) {
      let left = f[role]
      for (const p of blocks) {
        if (!left) break
        if (!p.points || !p[field] && field !== 'defense') continue
        const n = Math.min(left, p.points)
        const models = f.models ??= []
        let record = models.find(m => m.model === p.model)
        if (!record) {
          record = { model: p.model, anti: 0, close: 0 }
          models.push(record)
        }
        record[role] += n
        p.points -= n
        left -= n
      }
      check(!left, '§14.26 Not enough weapons for this role')
    }
  }
}

function assignedBlocks(s: Game, f: Allocation) {
  const blocks = f.models ? counterBlocks(s, s.units[f.unit]) : []
  return (f.models ?? []).flatMap(m => {
    const p = blocks.find(x => x.model === m.model)
    return p ? [{ ...m, p }] : []
  })
}

function validate(s: Game, actor: Side, list: Allocation[]) {
  const b = book(s), offensive = actor === s.phasing
  b.forces = list
  const localRatings = new Map<string, Profile[]>()
  const used = new Map<string, number>()
  const seen = new Set<string>()
  for (const f of list) {
    const u = unit(s, f.unit, actor), p = stats(s, u)
    const key = JSON.stringify([u.id, f.target])
    check(!seen.has(key), '§14.26 Enter one allocation per unit and target')
    seen.add(key)
    check(!u.pinned && !b.retreated.includes(u.id) && b.positions[u.id] !== 'back' && u.cohesion > -26,
      '§§12–15 Pinned, withdrawn, back or disorganized unit cannot fight')
    check(b.positions[u.id] || (!artillery(u, p) && !protectedArmor(u, p)), '§11 Set armor and gun positions each segment')
    check(!(offensive && u.reserve) && !(u.airPinned && (offensive || f.anti || f.guns)),
      '§§18, 41.9 Reserve or air pin prevents voluntary combat')
    check(!isReplacement(s, u) || !offensive && !f.anti && !f.guns,
      '§20.42 Replacement points may only defend against close assault')
    check(f.anti + f.close + f.guns > 0 && f.reassign <= f.anti, '§14.23 Invalid force allocation')
    check(!f.guns || (p.augmented?.antiArmor && !f.noAntiFire && !f.upEscarpment &&
      sum(list.filter(g => g.unit === u.id), g => g.guns) <= (s.registers.forces.guns[u.id]?.quantity ?? 0)),
      '§19.8–9 Augmented anti-tank guns unavailable')
    check(!f.anti || (p.antiArmor > 0 && !f.noAntiFire && !f.upEscarpment), '§14.34 Anti-armor fire prohibited')
    check(!f.reassign || (p.antiArmor > 0 && (offensive ? p.attack : p.defense) > 0),
      '§14.23 Cannot switch to a nonexistent close rating')
    const n = (used.get(u.id) ?? 0) + f.anti + f.close
    check(n <= u.toe, '§14.26 A TOE point cannot serve twice')
    used.set(u.id, n)
    if (offensive) {
      check((distance(u.hex, f.target) ?? 1) === 1, '§15.24 Offensive assignment requires adjacency')
      check(rated(s, f.target, other(actor)).length, '§11.1 Position the target units first')
      check(!f.close || p.attack > 0, '§15.21 No offensive assault rating')
      check(!u.motorized || !(f.saltMarsh || f.upEscarpment && (f.close || f.reassign)),
        '§15.34 Motorized troops cannot assault across this terrain')
      if (f.close || f.reassign) {
        requireWater(s, u, 'attack')
        if (u.released)
          check(!u.offensiveAssaults && list.filter(g => g.unit === u.id && (g.close || g.reassign)).length === 1,
            '§18.2 Released reserve may make only one offensive close assault')
      }
      attackingFuel(s, u, !!(f.close || f.reassign))
    } else {
      check(f.target === u.hex, '§14.12 Non-phasing forces defend their own hex')
    }
    if (u.kind === 'engineer' && (p.parenthesized && (f.close || f.reassign) || p.parenthesizedAnti && f.anti))
      check(!stack(s, u.hex, actor).some(v => v !== u && isCombat(s, v)),
        '§23.11 Engineers may use parenthesized ratings only without other friendly combat units')
    if (!p.parenthesizedAnti && !p.parenthesized) continue
    const local = localRatings.get(u.hex) ?? rated(s, u.hex, actor).map(v => stats(s, v))
    localRatings.set(u.hex, local)
    check(!f.anti || !p.parenthesizedAnti || !local.some(x => x.antiArmor && !x.parenthesizedAnti),
      '§14.15 Parenthesized anti-armor rating is unavailable')
    check(!(f.close || f.reassign) || !p.parenthesized || !local.some(x => !x.parenthesized && (x.attack || x.defense)),
      '§15.17 Parenthesized assault rating is unavailable')
  }
  for (const key of used.keys()) {
    const entries = list.filter(f => f.unit === key)
    allocateModels(s, s.units[key], entries)
    allocateGuns(s, s.units[key], entries)
  }
  for (const at of unique(list.map(f => f.target))) {
    const own = list.filter(f => f.target === at)
    check(2 * sum(own, f => f.reassign) <= sum(own, f => f.anti),
      '§14.23 Only half the anti-armor TOE may switch')
  }
  if (offensive) for (const k of used.keys()) {
    const targets = list.filter(f => f.unit === k && (f.close || f.reassign)).map(f => f.target)
    check(targets.every(a => targets.every(b => a === b || (distance(a, b) ?? 1) === 1)),
      '§15.24 A unit splitting its close assault must choose mutually adjacent targets')
  }
  for (const f of list) {
    if (s.logistics && f.close && (f.anti || f.guns)) {
      const u = s.units[f.unit], p = stats(s, u)
      drawCombatAmmo(s, u, ammoCost(s, u, 'antiArmor', f.anti + f.guns),
        ammoCost(s, u, 'assault', f.close, heavyAssault(p)), f.source)
    } else {
      payAmmo(s, f, 'anti')
      payAmmo(s, f, 'close')
    }
    if (offensive) {
      const cp = f.anti || f.guns || !isProbe(s, f.target) ? 5 : 2
      const u = s.units[f.unit]
      charge(s, actor, u.hex, cp, [u.id])
    }
  }
}

/** Non-mutating preflight shared by explicit and compulsory plans. */
export function checkForce(s: Game, actor: Side, data: unknown) {
  const list = force.parse(data).assignments.map(f => ({ ...f, side: actor }))
  validate(reservation(s, actor, list), actor, list)
}

/** Allocate automatic defenders in priority order. Each defends its own hex
 * once, cannot switch roles and incurs no offensive CP or water charges.
 * The only shared constraint is the running ammunition ledger, including
 * company half-rounding. The caller still submits the complete sealed plan. */
export function reserveDefenders(s: Game, actor: Side, committed: unknown[], candidates: { unit: string }[]) {
  check(actor !== s.phasing, '§14.12 Expected the defending side')
  const list = force.parse({ assignments: committed }).assignments.map(f => ({ ...f, side: actor }))
  const remaining = new Set(candidates.map(f => f.unit))
  for (const f of list) remaining.delete(f.unit)
  const ledger = reservation(s, actor, [...list, ...candidates])
  validate(ledger, actor, list)
  return (entry: unknown) => {
    const f = { ...allocation.parse(entry), side: actor }
    check(remaining.has(f.unit) && !f.reassign, '§14.26 Expected a new, unswitched defender')
    // A defender pays no offensive CP. Its last step is one atomic debit
    // even when both the guns and the close-assault role need ammunition.
    validate(ledger, actor, [f])
    remaining.delete(f.unit)
  }
}

function assign(s: Game, actor: Side, d: z.output<typeof force>) {
  const b = book(s), list = d.assignments.map(f => ({ ...f, side: actor }))
  validate(reservation(s, actor, list), actor, list)
  b.forces = b.forces.filter(f => f.side !== actor).concat(list)
}

export function armorTargets(s: Game, at: string, side: Side): ArmorLoss[] {
  const pool: ArmorLoss[] = []
  for (const f of fields(s, at, side)) {
    const p = stats(s, s.units[f.unit])
    if (!f.noAntiFire && p.augmented?.protection && f.guns) {
      if (f.gunModels) {
        for (const model of unique(f.gunModels)) if (gunRatings(model).protection)
          pool.push({ unit: f.unit, role: 'guns', model, toe: f.gunModels.filter(m => m === model).length })
      } else pool.push({ unit: f.unit, role: 'guns', toe: f.guns })
    }
    if (f.models && !f.noAntiFire) {
      for (const m of assignedBlocks(s, f)) if (m.p.protection) {
        for (const role of ['anti', 'close'] as const) if (m[role])
          pool.push({ unit: f.unit, model: m.model, role, toe: m[role] })
      }
      continue
    }
    if (!p.protection || f.noAntiFire) continue
    for (const role of ['anti', 'close'] as const) if (f[role]) pool.push({ unit: f.unit, role, toe: f[role] })
  }
  if (side !== s.phasing) for (const u of rated(s, at, side)) {
    if (book(s).retreated.includes(u.id) && stats(s, u).protection && book(s).positions[u.id] !== 'back') {
      const blocks = counterBlocks(s, u)
      if (blocks.length > 1) {
        for (const p of blocks) if (p.protection) pool.push({ unit: u.id, role: 'retreated', model: p.model, toe: p.points })
      } else pool.push({ unit: u.id, role: 'retreated', toe: u.toe })
    }
  }
  return pool
}

export function armorProtection(s: Game, l: ArmorLoss) {
  const u = s.units[l.unit], p = stats(s, u)
  if (l.role === 'guns') return l.model ? gunRatings(l.model).protection : p.augmented!.protection
  return l.model ? counterBlocks(s, u).find(m => m.model === l.model)!.protection : p.protection
}

function unopposed(s: Game, at: string, side: Side): boolean {
  if (side !== s.phasing && s.registers.recon.dummies[at]?.side === side) return false
  return side === s.phasing ? armorTargets(s, at, side).length === 0 : !rated(s, at, side).some(u => stats(s, u).protection || stats(s, u).augmented?.protection)
}

function reveal(s: Game) {
  const b = book(s), attacker = s.phasing!, defender = other(attacker)
  const targets = unique(b.forces.filter(f => f.side === attacker).map(f => f.target))
  // The order is replaceable until locked. Only the final commitments
  // actually consume the resources tested by the private preflight.
  for (const f of b.forces) if (f.side === attacker && (f.close || f.reassign))
    requireWater(s, s.units[f.unit], 'attack')
  for (const at of targets) {
    // Applying §15.88 before debiting the final rounds prevents a unit that
    // can pay for one defense from surrendering for having just paid for it.
    const defending = rated(s, at, defender)
    const armed = defending.filter(u => owesAmmo(s, u))
    const empty = armed.length > 0 && armed.every(u => outOfAmmo(s, u))
    if (empty) {
      for (const u of stack(s, at, defender)) surrenderUnit(s, u, at)
    } else for (const u of defending) {
      if (u.cohesion <= -17 || (s.logistics && outOfAmmo(s, u))) surrenderUnit(s, u, at)
    }
    const attackers = fields(s, at, attacker)
    if (!rated(s, at, defender).length) {
      for (const f of attackers) {
        const u = s.units[f.unit]
        charge(s, attacker, u.hex, f.anti || f.guns || !isProbe(s, at) ? 5 : 2, [f.unit])
        if (s.logistics) {
          payAmmo(s, f, 'anti')
          payAmmo(s, f, 'close')
        }
        if (f.close) u.offensiveAssaults++
      }
      s.fought[attacker] = true
      exposeDummy(s, at, attackers.some(f => f.close))
      satisfy(s, at, 'vacated')
      for (const f of attackers) if (f.close) changeCohesion(s.units[f.unit], 3)
      continue
    }
    for (const side of sides) {
      const own = fields(s, at, side)
      if (!unopposed(s, at, other(side))) continue
      for (const f of own) {
        let moved = f.reassign
        if (f.models && moved) {
          const blocks = assignedBlocks(s, f)
          let left = moved
          for (const m of f.models) {
            const p = blocks.find(x => x.model === m.model)?.p
            if (!p || !(side === attacker ? p.attack : p.defense)) continue
            const n = Math.min(left, m.anti)
            m.anti -= n
            m.close += n
            left -= n
          }
          moved -= left
        }
        f.anti -= moved
        f.close += moved
      }
    }
    if (attackers.some(f => f.close)) b.assaultTargets.push(at)
    if (attackers.every(f => f.noAntiFire)) {
      for (const f of fields(s, at, defender)) {
        f.anti = f.guns = 0
        delete f.gunModels
        for (const m of f.models ?? []) m.anti = 0
      }
    }
    if (sides.some(side => fields(s, at, side).some(f => f.anti || f.guns))) b.antiTargets.push(at)
  }
  b.probes = b.assaultTargets.filter(at => isProbe(s, at))
  // §§32.21–22, R-121. An abstract assault buys one engagement per
  // battalion, even when some of its points fire first at armor. Debit the
  // validated order as the forces meet. Otherwise early anti-armor fire can
  // empty the only supply counter reachable by a slower assault battalion.
  if (!s.logistics) for (const f of b.forces) {
    const involved = f.side === attacker || b.assaultTargets.includes(f.target) && f.close ||
      b.antiTargets.includes(f.target) && (f.anti || f.guns)
    if (!involved || s.units[f.unit].status !== 'active') continue
    payAmmo(s, f, 'anti')
    payAmmo(s, f, 'close')
  }
  // Every shot is funded before any damage is inflicted.
  for (const at of b.antiTargets) {
    for (const side of sides) {
      const firing = fields(s, at, side).filter(f => f.anti || f.guns)
      for (const f of firing) {
        payAmmo(s, f, 'anti')
        charge(s, side, s.units[f.unit].hex, side === attacker ? 5 : 3, [f.unit])
      }
      if (firing.length && side === attacker) charge(s, defender, at, 3, [])
    }
  }
}

function rollArmor(s: Game, d: z.output<typeof armorFire>) {
  const b = book(s), at = d.target, attacker = s.phasing!, defender = other(attacker)
  check(b.antiTargets.includes(at) && !b.damage.some(h => h.target === at), '§14.22 No outstanding fire at this hex')
  const cover = Math.max(Math.min(2, fortLevel(s, at)), d.terrain === 'mountain' ? 2 : Number(['rough', 'vegetation'].includes(d.terrain)))
  const mines = fields(s, at, attacker).some(f => inMinefield(s, s.units[f.unit].hex, defender))
  for (const side of sides) {
    const victim = other(side), dice = side === attacker ? d.attacker : d.defender
    const raw = Math.round(sum(fields(s, at, side), f => {
      const p = stats(s, s.units[f.unit])
      const organic = f.models ? sum(assignedBlocks(s, f), m => m.anti * m.p.antiArmor) : f.anti * p.antiArmor
      return organic + (f.gunModels ? sum(f.gunModels, model => gunRatings(model).antiArmor)
        : f.guns * (p.augmented?.antiArmor ?? 0))
    }))
    const blocked = side === defender && d.downEscarpment
    check(!raw || blocked || dice, '§14.6 A paired roll is required for each firing side')
    if (raw && !blocked) s.fought[side] = true
    const shift = side === attacker ? cover + Number(mines) + (d.downEscarpment ? 2 : d.edge) : 0
    const points = raw && !blocked ? charts.antiArmor(charts.actual(raw), dice!, side === attacker, -shift) : 0
    const pending = points && armorTargets(s, at, victim).length
    b.damage.push({ victim, target: at, points, losses: pending ? null : [] })
  }
}

function assignDamage(s: Game, actor: Side, d: z.output<typeof armorChoice>) {
  const b = book(s), entry = b.damage.find(h => h.target === d.target && h.victim === actor)
  check(entry && entry.losses === null, '§14.4 No damage to allocate')
  const pool = armorTargets(s, d.target, actor)
  const half = (l: ArmorLoss) => l.role !== 'guns' && stats(s, s.units[l.unit]).halftrack
  const onlyHalf = pool.every(half)
  let remaining = entry.points
  let halfLeft = 2 - sum(b.damage.filter(x => x.victim === actor).flatMap(x => x.losses ?? []).filter(half), x => x.toe)
  for (const hit of d.losses) {
    const row = pool.find(x => x.unit === hit.unit && x.role === hit.role && x.model === hit.model)
    check(row && hit.toe <= row.toe, '§14.44 Only committed or previously retreated armor may absorb fire')
    const armor = armorProtection(s, hit) * (onlyHalf ? 2 : 1)
    check(remaining > (hit.toe - 1) * armor, '§14.45 Damage already absorbed')
    if (half(hit)) check((halfLeft -= hit.toe) >= 0, '§14.48 Maximum two halftrack TOE per segment')
    row.toe -= hit.toe
    remaining -= hit.toe * armor
  }
  check(remaining <= 0 || !pool.some(x => x.toe && (!half(x) || halfLeft)), '§14.43 Absorb all possible damage')
  entry.losses = d.losses
}

function applyArmor(s: Game) {
  const b = book(s)
  check(b.antiTargets.every(at => b.damage.some(h => h.target === at)), '§14.22 Resolve all anti-armor fire')
  check(b.damage.every(h => h.losses), '§14.43 Allocate anti-armor losses first')
  for (const hit of b.damage) for (const l of hit.losses!) {
    const u = s.units[l.unit]
    if (l.role !== 'retreated') {
      const f = b.forces.find(x => x.target === hit.target && x.unit === l.unit)!
      f[l.role] -= l.toe
      if (l.role === 'guns' && l.model && f.gunModels) {
        for (let i = 0; i < l.toe; i++) f.gunModels.splice(f.gunModels.indexOf(l.model), 1)
      }
      if (l.model && l.role !== 'guns') f.models!.find(m => m.model === l.model)![l.role] -= l.toe
    }
    if (l.role === 'guns') {
      loseGuns(s, u, l.toe, l.model)
      continue
    }
    const halftrack = stats(s, u).halftrack
    takeLoss(s, u, l.toe, hit.target, 0, l.model)
    if (halftrack) loseCarriers(s, u, l.toe)
  }
  const attacker = s.phasing!, defender = other(attacker)
  for (const at of b.antiTargets) {
    exposeDummy(s, at, false)
    if (!stack(s, at, defender).length) satisfy(s, at, 'vacated')
  }
  b.assaultTargets = b.assaultTargets.filter(at =>
    fields(s, at, attacker).some(f => f.close) && rated(s, at, defender).length)
}

function participating(s: Game, at: string, side: Side) {
  return fields(s, at, side).filter(f => f.close)
}

function strength(s: Game, at: string, side: Side): Strength {
  const offensive = s.phasing === side
  const parts = participating(s, at, side)
  let raw = 0, committed = 0
  const support = new Map<string, number>()
  for (const f of parts) {
    const u = s.units[f.unit], p = stats(s, u)
    const rating = offensive ? 'attack' : 'defense'
    const blocks = assignedBlocks(s, f)
    const points = f.models && !guarded(s, u) ? sum(blocks, m => m.close * m.p[rating]) : f.close * p[rating]
    raw += points * (offensive ? 1 : requireWater(s, u, 'defend'))
    committed += f.close
    const balance = f.models ? sum(blocks, m => m.p.type === 'tank' ? m.close : m.p.type === 'infantry' ? -m.close : 0)
      : u.kind === 'armor' ? f.close : u.kind === 'infantry' ? -f.close : 0
    support.set(u.hex, (support.get(u.hex) ?? 0) + balance)
  }
  const best = combatSize(s, Object.fromEntries(fields(s, at, side).map(f => [f.unit, f.close + f.anti])))
  // §52.51–52 can create half a raw point. Round only after aggregation.
  raw = Math.round(raw)
  return {
    units: parts.map(f => f.unit), committed, raw, actual: charts.actual(raw), size: best, morale: 0,
    unsupported: sum([...support.values()], x => Math.max(0, x)),
  }
}

// §§6.27–28. First aggregate tied battalions within their own brigades,
// then compare brigades, and finally compare the participating formations.
// An HQ used solely as a parent supplies rank, with no vote of its own.
function leaders(s: Game, units: string[]) {
  const links = s.registers.forces.attached
  const children = new Map<string, Set<string>>()
  const roots = new Set<string>()
  for (let key of units) {
    while (links[key] && s.units[links[key]]?.status === 'active' && s.units[links[key]].hex === s.units[key].hex) {
      const parent = links[key]
      if (!children.has(parent)) children.set(parent, new Set())
      children.get(parent)!.add(key)
      key = parent
    }
    roots.add(key)
  }
  const average = (values: number[]) => {
    const x = sum(values, v => v) / values.length
    return Math.sign(x) * Math.round(Math.abs(x))
  }
  type Pair = { morale: number, cohesion: number }
  function rank(keys: Set<string>): Pair {
    const ids = [...keys]
    const largest = Math.max(...ids.map(k => s.units[k].stacking))
    const peers = ids.filter(k => s.units[k].stacking === largest)
      .map(k => children.has(k) ? rank(children.get(k)!) : s.units[k])
    return { morale: average(peers.map(x => x.morale)), cohesion: average(peers.map(x => x.cohesion)) }
  }
  return rank(roots)
}

function morale(s: Game, own: Strength, foe: Strength, d: Roll, commander?: string) {
  if (!own.units.length) return 0
  const group = leaders(s, own.units)
  const base = Math.max(-3, Math.min(3, group.morale))
  return charts.adjustedMorale(base, group.cohesion, d.morale,
    foe.raw >= 3 * own.raw, !!commander && own.units.includes(commander))
}

function terrainShift(s: Game, d: z.output<typeof assault>, attackers: Unit[]) {
  const enemy = other(s.phasing!), level = fortLevel(s, d.target)
  const mines = [d.target, ...attackers.map(u => u.hex)].some(x => inMinefield(s, x, enemy))
  const terrain = { clear: 0, city: 0, rough: -2, mountain: -3, vegetation: -1, salt: 1 }[d.terrain]
  const city = d.terrain === 'city' || s.registers.engineering.sites[d.target]?.city
  if (d.engineer) {
    const u = unit(s, d.engineer, s.phasing!)
    check(level && !city && !u.pinned && !u.airPinned && ['battalion', 'hq'].includes(generalEngineer(s, u) ?? '')
      && attackers.some(a => a.hex === u.hex), '§23.24 Ineligible engineer assistance')
  }
  return terrain + d.edge - (level ? level + 1 : 0) - Number(mines) + Number(!!d.engineer)
}

// §6.3 footnote. Morale has already been determined using the full defense
// charge. Restore CP and any excess charged for those CP, never barrage costs.
function rebate(s: Game, u: Unit) {
  const b = book(s)
  if (b.barraged.includes(u.id)) return
  const amount = Math.min(2, b.charged[u.id] ?? 0)
  const cpa = effectiveCPA({ ...u, cpa: defenseCPA(s, u) })
  changeCohesion(u, Math.min(amount, Math.max(0, u.cp - cpa)))
  u.cp -= amount
  b.charged[u.id] -= amount
}

// §15.16 permits a split assault, but §15.84 can hit forward guns that
// had been committed elsewhere. Allocate the survivors once, in plan order,
// before opening the next hex. Already resolved targets need no reservation.
function trimCommitments(s: Game, at: string, attackers: string[]) {
  const b = book(s), pending = new Set(b.assaultTargets.filter(h => h !== at))
  if (!pending.size) return
  const origins = new Set(attackers.map(id => s.units[id].hex))
  const remaining = new Map<string, number>()
  for (const f of b.forces) {
    const u = s.units[f.unit]
    if (f.side !== s.phasing || !pending.has(f.target) || !f.close || !origins.has(u.hex)) continue
    const claim = (requested: number, capacity: number, model = '') => {
      const key = JSON.stringify([u.id, model])
      const left = remaining.get(key) ?? capacity
      const used = Math.min(requested, left)
      remaining.set(key, left - used)
      return used
    }
    if (f.models) {
      const blocks = counterBlocks(s, u)
      for (const m of f.models) m.close = claim(m.close, blocks.find(p => p.model === m.model)?.points ?? 0, m.model)
      f.close = sum(f.models, m => m.close)
    } else f.close = claim(f.close, u.toe)
  }
}

function complete(s: Game, at: string, attackers: string[]) {
  const b = book(s), defender = other(s.phasing!)
  if (!stack(s, at, defender).length) {
    satisfy(s, at, 'vacated')
    for (const k of attackers) if (s.units[k].status === 'active') changeCohesion(s.units[k], 3)
  }
  b.pending = null
  trimCommitments(s, at, attackers)
  b.assaultTargets = b.assaultTargets.filter(h => h !== at && fields(s, h, s.phasing!).some(f => f.close))
}

function captureRate(s: Game, captured: boolean, d: Roll) {
  if (!captured) return 0
  if (s.world) return charts.prisoners(100, rollDie(s))
  check(d.prisoners, '§15.73d Roll one additional prisoner die for the affected side')
  return charts.prisoners(100, d.prisoners)
}

function engage(s: Game, actor: Side, d: z.output<typeof assault>) {
  const b = book(s), at = d.target, enemy = other(actor), probe = b.probes.includes(at)
  check(!b.pending, '§15.0 Finish this assault before choosing another hex')
  check(b.assaultTargets.includes(at), '§15.23 No committed close assault left here')
  const attackers = participating(s, at, actor)
  const troops = attackers.map(f => s.units[f.unit])
  const defenders = rated(s, at, enemy)
  check(d.terrain !== 'salt' || troops.every(u => !u.motorized), '§15.34 Motorized assault into salt marsh')
  for (const f of attackers) {
    const u = s.units[f.unit]
    charge(s, actor, u.hex, probe ? 2 : 5, [u.id])
    u.offensiveAssaults++
  }
  charge(s, enemy, at, probe ? 2 : 3, participating(s, at, enemy).map(f => f.unit))
  s.fought[actor] = true
  exposeDummy(s, at, true)
  for (const f of attackers) payAmmo(s, f, 'close')
  for (const u of defenders) if (u.cohesion <= -17) surrenderUnit(s, u, at)
  if (!rated(s, at, enemy).length) {
    satisfy(s, at, 'assault', 0, troops.map(u => u.id))
    complete(s, at, troops.map(u => u.id))
    return
  }
  for (const f of participating(s, at, enemy)) payAmmo(s, f, 'close')
  const a = strength(s, at, actor), v = strength(s, at, enemy)
  if (v.units.length) s.fought[enemy] = true
  if (probe) probeContact(s, a.units, v.units.filter(k => !isReplacement(s, s.units[k])), at)
  const commander = s.registers.command?.hex
  if (commander && !d.rommel && s.rommel === 'present') d.rommel = [...a.units, ...v.units]
    .find(k => s.units[k].side === 'axis' && s.units[k].hex === commander)
  if (d.rommel) check(s.rommel === 'present' && unit(s, d.rommel, 'axis') &&
    (!commander || s.units[d.rommel].hex === commander) && [...a.units, ...v.units].includes(d.rommel),
    '§17.28 Rommel must accompany a participating Axis unit')
  a.morale = morale(s, a, v, d.attacker, d.rommel)
  v.morale = morale(s, v, a, d.defender, d.rommel)
  if (a.raw < 10 && v.raw < 10) {
    a.actual = a.raw
    v.actual = v.raw
  }
  for (const side of [a, v]) side.actual = Math.max(0, side.actual - charts.combinedArms(side.unsupported))
  const basic = a.actual - v.actual
  satisfy(s, at, probe ? 'probe' : 'assault', basic, a.units)
  if (a.morale === 'surrender' || v.morale === 'surrender') {
    if (a.morale === v.morale) {
      if (!probe) for (const key of [...a.units, ...v.units]) s.units[key].engaged = true
    } else {
      const losers = a.morale === 'surrender' ? troops : stack(s, at, enemy)
      for (const u of losers) surrenderUnit(s, u, at)
    }
    complete(s, at, a.units)
    return
  }
  const all = rated(s, at, enemy)
  const pinned = all.every(u => u.pinned)
  const zero = !pinned && all.every(u => !stats(s, u).defense)
  const collapse = !pinned && !zero && !v.units.length
  const unsupported = all.every(u => stats(s, u).parenthesized) && a.raw >= 3 * v.raw
  const moraleShift = a.morale - v.morale
  const ratioShift = zero ? 3 : pinned ? 2 : charts.superiority(a.raw, v.raw)
  const fuelShift = s.logistics && all.some(u => u.kind === 'armor' && !availableStock(s, u, 'fuel')) ? 2 : 0
  const shift = terrainShift(s, d, troops) + charts.sizeShift(a.size, v.size) + moraleShift + ratioShift + fuelShift
  const result = charts.assault(basic, d.attacker.dice, d.defender.dice, shift)
  if (!collapse && result.differential <= -4) for (const u of stack(s, at, enemy)) rebate(s, u)
  const recce = probe && troops.every(u => u.kind === 'recce')
  b.pending = {
    target: at, probe, basic, adjusted: result.differential, attack: a, defense: v,
    attackerLoss: zero || collapse ? 0 : Math.max(0, result.attacker - (recce ? 10 : 0) - (unsupported ? 20 : 0)),
    defenderLoss: collapse ? 0 : result.defender,
    attackerCaptives: captureRate(s, !collapse && !zero && result.attackerCaptured, d.attacker),
    defenderCaptives: captureRate(s, !collapse && result.defenderCaptured, d.defender),
    engaged: !probe && !collapse && result.engaged, retreat: collapse ? 3 : result.retreat,
    overrun: !collapse && result.overrun, collapse, captureRest: unsupported && result.defender >= 20,
  }
}

type Victim = {
  u: Unit, weight: number, n: number, model?: string, auxiliary?: boolean, restricted?: boolean,
}
function byPriority(group: Victim[], priority: string[]) {
  const rank = (k: string) => priority.includes(k) ? priority.indexOf(k) : priority.length
  return group.sort((a, b) => rank(a.u.id) - rank(b.u.id))
}

// §15.83e. Distribute the rounded total without rounding every hex up.
function quotas(group: Victim[], losses: number) {
  const byHex = unique(group.map(r => r.u.hex))
  const total = sum(group, r => r.weight * r.n)
  const shares = byHex.map(at => {
    const inHex = sum(group.filter(r => r.u.hex === at), r => r.weight * r.n)
    const exact = total ? inHex * losses / total : 0
    return { at, loss: Math.floor(exact), fraction: exact % 1 }
  })
  const remaining = losses - sum(shares, q => q.loss)
  shares.sort((a, b) => b.fraction - a.fraction)
  for (let i = 0; i < remaining; i++) shares[i].loss++
  return shares
}

function casualties(s: Game, result: Assault, side: Side, extra: number, priority: string[], embarked?: string) {
  const at = result.target, offensive = side === s.phasing, b = book(s)
  const strength = offensive ? result.attack : result.defense
  const overrun = result.overrun && !offensive
  const percentage = (offensive ? result.attackerLoss : result.defenderLoss) + extra
  const captured = offensive ? result.attackerCaptives : result.defenderCaptives
  const f = participating(s, at, side)
  const origins = offensive ? unique(f.map(x => s.units[x.unit].hex)) : [at]
  const affected = origins.flatMap(h => rated(s, h, side))
  check(priority.every(k => affected.some(u => u.id === k)), '§15.83 Loss priorities must name participating stacks')
  const main: Victim[] = [], guns: Victim[] = []
  const ordinary = new Set(affected.filter(u => {
    const p = stats(s, u)
    return !p.parenthesized && (p.attack || p.defense)
  }).map(u => u.hex))
  for (const u of affected) {
    const p = stats(s, u), front = b.positions[u.id] === 'front'
    const allocation = f.find(x => x.unit === u.id)
    const anti = b.forces.some(x => x.unit === u.id && x.anti)
    const extra = s.registers.forces.guns[u.id]
    if (extra && p.augmented && (front || overrun)) {
      for (const {model,points} of gunLots(extra)) {
        const firing = b.forces.some(x => x.unit === u.id && x.guns && (!x.gunModels || x.gunModels.includes(model)))
        const vulnerability = extra.secondModel ? gunRatings(model).vulnerability : p.augmented.vulnerability
        guns.push({ u, weight: firing ? 2 : vulnerability, n: points, auxiliary: true, model })
      }
    }
    const pieces = counterBlocks(s, u)
    const rows = pieces.length > 1 || allocation?.models
      ? pieces.map(m => ({ rating: m, model: m.model, quantity: m.points }))
      : [{ rating: p, model: pieces[0]?.model, quantity: u.toe }]
    for (const { rating, model, quantity } of rows) {
      const n = (allocation?.models ? allocation.models.find(m => m.model === model)?.close : allocation?.close) ?? 0
      if (rating.vulnerability && !rating.flak && (front || overrun)) {
        const weight = anti ? 2 : offensive && n ? Math.ceil(rating.vulnerability / 2) : rating.vulnerability
        guns.push({ u, weight, n: quantity, model })
      }
      const restricted = rating.parenthesized && ordinary.has(u.hex)
      if (restricted && !priority.includes(u.id)) continue
      if (offensive) {
        if (n || restricted) main.push({ u, weight: rating.attack, n: restricted ? quantity : n, model, restricted })
      } else if ((front || overrun || !artillery(u, rating)) &&
        (allocation || overrun || result.collapse || u.pinned || b.retreated.includes(u.id) || outOfAmmo(s, u) || restricted)) {
        main.push({ u, weight: guarded(s, u) ? 1 : rating.defense, n: quantity, model, restricted })
      }
    }
  }
  const raw = Math.round(sum(main, r => r.weight * r.n))
  // §27.77 The ship satisfies Layforce's retreat even if the rest of a mixed
  // stack stands. Apply the shortfall only to the land share, rounding once.
  const afloat = embarked ? sum(main.filter(r => r.u.id === embarked), r => r.weight * r.n) : 0
  const losses = afloat && extra
    ? (overrun ? Math.ceil : Math.floor)((raw * percentage - afloat * extra) / 100)
    : charts.rawLoss(raw, percentage, offensive || overrun)
  let prisoners = charts.rawLoss(losses, captured, true)
  let restrictedBudget = Math.floor(losses / 4)
  let lost = 0
  for (const q of quotas(main, losses)) {
    let remaining = q.loss
    for (const row of byPriority(main.filter(r => r.u.hex === q.at), priority)) {
      if (!row.weight || remaining <= 0) continue
      const cap = row.restricted ? Math.floor(restrictedBudget / row.weight) : row.n
      const n = Math.min(row.n, cap, Math.ceil(remaining / row.weight))
      const taken = Math.min(n, Math.ceil(prisoners / row.weight))
      takeLoss(s, row.u, n, at, taken, row.model)
      lost += n
      if (row.restricted) restrictedBudget -= n * row.weight
      remaining -= n * row.weight
      prisoners = Math.max(0, prisoners - taken * row.weight)
    }
  }
  // §15.84 Apply vulnerability to the actual guns left after percentage
  // casualties. The pool includes anti-tank weapons outside the host TOE.
  let vulnerability = Math.ceil(losses / 2)
  for (const row of byPriority(guns, priority)) {
    if (!vulnerability) break
    const auxiliary = s.registers.forces.guns[row.u.id]
    const available = row.auxiliary ? (auxiliary && gunLots(auxiliary).find(g => g.model === row.model)?.points) ?? 0
      : row.model ? counterBlocks(s, row.u).find(m => m.model === row.model)?.points ?? 0 : row.u.toe
    const n = Math.min(available, Math.ceil(vulnerability / row.weight))
    if (!n) continue
    const taken = charts.rawLoss(n, captured, true)
    if (row.auxiliary) {
      if (taken) recordCapture(s, { ...row.u, kind: 'gun', toe: available }, taken, at, row.model)
      loseGuns(s, row.u, n, row.model)
    } else takeLoss(s, row.u, n, at, taken, row.model)
    lost += n
    vulnerability = Math.max(0, vulnerability - n * row.weight)
  }
  if ((strength.committed && 10 * lost >= 3 * strength.committed) || (!offensive && result.collapse)) {
    const involved = offensive ? strength.units.map(k => s.units[k]) : affected
    for (const u of involved) if (u.status === 'active') changeCohesion(u, -3)
  }
}

function resolveClose(s: Game, d: z.output<typeof resolve>) {
  const b = book(s), p = b.pending, attacker = s.phasing!, defender = other(attacker)
  check(p, '§15.8 Roll a close assault before allocating losses')
  const at = p.target, path = d.fallback
  const retreat = typeof path === 'object' ? path : null
  const defending = stack(s, at, defender)
  const city = d.majorCity || s.registers.engineering.sites[at]?.city
  check(!p.retreat || path || city || (d.layforce && defending.every(u => u.id === d.layforce)),
    '§15.82 Supply a fallback or explicitly stand and take the extra loss')
  check(p.retreat || (!path && !d.layforce), '§15.82 No retreat result')
  const short = city || (!retreat && d.layforce && defending.length === 1)
    ? 0 : Math.max(0, p.retreat - (retreat?.hexes ?? 0))
  casualties(s, p, attacker, 0, d.attacker)
  casualties(s, p, defender, short * 10, d.defender, d.layforce)
  if (p.captureRest && p.attack.units.some(k => s.units[k].status === 'active')) {
    for (const u of stack(s, at, defender)) surrenderUnit(s, u, at)
  } else if (p.engaged) {
    for (const k of [...p.attack.units, ...p.defense.units]) if (s.units[k].status === 'active') s.units[k].engaged = true
  } else if (p.retreat) {
    if (d.layforce && s.units[d.layforce]?.status === 'active') {
      check(s.units[d.layforce].hex === at, '§27.77 Layforce must be at the target')
      recoverLayforce(s, s.units[d.layforce])
    }
    if (retreat) {
      const moving = stack(s, at, defender).filter(u => !firstLine(s, u))
      for (const u of moving) moveBack(s, u, retreat, true)
      b.retreated.push(...moving.map(u => u.id))
    }
  }
  complete(s, at, p.attack.units)
}

export const combat: RulePack = {
  initial: () => ({ combat: fresh() }),
  orders: [
    order('combat.position', 'position', 'both', '11.1, 12.1', place, setPosition),
    order('combat.barragePlan', 'barragePlan', 'both', '12.1–3, 30.2', plan, planFire),
    order('combat.barrage', 'barrage', 'referee', '12.4–6', fire, (s, _, d) => rollBarrage(s, d),
      s => book(s).barrages.some(p => !p.result)),
    order('combat.retreat', 'retreat', 'opponent', '13', retreat, retreatBefore),
    order('combat.force', 'forcePlan', 'both', '14.1–2, 15.1–2', force, assign),
    order('combat.antiArmor', 'antiArmor', 'referee', '14.3, 14.6', armorFire, (s, _, d) => rollArmor(s, d),
      s => book(s).antiTargets.some(at => !book(s).damage.some(x => x.target === at))),
    order('combat.armorLoss', 'antiArmor', 'both', '14.4', armorChoice, assignDamage,
      (s, actor) => book(s).damage.some(x => x.victim === actor && x.losses === null)),
    order('combat.assault', 'assault', 'active', '15.2–7, 17.2', assault, engage,
      s => !book(s).pending && !!book(s).assaultTargets.length),
    order('combat.resolve', 'assault', 'referee', '15.8–9', resolve, (s, _, d) => resolveClose(s, d),
      s => !!book(s).pending),
  ],
  enter(s) {
    if (s.phase === 'release') {
      for (const key of book(s).pinned) s.units[key].pinned = false
      s.registers.combat = fresh(book(s).profiles, book(s).penalized)
    }
  },
  leave(s) {
    if (s.phase === 'stageEnd') book(s).penalized = []
    if (s.phase === 'barrage') applyBarrages(s)
    if (s.phase === 'forcePlan') reveal(s)
    if (s.phase === 'antiArmor') applyArmor(s)
    if (s.phase === 'assault')
      check(!book(s).pending && !book(s).assaultTargets.length, '§15 Resolve all committed assaults before release')
  },
}
