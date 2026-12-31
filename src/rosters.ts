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

export function planesBySquadron(s: Game): Map<string, Plane[]> {
  const map = new Map<string, Plane[]>()
  for (const p of rosterValues(s.registers.air.planes)) {
    const group = map.get(p.squadron)
    if (group) group.push(p)
    else map.set(p.squadron, [p])
  }
  return map
}

// The automatic opening and reinforcement routines only append aircraft
// during these batches. Both the berth planner and air.add see the same
// running roster. Transfers, withdrawals and player commands run outside it.
const additions = Symbol('aircraft additions')
type Deployment = Game & { [additions]?: Map<string, Plane[]> }
export const airRoster = (s: Deployment) => s[additions]

export function withAirAdditions(s: Deployment, build: (groups: Map<string, Plane[]>) => void) {
  const groups = planesBySquadron(s)
  Object.defineProperty(s, additions, { value: groups, configurable: true })
  try { build(groups) } finally { delete s[additions] }
}
