/** Land reinforcement track, §§4.42–44 and 20. Aircraft, production and
 * convoy cargo have separate clocks. No player supplies arrival facts. */
import { editAttachments, rosterValues } from '../rosters.ts'
import { copyGame } from '../copy.ts'
import { catalog, index } from '../calendar.ts'
import type { Game, Side, Stage, Unit } from '../model.ts'
import { issue } from '../registry.ts'
import { check } from '../rules.ts'
import { receiveRepaired } from '../rules/forces.ts'
import { portInfo, useReplacementSP } from '../rules/shipping.ts'
import { addTrucks, assignTrucks, configure, truckLoss } from '../rules/transport.ts'
import { lose } from '../units.ts'
import { boardIndex, controlled, isCombat, occupied, recordOccupation, stackLimit, stackLoad, stackValue } from '../world/board.ts'
import { cell, cells, place } from '../world/map.ts'
import { addCounter, addEquipment, counterAvailable, counterBlocks, oaCounter, oaCounters, removeCounterPoints, type CounterOverride } from './oa.ts'
import { scenarioData, table } from './scenario.ts'
import { assignFirstLine, provision } from './stock.ts'

type DateRow = { game_turn: number, opstage: Stage }
type Trucks = Partial<Record<'light' | 'medium' | 'heavy', number>>
type Entry = DateRow & {
  side: Side, units: string[], kind: 'arrives' | 'withdraws', notes?: string[],
  trucks?: Trucks, hq_only?: string[], less?: string[],
  transport?: { truck_value: number, motorisation: number }, transport_from?: DateRow[],
  pick?: { count: number, fills: string }
}
type Landing = {
  id: string, side: Side, counters: string[], trucks: Trucks, returning: boolean,
  australians: boolean, turn: number, stage: Stage, blocked?: string
}
type Refit = { finish: number, points: number, lots: Record<string, number> }
type Ledger = {
  arrivalsAt: number, withdrawalsAt: number,
  /** Keyed by printed identity, so a §20.85 substitute, too, returns as itself. */
  away: Record<string, string[]>, transport: Record<number, Trucks>, pending: Landing[],
  refits: Record<string, Refit>, bishop: string | null, incoming: Record<string, string[]>
}
declare module '../model.ts' { interface World { landTrack?: Ledger } }

const stamp = (d: DateRow) => (d.game_turn - 1) * 3 + d.opstage - 1
const isReturn = (r: Entry) => r.notes?.includes('returns after withdrawal') ?? false
const trainingBrigade = 'unit:cw:1-armd-bde-hq'
const matruh = 'unit:cw:selby-force-the-matruh-garrison'
const rommel = 'unit:de:rommel'
const rha11 = 'unit:cw:11-rha-1-armd-div', at102 = 'unit:cw:102nd-anti-tank-regt'
const bishop = 'weapon:cw:sp-25-pounder-gun', towed = 'weapon:cw:25-pounder-gun', deacon = 'weapon:cw:sp-6-pounder'
const cairo = place('cairo')
const alexandria = place('alexandria')
const bases = [...cairo, ...alexandria]
const atBase = (u: Unit) => bases.includes(u.hex)
const inScenario = (s: Game) => s.scenario !== 'last-chance' &&
  index(s) >= index(catalog[s.scenario].start) && index(s) <= index(catalog[s.scenario].end)
const types = ['light', 'medium', 'heavy'] as const
const sum = (to: Trucks, from: Trucks) => {
  for (const type of types) if (from[type]) to[type] = (to[type] ?? 0) + from[type]!
}

// Keep both a printed tree (withdrawals) and first-appearance dates
// (reinforcements). Neither can be derived from current attachments.
function compile() {
  const chart: { rows: Entry[], unplaced: Entry[] } = table('reinforcement-schedule')
  const children = new Map<string, string[]>()
  const dates = new Map<string, number>()
  const explicit = new Map<string, Entry>()
  const additions = new Map<Entry, string[]>()
  for (const r of chart.rows) {
    if (r.kind === 'arrives' && !isReturn(r)) for (const id of r.units) explicit.set(id, r)
  }
  for (const u of oaCounters.values()) {
    if (u.parent) {
      if (!children.has(u.parent)) children.set(u.parent, [])
      children.get(u.parent)!.push(u.id)
    }
    // R-100 uses the corrected schedule, including 1st Marine Battalion
    // at GT 65.3. The separate Marine Company is deployed on the OA sheet.
    if (explicit.has(u.id)) dates.set(u.id, stamp(explicit.get(u.id)!))
    else if (u.arrives === 'deployed') dates.set(u.id, -1)
    else if (u.arrives) dates.set(u.id, stamp(u.arrives))
  }
  const rows = [...chart.rows, ...chart.unplaced]
  for (const u of oaCounters.values()) {
    if (explicit.has(u.id) || u.replaces || !u.arrives || u.arrives === 'deployed' || u.id === 'unit:cw:11-rha') continue
    // R-100. The schedule wins over an inconsistent OA date. An unnamed
    // component comes with its parent or separately at its own later date.
    let parent = u.parent
    while (parent && !explicit.has(parent)) parent = oaCounter(parent).parent
    const entry = parent && explicit.get(parent)
    if (entry && stamp(entry) >= dates.get(u.id)!) {
      dates.set(u.id, stamp(entry))
      if (!additions.has(entry)) additions.set(entry, [])
      additions.get(entry)!.push(u.id)
    } else {
      rows.push({ ...u.arrives, side: u.nation === 'cw' ? 'cw' : 'axis', kind: 'arrives', units: [u.id] })
    }
  }
  function branch(id: string, r: Entry): string[] {
    if (r.less?.includes(id)) return []
    if (r.hq_only?.includes(id)) return [id]
    const old = oaCounter(id).replaces
    const below = [...(children.get(id) ?? []), ...(old ? children.get(old) ?? [] : [])]
    return [id, ...below.flatMap(child => branch(child, r))]
  }
  const schedule = rows.map((r, i) => ({
    r, id: 'track:' + i,
    units: r.kind === 'withdraws' || isReturn(r)
      ? [...new Set(r.units.flatMap(id => branch(id, r)))]
      : [...r.units.filter(id => dates.get(id) === stamp(r)), ...(additions.get(r) ?? [])],
  }))
  return { schedule, branch, dates }
}
let compiled: ReturnType<typeof compile> | undefined
const track = () => compiled ??= compile()

function ledger(s: Game): Ledger {
  if (s.world!.landTrack) return s.world!.landTrack
  const log: Ledger = { arrivalsAt: -1, withdrawalsAt: -1, away: {}, transport: {}, pending: [],
    refits: {}, bishop: s.units['unit:cw:11-rha'] ? 'unit:cw:11-rha' : null, incoming: {} }
  const start = index(catalog[s.scenario].start)
  // Later scenarios can start between a withdrawal and its matching return.
  // Only absent counters qualify. R-096 protects the actual scenario roster.
  for (const { r, units } of track().schedule) {
    const when = stamp(r)
    if (when >= start) continue
    if (r.kind === 'withdraws') {
      for (const id of units) if (!s.units[id] && (track().dates.get(id) ?? Infinity) <= when) log.away[id] = [id]
      if (r.transport) log.transport[when] = { medium: s.logistics ? r.transport.truck_value : r.transport.motorisation }
    } else if (isReturn(r)) {
      for (const id of units) delete log.away[id]
    }
  }
  return s.world!.landTrack = log
}

function link(s: Game, units: Unit[]) {
  const f = s.registers.forces
  const landed = new Set(units.map(u => u.id))
  for (const u of rosterValues(s.units)) {
    const parent = oaCounters.get(u.id)?.parent
    if (!parent || (!landed.has(u.id) && !landed.has(parent)) || u.status !== 'active' ||
      s.units[parent]?.status !== 'active' || f.assigned[u.id]) continue
    f.assigned[u.id] = parent
    if (!f.attached[u.id] && u.hex === s.units[parent].hex && landed.has(u.id)) {
      editAttachments(f)[u.id] = parent
      if (u.side === 'cw' && stackValue(s, u.hex, u.side) > stackLimit(u.hex)) delete editAttachments(f)[u.id]
    }
  }
}

/** Compulsory counter changes are transfers in place, never free replacements. */
function replace(s: Game, id: string) {
  const row = oaCounter(id), old = s.units[row.replaces!]
  if (s.units[id] || !old || old.status !== 'active') return
  const f = s.registers.forces
  const holdings = counterBlocks(s, old).map(b => ({ weapon: b.model, points: b.points }))
  addCounter(s, id, old.hex, {
    toe: holdings.length ? holdings : old.toe,
    veteran: f.profiles[old.id]?.veteran, cohesion: old.cohesion, morale: old.morale,
  })
  const u = s.units[id]
  Object.assign(u, {
    toe: old.toe, maxToe: old.maxToe, cp: old.cp, stock: { ...old.stock },
    reserve: old.reserve, released: old.released, pinned: old.pinned, engaged: old.engaged,
  })
  old.status = 'withdrawn'
  for (const links of [f.assigned, editAttachments(f)]) {
    if (links[old.id]) links[id] = links[old.id]
    delete links[old.id]
    for (const key in links) if (links[key] === old.id) links[key] = id
  }
  const movement = s.registers.movement
  if (movement.transit[old.id]) {
    movement.transit[id] = movement.transit[old.id]
    delete movement.transit[old.id]
  }
  if (s.registers.command.follow === old.id) s.registers.command.follow = id
  if (f.guns[old.id]) {
    f.guns[id] = f.guns[old.id]
    delete f.guns[old.id]
  }
  const starts = s.registers.transport.starts
  if (starts?.[old.id]) starts[id] = starts[old.id]
  for (const [key, t] of Object.entries(s.registers.transport.trucks)) {
    if (t.host === old.id && s.units[key].status === 'active') configure(s, s.units[key], t.duty, id)
  }
  for (const l of Object.values(f.lots)) if (l.target === old.id) l.target = id
  for (const key of row.assigns ?? []) if (s.units[key]?.status === 'active') f.assigned[key] = id
  if (id === 'unit:de:ii-155-arty-bn' && row.parent && s.units[row.parent]?.status === 'active')
    f.assigned[id] = row.parent
}

/** The Matruh sheet specifies the Organization Phase for disbanding. */
export function organizationChanges(s: Game): void {
  if (!s.world || s.units[matruh]?.status !== 'active') return
  const f = s.registers.forces
  if (s.turn === 12 && s.stage === 2) {
    f.profiles[matruh].table = 'selby'
    delete f.profiles[matruh].garrison
    delete s.registers.movement.profiles[matruh].garrison
  }
  if (s.turn === 21 && s.stage === 3) {
    s.units[matruh].status = 'withdrawn'
    unlink(s, new Set([matruh]))
  }
}

function changes(s: Game) {
  for (const u of oaCounters.values()) {
    if (!u.replaces || !u.arrives || u.arrives === 'deployed' || stamp(u.arrives) !== index(s)) continue
    replace(s, u.id)
    if (u.id === 'unit:de:21-pz-div-hq') replace(s, 'unit:de:ii-155-arty-bn')
  }
  const f = s.registers.forces
  if (s.turn === 72 && s.stage === 1 && s.units[trainingBrigade]?.status === 'active') {
    f.profiles[trainingBrigade].level = 'brigade'
    link(s, [s.units[trainingBrigade]])
  }
}

// §§32.52, 47.53, 58.43. The 10% cut is only on production.
const adapt = (s: Game, t: Trucks) => s.logistics ? { ...t } : { medium: (t.medium ?? 0) + (s.air ? t.heavy ?? 0 : 0) }
function transport(s: Game, r: Entry): Trucks {
  if (r.trucks) return adapt(s, r.trucks)
  const deliveries: Trucks = {}
  for (const from of r.transport_from ?? []) sum(deliveries, ledger(s).transport[stamp(from)] ?? {})
  return deliveries
}

// §4.43a specifies recipients for some combined entries. At 36.3 the
// transcription combines two separately earmarked truck allotments.
const earmarks = [
  '2-armd-div-hq', '14th-infantry-bde-hq', '5-indian-div-hq', '29-in-hq',
  '2-armd-bde-hq', '2-freefr-hq', '18-in-hq', '51-inf-div-hq', '1-greek-hq',
].map(key => 'unit:cw:' + key)
function firstLine(s: Game, entry: Landing, groups: Map<string, Unit[]>, landed: Unit[]) {
  const { id, side, trucks } = entry
  if (side === 'cw' && entry.turn === 36 && entry.stage === 3 && Object.keys(trucks).length) {
    const brigade = groups.get('unit:cw:150-inf-bde-hq') ?? []
    const sa = landed.filter(u => !brigade.includes(u))
    const a = adapt(s, { light: 10, medium: 34, heavy: 5 })
    const b = adapt(s, { light: 8, medium: 30, heavy: 2 })
    return [
      ...(sa.length ? assignFirstLine(s, side, sa, a, id + ':sa') : []),
      ...(brigade.length ? assignFirstLine(s, side, brigade, b, id + ':150') : []),
    ]
  }
  const target = !entry.returning && earmarks.find(key => groups.has(key))
  return assignFirstLine(s, side, target ? groups.get(target)! : landed, trucks, id)
}

function assemble(s: Game, id: string, r: Entry, units: string[], australians = false): Landing | undefined {
  const log = ledger(s), returning = isReturn(r)
  if (units.includes(rommel) && s.rommel === 'off-map' && !s.registers.command.hex) {
    s.registers.command.hex = 'Tripoli' // R-135, E-040: separate, free to move now.
    s.registers.command.cp = 0
  }
  const counters = units.flatMap(key => returning ? log.away[key] ?? [] : [key])
    .filter(key => counterAvailable(s, key) && (!s.units[key] || (returning && s.units[key].status === 'withdrawn')))
  if (returning) for (const key of units) delete log.away[key]
  if (!counters.length && (units.length || r.units.length)) return
  return { id, side: r.side, counters, trucks: transport(s, r), returning, australians,
    turn: r.game_turn, stage: r.opstage }
}

function options(s: Game, entry: Landing, id: string): CounterOverride {
  const row = oaCounter(id)
  // §4.43a lists GT35's seven NZ infantry battalions across both rows.
  if ((entry.turn === 31 || entry.turn === 35) && row.formation === 'cw:2-nz-div' &&
      row.fills.includes('infantry-battalion')) return { returning: entry.returning, toe: 2 }
  if (!entry.returning) return {}
  if (entry.turn === 31 && id === trainingBrigade) return { returning: true, toe: 0 }
  return { returning: true, veteran: s.registers.forces.profiles[id]?.veteran }
}

/** §4.43a. The Australian brigade and Layforce enter at Alexandria.
 * Returning formations alone may choose either city. */
function destinations(entry: Landing) {
  if (entry.australians || entry.counters.includes('unit:cw:a')) return alexandria
  return entry.returning ? bases : cairo
}

function stillBlocked(entry: Landing, previous: string, capacity: string): boolean {
  if (previous === capacity) return true
  // Keep the full receipt for replay, but movement in the other city
  // cannot make room for a single-city delivery. Tiger uses tank room
  // rather than ordinary counter space, so retain its full check.
  if (!entry.counters.length) return false
  const city = destinations(entry)
  if (city === bases) return false
  const from = city === cairo ? 0 : cairo.length
  const before = previous.split(','), now = capacity.split(',')
  return city.every((_, i) => before[from + i] === now[from + i])
}

function land(s: Game, entry: Landing, used: string[]): boolean {
  const { side, counters, id, trucks } = entry
  const initial = side === 'cw' ? boardIndex(s) : undefined
  const candidates = (side === 'axis' ? ['Tripoli'] : destinations(entry))
    .filter(hex => !initial?.controlled(hex, 'axis'))
  if (!candidates.length) return false
  // Existing occupants stay put during placement. Append each successful
  // group once, but recompute load against live locations, organization and
  // replacement lots on each attempt (including after a group splits).
  const cities = initial ? candidates.map(hex => ({ hex, here: initial.occupied(hex, side) })) : []
  const landed: Unit[] = []
  for (const key of counters) {
    if (entry.returning && entry.turn === 31 && oaCounter(key).parent === trainingBrigade) continue
    addCounter(s, key, candidates[0], options(s, entry, key))
    landed.push(s.units[key])
    const f = s.registers.forces
    if (key === trainingBrigade && entry.returning && s.turn < 72) f.profiles[key].level = 'battalion'
    if (entry.australians && s.turn === 27 && s.stage === 1) f.held[key] = 'australian'
    f.newcomers.push(key)
    provision(s, s.units[key])
  }
  // Only attach new arrivals to one another until they have final hexes.
  const f = s.registers.forces
  const groups = new Map<string, Unit[]>()
  for (const u of landed) {
    let root = u.id, parent = oaCounter(root).parent
    if (parent && counters.includes(parent)) editAttachments(f)[u.id] = f.assigned[u.id] = parent
    while (parent && counters.includes(parent)) {
      root = parent
      parent = oaCounter(root).parent
    }
    if (!groups.has(root)) groups.set(root, [])
    groups.get(root)!.push(u)
  }
  const trucksHere: Unit[] = []
  if (landed.length) {
    const ids = firstLine(s, entry, groups, landed)
    for (const key of ids) trucksHere.push(s.units[key])
  } else {
    // Six truck-only Axis entries are in the transcription's unplaced list.
    for (const type of types) if (trucks[type]) {
      const key = id + ':' + type
      addTrucks(s, side, key, candidates[0], type, trucks[type]!)
      provision(s, s.units[key])
      trucksHere.push(s.units[key])
    }
  }
  if (side === 'cw') {
    // Keep whole OA formations together. Independent arrivals take different
    // hexes where possible (4.43a). Check actual, post-motorisation SP.
    for (const u of landed) u.hex = 'landing'
    const put = (group: Unit[]): boolean => {
      const choices = cities.map(({ hex, here }) => ({ hex, here, load: stackLoad(s, hex, here, side).points }))
        .sort((a, b) => Number(used.includes(a.hex)) - Number(used.includes(b.hex)) || a.load - b.load)
      const placed = choices.some(({ hex, here }) => {
        for (const u of group) u.hex = hex
        if (stackLoad(s, hex, here.concat(group), side).points > stackLimit(hex)) return false
        here.push(...group)
        used.push(hex)
        return true
      })
      if (placed || group.length === 1) return placed
      // A crowded city can still admit a formation in detachments. Try
      // whole subordinate formations before separating their battalions.
      for (const u of group) u.hex = 'landing'
      const root = group.find(u => !f.attached[u.id])!
      const parts = new Map<string, Unit[]>([[root.id, [root]]])
      for (const u of group) if (u !== root) {
        let key = u.id
        while (f.attached[key] !== root.id) key = f.attached[key]
        if (!parts.has(key)) parts.set(key, [])
        parts.get(key)!.push(u)
      }
      for (const key of parts.keys()) delete editAttachments(f)[key]
      return [...parts.values()].sort((a, b) => b.length - a.length).every(put)
    }
    if (![...groups.values()].sort((a, b) => b.length - a.length).every(put)) return false
    for (const t of trucksHere) {
      const host = s.registers.transport.trucks[t.id].host
      t.hex = (host ? s.units[host] : landed[0]).hex
    }
  }
  link(s, landed)
  if (side === 'axis') for (const u of landed) ledger(s).incoming[u.id] = trucksHere.map(v => v.id)
  const checked = new Set<string>()
  for (const u of landed) if (side === 'cw') {
    if (!checked.has(u.hex) && stackValue(s, u.hex, side) > stackLimit(u.hex)) return false
    checked.add(u.hex)
    recordOccupation(s, u.hex, side, isCombat(s, u))
  }
  return true
}

/** Extra replacement lots, separate from the monthly production ceiling.
 * §4.43a GT32/3 gives the composition omitted from the JSON transcription. */
function tankRoom(s: Game, at: string) {
  const here = occupied(s, at, 'cw')
  const free = stackLimit(at) - stackLoad(s, at, here, null).points
  // §§9.4 and 22.64. An incomplete lot may still have unused room in its
  // last stacking point, and each delivery squadron shelters three tanks.
  const relief = here.filter(u => u.kind === 'recovery' && !s.registers.movement.transit[u.id]).length * 3
  let room = 5 * free + relief
  for (const l of Object.values(s.registers.forces.lots)) {
    if (l.state === 'landed' && l.side === 'cw' && l.hex === at && l.kind !== 'truck') room -= l.quantity
  }
  return room
}
function tiger(s: Game): boolean {
  const ports = alexandria.filter(h => !controlled(s, h, 'axis'))
  if (!ports.length) return false
  const lots = { 'mark-vi-light': 4, 'crusader-mk-i': 13, 'matilda-mk-ii': 27, 'a13-cruiser': 3 }
  for (const [model, quantity] of Object.entries(lots).sort((a, b) => b[1] - a[1])) {
    let left = quantity
    for (const hex of ports.sort((a, b) => tankRoom(s, b) - tankRoom(s, a))) {
      const points = Math.min(left, tankRoom(s, hex))
      if (points <= 0) continue
      issue(s, 'forces.receive', 'cw', {
        id: 'tiger:' + model + ':' + hex, model: 'weapon:cw:' + model, quantity: points, hex, kind: 'tank', schedule: 'tiger',
      })
      left -= points
      if (!left) break
    }
    if (left) return false
  }
  return true
}

export function arrivals(s: Game): void {
  if (!s.world || !inScenario(s) || s.phase !== 'arrivals') return
  const log = ledger(s)
  if (log.arrivalsAt === index(s)) return
  log.arrivalsAt = index(s)
  log.incoming = {}
  s.registers.forces.diverted = { companies: 0, trucks: 0 }
  changes(s)
  const queue = log.pending.splice(0)
  const special: { at: DateRow, units: string[], trucks: Trucks }[] = scenarioData(s).sides.cw.arrivals ?? []
  for (const a of special) if (stamp(a.at) === index(s)) {
    const row: Entry = { ...a.at, kind: 'arrives', units: a.units, side: 'cw', trucks: a.trucks }
    const entry = assemble(s, 'track:australian', row, a.units.flatMap(u => track().branch(u, row)), true)
    if (entry) queue.push(entry)
  }
  for (const { r, units, id } of track().schedule) {
    if (stamp(r) !== index(s) || r.kind !== 'arrives') continue
    const entry = assemble(s, id, r, units)
    if (entry) queue.push(entry)
  }
  let used: string[] = [], signature: string | undefined
  const capacity = () => signature ??= bases.map(h => controlled(s, h, 'axis') ? '-' :
    stackValue(s, h, 'cw') + '/' + (alexandria.includes(h) ? tankRoom(s, h) : '')).join(',')
  for (const entry of queue) {
    if (entry.side === 'axis') {
      land(s, entry, used)
      continue
    }
    // A city can be occupied or full. Retry the intact delivery next stage,
    // with no duplicate men, trucks, or partial modifications to the board.
    if (entry.blocked) {
      const current = capacity()
      if (stillBlocked(entry, entry.blocked, current)) {
        ledger(s).pending.push(entry.blocked === current ? entry : { ...entry, blocked: current })
        continue
      }
    }
    // Land placements add counters, equipment and first-line transport.
    // They never commission or update aircraft. The special Tiger delivery
    // goes through general order dispatch and gets a fully detached draft.
    const draft = entry.counters.length ? copyGame(s, { readOnly: [s.registers.air] }) : copyGame(s)
    const chosen = used.slice()
    const ok = !entry.counters.length ? tiger(draft) : land(draft, entry, chosen)
    if (ok) {
      Object.assign(s, draft)
      used = chosen
      signature = undefined
    } else ledger(s).pending.push({ ...entry, blocked: capacity() })
  }
}

/** §20.15. The commander names only the detachment and amount of lift.
 * Eligibility, actual attached first-line vehicles and port use come from
 * the board and the current arrival row. Tripoli is always the default. */
export function divert(s: Game, id: string, trucks: number): void {
  const source = s.world?.landTrack?.incoming[id]
  const u = s.units[id], f = s.registers.forces
  check(s.phase === 'arrivals' && source && s.world!.landTrack!.arrivalsAt === index(s) &&
    u?.side === 'axis' && u.status === 'active' && u.hex === 'Tripoli' && isCombat(s, u),
    '§20.15 Only a newly arriving Axis combat unit may divert')
  const level = f.profiles[id]?.level
  const companies = level === 'company' ? 1 : level === 'battalion' ? 2 : 0
  check(companies && f.diverted.companies + companies <= 2 && Number.isInteger(trucks) &&
    trucks >= 0 && f.diverted.trucks + trucks <= 10, '§20.15 Diversion limit')
  const port = portInfo(s, 'benghazi')
  check(port.side === 'axis' && port.efficiency >= 3 && !controlled(s, port.hex, 'cw'),
    '§20.15 Benghazi must be friendly and at efficiency level three')
  const matruh = cell(place('mersa-matruh')[0])
  const clear = !rosterValues(s.units).some(v => {
    const at = cells.get(v.hex)
    return v.side === 'cw' && at && at.sheet !== 'M' && 2 * at.q + at.row <= 2 * matruh.q + matruh.row && isCombat(s, v)
  })
  check(clear, '§20.15 Commonwealth combat units at or west of Mersa Matruh')
  const parents = new Set<string>()
  for (let key: string | null = id; key; key = oaCounter(key).parent) parents.add(key)
  const eligible = source.filter(key => {
    const t = s.registers.transport.trucks[key], v = s.units[key]
    return v.status === 'active' && v.hex === 'Tripoli' && t.host && parents.has(t.host) && !v.cp
  })
  check(eligible.reduce((n, key) => n + s.units[key].toe, 0) >= trucks, '§20.15 Insufficient accompanying vehicles')
  const draft = copyGame(s), force = draft.registers.forces, selected = draft.units[id]
  delete editAttachments(force)[id]
  for (const [child, parent] of Object.entries(force.attached)) if (parent === id) delete editAttachments(force)[child]
  const own = eligible.filter(key => draft.registers.transport.trucks[key].host === id)
  if (own.length) assignTrucks(draft, 'axis', { trucks: own, duty: 'convoy' })
  const moved: Trucks = {}
  let left = trucks
  for (const key of eligible) {
    if (!left) break
    const v = draft.units[key], t = draft.registers.transport.trucks[key]
    const n = Math.min(left, v.toe)
    moved[t.type] = (moved[t.type] ?? 0) + n
    truckLoss(draft, v, n, v.hex, true)
    if (n === v.toe) configure(draft, v, 'convoy', null)
    lose(v, n)
    if (!v.toe) v.status = 'withdrawn'
    else v.maxToe -= n
    left -= n
  }
  selected.hex = port.hex
  if (trucks) assignFirstLine(draft, 'axis', [selected], moved, 'divert:' + index(s) + ':' + f.diverted.companies)
  check(stackValue(draft, port.hex, 'axis') <= stackLimit(port.hex), '§20.15 Diversion would overstack Benghazi')
  useReplacementSP(draft, 'benghazi', companies / 2 + trucks / 10)
  force.diverted.companies += companies
  force.diverted.trucks += trucks
  recordOccupation(draft, port.hex, 'axis', true)
  Object.assign(s, draft)
}

function unlink(s: Game, gone: Set<string>) {
  const f = s.registers.forces, transport = s.registers.transport
  for (const links of [f.assigned, editAttachments(f)]) {
    for (const key in links) if (gone.has(key) || gone.has(links[key])) delete links[key]
  }
  f.substitutes = f.substitutes.filter(key => !!f.attached[key])
  for (const key of gone) {
    delete f.held[key]
    delete f.training[key]
    delete f.rebuild[key]
    delete transport.mounts[key]
  }
  for (const [key, t] of Object.entries(transport.trucks)) {
    if (!t.host || !gone.has(t.host)) continue
    if (s.units[key]?.status === 'active') configure(s, s.units[key], 'convoy', null)
    else t.host = null
  }
}

function strength(group: Unit[]) {
  const max = group.reduce((total, u) => total + u.maxToe, 0)
  return max ? group.reduce((total, u) => total + u.toe, 0) / max : 1
}
function present(s: Game, ids: string[]): Unit[] {
  return ids.map(key => s.units[key]).filter(u => u?.side === 'cw' && u.status === 'active')
}

type Party = { name: string, units: Unit[], substitute: boolean, eligible: boolean }
function parties(s: Game, r: Entry): Party[] {
  const schedule = track()
  const named = r.units.map(name => ({ name, units: present(s, schedule.branch(name, r)) }))
  const booked = new Set(named.flatMap(group => group.units.map(u => u.id)))
  const reserve = rosterValues(s.units).filter(u => u.status === 'active' && u.side === 'cw' && oaCounters.has(u.id))
  const result: Party[] = []
  for (const { name, units } of named) {
    if (!units.length) continue
    // §20.85 / R-156: a like substitute only remedies inadequate strength.
    // The printed unit that was replaced in this way stays where it was.
    const full = strength(units) >= 0.75
    const card = oaCounter(name)
    if (!full) {
      const pick = reserve.flatMap(u => {
        if (booked.has(u.id) || !atBase(u)) return []
        const candidate = oaCounter(u.id)
        if (card.organisation ? card.organisation !== candidate.organisation :
          !card.fills.some(f => f !== 'unit' && candidate.fills.includes(f))) return []
        const group = r.hq_only?.includes(name) ? [u] : present(s, schedule.branch(u.id, r))
        return group.length && group.every(v => atBase(v) && !booked.has(v.id)) && strength(group) >= 0.75 ? [group] : []
      }).sort((a, b) => strength(b) - strength(a))[0]
      if (pick) {
        for (const u of pick) booked.add(u.id)
        result.push({ name, units: pick, substitute: true, eligible: true })
        continue
      }
    }
    result.push({ name, units, substitute: false, eligible: full && units.every(atBase) })
  }
  if (r.pick) {
    const { count, fills } = r.pick
    const pool = reserve.filter(u => !booked.has(u.id) && oaCounter(u.id).fills.includes(fills))
    // Prefer a qualifying battalion already at a base. Below 75%, only
    // the strongest remaining battalion qualifies (§20.82).
    const rank = (u: Unit) => strength([u]) < 0.75 ? 0 : atBase(u) ? 2 : 1
    pool.sort((a, b) => rank(b) - rank(a) || strength([b]) - strength([a]) || Number(atBase(b)) - Number(atBase(a)))
    for (const u of pool.slice(0, count)) result.push({ name: u.id, units: [u], substitute: false, eligible: atBase(u) })
  }
  return result
}

function takeTransport(s: Game, r: Entry, departing: Set<string>): Trucks | null {
  if (!r.transport) return {}
  // Work in half-points. Check a complete manifest before debiting anything.
  let needed = 2 * (s.logistics ? r.transport.truck_value : r.transport.motorisation)
  const fleet = Object.entries(s.registers.transport.trucks).flatMap(([key, t]) => {
    const u = s.units[key]
    if (u?.status !== 'active' || u.side !== 'cw' || !atBase(u)) return []
    const priority = t.host && departing.has(t.host) ? 0 : !t.host ? 1 : 2
    return [{ u, type: t.type, cost: { light: 1, medium: 2, heavy: 4 }[t.type], priority, qty: 0 }]
  }).sort((a, b) => a.priority - b.priority || b.cost - a.cost)
  for (const item of fleet) {
    item.qty = Math.min(item.u.toe, Math.floor(needed / item.cost))
    needed -= item.qty * item.cost
  }
  if (needed) {
    // "At least" permits the smallest excess if the exact mix is impossible.
    const extra = fleet.filter(t => t.qty < t.u.toe).sort((a, b) => a.cost - b.cost)[0]
    if (!extra || extra.cost < needed) return null
    extra.qty++
  }
  const manifest: Trucks = {}
  for (const { u, qty, type } of fleet) {
    if (!qty) continue
    manifest[type] = (manifest[type] ?? 0) + qty
    truckLoss(s, u, qty, u.hex, true)
    if (qty === u.toe) configure(s, u, 'convoy', null)
    lose(u, qty)
    if (!u.toe) u.status = 'withdrawn'
  }
  return manifest
}

// §4.44b, Commonwealth unassigned artillery note b and anti-tank note b.
// The second 11 RHA counter is an equipment change, never a second unit.
function planRefit(s: Game, id: string): Refit | null {
  const u = s.units[id], f = s.registers.forces, log = s.world?.landTrack
  if (!s.world || s.scenario === 'last-chance' || s.phase !== 'reorganization' || !u ||
    u.side !== 'cw' || u.status !== 'active' || !cairo.includes(u.hex) || log?.refits[id]) return null
  const parts = counterBlocks(s, u)
  if (id === at102) {
    const guns = parts.reduce((n, p) => n + (p.type === 'anti-tank' && p.model !== deacon ? p.points : 0), 0)
    const lots: Record<string, number> = {}
    let points = 0
    for (const l of Object.values(f.lots)) {
      if (l.model !== deacon || l.target !== id || l.side !== 'cw' || l.hex !== u.hex ||
          !l.ready || l.trainer || l.state !== 'landed' || l.upgrade) continue
      const count = Math.min(guns - points, l.quantity - l.locked)
      if (count > 0) {
        lots[l.id] = count
        points += count
      }
    }
    return points ? { finish: index(s) + 5, points, lots } : null
  }
  if (!/^unit:cw:\d+-rha(?:-1-armd-div)?$/.test(id) || log?.bishop || s.units['unit:cw:11-rha'] ||
    Object.keys(log?.refits ?? {}).some(key => key !== at102)) return null
  let p = f.assigned[id]
  while (p && s.units[p]?.status === 'active' && oaCounters.get(p)?.organisation !== 'armoured-division') p = f.assigned[p]
  if (!p || s.units[p]?.status !== 'active') return null
  const points = Math.min(6, parts.find(b => b.model === towed)?.points ?? 0)
  const finish = index(s) + 11
  if (!points || finish < index({ turn: id === rha11 ? 92 : 94, stage: 3 })) return null
  return { finish, points, lots: {} }
}

export function canRefit(s: Game, id: string) {
  return !!planRefit(s, id)
}

export function startRefit(s: Game, id: string): void {
  const plan = planRefit(s, id)
  check(plan, '§4.44b Ineligible refit, date, assignment or replacement stock')
  for (const [key, n] of Object.entries(plan.lots)) s.registers.forces.lots[key].locked += n
  ledger(s).refits[id] = plan
}

function finishRefits(s: Game) {
  const log = ledger(s), f = s.registers.forces
  for (const [id, plan] of Object.entries(log.refits)) {
    const u = s.units[id]
    const continuous = u.status === 'active' && cairo.includes(u.hex) && !u.railUsed &&
      Object.entries(plan.lots).every(([key, n]) => {
        const l = f.lots[key]
        return l && l.hex === u.hex && l.ready && l.target === id && l.quantity >= n && l.locked >= n
      })
    if (continuous && index(s) < plan.finish) continue
    delete log.refits[id]
    for (const [key, n] of Object.entries(plan.lots)) {
      const l = f.lots[key]
      if (l) l.locked = Math.max(0, l.locked - n)
    }
    if (!continuous) continue
    let converted = 0
    for (const b of counterBlocks(s, u)) {
      if (id === at102 ? b.type !== 'anti-tank' || b.model === deacon : b.model !== towed) continue
      const n = Math.min(plan.points - converted, b.points)
      if (!n) break
      u.toe -= n
      removeCounterPoints(s, u, b.model, n)
      if (id === at102) receiveRepaired(s, 'cw', u.hex, 'gun', b.model, n)
      converted += n
    }
    if (id === at102) {
      let left = converted
      for (const [key, n] of Object.entries(plan.lots)) {
        const l = f.lots[key]
        const taken = Math.min(left, n)
        l.quantity -= taken
        left -= taken
        if (!l.quantity) delete f.lots[key]
      }
    } else {
      log.bishop = id
      // The free Bishop grant uses strength at the *start* of the course.
      converted = Math.min(plan.points, u.maxToe - u.toe)
    }
    if (converted) {
      u.toe += converted
      addEquipment(s, u, id === at102 ? deacon : bishop, converted)
    }
  }
}

/** R-155: arrival in the last movement of the printed OpStage is in time. */
export function withdrawals(s: Game): void {
  if (!s.world || !inScenario(s) || s.phase !== 'stageEnd') return
  const log = ledger(s), now = index(s)
  if (log.withdrawalsAt === now) return
  log.withdrawalsAt = now
  finishRefits(s)
  for (const { r, units } of track().schedule) {
    if (r.kind !== 'withdraws' || stamp(r) !== now) continue
    // A blockade cannot postpone a unit past its mandatory withdrawal.
    log.pending = log.pending.filter(entry => {
      if (!entry.counters.length) return true
      entry.counters = entry.counters.filter(id => {
        if (!units.includes(id)) return true
        s.registers.forces.forfeited.push(id)
        const u = s.units[id]
        if (u?.status === 'withdrawn') lose(u, u.toe)
        return false
      })
      return entry.counters.length > 0
    })
    const groups = parties(s, r)
    const leaving = new Set(groups.filter(g => g.eligible).flatMap(g => g.units.map(u => u.id)))
    const manifest = leaving.size ? takeTransport(s, r, leaving) : null
    if (manifest) log.transport[now] = manifest
    const gone = new Set<string>()
    for (const g of groups) {
      const passed = g.eligible && !!manifest
      if (passed && g.substitute) log.away[g.name] = g.units.map(u => u.id)
      for (const u of g.units) {
        gone.add(u.id)
        if (passed) {
          u.status = 'withdrawn'
          if (!g.substitute) log.away[u.id] = [u.id]
        } else {
          s.registers.forces.forfeited.push(u.id)
          lose(u, u.toe)
        }
      }
    }
    unlink(s, gone)
  }
}
