import assert from 'node:assert/strict'
import test from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { createMatch, replay, type Match, type Phase } from '../src/index.ts'

function passUntil(match: Match, phase: Phase) {
  while (match.phase !== phase) {
    assert.ok(match.actor && match.length < 100, `Expected ${phase}, reached ${match.phase}`)
    match.submit({ actor: match.actor, name: 'pass' })
  }
}

test('§§11, 12, 52 | barrage water costs cannot reveal a sealed force order', () => {
  const attack = createMatch({ scenario: 'crusader', mode: 'full', seed: 48 })
  passUntil(attack, 'declaration')
  attack.submit({ actor: 'cw', name: 'declare', data: { first: 'axis' } })
  passUntil(attack, 'barragePlan')
  attack.submit({ actor: 'axis', name: 'combat.barragePlan', data: {
    target: { hex: 'C4707', kind: 'armor', number: 1 },
    guns: [{ unit: 'unit:it:61st-regt-mtr-hq', toe: 2 }],
  } })
  passUntil(attack, 'forcePlan')

  // The barrage charged this stationary tank battalion when the phase closed.
  // Its water must already be settled before either player commits forces.
  const id = 'unit:cw:4-rtr'
  const before = attack.port('cw').view()
  assert.equal(before.units[id].hex, 'C4707')
  assert.equal(before.units[id].cp, 3)
  assert.equal(before.registers.rations.units[id].water, 'full')

  const skip = replay(attack.log())
  attack.submit({ actor: 'axis', name: 'combat.force', data: {
    assignments: [{ unit: 'unit:it:i-61-bn', target: 'C4707', close: 1 }],
  } })
  for (const match of [attack, skip]) {
    match.submit({ actor: 'axis', name: 'pass' })
    assert.equal(match.phase, 'forcePlan')
    assert.equal(match.actor, 'cw')
  }
  const planned = attack.port('cw'), passed = skip.port('cw')
  assert.deepEqual(planned.status(), passed.status())
  assert.ok(isDeepStrictEqual(planned.view(), passed.view()),
    'The Commonwealth must see identical counters, rations and truck cargo in both branches')
})
