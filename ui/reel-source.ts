/** Trusted Node-only projection. Both the offline exporter and live host
 * replay accepted decisions in order. The browser gets no engine state. */
import { calendar, catalog } from '../src/calendar.ts'
import { nextPlayer, runAction, startGame } from '../src/gameplay.ts'
import { graph } from '../src/graph.ts'
import { logSchema, stateHash, type LogEntry } from '../src/match.ts'
import { phases, type Game, type Side, type Unit } from '../src/model.ts'
import { flightCounter } from '../src/play/air.ts'
import { diceSince } from '../src/random.ts'
import { isReplacement } from '../src/rules/forces.ts'
import { firstLine } from '../src/rules/transport.ts'
import { oaCounters } from '../src/setup/oa.ts'
import { table } from '../src/setup/scenario.ts'
import { cells } from '../src/world/map.ts'
import { finalFacts } from '../src/world/victory.ts'
import {
  emptyStats, flag, type AirGroup, type Conditions, type DepotRow, type ForceStats, type PackedReel,
  type Equipment, type Tick, type UnitInfo, type UnitRow, type Vessel, type VictoryInputs,
} from './reel.ts'

export const dates = Array.from({ length: 111 }, (_, i) => calendar(i + 1).label)
const phaseTitles = Object.fromEntries(phases.map(p => [p, graph[p].title])) as PackedReel['phaseTitles']

function verifyDice(s: Game, before: number, expected: number[]) {
  const actual = diceSince(s, before)
  if (actual.length !== expected.length || actual.some((die, i) => die !== expected[i])) {
    throw new Error('Recorded dice differ from generated rolls')
  }
}

class Dictionary<T> {
  readonly rows: T[] = []
  readonly #codes = new Map<string, number>()
  intern(value: T) {
    const key = JSON.stringify(value)
    let index = this.#codes.get(key)
    if (index === undefined) {
      index = this.rows.length
      this.rows.push(value)
      this.#codes.set(key, index)
    }
    return index
  }
}

// Most positions differ only in phase, so don't stringify every unit or
// clone the global game at every pass. Compare flat values, intern changed
// rows once and store edits as pairs of slot address and replacement code.
class Ledger<Row extends unknown[]> {
  readonly ids: string[] = []
  readonly table = new Dictionary<Row>()
  readonly #kind: number
  readonly #slots = new Map<string, number>()
  readonly #seen: number[] = []
  readonly #last: (Row | undefined)[] = []
  constructor(kind: number) { this.#kind = kind }

  /** Returns the previous row on change, null on arrival, undefined if identical. */
  record(id: string, row: Row, rev: number, patch: number[]): Row | null | undefined {
    let i = this.#slots.get(id)
    if (i === undefined) {
      i = this.ids.length
      this.ids.push(id)
      this.#slots.set(id, i)
    }
    this.#seen[i] = rev
    const previous = this.#last[i]
    if (previous) {
      let k = 0
      while (k < row.length && row[k] === previous[k]) k++
      if (k === row.length) return
    }
    const code = this.table.intern(row)
    this.#last[i] = this.table.rows[code]
    patch.push(3 * i + this.#kind, code + 1)
    return previous ?? null
  }

  removeMissing(rev: number, patch: number[]) {
    for (let i = 0; i < this.#seen.length; i++) {
      if (this.#seen[i] === rev || !this.#last[i]) continue
      this.#last[i] = undefined
      patch.push(3 * i + this.#kind, 0)
    }
  }
}

const titleCase = (s: string) => s.replace(/([a-z])([A-Z])/g, '$1 $2')
  .replaceAll(/[-:_]+/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase())
function label(s: Game, id: string): UnitInfo {
  const oa = oaCounters.get(id)
  if (oa) return [id, oa.name, oa.abbreviation || oa.name, oa.formationName]
  const u = s.units[id], t = s.registers.transport.trucks[id]
  if (isReplacement(s, u)) return [id, titleCase(u.kind) + ' replacements', 'RP', 'Replacements']
  if (s.registers.prisoners.guards[id]) return [id, 'Prisoner guard', 'Guard', '']
  if (t) return [id, titleCase(t.type) + ' trucks', titleCase(t.type) + ' Trk', 'Motor transport']
  if (u.kind === 'sgsu') return [id, 'Squadron ground support ' + id.split(':').at(-1), 'SGSU', 'Air support']
  const name = titleCase(id.replace(/^(unit:)?(axis|cw|de|it):/, ''))
  return [id, name, name, '']
}

/** Mirrors opposingMap in src/observation.ts. Rebuilding two entire views
 * per action would serialize tens of gigabytes over a campaign. Tests compare
 * this restricted field projection to both real views, including markers. */
function groundRow(s: Game, u: Unit, passengers: Set<string>, equipment: number): UnitRow {
  const { transport, forces, recon, prisoners } = s.registers
  const id = u.id, truck = transport.trucks[id]
  const attached = forces.attached[id] ?? null
  let flags = (u.italian ? flag.italian : 0) | (u.motorized ? flag.motorized : 0)
    | (u.pinned ? flag.pinned : 0) | (u.engaged ? flag.engaged : 0)
    | (u.railUsed ? flag.railUsed : 0) | (u.airPinned ? flag.airPinned : 0)
  if (recon.raiders[id]?.hidden || recon.escort?.sas === id) flags |= flag.hidden
  if (passengers.has(id)) flags |= flag.embarked
  if (u.status === 'active' && !(flags & (flag.hidden | flag.embarked)) && cells.has(u.hex) &&
      !isReplacement(s, u) && !transport.abandoned[id] && !(attached && s.units[attached]?.status === 'active')) {
    if (prisoners.guards[id]) flags |= flag.guard
    else if (u.kind !== 'truck') flags |= flag.face
    else if (!firstLine(s, u) && truck?.duty !== 'supply') flags |= flag.convoy
  }
  const st = u.stock, cargo = truck?.cargo
  return [
    u.hex, u.side, u.kind, u.status, flags, u.toe, u.maxToe, u.cp, u.cpa, u.cohesion, u.morale,
    u.stacking, u.reserve, u.work, st.fuel, st.ammo, st.water, st.stores, attached, truck?.host ?? null,
    forces.guns[id]?.quantity ?? 0, cargo?.fuel ?? 0, cargo?.ammo ?? 0, cargo?.water ?? 0, cargo?.stores ?? 0,
    equipment, truck?.origin ?? null,
  ]
}

function vessels(s: Game) {
  const fleet: Vessel[] = [], passengers = new Set<string>()
  for (const v of Object.values(s.registers.fleet.ships)) {
    if (v.passenger) passengers.add(v.passenger)
    if (v.guns && !v.crossing) fleet.push({ side: 'cw', id: v.name, name: v.name, hex: v.hex })
  }
  for (const b of Object.values(s.registers.fleet.boats)) {
    if (cells.has(b.hex)) fleet.push({ side: 'axis', id: b.id, name: 'Coastal craft ' + b.id, hex: b.hex })
  }
  return { fleet, passengers }
}

/** Undamaged aircraft grouped by base or airborne mission target. Boxes,
 * offshore targets and named lanes are retained in the same coordinates
 * as the game, without inventing map positions for them. */
function aircraft(s: Game) {
  const a = s.registers.air
  const counts = new Map<string, AirGroup>()
  for (const id in a.planes) {
    const p = a.planes[id]
    if (p.damage) continue
    const airborne = p.flight?.status === 'flying'
    const hex = airborne ? p.flight!.target : a.bases[p.base]?.hex ?? p.base
    const kind = airborne ? flightCounter(p).kind : a.squadrons[p.squadron]?.kind ??
      (p.kind === 'transport' ? 'transport' : p.kind.startsWith('fighter') ? 'fighter' : 'bomber')
    const key = p.side + (airborne ? '+' : '-') + kind + ':' + hex + ':' + p.model + ':' + (p.designation ?? '')
    const known = counts.get(key)
    if (known) known.count++
    else counts.set(key, { side: p.side, hex, kind, count: 1, airborne, model: p.model,
      designation: p.designation ?? titleCase(p.model.split(':').at(-1)!) })
  }
  return [...counts.values()]
}

type Weapon = { id: string, weapon: string, class: string }
const weapons = new Map((table('weapon-systems').rows as Weapon[]).map(row => [row.id, row]))

// Holdings can change during play. In particular a captured tank can have
// a different nationality from the unit that is currently operating it.
class EquipmentIndex {
  readonly rows: Equipment[][] = [[]]
  readonly #codes = new Map<string, number>()
  record(s: Game, id: string) {
    const holdings = s.registers.oa?.[id]?.holdings
    if (!holdings?.length) return 0
    let key = ''
    for (const h of holdings) if (h.points && (h.weapon.startsWith('weapon:') || h.weapon === 'armoured-car')) {
      key += h.weapon + '=' + h.points + '|'
    }
    if (!key) return 0
    const prior = this.#codes.get(key)
    if (prior !== undefined) return prior
    const models: Equipment[] = []
    for (const { weapon, points } of holdings) {
      if (!points) continue
      const row = weapons.get(weapon)
      if (row) models.push({ weapon, points, name: row.weapon, type: row.class })
      else if (weapon === 'armoured-car') models.push({ weapon, points, name: 'Armored car', type: 'recce' })
    }
    const index = this.rows.length
    this.rows.push(models.sort((a, b) => b.points - a.points))
    this.#codes.set(key, index)
    return index
  }
}

class Index {
  readonly equipment = new EquipmentIndex()
  readonly units = new Ledger<UnitRow>(0)
  readonly depots = new Ledger<DepotRow>(1)
  readonly control = new Ledger<[Side]>(2)
  readonly identities: UnitInfo[] = []
  readonly weather = new Dictionary<Conditions>()
  readonly air = new Dictionary<AirGroup[]>()
  readonly fleet = new Dictionary<Vessel[]>()
  readonly stats = new Dictionary<Record<Side, ForceStats>>()
  readonly ticks: Tick[] = []
  readonly #totals = { axis: emptyStats(), cw: emptyStats() }
  constructor() {
    this.control.table.intern(['axis'])
    this.control.table.intern(['cw'])
  }

  capture(s: Game) {
    const rev = this.ticks.length
    const patch: number[] = []
    const { fleet, passengers } = vessels(s)
    const totals = this.#totals
    totals.axis.toe = totals.cw.toe = totals.axis.replacements = totals.cw.replacements = 0
    for (const id in s.units) {
      const u = s.units[id]
      const row = groundRow(s, u, passengers, this.equipment.record(s, id))
      const old = this.units.record(id, row, rev, patch)
      if (this.identities.length < this.units.ids.length) this.identities.push(label(s, id))
      if (u.kind === 'truck' || u.kind === 'sgsu' || u.kind === 'recovery' ||
          u.kind === 'raider' || isReplacement(s, u)) continue
      const side = totals[u.side]
      const now = u.status === 'active' ? u.toe : 0
      side.toe += now
      if (!rev || old === undefined) continue
      if (!old || old[1] !== u.side) side.arrived += now
      else if (u.status !== 'withdrawn') {
        const before = old[3] === 'active' ? old[5] : 0
        if (now < before) side.reduced += before - now
        else side.restored += now - before
      }
    }
    this.units.removeMissing(rev, patch)
    const changed = patch.length / 2
    for (const lot of Object.values(s.registers.forces.lots)) {
      if (lot.state === 'landed' && lot.kind !== 'truck') totals[lot.side].replacements += lot.quantity
    }
    for (const id in s.depots) {
      const d = s.depots[id], st = d.stock
      this.depots.record(id, [d.hex, d.side, d.kind, cells.has(d.hex), st.fuel, st.ammo, st.water, st.stores], rev, patch)
    }
    this.depots.removeMissing(rev, patch)
    const control = s.world!.control
    for (const hex in control) this.control.record(hex, [control[hex]], rev, patch)
    this.control.removeMissing(rev, patch)
    const command = s.registers.command.hex
    const clock = this.weather.intern({
      phasing: s.phasing, first: s.first, initiative: s.initiative, repeat: s.repeat, weather: { ...s.weather },
      rommel: s.rommel, commandHex: s.rommel === 'present' && command && cells.has(command) ? command : null,
    })
    const stats = this.stats.intern({ axis: { ...totals.axis }, cw: { ...totals.cw } })
    this.ticks.push([clock, this.air.intern(aircraft(s)), this.fleet.intern(fleet), stats, patch])
    return changed
  }
}

type Data = Record<string, unknown>
const text = (x: unknown) => typeof x === 'string' ? x : null
const fields = (x: unknown) => x && typeof x === 'object' ? x as Data : {}
const first = (x: unknown) => Array.isArray(x) ? x[0] as unknown : null
function location(s: Game, id: string | null) {
  if (!id) return null
  const a = s.registers.air, p = a.planes[id], v = s.registers.fleet.ships[id]
  return s.units[id]?.hex ?? s.depots[id]?.hex ?? s.registers.forces.lots[id]?.hex ??
    a.bases[p?.base ?? id]?.hex ?? v?.hex ?? (cells.has(id) ? id : null)
}
function subject(s: Game, entry: LogEntry) {
  const d: Data = entry.data
  const gun = fields(first(d.guns)), party = fields(first(d.parties))
  const unit = text(d.unit) ?? text(d.truck) ?? text(d.engineer) ?? text(d.ship) ?? text(d.lot) ??
    text(d.raider) ?? text(d.plane) ?? text(first(d.planes)) ?? text(gun.unit) ?? text(party.unit) ??
    text(first(d.units)) ?? text(first(d.ships)) ?? text(d.depot)
  const start = location(s, unit) ?? location(s, text(d.from)) ?? location(s, text(d.source))
  const aim = text(fields(d.target).hex) ?? text(d.target) ?? text(d.to) ?? text(d.destination) ??
    text(d.at) ?? text(d.hex) ?? text(d.depot)
  return { unit, from: start, target: location(s, aim) ?? aim }
}

function summary(entry: LogEntry): string {
  const { data, name, phase } = entry
  switch (name) {
    case 'pass': return graph[phase].title
    case 'railPlan': return 'Schedule water train for ' + data.turn + '.' + data.stage
    case 'declare': return (data.first === 'axis' ? 'Axis' : 'Commonwealth') + ' moves first'
    case 'select': return 'Select ' + (graph[text(data.segment) as Game['phase']]?.title ?? data.segment)
    case 'air.assign': return data.mission==='recon' ? 'Assign reconnaissance' :
      'Assign ' + titleCase(text(data.mission) ?? 'air mission').toLowerCase()
    case 'movement.move': return 'Move formation'
    case 'movement.react': return 'React to movement'
    case 'combat.barragePlan': return 'Plan barrage'
    case 'combat.assault': return 'Resolve close assault'
    case 'transport.move': return 'Move convoy'
    case 'transport.unload': return 'Unload ' + data.amount + ' ' + data.resource
    case 'setup.load': return 'Load truck convoy'
    default: return titleCase(name.replaceAll('.', ' '))
  }
}

function stamp(s: Game) {
  return { turn: s.turn, stage: s.stage, phase: s.phase, actor: nextPlayer(s) }
}

/** Start with a verified prefix (possibly just setup). No observation of a
 * draft or a refused order can affect this separate, forward-only replay. */
export class ReelCompiler {
  readonly reel: PackedReel
  readonly #game: Game
  readonly #index = new Index()

  constructor(input: unknown) {
    const log = logSchema.parse(input)
    const s = this.#game = startGame(log.options)
    verifyDice(s, 0, log.setupDice)
    const index = this.#index
    index.capture(s)
    this.reel = {
      version: 1, title: catalog[log.options.scenario].title, options: log.options, hash: '', result: null,
      victory: null, setupDice: log.setupDice, actions: [], phaseTitles: { ...phaseTitles }, end: stamp(s),
      units: index.identities, depots: index.depots.ids, hexes: index.control.ids, ticks: index.ticks,
      unitRows: index.units.table.rows, depotRows: index.depots.table.rows, equipment: index.equipment.rows,
      conditions: index.weather.rows, air: index.air.rows, fleet: index.fleet.rows, stats: index.stats.rows,
    }
    for (const entry of log.actions) this.append(entry)
    this.verify(log.stateHash)
  }

  append(entry: LogEntry) {
    const s = this.#game, { actions } = this.reel
    const revision = actions.length + 1
    try {
      if (s.turn !== entry.turn || s.stage !== entry.stage || s.phase !== entry.phase) {
        throw new Error('Out-of-sequence action')
      }
      const { unit, from, target } = subject(s, entry)
      const plane=unit ? s.registers.air.planes[unit] : undefined
      const airframe=plane && {model:plane.model,designation:plane.designation??titleCase(plane.model.split(':').at(-1)!)}
      const before = s.world!.draws
      runAction(s, { name: entry.name, actor: entry.actor, data: entry.data })
      verifyDice(s, before, entry.dice)
      const changed = this.#index.capture(s)
      const at = location(s, unit)
      const to = at && at !== from ? at : null
      actions.push({ ...entry, revision, summary: summary(entry), unit, ...(airframe && {airframe}),
        from, to, target: target ?? to, changed })
      this.reel.end = stamp(s)
      this.reel.hash = ''
      if (s.result) {
        this.reel.result = s.result
        this.reel.victory = finalFacts(s) as VictoryInputs
      }
    } catch (error) {
      throw new Error('Action ' + revision + ' (' + entry.name + ') failed. ' +
        (error instanceof Error ? error.message : String(error)), { cause: error })
    }
  }

  verify(expected: string) {
    const hash = stateHash(this.#game)
    if (hash !== expected) throw new Error('Replay ended with a different state hash')
    this.reel.hash = hash
  }
}

export function compileReel(input: unknown): PackedReel {
  return new ReelCompiler(input).reel
}
