import assert from 'node:assert/strict'
import test from 'node:test'
import { createMatch, isLand, playableScenarios, playBots, replay, scriptedBot, sides } from '../src/index.ts'
import { objectives } from '../src/strategy/goals.ts'
import { fieldBot, maneuverBot, supplyBot } from '../src/strategy/index.ts'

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

test('field bot | stage supplied columns, cover the road and fight for the D/E boundary', () => {
  const m = playBots({ scenario: 'last-chance', mode: 'full', seed: 1979 }, { axis: fieldBot(), cw: scriptedBot() })
  const log = m.log(), axis = log.actions.filter(a => a.actor === 'axis')
  const deliveries = new Set(axis.filter(a => a.name === 'setup.load').map(a => a.data.truck))
  const posts = axis.filter(a => a.name === 'transport.assign')
  assert.ok(posts.length > 0)
  for (const { data } of posts) {
    assert.equal(data.duty, 'cargo')
    assert.ok(Array.isArray(data.trucks) && data.trucks.every(id => deliveries.has(id)))
  }
  const staging = axis.find(a => a.name === 'setup.supplies')?.data.changes
  assert.ok(Array.isArray(staging) && staging.length && staging.every(c =>
    c && typeof c === 'object' && !Array.isArray(c) && typeof c.hex === 'string' && c.hex[0] === 'D'))
  const columns = new Set<string>()
  for (const { stage, name, data } of axis) {
    if (stage !== 1 || name !== 'movement.move' || !Array.isArray(data.stack) || !data.stack.length) continue
    const to = Array.isArray(data.path) && data.path.at(-1)
    if (typeof to === 'string' && to[0] === 'E') columns.add(to)
  }
  assert.ok(columns.size >= 3)
  assert.ok(axis.some(a => a.name === 'combat.barragePlan'))
  assert.ok(axis.some(a => a.name === 'combat.force' && Array.isArray(a.data.assignments) && a.data.assignments.length > 1))
  assert.equal(m.result?.winner, 'axis')
  assert.deepEqual(replay(log).snapshot(), m.snapshot())
})
