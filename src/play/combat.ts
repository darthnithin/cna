/** Agent-facing land combat. All arithmetic, board facts and rolls are private. */
import { rosterValues } from '../rosters.ts'
import { copyGame } from '../copy.ts'
import { z } from 'zod'
import { other, sides, type Game, type Side, type Unit } from '../model.ts'
import { pair, roll } from '../random.ts'
import { issue } from '../registry.ts'
import { RuleError, check, count, hex, id, positive, unit } from '../rules.ts'
import {
  armorProtection, armorTargets, barrageGuns, checkBarrage, checkForce, components, heavyAssault, reserveDefenders, type ArmorLoss,
} from '../rules/combat.ts'
import { retreatTogether } from '../rules/command.ts'
import { fortLevel, generalEngineer } from '../rules/engineering.ts'
import { canBombard, layforcePassage } from '../rules/fleet.ts'
import { formation } from '../rules/forces.ts'
import { knownUnit } from '../rules/recon.ts'
import { cost, type Step } from '../rules/movement.ts'
import { ammoCost, availableStock, canFuelMove, supplyIndex, type SupplyIndex } from '../rules/supply.ts'
import { attachedTrucks, firstLine, truckLoss } from '../rules/transport.ts'
import { counterBlocks, counterProfile } from '../setup/oa.ts'
import { lose } from '../units.ts'
import { boardIndex, isCombat, occupied, recordOccupation, routeSteps, zocs } from '../world/board.ts'
import { adjacent, cell, distance, edge, isLand, neighbors } from '../world/map.ts'
import { retreatPaths } from '../world/paths.ts'
import { resolveWear } from './breakdown.ts'
import { mineLoss, retreatRoute } from './movement.ts'
import { play, type PlayPack } from './types.ts'

const kinds = ['infantry', 'gun', 'armor'] as const
type Kind = typeof kinds[number]
type Dice = [number, number]
type Report =
  | { action: 'barrage', side: Side, hex: string, dice: Dice, actual: number, pinned: boolean, loss: number }
  | { action: 'antiArmor', side: Side, hex: string, dice: Dice, damage: number, types: string[] }
  | { action: 'assault', side: Side, hex: string, attacker: Dice, defender: Dice, probe: boolean,
      types: string[], result: null | { differential: number, attackLoss: number, defenseLoss: number, retreat: number, engaged: boolean } }
type Policy = { submitted: Side[], priorities: Partial<Record<Side, string[]>>, stand: string[], order: Record<string, number> }
declare module '../model.ts' {
  interface World {
    combatReports?: Report[]
    combatOrders?: Policy
  }
}

const choice = z.strictObject({
  unit: id, target: hex, anti: count.default(0), close: count.default(0),
  guns: count.default(0), reassign: count.default(0), models: components.optional(),
  gunModels: z.array(id).min(1).max(6).optional().describe('One auxiliary anti-tank model per point firing'),
})
type Choice = z.output<typeof choice>
const plan = z.strictObject({
  assignments: z.array(choice).max(12000), priorities: z.array(id).max(2000).default([]),
  stand: z.array(hex).max(2000).default([]),
})
const fire = z.strictObject({
  target: z.union([
    z.strictObject({ hex, kind: z.enum(kinds), number: positive }),
    z.strictObject({ hex, known: id, group: z.enum(['gun', 'armor']).optional() }),
    z.strictObject({ hex, facility: z.enum(['fort', 'road', 'rail', 'air', 'boat', 'dump', 'repair']) }),
  ]),
  guns: z.array(barrageGuns).max(2000).default([]),
  ships: z.array(id).max(100).default([]),
})
const armorChoice = z.strictObject({
  target: hex, losses: z.array(z.strictObject({
    unit: id, model: id.optional(), role: z.enum(['anti', 'close', 'retreated', 'guns']), toe: positive,
  })).max(4000),
})

const book = (s: Game) => s.registers.combat
const policy = (s: Game): Policy => s.world!.combatOrders ??= { submitted: [], priorities: {}, stand: [], order: {} }
const report = (s: Game, r: Report) => (s.world!.combatReports ??= []).push(r)
const unique = <T>(list: T[]) => [...new Set(list)]
const live = (s: Game, u: Unit) => u.status === 'active' && !!(u.toe || s.registers.forces.guns[u.id]?.quantity) && isLand(u.hex) &&
  !['truck', 'sgsu', 'raider', 'recovery'].includes(u.kind) && u.id !== s.registers.recon.escort?.sas
const present = (s: Game, at: string, side: Side) => occupied(s, at, side)
  .filter(u => live(s, u) && !!book(s).profiles[u.id])

/** Refresh OA ratings after battle or a change of motorisation. Positions
 * return to forward at the next segment, independently of these ratings. */
function refresh(s: Game, position = false) {
  for (const u of rosterValues(s.units)) {
    if (!live(s, u)) continue
    const p = counterProfile(s, u)
    if (!p) continue
    book(s).profiles[u.id] = p
    if (position) book(s).positions[u.id] = 'front'
  }
}

function terrain(at: string) {
  const t = cell(at).terrain
  return t === 'marsh' ? 'salt' : t === 'rough' || t === 'mountain' || t === 'vegetation' || t === 'city' ? t : 'clear'
}

// §§14.34, 15.33–36. The direction is always from the attacking unit to
// the non-phasing hex, including when determining whether it can be fired on.
function approach(s: Game, from: string, to: string) {
  check(isLand(from) && isLand(to) && adjacent(from, to), '§15.24 Expected adjacent land hexes')
  const { features, up } = edge(from, to)
  const routes = routeSteps(s, from, to)
  check(routes.length, '§15.24 Impassable assault approach')
  const road = routes.some(x => x.via === 'road'), track = routes.some(x => x.via === 'track')
  const slope = features.includes('slope'), escarpment = features.includes('escarpment')
  const ridge = features.includes('ridge'), upEscarpment = escarpment && up === to
  const saltMarsh = terrain(from) === 'salt' || terrain(to) === 'salt'
  const noAntiFire = upEscarpment || (escarpment && !track) || (ridge || slope && up !== to) && !(track || road)
  let negative = 0
  if (features.includes('wadi')) negative--
  if (features.includes('major-river')) negative -= 6
  if (features.includes('minor-river')) negative -= 2
  if (ridge) negative -= 2
  if (up === to) negative -= escarpment ? 3 : slope ? 2 : 0
  const positive = (slope || escarpment) && up === from ? 1 : 0
  const anti = ridge || escarpment ? 2 : slope ? 1 : 0
  return { upEscarpment, saltMarsh, noAntiFire, negative, positive, anti }
}

/** Public target classes (R-182, R-188). The array of IDs behind a class is
 * never exposed to the firing side. The ordinal stays fixed through fire. */
type Target = { unit: string, group?: 'armor' | 'gun' } | { dummy: string }
function targetKey(t: Target) {
  return 'unit' in t ? JSON.stringify([t.unit, t.group ?? '']) : '#' + t.dummy
}
function targets(s: Game, actor: Side, at: string, board?: ReturnType<typeof boardIndex>) {
  const enemy = other(actor)
  const lists: Record<Kind, Target[]> = { infantry: [], gun: [], armor: [] }
  const troops = (board ? board.occupied(at, enemy) : occupied(s, at, enemy)).filter(u => (live(s, u) && book(s).profiles[u.id]) ||
    (u.kind === 'recovery' && u.toe)).sort((a, b) => a.id < b.id ? -1 : Number(a.id > b.id))
  for (const u of troops) {
    if (u.kind === 'recovery') {
      lists.armor.push({ unit: u.id })
      continue
    }
    const p = book(s).profiles[u.id]
    if (u.kind === 'hq' && !p.augmented && (p.parenthesized || !(p.attack || p.defense || p.antiArmor || p.barrage || p.augmented))) continue
    const pieces = u.kind === 'gun' ? counterBlocks(s, u) : []
    if (pieces.some(m => m.protection) && pieces.some(m => !m.protection)) {
      // §3.22 A battery has one target per protection class.
      lists.armor.push({ unit: u.id, group: 'armor' })
      lists.gun.push({ unit: u.id, group: 'gun' })
    } else {
      const type = u.kind === 'armor' || p.protection && !p.halftrack ? 'armor'
        : u.kind === 'gun' || p.barrage || u.kind === 'hq' && p.augmented ? 'gun' : 'infantry'
      lists[type].push({ unit: u.id })
    }
  }
  if (s.registers.recon.dummies[at]?.side === enemy) lists.armor.push({ dummy: at })
  const ranks = s.world?.combatOrders?.order
  if (ranks) {
    const rank = (t: Target) => ranks[targetKey(t)] ?? 0
    for (const k of kinds) lists[k].sort((a, b) => rank(a) - rank(b))
  }
  return lists
}

// One secret permutation per group, made on entry, never during observation.
// Rejection sampling avoids bias for classes of arbitrary size.
function numberTargets(s: Game) {
  const order = policy(s).order = {} as Record<string, number>
  const board = boardIndex(s)
  for (const side of sides) for (const { entries } of barrageGroups(s, side, board)) {
    if (entries.length < 2) continue
    const keys = entries.map(targetKey)
    for (let i = keys.length; i > 1; i--) {
      let range = 1
      while (range < i) range *= 6
      let n: number
      do {
        n = 0
        for (let place = 1; place < range; place *= 6) n += place * (roll(s) - 1)
      } while (n >= range - range % i)
      const selected = n % i
      ;[keys[selected], keys[i - 1]] = [keys[i - 1], keys[selected]]
    }
    keys.forEach((key, i) => { order[key] = i })
  }
}

export function barrageTargets(s: Game, actor: Side): { hex: string, kind: Kind, count: number }[] {
  if (s.phase !== 'barragePlan') return []
  return barrageGroups(s, actor, boardIndex(s)).map(({ hex, kind, entries }) => ({ hex, kind, count: entries.length }))
}

// Use one index for every potential gun and naval target. The public list
// contains counts only, in the same hex and class order as the private rolls.
function barrageGroups(s: Game, actor: Side, board: ReturnType<typeof boardIndex>) {
  const reachable = new Set<string>()
  for (const u of rosterValues(s.units)) {
    if (u.side !== actor || !live(s, u) || !book(s).profiles[u.id]?.barrage || u.reserve || u.airPinned || u.pinned) continue
    for (const at of neighbors(u.hex)) if (isLand(at)) reachable.add(at)
  }
  for (const key of actor === 'cw' ? Object.keys(s.registers.fleet.ships) : ['San Giorgio']) {
    const from = key === 'San Giorgio' ? 'C4807' : s.registers.fleet.ships[key].hex
    if (!isLand(from)) continue
    for (const at of [from, ...neighbors(from)]) if (isLand(at) && canBombard(s, key, at)) reachable.add(at)
  }
  return [...reachable].sort().flatMap(at => {
    const list = targets(s, actor, at, board)
    return kinds.filter(k => list[k].length).map(kind => ({ hex: at, kind, entries: list[kind] }))
  })
}

function barrageOrder(s: Game, actor: Side, d: z.output<typeof fire>) {
  const at = d.target.hex
  check(isLand(at), '§12.31 Invalid land target')
  for (const g of d.guns) {
    const u = unit(s, g.unit, actor)
    check(live(s, u) && adjacent(u.hex, at), '§12.31 Gun must be adjacent to its target')
  }
  const ships = d.ships.map(ship => {
    check((ship === 'San Giorgio') === (actor === 'axis') && canBombard(s, ship, at), '§30.2 No naval support at this hex')
    return { ship, adjacent: adjacent(ship === 'San Giorgio' ? 'C4807' : s.registers.fleet.ships[ship].hex, at) }
  })
  const t = d.target
  let target: object
  if ('kind' in t) {
    target = targets(s, actor, at)[t.kind][t.number - 1]
    check(target, '§12.24 No such numbered barrage target')
  } else if ('known' in t) {
    const decoy = s.registers.recon.dummies[at]
    const fake = decoy?.side === other(actor) && decoy.identified && decoy.claim?.designation === t.known
    const known = knownUnit(s, actor, t.known) ? kinds.flatMap(k => targets(s, actor, at)[k])
      .find(x => 'unit' in x && x.unit === t.known && (!t.group || x.group === t.group)) : undefined
    check(fake || known, '§12.23 No prior identification at this location')
    target = fake ? { dummy: at } : known!
  } else if (t.facility === 'dump') {
    const depot = Object.values(s.depots).find(d => d.side !== actor && d.hex === at)
    check(depot, '§12.54 No enemy supply target')
    target = { ...t, depot: depot.id }
  } else target = t
  return { id: 'fire-' + (book(s).barrages.length + 1), guns: d.guns, ships, target }
}

const barrage = play('combat.barragePlan', 'barragePlan', 'both', '12.1–3, 30.2', fire,
  (s, actor, d) => issue(s, 'combat.barragePlan', actor, barrageOrder(s, actor, d)), undefined,
  (s, actor, d) => checkBarrage(s, actor, barrageOrder(s, actor, d)))

function resolveBarrage(s: Game) {
  for (const p of book(s).barrages) {
    if (p.result) continue
    const dice = pair(s)
    const trucks = s.logistics && !('facility' in p.target) && occupied(s, p.at, other(p.side)).some(u => u.kind === 'truck')
    issue(s, 'combat.barrage', 'referee', {
      id: p.id, dice, terrain: terrain(p.at), ...(trucks ? { trucks: pair(s) } : {}),
    })
    const hit = book(s).barrages.find(x => x.id === p.id)!.result!
    report(s, { action: 'barrage', side: p.side, hex: p.at, dice, actual: p.actual, pinned: hit.pin, loss: hit.loss })
  }
}

function pathCost(s: Game, u: Unit, steps: Step[]) {
  let from = u.hex, cp = 0, bp = 0, sandCp = 0
  for (const step of steps) {
    const rate = cost(s, u, from, step)
    cp += rate.cp
    bp += rate.bp
    sandCp += rate.sandCp
    from = step.to
  }
  return { to: from, route: steps, hexes: steps.length, cp, bp, sandCp }
}

function mines(s: Game, moved: Unit[], steps: Step[]) {
  for (const u of moved) for (const step of steps) recordOccupation(s, step.to, u.side, isCombat(s, u))
  for (const step of steps) for (const u of moved) {
    if (u.status !== 'active') continue
    const losses = mineLoss(s, u, step, false)
    if (losses > 0) {
      if (u.kind === 'truck') truckLoss(s, u, losses, step.to, true)
      lose(u, losses)
    }
  }
}

export const retreat = play('combat.retreat', 'retreat', 'opponent', '13', z.strictObject({
  unit: id, stack: z.array(id).max(2000).default([]), path: z.array(hex).min(1).max(1000),
}), (s, actor, d) => {
  const u = unit(s, d.unit, actor), from = u.hex, enemy = other(actor)
  const selected = [u, ...d.stack.map(k => unit(s, k, actor))]
  check(new Set(selected).size === selected.length, '§13.2 Duplicate counter in retreat')
  const moving = unique(selected.flatMap(v => [v, ...formation(s, v)]))
  check(moving.every(v => v.hex === from && v.side === actor), '§13.2 Retreat one stack at a time')
  check(!moving.some(v => v.kind === 'recovery') || moving.some(v => isCombat(s, v)),
    '§22.6 A recovery squadron must retreat with combat units')
  const route = retreatRoute(s, moving, d.path, false)
  const adjacentEnemy = neighbors(from).some(at => occupied(s, at, enemy).some(v => isCombat(s, v)))
  const fromZoc = zocs(s, from, enemy).length > 0
  const intoZoc = zocs(s, d.path.at(-1)!, enemy).length > 0 && !occupied(s, d.path.at(-1)!, actor).some(v => isCombat(s, v))
  retreatTogether(s, moving, route, () => {
    for (const v of moving)
      issue(s, 'combat.retreat', actor, { unit: v.id, ...pathCost(s, v, route), adjacent: adjacentEnemy, fromZoc, intoZoc })
  })
  mines(s, moving, route)
  resolveWear(s)
})

function assignmentFor(s: Game, actor: Side) {
  const board = boardIndex(s)
  const hostile = (at: string) => board.occupied(at, other(actor)).some(u => live(s, u) && book(s).profiles[u.id])
  return (f: Choice) => {
    const u = unit(s, f.unit, actor)
    check(live(s, u) && book(s).profiles[u.id], '§11 No available combat unit')
    if (actor !== s.phasing) {
      check(u.hex === f.target && neighbors(u.hex).some(hostile),
        '§14.12 Defense requires an adjacent enemy')
      return f
    }
    check(hostile(f.target), '§11 No combat target in this hex')
    const { upEscarpment, saltMarsh, noAntiFire } = approach(s, u.hex, f.target)
    return { ...f, upEscarpment, saltMarsh, noAntiFire }
  }
}

function assign(s: Game, actor: Side, entries: Choice[], dryRun = false) {
  const assignments = entries.map(assignmentFor(s, actor))
  if (dryRun) checkForce(s, actor, { assignments })
  else issue(s, 'combat.force', actor, { assignments })
}

// §8.53 A fast approach precluding reaction must admit a legal commitment.
// The gun's position has yet to be declared. Give it the most permissive
// position during the check, without writing plans, firing or spending CP.
export function checkDeclaredAssault(s: Game, u: Unit, target: string) {
  const b = book(s)
  const draft = { ...s, registers: { ...s.registers, combat: { ...b,
    positions: { ...b.positions, [u.id]: 'front' as const },
    profiles: { ...b.profiles, [u.id]: counterProfile(s, u) },
  } } }
  assign(draft, u.side, [{ unit: u.id, target, close: 1, anti: 0, guns: 0, reassign: 0 }], true)
}

function select(s: Game, actor: Side, d: z.output<typeof plan>) {
  for (const key of d.priorities) unit(s, key, actor)
  check(!d.stand.length || actor !== s.phasing && d.stand.every(at => present(s, at, actor).length),
    '§15.82 Only a defender can order its stack to stand')
  assign(s, actor, d.assignments)
  const p = policy(s)
  if (!p.submitted.includes(actor)) p.submitted.push(actor)
  p.priorities[actor] = d.priorities
  if (actor !== s.phasing) p.stand = d.stand
}

// A compulsory attack may lack water, ammunition, movement capacity or a
// legal approach. Validate the exact same orders as an agent on a copy.
// A failed trial spends nothing and never advances the match's dice stream.
function attempt(s: Game, run: (draft: Game) => void) {
  const draft = copyGame(s)
  try { run(draft) } catch (error) {
    if (error instanceof RuleError) return false
    throw error
  }
  Object.assign(s, draft)
  return true
}

function choices(s: Game, actor: Side): Choice[] {
  return book(s).forces.filter(f => f.side === actor).map(({ unit, target, anti, close, guns, reassign, models }) =>
    ({ unit, target, anti, close, guns, reassign, ...(models ? { models } : {}) }))
}

function alreadyAssigned(list: Choice[], u: Unit) {
  return list.reduce((n, f) => n + (f.unit === u.id ? f.anti + f.close : 0), 0)
}

function defaultChoice(s: Game, u: Unit, target: string, prior: Choice[], stock: SupplyIndex): Choice | undefined {
  if (!live(s, u) || u.pinned || u.cohesion <= -26 || book(s).retreated.includes(u.id) ||
      book(s).positions[u.id] === 'back' || prior.some(f => f.unit === u.id && f.target === target)) return
  const p = book(s).profiles[u.id], attack = u.side === s.phasing
  if (!p || (attack && (!p.attack || u.airPinned || u.reserve || !adjacent(u.hex, target)))) return
  const close = attack || p.defense || !(p.antiArmor || p.augmented)
  const uncommitted = u.toe - alreadyAssigned(prior, u)
  let n = uncommitted
  if (s.logistics) {
    const price = ammoCost(s, u, close ? 'assault' : 'antiArmor', 1, heavyAssault(p))
    if (price) n = Math.min(n, Math.floor(availableStock(s, u, 'ammo', undefined, stock) / price))
  }
  const guns = p.augmented && !u.airPinned ? s.registers.forces.guns[u.id]?.quantity ?? 0 : 0
  if (n <= 0 && !guns) return
  return { unit: u.id, target, anti: close || !p.antiArmor ? 0 : n, close: close ? n : 0, guns, reassign: 0 }
}

function fits(s: Game, actor: Side, entries: Choice[]) {
  try { assign(s, actor, entries, true); return true } catch (error) {
    if (error instanceof RuleError) return false
    throw error
  }
}

function alternatives(extra: Choice) {
  // Try an intact unit before an ammunition-limited contribution. Never
  // shrink an agent's explicit allocation to make an automatic one fit.
  const versions = [extra]
  if (extra.guns && (extra.close || extra.anti)) versions.push({ ...extra, guns: 0 })
  if (extra.close > 1) {
    const half = Math.ceil(extra.close / 2)
    if (half > 1) versions.push({ ...extra, close: half, guns: 0 })
    versions.push({ ...extra, close: 1, guns: 0 })
  } else if (extra.anti > 1) versions.push({ ...extra, anti: 1, guns: 0 })
  return versions
}

function tryCommit(s: Game, actor: Side, current: Choice[], extra: Choice) {
  for (const f of alternatives(extra)) {
    if (!fits(s, actor, [...current, f])) continue
    current.push(f)
    return true
  }
  return false
}

function assignCompulsory(s: Game) {
  const actor = s.phasing!, enemy = other(actor)
  const list = choices(s, actor), prior = list.length
  const holds = Object.entries(s.registers.movement.hold)
  const stock = prior || holds.length ? supplyIndex(s) : undefined
  for (const [at, h] of holds) {
    if (!isLand(at) || !present(s, at, enemy).length) continue
    const needed = h.units.filter(k => s.units[k]?.status === 'active' && !s.units[k].pinned)
    if (!needed.length) continue
    const promised = h.assault ?? []
    // A fast approach that prevented a reaction binds that counter.
    for (const key of promised) {
      if (list.some(f => f.target === at && f.unit === key && f.close)) continue
      const f = defaultChoice(s, s.units[key], at, list, stock)
      if (f) tryCommit(s, actor, list, f)
    }
    if (list.some(f => f.target === at && f.close)) continue
    const candidates = neighbors(at).flatMap(h => present(s, h, actor))
      .map(u => defaultChoice(s, u, at, list, stock)).filter(f => !!f)
    const power = (f: Choice) => f.close * book(s).profiles[f.unit].attack
    candidates.sort((a, b) => Number(needed.includes(b.unit)) - Number(needed.includes(a.unit)) || power(b) - power(a))
    for (const f of candidates) if (tryCommit(s, actor, list, f)) break
    // No eligible attack leaves the obligation to movement's §10.36 withdrawal.
  }
  if (list.length > prior) assign(s, actor, list)
  const defense = choices(s, enemy)
  const submitted = policy(s).submitted.includes(enemy)
  const defending: Choice[] = []
  for (const at of unique(list.map(f => f.target))) {
    for (const u of present(s, at, enemy)) {
      if (submitted && !book(s).profiles[u.id].halftrack) continue
      const f = defaultChoice(s, u, at, defense, stock)
      if (f && (f.close || f.anti || f.guns)) defending.push(f)
    }
  }
  if (!defending.length) return
  if (fits(s, enemy, [...defense, ...defending])) return assign(s, enemy, [...defense, ...defending])
  // Supply the strongest defenders first. Preserve the exact prefix of
  // successful choices while trying smaller contributions on shortfalls.
  defending.sort((a, b) => book(s).profiles[b.unit].defense - book(s).profiles[a.unit].defense)
  const prepare = assignmentFor(s, enemy)
  const reserve = reserveDefenders(s, enemy, defense.map(prepare), defending)
  for (const extra of defending) {
    for (const f of alternatives(extra)) {
      try { reserve(prepare(f)) } catch (error) {
        if (error instanceof RuleError) continue
        throw error
      }
      defense.push(f)
      break
    }
  }
  assign(s, enemy, defense)
}

function parts(s: Game, target: string, side: Side) {
  return book(s).forces.filter(f => f.side === side && f.target === target && s.units[f.unit].status === 'active')
}

function rollArmor(s: Game) {
  const b = book(s)
  for (const target of b.antiTargets) {
    if (b.damage.some(h => h.target === target)) continue
    const a = parts(s, target, s.phasing!).filter(f => f.anti || f.guns)
    const v = parts(s, target, other(s.phasing!)).filter(f => f.anti || f.guns)
    const edge = Math.max(0, ...a.map(f => approach(s, s.units[f.unit].hex, target).anti))
    const attacker = a.length ? pair(s) : undefined, defender = v.length ? pair(s) : undefined
    issue(s, 'combat.antiArmor', 'referee', { target, terrain: terrain(target), edge, attacker, defender })
    for (const side of sides) {
      const dice = side === s.phasing ? attacker : defender
      if (!dice) continue
      const types = unique(parts(s, target, side).flatMap(f => {
        const u = s.units[f.unit], profile = book(s).profiles[f.unit]
        if (profile.halftrack) return u.motorized ? ['halftrack'] : []
        return counterBlocks(s, u).filter(b => b.protection && (!f.models ||
          f.models.some(m => m.model === b.model && (m.close || m.anti)))).map(b => b.type === 'recce' ? 'recce' : b.model)
      }))
      const damage = b.damage.find(h => h.target === target && h.victim !== side)!.points
      report(s, { action: 'antiArmor', side, hex: target, dice, types, damage })
    }
  }
}

function absorbArmor(s: Game) {
  const b = book(s)
  for (const h of b.damage) {
    if (h.losses !== null) continue
    const pool = armorTargets(s, h.target, h.victim)
    const half = (l: ArmorLoss) => l.role !== 'guns' && b.profiles[l.unit].halftrack
    const multiplier = pool.every(half) ? 2 : 1
    const protection = (l: ArmorLoss) => multiplier * armorProtection(s, l)
    const used = b.damage.filter(x => x.victim === h.victim).flatMap(x => x.losses ?? [])
    let halfLeft = 2 - used.filter(half).reduce((n, l) => n + l.toe, 0)
    // Minimize TOE loss, preserving close-assault strength on ties.
    pool.sort((a, b) => protection(b) - protection(a) || Number(a.role === 'close') - Number(b.role === 'close'))
    let left = h.points
    const losses: ArmorLoss[] = []
    for (const l of pool) {
      if (left <= 0) break
      const toe = Math.min(l.toe, Math.ceil(left / protection(l)), half(l) ? halfLeft : Infinity)
      if (!toe) continue
      if (half(l)) halfLeft -= toe
      left -= protection(l) * toe
      losses.push({ ...l, toe })
    }
    issue(s, 'combat.armorLoss', h.victim, { target: h.target, losses })
  }
}

const fallbackOrder = z.strictObject({
  path: z.array(hex).max(12).optional(), layforce: id.optional(),
})

/** The roll is already recorded before the defender sees the result. */
export function fallbackWindow(s: Game): Side | null {
  const p = s.phase === 'assault' && book(s).pending
  return p && p.retreat && !p.captureRest && !p.engaged && s.phasing ? other(s.phasing) : null
}

export function resolveFallback(s: Game, d: z.output<typeof fallbackOrder> = {}) {
  const p = book(s).pending!
  const actor = s.phasing!, side = other(actor), at = p.target
  const defending = occupied(s, at, side)
  const priority = (side: Side, units: string[]) => (policy(s).priorities[side] ?? []).filter(k => units.includes(k))
  const sources = unique(p.attack.units.map(k => s.units[k].hex))
  const attacker = priority(actor, sources.flatMap(h => present(s, h, actor).map(u => u.id)))
  const defender = priority(side, present(s, at, side).map(u => u.id))
  if (d.layforce) {
    const u = unit(s, d.layforce, 'cw')
    check(side === 'cw' && u.hex === at, '§27.77 Layforce must defend this hex')
    layforcePassage(s, u)
  }
  const own = { attacker, defender, ...(d.layforce ? { layforce: d.layforce } : {}) }
  if (!p.retreat) {
    issue(s, 'combat.resolve', 'referee', own)
    return
  }
  const stand = () => issue(s, 'combat.resolve', 'referee', { ...own, fallback: 'stand', majorCity: terrain(at) === 'city' })
  if (d.path?.length === 0 || !d.path && (policy(s).stand.includes(at) || terrain(at) === 'city')) return stand()
  const moving = defending.filter(u => u.id !== d.layforce && !firstLine(s, u))
  if (!moving.length || moving.some(u => !u.cpa || u.kind === 'recovery' && !moving.some(v => isCombat(s, v)))) {
    check(!d.path, '§15.82 No mobile stack for this retreat')
    return stand()
  }
  const goals = unique([
    ...Object.values(s.depots).filter(d => d.side === side && d.kind !== 'dummy' && isLand(d.hex)).map(d => d.hex),
    ...Object.keys(s.registers.engineering.sites).filter(h => s.registers.engineering.sites[h].city &&
      isLand(h) && s.world!.control[h] === side),
  ])
  const nearest = (to: string) => goals.length ? Math.min(...goals.map(h => distance(h, to))) : 0
  const options = retreatPaths(s, side, at, p.retreat, moving).flatMap(r => {
    const to = r.path.at(-1)!, city = terrain(to) === 'city'
    const far = Math.min(...sources.map(h => distance(h, to)))
    if (!city && (far < r.path.length || distance(at, to) < r.path.length)) return []
    if (r.path.some(h => occupied(s, h, actor).length)) return []
    if (moving.some(u => u.kind === 'recovery') && r.path.some(h => zocs(s, h, actor).length)) return []
    return [{ ...r, to, city, credit: city ? p.retreat : r.path.length, near: nearest(to) }]
  })
  options.sort((a, b) => b.credit - a.credit || a.cost - b.cost || a.near - b.near)
  for (const r of options) {
    if (d.path && (r.path.length !== d.path.length || r.path.some((h,i) => d.path![i] !== h))) continue
    if (!moving.length || moving.some(u => !canFuelMove(s, u, pathCost(s, u, r.steps).cp))) continue
    const fallback = pathCost(s, moving[0], r.steps)
    const ok = attempt(s, draft => {
      issue(draft, 'combat.resolve', 'referee', { ...own, fallback, majorCity: r.city })
      const moved = moving.map(u => draft.units[u.id]).filter(u => u.status === 'active' && u.hex === r.to)
      mines(draft, moved, r.steps)
      resolveWear(draft)
    })
    if (ok) return
  }
  check(!d.path, '§15.82 Illegal mandatory retreat route')
  stand()
}

export function closeAssault(s: Game, target: string, automatic = false) {
  const actor = s.phasing!, b = book(s)
  check(b.assaultTargets.includes(target), '§15.23 No such outstanding assault')
  const attackers = parts(s, target, actor).filter(f => f.close).map(f => s.units[f.unit])
  const defenders = parts(s, target, other(actor)).filter(f => f.close).map(f => s.units[f.unit])
  const features = attackers.map(u => approach(s, u.hex, target))
  const shift = Math.min(0, ...features.map(x => x.negative)) + Math.max(0, ...features.map(x => x.positive))
  const assist = fortLevel(s, target) && terrain(target) !== 'city'
    ? attackers.flatMap(a => [a, ...formation(s, a)]).find(u => !u.pinned && !u.airPinned &&
      ['battalion', 'hq'].includes(generalEngineer(s, u) ?? '')) : undefined
  // §§15.61, 15.75. Establish both morale ratings before either side
  // rolls for losses on the adjusted column. The phasing side rolls first.
  const attackMorale = pair(s), defenseMorale = pair(s)
  const attacker = { morale: attackMorale, dice: pair(s) }
  const defender = { morale: defenseMorale, dice: pair(s) }
  issue(s, 'combat.assault', actor, {
    target, attacker, defender, terrain: terrain(target), edge: shift, ...(assist ? { engineer: assist.id } : {}),
  })
  const p = b.pending
  report(s, { action: 'assault', side: actor, hex: target, attacker: attacker.dice, defender: defender.dice,
    types: unique([...attackers, ...defenders].map(u => u.kind)), probe: b.probes.includes(target),
    result: p ? { differential: p.adjusted, attackLoss: p.attackerLoss,
      defenseLoss: p.defenderLoss, retreat: p.retreat, engaged: p.engaged } : null,
  })
  if (p && (automatic || !fallbackWindow(s))) resolveFallback(s)
}

export const combat: PlayPack = {
  plays: [
    play('combat.position', 'position', 'both', '11, 12.1',
      z.strictObject({ unit: id, position: z.enum(['front', 'back']) }), (s, actor, d) => {
        const u = unit(s, d.unit, actor)
        check(live(s, u), '§12 Invalid gun position')
        issue(s, 'combat.position', actor, d)
      }),
    barrage,
    retreat,
    play('combat.force', 'forcePlan', 'both', '14.1–2, 15.1–2', plan, select),
    play('combat.armorLoss', 'antiArmor', 'both', '14.4', armorChoice,
      (s, actor, d) => issue(s, 'combat.armorLoss', actor, d),
      (s, actor) => book(s).damage.some(h => h.victim === actor && h.losses === null)),
    play('combat.assault', 'assault', 'active', '15, 17', z.strictObject({ target: hex }),
      (s, _, d) => closeAssault(s, d.target), s => !book(s).pending && book(s).assaultTargets.length > 0),
    play('combat.fallback', 'assault', 'opponent', '15.82, 27.77', fallbackOrder,
      (s, _, d) => resolveFallback(s, d), (s, actor) => fallbackWindow(s) === actor),
  ],
  enter(s) {
    if (!s.world) return
    switch (s.phase) {
      case 'position':
        s.world.combatOrders = { submitted: [], priorities: {}, stand: [], order: {} }
        s.world.combatReports = []
        refresh(s, true)
        break
      case 'barragePlan': numberTargets(s); break
      case 'barrage': resolveBarrage(s); break
      case 'forcePlan': refresh(s); break
      case 'antiArmor': rollArmor(s); break
      case 'assault': refresh(s); break
    }
  },
  auto(s) {
    if (!s.world) return
    switch (s.phase) {
      case 'barrage': resolveBarrage(s); break
      case 'forcePlan': assignCompulsory(s); break
      case 'antiArmor': rollArmor(s); absorbArmor(s); break
      case 'assault':
        if (book(s).pending) resolveFallback(s)
        while (book(s).assaultTargets.length) closeAssault(s, book(s).assaultTargets[0], true)
        break
    }
  },
}
