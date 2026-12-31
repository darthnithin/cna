/** §§34–36, 43–44, 59.3 and the four scenario starts.
 * Supply deterministic defaults for the discretionary orders in play/skies.ts.
 * The engine supplies every aircraft card, pilot rating and map fact. */
import type { Game, Side } from '../model.ts'
import type { AirBase, Plane } from '../rules/air.ts'
import { withAirAdditions } from '../rosters.ts'
import { issue } from '../registry.ts'
import { check } from '../rules.ts'
import { pair } from '../random.ts'
import { cell, distance, isLand, neighbors, place } from '../world/map.ts'
import { boardIndex, controlled } from '../world/board.ts'
import { scenarioData, table } from './scenario.ts'

declare module '../rules/air.ts' {
  // Preserve distinctions such as Hurricane IID and IIE which share one
  // operational chart row by R-169.
  interface Plane { designation?: string }
}

type Nation = Plane['nation']
type Squadron = Game['registers']['air']['squadrons'][string]
type Kind = AirBase['kind']
type Marks = Record<'F' | 'D' | 'B' | 'S' | 'R' | 'Transport', string | null | undefined>
interface Row {
  id: string, nation: 'it' | 'de' | 'cw', table: 'fighter' | 'bomber', alternative_of?: string
  range: string | number, tac_air: string | number, maneuver: number, fuel: number | null
  bomb: number | string | null, missions: Marks
}
type Aircraft = Pick<Plane, 'model' | 'nation' | 'kind' | 'range' | 'fuelRate' | 'tacAir' | 'maneuver' |
  'bombs' | 'capabilities' | 'nightFighter' | 'nightBomber' | 'transportToe' | 'transportTons' |
  'extendedManeuver' | 'extendedRange' | 'loadedManeuver' | 'extendedFuelRate' | 'loadedRange' |
  'transferRange' | 'torpedoPoints' | 'nightScrambleOnly' | 'nightBombingOnly' | 'paratroops' | 'loadouts'>

const nations: Record<Row['nation'], Nation> = { it: 'italian', de: 'german', cw: 'cw' }
const transport: Record<string, [number, number]> = {
  '1 or 10 tons': [1, 10], '1/4 or 5 tons': [0.25, 5], '1P or 2½': [1, 2.5],
  '0 or ½': [0, 0.5], '1 or 2 1/2': [1, 2.5],
}
const radius = (r: Row) => Number.parseInt(String(r.range), 10)
const bombPoints = (r: Row) => Number.parseInt(String(r.bomb), 10) || 0
const boat = (kind: Kind) => kind === 'basin' || kind === 'alighting'

/** §34.6. Rows with stars, alternative bomb loads and missions describe a
 * single physical plane. A slash separates bombs from torpedoes, not two
 * simultaneous loads. A wholly missing characteristic is a data error. */
export function aircraftCard(model: string): Aircraft {
  const rows = (table('aircraft-characteristics').rows as Row[])
    .filter(r => r.id === model || r.alternative_of === model)
  check(rows.length && !rows[0].alternative_of, '§34.6 Unknown aircraft model ' + model)
  const base = rows.find(r => !String(r.range).includes('*'))
  check(base && radius(base) > 0, '§34.6 Missing operational range for ' + model)
  const tank = rows.find(r => /\d\*$/.test(String(r.range)))
  const ferry = rows.find(r => String(r.range).endsWith('**'))
  const armed = rows.filter(r => bombPoints(r) > 0)
  const load = armed[0]
  const torpedoes = Number(/\/T(\d+)/.exec(String(base.bomb))?.[1] ?? 0)
  const marks = (key: keyof Marks) => rows.map(r => r.missions[key]).filter(m => m && m !== '.')
  const active = (key: keyof Marks) => marks(key).length > 0
  const cargo = marks('Transport')[0]
  if (cargo) check(Object.hasOwn(transport, cargo), '§34.52 Unknown capacity ' + cargo)
  const [transportToe, transportTons] = cargo ? transport[cargo] : [0, 0]
  const fighter = base.table === 'fighter'
  const seaplane = /:(?:sunderland|ar-196|cant-z-50[16])/.test(model)
  const dive = !fighter && !!load && active('D')
  // §§39.2, 41.16. A fighter with F, D and bombs on its ordinary
  // row can combine the attacks. A separate bomber load is a different role.
  const dualFighter = fighter && !!base.missions.F && base.missions.D === '!' && bombPoints(base) > 0
  const kind: Plane['kind'] = seaplane ? 'boat' :
    fighter ? (load && !dualFighter ? 'fighterBomber' : 'fighter') : dive ? 'dive' :
    load || torpedoes ? 'bomber' : cargo ? 'transport' : 'recon'
  const capabilities: Plane['capabilities'] = ['transfer']
  if (active('F')) capabilities.push('capO', 'capD', 'suppression')
  if (active('S')) capabilities.push('scramble')
  if (active('F') || active('D')) capabilities.push('strafing')
  if (active('R')) capabilities.push('recon')
  if (load && (active('D') || active('B'))) capabilities.push('bombing', 'mining')
  if (dive || dualFighter) capabilities.push('dual')
  if (torpedoes) capabilities.push('torpedo')
  if (cargo) capabilities.push('transport', 'drop')
  check(base.fuel && base.fuel > 0, '§34.17 Missing fuel consumption for ' + model)
  const card: Aircraft = {
    model, kind, nation: nations[base.nation], capabilities,
    range: radius(base), tacAir: Number(String(base.tac_air).replace(/[()]/g, '')),
    maneuver: base.maneuver, fuelRate: base.fuel, bombs: load ? bombPoints(load) : 0,
    nightFighter: marks('F').includes('N'),
    nightBomber: marks('B').some(x => x === 'N' || x === '0') || marks('D').includes('N'),
    transportToe, transportTons,
  }
  if (cargo) card.paratroops = cargo.includes('P')
  if (marks('S').some(m => m === '0' || m === '*')) card.nightScrambleOnly = true
  if (marks('B').includes('0')) card.nightBombingOnly = true
  if (torpedoes) card.torpedoPoints = torpedoes
  if (tank) {
    card.extendedRange = radius(tank)
    card.extendedFuelRate = tank.fuel ?? card.fuelRate
    card.extendedManeuver = tank.maneuver
  }
  if (ferry) card.transferRange = radius(ferry)
  if (load && load !== base) {
    card.loadedRange = radius(load)
    card.loadedManeuver = load.maneuver
  }
  if (armed.length > 1) card.loadouts = armed.map(r => ({
    range: radius(r), bombs: bombPoints(r), maneuver: r.maneuver,
  }))
  return card
}

type Facility = {
  fixed?: string, kind?: string, count?: number, hex?: string, capacity?: number
  placement?: {
    sheets?: string[], within?: { of: string, hexes: number }, west_of?: string,
    place?: string | string[], not_within?: { hexes: number }
  }
}
type Line = {
  aircraft_id: string, type?: string, available?: number, count?: number,
  ready?: number, refitted?: number, levels?: number,
}
type Pilots = Record<string, number>
interface Axis {
  facilities: Facility[], planes: Line[], pilots: Pilots, sgsu: number
  german?: string | Line[], german_planes?: Line[], german_pilots?: Pilots | string,
  german_sgsu?: number | string, crete?: Line[]
}
interface CW {
  facilities: Facility[]
  north_africa?: {
    pilots: Pilots, sgsu: number | string, planes?: Line[]
    squadrons?: (Line & { place?: string, hex?: string, name?: string })[]
  }
  squadrons?: { name: string, hex?: string, sgsu?: number, planes: Line[] }[]
  pilots?: Pilots
  malta: { planes: Line[], pilots: Pilots, aa_points: number, facility_levels: number | 'standard' }
}

const kinds: Record<string, Kind> = {
  airfield: 'airfield', 'landing-strip': 'strip', 'flying-boat-basin': 'basin',
  'flying-boat-alighting-area': 'alighting',
}
interface Fixed {
  id: string, name: string, side: Side, area: string, hex?: string, kind: string, max_capacity: number | null
}
interface Eastern {
  id: string, name: string, max_squadrons: number | null, flying_boat_basin: boolean
}
const fixedRows = () => table('fixed-air-facilities').rows as Fixed[]

/** §§24.78, 36.5, 43.21, 44.12. Also used as Crete/Ethiopia open in GT 35. */
export function fixedBase(id: string): AirBase {
  const west = fixedRows().find(x => x.id === id)
  const east = (table('air-off-map-distances').commonwealth_bases as Eastern[]).find(x => x.id === id)
  check(west || east, '§36.5 Unknown fixed air facility ' + id)
  const region: AirBase['region'] = east ? 'offmap' : west?.area === 'malta' ? 'malta' :
    west?.area === 'off-map' ? 'tripoli' : id as AirBase['region']
  const kind = west ? kinds[west.kind] : east?.flying_boat_basin ? 'basin' : 'airfield'
  const maximum = west?.max_capacity ?? east?.max_squadrons ?? 1_000_000
  return {
    id, side: west?.side ?? 'cw', hex: west?.hex ?? west?.name ?? east!.name, region, kind,
    level: maximum, maximum, adjacent: false, majorCity: false, delta: false,
    departures: [], landings: [], providers: [],
  }
}

function fixed(s: Game, id: string, level?: number) {
  const b = fixedBase(id)
  issue(s, 'air.base', b.side, {
    id, hex: b.hex, region: b.region, kind: b.kind, maximum: b.maximum, level: level ?? b.maximum,
  })
  return s.registers.air.bases[id]
}

function mapBase(s: Game, side: Side, hex: string, kind: Kind) {
  const x = cell(hex)
  check(isLand(hex) && (!boat(kind) || x.coastal), '§36 Invalid initial air facility at ' + hex)
  const id = kind + ':' + hex
  issue(s, 'air.base', side, { id, hex, kind, delta: x.terrain === 'delta', majorCity: x.terrain === 'city' })
  return s.registers.air.bases[id]
}

export const amiriya = () => ['E3212', ...neighbors('E3212')].filter(hex => cell(hex).terrain === 'clear')

// Default choices for owner-placed facilities. Keep bases close to troops
// and supplies, use real airfields in the region, stay away from the front.
function placement(side: Side, f: Facility): readonly string[] {
  const p = f.placement!
  if (p.within) return amiriya()
  if (p.west_of) return f.kind === 'airfield' ? ['A1715'] : ['A1813']
  if (p.place) {
    // §62.33 selects both printed palm hexes of the Giarabub Oasis.
    const names = Array.isArray(p.place) ? p.place.filter(id => id !== 'giarabub') : [p.place]
    return names.flatMap(name => place(name)).slice(0, f.count)
  }
  if (side === 'cw') {
    if (f.kind === 'flying-boat-basin') return ['E3614']
    if (f.kind === 'flying-boat-alighting-area') return ['E3815']
    if (p.not_within) return f.kind === 'airfield' ? ['E3817', 'E2024'] : ['E3512', 'E2132', 'E2133']
    return ['D3227', 'E3109', 'E3007']
  }
  if (f.kind === 'flying-boat-basin') return p.sheets?.includes('D') ? ['D3714'] : ['B5331']
  if (f.kind === 'flying-boat-alighting-area') return ['C4807']
  if (f.kind === 'airfield') return ['D3714', 'D3520', 'D3323', 'D3227', 'C4131', 'C4321', 'C4807', 'C4507', 'C4414']
  return f.count === 3 ? ['C4321', 'B4921', 'C4108'] :
    ['D3418', 'D3516', 'D3416', 'D3231', 'C4020', 'C4419', 'C4108', 'C4218']
}

// §63.33. The map names the depression on D and shows the north rim
// continuing into E. It does not outline the southern edge. See the
// explicit interpretation in docs/decisions/skies.md.
const qattara = [
  'E2201', 'E2101', 'E2102', 'E2103', 'E2001', 'E2002', 'E2003', 'E2004',
  'E1901', 'E1902', 'E1903', 'E1801', 'E1802', 'E1701',
]

/** Map the printed discretionary rows to stable facility IDs. An ID keeps
 * its original suffix when the commander chooses a different hex. */
export function openingFacilities(s: Game, side: Side) {
  if (s.phase !== 'setup' || !s.air || !s.world?.deployment) return []
  const air = scenarioData(s).sides[side].air as { facilities: Facility[] }
  return air.facilities.flatMap(f => {
    const p = f.placement
    if (!p || p.place === 'cairo' || f.fixed || f.hex) return []
    const names = p.place === undefined ? undefined : Array.isArray(p.place) ? p.place : [p.place]
    const kind = kinds[f.kind!]
    return placement(side, f).map(initial => ({
      base: kind + ':' + initial, kind, sheets: p.sheets,
      sites: names?.flatMap(name => place(name)), within: p.within, westOf: p.west_of,
      enemyDistance: p.not_within?.hexes ?? 0,
      excluded: p.not_within && s.turn === 102 ? qattara : [],
    }))
  })
}

/** R-162 applies against the finished setup. A subsequent troop change
 * can invalidate an earlier facility even if no runway moved. */
export function assertOpeningFacilities(s: Game) {
  if (s.phase !== 'setup' || !s.air || !s.world?.deployment) return
  const board = boardIndex(s)
  for (const side of ['cw', 'axis'] as const) {
    const opponent = side === 'cw' ? 'axis' : 'cw'
    const enemy = Object.values(s.units).filter(u => u.side === opponent && u.status === 'active' && isLand(u.hex))
    for (const row of openingFacilities(s, side)) {
      const b = s.registers.air.bases[row.base]
      check(b?.side === side && b.kind === row.kind && isLand(b.hex), '§59.3 Missing opening facility')
      const at = b.hex, x = cell(at)
      check(x.sheet !== 'M' && (!row.sheets || row.sheets.includes(x.sheet)), '§59.3 Outside the allotted maps')
      check(!row.sites || row.sites.includes(at), '§59.3 Choose a printed facility location')
      check(!row.within || distance(at, row.within.of) <= row.within.hexes, '§63.33 Outside Amiriya')
      if (row.westOf) {
        const limit = cell(row.westOf)
        check(2 * x.q + x.row < 2 * limit.q + limit.row, '§61.42 West of El Agheila required')
      }
      check(!row.excluded.includes(at), '§63.33 Inside the Qattara Depression')
      check(boat(b.kind) ? x.coastal : ['city', 'clear', 'gravel', 'rough', 'desert'].includes(x.terrain),
        '§24.73 Unsuitable air facility terrain')
      check(!board.controlled(at, opponent) && !board.hostileZone(at, side) &&
        !enemy.some(u => distance(u.hex, at) <= row.enemyDistance), '§§24.73, 59.3 Enemy controls or is too close to facility')
    }
  }
}

function facilities(s: Game, side: Side, list: Facility[]) {
  for (const f of list) {
    if (f.fixed) {
      fixed(s, f.fixed, f.capacity)
      continue
    }
    const kind = kinds[f.kind!]
    const hexes = f.hex ? [f.hex] : placement(side, f)
    check(kind && hexes.length === (f.count ?? 1), '§59.3 Invalid facility placement count')
    for (const hex of hexes) {
      const p = f.placement
      if (p) {
        const x = cell(hex)
        const eligible = ['city', 'clear', 'gravel', 'rough', 'desert'].includes(x.terrain)
        check(boat(kind) || eligible, '§24.73 Unbuildable air site ' + hex)
        check(!p.sheets || p.sheets.includes(x.sheet), '§59.3 Air facility outside scenario area')
        check(!p.within || distance(hex, p.within.of) <= p.within.hexes, '§63.33 Outside Amiriya')
        check(!p.west_of || x.column < cell(p.west_of).column, '§61.42 Not west of El Agheila')
        check(!controlled(s, hex, side === 'cw' ? 'axis' : 'cw'), '§24.73 Enemy holds ' + hex)
        const separation = p.not_within?.hexes ?? 0
        check(!Object.values(s.units).some(u => u.status === 'active' && u.side !== side &&
          distance(u.hex, hex) <= separation), '§59.3 Enemy too close to ' + hex)
      }
      mapBase(s, side, hex, kind)
    }
  }
}

type Frame = { card: Aircraft, refitted: boolean, designation?: string }
type Group = { kind: Squadron['kind'], water: boolean, frames: Frame[] }

function frames(lines: Line[]) {
  return lines.flatMap(line => {
    const card = aircraftCard(line.aircraft_id)
    const n = line.available ?? line.count
    const ready = line.refitted ?? line.ready ?? n
    check(n && ready !== undefined && ready >= 0 && ready <= n, '§59.32 Invalid roster ' + line.aircraft_id)
    return Array.from({ length: n }, (_, i) => ({ card, refitted: i < ready, designation: line.type }))
  })
}

function category(p: Frame): Squadron['kind'] {
  // §60.42 permits the Free French reconnaissance planes to share the fighter squadron.
  if (p.card.kind === 'fighter' || p.card.kind === 'fighterBomber' || p.card.model === 'aircraft:cw:63-11') return 'fighter'
  return p.card.kind === 'transport' ? 'transport' : 'bomber'
}

function partition(items: Frame[], key: (item: Frame) => string) {
  const sets = new Map<string, Frame[]>()
  for (const item of items) {
    const k = key(item)
    if (!sets.has(k)) sets.set(k, [])
    sets.get(k)!.push(item)
  }
  return [...sets.values()]
}

/** Divide into the requested number of balanced, nonempty groups, preserving
 * as many single-model squadrons as capacity allows (§35.21). */
function divide(items: Frame[], limit: number, slots: number): Frame[][] {
  const models = partition(items, p => p.card.model)
  if (models.length > 1 && minimum(models, limit) <= slots) {
    return sizes(models, limit, slots).flatMap((n, i) => divide(models[i], limit, n))
  }
  const result: Frame[][] = []
  for (let offset = 0; slots; slots--) {
    const n = Math.ceil((items.length - offset) / slots)
    check(n > 0 && n <= limit, '§35.23 Impossible squadron size')
    result.push(items.slice(offset, offset + n))
    offset += n
  }
  return result
}

const minimum = (sets: Frame[][], limit: number) => sets.reduce((n, a) => n + Math.ceil(a.length / limit), 0)

function sizes(sets: Frame[][], limit: number, target: number) {
  const n = sets.map(a => Math.ceil(a.length / limit))
  const min = minimum(sets, limit)
  check(target >= min && target <= sets.flat().length, '§35.23 Cannot fit roster into ' + target + ' squadrons')
  for (let i = min; i < target; i++) {
    const largest = n.reduce((best, value, j) => sets[j].length / value > sets[best].length / n[best] ? j : best, 0)
    n[largest]++
  }
  return n
}

function groups(items: Frame[], limit: number, slots?: number): Group[] {
  // No mixed Italian/German planes, even for a German type flown by an Italian squadron.
  const sets = partition(items, p =>
    [p.card.nation, category(p), p.card.kind === 'boat', /:(ms406|63-11)$/.test(p.card.model)].join('/')
  )
  const allocation = sizes(sets, limit, slots ?? minimum(sets, limit))
  return sets.flatMap((set, i) => divide(set, limit, allocation[i]).map(batch => ({
    kind: category(batch[0]), water: batch[0].card.kind === 'boat',
    frames: batch.sort((a, b) => Number(b.refitted) - Number(a.refitted)),
  })))
}

/** Keep facility occupancy and ID allocation local to one setup. */
function deployer(s: Game) {
  const air = s.registers.air
  const used = new Map<string, number>()
  const serial = new Map<string, number>()
  function next(prefix: string) {
    const n = (serial.get(prefix) ?? 0) + 1
    serial.set(prefix, n)
    return prefix + ':' + n
  }

  function squadron(b: AirBase, nation: Nation, group: Group, mobile = false) {
    const physical = b.region === 'map' || mobile
    const id = next((physical ? 'sgsu:' : 'group:') + nation)
    issue(s, 'air.squadron', b.side, { id, nation, base: b.id, kind: group.kind, mobile })
    used.set(b.id, (used.get(b.id) ?? 0) + 1)
    // Batch each run of identical operational cards while keeping the first
    // ready positions in a squadron for refitted aircraft (§35.26).
    for (let i = 0; i < group.frames.length;) {
      const { card, refitted, designation } = group.frames[i]
      const ids: string[] = []
      while (i < group.frames.length && group.frames[i].card.model === card.model &&
        group.frames[i].refitted === refitted && group.frames[i].designation === designation) {
        ids.push(next('plane:opening:' + nation))
        i++
      }
      issue(s, 'air.add', b.side, { ...card, ids, refitted, squadron: id })
      if (designation) for (const key of ids) air.planes[key].designation = designation
    }
  }

  function placeGroups(nation: Nation, roster: Group[], locations?: readonly string[]) {
    const side = nation === 'cw' ? 'cw' : 'axis'
    const fields = Object.values(air.bases).filter(b => b.side === side && (locations
      ? locations.includes(b.hex) || locations.includes(b.id) : b.region === 'map'))
    for (const g of roster) {
      const free = fields.filter(b => boat(b.kind) === g.water && (used.get(b.id) ?? 0) < b.level)
      check(free.length, '§59.35 No available field for ' + g.frames[0]?.card.model)
      // Prefer a full service field for discretionary deployment. Rotate to
      // the least occupied one, breaking ties by the printed roster order.
      const cost = (b: AirBase) => (used.get(b.id) ?? 0) / b.level + Number(b.kind === 'strip')
      const b = free.reduce((a, b) => cost(b) < cost(a) ? b : a)
      squadron(b, nation, g)
    }
  }

  function pilots(nation: Nation, counts: Pilots, island = false) {
    if (s.world?.earnedAces) return
    const fighters = Object.values(air.planes).filter(p => air.squadrons[p.squadron].nation === nation &&
      (p.kind === 'fighter' || p.kind === 'fighterBomber') && (air.bases[p.base].region === 'malta') === island)
    const rank = (p: Plane) => Number(p.refitted) * 1000 + Number(!p.reserve) * 100 + p.maneuver + p.tacAir
    fighters.sort((a, b) => rank(b) - rank(a))
    let assigned = 0
    for (const rating of [6, 4, 3, 2, 1]) {
      for (let n = 0; n < (counts[rating] ?? 0); n++) {
        const p = fighters[assigned++]
        check(p, '§40.1 No fighter available for pilot')
        issue(s, 'air.pilot', p.side, {
          id: rating === 6 ? 'pilot:marseille' : next('pilot:' + nation),
          squadron: p.squadron, model: p.model, rating,
        })
      }
    }
  }
  return { squadron, placeGroups, pilots }
}
type Deployer = ReturnType<typeof deployer>

function malta(s: Game, m: CW['malta'], d: Deployer) {
  const fields = fixedRows().filter(b => b.area === 'malta')
  const roster = m.planes.flatMap(line => groups(frames([line]), 18, line.levels))
  const beach = roster.filter(q => q.water).length
  const levels = m.facility_levels
  // §44.14, R-165. A level hosts a group of up to 18. Preserve a basin
  // slot for each flying-boat group, then spread remaining levels over land.
  let land = levels === 'standard' ? 0 : levels - beach
  let strips = fields.filter(f => f.kind === 'airfield').length
  for (const b of fields) {
    let level = b.max_capacity!
    if (levels !== 'standard') {
      if (b.kind === 'airfield') {
        level = Math.ceil(land / strips--)
        land -= level
      } else level = b.kind === 'flying-boat-basin' ? beach : 0
    }
    fixed(s, b.id, level)
  }
  const ids = fields.map(b => b.id)
  d.placeGroups('cw', roster, ids)
  d.pilots('cw', m.pilots, true)
  const live = ids.filter(id => s.registers.air.bases[id].level > 0)
  const allocations = live.map((base, i) => ({
    base, light: Math.floor(m.aa_points / live.length) + Number(i < m.aa_points % live.length),
  }))
  issue(s, 'aircombat.maltaAA', 'cw', { allocations })
}

function commonwealth(s: Game, cw: CW, d: Deployer) {
  const na = cw.north_africa
  if (na?.squadrons) {
    for (const line of na.squadrons) {
      // §61.33 prints C4907 for the Hurricanes and C4807 for the strip.
      const hex = line.name === 'Tobruk' ? place('tobruk')[0] : line.hex ?? place(line.place!)[0]
      d.placeGroups('cw', groups(frames([line]), 16, 1), [hex])
    }
  } else if (na?.planes) {
    const roster = frames(na.planes)
    if (typeof na.sgsu === 'number') {
      // §60.42, §34.86. Keep the Free French together. Set up three
      // Gladiator units and two 9+ bomb units large enough to withdraw.
      const sets = partition(roster, p => /:(ms406|63-11)$/.test(p.card.model) ? 'french' : p.card.model)
      const opening = sets.flatMap(set => set[0].card.kind === 'boat'
        ? [...groups(set.slice(0, 12), 16), ...groups(set.slice(12), 16)] : groups(set, 16))
      check(opening.length === na.sgsu, '§60.42 Bad Commonwealth SGSU count')
      const eastern = Object.values(s.registers.air.bases).filter(b => b.region === 'map' && b.hex[0] === 'E')
      d.placeGroups('cw', opening, eastern.map(b => b.id))
    } else {
      // §62.33 permits as many as §34.82 allows. Favor full ready strength.
      const units = groups(roster, 18)
      check(units.length <= Math.ceil(roster.length / 12) + 2, '§34.82 Too many British SGSUs')
      d.placeGroups('cw', units)
    }
  } else {
    check(cw.squadrons, '§63.33 Missing Commonwealth deployment')
    for (const block of cw.squadrons) {
      const id = block.name.replace(/ \(off-map\)$/, '').toLowerCase().replaceAll(' ', '-')
      const sites = block.hex ? [block.hex] : block.name === 'Amiriya complex' ? amiriya() : [id]
      d.placeGroups('cw', groups(frames(block.planes), 24, block.sgsu), sites)
    }
  }
  d.pilots('cw', na?.pilots ?? cw.pilots!)
  malta(s, cw.malta, d)
}

function mediterranean(s: Game, d: Deployer, roster: Frame[]) {
  // §§43.11–13, 43.22. Enough of each model must stay north of the
  // Mediterranean. Use all eligible bombers, in balanced groups of 6–12.
  const all = groups(roster, 12)
  for (const [i, q] of all.entries()) {
    check(q.frames.length >= 6, '§43.22 Mediterranean group below six')
    const site = s.turn < 35 ? 'sicily' : s.turn === 57 && i % 3 === 2 ? 'sicily' : 'crete'
    d.squadron(s.registers.air.bases[site], 'german', q)
  }
}

function rommel(s: Game, axis: Axis, d: Deployer) {
  // §61.42 includes all deliveries through March. Under §34.84 all of
  // week four's planes can arrive at 26.1, before the 26.3 opening.
  type Arrival = { aircraft_id: string, aircraft: string, count: number, nation: string }
  type Month = { game_turns: { to: number }, arrivals: Arrival[] }
  const rows = table('axis-air-reinforcement-schedule').rows as Month[]
  const roster = frames(rows.filter(m => m.game_turns.to <= s.turn).flatMap(m => m.arrivals)
    .filter(e => e.nation === 'german').map(e => ({ ...e, type: e.aircraft })))
  const north = (p: Frame) => /:(fw-200-c|he-111|ju-88d)$/.test(p.card.model)
  mediterranean(s, d, roster.filter(north))
  const germans = groups(roster.filter(p => !north(p)), 16)
  const italians = groups(frames(axis.planes), 12)
  // A single field and strip provide seven slots. Split the force forward,
  // with remaining numbered Italian counters in the Tripoli box.
  const forward = (q: Group) => q.frames.filter(p => p.refitted).length
  italians.sort((a, b) => forward(b) - forward(a))
  const front = [...germans.filter(q => q.kind === 'fighter').slice(0, 2),
    ...germans.filter(q => q.kind === 'bomber').slice(0, 2)]
  d.placeGroups('german', front)
  d.placeGroups('italian', italians.slice(0, 3))
  const { tripoli, sicily } = s.registers.air.bases
  for (const q of germans) if (!front.includes(q)) d.squadron(tripoli, 'german', q)
  for (const [i, q] of italians.entries()) if (i >= 3) {
    const mobile = i < axis.sgsu
    d.squadron(mobile ? tripoli : sicily, 'italian', q, mobile)
  }

  const [a, b] = pair(s)
  const pilots = table('pilot-arrival') as {
    ratings: number[], nations: { nation: string, rows: { dice: number, pilots: number[] }[] }[]
  }
  const entry = pilots.nations.find(n => n.nation === 'de')?.rows.find(r => r.dice === a + b)
  check(entry, '§34.89 Missing German pilot table entry')
  d.pilots('german', Object.fromEntries(pilots.ratings.map((rating, j) => [rating, entry.pilots[j]])))
}

function crusader(s: Game, axis: Axis, d: Deployer) {
  const german = frames(axis.german_planes!)
  const north = (p: Frame) => /:(he-111|ju-88d)$/.test(p.card.model)
  mediterranean(s, d, german.filter(north))
  // §62.43 lists more counters than the on-map ceiling. Retain the
  // surplus as empty, mobile ground echelons in the Tripoli box (§36.5).
  const italy = frames(axis.planes)
  const africa = german.filter(p => !north(p))
  function deploy(nation: Nation, roster: Frame[], available: number, limit: number) {
    const n = Math.min(available, Math.ceil(roster.filter(p => p.card.nation === nation).length / 10))
    d.placeGroups(nation, groups(roster, limit, n))
    for (let i = n; i < available; i++) {
      d.squadron(s.registers.air.bases.tripoli, nation, { kind: i % 2 ? 'fighter' : 'bomber', water: false, frames: [] }, true)
    }
  }
  deploy('italian', italy, axis.sgsu, 12)
  deploy('german', africa, Number(axis.german_sgsu), 16)
}

function alamein(s: Game, axis: Axis, d: Deployer) {
  const germans = frames(axis.german as Line[])
  const crete = frames(axis.crete!)
  const italians = frames(axis.planes)
  d.placeGroups('german', groups(germans, 16, Number(axis.german_sgsu)))
  mediterranean(s, d, crete)
  // §63.43 lists 382 Italian planes but only 27 SGSUs (capacity 324).
  // §63.46 permits up to 10% of the Axis force in Italy/Sicily.
  const excess = italians.length - axis.sgsu * 12
  const north = new Set(italians.filter(p => category(p) === 'fighter' && !p.refitted).slice(0, excess))
  check(north.size === excess && 10 * excess <= germans.length + crete.length + italians.length,
    '§63.46 Italian overflow exceeds Mediterranean allowance')
  d.placeGroups('italian', groups(italians.filter(p => !north.has(p)), 12, axis.sgsu))
  d.placeGroups('italian', groups([...north], 12), ['sicily'])
}

export function skies(s: Game): void {
  if (!s.air) return
  check(s.phase === 'setup' && !Object.keys(s.registers.air.bases).length, '§59.3 Air setup already completed')
  const { axis, cw } = scenarioData(s).sides as { axis: { air: Axis }, cw: { air: CW } }
  const d = deployer(s)
  facilities(s, 'axis', axis.air.facilities)
  facilities(s, 'cw', cw.air.facilities)
  for (const hex of place('cairo')) {
    if (!s.registers.air.bases['airfield:' + hex]) mapBase(s, 'cw', hex, 'airfield')
  }
  // §60.32 disallows opening deployments in these two printed boxes.
  for (const id of ['italy', 'sicily']) if (!s.registers.air.bases[id]) fixed(s, id)
  withAirAdditions(s, () => {
    if (s.turn === 1) d.placeGroups('italian', groups(frames(axis.air.planes), 12, axis.air.sgsu))
    else if (s.turn === 26) rommel(s, axis.air, d)
    else if (s.turn === 57) crusader(s, axis.air, d)
    else if (s.turn === 102) alamein(s, axis.air, d)
    else throw new RangeError('No air roster for start GT ' + s.turn)
    d.pilots('italian', axis.air.pilots)
    if (typeof axis.air.german_pilots === 'object') d.pilots('german', axis.air.german_pilots)
    commonwealth(s, cw.air, d)
  })
}
