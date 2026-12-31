// §§14.5, 21–22. A marker is a homogeneous lot. Damage removes live TOE,
// while repairs create new replacement points, never a free refit on the spot.
import { rosterValues } from '../rosters.ts'
import { z } from 'zod'
import { other, type Game, type Phase, type Side, type Unit } from '../model.ts'
import { check, die, hex, id, order, positive, unit, weatherAt, type RulePack } from '../rules.ts'
import { lose, makeUnit, spend } from '../units.ts'
import { repairSite } from './engineering.ts'
import { effectiveLevel, receiveRepaired } from './forces.ts'
import { cost, distance, fighters, offMapDistance, profileOf, routePrice, routeStepSchema } from './movement.ts'
import { requireWater } from './rations.ts'
import { ammoCapacity, drawAt, fuelMove } from './supply.ts'
import { truckLoss, truckOrigin, truckType } from './transport.ts'
import weapons from '../../data/tables/weapon-systems.json' with { type: 'json' }
import { boardIndex, isCombat, routeSteps } from '../world/board.ts'
import { adjacent, distance as mapDistance, isLand, neighbors, place as town } from '../world/map.ts'
import { counterBlocks, removeCounterPoints } from '../setup/oa.ts'

const vehicles = ['tank', 'gun', 'recce', 'truck'] as const
const origins = ['german', 'italian', 'cw'] as const
type Kind = typeof vehicles[number]
type Origin = typeof origins[number]
type Profile = { kind: Kind, model: string, origin: Origin }
type Rated = Profile & { bar: number }
type Component = { model: string, points: number, v: Rated }
type Marker = Profile & {
  id: string, side: Side, hex: string, points: number, fuel: number,
  destroyed: boolean, towed: boolean, held: boolean,
}
type Travel = {
  bp: number, cp: number, sandCp: number, origin: string | null, last: number,
  replacement?: Profile & { bar: number },
  component?: { unit: string, model: string },
  threatened?: boolean,
}
const portions = z.array(z.strictObject({ marker: id, points: positive })).min(1).max(1_000)
type Job = {
  key: string, parts: z.output<typeof portions>, location: 'major' | 'temporary' | 'field',
  modifier: number, dice: number,
}
type BreakdownState = {
  profiles: Record<string, Profile & { bar: number }>
  wear: Record<string, Travel>
  markers: Record<string, Marker>
  depleted: string[]
  crews: Record<string, 'tow' | 'repair'>
  towed: string[]
  resting: string[]
  dispatch: Record<string, number>
  returns: Record<string, number>
  claimed: Record<string, string>
  jobs: Job[]
  rolling: boolean
}
declare module '../model.ts' {
  interface Registers { breakdown: BreakdownState }
}

/** §§9.4, 22.64. A tank reserve stays in the replacement ledger, with
 * three points of stacking relief per delivery squadron in the same hex.
 * extraLot is arriving there and may still be recorded at its origin. */
export function replacementStack(s: Game, side: Side, at: string, extraLot?: string) {
  return replacementLoad(s, side, at, extraLot)()
}

/** Reuse one hex's landed quantities for a series of proposed deliveries.
 * Rebuild after a lot lands or a recovery squadron moves. */
export function replacementLoad(s: Game, side: Side, at: string, extraLot?: string) {
  let tanks = 0, otherPoints = 0
  for (const lot of Object.values(s.registers.forces.lots)) {
    if (lot.side !== side || lot.state !== 'landed' || (lot.hex !== at && lot.id !== extraLot)) continue
    if (lot.kind === 'tank') tanks += lot.quantity
    else if (lot.kind !== 'truck') otherPoints += lot.quantity
  }
  let relief: number | undefined
  return (incoming?: Game['registers']['forces']['lots'][string]) => {
    const armor = tanks + (incoming?.kind === 'tank' ? incoming.quantity : 0)
    const other = otherPoints + (incoming && incoming.kind !== 'tank' && incoming.kind !== 'truck' ? incoming.quantity : 0)
    if (!armor) return Math.ceil(other / 5)
    if (relief === undefined) {
      relief = 0
      for (const u of rosterValues(s.units)) {
        if (u.kind === 'recovery' && u.status === 'active' && u.side === side && u.hex === at &&
            !s.registers.movement.transit[u.id]) relief += 3
      }
    }
    return Math.ceil((Math.max(0, armor - relief) + other) / 5)
  }
}

function nation(side: Side, italian: boolean): Origin {
  return side === 'cw' ? 'cw' : italian ? 'italian' : 'german'
}

function manufacture(model: string, defaultOrigin: Origin): Origin {
  if (model.startsWith('weapon:cw:')) return 'cw'
  if (model.startsWith('weapon:it:') || m13(model)) return 'italian'
  if (model.startsWith('weapon:de:')) return 'german'
  return defaultOrigin
}

// The dated footnote on §4.49 is more specific than the example in §21.36.
const byWeapon = new Map(weapons.rows.map(row => [row.id, row]))
function chartBar(s: Game, kind: Kind, model: string, origin: Origin): number | null {
  if (m13(model)) return 1
  if (kind === 'tank' && origin === 'german') return Number(s.turn < 31)
  const rating = byWeapon.get(model)?.bar
  if (rating === null || rating === undefined) return null
  if (typeof rating === 'number') return rating
  return Number(rating.slice(0, -1)) * (rating.endsWith('L') ? -1 : 1)
}

function vehicle(s: Game, u: Unit) {
  const origin = nation(u.side, u.italian)
  if (u.kind === 'truck' && s.logistics)
    return { kind: 'truck' as const, origin: truckOrigin(s, u), model: truckType(s, u), bar: -2 }
  if (u.kind === 'recce' && u.motorized && profileOf(s, u) === 'standard')
    return s.registers.breakdown.profiles[u.id] ?? { kind: 'recce' as const, origin, model: 'recce', bar: 0 }
  if (u.kind !== 'gun' && u.kind !== 'armor') return null
  const v = s.registers.breakdown.profiles[u.id] ??
    (u.kind === 'armor' ? { kind: 'tank' as const, origin: manufacture(u.id, origin), model: u.id, bar: 0 } : null)
  if (s.world && v) return { ...v, bar: chartBar(s, v.kind, v.model, v.origin) ?? v.bar }
  return v
}

// A battalion may include both several tank models and ordinary personnel.
// One wear entry per model keeps BAR and cumulative BP tied to surviving TOE.
function components(s: Game, u: Unit): Component[] {
  if (!s.world || !s.registers.oa?.[u.id] || !u.toe || u.kind === 'hq') return []
  const result: Component[] = []
  for (const b of counterBlocks(s, u)) {
    if (b.bar === null || !b.points) continue
    const kind = b.type === 'tank' ? 'tank' : b.type === 'recce' ? b.bar === -2 ? 'truck' : 'recce' : 'gun'
    if (kind === 'truck' && !s.logistics) continue
    const model = kind === 'truck' ? 'medium' : b.model
    const origin = manufacture(model, nation(u.side, u.italian))
    result.push({ model: b.model, points: b.points, v: { kind, model, origin, bar: b.bar } })
  }
  return result
}

// §21.36. Allocate whole losses with the largest remainders first. The ID
// tie-break is stable across replay and independent of the selection order.
function allocate<T extends { id: string, toe: number }>(parts: T[], losses: number) {
  const total = parts.reduce((n, p) => n + p.toe, 0)
  const split = parts.map(u => ({ u, qty: Math.floor(u.toe * losses / total), rem: (u.toe * losses) % total }))
    .sort((a, b) => b.rem - a.rem || (a.u.id < b.u.id ? -1 : 1))
  const extra = losses - split.reduce((n, p) => n + p.qty, 0)
  for (let i = 0; i < extra; ++i) ++split[i].qty
  return split
}

// §21.38. The last d66 giving 0, 10, 25, 33, 50, 75 percent, respectively.
// Zero denotes an empty interval. These are ordered dice, not their sum.
const ceilings = [
  [42, 64, 65, 66],
  [32, 62, 64, 65, 66],
  [26, 55, 62, 65, 66],
  [23, 53, 61, 64, 66],
  [16, 46, 56, 63, 65, 66],
  [14, 42, 54, 63, 65, 66],
  [ 0, 33, 52, 62, 64, 66],
  [ 0, 25, 43, 55, 63, 66],
]
function portion(qty: number, pct: number, ignoreSingle = true) {
  if (ignoreSingle && qty === 1 && pct === 10) return 0
  return pct === 33 ? Math.ceil(qty / 3) : Math.ceil(qty * pct / 100)
}

function subject(s: Game, key: string, t: Travel) {
  if (t.component) {
    const c = t.component
    const u = s.units[c.unit]
    if (u?.status !== 'active') return null
    const part = components(s, u).find(p => p.model === c.model)
    if (!part) return null
    return { u: { id: key, side: u.side, hex: u.hex, toe: part.points }, v: part.v }
  }
  if (t.replacement) {
    const l = s.registers.forces.lots[key.slice(3)]
    if (!l || l.state !== 'landed' || !l.quantity) return null
    return { u: { id: key, side: l.side, hex: l.hex, toe: l.quantity }, v: t.replacement }
  }
  const u = s.units[key]
  if (u?.status !== 'active' || !u.toe) return null
  const v = vehicle(s, u)
  return v ? { u, v } : null
}

function due(s: Game, key: string) {
  const t = s.registers.breakdown.wear[key]
  if (!t?.origin || t.bp <= 3) return null
  const group = subject(s, key, t)
  if (!group) return null
  const { u, v } = group
  const shift = weatherAt(s, u.hex) === 'hot' || (t.cp > 0 && t.sandCp * 2 >= t.cp) ? 1 : 0
  const raw = Math.min(8, Math.ceil(t.bp / 10))
  const column = Math.min(8, raw + v.bar + shift)
  return column > t.last ? { u, t, v, column } : null
}

export function canTravel(s: Game, u: Unit) {
  if (s.phase === 'movement' || s.phase === 'reaction') return true
  if (due(s, u.id)) return false
  return !s.registers.oa?.[u.id] || !Object.entries(s.registers.breakdown.wear)
    .some(([key, t]) => t.component?.unit === u.id && due(s, key))
}

export function travel(s: Game, u: Unit, bp: number, cp: number, sandCp: number) {
  if (s.scenario === 'brevity' || !u.toe || (bp === 0 && cp === 0)) return
  if (s.world && s.registers.oa?.[u.id]) {
    const parts = components(s, u)
    if (!parts.length) return
    check(canTravel(s, u), '§21.24 Resolve breakdown before moving again')
    for (const p of parts) {
      const key = '#B:' + JSON.stringify([u.id, p.model])
      const t = accumulate(s, key, u.hex, bp, cp, sandCp, u.side)
      t.component = { unit: u.id, model: p.model }
    }
    return
  }
  if (!vehicle(s, u)) return
  check(canTravel(s, u), '§21.24 Resolve breakdown before moving again')
  accumulate(s, u.id, u.hex, bp, cp, sandCp)
}

// §21.11. The prefix cannot collide with a counter ID. A lot remains in
// the replacements ledger and never becomes a temporary combat counter.
export function travelLot(s: Game, lot: string, bp: number, cp: number, sandCp: number, bar?: number) {
  const l = s.registers.forces.lots[lot]
  const key = '#R:' + lot
  const existing = s.registers.breakdown.wear[key]?.replacement
  if (l.kind === 'infantry' || l.kind === 'truck') return
  const origin = manufacture(l.model, nation(l.captured ? other(l.side) : l.side, l.italian))
  const chart = chartBar(s, l.kind, l.model, origin)
  if (l.kind === 'gun' && chart === null && (s.world || (bar === undefined && !existing))) return
  check(!due(s, key), '§21.24 Resolve the replacement breakdown check first')
  const rating = (s.world ? chart : bar) ?? existing?.bar ?? (l.model === 'armoured-car' ? -1 : chart ?? 0)
  check(!existing || existing.bar === rating, '§21.25 Cannot change BAR in transit')
  check(l.kind !== 'recce' || rating === -1 || rating === 0, '§21.14 Invalid reconnaissance BAR')
  check(!m13(l.model) || rating === 1, '§21.12 Errata set M13/40 to 1R')
  const t = accumulate(s, key, l.hex, bp, cp, sandCp, l.side)
  t.replacement = { kind: l.kind, model: l.model, origin, bar: rating }
}

function m13(model: string) {
  return /^m\s*\/?\s*13\s*\/\s*40$/i.test(model)
}

function canCross(s: Game, u: Unit, from: string, to: string) {
  return routeSteps(s, from, to).some(step => !!routePrice(s, u, from, step))
}

// §21.41 is about the departure hex. Check at departure, before a reaction,
// a retreat or movement by another unit can change an intervening screen.
function exposedStart(s: Game, owner: Side, at: string) {
  if (!s.world || !isLand(at)) return false
  const board = boardIndex(s), enemy = other(owner)
  for (const from of neighbors(at)) {
    if (!isLand(from)) continue
    const large = (u: Unit) => isCombat(s, u) && ['brigade', 'division'].includes(effectiveLevel(s, u))
    if (board.occupied(from, enemy).some(u => large(u) && canCross(s, u, from, at))) return true
    if (board.occupied(from, owner).length || board.zocs(from, owner).length) continue
    for (const far of neighbors(from)) {
      if (mapDistance(far, at) !== 2) continue
      if (board.occupied(far, enemy).some(u => large(u) &&
        canCross(s, u, far, from) && canCross(s, u, from, at))) return true
    }
  }
  return false
}

function accumulate(s: Game, key: string, at: string, bp: number, cp: number, sandCp: number, side?: Side): Travel {
  check([bp, cp, sandCp].every(n => Number.isFinite(n) && n >= 0) && sandCp <= cp,
    '§21.2 Invalid travel costs')
  const t = s.registers.breakdown.wear[key] ??= { bp: 0, cp: 0, sandCp: 0, origin: null, last: 0 }
  // A convoy or forced movement order is a complete route. A regular route
  // can instead pause for a reaction and resume without a new origin.
  if (s.phase === 'trucks' || s.phase === 'retreat' || s.phase === 'assault') {
    t.origin = null
    t.cp = t.sandCp = 0
  }
  if (!t.origin) {
    t.origin = at
    if (s.world) t.threatened = exposedStart(s, side ?? s.units[key].side, at)
  }
  t.bp += bp
  t.cp += cp
  t.sandCp += sandCp
  return t
}

function nextMarker(markers: Record<string, Marker>) {
  let n = 1
  while (markers['M' + n]) ++n
  return 'M' + n
}

function place(s: Game, side: Side, at: string, v: Profile, points: number, destroyed = false, held = false, fuel = 0) {
  check(Number.isSafeInteger(points) && points > 0, '§21.42 Invalid vehicle quantity')
  const markers = s.registers.breakdown.markers
  const similar = Object.values(markers).find(m => m.side === side && m.hex === at && m.kind === v.kind &&
    m.origin === v.origin && m.model === v.model && m.destroyed === destroyed && !m.towed && m.held === held &&
    !s.registers.breakdown.claimed[m.id])
  if (similar) {
    similar.points += points
    similar.fuel += fuel
    return
  }
  const key = nextMarker(markers)
  markers[key] = { id: key, side, hex: at, kind: v.kind, origin: v.origin, model: v.model,
    points, fuel, destroyed, towed: false, held }
}

/** Remove newly disabled TOE, including forced convoy overextension (§53.22). */
export function immobilize(s: Game, u: Unit, qty: number, at: string) {
  if (s.world && s.registers.oa?.[u.id]) {
    const parts = components(s, u)
    check(qty > 0 && qty <= parts.reduce((n, p) => n + p.points, 0), '§21.11 Insufficient vehicle TOE')
    const split = allocate(parts.map(p => ({ id: p.model, toe: p.points, v: p.v })), qty)
    for (const { u: part, qty: n } of split) if (n) disable(s, u, n, at, part.v, part.id)
    return
  }
  const v = vehicle(s, u)
  check(v, '§21.11 Ineligible vehicle')
  disable(s, u, qty, at, v)
}

function disable(s: Game, u: Unit, qty: number, at: string, v: Rated, model?: string) {
  check(u.status === 'active' && qty > 0 && qty <= u.toe, '§21.11 Ineligible vehicle quantity')
  if (u.kind === 'truck') truckLoss(s, u, qty, at)
  const fuel = Math.floor(u.stock.fuel * qty / u.toe)
  u.stock.fuel -= fuel
  place(s, u.side, at, v, qty, false, false, fuel)
  lose(u, qty)
  if (model) removeCounterPoints(s, u, model, qty)
  if (!u.toe && u.kind !== 'truck') {
    s.registers.breakdown.depleted.push(u.id)
    if (s.world) {
      u.status = 'active' // R-164. The empty counter stays in its formation.
      if (s.logistics) u.stock.ammo = Math.min(u.stock.ammo, ammoCapacity(s, u))
    }
  }
}

/** Record a wreck after combat. Combat handles the TOE deduction. */
export function destroyed(s: Game, u: Unit, points: number, at = u.hex, model?: string) {
  if (s.world && s.registers.oa?.[u.id]) {
    const tanks = components(s, u).filter(p => p.v.kind === 'tank' && (!model || p.model === model))
    const losses = Math.min(points, tanks.reduce((n, p) => n + p.points, 0))
    if (losses <= 0) return
    const parts = tanks.map(p => ({ id: p.model, toe: p.points, v: p.v }))
    for (const part of allocate(parts, losses)) if (part.qty) place(s, u.side, at, part.u.v, part.qty, true)
    return
  }
  const v = vehicle(s, u)
  if (v?.kind === 'tank' && points > 0) place(s, u.side, at, v, points, true)
}

const stops: Phase[] = ['breakdown', 'retreat', 'assault', 'trucks']
const family = (kind: Kind) => kind === 'gun' ? 'tank' : kind

/** Private to the owning player. Each group requires one ordered pair of dice. */
export function breakdownChecks(s: Game, owner: Side) {
  type Group = {
    unit: string, units: string[], hex: string, type: Kind, bar: number, points: number,
    column: number, range: string,
  }
  const groups = new Map<string, Group>()
  for (const token of Object.keys(s.registers.breakdown.wear)) {
    const x = due(s, token)
    if (!x || x.u.side !== owner) continue
    const u = x.u
    const type = family(x.v.kind)
    const key = JSON.stringify([u.hex, type, x.v.bar, x.column])
    const group = groups.get(key) ?? {
      unit: u.id, units: [] as string[], hex: u.hex, type, bar: x.v.bar, points: 0,
      column: x.column, range: ['4–10','11–20','21–30','31–40','41–50','51–60','61–70','71+'][x.column - 1],
    }
    group.units.push(u.id)
    group.points += u.toe
    groups.set(key, group)
  }
  return [...groups.values()]
}

function removeDisabled(s: Game, key: string, qty: number, at: string) {
  const { replacement, component } = s.registers.breakdown.wear[key]
  if (component) {
    const u = s.units[component.unit]
    const part = components(s, u).find(p => p.model === component.model)
    check(part && part.points >= qty, '§21.11 Insufficient remaining points of this model')
    return disable(s, u, qty, at, part.v, part.model)
  }
  if (!replacement) return immobilize(s, s.units[key], qty, at)
  const lot = s.registers.forces.lots[key.slice(3)]
  place(s, lot.side, at, replacement, qty)
  lot.quantity -= qty
  if (!lot.quantity) {
    delete s.registers.forces.lots[lot.id]
    // The opposing player may create a fresh lot with this ID in the
    // same operations stage. Its movement must start at zero BP.
    delete s.registers.breakdown.wear[key]
  }
}

const token = z.union([id, z.string().min(4).max(400).regex(/^#(R|B):/)])
const roll = order('breakdown.check', stops, 'both', '21.24–41',
  z.strictObject({ unit: token, dice: z.tuple([die, die]), threatened: z.array(token).default([]) }),
  (s, actor, d) => {
    const target = breakdownChecks(s, actor).find(g => g.units.includes(d.unit))
    check(target, '§21.26 No new breakdown column for this unit')
    check(d.threatened.every(k => target.units.includes(k)), '§21.41 Only members of this check can be threatened')
    const total = target.points
    const result = 10 * d.dice[0] + d.dice[1]
    const rate = [0, 10, 25, 33, 50, 75][ceilings[target.column - 1].findIndex(max => result <= max)]
    const losses = portion(total, rate)
    const points = target.units.map(k => subject(s, k, s.registers.breakdown.wear[k])!.u)
    for (const { u, qty } of allocate(points, losses)) {
      const t = s.registers.breakdown.wear[u.id]
      const behind = d.threatened.includes(u.id) ? Math.ceil(qty / 2) : 0
      if (behind) removeDisabled(s, u.id, behind, t.origin!)
      if (qty > behind) removeDisabled(s, u.id, qty - behind, u.hex)
      t.last = target.column
      t.origin = null
      t.cp = t.sandCp = 0
    }
  }, (s, a) => Object.keys(s.registers.breakdown.wear).some(k => due(s, k)?.u.side === a))

function selection(s: Game, side: Side, parts: Job['parts']) {
  check(new Set(parts.map(p => p.marker)).size === parts.length, 'Duplicate marker selection')
  const chosen = parts.map(p => {
    const m = s.registers.breakdown.markers[p.marker]
    check(m?.side === side && p.points <= m.points, '§22.11 Unavailable markers or quantity')
    check(!m.towed && !m.held, '§22.13 Marker already towed or unavailable this stage')
    return m
  })
  check(chosen.every(m => m.hex === chosen[0].hex), '§22.32 Markers must be in the same hex')
  return chosen
}

function crew(s: Game, owner: Side, key: string, at: string) {
  const u = unit(s, key, owner)
  check(u.kind === 'recovery' && u.hex === at && !u.italian && !u.reserve && !u.railUsed && !u.work && !u.pinned &&
    !s.registers.movement.transit[u.id] && !s.registers.movement.transited.includes(u.id),
    '§22.6 Requires an available friendly recovery squadron in the hex')
  return u
}

/** §§22.63, 22.7. The caller checks isolation and the hostile zone.
 * A squadron overrun in this way is never a captured truck. */
export function eliminateCrew(s: Game, u: Unit): boolean {
  if (u.kind !== 'recovery' || u.status !== 'active') return false
  lose(u, u.toe)
  s.registers.breakdown.returns[u.id] = s.turn + 8
  return true
}

/** §§14.52, 21.52, 22.63. Called on entry, including intermediate hexes. */
export function resolveVehicleCapture(s: Game, u: Unit) {
  if (!s.world || !isCombat(s, u)) return
  const b = s.registers.breakdown
  const board = boardIndex(s)
  const enemy = other(u.side)
  for (const at of neighbors(u.hex)) {
    const here = board.occupied(at, enemy)
    if (here.length !== 1 || here[0].kind !== 'recovery') continue
    if (!board.zocs(at, u.side).some(z => z.hex === u.hex)) continue
    eliminateCrew(s, here[0])
  }
  if (effectiveLevel(s, u) === 'company') return
  for (const m of Object.values(b.markers)) {
    if (m.side === u.side || !isLand(m.hex)) continue
    if (m.destroyed ? m.hex !== u.hex : !adjacent(u.hex, m.hex)) continue
    if (board.occupied(m.hex, enemy).some(v => isCombat(s, v) ||
      (!m.destroyed && (v.kind === 'engineer' || v.kind === 'hq')))) continue
    if (!m.destroyed && (board.zocs(m.hex, enemy).length || !canCross(s, u, u.hex, m.hex))) continue
    m.side = u.side
    b.claimed[m.id] = u.id
  }
}

const capture = order('breakdown.capture', ['movement', 'reaction', 'retreat', 'assault'], 'both', '14.5, 21.5',
  z.strictObject({
    unit: id, marker: id, route: z.array(hex).max(3).default([]), scrap: z.boolean().default(false),
    unprotectedAndReachable: z.literal(true),
  }), (s, actor, d) => {
    const u = unit(s, d.unit, actor)
    const b = s.registers.breakdown
    const m = b.markers[d.marker]
    check(m && m.side !== actor && !m.hex.startsWith('#'), '§21.51 Requires an enemy marker on the map')
    check(s.phase === 'assault' || (s.phase === 'movement') === (s.phasing === actor), 'Ineligible moving side')
    check(fighters(u) && u.stacking >= 1, '§§14.52, 21.52 Requires a combat battalion for capture')
    check(m.destroyed ? u.hex === m.hex : (distance(u.hex, m.hex) ?? 1) === 1,
      '§14.52 Enter the wreck hex, §21.52 move adjacent to a breakdown')
    check(!rosterValues(s.units).some(x => x.status === 'active' && x.hex === m.hex && x.side === m.side &&
      (fighters(x) || (!m.destroyed && (x.kind === 'engineer' || x.kind === 'hq')))),
      '§21.53 Defended marker')
    if (d.scrap) {
      check(m.destroyed && !d.route.length, '§14.52 Only wrecks may be scrapped upon entry')
      delete b.markers[m.id]
    } else {
      let from = m.hex
      for (const to of d.route) {
        check((distance(from, to) ?? 1) === 1, '§21.55 Invalid towing route')
        from = to
      }
      check(!d.route.some(h => rosterValues(s.units).some(x => x.status === 'active' && x.hex === h && x.side !== actor)),
        '§21.55 Enemy on free towing path')
      m.side = actor
      m.hex = d.route.at(-1) ?? m.hex
    }
  }, (s, actor) => Object.values(s.registers.breakdown.markers).some(m => m.side !== actor))

const route = z.array(z.lazy(() => routeStepSchema())).min(1).max(200)

function trace(s: Game, vehicle: Unit, path: z.output<typeof route>) {
  check(!vehicle.hex.startsWith('#') && !s.registers.movement.transit[vehicle.id], '§8.84 Finish the current off-map leg')
  let cp = 0, to = vehicle.hex
  for (const step of path) {
    check(!rosterValues(s.units).some(u => u.side !== vehicle.side && u.hex === step.to && u.status === 'active'),
      '§21.64 Enemy on route')
    cp += cost(s, vehicle, to, step, 'standard').cp
    to = step.to
  }
  check(to !== vehicle.hex, '§21.67 Route must change location')
  return { to, cp }
}

// §8.89. Only the Axis can tow west through the holding boxes. A leading
// '#' is reserved for in-transit positions, never accepted in a hex input.
function towardTripoli(actor: Side, at: string, squad?: string) {
  check(actor === 'axis', '§8.8 Axis only')
  const cp = squad ? 20 : 10
  const leg: Record<string, string> = { A2802: 'Tripolitania', Tripolitania: 'Tripoli', Gabes: 'Tripoli', Tunis: 'Gabes' }
  const transit = /^#(\w+):(\d+):(.*)$/.exec(at)
  const to = transit ? transit[1] : leg[at]
  check(to && (!transit || transit[3] === (squad ?? '')), '§8.89 Follow the same tow to the next western box')
  const stages = transit ? Number(transit[2]) : offMapDistance(at, to, cp)
  return { to: stages === 1 ? to : '#' + to + ':' + (stages - 1) + ':' + (squad ?? ''), cp }
}

const tow = order('breakdown.tow', ['trucks', 'towing'], 'active', '21.6, 22.65',
  z.strictObject({
    parts: portions, path: z.union([route, z.literal('Tripoli')]), squad: id.optional(),
    clearTowardNearest: z.literal(true),
  }), (s, actor, d) => {
    check(s.world ? (s.phase === 'trucks') === !!d.squad : s.phase === 'towing', '§22.65 Wrong towing phase')
    const markers = selection(s, actor, d.parts)
    const at = markers[0].hex
    const truck = makeUnit(actor, { id: 'Tow', kind: 'truck', cpa: 30, toe: 1, hex: 'Tow' })
    truck.id = '#tow' // Not a board unit. This ID cannot be assigned by a player.
    truck.hex = at
    const { to, cp } = d.path === 'Tripoli' ? towardTripoli(actor, at, d.squad) : trace(s, truck, d.path)
    const b = s.registers.breakdown
    if (d.squad) {
      const u = crew(s, actor, d.squad, at)
      check(markers.every(m => m.kind === 'tank') && d.parts.reduce((n, p) => n + p.points, 0) <= 3,
        '§22.65 Tow up to three tank points with a squadron')
      if (at.startsWith('#')) check(d.parts.every((p, i) => p.points === markers[i].points) &&
        Object.values(b.markers).filter(m => m.hex === at).length === d.parts.length,
        '§8.84 In-transit loads cannot be separated from the squadron')
      check(b.crews[u.id] !== 'repair' && !b.towed.includes(u.id), '§22.65 Squadron already used')
      check(cp <= 20 && u.cp + cp <= Math.min(25, u.cpa), '§22.63 Squadron exceeds its CPA')
      spend(u, cp)
      u.hex = to
      b.crews[u.id] = 'tow'
      b.towed.push(u.id)
    } else check(cp <= 10, '§21.63 Ordinary towing costs at most 10 CP')
    for (const [i, m] of markers.entries()) {
      const qty = d.parts[i].points
      if (qty === m.points) {
        m.hex = to
        m.towed = true
      } else {
        const fuel = Math.floor(m.fuel * qty / m.points)
        m.fuel -= fuel
        m.points -= qty
        const key = nextMarker(b.markers)
        b.markers[key] = { ...m, id: key, points: qty, fuel, towed: true, hex: to }
      }
    }
  }, (s, actor) => Object.values(s.registers.breakdown.markers).some(m => m.side === actor))

export function repairBatchKey(m: Marker) {
  const model = m.kind === 'tank' || m.kind === 'gun' ? m.model : ''
  return JSON.stringify([m.hex, m.destroyed, m.origin, m.kind, model])
}

const prepare = order('breakdown.prepare', 'repair', 'active', '22.1–4, 22.6–7',
  z.strictObject({
    parts: portions, field: z.boolean(), enemyZone: z.boolean(), squad: id.optional(), source: id.optional(),
  }), (s, actor, d) => {
    const b = s.registers.breakdown
    check(!b.rolling, '§22.42 Prepay all repairs before rolling')
    const lots = selection(s, actor, d.parts)
    const m = lots[0]
    check(!m.hex.startsWith('#'), '§8.84 In transit to a western box')
    const key = repairBatchKey(m)
    check(lots.every(x => repairBatchKey(x) === key), '§22.14 Split repairs by nationality, class, state and model')
    check(!b.jobs.some(j => j.key === key), '§22.33 Prepare a single batch for each type in a hex')
    const site = d.field ? null : repairSite(s, m.hex)
    check(d.field || site, '§22.34 No working facility here')
    check(site?.type !== 'disabled' && (!site?.owner || site.owner === actor), '§22.34 Facility unavailable')
    const location = site?.type ?? 'field'
    check(!d.enemyZone || location === 'major' || site?.city, '§22.37 Enemy zone blocks repairs')
    check(location === 'major' || !['sand', 'rain'].includes(weatherAt(s, m.hex)), '§22.13 Storm blocks repairs')
    let modifier = m.destroyed ? Number(location === 'temporary') : Math.min(2, site?.levelLoss ?? 0)
    if (d.field) {
      check(!m.destroyed || d.squad, '§22.41 Field repair of a wreck requires a squadron')
      check(rosterValues(s.units).some(u => u.hex === m.hex && u.side === actor && u.status === 'active' &&
        (u.kind !== 'recovery' || u.id === d.squad) && u.kind !== 'raider' && !s.registers.movement.transit[u.id]),
        '§22.22 Field repair requires a friendly unit or a designated squadron')
      if (d.squad) {
        const u = crew(s, actor, d.squad, m.hex)
        check(m.kind === 'tank' && ((!m.destroyed && actor === 'cw') || m.origin === nation(actor, false)),
          '§22.62, 22.7 Squadron cannot repair this vehicle')
        check(b.crews[u.id] !== 'tow' && !b.resting.includes(u.id), '§22.65–66 Squadron unavailable')
        b.crews[u.id] = 'repair'
        if (!m.destroyed) modifier = -1
      }
    } else check(!d.squad, '§22.62 Squadron benefit is for field repairs only')
    const qty = d.parts.reduce((n, p) => n + p.points, 0)
    if (s.logistics) {
      const fuel = m.destroyed ? 2 : !d.field || m.kind === 'tank' || m.kind === 'gun' ? 1 : 0
      const stores = m.destroyed ? 2 : d.field ? 0 : 1
      if (fuel) drawAt(s, actor, m.hex, 'fuel', fuel * qty, d.source)
      if (stores) drawAt(s, actor, m.hex, 'stores', stores * qty, d.source)
    }
    b.jobs.push({ key, parts: d.parts, location, modifier, dice: m.destroyed ? qty : 1 })
  }, (s, actor) => !s.registers.breakdown.rolling &&
    Object.values(s.registers.breakdown.markers).some(m => m.side === actor))

const repair = order('breakdown.roll', 'repair', 'active', '22.44, 22.8',
  z.strictObject({ dice: z.array(die).min(1) }), (s, actor, d) => {
    const b = s.registers.breakdown
    const job = b.jobs.shift()
    check(job && d.dice.length === job.dice, '§22.4 Wrong number of dice for prepaid repair batch')
    b.rolling = true
    const lots = selection(s, actor, job.parts)
    const m = lots[0]
    const field = job.location === 'field'
    const value = d.dice[0] + job.modifier
    const qty = job.parts.reduce((n, p) => n + p.points, 0)
    let repaired = 0, junked = 0
    if (m.destroyed) {
      const success = field ? 1 : actor === 'axis' && m.origin === 'german' ? 3 : 2
      const junk = actor === 'axis' && m.origin === 'italian' ? 5 : 6
      for (const n of d.dice) {
        if (n + job.modifier <= success) ++repaired
        else if (!field && n + job.modifier >= junk) ++junked
      }
    } else if (field && m.kind === 'truck') {
      repaired = Math.max(0, 3 - value) // Heavy trucks use both slots.
    } else if (field && m.kind === 'recce') {
      repaired = Number(value === 1)
    } else {
      const rate = {
        field: [25, 25, 10, 10, 10, 0, 0],
        temporary: [50, 50, 33, 25, 25, 10, 10, 10, 10],
        major: [75, 75, 50, 50, 50, 33, 33, 25, 10],
      }[job.location][value]
      repaired = portion(qty, rate, !(job.location === 'major' && value === 8))
    }
    for (const [i, lot] of lots.entries()) {
      const weight = field && lot.kind === 'truck' && lot.model === 'heavy' ? 2 : 1
      const ready = Math.min(job.parts[i].points, Math.floor(repaired / weight))
      const scrap = Math.min(job.parts[i].points - ready, junked)
      if (ready) receiveRepaired(s, actor, lot.hex, lot.kind, lot.model, ready, lot.origin === 'italian',
        (lot.origin === 'cw') !== (actor === 'cw'))
      lot.fuel -= Math.floor(lot.fuel * (ready + scrap) / lot.points)
      lot.points -= ready + scrap
      repaired -= ready * weight
      junked -= scrap
      if (!lot.points) delete b.markers[lot.id]
    }
  }, s => !!s.registers.breakdown.jobs.length)

export const breakdown: RulePack = {
  initial: () => ({ breakdown: {
    profiles: {}, wear: {}, markers: {}, depleted: [], crews: {}, towed: [], resting: [], dispatch: {}, returns: {}, claimed: {}, jobs: [], rolling: false,
  } }),
  orders: [
    order('breakdown.profile', ['setup', 'arrivals', 'reorganization'], 'both', '21.11–14',
      z.strictObject({ unit: id, model: id, bar: z.int().min(-1).max(2), origin: z.enum(origins).optional() }),
      (s, actor, d) => {
        const u = unit(s, d.unit, actor)
        check(u.kind === 'armor' || u.kind === 'gun', '§21.11 Profiles are for tanks or self-propelled guns')
        check(!s.registers.breakdown.wear[u.id], '§21.25 Cannot change a profile in transit')
        if (m13(d.model)) check(d.bar === 1, '§21.12 Errata set M13/40 to 1R')
        s.registers.breakdown.profiles[u.id] = {
          model: d.model, bar: d.bar, origin: d.origin ?? manufacture(d.model, nation(actor, u.italian)),
          kind: u.kind === 'gun' ? 'gun' : 'tank',
        }
      }, (s, actor) => rosterValues(s.units).some(u => u.side === actor && ['gun', 'armor'].includes(u.kind))),
    order('breakdown.seed', 'setup', 'both', '59, 60.41, 61.38, 62.32, 63.42',
      z.strictObject({ hex, kind: z.enum(vehicles), model: id, origin: z.enum(origins), points: positive,
        destroyed: z.boolean().default(false) }), (s, actor, d) => {
        check(d.kind === 'tank' || !d.destroyed, '§14.51 Only destroyed tanks are recoverable')
        check(s.logistics || d.kind !== 'truck', '§32.55 Motorization points do not break down')
        check(d.kind !== 'truck' || ['light', 'medium', 'heavy'].includes(d.model), '§22.23 Specify a truck weight')
        const held = s.scenario === 'crusader' && actor === 'cw' && d.kind === 'tank'
        place(s, actor, d.hex, d, d.points, d.destroyed, held)
      }),
    order('breakdown.refit', 'setup', 'cw', '61.32, 61.38', z.strictObject({ unit: id }), (s, actor, d) => {
      const u = unit(s, d.unit, actor)
      const near = s.world ? town('alexandria').some(h => mapDistance(u.hex, h) <= 1) :
        ['E3613', 'E3714', 'Alexandria'].includes(u.hex)
      check(u.kind === 'armor' && near && u.toe === u.maxToe,
        '§61.38 Refit a full-strength tank battalion in Alexandria')
      immobilize(s, u, u.toe, u.hex)
    }, s => s.scenario === 'tobruk' || s.scenario === 'fox'),
    roll, capture, tow,
    order('breakdown.dispatch', ['trucks', 'towing'], 'active', '22.63, 22.7',
      z.strictObject({ squad: id, path: route, clear: z.literal(true), source: id.optional() }),
      (s, actor, d) => {
        check(s.phase === (s.world ? 'trucks' : 'towing'), '§22.63 Wrong squadron movement phase')
        const u = unit(s, d.squad, actor)
        crew(s, actor, d.squad, u.hex)
        const { to, cp } = trace(s, u, d.path)
        check(u.cp + cp <= Math.min(25, u.cpa), '§22.63 Invalid squadron CPA')
        requireWater(s, u, 'move')
        const paid = s.registers.breakdown.dispatch
        fuelMove(s, u, cp, paid[u.id] ?? 0, d.source)
        paid[u.id] = (paid[u.id] ?? 0) + cp
        spend(u, cp)
        u.hex = to
      }, (s, actor) => rosterValues(s.units).some(u => u.side === actor && u.kind === 'recovery' && u.status === 'active')),
    order('breakdown.overrun', ['movement', 'reaction', 'assault'], 'both', '22.63',
      z.strictObject({ squad: id, unit: id, inZone: z.literal(true) }), (s, actor, d) => {
        const u = unit(s, d.unit, actor)
        const q = unit(s, d.squad, other(actor))
        check(s.phase === 'assault' || (s.phase === 'movement') === (s.phasing === actor), 'Ineligible moving side')
        check(q.kind === 'recovery' && fighters(u) &&
          (distance(u.hex, q.hex) ?? 1) === 1, '§22.63 Enemy combat unit must be adjacent')
        check(!rosterValues(s.units).some(x => x !== q && x.side === q.side && x.hex === q.hex && x.status === 'active'),
          '§22.63 Squadron is not alone')
        eliminateCrew(s, q)
      }, (s, actor) => rosterValues(s.units).some(u => u.side !== actor && u.kind === 'recovery' && u.status === 'active')),
    order('breakdown.return', 'arrivals', 'both', '22.63', z.strictObject({ squad: id, hex }), (s, actor, d) => {
        const u = s.units[d.squad]
        const returns = s.registers.breakdown.returns
        check(u?.side === actor && u.status === 'eliminated' && returns[u.id] <= s.turn, '§22.63 Squadron not due')
        u.status = 'active'
        u.toe = u.maxToe
        u.cohesion = 0
        u.hex = d.hex
        delete returns[u.id]
      }, (s, actor) => Object.entries(s.registers.breakdown.returns).some(([k, turn]) => turn <= s.turn && s.units[k]?.side === actor)),
    prepare, repair,
  ],
  leave(s) {
    const b = s.registers.breakdown
    b.claimed = {}
    if (stops.includes(s.phase)) {
      for (const [key, t] of Object.entries(b.wear)) {
        check(!due(s, key), '§21.24 Outstanding breakdown check for ' + key)
        t.origin = null
        t.cp = t.sandCp = 0
      }
    }
    if (s.phase === 'repair') {
      check(!b.jobs.length, '§22.42 Resolve every prepaid repair batch')
      b.rolling = false
    }
    if (s.phase === 'stageEnd') {
      b.wear = {}
      b.dispatch = {}
      b.towed = []
      b.resting = []
      for (const u of rosterValues(s.units)) {
        if (u.kind !== 'recovery') continue
        // §22.63 also applies when a barrage eliminates the squadron.
        if (u.status === 'eliminated') b.returns[u.id] ??= s.turn + 8
        else if (u.status === 'active' && u.cp > u.cpa) b.resting.push(u.id)
      }
      for (const m of Object.values(b.markers)) m.towed = m.held = false
    }
    if (s.phase === 'turnEnd') b.crews = {}
  },
}
