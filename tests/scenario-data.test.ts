import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { scenarioData, table } from '../src/setup/scenario.ts'
import { scenarios } from '../src/model.ts'
import { catalog } from '../src/calendar.ts'

test('all printed starts inherit forces, preserve both sides and match both turn tracks', () => {
  for (const id of scenarios) {
    const d = scenarioData(id), c = catalog[id]
    assert.deepEqual(d.start, { game_turn: c.start.turn, opstage: c.start.stage })
    assert.deepEqual(d.end, { game_turn: c.end.turn, opstage: c.end.stage })
    for (const side of ['axis', 'cw']) assert.ok(d.sides[side].deployments.length > 0)
  }
  for (const [id, base] of [['italian','graziani'],['campaign','graziani'],['fox','tobruk'],['long-retreat','last-chance']] as const) {
    const a = scenarioData(id), b = scenarioData(base)
    for (const side of ['axis', 'cw']) {
      assert.deepEqual(a.sides[side].deployments, b.sides[side].deployments)
      assert.deepEqual(a.sides[side].air, b.sides[side].air)
    }
  }
  assert.notDeepEqual(scenarioData('long-retreat').sides.axis.reinforcements, scenarioData('last-chance').sides.axis.reinforcements)
  assert.ok(scenarioData('fox').sources.includes('CNA1979:64.54'))
  for (const start of ['tobruk', 'fox'] as const) for (const dump of scenarioData(start).sides.axis.supply.slice(0,2)) {
    assert.ok(dump.placement.hexes.includes('A1913'))
    assert.equal(dump.placement.hexes.length, 45)
  }
})

test('E-035 inserts two rows without destroying adjacent arrivals or the corrected return', () => {
  const raw = JSON.parse(readFileSync(new URL('../data/tables/reinforcement-schedule.json',import.meta.url),'utf8'))
  const { rows } = table('reinforcement-schedule')
  assert.equal(rows.length, raw.rows.length + 2)
  assert.deepEqual(rows[67].units, ['unit:cw:42-rtr'])
  assert.equal(rows[67].trucks.medium, 4)
  assert.deepEqual(rows[68], raw.rows[67])
  assert.equal(rows[177].kind, 'withdraws')
  assert.equal(rows[177].game_turn, 64)
  assert.deepEqual(rows[178], raw.rows[176])
  assert.deepEqual(rows[208].transport_from, [{game_turn:64,opstage:2}])
  assert.throws(() => rows.pop(), TypeError)
  assert.throws(() => table('../map/hexes'))
})

test('all remaining machine-readable amendments, plus two scan-only ratings', () => {
  assert.deepEqual(table('close-assault-results').losses.defender[10]['+4'], {from:34,to:45}) // E-008
  assert.equal(table('replacement-conversion').rows.length, 19) // E-012
  assert.deepEqual(table('axis-replacement-pool').italian.no_replacements_for, ['m-11-39']) // E-014
  assert.deepEqual(table('weather').rows[3].turns[2], {from:109,to:111}) // E-025
  assert.equal(table('terrain-effects').rows[13].cp, 'halves-hex-terrain') // E-031
  assert.deepEqual([1,9].map(i=>table('supply-dump-demolition').rows[i].percent), [0,100]) // E-032
  assert.equal(table('anti-aircraft-results').density_shift[1].planes.from, 24) // E-036
  assert.equal(table('ammunition-consumption').rows[3].ammo, 1) // E-037
  const ac = table('aircraft-characteristics').rows
  assert.deepEqual([ac[82].range,ac[88].missions.D,ac[91].maneuver_day], [110,null,30]) // E-055
  assert.equal(table('air-bombardment').groups[5].targets[1], 'flak-destruction') // E-056
  assert.equal(ac.find((r: any) => r.id === 'aircraft:cw:gladiator-mk-ii').fuel, 1)
  assert.equal(table('weapon-systems').rows.find((r: any) => r.id === 'weapon:de:marder-iii-sp').cpa, 25)
  assert.equal(table('printed-flak').rows.find((r: any) => r.box === 'tripoli').aa_points, 26)
})
