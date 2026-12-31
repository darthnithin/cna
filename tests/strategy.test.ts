import assert from 'node:assert/strict'
import test from 'node:test'
import { createMatch, isLand, playableScenarios, playBots, replay, scriptedBot, sides } from '../src/index.ts'
import { objectives } from '../src/strategy/goals.ts'
import { maneuverBot, supplyBot } from '../src/strategy/index.ts'

test('planning objectives exist on dry land for both commands in every scenario', () => {
  for (const scenario of playableScenarios) for (const side of sides) {
    const goals = objectives(scenario, side)
    assert.ok(goals.length && goals.every(g => isLand(g.hex) && g.weight > 0), scenario)
    assert.equal(new Set(goals.map(g => g.hex)).size, goals.length)
    if (scenario === 'last-chance') assert.ok(goals.every(g => g.hex[0] === (side === 'axis' ? 'E' : 'D')))
  }
})

test('maneuver bot | take two Brevity objectives with the CW, protect the garrisons with the Axis', () => {
  const config = { scenario: 'brevity', seed: 1979 } as const
  const original = playBots(config)
  assert.equal(original.result!.points!.cw, 0)
  for (const side of sides) {
    const game = playBots(config, { axis: scriptedBot(), cw: scriptedBot(), [side]: maneuverBot() })
    assert.equal(game.result?.winner, side)
    const actions = game.log().actions.filter(a => a.actor === side && a.name === 'movement.move')
    if (side === 'axis') assert.equal(actions.length, 0)
    else assert.ok(actions.some(a => Array.isArray(a.data.path) && a.data.path.length > 1))
    assert.deepEqual(replay(JSON.parse(JSON.stringify(game.log()))).snapshot(), game.snapshot())
  }
})

test('supply bot | assign loaded transport to the Long Retreat posts and leave them in place', () => {
  const m = createMatch({ scenario: 'long-retreat', mode: 'full', seed: 1979 })
  const players = { axis: supplyBot(), cw: scriptedBot() }
  const ports = { axis: m.port('axis'), cw: m.port('cw') }
  while (m.phase !== 'breakdown') {
    const actor = m.actor!
    assert.ok(actor && m.length < 260)
    m.submit({ actor, ...players[actor](ports[actor]) })
  }
  const v = ports.axis.view(['transport'])
  const loads = Object.entries(v.registers.transport.trucks)
  for (const { hex } of objectives(v.scenario, 'axis')) {
    assert.ok(loads.some(([id, t]) => t.host && t.duty === 'cargo' && v.units[t.host].hex === hex &&
      v.units[id].hex === hex && t.cargo.stores && t.cargo.ammo && t.cargo.fuel), hex)
  }
  assert.deepEqual(replay(m.log()).snapshot(), m.snapshot())
})
