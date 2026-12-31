/**
 * Browser reader for a trusted spectator projection. Type imports disappear
 * when bundled. Only the Node compiler imports the engine at runtime.
 *
 * Revision zero is the opening position. Revision n follows actions[n - 1],
 * including every automatic consequence. A frame's clock and actor describe
 * the NEXT decision. The event timeline keeps the clock at issue time.
 */
import type { ResolvedConfig } from '../src/gameplay.ts'
import type { LogEntry } from '../src/match.ts'
import type { Depot, Game, Moment, Phase, Side, Stock, Unit } from '../src/model.ts'
import type { Verdict } from '../src/victory.ts'
export type { Phase, Side, Stock, UnitKind } from '../src/model.ts'

export interface Equipment { weapon: string, name: string, points: number, type: string }
type Origin = 'italian' | 'cw' | 'german' | null

export interface ReelAction extends LogEntry {
  revision: number
  summary: string
  /** Primary selected counter, airframe or vessel, when one was named. */
  unit: string | null
  /** Type of the first aircraft named by this order at the time of issue. */
  airframe?: {model:string, designation:string}
  from: string | null
  to: string | null
  target: string | null
  /** All changed ground records, including automatic effects. See affected(). */
  changed: number
}
export type ReelUnit = Pick<Unit, 'id' | 'side' | 'hex' | 'kind' | 'status' | 'toe' | 'maxToe' | 'cohesion' |
  'cp' | 'cpa' | 'morale' | 'stock' | 'stacking' | 'pinned' | 'engaged' | 'italian' | 'motorized' |
  'reserve' | 'railUsed' | 'work'> & {
  name: string
  abbr: string
  formation: string
  attached: string | null
  host: string | null
  cargo: Stock
  /** Named weapon holdings at this instant, in TOE points. */
  equipment: Equipment[]
  truckOrigin: Origin
  /** Auxiliary guns are separate from the unit's own TOE. */
  guns: number
  airPinned: boolean
  embarked: boolean
  hidden: boolean
  /** True when the opposing player may see this counter's face. */
  visible: boolean
  /** Private numbers are zero and private links are absent on masked rows. */
  masked: boolean
}
export interface ReelDepot extends Depot { masked: boolean }
export interface AirGroup {
  side: Side
  hex: string
  model: string
  designation: string
  kind: 'fighter' | 'bomber' | 'transport'
  count: number
  /** Flying mission at its objective, otherwise grouped by recorded base. */
  airborne: boolean
}
/** Warships still in play at a station and coastal boats on the map.
 * A ship in transit between stations has no invented intermediate hex. */
export interface Vessel { id: string, name: string, side: Side, hex: string }
export interface ForceStats {
  /** Active land TOE excluding trucks, ground crews, raiders, recovery and temporary defenders. */
  toe: number
  /** Gross observed counter reductions, including captures and transfers. Not a casualty roll. */
  reduced: number
  /** Gross observed increases on existing counters, including returns. */
  restored: number
  /** Active strength of new land counters seen since deployment. */
  arrived: number
  /** Current landed non-truck replacement points. */
  replacements: number
}
type Stamp = Moment & { phase: Phase, actor: Side | null }
export type ReelStage = Moment & { revision: number }
export type VictoryInputs = Record<string, unknown> & { control?: Record<string, Side | null> }
export interface Frame extends Stamp {
  revision: number
  phasing: Side | null
  initiative: Side | null
  first: Side | null
  repeat: boolean
  weather: Game['weather']
  rommel: Game['rommel']
  commandHex: string | null
  control: Record<string, Side>
  /** All records including off-map locations and inactive dispositions. */
  units: ReelUnit[]
  depots: ReelDepot[]
  air: AirGroup[]
  fleet: Vessel[]
  stats: Record<Side, ForceStats>
  result: Verdict | null
  /** Adjudicated inputs only at the end of an omniscient game. */
  victory: VictoryInputs | null
}

// Immutable, interned row dictionaries. Keep the transport plain JSON so a
// build tool may gzip a single script, use a worker or embed the data inline.
export type UnitInfo = [id: string, name: string, abbr: string, formation: string]
export type UnitRow = [
  hex: string, side: Side, kind: Unit['kind'], status: Unit['status'], flags: number,
  toe: number, maxToe: number, cp: number, cpa: number, cohesion: number, morale: number,
  stacking: number, reserve: Unit['reserve'], work: Unit['work'],
  fuel: number, ammo: number, water: number, stores: number,
  attached: string | null, host: string | null, guns: number,
  cargoFuel: number, cargoAmmo: number, cargoWater: number, cargoStores: number,
  equipment: number, truckOrigin: Origin,
]
export type DepotRow = [
  hex: string, side: Side, kind: Depot['kind'], onMap: boolean,
  fuel: number, ammo: number, water: number, stores: number,
]
export const flag = {
  italian: 1, motorized: 2, pinned: 4, engaged: 8, embarked: 16, hidden: 32, face: 64,
  convoy: 128, guard: 256, railUsed: 512, airPinned: 1024,
} as const
export const emptyStats = (): ForceStats => ({ toe: 0, reduced: 0, restored: 0, arrived: 0, replacements: 0 })

export type Conditions = Pick<Frame, 'phasing' | 'first' | 'initiative' | 'repeat' | 'weather' | 'rommel' | 'commandHex'>
// Each patch contains (address, value) pairs. Addresses 3i + 0, + 1 and + 2
// select a counter, supply site and ownership slot respectively. Zero drops a
// record. Positive codes select dictionary row code - 1 or Axis (1) / CW (2).
export type Tick = [conditions: number, air: number, fleet: number, stats: number, patch: number[]]
export interface PackedReel {
  version: 1
  title: string
  options: ResolvedConfig
  hash: string
  result: Verdict | null
  victory: VictoryInputs | null
  phaseTitles: Record<Phase, string>
  setupDice: number[]
  actions: ReelAction[]
  end: Stamp
  units: UnitInfo[]
  depots: string[]
  hexes: string[]
  unitRows: UnitRow[]
  equipment: Equipment[][]
  depotRows: DepotRow[]
  conditions: Conditions[]
  air: AirGroup[][]
  fleet: Vessel[][]
  stats: Record<Side, ForceStats>[]
  ticks: Tick[]
}

// A live update appends to the same dictionaries used by the offline file.
// The receipt count is an unambiguous cursor, even when no counter moved.
const columns = ['actions', 'ticks', 'units', 'depots', 'hexes', 'unitRows', 'equipment',
  'depotRows', 'conditions', 'air', 'fleet', 'stats'] as const
type Column = typeof columns[number]
export type ReelPosition = Record<Column, number>
export type ReelUpdate = Pick<PackedReel, Column | 'end' | 'result' | 'victory' | 'hash'> & { from: number }

export function position(reel: PackedReel): ReelPosition {
  return Object.fromEntries(columns.map(k => [k, reel[k].length])) as ReelPosition
}

export function updateSince(reel: PackedReel, at: ReelPosition): ReelUpdate {
  const rows = Object.fromEntries(columns.map(k => [k, reel[k].slice(at[k])])) as Pick<PackedReel, Column>
  return { from: at.actions, ...rows, end: reel.end, result: reel.result, victory: reel.victory, hash: reel.hash }
}

const stride = 128
type Cursor = [Int32Array, Int32Array, Int32Array]
function apply(cursor: Cursor, patch: number[]) {
  for (let k = 0; k < patch.length; k += 2) {
    const address = patch[k]
    cursor[address % 3][Math.floor(address / 3)] = patch[k + 1]
  }
}
// Counters and control slots can arrive after a checkpoint was stored.
function copy(raw: PackedReel, cursor?: Cursor): Cursor {
  const out: Cursor = [new Int32Array(raw.units.length), new Int32Array(raw.depots.length), new Int32Array(raw.hexes.length)]
  if (cursor) for (let k = 0; k < out.length; k++) out[k].set(cursor[k])
  return out
}
const supplies = (fuel = 0, ammo = 0, water = 0, stores = 0): Stock => ({ fuel, ammo, water, stores })

function decodeUnit([id, name, abbr, formation]: UnitInfo, r: UnitRow, equipment: Equipment[]): ReelUnit {
  const flags = r[4]
  return {
    id, name, abbr, formation, hex: r[0], side: r[1], kind: r[2], status: r[3],
    toe: r[5], maxToe: r[6], cp: r[7], cpa: r[8], cohesion: r[9], morale: r[10],
    stacking: r[11], reserve: r[12], work: r[13], stock: supplies(r[14], r[15], r[16], r[17]),
    attached: r[18], host: r[19], guns: r[20], cargo: supplies(r[21], r[22], r[23], r[24]),
    equipment: equipment.map(e => ({ ...e })), truckOrigin: r[26],
    italian: !!(flags & flag.italian), motorized: !!(flags & flag.motorized),
    pinned: !!(flags & flag.pinned), engaged: !!(flags & flag.engaged),
    embarked: !!(flags & flag.embarked), hidden: !!(flags & flag.hidden), visible: !!(flags & flag.face),
    railUsed: !!(flags & flag.railUsed), airPinned: !!(flags & flag.airPinned), masked: false,
  }
}

function contact([id, name, abbr]: UnitInfo, r: UnitRow): ReelUnit | null {
  const [hex, side, kind, , flags] = r
  const convoy = !!(flags & flag.convoy), guard = !!(flags & flag.guard)
  if (!(flags & flag.face) && !convoy && !guard) return null
  const marker = convoy ? 'Convoy' : guard ? 'Guard' : null
  return {
    id: marker ? 'contact:' + side + ':' + marker + ':' + hex : id,
    name: marker ?? name, abbr: marker ?? abbr, formation: '', side, hex,
    kind: convoy ? 'truck' : guard ? 'infantry' : kind, status: 'active',
    toe: 0, maxToe: 0, cp: 0, cpa: 0, cohesion: 0, morale: 0, stacking: marker ? 0 : r[11],
    reserve: 0, work: null, stock: supplies(), cargo: supplies(), attached: null, host: null,
    guns: 0, italian: false, motorized: false, pinned: false, engaged: false, embarked: false,
    hidden: false, visible: true, railUsed: false, airPinned: false, masked: true, equipment: [], truckOrigin: null,
  }
}

/**
 * Full log reader for a trusted spectator, never a player's capability.
 * Side views apply the engine counter visibility policy at compilation.
 * Enemy aircraft, non-unit markers such as wrecks and remote reports are
 * omitted. The timeline, hash, options, setup rolls and affected IDs remain
 * omniscient. A side filter is for display only.
 */
export class Reel {
  readonly #raw: PackedReel
  readonly #checkpoints: Cursor[] = []
  #cursor: Cursor
  readonly actions: ReelAction[]
  readonly options: ResolvedConfig
  get hash() { return this.#raw.hash }
  get result() { return this.#raw.result }
  readonly title: string
  readonly phaseTitles: Record<Phase, string>
  readonly setupDice: number[]
  readonly stages: ReelStage[] = []

  constructor(raw: PackedReel) {
    if (raw.version !== 1 || raw.ticks.length !== raw.actions.length + 1) throw new Error('Invalid reel index')
    this.#raw = raw
    this.actions = raw.actions
    this.options = raw.options
    this.title = raw.title
    this.phaseTitles = raw.phaseTitles
    this.setupDice = raw.setupDice
    this.#cursor = copy(raw)
    this.#index(0)
  }

  append(delta: ReelUpdate) {
    const raw = this.#raw
    if (delta.from !== this.actions.length || delta.ticks.length !== delta.actions.length ||
        delta.actions.some((a, i) => a.revision !== delta.from + i + 1)) {
      throw new Error('Non-contiguous spectator update')
    }
    for (const key of columns) {
      const target: unknown[] = raw[key]
      for (const row of delta[key]) target.push(row)
    }
    raw.end = delta.end
    raw.hash = delta.hash
    raw.result = delta.result
    raw.victory = delta.victory
    if (delta.units.length || delta.depots.length || delta.hexes.length) this.#cursor = copy(raw, this.#cursor)
    this.#index(delta.from + 1)
  }

  #index(start: number) {
    const raw = this.#raw
    for (let i = start; i < raw.ticks.length; i++) {
      apply(this.#cursor, raw.ticks[i][4])
      if (i % stride === 0) this.#checkpoints.push(copy(raw, this.#cursor))
      const { turn, stage } = raw.actions[i] ?? raw.end
      const prior = this.stages.at(-1)
      if (!prior || prior.turn !== turn || prior.stage !== stage) this.stages.push({ turn, stage, revision: i })
    }
  }

  #tick(revision: number) {
    if (!Number.isInteger(revision) || revision < 0 || revision > this.actions.length) {
      throw new RangeError('Revision must be an integer from 0 to ' + this.actions.length)
    }
    return this.#raw.ticks[revision]
  }

  /** Changed counter IDs in a transition. Revision zero lists deployed IDs. */
  affected(revision: number) {
    const patch = this.#tick(revision)[4], ids: string[] = []
    for (let k = 0; k < patch.length; k += 2) {
      if (patch[k] % 3 === 0) ids.push(this.#raw.units[patch[k] / 3][0])
    }
    return ids
  }

  /** Reconstruct an independent snapshot by applying at most 127 small patches. */
  frame(revision: number, side?: Side): Frame {
    if (side !== undefined && side !== 'cw' && side !== 'axis') throw new RangeError('Invalid side')
    const raw = this.#raw
    const [conditions, air, fleet, stats] = this.#tick(revision)
    const block = Math.floor(revision / stride)
    const cursor = copy(raw, this.#checkpoints[block])
    for (let i = block * stride + 1; i <= revision; i++) apply(cursor, raw.ticks[i][4])
    const [troops, stores, ownership] = cursor
    const units: ReelUnit[] = [], depots: ReelDepot[] = [], control: Frame['control'] = {}
    const anonymous = new Set<string>()
    for (let i = 0; i < troops.length; i++) {
      if (!troops[i]) continue
      const row = raw.unitRows[troops[i] - 1]
      if (!side || row[1] === side) units.push(decodeUnit(raw.units[i], row, raw.equipment[row[25]]))
      else {
        const u = contact(raw.units[i], row)
        if (!u || anonymous.has(u.id)) continue
        anonymous.add(u.id)
        units.push(u)
      }
    }
    const opposing: string[] = []
    for (let i = 0; i < stores.length; i++) {
      if (!stores[i]) continue
      const [hex, owner, kind, onMap, fuel, ammo, water, materiel] = raw.depotRows[stores[i] - 1]
      if (!side || owner === side) {
        depots.push({ id: raw.depots[i], hex, side: owner, kind, stock: supplies(fuel, ammo, water, materiel), masked: false })
      } else if (onMap) opposing.push(hex)
    }
    let prior = '', ordinal = 0
    for (const hex of opposing.sort()) {
      ordinal = hex === prior ? ordinal + 1 : 1
      prior = hex
      depots.push({
        id: 'contact:dump:' + hex + ':' + ordinal, hex, side: side === 'axis' ? 'cw' : 'axis',
        kind: 'dump', stock: supplies(), masked: true,
      })
    }
    for (let i = 0; i < ownership.length; i++) {
      if (ownership[i]) control[raw.hexes[i]] = ownership[i] === 1 ? 'axis' : 'cw'
    }
    const { actor, phase, turn, stage } = this.actions[revision] ?? raw.end
    const clock = raw.conditions[conditions]
    const terminal = phase === 'finished'
    return {
      revision, actor, phase, turn, stage, ...clock, weather: { ...clock.weather }, control, units, depots,
      air: raw.air[air].filter(a => !side || a.side === side).map(a => ({ ...a })),
      fleet: raw.fleet[fleet].filter(v => side !== 'axis' || v.side === side || phase !== 'fleetAssignment')
        .map(v => ({ ...v })),
      stats: {
        axis: side === 'cw' ? emptyStats() : { ...raw.stats[stats].axis },
        cw: side === 'axis' ? emptyStats() : { ...raw.stats[stats].cw },
      },
      result: terminal ? structuredClone(raw.result) : null,
      victory: !side && terminal ? structuredClone(raw.victory) : null,
    }
  }
}
