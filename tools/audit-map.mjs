// Independent checks of the downloaded map and the board exposed to players.
// node tools/audit-map.mjs [path/to/memoriesadrift/cna/data/map]
// The optional directory supplies the raw per-sheet reads and M-nnn overlays.
// See docs/audit/map.md for scan references and limits of the visual sample.
import { deepStrictEqual as eq, ok } from 'node:assert'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { cell, cells, distance, edge, neighbors, place } from '../src/world/map.ts'

const read = path => JSON.parse(readFileSync(path, 'utf8'))
const local = name => read(new URL('../data/' + name + '.json', import.meta.url))
const words = value => value.trim().split(/\s+/)
function unique(rows, field) {
  const entries = new Map(rows.map(row => [row[field], row]))
  eq(entries.size, rows.length, 'duplicate ' + field)
  return entries
}
const land = unique(local('map/hexes').hexes, 'id')
const sides = unique(local('map/hexsides').hexsides, 'key')
const places = unique(local('map/places').places, 'id')
const {sheets} = local('map/sheets')
const {seams} = local('map/seams')
const regions = local('map/regions')
eq([land.size, sides.size, places.size, cells.size], [7073, 4365, 51, 7073])

// The before image always refers to the original sheet, including records with
// a second correction. Apply the patches to a separate working copy in ID order.
function replay(directory) {
  const raw = {hex: new Map(), hexside: new Map()}
  for (const letter of 'ABCDEM') {
    const data = read(join(directory, 'raw', letter + '.json'))
    eq(data.sheet, letter)
    for (const [items, type, key] of [[data.hexes,'hex','id'], [data.hexsides,'hexside','key']]) {
      for (const item of items) {
        ok(!raw[type].has(item[key]), item[key])
        raw[type].set(item[key], item)
      }
    }
  }
  eq([raw.hex.size, raw.hexside.size], [7073, 3987])
  const corrected = structuredClone(raw)
  const files = readdirSync(join(directory,'corrections')).filter(f => /^M-\d+\.json$/.test(f)).sort()
  eq(files.length, 936)
  const targets = {hex:new Set(), hexside:new Set()}
  let operations = 0
  for (const [index, file] of files.entries()) {
    const {id, target, key, before, patches, seen, superseded} = read(join(directory, 'corrections', file))
    eq(id, 'M-' + String(index + 1).padStart(3, '0'), file)
    eq(file, id + '.json')
    eq(superseded, false, id)
    eq(raw[target].get(key) ?? null, before, id + ' raw precondition')
    targets[target].add(key)
    ok(/^scan:p(18[789]|19[01])$/.test(seen.scan) && seen.crop.length === 4 && seen.note, id)
    const rows = corrected[target]
    for (const {op, path, value} of patches) {
      ++operations
      if (op === 'add') {
        eq(path, '', id)
        ok(!rows.has(key), id)
        rows.set(key, value)
      } else if (op === 'remove') {
        eq(path, '', id)
        ok(rows.delete(key), id)
      } else {
        eq(op, 'replace', id)
        ok(/^\/(terrain|settlement|coastal|features|up)$/.test(path), id)
        ok(Object.hasOwn(rows.get(key), path.slice(1)), id)
        rows.get(key)[path.slice(1)] = value
      }
    }
  }
  eq([operations, targets.hex.size, targets.hexside.size], [966,29,889])
  for (const [reconstructed, current] of [[corrected.hex, land], [corrected.hexside, sides]]) {
    eq(reconstructed.size, current.size)
    for (const [key, record] of reconstructed) eq(record, current.get(key), key + ' replay')
  }
  console.log('Replayed ' + files.length + ' corrections (' + operations + ' operations), with all raw preconditions and outputs matching.')
}
if (process.argv[2]) replay(process.argv[2])

// Count half-widths east from a common origin. This calculation does not call
// the axial-coordinate helpers. The printed grid advances by 33 columns per
// mainland sheet (§37.42). Malta is a separate, unnumbered inset.
const dimensions = {
  A: [1,56,1,33,994], B: [1,61,1,33,1959], C: [1,51,1,33,1520],
  D: [1,42,1,33,1240], E: [1,44,1,34,1297], M: [5,13,0,6,63],
}
const deltas = {E:[2,0], NE:[1,1], NW:[-1,1], W:[-2,0], SW:[-1,-1], SE:[1,-1]}
const coord = (grid,x,y) => [grid,x,y].join('/')
const grid = new Map()
const points = new Map()
const bySheet = Object.fromEntries(Object.keys(dimensions).map(k => [k, 0]))
for (const [id, row] of land) {
  const sheet = row.sheet
  const y = Number(id.slice(1,3)), col = Number(id.slice(3))
  const [first, last, west, east] = dimensions[sheet]
  const x = 2 * (33 * 'ABCDEM'.indexOf(sheet) + col) - y % 2
  const plane = sheet === 'M' ? 'malta' : 'africa'
  ok(/^[ABCDEM]\d{4}$/.test(id) && id[0] === sheet, id)
  ok(y >= first && y <= last && col >= west && col <= east, id)
  ok(!grid.has(coord(plane,x,y)), id)
  grid.set(coord(plane,x,y), id)
  points.set(id,{plane,x,y,col})
  bySheet[sheet]++
}
eq(Object.keys(sheets).sort(), Object.keys(dimensions))
for (const [letter, data] of Object.entries(sheets)) {
  eq([...data.rows, ...data.cols, bySheet[letter]], dimensions[letter], letter)
  eq(data.odd_rows_shift, 'west')
}

// Actual frontier as read from the blue border on Map C, south to north.
// Rows 42–51 have no Egyptian land.
const border = [
  21,21,21,20,20,19,19,19,20,19,19,18,19,18,18,17,17,17,18,18,
  19,19,20,20,21,20,21,20,20,20,20,19,19,19,19,18,19,19,21,21,22,
  ...Array(10).fill(34),
]
eq(regions.whole_sheets, {A:'libya', B:'libya', D:'egypt', E:'egypt'})
eq(regions.split_sheet, {sheet:'C', west:'libya', east:'egypt',
  first_east_col: Object.fromEntries(border.map((c,r) => [r+1,c]))})
const graph = new Map()
const seamGrid = new Set()
const countries = {libya:0, egypt:0, null:0}
const transport = words('road railroad track unfinished-road unfinished-railroad')
const crossing = (a,b) => [a,b].sort().join('|')
let pairs = 0
for (const [a,{plane,x,y,col}] of points) {
  const links = {}
  for (const [dir,[dx,dy]] of Object.entries(deltas)) {
    const b = grid.get(coord(plane, x + dx, y + dy))
    if (!b) continue
    links[dir] = b
    if (a >= b) continue
    ++pairs
    if (a[0] !== b[0]) seamGrid.add(crossing(a,b))
    eq(distance(a,b), 1, a + ' to ' + b)
    eq(edge(a,b), edge(b,a), crossing(a,b))
    const {features,up} = edge(a,b)
    if (features.some(f => transport.includes(f))) {
      ok(cell(a).terrain !== 'sea' && cell(b).terrain !== 'sea', crossing(a,b))
    }
    if (features.includes('slope') || features.includes('escarpment')) ok(up === a || up === b, a)
    else eq(up, null, crossing(a,b))
  }
  graph.set(a,links)
  eq([...neighbors(a)].sort(), Object.values(links).sort(), a)
  const country = plane === 'malta' || cell(a).terrain === 'sea' ? null :
    a[0] === 'C' ? (col >= border[y-1] ? 'egypt' : 'libya') : regions.whole_sheets[a[0]]
  eq(cell(a).country, country, a)
  ++countries[country]
}
eq(countries, {libya:3701, egypt:3007, null:365})
eq([pairs,seamGrid.size], [20724,359])
eq(distance('M0802','A0802'), Infinity)
eq(distance('C3101','C3133'), 32) // §34 range example, EPUB 050
eq(distance('B3715','C4807'), 31) // EPUB 070, worked air distance

let interior = 0, margin = 0
const unresolved = [], unpaired = []
for (const [key,{a,b,side,features,up}] of sides) {
  eq(key, a + '|' + (b ?? side), key)
  ok(features.length && new Set(features).size === features.length, key)
  const other = b ?? graph.get(a)[side]
  if (b) {
    ++interior
    ok(a < b && a[0] === b[0] && side === null && Object.values(graph.get(a)).includes(b), key)
  } else {
    ++margin
    ok(side in deltas && other?.[0] !== a[0], key)
    if (!other) unpaired.push(key)
  }
  if (features.includes('slope') || features.includes('escarpment')) {
    if (up === null) unresolved.push(key)
    else ok(up === a || up === other, key)
  } else eq(up, null, key)
}
eq([interior, margin], [4226,139])
eq(unresolved.sort(), ['B1705|B1706','B1706|B1805'])
eq(unpaired.sort(), words('A4826|W C4322|E D0127|SE E0127|SW E0128|SW E1833|E E1934|NE E3433|E E3713|W'))

let single = 0, slope = 0, marked = 0
const joined = new Map()
eq(seams.map(s => [s.west+s.east,s.pairs.length]), [['AB',112],['BC',99],['CD',83],['DE',65]])
for (const group of seams) for (const pair of group.pairs) {
  const {west:a, east:b, west_side:left, east_side:right} = pair
  const key = crossing(a,b)
  joined.set(key, pair)
  ok(seamGrid.delete(key), key)
  eq([a[0],b[0],graph.get(a)[left],graph.get(b)[right]], [group.west,group.east,b,a], key)
  const l = sides.get(a + '|' + left), r = sides.get(b + '|' + right)
  const one = l?.features ?? [], two = r?.features ?? []
  const union = [...new Set([...one,...two])].sort()
  const singleSide = union.filter(f => one.includes(f) !== two.includes(f))
  eq([...pair.features].sort(), union, key)
  eq(pair.one_side_only ?? [], singleSide, key)
  eq(pair.up ?? null, l?.up ?? r?.up ?? null, key)
  if (l?.up && r?.up) eq(l.up, r.up, key)
  if (singleSide.length) ++single
  if (union.length) ++marked
  if (pair.up) ++slope
}
eq([seamGrid.size,marked,single,slope], [0,68,8,25])
console.log('Checked 7,073 hexes and countries, 20,724 neighbor pairs, 4,365 side records and 359 seams on six sheets.')

// Map A's Summary of Important Locations, printed symbols, and the air
// deployment on EPUB 078. Use airfield symbols for the unnumbered Malta inset.
const anchors = {
  'el-agheila':'A1816', 'ras-el-ali':'A2010', 'mersa-brega':'A2021',
  'marble-arch':'A2109', agedabia:'A2629', nofilia:'A2703', zuetina:'A2928',
  soluch:'A4130', benghazi:'A4827', benina:'A4829', jalo:'B0513', derna:'B5925',
  siwa:'C0127', 'el-al-thed':'C0224', 'el-qaqa':'C0716', 'giarabub-oasis-south':'C0718',
  'giarabub-oasis-north':'C0919', giarabub:'C1014', 'el-grein':'C1715',
  'fort-maddalena':'C3019', 'bir-scheferzen':'C3419', 'sidi-omar':'C3618',
  'buq-buq':'C3926', 'fort-capuzzo':'C4020', sollum:'C4021', 'bir-el-gubi':'C4108',
  'sidi-barrani':'C4131', bardia:'C4321', gambut:'C4414', 'bir-el-menastir':'C4419',
  'el-adem':'C4507', tobruk:'C4807', 'mersa-matruh':'D3714', helwan:'E1430',
  cairo:'E1730 E1829 E1830 E1930 E1931', abbassia:'E2132', almaza:'E2133',
  'el-hamman':'E3007', 'burg-el-arab':'E3109', amiriya:'E3212', dekheila:'E3512',
  'alexandria-west':'E3613', 'alexandria-east':'E3714', aboukir:'E3815', rosetta:'E4019',
  'hal-far':'M0505', kalafrana:'M0506', safi:'M0604', luqa:'M0704',
  takali:'M0802', valletta:'M0805',
}
const ports = words('A2010 A2703 A2928 A4827 B5925 C4021 C4321 C4807 D3714 E3613 E3714 E3815 E4019 M0805')
eq(Object.keys(anchors).sort(), [...places.keys()].sort())
const misplaced = []
for (const [id, locations] of Object.entries(anchors)) {
  const source = places.get(id)
  ok(land.has(source.hex), id)
  if (source.hex !== words(locations)[0]) misplaced.push(id)
  eq(place(id), words(locations), id)
  for (const hex of words(locations)) {
    eq(cell(hex).placeId, id, hex)
    eq(cell(hex).port, ports.includes(hex), hex)
    if (source.kind !== 'feature') eq(cell(hex).settlement, source.kind, hex)
  }
}
eq(misplaced.sort(), words('giarabub-oasis-north giarabub-oasis-south hal-far'))
eq(place('alexandria'), ['E3613','E3714']) // R-181, R-187
eq(place('mechili'), ['B4921'])
eq(place('halfaya-pass'), ['C3922','C3821']) // R-186
for (const [name,id] of Object.entries({
  'ben-gania':'B3715', 'bir-el-qatrani':'D2903', qara:'D1109', 'bir-victoria':'E2520', 'wadi-natrun':'E2418',
})) eq(place(name), [id], name)
eq(cell('D1008').settlement, null)
eq(cell('D1109').settlement, 'village')
for (const id of ['D2903','E2520']) eq(cell(id).settlement, 'bir')
const malta = local('tables/fixed-air-facilities').rows.filter(r => r.area === 'malta')
eq(malta.length, 6)
for (const row of malta) {
  eq(row.hex, anchors[row.id])
  const expected = row.id === 'kalafrana' ? ['flying-boat-basin',3] :
    row.id === 'valletta' ? ['flying-boat-alighting-area',1] : ['airfield',6]
  eq([row.kind,row.max_capacity], expected, row.id)
}

// Hand-read visual sample across the five mainland sheets. A settlement
// does not replace the underlying terrain unless it is a major city.
const terrain = {
  clear: 'A1913 A2802 A5230 B3715 B5804 C0718 C0919 C1715 C3922 D2903 D3714 E2418 E3106 E3211 E3212 E3410 E3717',
  gravel: 'A0101 B3917 C4501',
  rough: 'B5809 C4617 D3419 D3616',
  mountain: 'B5718 B5813', vegetation:'B5501 B5601 B5602 B5703',
  desert: 'B0513 C0217 E3818', delta:'E3614 E3716',
  marsh: 'B1605 B1705 B1805 C0130 C0233 C0817 C0918 D2228 E2218 E2219 E2316 E2317 E2318 E2415 E2416 E2417 E3102',
  sea: 'A2803 A2804 C4906 C4907 E0821 E0822 E0924',
  swamp: 'E3311 E3312 E3412 E3413 E3414',
  city: 'A4827 C4321 C4807 E1430 E1730 E1829 E1830 E1930 E1931 E3613 E3714',
}
const sample = new Set()
for (const [type, group] of Object.entries(terrain)) for (const id of words(group)) {
  ok(!sample.has(id), id)
  sample.add(id)
  eq(cell(id).terrain, type, id)
}
// Independent second reading of the printed interiors of every imported
// rock/gravel hex. Keep tracks and the stippled relief on the hexsides.
const bare = words('A1720 C0431 C0532 C0914 C4312 C4412 C4414 C4505 C4507 C4512 C4513 C4514 D2008 D2713 D2833 D2918 D3322 D3611 E1908')
const gravelReadings = {}
for (const [id, source] of land) if (source.terrain === 'gravel') {
  const expected = bare.includes(id) ? 'clear' : 'gravel'
  eq(cell(id).terrain, expected, id)
  if (expected === 'clear') ok(neighbors(id).some(h =>
    edge(id,h).features.some(t => t === 'slope' || t === 'ridge')), id)
  gravelReadings[id[0]] = (gravelReadings[id[0]] ?? 0) + 1
  sample.add(id)
}
eq(gravelReadings, { A:232, B:178, C:14, D:37, E:2 })
for (const id of words('C0817 C0918')) eq(cell(id).settlement, null, id)
for (const id of words('B0513 C0127 C0130 C0224 C0233 C0716 C0718 C0919')) eq(cell(id).settlement, 'oasis', id)
// Account for every changed terrain, settlement or coastal flag, including
// well classifications reported in the map decisions by the map maintainer.
const mixed = words('A1913 A2802 A5230 B5601 B5703 B5804 D3616 E3102 E3106 E3410 E3717')
const aliases = {'major-city':'city', 'heavy-vegetation':'vegetation', 'salt-marsh':'marsh'}
const diffsByField = {}
for (const [id,source] of land) {
  for (const field of ['terrain','settlement','coastal']) {
    const before = field === 'terrain' ? aliases[source.terrain] ?? source.terrain : source[field]
    const after = cell(id)[field]
    if (before === after) continue
    const key = [field,String(before),String(after)].join(' ')
    diffsByField[key] ??= []
    diffsByField[key].push(id)
  }
}
for (const ids of Object.values(diffsByField)) ids.sort()
eq(diffsByField, {
  'terrain gravel clear': bare,
  'terrain sea clear': words('A1913 A2802 A5230 B5804 E3106 E3410 E3717'),
  'terrain sea vegetation': words('B5601 B5703'),
  'terrain sea rough': ['D3616'],
  'terrain sea marsh': ['E3102'],
  'coastal false true': mixed,
  'coastal true false': words('A1812 A5131 B5502 B5603 B5705 C4617 D3516 E3001 E3006 E3311 E3616 E3617 E3718'),
  'settlement village bir': words('A1622 A1825 B3406 B4223 C0812 C3020 C3029 C3630 C4102 D2814 D2903 D2909 D3015 E2520'),
  'settlement null oasis': words('C0130 C0233 C0718 C0919'),
  'settlement oasis null': words('C0817 C0918'),
  'settlement village null': ['D1008'],
  'settlement null village': ['D1109'],
})
console.log('Compared all 51 named positions, Malta’s six fixed facilities and ' + sample.size + ' terrain readings with the board.')

// A reference here means that the printed route is continuous, including a
// few ambiguous corners interpreted under R-002. It need not follow a ruler
// through the center of the hexside. Check every feature of each selected pair.
const readings = {
  road: 'A2703/A2802 A2109/A2208 A2123/A2124 A4828/A4929 A5231/A5332 B5812/B5813 B4832/B4933 B4933/C4901 E3716/E3717 E3717/E3817 ' +
    'B5404/B5504 B5513/B5514 B5628/B5728 B5917/B5918 B5920/B5921 E2914/E3013 E3715/E3815 E3325/E3326 E3929/E4028',
  'railroad road': 'D3419/D3420 D3231/D3232 D3615/D3616 D3517/D3616 E3613/E3714 E2927/E3027 E1929/E1930 E3523/E3623 E3525/E3526',
  track: 'B5501/B5601 B5601/B5602 B5602/B5703 B5703/B5704 B5704/B5804 B5804/B5805 B1604/B1605',
  'unfinished-road': 'B5620/B5720 C3822/C3922',
  'unfinished-railroad': 'C3633/D3601',
  'ridge unfinished-railroad': 'C4411/C4511',
  'slope track': 'B1605/B1706 C3821/C3922',
  slope: 'B1705/B1706 B1706/B1805 B1706/B1806',
  escarpment: 'D2228/D2328 C3921/C3922',
  wadi: 'B5809/B5810',
  'road wadi': 'B5712/B5812 B5130/B5229',
  'track wadi': 'D1008/D1109',
  'major-river': 'E1730/E1829',
  'major-river road': 'E3127/E3226 E3325/E3424',
  'major-river railroad road': 'E3525/E3624',
  'minor-river road': 'E1829/E1830 E1930/E2030 E3821/E3822',
  'minor-river railroad': 'E3413/E3414 E1930/E1931',
  'minor-river railroad road': 'E1829/E1930',
  coast: 'B5330/B5331 E3513/E3514 E3514/E3613',
  'coast road': 'E3614/E3714',
  lake: 'E3717/E3616 E3717/E3617 E3717/E3718',
  '': 'C4905/C4906 C3923/C3924 C4122/C4221 D3519/D3520 E1930/E2029 E3715/E3716 E3525/E3625',
}
const inspected = new Set()
for (const [types, roads] of Object.entries(readings)) for (const pair of words(roads)) {
  const [a,b] = pair.split('/')
  ok(!inspected.has(crossing(a,b)), pair)
  inspected.add(crossing(a,b))
  eq([...edge(a,b).features].sort(), types ? words(types).sort() : [], pair)
}
for (const [up, others] of Object.entries({
  B1706:'B1605 B1705 B1805 B1806', C3821:'C3922', C3921:'C3922', D2328:'D2228',
})) for (const down of words(others)) eq(edge(up,down).up, up, crossing(up,down))
let changes = 0
for (const [a,links] of graph) for (const b of Object.values(links)) {
  if (a >= b) continue
  const key = crossing(a,b)
  const source = joined.get(key) ?? sides.get(key)
  const {features,up} = edge(a,b)
  if ([...features].sort().join() !== [...source?.features ?? []].sort().join() || up !== (source?.up ?? null)) {
    ok(inspected.has(key), 'missing scan check for adjusted crossing ' + key)
    ++changes
  }
}
eq(changes,47)
console.log('Checked ' + inspected.size + ' crossings including all ' + changes + ' local changes, seven high ends and the Map D erratum.')

// Independent replication of R-019. Start at either Alexandria city hex
// and count the first sea neighbor as one. Compare the pinned sea terrain
// to the sea and coastal route under §§30.14–15, avoiding transit ports.
function fromAlexandria(passable) {
  const steps = new Map([['E3613',0],['E3714',0]])
  for (const [a,d] of steps) {
    if (d && cell(a).port) continue
    for (const b of Object.values(graph.get(a))) {
      if (!steps.has(b) && passable(b)) steps.set(b,d + 1)
    }
  }
  return steps
}
const stops = words('B5730 B5830 B5829 B5926 B6025 B6024')
const seaDistance = fromAlexandria(id => land.get(id).terrain === 'sea')
const seaCounts = stops.map(id => seaDistance.get(id))
eq(seaCounts, [102,102,103,107,108,109])
const coastal = fromAlexandria(id => cell(id).terrain === 'sea' || cell(id).coastal)
eq(stops.map(id => coastal.get(id)), [99,100,100,104,105,106])
eq([coastal.get('C4807'),coastal.get('B5925')], [84,105])
ok(!fromAlexandria(id => id !== 'E3102' && land.get(id).terrain === 'sea').has('B5829'))
console.log('R-019 pinned sea-only distances are ' + seaCounts.join(', ') + ' (two longer than the ruling’s examples).')
console.log('Using coastal routes gives 100 steps to B5829, 84 to Tobruk and 105 to Derna.')

// EPUB 070, bottom of SPI Air Game Rules p. 24. The chart shares §56.26
// with unrelated text. It does not specify the city endpoint or a path.
const towns = words('nofilia marble-arch el-agheila benghazi derna tobruk bardia mersa-matruh alexandria cairo')
const printed = [
  [], [9], [19,10], [61,52,42], [98,89,79,37], [121,112,102,60,23], [138,129,119,77,40,17],
  [174,165,155,113,76,53,36], [213,204,194,152,115,92,75,39], [239,230,220,178,141,118,101,65,31],
]
function roadSteps(starts, finishedOnly) {
  const steps = new Map(starts.map(id => [id,0]))
  // FIFO traversal. A newly reached cell is appended to the Map.
  for (const [a,d] of steps) for (const b of Object.values(graph.get(a))) {
    const {features} = edge(a,b)
    if (!steps.has(b) && (features.includes('road') || (!finishedOnly && features.includes('unfinished-road')))) {
      steps.set(b,d + 1)
    }
  }
  return steps
}
const diffs = []
for (const [i,name] of towns.entries()) {
  const steps = roadSteps(place(name), false)
  eq(printed[i].length, i)
  for (const [j,chart] of printed[i].entries()) {
    const shortest = Math.min(...place(towns[j]).map(id => steps.get(id) ?? Infinity))
    ok(Number.isFinite(shortest), name + ' to ' + towns[j])
    diffs.push(chart - shortest)
    // All printed numbers are sums along the ordered list of towns, with
    // one separate approach to Cairo via Matruh that bypasses Alexandria.
    if (i - j > 1) {
      const via = i === 9 ? 7 : i-1
      eq(chart, printed[i][via] + (j === via ? 0 : printed[via][j]), name + ' via ' + towns[via])
    }
  }
}
const distribution = Array.from({length:7}, (_,i) => diffs.filter(n => n === i).length)
eq(diffs.length, 45)
eq(distribution,[10,10,7,4,8,2,4])
eq(roadSteps(['A2703'], true).get('A1816'), 19) // M-933
eq(roadSteps(['C4807'], true).has('D3714'), false) // §24.51, unfinished coastal section
eq(roadSteps(['C4807'], false).get('D3714'), 50)
eq(roadSteps(['E3613'], false).get('E1830'), 31) // choosing different city endpoints
console.log('§56.26 road table minus shortest fully built route, 0 through 6 hexes: ' + distribution.join(', ') + ' of 45.')

// Count exact structured coordinate values, separately from free text and
// from any legal-placement checks that require knowing the type of unit.
const refs = new Set(), inWater = []
let count = 0
function inspect(value, file) {
  if (typeof value === 'string' && /^[A-EM]\d{4}$/.test(value)) {
    ++count
    refs.add(value)
    ok(graph.has(value), file + ' ' + value)
    if (cell(value).terrain === 'sea') inWater.push([file,value])
  } else if (value && typeof value === 'object') {
    for (const child of Object.values(value)) inspect(child,file)
  }
}
const scenarios = new URL('../data/scenarios/', import.meta.url)
const files = readdirSync(scenarios).filter(file => file.endsWith('.json'))
for (const file of files) inspect(read(new URL(file,scenarios)),file)
eq([files.length,count,refs.size], [10,756,244])
eq(inWater, [['rommels-arrival.json','C4907']]) // §61.33, Tobruk
console.log('All 756 coordinate values in ten scenarios resolve to 244 cells. C4907 is sea, Tobruk is C4807.')
