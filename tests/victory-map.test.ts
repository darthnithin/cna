import assert from 'node:assert/strict'
import { test } from 'node:test'
import { emptyStock, modes, scenarios, type Game, type Mode, type ScenarioId, type Side, type Stock, type Unit } from '../src/model.ts'
import { issue } from '../src/registry.ts'
import { fixture } from '../src/testing.ts'
import { makeUnit } from '../src/units.ts'
import { factsSchema, score } from '../src/victory.ts'
import { cells, isLand, neighbors, place } from '../src/world/map.ts'
import { pathfinder } from '../src/world/paths.ts'
import { campaignFacts, finalFacts, noteCampaignOccupation } from '../src/world/victory.ts'

function game(scenario: ScenarioId, mode: Mode = 'land') {
  return fixture('victory', { scenario, mode, world: { seed: 42, draws: 0, control: {} } })
}
function put(s: Game, side: Side, hex: string, changes: Partial<Unit> = {}) {
  const id = changes.id ?? 'test-' + Object.keys(s.units).length
  return s.units[id] = makeUnit(side, { id, hex, toe: 1, kind: 'infantry', cpa: 10, ...changes })
}
function supply(s: Game, side: Side, hex: string, stock: Partial<Stock> = { ammo: 1 }) {
  const id = 'd-' + Object.keys(s.depots).length
  s.depots[id] = { id, side, hex, kind: s.logistics ? 'dump' : 'regular', stock: { ...emptyStock(), ...stock } }
  return s.depots[id]
}
function result(s: Game) {
  return score(s.scenario, finalFacts(s))
}

test('all printed scenarios in every mode produce valid facts without querying a player', () => {
  for (const scenario of scenarios) for (const mode of modes) {
    const s = game(scenario, mode)
    const before = structuredClone(s)
    assert.deepEqual(factsSchema(scenario).parse(finalFacts(s)), finalFacts(s))
    assert.deepEqual(s, before)
  }
})

test('R-110 and R-119 require open convoy routes and combat occupiers in Graziani', () => {
  const s = game('graziani')
  put(s, 'axis', 'D3714')
  put(s, 'axis', 'C0127')
  const bluff = supply(s, 'cw', 'C4807')
  assert.equal(result(s).level, 'decisive')
  bluff.kind = 'dummy'
  const block = put(s, 'cw', 'C4807')
  assert.equal(result(s).winner, 'cw')
  block.kind = 'truck'
  assert.equal(result(s).level, 'decisive')
  put(s, 'axis', 'E1931')
  assert.deepEqual(result(s), { winner: 'axis', level: 'strategic', rule: '60.81' })
})

test('§60.81 uses only C3922 for Halfaya Pass and permits a route to either delta city', () => {
  const s = game('graziani')
  for (const h of ['C4021', 'C0127', 'C3922']) put(s, 'cw', h)
  assert.deepEqual(result(s), { winner: 'cw', level: 'tactical', rule: '60.81' })
  for (const hex of place('alexandria')) put(s, 'axis', hex)
  assert.equal(factsSchema('graziani').parse(finalFacts(s)).control.sollum, 'cw')
  for (const hex of place('cairo')) put(s, 'axis', hex)
  assert.equal(factsSchema('graziani').parse(finalFacts(s)).control.sollum, null)
})

test('R-185 and R-186 score qualifying close assault units, preserving a separate cutoff check', () => {
  const s = game('italian')
  const garrison = put(s, 'axis', 'A2629', { italian: true })
  put(s, 'axis', 'Tripoli', { italian: true })
  put(s, 'axis', 'A2703', { kind: 'truck', italian: true })
  assert.equal(factsSchema('italian').parse(finalFacts(s)).control.agadabia, 'axis')
  s.registers.combat.profiles[garrison.id] = {
    attack: 1, defense: 1, barrage: 0, antiArmor: 0, protection: 0, vulnerability: 0,
    parenthesized: true, parenthesizedAnti: false, halftrack: false, flak: false, heavyInfantry: false,
  }
  assert.equal(factsSchema('italian').parse(finalFacts(s)).control.agadabia, null)
  s.registers.combat.profiles[garrison.id].parenthesized = false
  for (const h of neighbors('A2629').filter(isLand)) put(s, 'cw', h)
  assert.deepEqual(result(s), { winner: 'cw', level: 'strategic', rule: '60.82' })
})

test('§60.82 applies the one-turn waypoint in the Logistics Game', () => {
  const s = game('italian', 'logistics')
  put(s, 'axis', 'D3714', { italian: true })
  assert.equal(factsSchema('italian').parse(finalFacts(s)).control.mersaMatruh, null)
  const d = supply(s, 'axis', 'D3714')
  assert.equal(factsSchema('italian').parse(finalFacts(s)).control.mersaMatruh, 'axis')
  d.kind = 'dummy'
  assert.equal(factsSchema('italian').parse(finalFacts(s)).control.mersaMatruh, null)
})

test('R-101 and R-187 count Alexandria once, require all of Cairo and exclude oases', () => {
  const s = game('tobruk')
  for (const h of ['C4807', 'C4321', 'A4827', 'C0127', ...place('alexandria'), ...place('cairo').slice(1)]) put(s, 'axis', h)
  assert.equal(factsSchema('tobruk').parse(finalFacts(s)).egyptianTowns.axis, 1)
  assert.equal(result(s).level, 'decisive')
  put(s, 'axis', place('cairo')[0])
  assert.equal(result(s).level, 'strategic')
  for (const u of Object.values(s.units)) if (['C4807','C4321','A4827'].includes(u.hex)) u.side = 'cw'
  assert.equal(result(s).level, 'smashing')
})

test('R-187 counts every Egyptian village, including settlements outside the gazetteer', () => {
  const s = game('tobruk')
  const count = () => factsSchema('tobruk').parse(finalFacts(s)).egyptianTowns
  const occupier = put(s, 'axis', 'D1109')
  const villages: string[] = []
  for (const c of cells.values()) {
    if (!c.settlement || c.settlement === 'major-city') continue
    const eligible = c.country === 'egypt' && c.settlement === 'village'
    if (eligible) villages.push(c.id)
    occupier.hex = c.id
    for (const side of ['axis', 'cw'] as const) {
      occupier.side = side
      const expected = { axis: 0, cw: 0 }
      if (eligible) expected[side]++
      assert.deepEqual(count(), expected, c.id + ' ' + side)
    }
  }
  assert.equal(villages.length, 41)
  occupier.side = 'axis'
  occupier.hex = 'E1430' // Helwan is Egypt's one-hex major city.
  assert.equal(count().axis, 1)
  for (const hex of villages) put(s, 'axis', hex)
  assert.equal(count().axis, 42)
  put(s, 'cw', 'E3002')
  assert.deepEqual(count(), { axis: 41, cw: 0 }) // Mixed occupation grants neither side the village.
})

test('R-187 credits any Alexandria hex once and only a complete Cairo for every occupation pattern', () => {
  const s = game('tobruk')
  const units = [...place('alexandria'), ...place('cairo')].map(h => put(s, 'axis', h))
  for (let mask = 0; mask < 128; mask++) {
    units.forEach((u, i) => { u.side = mask & (1 << i) ? 'axis' : 'cw' })
    const actual = factsSchema('tobruk').parse(finalFacts(s)).egyptianTowns
    assert.deepEqual(actual, {
      axis: Number((mask & 3) !== 0) + Number((mask >> 2) === 31),
      cw: Number((mask & 3) !== 3) + Number((mask >> 2) === 0),
    }, 'occupation mask ' + mask)
  }
})

test('R-101 strategic victory can use two occupied villages absent from places.json', () => {
  const s = game('tobruk')
  for (const h of ['C4807', 'C4321', 'A4827', 'D1109']) put(s, 'axis', h)
  const unit = put(s, 'axis', 'E3002', { kind: 'truck' })
  s.world!.control.E3002 = 'axis'
  assert.equal(result(s).level, 'decisive')
  unit.kind = 'infantry'
  assert.equal(result(s).level, 'strategic')
  unit.status = 'withdrawn'
  assert.equal(result(s).level, 'decisive')
})

test('§62.8 and R-186 require real supply access and both hexes of Halfaya', () => {
  const s = game('crusader')
  put(s, 'cw', 'C3922')
  const a = supply(s, 'cw', 'C3922')
  assert.equal(result(s).winner, 'draw')
  put(s, 'cw', 'C3821')
  supply(s, 'cw', 'C3821')
  assert.deepEqual(result(s).points, { axis: 0, cw: 1 })
  a.kind = 'dummy'
  s.units['test-0'].cpa = 0
  s.registers.supply.traces['test-0'] = { 'd-1': { from: 'C3922', to: 'C3821', cost: 0 } }
  put(s, 'cw', 'C3922')
  assert.equal(result(s).winner, 'draw')
})

test('§62.8 requires a month of rations and three complete firings under Logistics', () => {
  const s = game('crusader', 'logistics')
  put(s, 'cw', 'C4021')
  const d = supply(s, 'cw', 'C4021', { stores: 16, water: 12, ammo: 3 })
  assert.equal(result(s).points?.cw, 2)
  for (const key of ['stores', 'water', 'ammo'] as const) {
    d.stock[key]--
    assert.equal(result(s).points?.cw, 0, key)
    d.stock[key]++
  }
})

test('R-183 counts current land TOE on the correct sheet including HQ and gun points only once', () => {
  const s = game('last-chance')
  put(s, 'axis', 'E3002', { toe: 3, kind: 'hq' })
  const infantry = put(s, 'axis', 'E3002', { toe: 4 })
  s.registers.forces.guns[infantry.id] = { quantity: 2, model: 'test', baseCpa: 10 }
  put(s, 'axis', 'E3002', { toe: 8, kind: 'truck' })
  put(s, 'axis', 'E3002', { kind: 'recovery' })
  put(s, 'axis', 'E3002', { toe: 8 }).status = 'eliminated'
  put(s, 'axis', 'E9999', { toe: 8 })
  put(s, 'cw', 'D3033', { kind: 'gun', toe: 9 })
  put(s, 'cw', 'D3033', { id: 'unit:cw:sas', toe: 2 })
  put(s, 'cw', 'D3033', { id: 'unit:cw:a', toe: 6 })
  assert.deepEqual(result(s), { winner: 'draw', level: 'draw', points: { axis: 9, cw: 9 }, rule: '63.91' })
  put(s, 'axis', 'E3613', { stacking: 1 })
  put(s, 'axis', 'E3613', { stacking: 1 })
  assert.equal(result(s).level, 'tactical')
  put(s, 'axis', 'E3714', { stacking: 2 })
  assert.equal(result(s).level, 'strategic')
})

test('§63.92 reserves scarce stocks across the entire force without spending anything', () => {
  const s = game('long-retreat', 'logistics')
  put(s, 'axis', 'D3714')
  put(s, 'axis', 'D3714', { kind: 'armor', fuelRate: 2, cpa: 20 })
  const d = supply(s, 'axis', 'D3714', { stores: 8, ammo: 6, fuel: 8 })
  const before = structuredClone(s)
  assert.equal(result(s).points?.axis, 1)
  assert.deepEqual(s, before)
  for (const key of ['stores','ammo','fuel'] as const) {
    d.stock[key]--
    assert.equal(result(s).points?.axis, 0, key)
    d.stock[key]++
  }
})

test('§63.92 every combat unit needs a valid §32.16 draw in abstract play', () => {
  const s = game('long-retreat')
  put(s, 'axis', 'D3714')
  const slow = put(s, 'axis', 'D3714', { kind: 'gun', cpa: 0 })
  supply(s, 'axis', 'D3713')
  assert.equal(result(s).points?.axis, 0)
  slow.status = 'captured'
  assert.equal(result(s).points?.axis, 1)
})

test('§64.73 tests one qualifying holder, with ammunition, fuel and both rations', () => {
  const s = game('campaign', 'full')
  put(s, 'axis', 'C4021', { kind: 'armor', cpa: 20, fuelRate: 2 })
  put(s, 'axis', 'C4021', { toe: 10 })
  const d = supply(s, 'axis', 'C4021', { stores: 4, water: 3, ammo: 6, fuel: 8 })
  assert.equal(result(s).points?.axis, 25)
  for (const key of ['stores','water','ammo','fuel'] as const) {
    d.stock[key]--
    assert.equal(result(s).points?.axis, 0, key)
    d.stock[key]++
  }
})

test('§§64.74–75 read the remaining pools and voluntary history, excluding scheduled departures', () => {
  const s = game('fox')
  s.turn = 100
  s.phase = 'setup'
  for (const [side, kind, total] of [
    ['axis', 'infantry', 4], ['axis', 'truck', 15], ['cw', 'infantry', 99], ['cw', 'tank', 10],
  ] as const) issue(s, 'forces.pool', side, { id: side + '-' + kind, kind, model: 'medium', total, limit: 1 })
  s.registers.forces.pools['cw-tank'].remaining = 6
  const a = put(s, 'cw', 'E3613'), b = put(s, 'cw', 'E1830')
  s.phase = 'reorganization'
  issue(s, 'forces.withdraw', 'cw', { unit: a.id, reason: 'voluntary' })
  issue(s, 'forces.withdraw', 'cw', { unit: b.id, reason: 'scheduled' })
  s.turn = 111
  s.phase = 'victory'
  const facts = factsSchema('fox').parse(finalFacts(s))
  assert.deepEqual(facts.unusedReplacements, { axis: 4, cw: 6 })
  assert.deepEqual(facts.withdrawals.map(w => w.unit), [a.id])
  assert.deepEqual(result(s).points, { axis: 4, cw: 9 })
})

test('R-109 tracks a calendar turn including temporary loss and the 90-CP limit', () => {
  const s = game('campaign')
  s.phase = 'stageEnd'
  s.turn = 34
  for (const h of [...place('cairo'), ...place('alexandria')]) put(s, 'axis', h)
  const routes = pathfinder(s, 'axis')
  const costs = [...place('cairo'), ...place('alexandria')].map(h => routes.distances(h, 92))
  const farthest = (h: string) => Math.max(...costs.map(m => m.get(h) ?? Infinity))
  const close = [...costs[0].keys()].find(h => farthest(h) > 89 && farthest(h) <= 90)
  const far = [...costs[0].keys()].find(h => farthest(h) > 90 && farthest(h) < 91)
  assert.ok(close && far)
  const d = supply(s, 'axis', close)
  noteCampaignOccupation(s)
  assert.deepEqual(campaignFacts(s), { heldCities: true })
  d.hex = far
  assert.deepEqual(campaignFacts(s), { heldCities: false })
  d.hex = close
  s.units['test-0'].status = 'withdrawn'
  noteCampaignOccupation(s)
  s.units['test-0'].status = 'active'
  assert.deepEqual(campaignFacts(s), { heldCities: false })
  s.turn++
  noteCampaignOccupation(s)
  assert.deepEqual(campaignFacts(s), { heldCities: true, axisTrace: false })
})

test('§64.72 uses 60 truck CP, begins at GT35 and requires a real connected supply counter', () => {
  const s = game('fox')
  s.phase = 'stageEnd'
  s.turn = 34
  const distances = pathfinder(s, 'axis').toAny(['A2703'], 61)
  const close = [...distances.keys()].find(h => distances.get(h) === 60)
  const far = [...distances.keys()].find(h => distances.get(h) === 60.5)
  assert.ok(close && far)
  const u = put(s, 'axis', close)
  const d = supply(s, 'axis', 'A2703')
  assert.deepEqual(campaignFacts(s), { heldCities: false })
  s.turn++
  assert.deepEqual(campaignFacts(s), { heldCities: false, axisTrace: true })
  u.hex = far
  assert.equal(campaignFacts(s).axisTrace, false)
  u.hex = close
  d.kind = 'dummy'
  assert.equal(campaignFacts(s).axisTrace, false)
  d.kind = 'regular'
  d.hex = close
  for (const h of neighbors(close).filter(isLand)) put(s, 'cw', h)
  assert.equal(campaignFacts(s).axisTrace, false)
})

test('§54.11 grants a controlled city a natural dump only in the Logistics Game', () => {
  const s = game('campaign', 'logistics')
  s.turn = 35
  put(s, 'axis', 'C4807')
  assert.equal(campaignFacts(s).axisTrace, true)
  s.logistics = false
  s.mode = 'land'
  assert.equal(campaignFacts(s).axisTrace, false)
})

test('§64.72 coastal shipping links an otherwise isolated port only while operational', () => {
  const s = game('campaign')
  s.turn = 35
  put(s, 'axis', 'A4827')
  for (const h of neighbors('A4827').filter(isLand)) put(s, 'cw', h)
  supply(s, 'axis', 'A4827')
  s.phase = 'stageEnd'
  assert.equal(campaignFacts(s).axisTrace, false)
  s.phase = 'setup'
  issue(s, 'fleet.coastalSetup', 'axis', {})
  s.phase = 'stageEnd'
  assert.equal(campaignFacts(s).axisTrace, true)
  const fleet = s.registers.fleet.boats
  delete fleet.D
  delete fleet.C
  assert.equal(campaignFacts(s).axisTrace, true)
  const second = fleet.B
  delete fleet.B
  assert.equal(campaignFacts(s).axisTrace, false)
  fleet.B = second
  s.phase = 'setup'
  issue(s, 'shipping.port', 'referee', { port: 'benghazi', side: 'axis', blocked: 3 })
  s.phase = 'stageEnd'
  assert.equal(campaignFacts(s).axisTrace, false)
})

function isolated(mode: Mode) {
  const s = game('campaign', mode)
  s.turn = 35
  s.phase = 'setup'
  put(s, 'axis', 'A4827')
  for (const h of neighbors('A4827').filter(isLand)) put(s, 'cw', h)
  supply(s, 'axis', 'A4827')
  return s
}

test('R-124 the abstract airlift to an isolated counter needs both HQ and fuel', () => {
  const s = isolated('land')
  const hq = put(s, 'axis', 'A4827', { id: 'unit:it:ariete-132nd-div-hq', kind: 'hq' })
  const d = supply(s, 'axis', 'Tripoli', { fuel: 13 })
  s.phase = 'stageEnd'
  const before = structuredClone(s)
  assert.equal(campaignFacts(s).axisTrace, true)
  assert.deepEqual(s, before)
  d.stock.fuel = 11
  assert.equal(campaignFacts(s).axisTrace, false)
  d.stock.fuel = 13
  hq.status = 'eliminated'
  assert.equal(campaignFacts(s).axisTrace, false)
})

test('§47.35 moving a light counter by air needs thirty surviving Axis transports', () => {
  const s = isolated('air')
  issue(s, 'air.base', 'axis', { id: 'origin', hex: 'Tripoli', region: 'tripoli' })
  issue(s, 'air.base', 'axis', { id: 'arrival', hex: 'A4827' })
  for (let k = 1; k <= 3; k++) {
    const squadron = 'Q' + k
    issue(s, 'air.squadron', 'axis', { id: squadron, nation: 'german', base: 'origin', kind: 'transport' })
    issue(s, 'air.add', 'axis', {
      ids: Array.from({ length: 10 }, (_, i) => squadron + '-' + i),
      squadron, model: 'Ju52', kind: 'transport', range: 120, transportTons: 2, capabilities: ['transport'],
    })
  }
  supply(s, 'axis', 'Tripoli', { fuel: 8 })
  s.phase = 'stageEnd'
  const before = structuredClone(s)
  assert.equal(campaignFacts(s).axisTrace, true)
  assert.deepEqual(s, before)
  const field = s.registers.air.bases.arrival
  field.landings = ['a','b','c','d']
  assert.equal(campaignFacts(s).axisTrace, false)
  field.landings[3] = 'Q1'
  assert.equal(campaignFacts(s).axisTrace, true)
  s.registers.air.planes['Q1-0'].damage = 'crashed'
  assert.equal(campaignFacts(s).axisTrace, false)
})

test('§64.71 an isolated dump must be reachable by an actual transport mission', () => {
  const s = isolated('full')
  issue(s, 'air.base', 'axis', { id: 'origin', hex: 'Tripoli', region: 'tripoli' })
  issue(s, 'air.base', 'axis', { id: 'arrival', hex: 'A4827' })
  issue(s, 'air.squadron', 'axis', { id: 'Q', nation: 'german', base: 'origin', kind: 'transport' })
  issue(s, 'air.add', 'axis', {
    ids: ['plane'], squadron: 'Q', model: 'Ju52', kind: 'transport', range: 120, transportTons: 2, capabilities: ['transport'],
  })
  supply(s, 'axis', 'Tripoli', { fuel: 8 })
  s.phase = 'stageEnd'
  const before = structuredClone(s)
  assert.equal(campaignFacts(s).axisTrace, true)
  assert.deepEqual(s, before)
  const field = s.registers.air.bases.arrival
  field.landings = ['a','b','c','d','e','f']
  assert.equal(campaignFacts(s).axisTrace, false)
  field.landings = []
  s.weather.A = 'sand'
  assert.equal(campaignFacts(s).axisTrace, false)
  s.weather.A = 'normal'
  s.registers.air.planes.plane.damage = 'crashed'
  assert.equal(campaignFacts(s).axisTrace, false)
})

test('§42.46 an airdrop can reach a surrounded dump without a runway and cannot carry fuel', () => {
  const s = game('campaign', 'full')
  s.turn = 35
  s.phase = 'setup'
  put(s, 'axis', 'A2629')
  for (const h of neighbors('A2629').filter(isLand)) put(s, 'cw', h)
  supply(s, 'axis', 'A2629', {})
  const d = supply(s, 'axis', 'Tripoli', { fuel: 8 })
  issue(s, 'air.base', 'axis', { id: 'origin', hex: 'Tripoli', region: 'tripoli' })
  issue(s, 'air.squadron', 'axis', { id: 'Q', nation: 'german', base: 'origin', kind: 'transport' })
  issue(s, 'air.add', 'axis', {
    ids: ['plane'], squadron: 'Q', model: 'Ju52', kind: 'transport', range: 120, transportTons: 2,
    capabilities: ['drop', 'transport'],
  })
  s.phase = 'stageEnd'
  assert.equal(campaignFacts(s).axisTrace, false)
  d.stock.stores = 1
  assert.equal(campaignFacts(s).axisTrace, true)
  assert.equal(d.stock.stores, 1)
})
