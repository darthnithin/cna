import { editUnits, rosterValues } from '../rosters.ts'
import { z } from 'zod'
import { gunLots } from '../auxiliary.ts'
import { emptyStock, other, phases, sides, supplies, type Game, type Side, type Stock, type Unit } from '../model.ts'
import { check, die, hex, id, order, positive, unit, weatherAt, type RulePack } from '../rules.ts'
import { counterBlocks } from '../setup/oa.ts'
import { lose, makeUnit, spend } from '../units.ts'
import { isCombat, stackLimit, stackValue } from '../world/board.ts'
import { isLand } from '../world/map.ts'
import { replacementStack } from './breakdown.ts'
import { airSite } from './engineering.ts'
import { forfeit, isReplacement, loseGuns, receiveRepaired, repatriate } from './forces.ts'
import { advanceTransit, checkStack, cost, distance, fighters, routeStepSchema, satisfy } from './movement.ts'
import { addDepot, assertCapacity, availableStock, captureAt, convertCaptured, dumpRoom, siteAt, unlimitedBase } from './supply.ts'
import { attachedTrucks, carryPeople, convoyProfile, firstLine, forfeitCargo, requireSeats, truckLoss, truckType } from './transport.ts'

// 'side' always denotes the original army. Its opponent controls intake and detention.
export type Party = {
  id: string, side: Side, origin: string, italian: boolean, points: number, hex: string,
  state: 'intake' | 'held' | 'escaped', cp: number, watered: boolean, moved: boolean,
  freshEscape: boolean, present: string[],
}
type Prisoners = {
  parties: Record<string, Party>
  guards: Record<string, { origin: string | null }>
  camps: Record<string, Side>
  meals: Record<Side, Record<string, number>>
  assessed: string | null
  benghazi: boolean
  guardSerial: Record<Side, number>
}
declare module '../model.ts' {
  interface Registers { prisoners: Prisoners }
  interface World {
    prisonerTransfers?: {
      turn: number, stage: number, hex: string, kind: 'escape' | 'recapture', side: Side, points: number,
    }[]
  }
}

const live = phases.filter(p => !['setup', 'victory', 'finished'].includes(p))
const voluntary = live.filter(p => !['barragePlan', 'barrage', 'retreat', 'forcePlan', 'antiArmor', 'assault'].includes(p))
export { live as prisonerPhases, voluntary as surrenderPhases }
const state = (s: Game) => s.registers.prisoners
const parties = (s: Game) => Object.values(state(s).parties)
const here = (s: Game, side: Side, at: string) =>
  rosterValues(s.units).filter(u => u.status === 'active' && u.side === side && u.hex === at &&
    !(s.world ? u.kind === 'raider' : s.registers.recon.raiders[u.id]?.hidden) && u.id !== s.registers.recon.escort?.sas)
const guardCount = (s: Game, side: Side, at: string) => here(s, side, at).filter(u => state(s).guards[u.id]).length
const held = (s: Game, captor: Side, at: string) =>
  parties(s).filter(g => g.hex === at && g.side !== captor && g.state === 'held')
const total = (groups: Party[]) => groups.reduce((n, g) => n + g.points, 0)
const normalize = (at: string) => at.toUpperCase().replaceAll(' ', '')
const egypt = ['CAIRO', 'ALEXANDRIA', 'E3613', 'E3714', 'E1730', 'E1829', 'E1830', 'E1930', 'E1931']
// §28.16 calls the western departure box Sirte. §8.81 names it Tripolitania.
const offmap = (at: string) => /^(SIRTE|TRIPOLITANIA|TRIPOLI|TUNIS|GABES)(BOX)?$|^TRANSIT/.test(normalize(at))
export const departure = (captor: Side, at: string) =>
  (captor === 'cw' ? egypt : ['TRIPOLITANIA']).includes(normalize(at))

function nextPartyId(s: Game, controller: Side) {
  const ps = state(s).parties
  const prefix = s.world ? 'pow:' + controller + ':' : 'pow'
  let n = 1
  while (ps[prefix + n]) n++
  return prefix + n
}
function addParty(s: Game, data: Omit<Party, 'id'>): Party {
  const group = { ...data, id: nextPartyId(s, data.state === 'escaped' ? data.side : other(data.side)) }
  state(s).parties[group.id] = group
  return group
}
function intake(s: Game, side: Side, at: string, origin: string, italian: boolean, points: number) {
  if (points && !departure(other(side), at))
    addParty(s, { side, hex: at, origin, italian, points, state: 'intake', cp: 0, watered: false, moved: true,
      freshEscape: false, present: [] })
}
function part(s: Game, g: Party, n: number): Party {
  check(n > 0 && n <= g.points, '§28.11 Insufficient prisoner points')
  if (n === g.points) return g
  g.points -= n
  return addParty(s, { ...g, points: n })
}
function party(s: Game, key: string, side: Side, status: Party['state']): Party {
  const g = state(s).parties[key]
  check(g && g.side === side && g.state === status, '§28 No such ' + status + ' party for this side')
  return g
}
export function rescue(s: Game, g: Party) {
  repatriate(s, g.side, g.points, g.side === 'cw' ? 'E1830' : 'Tripoli', g.italian)
  delete state(s).parties[g.id]
}

function transfer(s: Game, g: Party, kind: 'escape' | 'recapture') {
  if (!s.world) return
  // R-145. A visible serial must not disclose gaps in the other army's roster.
  delete state(s).parties[g.id]
  g.id = nextPartyId(s, kind === 'escape' ? g.side : other(g.side))
  state(s).parties[g.id] = g
  const log = s.world.prisonerTransfers ??= []
  log.push({
    turn: s.turn, stage: s.stage, hex: g.hex, side: g.side, points: g.points, kind,
  })
}
function retake(s: Game, g: Party) {
  transfer(s, g, 'recapture')
  g.state = 'intake'
  g.moved = true
  g.freshEscape = false
  g.present = []
}
function free(s: Game, g: Party) {
  transfer(s, g, 'escape')
  g.state = 'escaped'
  g.freshEscape = true
  g.present = here(s, other(g.side), g.hex).map(u => u.id)
  if (here(s, g.side, g.hex).length) rescue(s, g)
}

// §28.23. Excess points escape even if only a portion of a counter is unguarded.
export function watch(s: Game, captor: Side, at: string, provisioned = 40) {
  const groups = held(s, captor, at)
  const n = total(groups)
  const camp = state(s).camps[at] === captor
  const guards = guardCount(s, captor, at)
  if (camp && (n <= 5 || guards === 0 || provisioned <= 5)) delete state(s).camps[at]
  let capacity = Math.min(provisioned, camp && guards ? 40 : 5 * guards)
  for (const g of groups) {
    const escaped = g.points - capacity
    capacity = Math.max(0, capacity - g.points)
    if (escaped > 0) free(s, part(s, g, escaped))
  }
}
function detain(s: Game, g: Party, camp: boolean) {
  if (departure(other(g.side), g.hex)) {
    delete state(s).parties[g.id]
    return
  }
  g.state = 'held'
  const n = total(held(s, other(g.side), g.hex))
  check(n <= 40, '§28.14 Split intake or use the three-hex transfer before exceeding 40 prisoners')
  if (camp) {
    check(n > 5 && guardCount(s, other(g.side), g.hex), '§28.14 A camp needs over five prisoners and a guard')
    state(s).camps[g.hex] = other(g.side)
  }
}
function watchAll(s: Game) {
  if (!Object.keys(state(s).parties).length) return
  for (const side of sides) {
    const sites = new Set(parties(s).filter(g => g.side !== side && g.state === 'held').map(g => g.hex))
    for (const at of sites) watch(s, side, at)
  }
  // Catch entry by retreat, rail, convoy or landing as well as ordinary movement.
  for (const g of parties(s)) if (g.state === 'escaped') {
    if (here(s, g.side, g.hex).length) rescue(s, g)
    else {
      const present = here(s, other(g.side), g.hex).map(u => u.id)
      if (present.some(key => !g.present.includes(key))) retake(s, g)
      else g.present = present
    }
  }
}

/** Close the §28.12 placement window. Use existing guards, never levy a new TOE point by default. */
export function settleIntake(s: Game, controller?: Side) {
  watchAll(s)
  for (const g of parties(s)) {
    if (g.state !== 'intake' || (controller && g.side === controller)) continue
    if (!s.world) {
      detain(s, g, false)
      continue
    }
    const captor = other(g.side)
    if (departure(captor, g.hex)) {
      delete state(s).parties[g.id]
      continue
    }
    const present = total(held(s, captor, g.hex))
    const n = Math.min(40 - present, g.points)
    const guards = guardCount(s, captor, g.hex)
    if (n > 0 && guards) detain(s, part(s, g, n), present + n > 5)
    if (g.state === 'intake') free(s, g)
  }
  watchAll(s)
}

function meetEscapees(s: Game, actor: Side, at: string) {
  for (const g of parties(s)) {
    if (g.state !== 'escaped' || g.hex !== at) continue
    if (actor === g.side) rescue(s, g)
    else if (!here(s, g.side, at).length) retake(s, g)
  }
}
/** Called when a new unit actually enters the hex, never for a stationary unit. */
export function recapture(s: Game, u: Unit) {
  if (state(s).guards[u.id]) watchAll(s)
  meetEscapees(s, u.side, u.hex)
}

function captorHex(s: Game, victim: Unit, at: string) {
  if (!s.world) return at
  const captor = other(victim.side)
  if (here(s, captor, at).length) return at
  const participants = new Set(s.registers.combat.forces.filter(f => f.side === captor && f.target === at).map(f => f.unit))
  const adjacent = rosterValues(s.units).filter(u => u.side === captor && isCombat(s, u) && distance(u.hex, at) === 1)
  return (adjacent.find(u => participants.has(u.id)) ?? adjacent[0])?.hex ?? at
}

// §§50.16, 51.16, 54.13. Combined cargo is converted once. Only supplies
// that fit a real dump or the loose-stock allowance can be retained.
function capturedStock(s: Game, side: Side, at: string, stock: Stock) {
  if (!s.world || !s.logistics || supplies.every(k => !stock[k]) || offmap(at)) return
  convertCaptured(s, stock)
  let d = Object.values(s.depots).find(dp => dp.hex === at)
  if (!d) {
    const natural = siteAt(s, at) === 'city' || s.air && !!(airSite(s, at) || airSite(s, at, true))
    if (!natural && !stock.stores && !stock.ammo) return
    let n = 1
    while (s.depots['spoils:' + n] || s.registers.fleet.aboard['spoils:' + n]) n++
    d = { id: 'spoils:' + n, hex: at, side, kind: 'dump', stock: emptyStock() }
    addDepot(s, d, natural ? undefined : 'loose')
  }
  if (d.side !== side || d.kind !== 'dump') return
  for (const k of supplies) d.stock[k] += Math.min(stock[k], dumpRoom(s, d, k))
}

// §§17.54, 20.46, R-152. The receiving stack cannot refuse the material or
// march it away immediately. Extend R-189 only by the new captive RP load.
function takeEquipment(s: Game, owner: Side, at: string, kind: 'gun' | 'tank' | 'truck' | 'recce',
  model: string, points: number, italian: boolean) {
  const world = s.world
  const before = world && kind !== 'truck' && isLand(at) ? replacementStack(s, owner, at) : null
  receiveRepaired(s, owner, at, kind, model, points, italian, true)
  if (!world || before === null || replacementStack(s, owner, at) === before) return
  const load = stackValue(s, at, owner)
  if (load <= stackLimit(at)) return
  const allowance = world.stackAllowance ??= {}
  allowance[at] = load
}

/** §§15.86, 17.51, 28.3. Caller applies losses. Already damaged markers stay in §22. */
export function recordCapture(s: Game, victim: Unit, amount: number, at = victim.hex, capturedModel?: string) {
  check(Number.isSafeInteger(amount) && amount >= 0 && amount <= victim.toe, '§15.86 Invalid capture')
  if (!amount || victim.kind === 'sgsu') return // §35.12, E-012
  at = captorHex(s, victim, at)
  // Organic weapons keep the same models after capture. For losses without
  // an explicit model, remove points from the tail as the O/A ledger does.
  const blocks = s.units[victim.id]?.kind === victim.kind ? counterBlocks(s, victim) : []
  if (blocks.length && (victim.kind === 'gun' || victim.kind === 'armor' || victim.kind === 'hq')) {
    let left = amount
    for (const b of blocks.reverse()) {
      if (capturedModel && b.model !== capturedModel) continue
      const n = Math.min(left, b.points)
      if (b.type === 'tank' || b.type === 'artillery' || b.type === 'anti-air' || b.type === 'anti-tank') {
        if (s.air || victim.side !== 'axis' || b.type !== 'anti-air')
          takeEquipment(s, other(victim.side), at, b.type === 'tank' ? 'tank' : 'gun', b.model, n, victim.italian)
      } else if (b.type === 'recce') {
        takeEquipment(s, other(victim.side), at, 'recce', b.model, n * (b.model === 'armoured-car' ? 2 : 1), victim.italian)
      }
      left -= n
      if (!left) return
    }
    check(!left, '§15.86 Captured equipment exceeds the holdings of the selected model')
  }
  const specialty = s.registers.forces.profiles[victim.id]?.specialty
  // §20.3, R-152. Unarmored reconnaissance uses infantry replacements.
  const foot = victim.kind === 'recce' && ['motorcycle', 'camel', 'unarmoredRecce'].includes(specialty ?? '')
  const kind = foot ? 'infantry' : victim.kind === 'armor' ? 'tank' : victim.kind === 'recovery' ? 'truck' : victim.kind
  if (kind === 'tank' || kind === 'gun' || kind === 'truck' || kind === 'recce') {
    if (!s.air && victim.side === 'axis' && specialty === 'antiAir') return // §32.81
    const model = capturedModel ?? (kind === 'truck' ? truckType(s, victim) : s.registers.breakdown.profiles[victim.id]?.model ?? victim.id)
    const n = kind === 'recce' && specialty === 'armoredCar' ? 2 * amount : amount
    takeEquipment(s, other(victim.side), at, kind, model, n, victim.italian)
  } else {
    intake(s, victim.side, at, victim.id, victim.italian, kind === 'hq' ? 1 : amount)
  }
}
export function surrenderUnit(s: Game, victim: Unit, at = victim.hex) {
  check(victim.status === 'active', '§17 Unit already out of play')
  at = captorHex(s, victim, at)
  if (s.world) {
    if (victim.kind === 'truck') addStock(victim.stock, forfeitCargo(s, victim))
    capturedStock(s, other(victim.side), at, victim.stock)
    victim.stock = emptyStock()
  }
  const guns = s.registers.forces.guns[victim.id]
  if (guns?.quantity) {
    for (const { model, points } of gunLots(guns))
      takeEquipment(s, other(victim.side), at, 'gun', model, points, victim.italian)
    loseGuns(s, victim, guns.quantity)
  }
  // §3.36 counts HQ staff even on a zero-TOE frame. Losing the organic
  // weapons alone in combat never captures the staff (§§3.34–35).
  if (victim.kind === 'hq') {
    intake(s, victim.side, at, victim.id, victim.italian, 1)
    if (s.registers.oa?.[victim.id]) recordCapture(s, victim, victim.toe, at)
  } else recordCapture(s, victim, victim.toe, at)
  s.registers.breakdown.depleted = s.registers.breakdown.depleted.filter(k => k !== victim.id)
  victim.toe = 0
  victim.status = 'captured'
}
export function patrolCapture(s: Game, u: Unit, toe: number, holder: Side, at: string) {
  check(holder !== u.side && Number.isSafeInteger(toe) && toe >= 0, '§16.33 Invalid patrol capture')
  intake(s, u.side, at, u.id, u.italian, toe)
}

// §§3.36, 10.29. A zero stack cost does not establish a zero defense rating.
// Use the OA sheet for unregistered ratings and check registered ones.
const combatWindow = phases.slice(phases.indexOf('movement'), phases.indexOf('trucks'))
const isolated = order('prisoners.isolated', combatWindow, 'both', '3.36, 10.11–29', z.strictObject({
  unit: id, captor: id, noCombatRatings: z.literal(true),
  zone: z.strictObject({ stacking: z.number().gt(1), rawDefense: positive.min(10), projectsIntoHex: z.literal(true) }),
}), (s, actor, d) => {
  const victim = unit(s, d.unit, other(actor))
  const u = unit(s, d.captor, actor)
  const p = s.registers.combat.profiles[victim.id]
  check(!s.registers.combat.pending && (victim.kind === 'hq' || (actor === s.phasing &&
    ['engineer', 'sgsu', 'truck', 'recovery', 'other'].includes(victim.kind))),
    '§10.29 Isolated noncombat counter required in the enemy movement/combat phase')
  check(!s.registers.forces.guns[victim.id]?.quantity &&
    (!p || !(p.attack || p.defense || p.barrage || p.antiArmor || p.flak || p.parenthesized || p.parenthesizedAnti)),
    '§3.36 An HQ with parenthesized combat ratings may defend')
  check(!here(s, victim.side, victim.hex).some(v => v !== victim && fighters(v)), '§3.36 Combat escort protects this unit')
  check(fighters(u) && u.cohesion > -26 && availableStock(s, u, 'ammo') > 0 && (distance(u.hex, victim.hex) ?? 1) === 1,
    '§10.1 Requires an adjacent ZOC from a combat unit')
  surrenderUnit(s, victim)
  if (!here(s, victim.side, victim.hex).length) satisfy(s, victim.hex, 'vacated')
}, s => rosterValues(s.units).some(u => u.status === 'active' && (u.kind === 'hq' || !fighters(u) || u.kind === 'other')))

// §§17.55–56. One roll per class, with the selection order deciding which losses to take first.
const destruction = z.strictObject({
  roll: die, selected: z.array(z.strictObject({ unit: id, points: positive, augmentation: z.boolean().default(false) })).min(1),
})
function destroy(s: Game, stack: Unit[], plan: z.infer<typeof destruction>, trucks: boolean) {
  const seen = new Set<string>()
  let selected = 0
  for (const row of plan.selected) {
    const u = stack.find(x => x.id === row.unit)
    const available = row.augmentation ? s.registers.forces.guns[row.unit]?.quantity : u?.toe
    check(u && !seen.has(u.id) && u.cpa > 0 && available && row.points <= available, '§17.55 Select mobile material only, once')
    check(trucks ? !row.augmentation && u.kind === 'truck' && firstLine(s, u) : row.augmentation || ['armor', 'gun'].includes(u.kind),
      '§17.55 Only first-line trucks or mobile tanks and guns qualify')
    seen.add(u.id)
    selected += row.points
  }
  let lost = Math.floor((plan.roll - 1) * selected / (trucks ? 5 : 10))
  for (const row of plan.selected) {
    const u = s.units[row.unit]
    const n = Math.min(row.points, lost)
    if (n && trucks) truckLoss(s, u, n, u.hex, true)
    if (row.augmentation) loseGuns(s, u, n)
    else lose(u, n)
    lost -= n
  }
}
function addStock(target: Stock, delta: Stock) {
  for (const k of supplies) target[k] += delta[k]
}
const hasReplacements = (s: Game, actor: string, at?: string) =>
  Object.values(s.registers.forces.lots).some(l => l.state === 'landed' && l.side === actor && (!at || l.hex === at))
const surrender = order('prisoners.surrender', voluntary, 'both', '17.51–56', z.strictObject({
  hex, recipient: id, adjacentAndPassable: z.literal(true),
  weapons: destruction.optional(), trucks: destruction.optional(), receivingDump: id.optional(),
}), (s, actor, d) => {
  const stack = here(s, actor, d.hex)
  const receiver = unit(s, d.recipient, other(actor))
  check(!s.registers.recon.patrol, '§16 Complete the patrol before surrendering')
  check((stack.length || hasReplacements(s, actor, d.hex)) && !offmap(d.hex) && !offmap(receiver.hex) && (distance(d.hex, receiver.hex) ?? 1) === 1 &&
    (s.world ? isCombat(s, receiver) : fighters(receiver)) && receiver.id !== s.registers.recon.escort?.sas,
    '§17.52 Requires a stack and an adjacent enemy combat unit')
  spend(receiver, 2, false, s.phasing !== null && receiver.side !== s.phasing)
  if (d.weapons) destroy(s, stack, d.weapons, false)
  if (d.trucks) destroy(s, stack, d.trucks, true)
  const goods = emptyStock()
  for (const u of stack) {
    if (u.kind === 'truck') addStock(goods, forfeitCargo(s, u))
    addStock(goods, u.stock)
    u.stock = emptyStock()
    if (u.status === 'active') surrenderUnit(s, u, receiver.hex)
  }
  for (const lot of forfeit(s, actor, d.hex)) {
    if (lot.kind === 'infantry') intake(s, actor, receiver.hex, 'Replacements', lot.italian, lot.quantity)
    else takeEquipment(s, receiver.side, receiver.hex, lot.kind, lot.model, lot.quantity, lot.italian)
  }
  captureAt(s, receiver, d.hex)
  if (d.receivingDump) {
    const dump = s.depots[d.receivingDump]
    check(dump && dump.side === receiver.side && dump.hex === receiver.hex && dump.kind === 'dump' && s.logistics,
      '§17.51 Supply transfer needs a friendly dump in the receiving hex')
    convertCaptured(s, goods)
    addStock(dump.stock, goods)
    assertCapacity(s, dump)
  } else capturedStock(s, receiver.side, receiver.hex, goods)
  watch(s, actor, d.hex)
  if (combatWindow.includes(s.phase)) satisfy(s, d.hex, 'vacated')
}, (s, actor) => !s.registers.recon.patrol && (rosterValues(s.units).some(u => u.side === actor && u.status === 'active') ||
  hasReplacements(s, actor)))

// §51.12. Assess once per hex on the first supply opportunity of each stage.
export function assess(s: Game) {
  if (!s.logistics || !['stores', 'organization', 'water'].includes(s.phase)) return
  const p = state(s)
  const now = s.turn + '.' + s.stage
  if (p.assessed === now) return
  p.assessed = now
  p.meals = { cw: {}, axis: {} }
  for (const g of parties(s)) if (g.state === 'held') {
    const holder = other(g.side)
    p.meals[holder][g.hex] = Math.ceil(total(held(s, holder, g.hex)) / 5)
  }
}
export function checkPrisonersFed(s: Game, side: Side) {
  assess(s)
  check(!Object.keys(state(s).meals[side]).length, '§51.12 Feed prisoners first with prisoners.feed (' + side + ')')
}
const feed = order('prisoners.feed', ['stores', 'organization', 'water'], 'both', '28.15, 51.12', z.strictObject({
  hex, source: z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('dump'), id, nearest: z.boolean().default(false) }),
    z.strictObject({ type: z.literal('oasis') }),
    z.strictObject({ type: z.literal('table'), nearestDump: hex }),
  ]),
}), (s, actor, d) => {
  assess(s)
  const meals = state(s).meals[actor]
  let due = meals[d.hex]
  check(due, '§28.15 No outstanding rations at this hex')
  const local = Object.values(s.depots).some(dp => dp.side === actor && dp.kind === 'dump' && dp.hex === d.hex && dp.stock.stores > 0)
  if (d.source.type === 'dump') {
    const dp = s.depots[d.source.id]
    check(dp && dp.kind === 'dump' && dp.side === actor, '§51.12 Friendly dump required')
    check(dp.hex === d.hex || (!local && d.source.nearest), '§51.12 Use local stores, then the nearest dump')
    const n = Math.min(due, dp.stock.stores)
    check(n > 0, '§51.12 No stores available')
    dp.stock.stores -= n
    due -= n
  } else {
    if (d.source.type === 'oasis') {
      check(s.registers.rations.wells[d.hex]?.kind === 'oasis', '§52.3 Register the oasis first')
    } else {
      const nearest = d.source.nearestDump
      check(!local && (unlimitedBase(s, actor, nearest) ||
        !Object.values(s.depots).some(dp => dp.side === actor && dp.hex === nearest && dp.kind === 'dump')),
      '§51.12 Debit tracked stores through the dump order')
    }
    due = 0
  }
  if (due) meals[d.hex] = due
  else delete meals[d.hex]
}, (s, actor) => actor !== 'referee' && s.logistics &&
  (Object.keys(state(s).meals[actor]).length > 0 || parties(s).some(g => g.side !== actor && g.state === 'held')))

function newGuard(s: Game, side: Side, key: string, at: string, origin?: Unit) {
  check(!Object.hasOwn(s.units, key), '§28.22 Guard ID already in use')
  const g = makeUnit(side, { id: key, kind: 'infantry', hex: at, toe: 1, cpa: 10, stacking: 0, italian: origin?.italian ?? false })
  if (origin) {
    const ammo = Math.min(origin.stock.ammo, 1)
    origin.stock.ammo -= ammo
    g.stock.ammo = ammo
    g.cp = origin.cp
    g.cohesion = origin.cohesion
    g.morale = origin.morale
    g.rationLimited = !!origin.rationLimited
    g.airPinned = !!origin.airPinned
    g.airLift = origin.airLift ?? null
    g.released = origin.released
    g.railUsed = origin.railUsed
    lose(origin, 1)
  }
  state(s).guards[key] = { origin: origin?.id ?? null }
  editUnits(s)[key] = g
  // A new counter for infantry already here has not entered the hex.
  if (origin) for (const p of parties(s)) if (p.state === 'escaped' && p.hex === at &&
    p.present.includes(origin.id)) p.present.push(key)
  s.registers.combat.profiles[key] = {
    attack: 0, defense: 1, barrage: 0, antiArmor: 0, protection: 0, vulnerability: 0, parenthesized: false,
    parenthesizedAnti: false, halftrack: false, flak: false, heavyInfantry: false,
  }
}
function guard(s: Game, actor: Side, key: string, at: string) {
  const g = unit(s, key, actor)
  check(state(s).guards[key] && g.hex === at, '§28.22 Guard required at the specified location')
  return g
}

export function guardHome(s: Game, g: Unit): Unit | null {
  if (g.status !== 'active' || s.registers.recon.patrol || g.engaged || g.reserve || g.pinned ||
      g.work || s.registers.movement.transit[g.id]) return null
  const origin = state(s).guards[g.id]?.origin
  const u = origin && s.units[origin]
  if (!u || u.side !== g.side || !['active', 'eliminated'].includes(u.status) || u.hex !== g.hex || u.toe >= u.maxToe)
    return null
  const f = s.registers.forces
  if (f.attached[g.id] || f.assigned[g.id] || f.guns[g.id] || attachedTrucks(s, g).length) return null
  const needed = state(s).camps[g.hex] === g.side ? 1 : Math.ceil(total(held(s, g.side, g.hex)) / 5)
  return guardCount(s, g.side, g.hex) > needed ? u : null
}

const guardOrders = [
  order('prisoners.benghazi', 'setup', 'cw', '61.36, 64.3', z.strictObject({ guard: id }), (s, actor, d) => {
    newGuard(s, actor, d.guard, 'A4827')
    intake(s, 'axis', 'A4827', 'Benghazi', true, 10)
    for (const g of parties(s)) if (g.origin === 'Benghazi') detain(s, g, true)
    state(s).benghazi = true
  }, s => ['tobruk', 'fox'].includes(s.scenario) && !state(s).benghazi),
  order('prisoners.detail', live, 'both', '28.22', z.strictObject({ unit: id, guard: id }), (s, actor, d) => {
    const u = unit(s, d.unit, actor)
    check(!s.registers.recon.patrol && !s.registers.combat.pending && u.kind === 'infantry' && u.toe > 0 &&
      !isReplacement(s, u) && !state(s).guards[u.id] &&
      !s.registers.movement.transit[u.id] && !u.work && !u.reserve && !u.pinned && !u.engaged && u.cohesion > -26,
      '§28.22 Detail a guard from available infantry')
    newGuard(s, actor, d.guard, u.hex, u)
  }, (s, actor) => rosterValues(s.units).some(u => u.side === actor && u.status === 'active' && u.kind === 'infantry')),
  order('prisoners.return', voluntary, 'both', '28.22', z.strictObject({ guard: id }), (s, actor, d) => {
    const g = unit(s, d.guard, actor)
    const u = guardHome(s, g)
    check(u, '§28.22 Only an unused, detached guard may return to its original unit with room at this location')
    u.status = 'active'
    u.toe += 1
    u.cp = Math.max(u.cp, g.cp)
    u.cohesion = Math.min(u.cohesion, g.cohesion)
    addStock(u.stock, g.stock)
    for (const p of parties(s)) if (p.state === 'escaped' && p.hex === u.hex &&
      p.present.includes(g.id) && !p.present.includes(u.id)) p.present.push(u.id)
    delete s.registers.rations.units[g.id]
    delete s.registers.movement.markers[g.id]
    delete s.registers.movement.profiles[g.id]
    delete s.registers.movement.progress[g.id]
    delete s.registers.combat.profiles[g.id]
    delete state(s).guards[d.guard]
    delete editUnits(s)[d.guard]
  }, (s, actor) => Object.keys(state(s).guards).some(key => s.units[key]?.side === actor)),
]

const secure = order('prisoners.secure', live, 'both', '28.12–17', z.strictObject({
  party: id, points: positive.optional(), camp: z.boolean().default(false),
  transfer: z.strictObject({ path: z.array(hex).min(1).max(3), clearAndPassable: z.literal(true) }).optional(),
}), (s, actor, d) => {
  const incoming = party(s, d.party, other(actor), 'intake')
  const g = part(s, incoming, d.points ?? incoming.points)
  for (const at of d.transfer?.path ?? []) {
    check(!offmap(g.hex) && !offmap(at) && (distance(g.hex, at) ?? 1) === 1 && !here(s, g.side, at).length,
      '§28.12 Free transfer requires adjacent unoccupied steps on the map')
    check(departure(actor, at) || total(held(s, actor, at)) + g.points <= 40, '§28.14 More than forty prisoners in transit')
    g.hex = at
    if (departure(actor, at)) break
  }
  detain(s, g, d.camp)
}, (s, actor) => parties(s).some(g => g.side !== actor && g.state === 'intake'))

// Evaluate route schemas lazily because movement itself calls the capture hooks.
const path = z.array(z.lazy(() => routeStepSchema())).min(1).max(128)
export const column = z.strictObject({
  from: hex,
  parties: z.array(z.strictObject({ party: id, points: positive.optional() })).max(40).default([]),
  guards: z.array(id).min(1).max(2000), truck: id.optional(),
})
function assemble(s: Game, actor: Side, d: z.output<typeof column>) {
  check(new Set(d.guards).size === d.guards.length, '§28.17 Each guard counts once')
  check(new Set(d.parties.map(x => x.party)).size === d.parties.length, '§28.13 Select each party only once')
  const escort = d.guards.map(k => guard(s, actor, k, d.from))
  check(escort.every(u => !u.reserve && !u.pinned && !u.work && !u.engaged && !u.railUsed &&
    !s.registers.movement.transited.includes(u.id)), '§28.22 Guard not free to move')
  const groups = d.parties.map(row => {
    const g = party(s, row.party, other(actor), 'held')
    check(g.hex === d.from, '§28.13 March must start at the party’s location')
    return part(s, g, row.points ?? g.points)
  })
  const n = total(groups)
  check(n <= escort.length * 5, '§28.17 One moving guard per five prisoners')
  const t = d.truck ? unit(s, d.truck, actor) : null
  if (t) check(t.kind === 'truck' && t.hex === d.from, '§28.18 Transport starts in the same hex')
  return { escort, groups, n, t }
}
function leaveGuard(s: Game, actor: Side, from: string) {
  const staying = total(held(s, actor, from))
  const remaining = guardCount(s, actor, from)
  check(!staying || (remaining && state(s).camps[from] === actor) || staying <= 5 * remaining,
    '§28.24 Do not abandon prisoners on the march')
  watch(s, actor, from)
}
const march = order('prisoners.escort', 'trucks', 'active', '28.13–18, 28.22', column.extend({
  path, camp: z.boolean().default(false),
}), (s, actor, d) => {
  const { escort, groups, n, t } = assemble(s, actor, d)
  const columnUnits = t ? [t, ...escort] : escort
  let cp = 0, bp = 0, sand = 0, to = d.from
  for (const step of d.path) {
    check(!offmap(to) && !offmap(step.to), '§§8.8, 28.16 Use prisoners.transit for western boxes')
    check(!here(s, other(actor), step.to).length, '§28.13 A prisoner column cannot enter an enemy occupied hex')
    check(!n || !departure(actor, to), '§28.16 End the route at the point of departure')
    check(step.to === d.from || departure(actor, step.to) || total(held(s, actor, step.to)) + n <= 40,
      '§28.14 More than forty prisoners in transit')
    const present = here(s, actor, step.to).filter(u => !columnUnits.includes(u))
    checkStack(s, step, present, columnUnits, step === d.path.at(-1))
    const costHere = cost(s, t ? convoyProfile(s, t) : escort[0], to, step)
    cp += costHere.cp
    bp += costHere.bp
    sand += costHere.sandCp
    to = step.to
    for (const u of columnUnits)
      s.registers.movement.markers[u.id] = { hex: to, terrain: step.terrain, via: step.via }
    meetEscapees(s, actor, to)
  }
  if (t) carryPeople(s, t, n + escort.length, to, cp, bp, sand)
  for (const u of escort) {
    spend(u, t ? 4 : cp)
    u.hex = to
  }
  for (const g of groups) {
    if (!t) g.cp += cp
    check(g.cp <= 8, '§28.13 A prisoner may never exceed 8 CP')
    g.hex = to
    g.moved = true
    detain(s, g, false)
  }
  if (d.camp && !departure(actor, to)) {
    check(total(held(s, actor, to)) > 5, '§28.14 At least six stationary prisoners are needed')
    state(s).camps[to] = actor
  }
  leaveGuard(s, actor, d.from)
}, (s, actor) => Object.keys(state(s).guards).some(k => s.units[k]?.side === actor))

const transit = order('prisoners.transit', 'trucks', 'active', '8.83–89, 28.16–18', column.extend({
  to: z.enum(['A2802', 'Tripolitania']), source: id.optional(),
}), (s, actor, d) => {
  const { groups, escort, n, t } = assemble(s, actor, d)
  check(groups.every(g => !g.moved && g.cp === 0) && escort.every(u => u.cp === 0),
    '§8.85 Start the stage at the transit origin with a full allowance')
  check(['A2802', 'Tripolitania'].includes(d.from) || escort.every(u => s.registers.movement.transit[u.id]),
    '§8.85 Enter the western boxes through A2802')
  const m = s.registers.movement
  if (t) {
    check(!m.transit[t.id] && escort.every(u => !m.transit[u.id]), '§8.84 No loading in transit')
    requireSeats(s, t, n + escort.length)
    check(t.cpa >= 15, '§8.89 Truck must cover the leg in one stage')
    advanceTransit(s, t, d.to, d.source)
    for (const u of escort) {
      spend(u, u.cpa)
      u.hex = t.hex
      m.transited.push(u.id)
      if (m.markers[t.id]?.hex === t.hex) m.markers[u.id] = { ...m.markers[t.id] }
    }
  } else {
    for (const u of escort) advanceTransit(s, u, d.to)
  }
  const to = escort[0].hex
  check(escort.every(u => u.hex === to), '§28.17 The escort must stay together')
  for (const g of groups) {
    g.cp = 8
    g.moved = true
    g.hex = to
    detain(s, g, false)
  }
  leaveGuard(s, actor, d.from)
}, s => s.phasing === 'axis' && Object.keys(state(s).guards).some(k => s.units[k]?.side === 'axis'))

const majorCities = [...egypt, 'BARDIA', 'C4321', 'BENGHAZI', 'A4827', 'HELWAN', 'E1430', 'TOBRUK', 'C4807']
const escapeOrders = [
  order('prisoners.recover', live, 'both', '28.24', z.strictObject({
    party: id, at: z.discriminatedUnion('type', [
      z.strictObject({ type: z.literal('unit'), unit: id, distance: z.number().min(0).max(8) }),
      z.strictObject({ type: z.literal('friendlyCity') }),
    ]),
  }), (s, actor, d) => {
    const g = party(s, d.party, actor, 'escaped')
    if (d.at.type === 'unit') {
      const target = unit(s, d.at.unit, actor)
      check((d.at.distance > 0 || g.hex === target.hex) && (distance(g.hex, target.hex) ?? 0) <= 2 * d.at.distance,
        '§28.24 Impossible distance to the friendly unit')
      rescue(s, g)
    } else {
      check(majorCities.includes(normalize(g.hex)) && !here(s, other(actor), g.hex).length, '§28.24 Not a friendly major city')
      rescue(s, g)
    }
  }, (s, actor) => parties(s).some(g => g.state === 'escaped' && g.side === actor)),
  order('prisoners.escapeMove', 'trucks', 'active', '28.24–25', z.strictObject({
    party: id, path, towardFriendly: z.literal(true),
  }), (s, actor, d) => {
    const g = party(s, d.party, actor, 'escaped')
    const walker = makeUnit(actor, { id: g.id, hex: g.hex, cpa: 8, toe: g.points, kind: 'infantry' })
    for (const [i, step] of d.path.entries()) {
      check(!offmap(g.hex) && !offmap(step.to), '§8.82 Escapees cannot use the western boxes')
      check(!here(s, actor, g.hex).length && (!i || !here(s, other(actor), g.hex).length),
        '§28.24 Stop on contact with a unit')
      g.cp += cost(s, walker, g.hex, step, 'standard').cp
      check(g.cp <= 8, '§28.24 Escapees have an 8 CP allowance')
      g.hex = step.to
      g.moved = true
    }
    if (here(s, actor, g.hex).length) rescue(s, g)
    else if (here(s, other(actor), g.hex).length) retake(s, g)
  }, (s, actor) => parties(s).some(g => g.state === 'escaped' && g.side === actor)),
  order('prisoners.water', live, 'both', '28.24, 29.35, 52.41', z.strictObject({
    party: id,
    source: z.union([z.strictObject({ dump: id }), z.strictObject({ localWaterAvailable: z.literal(true) })]),
  }), (s, actor, d) => {
    const g = party(s, d.party, actor, 'escaped')
    check(!g.watered, '§28.24 Water already issued')
    if ('dump' in d.source) {
      const dp = s.depots[d.source.dump]
      const amount = weatherAt(s, g.hex) === 'hot' ? 2 : 1
      check(dp && dp.side === actor && dp.kind === 'dump' && dp.hex === g.hex && dp.stock.water >= amount,
        '§28.24 Insufficient drinking water at this location')
      dp.stock.water -= amount
    }
    g.watered = true
  }, (s, actor) => s.logistics && parties(s).some(g => g.state === 'escaped' && g.side === actor && !g.watered)),
]

export const prisoners: RulePack = {
  initial: () => ({ prisoners: {
    parties: {}, guards: {}, camps: {}, meals: { axis: {}, cw: {} }, assessed: null, benghazi: false,
    guardSerial: { axis: 0, cw: 0 },
  } }),
  orders: [
    surrender, isolated, ...guardOrders, secure,
    order('prisoners.camp', live, 'both', '28.14, 28.17', z.strictObject({ hex }), (s, actor, d) => {
      check(total(held(s, actor, d.hex)) > 5 && guardCount(s, actor, d.hex), '§28.14 A camp needs over five prisoners and a guard')
      state(s).camps[d.hex] = actor
    }, (s, actor) => parties(s).some(g => g.state === 'held' && g.side !== actor)),
    march, transit, feed, ...escapeOrders,
  ],
  enter(s) {
    watchAll(s)
    assess(s)
  },
  afterOrder: watchAll,
  leave(s) {
    if (s.phase === 'turnEnd' && s.world) delete s.world.prisonerTransfers
    if (['stores', 'organization', 'water'].includes(s.phase)) for (const side of sides) checkPrisonersFed(s, side)
    if (!Object.keys(state(s).parties).length) return
    if (!s.world) settleIntake(s)
    if (s.phase === 'stageEnd') {
      for (const g of parties(s)) {
        if (s.logistics && g.state === 'escaped' && !g.watered) g.points -= Math.ceil(g.points / 10)
        if (!g.points) delete state(s).parties[g.id]
        g.cp = 0
        g.moved = false
        g.watered = false
      }
    }
  },
}
