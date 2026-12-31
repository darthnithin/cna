// Printed source checks, independent of the scenario JSON generator.
// Run with node tools/audit-scenarios.mjs. See docs/audit/scenarios.md.
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { catalog, countStages } from '../src/calendar.ts'
import { Match } from '../src/match.ts'
import { exampleFacts, score } from '../src/victory.ts'
import { scenarioData } from '../src/setup/scenario.ts'
import { cells, cell, isLand, place } from '../src/world/map.ts'

const read = name => JSON.parse(readFileSync(new URL('../data/' + name + '.json', import.meta.url), 'utf8'))
const raw = name => read('scenarios/' + name)
const words = text => text.trim().split(/\s+/)
const checks = new Map()
const failures = []
function check(group, label, actual, expected) {
  checks.set(group, (checks.get(group) ?? 0) + 1)
  if (!isDeepStrictEqual(actual, expected)) failures.push({ group, label, actual, expected })
}
function compare(group, label, vector, source) {
  const expected = words(source)
  if (vector.length !== expected.length)
    failures.push({ group, label, actualCount: vector.length, expectedCount: expected.length })
  expected.forEach((row, n) => check(group, label + ' row ' + (n + 1), vector[n], row))
}

// Air & Logistics pp. 27–38. Two campaign records describe the same later
// opening. R-108 conflicts with the D and E turn tracks for the Long Retreat.
const date = x => [x.game_turn, x.opstage]
const all = []
for (const [id, name, turn, stage, end, last, stages] of [
  ['graziani', 'grazianis-offensive', 1,1,6,3,18],
  ['italian', 'italian-campaign', 1,1,20,3,60],
  ['tobruk', 'rommels-arrival', 26,3,38,3,37],
  ['crusader', 'operation-crusader', 57,3,65,1,23],
  ['last-chance', 'the-last-chance', 102,1,102,3,3],
  ['long-retreat', 'the-long-retreat', 102,1,111,1,28],
  ['campaign', 'campaign-game', 1,1,111,3,333],
  ['fox', 'desert-fox-campaign', 26,3,111,3,256],
  ['fox', 'short-campaign-game', 26,3,111,3,256],
]) {
  const file = raw(name)
  all.push(file)
  const s = scenarioData(id), rule = catalog[id]
  check('calendar', name + ' raw', [...date(file.start), ...date(file.end)],
    id === 'long-retreat' ? [102,1,110,3] : [turn,stage,end,last])
  check('calendar', name + ' resolved', [...date(s.start), ...date(s.end)], [turn,stage,end,last])
  check('calendar', name + ' playable', [rule.start.turn,rule.start.stage,rule.end.turn,rule.end.stage,countStages(id)],
    [turn,stage,end,last,stages])
}
const brevity = raw('operation-brevity')
all.push(brevity)
// Compare the independent training card as a source only. Its special
// movement-only sequence is outside the eight SPI scenarios above.
const training = (label, actual, expected) => check('Brevity card', label, actual, expected)
training('duration', [...date(brevity.start),...date(brevity.end)], [32,1,32,2])
training('map', brevity.playable_sheets, ['C'])
training('step G', brevity.sequence.phases, ['movement-combat'])
training('start Axis', brevity.sides.axis.deployments.map(d => d.units.length), [1,1,7])
training('occupation', brevity.sides.axis.must_occupy, words('C3922 C4021 C4020'))
training('start CW', brevity.sides.cw.deployments.map(d => [d.placement.hexes,d.units.length]),
  [[['C3521'],6],[['C3723'],5],[['C3824'],2],[words('C3521 C3723 C3824'),1]])
const arrival = brevity.sides.axis.arrivals[0]
training('reinforcements', [date(arrival.at),arrival.units,arrival.cohesion], [[32,2],['unit:de:i-8-pz-bn','unit:de:33-pzjg-bn'],-11])
training('Gabr Saleh', place('gabr-saleh'), ['C3714'])
training('arrival area', arrival.placement.bounds, {sheet:'C',min_row:37,min_col:14,max_col:14})
training('objectives', brevity.victory.control.hexes, words('C4321 C4021 C4020 C3922'))
training('levels', brevity.victory.control.levels.map(x => [x.min,x.level]), [[4,'decisive'],[3,'tactical'],[2,'marginal']])
training('default', brevity.victory.control.otherwise.side, 'axis')
const [italy, italian, race, crusader, chance, retreat, campaign, fox, shorter] = all
check('calendar', '§64.53 / 54', shorter.notes.slice(0, 2).every(n => scenarioData('fox').notes.includes(n)), true)
check('calendar', '§63.47', scenarioData('long-retreat').sides.axis.reinforcements, retreat.sides.axis.reinforcements)
check('calendar', '§63.38', scenarioData('long-retreat').sides.cw.reinforcements, retreat.sides.cw.reinforcements)
check('calendar', '§63.2', scenarioData('long-retreat').sides.cw.deployments, chance.sides.cw.deployments)

// Cross-file integrity checks are counted separately from source comparisons.
// Ignore prose. An identifier mentioned in a note does not place a counter.
const formations = ['cw','it','de'].flatMap(nation =>
  read('oa/' + nation).formations.map(f => ({ ...f, key: nation + ':' + f.id })))
const formationIds = new Set(formations.map(f => f.key))
const units = new Set(formations.flatMap(f => f.units.map(u => u.id)))
const air = new Set(read('tables/aircraft-characteristics').rows.map(a => a.id))
const places = new Map(read('map/places').places.map(p => [p.id, p.hex]))
const rawCells = new Map(read('map/hexes').hexes.map(h => [h.id, h.terrain]))
const rawSea = []
function references(v, key, path) {
  if (Array.isArray(v)) v.forEach((x, i) => references(x, key, path + '[' + i + ']'))
  else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      if (!['notes', 'sources', 'special', 'reinforcements', 'constraint'].includes(k))
        references(x, k, path + '.' + k)
    }
  } else if (typeof v === 'string') {
    if (v.startsWith('unit:')) check('unit IDs', path + ' ' + v, units.has(v), true)
    else if (key === 'formation') check('formation IDs', path + ' ' + v, formationIds.has(v), true)
    else if (key === 'aircraft_id') check('aircraft IDs', path + ' ' + v, air.has(v), true)
    else if (key === 'place') check('place IDs', path + ' ' + v, places.has(v), true)
    else if (/^[A-E]\d{4}$/.test(v)) {
      if (rawCells.get(v) === 'sea') rawSea.push(v)
      // §61.33 prints the air squadron over the sea. Check its correct strip separately.
      const misplaced = path === 'scenario:rommels-arrival.sides.cw.air.north_africa.squadrons[4].hex'
      check('hex IDs', path + ' ' + v, cells.has(v) && isLand(v), !misplaced)
    }
  }
}
all.forEach(file => references(file, '', file.id))
check('map', 'raw sea references', rawSea.sort(), words('A1913 A1913 A1913 A1913 A1913 C4907'))
check('map', '§61.33 Tobruk strip', race.sides.cw.air.facilities.find(f => f.hex === 'C4807')?.kind, 'landing-strip')

// Summary of Important Locations, Air & Logistics PDF p. 26. Keep the
// printed spelling out of the lookup so that the coordinate is checked.
for (const x of words(`
  aboukir/E3815 agedabia/A2629 alexandria-west/E3613 alexandria-east/E3714 bardia/C4321
  benghazi/A4827 benina/A4829 bir-scheferzen/C3419 derna/B5925 el-agheila/A1816 el-grein/C1715
  fort-maddalena/C3019 giarabub/C1014 helwan/E1430 jalo/B0513 marble-arch/A2109 mersa-brega/A2021
  mersa-matruh/D3714 nofilia/A2703 ras-el-ali/A2010 rosetta/E4019 sidi-barrani/C4131
  sidi-omar/C3618 siwa/C0127 sollum/C4021 soluch/A4130 tobruk/C4807 zuetina/A2928
`)) {
  const [place, hex] = x.split('/')
  check('map', place, places.get(place), hex)
}
check('map', 'cairo', read('map/places').places.find(h => h.id === 'cairo').hexes, words('E1730 E1829 E1830 E1930 E1931'))
check('map', 'Mechili', place('mechili'), ['B4921'])
check('map', 'Halfaya Pass', ['C3922','C3821'].map(isLand), [true,true])

// Resolve the four geometric areas from the rulebook's vertices using the
// corrected map. R-136 uses a shortest-path metric and closed triangles.
const land = [...cells.keys()].filter(h => /^[A-E]/.test(h) && isLand(h))
const delta = (p,q) => [cell(q).q - cell(p).q, cell(q).row - cell(p).row]
function steps(a, b) {
  const [x,y] = delta(a,b)
  return (Math.abs(x) + Math.abs(y) + Math.abs(x+y)) / 2
}
function cross(p,q,t) {
  const [a,b] = delta(p,q), [x,y] = delta(p,t)
  return a*y - b*x
}
function area(a, b, c) {
  return land.filter(p => {
    if (!c) return steps(a,p) + steps(p,b) === steps(a,b)
    const signs = [cross(a,b,p), cross(b,c,p), cross(c,a,p)]
    return Math.min(...signs) >= 0 || Math.max(...signs) <= 0
  }).sort()
}
const tobruk = scenarioData('tobruk')
for (const [row, ...bounds] of [
  [tobruk.sides.axis.deployments[2], 'A2010','A2703'],
  [tobruk.sides.cw.deployments[4], 'A4827','A4830','B5501'],
  [crusader.sides.axis.deployments[16], 'C3618','C3916','C3922'],
  [tobruk.sides.axis.supply[0], 'A1816','A2703'],
  [tobruk.sides.axis.supply[1], 'A1816','A2703'],
]) check('map', 'R-136 ' + bounds.join('–'), [...row.placement.hexes].sort(), area(...bounds))

// The following vectors are independent readings of the printed tables.
// An absent column is zero. Location codes use '+' for alternative locations,
// '~' for a radius, a sheet sequence for a free area and 'air' for air bases.
// R-136 verifies the long enumerated areas separately.
function location(p) {
  if (p.within) return p.within.of + '~' + p.within.hexes
  if (p.place) return [p.place].flat().map(x => x === 'cairo' ? x : places.get(x)).join('+')
  if (p.hexes) return p.hexes.length > 7 ? 'area' : p.hexes.join('+')
  if (p.air_facility) return 'air'
  return p.box ?? p.sheets?.join('') ?? p.region ?? p.stacked_with
}
function trucks(label, rows, source) {
  compare('truck rows', label, rows.map(({placement:p, trucks:t}) => location(p) +
    (t ? '/' + [t.light ?? 0, t.medium ?? 0, t.heavy ?? 0].join('/') : '')), source)
}
const alex = 'E3613+E3714'
const cities = alex + '+E1730+E1829+E1830+E1930+E1931'
// §§60.31–43. Light / Medium / Heavy. 'Anywhere' rows include no-truck placements.
trucks('60.31', italy.sides.axis.deployments, `
  C4218/10/25/10 C4120/0/45/5 C4020/10/15/0 C3920/15/15/0 C3919/0/5/5 C3918/0/40/5 C3617/5/30/5
  C4707/0/30/5 C4507/10/25/10 C4321/0/20/0 C4807/0/5/0 A4827 B5504/0/5/0 B5925 B4921 C1014
  C3419 C3019 C1715 A4829 A4130 libya C0716~3/5/0/0 AB tripoli tripolitania`)
trucks('60.41', italy.sides.cw.deployments, `
  C4131/0/10/0 C3926/0/2/0 C3922/0/15/5 C3721/5/5/0 C3520/0/5/0 C3320/0/10/0 C3020/0/3/0
  D3714/5/15/5 D3612/5/5/5 D3615/5/20/2 E1829/0/20/0 ${alex}/10/15/5 cairo+E1430 cairo DE ${alex}`)
trucks('60.33', italy.sides.axis.trucks, 'tripoli/25/140/40 libya/30/100/25 air/10/50/0')
trucks('60.43', italy.sides.cw.trucks, `cairo/0/40/10 ${alex}/10/20/0 ABCDE/15/40/5 air/5/30/20`)
// §§61.31–43, 61.71. The first entry in 61.43 is a first-line Italian allocation.
trucks('61.31', race.sides.cw.deployments, `
  A2022/0/20/0 A2021/0/25/5 C4507/5/25/0 B4004/0/3/0 area/5/35/0 B0513 C4807/5/5/0 E3613~1 D3714~1 cairo`)
trucks('61.41', race.sides.axis.deployments, 'A1816~1 A1816~2 area tripoli A1318 A0817')
trucks('61.35', race.sides.cw.trucks, `ABCD/45/100/25 ${cities}/25/175/35`)
trucks('61.43', race.sides.axis.trucks, 'libya/45/220/50 libya/95/280/50 air/0/10/0')
trucks('61.71A', race.abstractions.air.replaces.axis.trucks, 'libya/90/270/40')
trucks('61.71B', race.abstractions.air.replaces.cw.trucks, `ABCD/40/90/20 ${cities}/25/150/25`)
// §§62.31–44. C3814 sums two printed groups. The Italian battalion row
// combines two allocations of 2/6/0. The two escort rows follow R-135.
trucks('62.31', crusader.sides.cw.deployments, `
  C4807~1/20/135/53 C4111/0/30/15 C4131/6/10/3 C3814/2/48/16 C3823/5/20/5 C3721/3/3/0 C3714/5/22/6
  C3614/0/30/15 C3621/5/20/8 C3532/12/70/14 C3521/0/30/17 C3530/3/25/5 C3419/5/22/5 C3426/5/20/5
  C3410/0/10/3 C3414/2/2/0 C3318/15/75/21 C3212/0/15/10 C3111/5/20/3 C3015/0/20/10 C2712/5/20/3
  C1014/7/25/6 D3714/5/22/6 D2001/3/0/0`)
trucks('62.41', crusader.sides.axis.deployments, `
  C4014/2/5/0 C4015/2/5/0 C4108/20/42/11 C4216/12/45/12 C4306/4/4/4 C4406/5/15/0 C4407/8/30/4
  C4408/5/18/5 C4411/5/6/3 C4507/5/20/6 C4606+C4706/25/55/15 C4608/8/25/7 C4610/5/21/1
  C4613/15/50/16 C4804/8/30/4 B4432+C4303+C4102/20/50/15 area/10/25/5 C4321~1/5/7/10 libya/4/12/0 german-unit`)
trucks('62.34', crusader.sides.cw.trucks, 'CDE/150/400/150 air/0/80/20')
trucks('62.44', crusader.sides.axis.trucks, 'AB/45/120/20 tripoli/20/35/10 A2703/20/25/10 B5925/15/20/10 air/30/60/0')
// §§63.31–44. Keep the printed E3133 here. The deployment check covers the
// D3133 correction at the point where the formation is placed.
trucks('63.31', chance.sides.cw.deployments, `
  E3101/30/55/15 E3001/5/25/6 D3033/40/70/21 E2901/30/90/20 E2801/35/85/25 E2701/10/25/10 E2601/5/25/5
  E2501/35/65/21 E2302/0/75/40 E3005/10/90/30 E3007/0/5/0 E2805/0/75/40 E2904/0/5/0 E2401/20/55/6
  E2403~1/10/35/5 E2403~1/5/12/1 E3002~2/0/5/0 E3002~2/10/25/7`)
trucks('63.41', chance.sides.axis.deployments, `
  D3328/10/40/7 D3132/15/40/10 D3032/5/45/5 D2931/2/0/0 D2831/7/20/10 D2733 D2630/5/25/0 D2532
  D2431/5/0/0 D3327/25/15/0 D3326/5/55/5 D3325/30/30/0 D3232/25/25/6 E3133/6/20/0 D2933/0/68/7
  D2932/0/20/0 D2833/12/60/10 D2732/10/65/7 D2632/25/45/10 D2533/30/30/0 D2432/10/65/7 D ABCD german-unit`)
trucks('63.34', chance.sides.cw.trucks, 'DE/200/725/225 air/0/100/60')
trucks('63.44', chance.sides.axis.trucks, 'ABCD/115/350/75 air/50/100/0')

// §§60–63. Geometry / count / ammunition / fuel / stores / water.
// A negative count means dummies. A pooled row carries the printed pool once.
// §63's front and rear pools have no per-pool dump count, denoted *.
function inventory(label, rows, source, abstract = false) {
  const vector = rows.map(row => {
    const n = row.count ?? (label.startsWith('63.') && row.kind === 'dump' && row.placement.sheets ? '*' : 1)
    const loc = location(row.placement)
    const dummy = row.kind === (abstract ? 'dummy-supply-unit' : 'dummy-dump')
    const kind = abstract ? 'supply-unit' : loc === 'air' ? 'air-facilities' : 'dump'
    const amount = [row.ammo ?? 0, row.fuel ?? 0, row.stores ?? 0, row.water ?? 0]
    if (dummy && amount.every(x => x === 0)) return loc + '/-' + n
    const count = row.kind === kind ? n : 'unknown'
    if (abstract) return [loc, count, ...amount.slice(0, 2)].join('/')
    return [loc, count, ...amount].join('/')
  })
  compare(abstract ? 'abstract supply rows' : 'stock rows', label, vector, source)
}
inventory('60.34', italy.sides.axis.supply, `
  C4807/1/200/2000/500/0 C4321/1/100/1000/200/0 A4827/1/100/250/100/0 B5925/1/0/250/50/0 tripoli/1/250/5000/250/0
  C/1/1000/1500/1500/200 C/1/1000/1500/1000/200 C/-2 C0716/1/100/50/50/0 air/1/1200/850/100/100`)
inventory('60.44', italy.sides.cw.supply, `
  D3714/1/1000/3000/4000/0 C4131/1/250/500/100/0 CD/1/500/750/500/0 CD/-1 air/1/200/250/50/0`)
inventory('61.36', race.sides.cw.supply, `
  C4807/1/1500/500/1000/0 A4827/1/50/100/150/0 area/9/1700/2550/1600/0 area/-3 air/1/250/180/50/0`)
inventory('61.44', race.sides.axis.supply, 'area/3/2500/9600/950/1100 area/-2 tripoli/1/1500/3000/500/0 air/1/50/50/0/0')
inventory('62.35', crusader.sides.cw.supply, `
  C4807/1/800/1500/550/0 C4131/1/500/1000/300/700 C1014/1/200/400/300/0 D3714/1/1000/2000/400/800
  C3029/1/200/600/50/300 C3532+C3419+C3721/4/400/400/200/700 C3532+C3419+C3721/-2
  air/1/150/350/25/50 air/1/10/150/10/20`)
inventory('62.45', crusader.sides.axis.supply, `
  tripoli/1/200/1300/350/0 A2703/1/500/800/500/250 A1816/1/150/450/350/400 A4827/1/650/2200/700/0
  B4921/1/500/1700/150/600 B5925/1/300/2500/100/300 B4933+B4432/3/700/1350/150/400 B4933+B4432/-2 air/1/150/350/25/50`)
inventory('63.35', chance.sides.cw.supply, 'E/*/2500/2000/1500/1500 E/*/1000/3000/500/2000 E/-3')
inventory('63.45', chance.sides.axis.supply, `
  D/*/2700/4000/1500/800 ABC/*/500/500/500/500 ABCD/-3 D3328/1/200/500/0/500 D3714/1/500/1500/250/500
  C4131/1/200/500/0/500 C4321/1/300/1000/250/0 C4807/1/800/3000/250/0 B5925/1/200/500/0/500
  A4827/1/300/1000/250/0 A2109/1/200/500/250/500 air/1/150/350/25/50`)
inventory('63.81', chance.abstractions.air.replaces.cw.supply, 'E/*/2250/1750/1500/1250 E/*/500/2000/400/1600 E/-3')

// Abstract tables print units / ammunition / fuel. §63.83 depends on §63.82
// but only encodes the additions. The preceding groups repeat their base rows.
// The aircraft stock is entered in different positions among the otherwise
// identical rows. Check the additional and replacement lists separately.
for (const [file, label, side, replacement, additions, extra] of [
  [italy,'60.92–93','axis',`C4807/3/15/50 C4321/2/10/40 A4827/1/10/10 B5925/1/0/10 tripoli/8/5/60
    C/3/40/50 C/3/40/50 C0716/1/20/6 C/-3 C/-3`, '', 'air/5/40/15'],
  [italy,'60.92–93','cw','D3714/5/40/60 C4131/1/40/60 D/3/40/30 D/-3', alex + '/3/40/60 cairo/3/40/60', 'air/2/20/12'],
  [race,'61.72–73','axis','area/10/40/60 area/-3 tripoli/8/40/25', '', 'air/1/20/30'],
  [race,'61.72–73','cw','A4827/1/20/30 C4807/5/40/15 area/9/40/25 area/-4', alex + '/2/40/60 cairo/2/40/60', 'air/1/40/60'],
  [crusader,'62.62–63','axis',`tripoli/2/20/60 A2703/3/30/25 A1816/1/30/50 A4827/4/30/60 B4921/3/30/60
    B5925/4/15/60 B4933+B4432/3/30/50 B4933+B4432/-2`, '', 'air/1/30/40'],
  [crusader,'62.62–63','cw',`C4807/4/40/40 C4131/3/30/50 D3714/5/40/30 C1014/1/40/50 C3029/1/30/60
    C3532+C3419+C3721/4/20/15 C3532+C3419+C3721/-2 cairo/2/40/60 ${alex}/2/40/60`, '', 'air/1/30/40 air/1/5/15'],
  [chance,'63.82–83','axis',`ABCD/14/40/20 ABCD/-2 ABC/2/40/25 ABC/-1 D3328/1/40/60 D3714/1/40/60
    C4131/1/40/60 C4321/2/20/60 C4807/3/40/60 B5925/1/40/60 A4827/2/25/60 A2109/1/40/60`, '',
    'D3714/1/40/180 C4807/1/40/180 air/9/30/50'],
  [chance,'63.82–83','cw','E/13/40/20 E/2/40/60', '', 'air/2/40/180'],
]) {
  const {air_and_logistics: land, logistics: air} = file.abstractions
  const supplies = mode => [...(mode.replaces?.[side]?.supply ?? []), ...(mode.adds?.[side]?.supply ?? [])]
  inventory(label + ' ' + side + ' land', supplies(land), replacement + ' ' + additions, true)
  const airSpec = file === chance ? extra : file === italy ? [replacement, extra, additions] : [replacement, additions, extra]
  inventory(label + ' ' + side + ' air', supplies(air), Array.isArray(airSpec) ? airSpec.join(' ') : airSpec, true)
}

// Print columns are aircraft type, available, refitted. A missing final
// number denotes a fully refitted listing. R-169 maps the unprinted variants.
// The expected model totals feed an additional check against an actual match.
const rosters = new Map()
function addAircraft(section, scenario, region, source) {
  const total = rosters.get(scenario) ?? {}
  rosters.set(scenario, total)
  for (const value of words(source)) {
    const [model, count, ready = count] = value.split('/')
    const key = region + '/' + model
    const pair = total[key] ??= [0,0]
    pair[0] += Number(count)
    pair[1] += Number(ready)
  }
  if (section) {
    const vector = section.map(p => {
      const n = p.available ?? p.count
      const r = p.ready ?? p.refitted
      return p.aircraft_id.split(':').at(-1) + '/' + n + (r == null ? '' : '/' + r)
    })
    compare('aircraft rows', scenario + ' ' + region, vector, source)
  }
}
function squadrons(file) { return file.sides.cw.air.north_africa }
function malta(file) { return file.sides.cw.air.malta }
function axis(file) { return file.sides.axis.air }
addAircraft(axis(italy).planes, 'graziani', 'italian', `
  c-r-42-falco/65/25 c-r-32/70/28 ba-65/10/2 ba-88-lince/24/6 s-m-79-sparviero/133/35
  s-m-81-pipistrello/17/4 ca-309-ghibli/56/12 ro-37bis/10/6 cant-z-501-gabbiano/9/9`)
addAircraft(squadrons(italy).planes, 'graziani', 'cw', `
  lysander-mk-i/12/8 bombay-mk-i/15/12 sunderland/18/11 blenheim-mk-i/26/18 blenheim-mk-iv/12/12
  blenheim-mk-ivf/9/5 gladiator-mk-ii/36/30 hurricane-mk-i/6/4 ms406/4/2 63-11/2/2 valentia/3/1`)
addAircraft(malta(italy).planes, 'graziani', 'malta', 'hurricane-mk-i/15/12 swordfish-mk-i/12/9 gladiator-mk-ii/3/3 sea-gladiator/1/1')
addAircraft(squadrons(race).squadrons, 'tobruk', 'cw', 'hurricane-mk-i/15 lysander-mk-i/3 blenheim-mk-iv/15 lysander-mk-i/9 hurricane-mk-i/16')
addAircraft(malta(race).planes, 'tobruk', 'malta', 'hurricane-mk-i/24 wellington-mk-i/12 swordfish-mk-i/10 sunderland/5 167-maryland/4')
addAircraft(axis(race).planes, 'tobruk', 'italian', 'c-r-42-falco/61/27 g-50-freccia/62/33 b-r-20-cicogna/1/0 s-m-79-sparviero/30/14 cant-z-1007bis-alcione/1/1')
// §61.42 takes February + March 1941 German arrivals from the book's §34.85.
addAircraft(null, 'tobruk', 'german', 'bf-110/30 fw-200-c/15 ju-87b/30 ju-88d/36 bf-110/32 hs-126/12 ju-87b/15')
addAircraft(squadrons(crusader).planes, 'crusader', 'cw', `
  hurricane-mk-i/82/64 hurricane-mk-iia/66/60 hurricane-mk-iib/42/36 blenheim-mk-ivf/24/16 p-40-tomahawk/88/64
  beaufighter-mk-if/22/16 blenheim-mk-iv/142/100 wellington-mk-i/110/80 boston-mk-iii/20/16 167-maryland/32/12`)
addAircraft(malta(crusader).planes, 'crusader', 'malta', `
  swordfish-mk-i/3/3 hurricane-mk-iib/28/24 beaufighter-mk-if/8/6 hurricane-mk-i/10/9 hurricane-mk-iia/12/11 wellington-mk-i/13/13`)
addAircraft(axis(crusader).planes, 'crusader', 'italian', `
  c-200-saetta/35/20 c-r-42-falco/23/8 g-50-freccia/28/20 b-r-20-cicogna/29/15 ju-87d/9/5 s-m-79-sparviero/21/10`)
addAircraft(axis(crusader).german_planes, 'crusader', 'german', `
  ju-88d/83/45 he-111/27/15 ju-87d/94/90 bf-109e/19/13 bf-109f/40/27 bf-110/23/13`)
const cwAir = chance.sides.cw.air
addAircraft(cwAir.squadrons.flatMap(x => x.planes), 'last-chance', 'cw', `
  a-30-baltimore-i/4 hurricane-mk-iia/12 167-maryland/4 spitfire-mk-vb/18 p-40-tomahawk/6
  167-maryland/12 b-25-mitchell-ii/39
  a-30-baltimore-i/24 a-30-baltimore-i/24 boston-mk-iii/48 hurricane-mk-iib/48 hurricane-mk-iic/64
  hurricane-mk-iid/32 hurricane-mk-iid/16 p-40-kittyhawk-i/56 p-40-kittyhawk-ii/91 p-40-kittyhawk-iii/39
  spitfire-mk-vb/48 p-40-tomahawk/16
  beaufighter-mk-if/16 beaufighter-mk-vif/16 wellington-mk-i/32 wellington-mk-i/32 wellington-mk-i/16 wellington-mk-i/16
  albacore/24 bombay-mk-i/22 a-28-hudson/32`)
addAircraft(malta(chance).planes, 'last-chance', 'malta', `
  wellington-mk-i/5/5 a-30-baltimore-i/4/4 a-30-baltimore-i/3/3 beaufighter-mk-if/12/5 beaufighter-mk-vif/8/6
  spitfire-mk-vb/54/33 spitfire-mk-vc/18/10 hurricane-mk-iic/8/8 albacore/3/3 swordfish-mk-i/3/3`)
addAircraft(axis(chance).german, 'last-chance', 'german', 'ju-87d/70/44 bf-109f/83/40 bf-109g/90/50 bf-109e/16/6 bf-110/16/10')
addAircraft(axis(chance).crete, 'last-chance', 'crete', 'ju-88d/75/60 he-111/15/10')
addAircraft(axis(chance).planes, 'last-chance', 'italian', `
  cant-z-1007bis-alcione/14/14 c-r-42-falco/125/75 g-50-freccia/12/0 c-200-saetta/58/40 c-202-folgore/139/84 s-m-79-sparviero/34/24`)

const pilotRatings = quantities => Object.fromEntries(quantities.map((n, i) => [i + 1,n]))
for (const [file, aa, levels, pilots, cwPilots, itPilots] of [
  [italy, 17,5, [6,4],[8,5,1],[15,10,3]],
  [race, 26,8, [4,2],[4,1],[12,11,3]],
  [crusader, 24,14, [5,4,1],[20,15,5,1],[11,5]],
  [chance, 48,'standard', [5,5,1],[31,22,5,1],[18,20,3,1]],
]) {
  check('air setup', file.id + ' Malta', [malta(file).aa_points,malta(file).facility_levels], [aa,levels])
  check('air setup', file.id + ' Malta pilots', malta(file).pilots, pilotRatings(pilots))
  check('air setup', file.id + ' CW pilots', (squadrons(file) ?? cwAir).pilots, pilotRatings(cwPilots))
  check('air setup', file.id + ' Italian pilots', axis(file).pilots, pilotRatings(itPilots))
}
check('air setup', '§62.43 German pilots', axis(crusader).german_pilots, {1:12,2:6,3:3,4:2,6:1})
check('air setup', '§63.43 German pilots', axis(chance).german_pilots, {1:16,2:11,3:4,4:4})
check('air setup', '§§60–63 Italian SGSU', [italy,race,crusader,chance].map(f => axis(f).sgsu), [39,13,23,27])
check('air setup', '§§62–63 German SGSU', [crusader,chance].map(f => axis(f).german_sgsu), [33,21])
check('air setup', '§60.42 CW SGSU', squadrons(italy).sgsu, 14)
check('air setup', '§63.33 CW SGSU, corrected §63.3', cwAir.squadrons.map(x => x.sgsu ?? 0), [3,1,0,28,2,0,2,0,1,0])
check('air setup', '§63.33 extra fields, corrected §63.3', cwAir.facilities.find(f => f.kind === 'airfield' && f.placement?.sheets)?.count, 2)
check('air setup', '§63.43 Axis strips R-167', axis(chance).facilities.find(f => f.kind === 'landing-strip')?.count, 8)

// Victory points per separately occupied location. Each row is checked
// against both the transcription and two one-location scorer inputs.
function points(id, file, spec) {
  const vector = file.victory.points.map(p => [p.place ?? p.hexes.join('+'),p.axis,p.cw].join('/'))
  compare('VP rows', file.name, vector, spec)
  for (const row of words(spec)) {
    const [place, axis, cw] = row.split('/')
    const key = place === 'C3922' ? 'halfayaPass' : place === 'agedabia' ? 'agadabia'
      : place.replace(/-([a-z])/g, (_, c) => c.toUpperCase())
    for (const side of ['axis','cw']) {
      const facts = exampleFacts(id)
      facts.control[key] = side
      const expected = {axis:0,cw:0}
      expected[side] = Number(side === 'axis' ? axis : cw)
      check('scorer', id + ' ' + key + ' ' + side, score(id,facts).points, expected)
    }
  }
}
points('italian', italian, `mersa-matruh/100/0 tobruk/50/25 derna/20/30 giarabub/10/10
  siwa/10/10 benghazi/10/50 agedabia/10/50 mersa-brega/0/50`)
points('crusader', crusader, `tobruk/6/4 bardia/2/3 sollum/2/2 C3922/1/1 fort-maddalena/1/2
  sidi-barrani/3/0 giarabub/1/1 siwa/2/1 fort-capuzzo/1/1`)
check('map', '§62.8 both hexes', [...place('halfaya-pass')].sort(), ['C3821','C3922'])
points('long-retreat', retreat, 'mersa-matruh/1/0 bardia/3/0 tobruk/5/0 derna/2/0 benghazi/3/0 el-agheila/1/0 marble-arch/1/0')
const campaignPoints = `mersa-matruh/100/10 sidi-barrani/50/10 siwa/20/10 jalo/10/20 giarabub/15/10
  bardia/100/50 sollum/25/10 tobruk/200/100 derna/25/50 benghazi/75/100`
points('campaign', campaign, campaignPoints)
points('fox', fox, campaignPoints)
check('VP rows', '§64.73 short campaign', shorter.victory.points, campaign.victory.points)
function levels(file, spec) {
  compare('VP levels', file.name, file.victory.levels.map(row => [
    row.side, row.level, ...row.all_of.map(({hold, count}) => hold.place ?? hold.hexes?.join('+') ?? hold.region + count)
  ].join('/')), spec)
}
levels(italy, `axis/strategic/${cities} axis/decisive/mersa-matruh/siwa axis/tactical/sidi-barrani/sollum/fort-maddalena/giarabub
  cw/tactical/sollum/C3922/siwa cw/decisive/bardia/fort-maddalena/sidi-omar/sollum/siwa cw/strategic/tobruk`)
levels(race, `axis/tactical/tobruk axis/decisive/tobruk/bardia axis/strategic/benghazi/tobruk/bardia/egypt2
  cw/tactical/tobruk cw/strategic/tobruk/bardia/benghazi`)
levels(chance, 'axis/strategic/' + alex)
check('VP levels', '§63.91 R-183', chance.victory.toe_on_sheet, {
  level:'tactical', sheets:{axis:'E',cw:'D'}, exclude:['unit:cw:a','unit:cw:sas'], hq:true,
  guns:true, broken_down:false, tie:'draw',
})
check('VP levels', '§62.8', crusader.victory.margins.map(x => x.min), [10,6,1,0])
check('VP levels', '§63.92', retreat.victory.margins.map(x => x.min), [10,4,1,0])
check('VP levels', '§64.76', campaign.victory.ratios.map(x => x.over), [2.5,1.5,1,0])

// Check the full opening, not just the importer. §35.28 permits an Italian
// squadron of German aircraft, so use the operating squadron's nationality.
function auditAir(s) {
  const a = s.registers.air
  const actual = {}
  for (const p of Object.values(a.planes)) {
    const loc = a.bases[p.base].region
    const group = loc === 'malta' || (s.scenario === 'last-chance' && loc === 'crete') ? loc : a.squadrons[p.squadron].nation
    const key = group + '/' + p.model.split(':').at(-1)
    const entry = actual[key] ??= [0,0]
    entry[0]++
    if (p.refitted) entry[1]++
  }
  const expected = rosters.get(s.scenario)
  for (const id of new Set([...Object.keys(actual), ...Object.keys(expected)])) {
    check('deployed aircraft', s.scenario + ' ' + id, actual[id], expected[id])
  }
  check('deployed aircraft', s.scenario + ' §59.32', Object.values(a.planes).every(p => p.fueled && p.armed), true)
  if (s.scenario === 'tobruk') {
    const atTobruk = Object.values(a.planes).filter(p => a.bases[p.base].hex === 'C4807' && p.model === 'aircraft:cw:hurricane-mk-i')
    check('deployed aircraft', '§61.33 Tobruk Hurricanes', atTobruk.length, 16)
  }
}
function toe(s, nation, source) {
  for (const row of words(source)) {
    const [suffix, n] = row.split('/')
    const id = 'unit:' + nation + ':' + suffix
    check('deployed TOE', s.scenario + ' ' + id, s.units[id]?.toe, Number(n))
  }
}
function anchor(s, name, at, radius = 0) {
  const u = s.units['unit:' + name]
  const match = u && u.status === 'active' && (at.length === 1 ? u.hex.startsWith(at) :
    [at].flat().some(x => u.hex === x || (radius > 0 && steps(u.hex,x) <= radius)))
  check('deployed counters', s.scenario + ' ' + name + ' at ' + at, match ? true : u?.hex, true)
}
// Check every positive explicit listing against the opening. "Less" and
// "detached" are exclusions. Assignment can span hexes, attachment cannot.
function validSite(s, hex, p) {
  if (p.box) return hex.toLowerCase() === p.box
  if (!cells.has(hex) || !isLand(hex)) return false
  if (p.within) {
    const { of, hexes } = p.within
    if (of === 'A1816') {
      const [dx,dy] = delta(of,hex)
      if (2 * dx + dy > 0) return false
    }
    return (of === 'E3613' ? ['E3613','E3714'] : [of]).some(center => steps(center,hex) <= hexes)
  }
  if (p.place) return [p.place].flat().flatMap(place).includes(hex)
  if (p.hexes) return p.hexes.some(h => (h === 'E3133' ? 'D3133' : h) === hex)
  if (p.region) return cell(hex).country === p.region
  if (p.sheets) return p.sheets.includes(cell(hex).sheet)
  if (p.stacked_with === 'german-unit') return Object.values(s.units).some(u =>
    u.hex === hex && u.id.startsWith('unit:de:') && u.status === 'active')
  return false
}
function checkListedCounters(s) {
  const data = scenarioData(s)
  for (const side of ['axis','cw']) {
    for (const row of data.sides[side].deployments) {
      for (const entry of row.units) {
        for (const key of ['unit','attached','assigned','consists_of','under']) {
          if (!entry[key]) continue
          for (const id of [entry[key]].flat()) {
            const u = id === 'unit:de:rommel'
              ? { side:'axis', status:s.rommel === 'present' ? 'active' : s.rommel, hex:s.registers.command.hex }
              : s.units[id]
            const active = u?.status === 'active' && u.side === side
            const here = active && (key !== 'unit' || validSite(s,u.hex,row.placement))
            check('explicit listings', s.scenario + ' ' + key + ' ' + id, here ? true : [u?.status,u?.hex], true)
          }
        }
      }
    }
  }
}
const shipClasses = new Map(read('tables/cw-fleet-schedule').rows.map(r => [r.ship,r.type]))
function checkFleetAndCrews(s) {
  const ships = Object.keys(s.registers.fleet.ships)
  const types = ships.map(n => shipClasses.get(n.replaceAll(' ','-').toLowerCase()))
  const totals = [['BB'],['CA'],['CL','CLAA'],['DD']].map(group => types.filter(t => group.includes(t)).length)
  check('fleet', s.scenario + ' §§60.45–63.36 E-034', totals, s.scenario === 'graziani' ? [1,0,3,7] :
    s.scenario === 'last-chance' ? [0,2,3,4] : [3,2,5,9])
  const crews = Object.values(s.units).filter(u => u.kind === 'recovery' && u.status === 'active')
  const axis = crews.filter(u => u.side === 'axis').map(u => u.hex)
  const cw = crews.filter(u => u.side === 'cw').map(u => u.hex)
  check('recovery', s.scenario + ' September §§61.41, 62.41, 63.41', axis,
    s.scenario === 'graziani' ? [] : [s.scenario === 'tobruk' ? 'Tripolitania' : 'A4827'])
  check('recovery', s.scenario + ' September §§62.31, 63.31', cw.map(h => place('cairo').includes(h)),
    ['crusader','last-chance'].includes(s.scenario) ? [true,true,true] : [])
}
// Broken-down lots start at a workshop and must stay separate from active
// battalion strength. Alexandria has two legal city hexes.
function workshop(s, hexes, source) {
  const damage = Object.values(s.registers.breakdown.markers).map(m =>
    (hexes.includes(m.hex) ? '' : m.hex + ' ') + m.model.split(':').at(-1) + '/' + m.points)
  check('workshops', s.scenario, damage.sort(), words(source).sort())
}
function loadout(s, unit, source) {
  const holdings = s.registers.oa['unit:' + unit]?.holdings
  check('mixed units', s.scenario + ' ' + unit,
    holdings?.map(x => x.weapon.split(':').at(-1) + '/' + x.points).sort(), words(source).sort())
}
const printedMines = {
  cw: words('D3033 E3101 E2901 E2801 E2701 E2702 E2601 E2501 E2401 E2302'),
  axis: words('D3233 D3133 D3032 D2933 D2833 D2733 D2632 D2633 D2533 D2429 D2433 D2831 D2832 D2731'),
}
function verifySetup(s) {
  auditAir(s)
  checkListedCounters(s)
  checkFleetAndCrews(s)
  switch (s.scenario) {
    case 'graziani':
      workshop(s,place('alexandria'),'a9-cruiser/2 a10-cruiser/1')
      anchor(s,'cw:1-rnf','C3721')
      anchor(s,'cw:1-fr-mtr-marine','C3926')
      anchor(s,'cw:1-buffs','D3714')
      anchor(s,'cw:1-hamp','D3714')
      anchor(s,'it:lxiiil-tank-bn','C4120')
      anchor(s,'it:lxiil-tank-bn','C3918')
      break
    case 'tobruk':
      workshop(s,place('alexandria'),'mark-vi-light/10 a9-cruiser/10 a10-cruiser/10 matilda-mk-ii/10')
      loadout(s,'cw:5-rtr','a9-cruiser/1 a13-cruiser/4')
      loadout(s,'cw:6-rtr','m-13-40/5')
      anchor(s,'cw:a',['E3613','E3714'],1)
      anchor(s,'cw:4-rtr',['E3613','E3714'],1)
      anchor(s,'cw:5-rtr','A2022')
      anchor(s,'cw:6-rtr','A2022')
      anchor(s,'cw:lrdg-1','B0513')
      toe(s,'cw','3-hus/3 5-rtr/5 6-rtr/5')
      break
    case 'crusader':
      workshop(s,place('alexandria'),'crusader-mk-i/3 crusader-mk-ii/15 stuart-m3/18 matilda-mk-ii/7 valentine-mk-ii/8')
      loadout(s,'cw:7-hus','crusader-mk-i/4 a13-cruiser/3 a10-cruiser/4')
      loadout(s,'de:ii-8-pz-bn','pz-ii/4 pz-iii-e/3 pz-iii-h/5 pz-iv-e/4')
      anchor(s,'cw:1-rnf','C4807',1)
      anchor(s,'cw:2-15-aus','C4807',1)
      anchor(s,'cw:7-sa-recce','C1014')
      anchor(s,'it:iv-genoa-machinegun-bn','C4321',1)
      anchor(s,'it:il-tank-bn','C4108')
      anchor(s,'it:iil-tank-bn','C4108')
      anchor(s,'de:104-schutzen-regt-hq','C4216')
      anchor(s,'de:708-schwinf-koy','C4216')
      toe(s,'cw',`1-rtr/4 4-rtr/10 7-rtr/4 8-rtr/10 42-rtr/3 8-hus/10 3-rtr/10 5-rtr/10
        7-hus/11 6-rtr/10 2-hus/10 4-cly/10 2-15-aus/4 1-cih/3`)
      toe(s,'de','i-8-pz-bn/13 ii-8-pz-bn/16 i-5-pz-bn/11 ii-5-pz-bn/11 33-arty-regt/6')
      toe(s,'it','viim-tank-bn/6 viiim-tank-bn/6 ixm-tank-bn/6 liim-tank-bn/6 iiim-tank-bn/5 il-tank-bn/5 iil-tank-bn/5')
      break
    case 'last-chance':
      workshop(s,['C4807'],'pz-iii-h/3 pz-iv-d/1')
      loadout(s,'cw:9-auscav','crusader-mk-ii/3 stuart-m3/1 recce/6')
      loadout(s,'cw:2-nz-cv','stuart-m3/6 recce/5')
      loadout(s,'de:ii-8-pz-bn','pz-ii/1 pz-iii-h/3 pz-iii-e/1 pz-iii-j-special/5 pz-iv-e/1 pz-iv-f2-special/3')
      loadout(s,'de:605-sp-pzjg-bn','marder-iii-sp/6')
      for (const battalion of ['iii','iv']) {
        loadout(s,'de:' + battalion + '-220-arty-bn','15cm-k18-gun/3 15cm-sfh18-medium-field-howitzer/3')
      }
      anchor(s,'it:12th-bersaglieri-regt-hq','D3133')
      anchor(s,'it:xxv-corps-artillery-regt','D')
      anchor(s,'it:xxvi-corps-artillery-regt','D')
      anchor(s,'de:104-schutzen-regt-hq','D2630')
      anchor(s,'cw:51-inf-div-hq','D3033')
      anchor(s,'cw:50-inf-div-hq','E2501')
      toe(s,'cw',`40-rtr/8 46-rtr/10 50-rtr/9 8-rtr/10 3-hus/7 rwiyeo/8 wkyeo/9 9-auscav/10
        sctsgry/7 8-hus/9 1-rtr/9 5-rtr/9 4-cly/8 2-bays/10 9-lancr/10 10-hus/10 7-mtr-hq/1
        3-rtr/8 nottyeo/9 stffyeo/9 41-rtr/9 45-rtr/9 47-rtr/10 42-rtr/10 44-rtr/10
        2-nz-cv/11 11-hus/8 3-rha/6 2-deryeo/6 4-sa/7`)
      toe(s,'de','i-5-pz-bn/11 ii-5-pz-bn/13 i-8-pz-bn/13 ii-8-pz-bn/14')
      toe(s,'it','liim-tank-bn/6 viiim-tank-bn/6 il-tank-bn/6 iil-tank-bn/4')
      for (const [side, hexes] of Object.entries(printedMines)) {
        const source = chance.construction.minefield_sets.find(set => set.side === side)
        check('mines', '§63.76–77 ' + side, source.hexes, hexes)
        for (const h of hexes) {
          const m = s.registers.engineering.sites[h]?.mine
          check('mines', h, [m?.side,m?.revealed], [side,false])
        }
      }
      break
  }
}
for (const scenario of rosters.keys()) {
  const game = new Match({ scenario, mode:'full', seed:1979 })
  verifySetup(game.snapshot())
}
console.log(Object.fromEntries(checks))
const total = [...checks.values()].reduce((sum, n) => sum + n, 0)
if (failures.length) {
  console.error(failures)
  console.error(failures.length + ' scenario differences across ' + total + ' checks')
  process.exitCode = 1
} else console.log(total + ' scenario checks passed. Known source conflicts are described in docs/audit/scenarios.md.')
