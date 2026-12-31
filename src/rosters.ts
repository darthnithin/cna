import type { Game } from './model.ts'

// Large, ID-keyed rosters are scanned many times between insertions. Store
// the same iteration order as Object.values alongside the private table.
// Only membership is frozen. A row's strength, location, damage, etc. remain
// live. A structural change takes a writable copy, so no index can go stale.
// Neither board copies nor the JSON protocol include this private symbol.
const order = Symbol('roster order')
type Table<T> = Record<string, T> & { [order]?: readonly T[] }

function index<T>(table: Table<T>) {
  if (table[order]) return
  Object.defineProperty(table, order, { value: Object.freeze(Object.values(table)) })
  Object.freeze(table)
}

/** Only Match owns the lifetime of its state. Standalone boards and
 * snapshots stay ordinary records and use the unindexed path. */
export function indexRosters(s: Game) {
  index(s.units)
  index(s.registers.air.planes)
  index(s.registers.air.squadrons)
}

export function rosterValues<T>(table: Table<T>): readonly T[] {
  return table[order] ?? Object.values(table)
}

function writable<T>(table: Table<T>) {
  return table[order] ? { ...table } : table
}
export const editUnits = (s: Game) => s.units = writable(s.units)
export const editPlanes = (s: Game) => s.registers.air.planes = writable(s.registers.air.planes)
export const editSquadrons = (s: Game) => s.registers.air.squadrons = writable(s.registers.air.squadrons)
