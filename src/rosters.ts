import type { Game } from './model.ts'
import type { Plane } from './rules/air.ts'

// Large, ID-keyed rosters are scanned many times between insertions. Store
// the same iteration order as Object.values alongside the private table.
// Only membership is frozen. A row's strength, location, damage, etc. remain
// live. A structural change takes a writable copy, so no index can go stale.
// Neither board copies nor the JSON protocol include this private symbol.
const order = Symbol('roster order')
type Table<T> = Record<string, T> & { [order]?: readonly T[] }
const branches = Symbol('formation children')
type Links = Record<string, string> & { [branches]?: ReadonlyMap<string, readonly string[]> }

/** Store IDs only. Losses, traffic, equipment and same-ID replacements
 * change the live counter without changing its parent link. */
export function attachmentTree(links: Links): ReadonlyMap<string, readonly string[]> {
  if (links[branches]) return links[branches]
  const byParent = new Map<string, string[]>()
  for (const key in links) {
    const group = byParent.get(links[key])
    if (group) group.push(key)
    else byParent.set(links[key], [key])
  }
  return byParent
}

export function attachedIds(links: Links, parent: string): readonly string[] {
  const tree = links[branches]
  if (tree) return tree.get(parent) ?? []
  const result: string[] = []
  for (const key in links) if (links[key] === parent) result.push(key)
  return result
}

export function editAttachments(forces: { attached: Links }) {
  if (forces.attached[branches]) forces.attached = { ...forces.attached }
  return forces.attached
}

function index<T>(table: Table<T>) {
  if (table[order]) return
  Object.defineProperty(table, order, { value: Object.values(table) })
  Object.freeze(table)
}

/** Only Match owns the lifetime of its state. Standalone boards and
 * snapshots stay ordinary records and use the unindexed path. */
export function indexRosters(s: Game) {
  index(s.units)
  index(s.registers.air.planes)
  index(s.registers.air.squadrons)
  const links: Links = s.registers.forces.attached
  if (!links[branches]) {
    Object.defineProperty(links, branches, { value: attachmentTree(links) })
    Object.freeze(links)
  }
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

// During initial deployment the only changes to the roster are appending
// new squadrons, their ground crews and their aircraft. Give air.add a
// running membership list without extending the lifetime of that assumption
// to any player order or reinforcement.
const opening = Symbol('opening air roster')
type Deployment = Game & { [opening]?: Map<string, Plane[]> }
export const openingAir = (s: Deployment) => s[opening]

export function withOpeningAir(s: Deployment, build: () => void) {
  const air = s.registers.air
  if (Object.keys(air.planes).length || Object.keys(air.squadrons).length) return build()
  Object.defineProperty(s, opening, { value: new Map<string, Plane[]>(), configurable: true })
  try { build() } finally { delete s[opening] }
}
