import hexData from '../../data/map/hexes.json' with { type: 'json' }
import sideData from '../../data/map/hexsides.json' with { type: 'json' }
import placeData from '../../data/map/places.json' with { type: 'json' }
import regions from '../../data/map/regions.json' with { type: 'json' }
import seamData from '../../data/map/seams.json' with { type: 'json' }
import sheetData from '../../data/map/sheets.json' with { type: 'json' }
import facilities from '../../data/tables/fixed-air-facilities.json' with { type: 'json' }

export type Terrain = 'clear' | 'gravel' | 'marsh' | 'vegetation' | 'rough' | 'mountain'
  | 'delta' | 'desert' | 'city' | 'swamp' | 'sea'
type Country = 'libya' | 'egypt' | null

export interface Cell {
  readonly id: string
  readonly sheet: string
  readonly row: number
  readonly column: number
  /** Axial coordinate paired with row. Malta uses a separate grid. */
  readonly q: number
  readonly terrain: Terrain
  readonly coastal: boolean
  readonly settlement: string | null
  readonly placeId: string | null
  readonly port: boolean
  readonly country: Country
}

export interface Edge {
  readonly features: readonly string[]
  /** Higher endpoint on both traversals of a slope or escarpment. */
  readonly up: string | null
}

const terrainNames: Record<string, Terrain> = {
  clear: 'clear', gravel: 'gravel', 'salt-marsh': 'marsh', 'heavy-vegetation': 'vegetation',
  rough: 'rough', mountain: 'mountain', delta: 'delta', desert: 'desert',
  'major-city': 'city', swamp: 'swamp', sea: 'sea',
}
const empty: readonly string[] = Object.freeze([])
const plain: Edge = Object.freeze({ features: empty, up: null })
const locations = new Map<string, readonly string[]>()
const labels = new Map<string, { id: string, port: boolean }>()
// §44.11–12. Use the facility symbol, which differs from the label at Hal Far.
const malta = new Map(facilities.rows.filter(f => f.area === 'malta').map(f => [f.id, f.hex]))
// The palms on Map C lie one hex east and one hex southeast of M-138/M-139.
const oasisSites = new Map([['giarabub-oasis-north', 'C0919'], ['giarabub-oasis-south', 'C0718']])
for (const p of placeData.places) {
  const hexes = Object.freeze(p.hexes ? [...p.hexes] : [malta.get(p.id) ?? oasisSites.get(p.id) ?? p.hex])
  locations.set(p.id, hexes)
  for (const id of hexes) labels.set(id, p)
}
// R-187 treats Alexandria as one city. Its two port locations remain addressable.
locations.set('alexandria', Object.freeze([...place('alexandria-west'), ...place('alexandria-east')]))
// Map A's Summary of Important Locations covers both ends of the pass.
locations.set('halfaya-pass', Object.freeze(['C3922', 'C3821']))
for (const hex of place('halfaya-pass')) labels.set(hex, { id: 'halfaya-pass', port: false })

// Printed settlement labels not indexed in places.json. The Terrain Key gives
// villages and birs one dot symbol, so §52 uses the printed name to distinguish them.
for (const [hex, id] of Object.entries({
  A0817: 'maradah', A1318: 'maaten-groter', A1520: 'maaten-belcierbat', A1622: 'bir-es-suera',
  A1825: 'bir-el-ginn', A1829: 'el-gtafia', A2032: 'el-hosaiet', A2332: 'belindah',
  A3233: 'antelat', A3331: 'beda-fomm', A3727: 'carcura', A3729: 'el-magrun',
  A3933: 'sceleidima', A4127: 'ghemines', A4232: 'sidi-brabrin', A4329: 'giardina',
  A4728: 'el-berca', A4830: 'er-regima',
  B0707: 'augila', B0712: 'el-ergh', B2602: 'giuf-el-matar', B3002: 'saunu',
  B3208: 'maaten-el-grara', B3406: 'bir', B3715: 'ben-gania', B4004: 'msus',
  B4223: 'bir-tengeder', B4432: 'rotunda-segnali', B4810: 'charuba', B4901: 'el-abiar',
  B4921: 'mechili', B4933: 'gazala', B5229: 'tmimi', B5331: 'bomba',
  B5407: 'tecnis', B5410: 'maraua', B5501: 'tocra', B5504: 'barce',
  B5518: 'chaulan', B5526: 'martuba', B5605: 'maddelena', B5607: 'el-garib',
  B5610: 'el-ebia', B5717: 'el-ohegab', B5805: 'tolmeta', B5916: 'cyrene',
  B5917: 'ztert', B5919: 'el-gubba', B5920: 'giovanni-berta', B6012: 'el-hamia',
  B6117: 'apollonia',
  C0805: 'el-mesceca', C0812: 'bir-bu-salama', C1118: 'ain-melfa', C3020: 'bir-el-esc-scegga',
  C3029: 'bir-khamsa', C3111: 'el-guasc', C3125: 'el-hamra', C3427: 'sofafi',
  C3617: 'libyan-omar', C3630: 'bir-emba', C3714: 'gabr-saleh', C3721: 'sidi-suleiman',
  C4102: 'bir-hacheim', C4122: 'emr-eivallis', C4218: 'sidi-azeiz', C4303: 'knightsbridge',
  C4409: 'sidi-rezegh', C4704: 'acroma', C4716: 'mersa-gobes', C4717: 'mersa-lucah',
  D1109: 'qara', D2814: 'bir-khadir', D2903: 'bir-el-qatrani', D2909: 'bir-el-gellaz',
  D3015: 'bir-talab', D3115: 'minqar-qaim', D3227: 'qotafiya', D3232: 'sidi-abd-el-rahman',
  D3323: 'fuka', D3326: 'galal', D3328: 'ghaza', D3329: 'el-daba',
  D3418: 'sidi-haneish', D3516: 'gerawla', D3517: 'qasara', D3520: 'maaten-baggush',
  D3612: 'charing-cross',
  E1728: 'mena', E2024: 'jebel-hamzi', E2031: 'heliopolis', E2418: 'wadi-natrun',
  E2520: 'bir-victoria', E2632: 'bilbeis', E2829: 'zagazig', E3002: 'el-alamein',
  E3027: 'tanta', E3516: 'kafr-el-douwar', E3817: 'idku', E4227: 'baltim',
})) {
  locations.set(id, Object.freeze([hex]))
  labels.set(hex, { id, port: false })
}

export function place(id: string): readonly string[] {
  return locations.get(id) ?? empty
}

const split = regions.split_sheet
const frontier: Record<string, number> = split.first_east_col
const whole: Record<string, string> = regions.whole_sheets
function region(sheet: string, row: number, column: number): Country {
  const name = sheet === split.sheet
    ? column >= frontier[row] ? split.east : split.west
    : whole[sheet]
  if (name === 'egypt' || name === 'libya') return name
  return null
}

// Use the printed sheet widths, even where only a few shoreline hexes exist.
const offsets = new Map<string, number>([['M', 0]])
let width = 0
for (const sheet of ['A', 'B', 'C', 'D', 'E'] as const) {
  offsets.set(sheet, width)
  width += sheetData.sheets[sheet].cols[1]
}
const index = new Map<string, Cell>()
const links = new Map<string, readonly string[]>()
const sides = new Map<string, Edge>()
const gridKey = (sheet: string, q: number, row: number) => `${sheet === 'M' ? 'M' : 'A'}:${q}:${row}`

// Printed transport routes pass through the dry part of these mostly water
// hexes. Keep them coastal for ships. See the scan references in map.md.
const coastalGround = new Map<string, Terrain>([
  ['A1913', 'clear'], ['A2802', 'clear'], ['A5230', 'clear'],
  ['B5601', 'vegetation'], ['B5703', 'vegetation'], ['B5804', 'clear'],
  ['D3616', 'rough'], ['E3102', 'marsh'], ['E3106', 'clear'],
  ['E3410', 'clear'], ['E3717', 'clear'],
])
// The printed terrain key distinguishes the hollow stones of rock/gravel
// from the stippled edges of a slope or ridge. Only the latter are present
// in these hexes. Preserve the side features and price the interiors as clear.
const clearInteriors = new Set([
  'A1720', 'C0431', 'C0532', 'C0914', 'C4312', 'C4412', 'C4414', 'C4505', 'C4507',
  'C4512', 'C4513', 'C4514', 'D2008', 'D2713', 'D2833', 'D2918', 'D3322', 'D3611', 'E1908',
])
// Inland neighbors behind the corrected coastal strips and the Idku lagoon.
const inland = new Set([
  'A1812', 'A5131', 'B5502', 'B5603', 'B5705', 'C4617', 'D3516',
  'E3001', 'E3006', 'E3311', 'E3616', 'E3617', 'E3718',
])
const palms = new Set([...oasisSites.values(), 'C0130', 'C0233'])
function settlementAt(hex: string, symbol: string | null, label?: string): string | null {
  if (palms.has(hex)) return 'oasis'
  if (hex === 'C0918' || hex === 'C0817' || hex === 'D1008') return null
  if (hex === 'D1109') return 'village'
  if (label === 'bir' || label?.startsWith('bir-')) return 'bir'
  return symbol
}

function buildGrid() {
  const grid = new Map<string, string>()
  for (const { id, sheet, terrain, coastal, settlement: symbol } of hexData.hexes) {
    const offset = offsets.get(sheet)
    if (offset === undefined || !terrainNames[terrain]) throw new Error(`Unknown map data at ${id}`)
    const row = Number(id.slice(1, 3))
    const column = Number(id.slice(3))
    // Rows increase northward. On all six sheets odd rows are half a hex west.
    const q = offset + column - Math.ceil(row / 2)
    const label = labels.get(id)
    const ground = clearInteriors.has(id) ? 'clear' : coastalGround.get(id) ?? terrainNames[terrain]
    const settlement = settlementAt(id, symbol, label?.id)
    index.set(id, Object.freeze({
      id, sheet, row, column, q, terrain: ground, settlement,
      coastal: (coastal || coastalGround.has(id)) && !inland.has(id),
      placeId: label?.id ?? null,
      port: sheet === 'M' ? label?.id === 'valletta' : label?.port ?? false,
      country: ground === 'sea' ? null : region(sheet, row, column),
    }))
    grid.set(gridKey(sheet, q, row), id)
  }
  // Deterministic order E, NE, NW, W, SW, SE. Missing coordinates stay off board.
  const steps = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]]
  for (const { id, sheet, q, row } of index.values()) {
    const around: string[] = []
    for (const [dq, dr] of steps) {
      const next = grid.get(gridKey(sheet, q + dq, row + dr))
      if (next) around.push(next)
    }
    links.set(id, Object.freeze(around))
  }
}
buildGrid()

// Freezing a Map alone still allows .set(), .delete() and .clear(). Keep the
// backing index private, including in the third argument passed to forEach.
export const cells: ReadonlyMap<string, Cell> = Object.freeze({
  size: index.size,
  get: index.get.bind(index),
  has: index.has.bind(index),
  entries: index.entries.bind(index),
  keys: index.keys.bind(index),
  values: index.values.bind(index),
  [Symbol.iterator]: index[Symbol.iterator].bind(index),
  forEach(callback: (value: Cell, key: string, map: ReadonlyMap<string, Cell>) => void, thisArg?: unknown) {
    for (const [id, value] of index) callback.call(thisArg, value, id, cells)
  },
})

export function cell(hex: string): Cell {
  const found = index.get(hex)
  if (!found) throw new RangeError(`Unknown hex ${hex}`)
  return found
}

export function isLand(hex: string): boolean {
  const found = index.get(hex)
  return !!found && found.terrain !== 'sea'
}

export function country(hex: string): Country {
  return index.get(hex)?.country ?? null
}

/** Physical neighbors include water. Traversal rules belong to the caller. */
export function neighbors(hex: string): readonly string[] {
  return links.get(hex) ?? empty
}

export function adjacent(a: string, b: string): boolean {
  return neighbors(a).includes(b)
}

/** Unobstructed range on one grid, independent of movement costs or routes. */
export function distance(a: string, b: string): number {
  const x = index.get(a), y = index.get(b)
  if (!x || !y || (x.sheet === 'M') !== (y.sheet === 'M')) return Infinity
  const dq = x.q - y.q, dr = x.row - y.row
  return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr))
}

const edgeKey = (a: string, b: string) => a < b ? `${a}|${b}` : `${b}|${a}`
function register(a: string, b: string, features: string[], up: string | null) {
  const key = edgeKey(a, b)
  if (!adjacent(a, b)) throw new Error(`Invalid map edge ${key}`)
  if (!features.length) return
  // M-747 and M-748 could not resolve the band. M-749 and the surrounding
  // slopes put the clear ground above the marsh. See docs/decisions/map.md.
  if (!up && (key === 'B1705|B1706' || key === 'B1706|B1805')) up = 'B1706'
  if ((features.includes('slope') || features.includes('escarpment')) && up !== a && up !== b)
    throw new Error(`Missing high end of ${key}`)
  sides.set(key, Object.freeze({ features: Object.freeze([...features]), up }))
}
for (const { a, b, features, up } of sideData.hexsides) {
  if (b) register(a, b, features, up)
}
// The joined pairs supersede the single-sheet perimeter records with b=null.
for (const seam of seamData.seams) {
  for (const p of seam.pairs) register(p.west, p.east, p.features, p.up ?? null)
}

// R-002, R-132 and §§8.33, 8.85. Restore the printed roads at the map exit,
// coastal vertices and rail crossings. An unfinished road remains unfinished.
function crossings(features: string[], pairs: string[][]) {
  for (const [a, b] of pairs) register(a, b, features, null)
}
crossings(['road'], [
  ['A2703', 'A2802'], ['A2123', 'A2124'], ['A4828', 'A4929'], ['A5231', 'A5332'],
  ['B5812', 'B5813'], ['B4832', 'B4933'], ['E3716', 'E3717'], ['E2914', 'E3013'],
  ['E3715', 'E3815'], ['E3325', 'E3326'], ['E3929', 'E4028'],
  ['B5404', 'B5504'], ['B5513', 'B5514'], ['B5628', 'B5728'], ['B5917', 'B5918'], ['B5920', 'B5921'],
])
register('B5130', 'B5229', ['wadi', 'road'], null)
crossings(['railroad', 'road'], [
  ['D3419', 'D3420'], ['D3231', 'D3232'], ['E2927', 'E3027'], ['E1929', 'E1930'],
  ['E3523', 'E3623'], ['E3525', 'E3526'],
])
// Follow the lines across the Nile bridges, retaining water beneath them.
crossings(['minor-river', 'road'], [
  ['E1829', 'E1830'], ['E1930', 'E2030'], ['E3821', 'E3822'],
])
crossings(['major-river', 'road'], [['E3127', 'E3226'], ['E3325', 'E3424']])
register('E1829', 'E1930', ['minor-river', 'railroad', 'road'], null)
register('E1930', 'E1931', ['minor-river', 'railroad'], null)
register('E3525', 'E3624', ['major-river', 'railroad', 'road'], null)
sides.delete('E1930|E2029') // The railway into Cairo runs through E1929.
register('B5620', 'B5720', ['unfinished-road'], null)
crossings(['track'], [['B5501', 'B5601'], ['B5602', 'B5703'], ['B5704', 'B5804']])
register('B1605', 'B1706', ['slope', 'track'], 'B1706')
register('D1008', 'D1109', ['wadi', 'track'], null)
sides.delete('C4905|C4906') // A cliff above the water, no printed track.
// §10.21. The shore leaves a land crossing on these three shared sides.
for (const key of ['C3923|C3924', 'C4122|C4221', 'D3519|D3520']) sides.delete(key)
// The Idku causeway crosses the lagoon west to east only.
for (const other of ['E3616', 'E3617', 'E3718']) register('E3717', other, ['lake'], null)

export function edge(a: string, b: string): Edge {
  if (!adjacent(a, b)) throw new RangeError(`Hexes are not adjacent: ${a}, ${b}`)
  return sides.get(edgeKey(a, b)) ?? plain
}
