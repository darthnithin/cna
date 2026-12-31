import mapSides from '../../data/map/hexsides.json' with { type: 'json' }
import { other, sides, type Game, type Side } from '../model.ts'
import { roll } from '../random.ts'
import { issue } from '../registry.ts'
import { check } from '../rules.ts'
import { ensureSite, railAt } from '../rules/engineering.ts'
import { portId, portInfo } from '../rules/shipping.ts'
import { boardIndex, updateControl } from '../world/board.ts'
import { adjacent, cell, cells, distance, edge, isLand, neighbors, place } from '../world/map.ts'
import { scenarioData } from './scenario.ts'

type Radius = { of: string, hexes: number }
type Area = { within?: Radius, sheets?: string[] }
type Fort = { placement: { within: Radius }, level: number, count: number, side?: Side, up_to?: boolean }
type MineSet = {
  side: Side, hexes?: string[], real: number, dummy: number, up_to?: boolean,
  placement?: Area, beyond?: Radius, more?: { count: number, placement: Area },
}
type Construction = {
  railroad_ends?: string, railroad_destroyed?: string[], pipeline_hexes_built?: string[],
  road_hexsides_built?: string[], railroad_hexsides_built?: string[],
  ports?: { place: string, efficiency: number }[], fortifications?: Fort[], minefield_sets?: MineSet[],
}
type Facility = {
  kind: 'major' | 'temporary',
  placement: { box?: string, hexes?: string[], place?: string, region?: string },
}

declare module '../model.ts' {
  interface World {
    /** Fixed opening control, used only while either army can redeploy. */
    openingOwners?: Record<string, Side>
  }
}

// The maps have a few junctions where a finished line and an unfinished
// branch meet. Use the joined graph for through routes, and the original
// half-edge keys (including both halves of seams) for scenario completions.
const routes = new Map<string, { road: boolean, rail: boolean, roads: string[], rails: string[] }>()
for (const { id, sheet } of cells.values()) {
  if (sheet === 'M' || !isLand(id)) continue
  const features = neighbors(id).flatMap(to => edge(id, to).features)
  const road = features.includes('road')
  const rail = !['A', 'B'].includes(sheet) && features.includes('railroad') // §8.71
  if (road || rail || features.includes('unfinished-road') || features.includes('unfinished-railroad'))
    routes.set(id, { road, rail, roads: [], rails: [] })
}
for (const { key, a, b, features: printed } of mapSides.hexsides) {
  // The six restored coastal links are through roads even when the raw
  // transcription marks them as unbuilt. Seams still use the half-side key.
  const features = b ? edge(a, b).features : printed
  for (const id of [a, b]) {
    const route = id && routes.get(id)
    if (!route) continue
    if (features.includes('unfinished-road')) route.roads.push(key)
    if (features.includes('unfinished-railroad')) route.rails.push(key)
  }
}

function infrastructure(s: Game, c: Construction) {
  const works = s.registers.engineering
  const roads = new Set(c.road_hexsides_built)
  const rails = new Set(c.railroad_hexsides_built)
  for (const [at, route] of routes) {
    const site = ensureSite(s, at)
    // A built road remains usable through an unfinished junction (§24.52).
    // Where a scenario stops at a rail/road head, the head itself is built.
    if (route.roads.length) site.road = route.roads.some(k => roads.has(k)) ? 'built' : 'unfinished'
    else if (route.road) site.road = 'built'
    if (route.rail || route.rails.some(k => rails.has(k))) site.rail = 'built'
    else if (route.rails.length) site.rail = 'unfinished'
  }
  works.railhead = c.railroad_ends ?? place('tobruk')[0]
  check(railAt(s, works.railhead) === 'built', '§24.67 Railhead must be on the completed line')
  for (const at of c.railroad_destroyed ?? []) {
    check(railAt(s, at) === 'built', '§63.72 No railway to destroy at ' + at)
    works.sites[at].rail = 'destroyed'
  }

  const r = s.registers.rations
  for (const { id, settlement } of cells.values()) {
    if (!settlement) continue
    const kind = settlement === 'major-city' ? 'city' : settlement
    check(kind === 'city' || kind === 'village' || kind === 'bir' || kind === 'oasis', '§52.11 Unknown settlement')
    ensureSite(s, id)
    r.wells[id] = { kind, depleted: false, poisoned: false, failed: false, secretTo: null }
  }
  for (const box of ['Tunis', 'Gabes', 'Tripoli', 'Tripolitania']) {
    r.wells[box] = { kind: 'box', depleted: false, poisoned: false, failed: false, secretTo: null }
    s.world!.control[box] = 'axis'
  }
  let from = works.railhead
  for (const at of c.pipeline_hexes_built ?? []) {
    check(adjacent(from, at) && isLand(at), '§62.5 Invalid pipeline link at ' + at)
    r.pipes[at] = from
    r.owners[at] = 'cw'
    from = at
  }
}

function ports(s: Game, c: Construction) {
  const control = s.world!.control
  const fixed: Record<string, Side> = s.world!.openingOwners = {}
  // Printed air installations also establish opening possession (notably
  // the Commonwealth strip and port in Sollum in §60.5). This is evidence
  // of ownership in all modes, independent of the use of the Air Game.
  const forces = scenarioData(s).sides
  for (const side of sides) {
    for (const field of forces[side].air.facilities) if (field.hex) fixed[field.hex] ??= side
  }
  if (s.turn === 57) {
    for (const name of ['giarabub', 'giarabub-oasis-north', 'giarabub-oasis-south'])
      for (const at of place(name)) fixed[at] ??= 'cw' // §62.33
  }
  for (const port of portId.options) {
    const p = portInfo(s, port)
    fixed[p.hex] ??= p.side
    const side = control[p.hex] ?? fixed[p.hex]
    if (port === 'alexandria') for (const at of place(port)) fixed[at] ??= p.side
    const level = c.ports?.find(row => row.place === port)?.efficiency ?? p.max
    issue(s, 'shipping.port', 'referee', {
      port, side, blocked: p.max - level, sanGiorgio: port === 'tobruk' && s.turn === 1,
    })
  }
  for (const [at, owner] of Object.entries(fixed)) control[at] ??= owner
}

function opening(s: Game, at: string): Side {
  const { sheet, country } = cell(at)
  // El Agheila and Mersa Brega face each other across the March 1941 front.
  if (s.turn === 26) return sheet === 'A' && distance(at, 'A1816') <= distance(at, 'A2021') ? 'axis' : 'cw'
  if (s.turn === 57 && distance('C4807', at) <= 1) return 'cw'
  if (s.turn === 102) return sheet === 'E' || at === 'D3033' ? 'cw' : 'axis'
  return country === 'libya' ? 'axis' : 'cw'
}

// Keep prior occupation. Only infrastructure needs an initial last owner.
function territory(s: Game) {
  const w = s.world!
  const railControl = w.railControl ??= {}
  for (const [at, site] of Object.entries(s.registers.engineering.sites)) {
    if (!isLand(at)) continue
    w.control[at] ??= opening(s, at)
    if (site.rail === 'built' || site.rail === 'destroyed') railControl[at] ??= opening(s, at)
  }
  for (const at of Object.keys(s.registers.rations.pipes)) w.control[at] ??= 'cw'
}

/** A changed setup choice leaves no history of occupation. Call
 * updateControl after moving the group to apply any remaining occupants. */
export function restoreOpeningControl(s: Game, at: string): void {
  check(s.world && s.phase === 'setup', 'Opening control is set during setup')
  if (!isLand(at)) return
  const w = s.world, site = s.registers.engineering.sites[at]
  const r = s.registers.rations
  const base = w.openingOwners?.[at] ?? (r.pipes[at] ? 'cw' :
    site?.rail || site?.road || site?.fort || r.wells[at] ? opening(s, at) : null)
  if (base) w.control[at] = base
  else delete w.control[at]
  if (site?.rail === 'built' || site?.rail === 'destroyed') (w.railControl ??= {})[at] = opening(s, at)
  else if (w.railControl) delete w.railControl[at]
}

function repairs(s: Game, side: Side, facilities: Facility[]) {
  for (const { kind, placement: p } of facilities) {
    // §62.5 leaves one additional temporary workshop per army to the player.
    const locations = p.hexes ?? (p.box === 'tripoli' ? ['Tripoli'] :
      place(p.place ?? (side === 'axis' ? 'bardia' : 'mersa-matruh')))
    check(locations.length, '§22.31 Missing repair location')
    for (const at of locations) {
      const site = s.registers.engineering.sites[at]
      check(site && (kind === 'major' || site.village || site.city), '§24.85 Invalid workshop at ' + at)
      site.repair = { type: kind, owner: kind === 'major' ? null : side, damage: 0 }
    }
  }
}

function inArea(at: string, area: Area, beyond?: Radius) {
  if (!isLand(at) || cell(at).sheet === 'M') return false
  if (area.sheets && !area.sheets.includes(cell(at).sheet)) return false
  if (area.within && distance(area.within.of, at) > area.within.hexes) return false
  return !beyond || distance(beyond.of, at) > beyond.hexes
}

type Board = ReturnType<typeof boardIndex>
const free = (board: Board, at: string, side: Side) =>
  !board.controlled(at, other(side)) && !board.zocs(at, other(side)).length
const fortTerrain = (at: string) => !['city', 'mountain', 'marsh', 'desert', 'delta'].includes(cell(at).terrain)
const mineTerrain = (at: string) => ['clear', 'gravel', 'rough'].includes(cell(at).terrain)

// Deterministic placement preference, closest to the front or protected port.
function candidates(area: Area, center: string, beyond?: Radius) {
  const result = [...cells.keys()].filter(at => inArea(at, area, beyond))
  return result.sort((a, b) => distance(a, center) - distance(b, center) || (a < b ? -1 : a > b ? 1 : 0))
}

// Choose dummy positions without replacement. Two dice give 36 outcomes
// for the largest set of 15. Rejection keeps each remaining site equiprobable.
function shuffle(s: Game, hexes: string[]) {
  check(hexes.length <= 36, '§63.76–77 Unexpected minefield set size')
  for (let n = hexes.length; n > 1; --n) {
    let k: number
    do k = 6 * (roll(s) - 1) + roll(s) - 1
    while (k >= 36 - 36 % n)
    k %= n
    ;[hexes[k], hexes[n - 1]] = [hexes[n - 1], hexes[k]]
  }
}

function defenses(s: Game, c: Construction) {
  // R-162 checks owner-chosen sites after both armies have deployed. Fixed
  // sites, including printed mines in salt marsh, are scenario exceptions.
  const board = boardIndex(s)
  for (const row of c.fortifications ?? []) {
    const center = row.placement.within.of
    const hexes = row.side
      ? candidates(row.placement, center).filter(at =>
        fortTerrain(at) && free(board, at, row.side!)).slice(0, row.count)
      : neighbors(center).filter(isLand)
    check(row.up_to || hexes.length === row.count, 'R-158 Invalid fortification count at ' + center)
    for (const at of hexes) {
      const site = ensureSite(s, at)
      site.fort = site.foundation = row.level
      s.world!.control[at] ??= row.side ?? s.world!.control[center]
    }
  }
  const reserved = new Set(c.minefield_sets?.flatMap(row => row.hexes ?? []))
  for (const row of c.minefield_sets ?? []) {
    const hexes = [...row.hexes ?? []]
    const area = row.more?.placement ?? row.placement
    const total = row.real + row.dummy
    if (area) {
      const center = area.within?.of ?? (row.side === 'axis' ? 'C4321' : 'E3002')
      for (const at of candidates(area, center, row.beyond)) {
        if (hexes.length === total) break
        if (reserved.has(at) || !mineTerrain(at) || !free(board, at, row.side)) continue
        hexes.push(at)
        reserved.add(at)
      }
    }
    check(row.up_to || hexes.length === total, '§63.76 Missing required minefields')
    shuffle(s, hexes)
    hexes.forEach((at, i) => {
      const site = ensureSite(s, at)
      check(!site.mine, '§24.35 Duplicate minefield at ' + at)
      site.mine = { side: row.side, dummy: i >= row.real, revealed: false }
    })
  }
}

const construction = (s: Game): Construction => scenarioData(s).construction
export const openingFort = (s: Game, side: Side) => construction(s).fortifications?.find(row => row.side === side)
export const openingMines = (s: Game, side: Side) => construction(s).minefield_sets?.filter(row => row.side === side) ?? []
export const openingWorkshop = (s: Game, side: Side): boolean =>
  !!scenarioData(s).sides[side].repair?.some((r: Facility) => r.kind === 'temporary' && r.placement.region)

/** R-162 applies after deployment. Only discretionary sites can block a
 * redeployment. Neither the order nor the backs of the mine counters matter. */
export function assertOpeningWorks(s: Game): void {
  check(s.phase === 'setup' && s.world, 'Check opening works during setup')
  const c = construction(s)
  const forts = c.fortifications?.filter(row => row.side) ?? []
  if (!forts.length && !c.minefield_sets && s.turn !== 57) return
  const board = boardIndex(s)
  const fixedMines = new Set(c.minefield_sets?.flatMap(row => row.hexes ?? []))
  for (const [at, site] of Object.entries(s.registers.engineering.sites)) {
    if (site.fort && !site.city) {
      const row = forts.find(f => inArea(at, f.placement))
      if (row?.side) check(free(board, at, row.side), 'R-162 Deployment conflicts with a chosen fortification')
    }
    if (site.mine && !fixedMines.has(at))
      check(free(board, at, site.mine.side), 'R-162 Deployment conflicts with a chosen minefield')
    if (s.turn === 57 && site.repair?.owner && at !== 'B5925' && at !== 'C4807')
      check(free(board, at, site.repair.owner), '§24.85 Deployment conflicts with a chosen workshop')
  }
}

function prune(s: Game, at: string) {
  const sites = s.registers.engineering.sites, site = sites[at]
  if (!site.fort && !site.road && !site.rail && !site.mine && !site.air && !site.boat && !site.repair &&
    !s.registers.rations.wells[at]) delete sites[at]
}

/** Each owner replaces their entire discretionary row. Empty means decline. */
export function placeForts(s: Game, side: Side, hexes: string[]) {
  const row = openingFort(s, side)
  check(row && row.up_to && hexes.length <= row.count && new Set(hexes).size === hexes.length,
    'R-161 Exceeded the fortification limit or repeated a site')
  const board = boardIndex(s)
  for (const at of hexes)
    check(inArea(at, row.placement) && fortTerrain(at) && free(board, at, side), 'R-162 Illegal fortification site')
  for (const [at, site] of Object.entries(s.registers.engineering.sites)) {
    if (!site.fort || site.city || !inArea(at, row.placement) || hexes.includes(at)) continue
    site.fort = site.foundation = 0
    restoreOpeningControl(s, at)
    prune(s, at)
  }
  for (const at of hexes) {
    const site = ensureSite(s, at)
    site.fort = site.foundation = row.level
    s.world!.control[at] ??= side
  }
  updateControl(s)
}

/** Validate counts per printed set. A spare dummy near Bardia cannot replace
 * a real counter on the Alamein line or increase the allowance near Tobruk. */
export function placeMines(s: Game, side: Side, real: string[], dummy: string[]) {
  const rows = openingMines(s, side)
  const sites = s.registers.engineering.sites
  const all = new Set([...real, ...dummy])
  check(rows.length && all.size === real.length + dummy.length, '§24.35 Duplicate or unavailable minefield')
  const board = boardIndex(s)
  const counts = new Map(rows.map(row => [row, { real: 0, dummy: 0 }]))
  for (const at of all) {
    const fixed = rows.find(row => row.hexes?.includes(at))
    const row = fixed ?? rows.find(r => {
      const area = r.more?.placement ?? r.placement
      return area && inArea(at, area, r.beyond)
    })
    check(row && (!sites[at]?.mine || sites[at].mine?.side === side), '§63.76–77 Minefield outside its area')
    if (!fixed) check(mineTerrain(at) && free(board, at, side), 'R-162 Illegal chosen minefield')
    counts.get(row)![real.includes(at) ? 'real' : 'dummy']++
  }
  for (const [row, count] of counts) {
    check(row.hexes?.every(at => all.has(at)) ?? true, '§63.76–77 Retain all named fields')
    check(row.up_to ? count.real <= row.real && count.dummy <= row.dummy :
      count.real === row.real && count.dummy === row.dummy, '§63.76–77 Incorrect real or dummy allocation')
  }
  for (const [at, site] of Object.entries(sites)) if (site.mine?.side === side && !all.has(at)) {
    site.mine = null
    prune(s, at)
  }
  // Site insertion order must not disclose the type of an unrevealed field.
  for (const at of [...all].sort())
    ensureSite(s, at).mine = { side, dummy: dummy.includes(at), revealed: false }
}

export function placeWorkshop(s: Game, side: Side, at: string | null) {
  check(openingWorkshop(s, side) && (at !== null || side === 'cw'), '§62.5 Axis must choose a second site')
  const sites = s.registers.engineering.sites
  const fixed = side === 'cw' ? 'C4807' : 'B5925'
  const old = Object.keys(sites).find(k => k !== fixed && sites[k].repair?.owner === side)
  if (at !== null) {
    const site = sites[at]
    check(isLand(at) && (site?.city || site?.village) && (!site.repair || at === old) &&
      free(boardIndex(s), at, side), '§§24.85, 62.5 Choose a free village or city')
  }
  if (old) sites[old].repair = null
  if (at) sites[at].repair = { type: 'temporary', owner: side, damage: 0 }
}

/** Setup hook, after deployment and before aircraft and supplies. */
export function ground(s: Game): void {
  check(s.world && s.phase === 'setup', 'Ground setup requires a new match')
  const data = scenarioData(s)
  infrastructure(s, data.construction)
  ports(s, data.construction)
  territory(s)
  for (const side of sides) repairs(s, side, data.sides[side].repair ?? [])
  defenses(s, data.construction)
}
