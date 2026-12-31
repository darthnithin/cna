import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { controls, replay, transition, type RecordFile } from '../src/internal.ts'

const file = new URL('./fixtures/battle.json', import.meta.url)
const battle: RecordFile = JSON.parse(readFileSync(file, 'utf8'))
// Use the one-based checkpoint numbers printed in tests/fixtures/battle.md.
const at = (n: number) => replay({ ...battle, events: battle.events.slice(0, n) }).state
const lead = '2 Libyan', reserve = '62 Marmarica', screen = '1 KRRC', guard = '3 Coldstream'

test('Battle example — a reaction suspends movement and carries the mounted battalion with its trucks', () => {
  const approach = at(37)
  assert.equal(approach.units[lead].cp, 2)
  assert.equal(approach.units[screen].cpa, 20)
  assert.equal(approach.units[reserve].reserve, 1)
  const window = transition(approach, battle.events[37])
  assert.equal(window.phase, 'reaction')
  assert.throws(() => transition(window, battle.events[36]))
  const after = transition(window, battle.events[38])
  for (const id of [screen, 'KRRC carriers']) {
    assert.equal(after.units[id].hex, 'C3925')
    assert.equal(after.units[id].cp, 6)
  }
  assert.equal(after.units[screen].stock.fuel, 2)
  assert.equal(after.units[guard].hex, 'C3922')
  assert.equal(transition(after, battle.events[39]).phase, 'movement')
})

test('Battle example — both commitments lock, the dice determine the outcome, then casualties are allocated', () => {
  const sealed = at(55)
  assert.deepEqual(sealed.confirmed, ['axis'])
  assert.throws(() => transition(sealed, battle.events[53]))
  const rolled = at(60)
  const p = rolled.registers.combat.pending
  assert.ok(p)
  assert.deepEqual([p.basic, p.adjusted, p.attackerLoss, p.defenderLoss, p.retreat], [1, 0, 10, 15, 1])
  assert.deepEqual([rolled.units[lead].toe, rolled.units[guard].toe], [8, 6])
  assert.throws(() => transition(rolled, { type: 'done', actor: 'axis', phase: 'assault' }))
  const resolved = transition(rolled, battle.events[60])
  assert.deepEqual([resolved.units[lead].toe, resolved.units[guard].toe], [7, 5])
  assert.deepEqual([resolved.units[lead].hex, resolved.units[guard].hex], ['C3921', 'C3923'])
  assert.equal(resolved.units[lead].cohesion, 3)
  assert.deepEqual([resolved.units[lead].stock.ammo, resolved.units[guard].stock.ammo], [2, 1])
})

test('Battle example — standing instead of retreating blocks the recorded advance', () => {
  const branch = transition(at(60), {
    type: 'order', actor: 'referee', name: 'combat.resolve', data: { fallback: 'stand' },
  })
  assert.deepEqual([branch.units[guard].hex, branch.units[guard].toe, branch.units[guard].cohesion], ['C3922', 4, -3])
  let repeat = branch
  for (const event of battle.events.slice(61, 64)) repeat = transition(repeat, event)
  assert.equal(repeat.phase, 'movement')
  assert.throws(() => transition(repeat, battle.events[64]), /occupied/i)
  assert.equal(repeat.units[lead].hex, 'C3921')
  assert.equal(repeat.units[lead].cp, 7)
})

test('Battle example — reserve exception, no Axis patrol and shared expenditure through the handover', () => {
  const beforeRelease = at(62)
  assert.equal(beforeRelease.registers.movement.eligible.includes(reserve), false)
  const noRelease = transition(beforeRelease, battle.events[63])
  assert.equal(noRelease.units[reserve].reserve, 2)
  assert.throws(() => transition(noRelease, battle.events[67]))

  const phases: string[] = []
  const { state, record } = replay(battle, s => phases.push(s.phase))
  assert.deepEqual(record, battle)
  assert.equal(phases.includes('patrol'), false)
  assert.deepEqual([state.turn, state.stage, state.phasing, state.phase], [1, 1, 'cw', 'reserve'])
  assert.deepEqual([state.units[lead].hex, state.units[lead].cp, state.units[lead].cohesion], ['C3922', 9, 2])
  assert.deepEqual([state.units[reserve].hex, state.units[reserve].cp], ['C3921', 6])
  assert.deepEqual([state.units[guard].cp, state.units[screen].cp], [5, 6])

  let s = state
  for (let i = 0; i < 50 && s.stage === 1; i++) s = transition(s, controls(s)[0])
  assert.deepEqual([s.turn, s.stage, s.phase], [1, 2, 'declaration'])
  assert.ok(Object.values(s.units).every(u => u.cp === 0 && u.released === 0))
  assert.deepEqual([s.units[lead].toe, s.units[lead].stock.ammo, s.units[lead].cohesion], [7, 2, 2])
})
