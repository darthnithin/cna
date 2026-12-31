import test from 'node:test'
import assert from 'node:assert/strict'
import { copyGame } from '../src/copy.ts'
import { createGame } from '../src/engine.ts'
import { createMatch, stateHash } from '../src/index.ts'
import { editPlanes, editSquadrons, editUnits, indexRosters, openingAir, rosterValues, withOpeningAir } from '../src/rosters.ts'

test('the aircraft deployment roster is private and expires even on a rejected setup', () => {
  const s = createGame({scenario: 'last-chance', mode: 'full'})
  const before = structuredClone(s)
  assert.throws(() => withOpeningAir(s, () => {
    assert.ok(openingAir(s))
    assert.equal(openingAir(copyGame(s)), undefined)
    assert.deepEqual(s, before)
    throw new Error('bad deployment')
  }), /bad deployment/)
  assert.equal(openingAir(s), undefined)
  withOpeningAir(s, () => assert.ok(openingAir(s)))
  assert.equal(openingAir(s), undefined)
  assert.deepEqual(Reflect.ownKeys(s), Reflect.ownKeys(before))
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
