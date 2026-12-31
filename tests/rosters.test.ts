import test from 'node:test'
import assert from 'node:assert/strict'
import { copyGame } from '../src/copy.ts'
import { createGame } from '../src/engine.ts'
import { createMatch, stateHash } from '../src/index.ts'
import { issue } from '../src/registry.ts'
import { airRoster, editPlanes, editSquadrons, editUnits, indexRosters, rosterValues, withAirAdditions } from '../src/rosters.ts'

test('the aircraft deployment roster is private and expires even on a rejected setup', () => {
  const s = createGame({scenario: 'last-chance', mode: 'full'})
  const before = structuredClone(s)
  assert.throws(() => withAirAdditions(s, () => {
    assert.ok(airRoster(s))
    assert.equal(airRoster(copyGame(s)), undefined)
    assert.deepEqual(s, before)
    throw new Error('bad deployment')
  }), /bad deployment/)
  assert.equal(airRoster(s), undefined)
  withAirAdditions(s, () => assert.ok(airRoster(s)))
  assert.equal(airRoster(s), undefined)
  assert.deepEqual(Reflect.ownKeys(s), Reflect.ownKeys(before))
})

test('a batch starts with existing aircraft and checks ready and reserve slots on each addition', () => {
  const s = createGame({scenario: 'campaign', mode: 'full'})
  issue(s, 'air.base', 'axis', { id: 'base', hex: 'C1020' })
  issue(s, 'air.squadron', 'axis', { id: 'q', base: 'base', nation: 'italian', kind: 'fighter' })
  const add = (game: typeof s, ids: string[]) => issue(game, 'air.add', 'axis',
    { ids, squadron: 'q', kind: 'fighter', model: 'fighter', range: 40 })
  add(s, ['existing'])
  const plain = structuredClone(s)
  const first = Array.from({ length: 8 }, (_, i) => 'ready-' + i)
  const last = ['spare-1', 'spare-2', 'spare-3']
  withAirAdditions(s, groups => {
    assert.equal(groups.get('q')?.length, 1)
    add(s, first)
    add(s, last)
    assert.equal(groups.get('q')?.length, 12)
    assert.throws(() => add(s, ['extra']), /Squadron full/)
  })
  add(plain, first)
  add(plain, last)
  assert.deepEqual(s, plain)
  assert.deepEqual(Object.values(s.registers.air.planes).filter(p => p.reserve).map(p => p.id), last)
})

test('private roster indexes follow record order and live rows without entering saved game data', () => {
  const s = createMatch({scenario: 'last-chance', mode: 'full'}).snapshot()
  const before = stateHash(s)
  const air = s.registers.air
  indexRosters(s)
  const units = rosterValues(s.units), planes = rosterValues(air.planes), groups = rosterValues(air.squadrons)
  assert.deepEqual(units, Object.values(s.units))
  assert.deepEqual(planes, Object.values(air.planes))
  assert.deepEqual(groups, Object.values(air.squadrons))
  assert.equal(stateHash(s), before)
  for (const clone of [copyGame(s), structuredClone(s)]) {
    assert.deepEqual(clone, s)
    for (const table of [clone.units, clone.registers.air.planes, clone.registers.air.squadrons]) {
      assert.equal(Object.isFrozen(table), false)
      assert.deepEqual(Object.getOwnPropertySymbols(table), [])
    }
  }
  assert.throws(() => { delete s.units[units[0].id] }, TypeError)
  s.units[units[0].id].cp++
  assert.equal(rosterValues(s.units), units)
  assert.equal(units[0].cp, s.units[units[0].id].cp)

  // Insert a numeric key, replace a row, then remove and re-add a key.
  // Iteration needs to agree with Object.values in all three cases.
  editUnits(s)['42'] = { ...units[1], id: '42' }
  editPlanes(s)[planes[0].id] = { ...planes[0], flown: true }
  delete editSquadrons(s)[groups[0].id]
  editSquadrons(s)[groups[0].id] = groups[0]
  indexRosters(s)
  assert.deepEqual(rosterValues(s.units), Object.values(s.units))
  assert.equal(rosterValues(s.units)[0].id, '42')
  assert.equal(rosterValues(air.planes)[0].flown, true)
  assert.notEqual(rosterValues(air.planes)[0], planes[0])
  assert.equal(rosterValues(air.squadrons).at(-1), groups[0])
  assert.deepEqual(rosterValues(air.squadrons), Object.values(air.squadrons))
})
