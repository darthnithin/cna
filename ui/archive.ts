/** Time and counter indices. All replay navigation is read-only. An order
 * number always identifies the position AFTER that decision. */
import { Reel, type Frame, type PackedReel, type ReelAction, type ReelUnit, type ReelUpdate, type Side, type Stock, type UnitRow } from './reel.ts'

export const sides: Side[] = ['axis', 'cw']
export const sideName = { axis: 'Axis', cw: 'Commonwealth' }
export const commodities = ['fuel', 'ammo', 'water', 'stores'] as const
export const stockName = { fuel: 'Fuel', ammo: 'Ammo', water: 'Water', stores: 'Stores' }
export const kindName = {
  infantry: 'Infantry', armor: 'Armor', gun: 'Guns', recce: 'Reconnaissance', truck: 'Trucks', engineer: 'Engineers',
  hq: 'Headquarters', raider: 'Raiders', recovery: 'Recovery', sgsu: 'Air support', other: 'Other',
}
export const categories = {
  movement: 'Movement', combat: 'Combat', supply: 'Supply', air: 'Air', fleet: 'Naval', command: 'Command', routine: 'Procedure',
}
export type Category = keyof typeof categories
export const modes = { highlights: 'Highlights', orders: 'Orders', stages: 'Stages', actions: 'Every action' }
export type Mode = keyof typeof modes
export type Perspective = Side | undefined
export type Recording = { reel: PackedReel, dates: string[] }
export type Broadcast = Recording & { seats: Record<Side, string> }
export type Clock = { turn: number, stage: number }

export function category(a: ReelAction): Category {
  if (a.name === 'pass') {
    // The end of assault also releases pins and removes temporary
    // defenders on quiet turns. Those bookkeeping effects are not attacks.
    if (a.phase === 'barrage' && a.changed || ['assault','antiArmor','barrage'].includes(a.phase) && a.dice.length) return 'combat'
    return 'routine'
  }
  if (['select', 'declare', 'repeat', 'railPlan', 'railOutside'].includes(a.name)) return 'routine'
  if (/^(movement|recon|rail|towing)\./.test(a.name)) return 'movement'
  if (/^(combat|assault|barrage)\./.test(a.name)) return 'combat'
  if (/^(air|flak|plane|tactical|strategic)\.|^setup\.(plane|pilot|air)/i.test(a.name)) return 'air'
  if (/^(fleet|naval)\./.test(a.name)) return 'fleet'
  if (/^(transport|supply|convoy|shipping|truck|stock)\.|^setup\.(load|convoy|supplies|bonusSupply|returnSupply)/i.test(a.name)) return 'supply'
  return 'command'
}

export function titleAction(a: ReelAction) {
  if (a.name === 'pass' && category(a) === 'combat') {
    return a.phase === 'assault' ? 'Close assault' : a.phase === 'barrage' ? 'Barrage' : 'Anti-armor fire'
  }
  return a.summary
}

export const emptyStock = (): Stock => ({ fuel: 0, ammo: 0, water: 0, stores: 0 })
export function addStock(total: Stock, lot: Stock, sign = 1) {
  for (const k of commodities) total[k] += lot[k] * sign
  return total
}
export function inventory(f: Frame, side: Side) {
  const onboard = emptyStock(), cargo = emptyStock(), depots = emptyStock()
  for (const u of f.units) if (u.side === side && u.status === 'active' && !u.masked) {
    addStock(onboard, u.stock)
    addStock(cargo, u.cargo)
  }
  for (const d of f.depots) if (d.side === side && !d.masked && d.kind !== 'dummy') addStock(depots, d.stock)
  return { onboard, cargo, depots }
}
export function strength(u?: ReelUnit) {
  return u?.status === 'active' ? u.toe : 0
}
export function differences(before?: ReelUnit, after?: ReelUnit) {
  const out: string[] = []
  if (!after) return ['Removed']
  if (!before) return ['Arrived']
  if (before.masked || after.masked) return []
  if (before.status !== after.status) out.push(after.status)
  if (before.hex !== after.hex) out.push(before.hex + ' → ' + after.hex)
  const add = (name: string, delta: number) => {
    if (delta) out.push(name + ' ' + signed(delta))
  }
  add('TOE', strength(after) - strength(before))
  add('Cohesion', after.cohesion - before.cohesion)
  for (const k of commodities) {
    add(stockName[k], after.stock[k] - before.stock[k])
    add('Cargo ' + k, after.cargo[k] - before.cargo[k])
  }
  if (after.pinned !== before.pinned) out.push(after.pinned ? 'Pinned' : 'Unpinned')
  if (after.engaged !== before.engaged) out.push(after.engaged ? 'Engaged' : 'Disengaged')
  add('CP', after.cp - before.cp)
  add('Guns', after.guns - before.guns)
  if (before.attached !== after.attached) out.push('Attachment changed')
  return out
}
export function signed(n: number) { return n === 0 ? '0' : (n > 0 ? '+' : '−') + Math.abs(n).toLocaleString('en-US') }
export const bound = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
export function floorIndex<T>(rows: readonly T[], at: number, key: (row: T) => number) {
  let lo = -1, hi = rows.length
  while (hi > lo + 1) {
    const i = (lo + hi) >>> 1
    if (key(rows[i]) <= at) lo = i
    else hi = i
  }
  return lo
}
export function nextIndex(rows: readonly number[], rev: number, step: -1 | 1) {
  const i = floorIndex(rows, step === 1 ? rev : rev - 1, x => x)
  return rows[step === 1 ? i + 1 : i]
}

export interface Change {
  revision: number
  /** An explicit order naming this counter, rather than a phase effect. */
  order: boolean
  from: string | null
  to: string | null
  note: string
  /** Values on the counter after this entry. Costs are not inferred. */
  levels?: {
    toe: number
    stock: Stock
    cargo: Stock
  }
}

function levels(row: UnitRow): NonNullable<Change['levels']> {
  return {
    toe: row[3]==='active' ? row[5] : 0,
    stock: {fuel:row[14],ammo:row[15],water:row[16],stores:row[17]},
    cargo: {fuel:row[21],ammo:row[22],water:row[23],stores:row[24]},
  }
}

// Keep the packed row format localized here. Only build a history on
// inspection. Walking patches is much cheaper than materializing 33k frames.
function describeRow(old?: UnitRow, now?: UnitRow) {
  if (!now) return 'Removed'
  if (!old) return 'Arrival at ' + now[0]
  const notes: string[] = []
  if (old[3] !== now[3]) notes.push(now[3])
  if (old[0] !== now[0]) notes.push(old[0] + ' → ' + now[0])
  if (old[5] !== now[5]) notes.push('TOE ' + signed(now[5] - old[5]))
  for (const [i, k] of commodities.entries()) {
    const on = Number(now[14 + i]) - Number(old[14 + i])
    const cargo = Number(now[21 + i]) - Number(old[21 + i])
    if (on) notes.push(stockName[k] + ' ' + signed(on))
    if (cargo) notes.push('Cargo ' + k + ' ' + signed(cargo))
  }
  if (old[9] !== now[9]) notes.push('Cohesion ' + signed(now[9] - old[9]))
  if (!notes.length && old[7] !== now[7]) notes.push('CP ' + signed(now[7] - old[7]))
  return notes.join(' · ')
}

export class Archive {
  readonly reel: Reel
  readonly dates: string[]
  get last() { return this.reel.actions.length }
  readonly kinds: Category[] = ['routine']
  readonly names = new Map<string, string>()
  readonly turns: number[] = []
  readonly #raw: PackedReel
  readonly #lists = new Map<string, { through: number, selected: number[] }>()
  readonly #tracks = new Map<string, { through: number, changes: Change[], row?: UnitRow }>()
  readonly #explicit = new Map<string, Set<number>>()

  constructor({ reel, dates }: Recording) {
    this.#raw = reel
    this.reel = new Reel(reel)
    this.dates = dates
    this.#index(reel, 0)
  }

  append(delta: ReelUpdate) {
    const start = this.reel.stages.length
    this.reel.append(delta)
    this.#index(delta, start)
  }

  #index(rows: Pick<PackedReel, 'units' | 'actions'>, start: number) {
    for (const [id, name] of rows.units) this.names.set(id, name)
    const stages = this.reel.stages
    for (let i = start; i < stages.length; i++) {
      if (!i || stages[i - 1].turn !== stages[i].turn) this.turns.push(stages[i].revision)
    }
    const record = (value: unknown, rev: number) => {
      if (typeof value === 'string' && this.names.has(value)) {
        let set = this.#explicit.get(value)
        if (!set) this.#explicit.set(value, set = new Set())
        set.add(rev)
      } else if (value && typeof value === 'object') {
        for (const v of Object.values(value)) record(v, rev)
      }
    }
    for (const action of rows.actions) {
      this.kinds.push(category(action))
      if (action.name === 'pass') continue
      record(action.unit, action.revision)
      record(action.data, action.revision)
    }
  }

  /** Board clock, as distinct from the last order's issue time. */
  clock(rev: number): Clock { return this.reel.actions[rev] ?? this.#raw.end }
  date(at: Clock) { return this.dates[at.turn - 1] }
  stats(rev: number) { return this.#raw.stats[this.#raw.ticks[rev][3]] }
  action(rev: number, side?: Side) {
    const a = this.reel.actions[rev - 1]
    return a && (!side || a.actor === side) ? a : undefined
  }
  stageIndex(rev: number) { return floorIndex(this.reel.stages, rev, s => s.revision) }
  ordered(id: string, side?:Side) {
    const orders=this.#explicit.get(id)
    if (!orders) return 0
    if (!side) return orders.size
    let count=0
    for(const n of orders) if(this.action(n,side)) count++
    return count
  }

  sequence(mode: Mode | Category, side?: Side) {
    const key = mode + (side || '')
    const cached = this.#lists.get(key)
    if (cached?.through === this.last) return cached.selected
    let selected = cached?.selected ?? []
    const start = (cached?.through ?? -1) + 1
    if (mode === 'stages') selected = this.reel.stages.map(s => s.revision)
    else if (mode === 'actions') {
      for (let n = start; n <= this.last; n++) selected.push(n)
    } else if (mode === 'highlights') selected = this.#highlights(side)
    else {
      for (let i = Math.max(1, start); i <= this.last; i++) {
        const a = this.reel.actions[i - 1]
        if (side && side !== a.actor) continue
        if (mode === 'orders' ? this.kinds[a.revision] !== 'routine' : this.kinds[a.revision] === mode) selected.push(a.revision)
      }
    }
    this.#lists.set(key, { through: this.last, selected })
    return selected
  }

  // Select evenly spaced, consequential orders, retaining footage of rare
  // domains. Never synthesize orders, coordinates or intervening positions.
  #highlights(side?: Side) {
    const events = this.sequence('orders', side)
    if (events.length <= 64) return [...events]
    const kept = new Set<number>()
    const best = new Map<number, { rank: number, rev: number }>()
    const seen = new Set<string>()
    for (const rev of events) {
      const a = this.reel.actions[rev - 1], kind = this.kinds[rev]
      const slot = Math.floor(80 * rev / (this.last + 1))
      const special = a.actor + a.name
      if (a.name !== 'pass' && !seen.has(special)) { kept.add(rev); seen.add(special) }
      const rank = ({ combat: 8, movement: 4, supply: 3, air: 2, fleet: 3, command: 1, routine: 0 })[kind]
        + (a.name === 'pass' ? -5 : 0) + (a.to ? 1 : 0) + Math.min(a.changed, 40) / 20
        + ((rev * 137) % 103) / 180
      if (rank > (best.get(slot)?.rank ?? -Infinity)) best.set(slot, { rank, rev })
    }
    for (const { rev } of best.values()) kept.add(rev)
    kept.add(events.at(-1)!)
    return [...kept].sort((a, b) => a - b)
  }

  track(id: string, side?: Side) {
    const key = (side ?? 'all') + '/' + id
    const cached = this.#tracks.get(key)
    if (cached?.through === this.last) return cached.changes
    const changes = cached?.changes ?? []
    const slot = this.#raw.units.findIndex(u => u[0] === id)
    if (slot < 0) return changes
    const address = slot * 3, orders = this.#explicit.get(id)
    let row = cached?.row
    for (let revision = (cached?.through ?? -1) + 1; revision <= this.last; revision++) {
      const patch = this.#raw.ticks[revision][4]
      const before = row
      for (let j = 0; j < patch.length; j += 2) if (patch[j] === address) {
        row = this.#raw.unitRows[patch[j + 1] - 1]
        break
      }
      const order = !!orders?.has(revision) && !!this.action(revision, side)
      if (before === row && !order) continue
      const old = !side || before?.[1] === side ? before : undefined
      const now = !side || row?.[1] === side ? row : undefined
      if (!old && !now) continue
      const note = revision === 0 ? 'Opening position' : describeRow(old, now)
      changes.push({ revision, order, from: old?.[0] ?? null, to: now?.[0] ?? null,
        note: note || (order ? 'Order recorded' : 'Status updated'), levels:now && levels(now) })
    }
    if (!cached && this.#tracks.size >= 32) this.#tracks.delete(this.#tracks.keys().next().value!)
    this.#tracks.set(key, { through: this.last, changes, row })
    return changes
  }
}
