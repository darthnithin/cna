import assert from 'node:assert/strict'
import test from 'node:test'
import rawSides from '../data/map/hexsides.json' with { type: 'json' }
import rawPlaces from '../data/map/places.json' with { type: 'json' }
import rawSeams from '../data/map/seams.json' with { type: 'json' }
import { adjacent, cell, cells, country, distance, edge, isLand, neighbors, place } from '../src/world/map.ts'

test('the irregular grid contains exactly the printed hexes, including water and the Malta inset', () => {
  assert.equal(cells.size, 7073)
  const sheets: Record<string, number> = {}, terrain: Record<string, number> = {}
  for (const [hex, c] of cells) {
    assert.equal(cell(hex), c)
    sheets[c.sheet] = (sheets[c.sheet] ?? 0) + 1
    terrain[c.terrain] = (terrain[c.terrain] ?? 0) + 1
    assert.equal(isLand(hex), c.terrain !== 'sea')
  }
  assert.deepEqual(sheets, { A: 994, B: 1959, C: 1520, D: 1240, E: 1297, M: 63 })
  assert.deepEqual(terrain, {
    clear: 4218, desert: 677, rough: 656, gravel: 444, sea: 335, delta: 325,
    marsh: 267, mountain: 107, swamp: 25, city: 11, vegetation: 8,
  })
  assert.equal(cell('M0500').terrain, 'sea')
  assert.equal(cell('E0134').column, 34)
  // Map E's half-hex strip duplicates the last column of D.
  for (const invalid of ['E0100', 'E0234', 'A0001', 'C9999', 'Tripoli', '']) {
    assert.throws(() => cell(invalid), RangeError)
    assert.equal(isLand(invalid), false)
    assert.equal(country(invalid), null)
    assert.deepEqual(neighbors(invalid), [])
    assert.equal(adjacent(invalid, 'A0101'), false)
    assert.equal(distance(invalid, invalid), Infinity)
    assert.throws(() => edge('A0101', invalid), RangeError)
  }
})

test('§8.37 rock fields have hollow stones, while the stippling at a ridge or slope is a side symbol', () => {
  for (const [id, feature, count] of [
    ['A1720','slope',5], ['C4507','ridge',4], ['D2008','slope',2], ['E1908','slope',4],
  ] as const) {
    assert.equal(cell(id).terrain,'clear')
    assert.equal(neighbors(id).filter(h => edge(id,h).features.includes(feature)).length,count)
  }
  for (const id of ['A0101','B3917','C4501','D0632','E0701']) assert.equal(cell(id).terrain,'gravel')
})

test('all 20,724 edges are reciprocal and cover exactly the four sets of seam pairs', () => {
  const joins = new Set(rawSeams.seams.flatMap(s => s.pairs.map(p => p.west + '|' + p.east)))
  assert.equal(joins.size, 359)
  let count = 0
  for (const a of cells.keys()) {
    const around = neighbors(a)
    assert.equal(new Set(around).size, around.length)
    assert.ok(around.length >= 2 && around.length <= 6)
    assert.equal(distance(a, a), 0)
    assert.equal(adjacent(a, a), false)
    for (const b of around) {
      if (b < a) continue
      count++
      assert.equal(adjacent(b, a), true)
      assert.equal(distance(a, b), 1)
      assert.equal(edge(a, b), edge(b, a))
      if (a[0] !== b[0]) assert.ok(joins.delete(a + '|' + b))
    }
  }
  assert.equal(count, 20724)
  assert.equal(joins.size, 0)
  assert.deepEqual(neighbors('A0233'), ['B0201', 'B0301', 'A0333', 'A0232', 'A0133', 'B0101'])
  assert.equal(distance('A0101', 'E0134'), 165)
  assert.equal(distance('B0513', 'E1930'), 123)
  assert.equal(distance('E1930', 'B0513'), 123)
  assert.equal(distance('M0500', 'M0506'), 6)
  assert.equal(distance('M0505', 'A0505'), Infinity)
  assert.throws(() => edge('A0133', 'B0201'), RangeError)
  assert.throws(() => edge('M0505', 'A0505'), RangeError)
})

test('every recorded hexside and seam agrees with the chart and documented corrections', () => {
  const corrected = new Map<string, string[]>([
    ['B5130|B5229', ['wadi', 'road']], ['B5404|B5504', ['road']], ['B5513|B5514', ['road']],
    ['B5628|B5728', ['road']], ['B5917|B5918', ['road']], ['B5920|B5921', ['road']],
    ['C4905|C4906', []], ['C3923|C3924', []], ['C4122|C4221', []], ['D3519|D3520', []],
    ['D1008|D1109', ['wadi', 'track']],
    ['E3716|E3717', ['road']], ['D3419|D3420', ['railroad', 'road']], ['D3231|D3232', ['railroad', 'road']],
    ['E1829|E1830', ['minor-river', 'road']], ['E1829|E1930', ['minor-river', 'railroad', 'road']],
    ['E1929|E1930', ['railroad', 'road']], ['E1930|E1931', ['minor-river', 'railroad']], ['E1930|E2029', []],
    ['E2927|E3027', ['railroad', 'road']], ['E3127|E3226', ['major-river', 'road']],
    ['E3325|E3424', ['major-river', 'road']], ['E3523|E3623', ['railroad', 'road']],
    ['E3525|E3624', ['major-river', 'railroad', 'road']], ['E3821|E3822', ['minor-river', 'road']],
  ])
  function check(a: string, b: string, features: string[], up: string | null) {
    const actual = edge(a, b)
    assert.deepEqual(actual.features, corrected.get(a + '|' + b) ?? features)
    if (!up && features.includes('slope')) {
      assert.ok(['B1705|B1706', 'B1706|B1805'].includes(a + '|' + b))
      up = 'B1706' // M-747, M-748
    }
    assert.equal(actual.up, up)
    assert.equal(edge(b, a).up, up)
    if (features.includes('slope') || features.includes('escarpment')) assert.ok(up === a || up === b)
  }
  for (const s of rawSides.hexsides) if (s.b) check(s.a, s.b, s.features, s.up)
  for (const s of rawSeams.seams) for (const p of s.pairs) check(p.west, p.east, p.features, p.up ?? null)
  // September 1979 Map D and the single-sided B/C road, track and pass.
  assert.deepEqual(edge('D2228', 'D2328'), { features: ['escarpment'], up: 'D2328' })
  assert.deepEqual(edge('B4933', 'C4901').features, ['road'])
  assert.deepEqual(edge('C4701', 'B4833'), { features: ['escarpment', 'track'], up: 'C4701' })
  assert.deepEqual(edge('A0133', 'B0101'), { features: [], up: null })
  assert.equal(cell('D2228').terrain, 'marsh')
  assert.equal(cell('D2328').terrain, 'rough')
  assert.deepEqual(edge('B1706', 'B1605'), { features: ['slope', 'track'], up: 'B1706' })
  assert.deepEqual(edge('B5809', 'B5810').features, ['wadi'])
})

test('printed coast routes cross the mixed land and sea hexes without crossing open water', () => {
  const routes = ['railroad', 'unfinished-railroad', 'road', 'unfinished-road', 'track']
  for (const a of cells.keys()) {
    if (isLand(a)) continue
    for (const b of neighbors(a)) assert.ok(!edge(a, b).features.some(f => routes.includes(f)), a + '|' + b)
  }
  for (const h of ['A1913', 'A2802', 'A5230', 'B5601', 'B5703', 'B5804', 'D3616', 'E3102', 'E3106', 'E3410', 'E3717']) {
    assert.ok(cell(h).coastal && isLand(h), h)
  }
  assert.deepEqual(edge('A2802', 'A2703').features, ['road'])
  assert.equal(cell('A2802').settlement, null)
  assert.equal(cell('A2803').terrain, 'sea')
  assert.equal(cell('A2804').terrain, 'sea')
  assert.equal(cell('D3616').terrain, 'rough')
  assert.equal(cell('E3102').terrain, 'marsh')
  assert.deepEqual(edge('B5720', 'B5620').features, ['unfinished-road'])
  assert.deepEqual(edge('B5330', 'B5331').features, ['coast'])
  for (const h of ['E3616', 'E3617', 'E3718']) assert.deepEqual(edge('E3717', h).features, ['lake'])
  for (const h of ['E3716', 'E3817']) assert.deepEqual(edge('E3717', h).features, ['road'])

  function connected(start: string, features: string[]) {
    const reached = new Set([start])
    for (const a of reached) for (const b of neighbors(a)) {
      if (isLand(b) && edge(a, b).features.some(f => features.includes(f))) reached.add(b)
    }
    return reached
  }
  // All ten places in the §56.26 table must be mutually connected after construction.
  const road = connected('A2802', ['road', 'unfinished-road'])
  for (const id of ['nofilia', 'marble-arch', 'el-agheila', 'benghazi', 'derna',
    'tobruk', 'bardia', 'mersa-matruh', 'alexandria', 'cairo'])
    assert.ok(place(id).some(hex => road.has(hex)), id)
  const railway = connected('E3613', ['railroad'])
  assert.ok(railway.has('D3616') && railway.has('D3714'))
  assert.ok(railway.has('E1930') && railway.has('E2133'))
  const viaBalbia = connected('A2802', ['road'])
  assert.ok(viaBalbia.has('C4807') && viaBalbia.has('C4021'))
  assert.equal(viaBalbia.has('E3613'), false)
  const delta = connected('E3613', ['road'])
  for (const city of ['E1930', 'E3815', 'E2418', 'E4227']) assert.ok(delta.has(city), city)
  assert.ok(connected('B5501', ['track']).has('B5805'))
})

test('the Libya–Egypt frontier follows the row-specific line, excluding the sea and Malta', () => {
  for (const id of ['C4021', 'C3922', 'C3618', 'C0127', 'D0101', 'E1730']) assert.equal(country(id), 'egypt')
  for (const id of ['C4020', 'C4321', 'C3019', 'C1014', 'B0513', 'A0101']) assert.equal(country(id), 'libya')
  assert.equal(country('C4808'), null)
  assert.equal(country('M0505'), null)
})

test('named locations preserve the port, settlement and multi-hex distinctions of R-158 and R-187', () => {
  const corrected = new Map([
    ['hal-far', ['M0505']], ['giarabub-oasis-north', ['C0919']], ['giarabub-oasis-south', ['C0718']],
  ])
  for (const p of rawPlaces.places) {
    assert.deepEqual(place(p.id), corrected.get(p.id) ?? p.hexes ?? [p.hex])
    for (const id of place(p.id)) {
      assert.equal(cell(id).placeId, p.id)
      assert.equal(cell(id).port, p.port && p.id !== 'kalafrana')
    }
  }
  assert.deepEqual(place('cairo'), ['E1730', 'E1829', 'E1830', 'E1930', 'E1931'])
  assert.deepEqual(place('alexandria'), ['E3613', 'E3714'])
  assert.deepEqual(place('gazala'), ['B4933'])
  assert.deepEqual(place('el-alamein'), ['E3002'])
  assert.deepEqual(place('idku'), ['E3817'])
  assert.deepEqual(place('halfaya-pass'), ['C3922', 'C3821'])
  assert.deepEqual(edge('C3821', 'C3922'), { features: ['slope', 'track'], up: 'C3821' })
  assert.deepEqual(place('nonexistent'), [])
  for (const id of ['C0919', 'C0718', 'C0130', 'C0233']) assert.equal(cell(id).settlement, 'oasis')
  for (const id of ['C0918', 'C0817']) assert.equal(cell(id).settlement, null)
  for (const id of ['C0918', 'C0817', 'C0130', 'C0233']) assert.equal(cell(id).terrain, 'marsh')
  for (const id of ['C4617', 'D3516', 'E3617', 'A5131']) assert.equal(cell(id).coastal, false)
  assert.equal(cell('C4419').settlement, 'bir')
  assert.equal(cell('C4021').settlement, 'village')
  assert.equal(cell('C4807').settlement, 'major-city')
  assert.equal(cell('C4807').coastal, true)
  assert.deepEqual(neighbors('C4807').filter(isLand).sort(), ['C4707', 'C4708', 'C4806'])
  assert.deepEqual(neighbors('C4321').filter(isLand).sort(), ['C4220', 'C4221', 'C4320', 'C4420'])
  assert.deepEqual(place('hal-far'), ['M0505'])
  assert.equal(isLand('M0505'), true)
  assert.equal(cell('M0504').placeId, null)
  assert.equal(cell(place('valletta')[0]).terrain, 'sea')
  assert.equal(cell(place('kalafrana')[0]).terrain, 'sea')
  assert.deepEqual([...cells.values()].filter(c => c.sheet === 'M' && c.port).map(c => c.id), ['M0805'])
})

test('printed village and bir labels identify water sources separately from the terrain', () => {
  for (const c of cells.values()) {
    if (c.placeId) assert.ok(place(c.placeId).includes(c.id), c.id)
  }
  const birs = [...cells.values()].filter(c => c.settlement === 'bir').map(c => c.id)
  assert.deepEqual(birs, [
    'A1622', 'A1825', 'B3406', 'B4223', 'C0812', 'C3020', 'C3029', 'C3419', 'C3630',
    'C4102', 'C4108', 'C4419', 'D2814', 'D2903', 'D2909', 'D3015', 'E2520',
  ])
  assert.deepEqual(place('bir-el-qatrani'), ['D2903'])
  assert.deepEqual(place('ben-gania'), ['B3715'])
  assert.deepEqual(place('qara'), ['D1109'])
  assert.equal(cell('D1008').settlement, null)
  assert.equal(cell('D1109').settlement, 'village')
  assert.equal(cell('E3211').terrain, 'clear')
  assert.equal(cell('E3312').terrain, 'swamp')
  assert.deepEqual(place('wadi-natrun'), ['E2418'])
  assert.equal(cell('E2418').terrain, 'clear')
  assert.equal(cell('E2418').settlement, 'village')
  for (const h of ['E2415', 'E2416', 'E2417', 'E2316', 'E2317', 'E2318', 'E2218', 'E2219']) {
    assert.equal(cell(h).terrain, 'marsh')
  }
})

test('no map lookup or iterator leaks a mutable board to agent code', () => {
  assert.equal('set' in cells || 'delete' in cells || 'clear' in cells, false)
  assert.throws(() => Map.prototype.clear.call(cells), TypeError)
  cells.forEach((value, key, map) => {
    assert.equal(map, cells)
    assert.equal(value, cells.get(key))
    assert.ok(Object.isFrozen(value))
  })
  for (const value of [cells, cell('D2228'), neighbors('D2228'), edge('D2228', 'D2328'),
    edge('D2228', 'D2328').features, place('alexandria'), place('cairo'), place('nonexistent')]) {
    assert.ok(Object.isFrozen(value))
  }
})
