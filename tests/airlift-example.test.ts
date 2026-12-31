import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { breakdownChecks } from '../src/rules/breakdown.ts'
import {
  availableOrders, controls, replay, transition,
  type Event, type Game, type Phase,
} from '../src/internal.ts'

const input: unknown = JSON.parse(readFileSync(new URL('./fixtures/airlift.json', import.meta.url), 'utf8'))
const snapshots: Game[] = []
const { state, record } = replay(input, s => snapshots.push(s))

function at(stage: number, phase: Phase): Game {
  const s = snapshots.find(g => g.stage === stage && g.phase === phase)
  assert.ok(s, 'Missing ' + stage + ' / ' + phase)
  return s
}

function order(name: string): Event {
  const e = record.events.find(e => e.type === 'order' && e.name === name)
  assert.ok(e, 'Missing ' + name)
  return e
}

test('Airlift | loaded fuel leaves Burg immediately but cannot move Scout until distribution', () => {
  assert.deepEqual(record.options, { mode: 'full', scenario: 'last-chance', openingRoll: false })
  const departure = at(1, 'airAssignment')
  assert.equal(departure.depots.Base.stock.fuel, 93)
  assert.equal(at(1, 'airDeployment').depots.Base.stock.fuel, 85)
  const firstMove = at(1, 'movement')
  assert.equal(firstMove.phasing, 'cw')
  assert.equal(firstMove.registers.air.planes.H1.base, 'Burg')
  assert.equal(firstMove.registers.air.delivered[0]?.amount, 8)
  assert.equal(firstMove.depots.Strip.stock.fuel, 0)
  assert.throws(() => transition(firstMove, order('supply.refill')), /insufficient.*fuel/i)
  assert.throws(() => transition(firstMove, order('movement.move')), /insufficient.*fuel/i)
  assert.equal(firstMove.depots.Strip.stock.water, 19)
  const issue = at(2, 'distribution')
  assert.equal(issue.registers.air.delivered.length, 0)
  assert.equal(issue.depots.Strip.stock.fuel, 8)
  assert.throws(() => transition(issue, order('supply.refill')), /§36\.17/)
  assert.equal(at(2, 'movement').units.Scout.stock.fuel, 8)
})

test('Airlift | §59.36 blocks immediate service and weather changes both ledgers', () => {
  assert.equal(at(1, 'organization').weather.E, 'normal')
  assert.ok(!snapshots.some(g => g.stage === 1 && g.phase === 'airMaintenance'))
  const second = at(2, 'airAssignment')
  assert.equal(second.weather.E, 'hot')
  assert.equal(second.registers.air.planes.H1.fueled, false)
  assert.equal(second.registers.air.planes.H1.refitted, false)
  assert.throws(() => transition(second, order('air.assign')), /§37\.15/)
  const plane = state.registers.air.planes.H1
  assert.equal(plane.fueled && plane.refitted, true)
  assert.deepEqual(state.depots.Base.stock, { ammo: 0, fuel: 78, water: 16, stores: 6 })
  assert.deepEqual(state.depots.Strip.stock, { ammo: 0, fuel: 0, water: 17, stores: 4 })
  assert.equal(state.units.Scout.hex, 'E2519')
  assert.equal(state.units.Scout.cp, 2)
  assert.equal(state.units.Scout.stock.fuel, 7)
})

test('Airlift | R-125 regular reconnaissance has BAR 0 and heat shifts the wear column', () => {
  const events = record.events.slice()
  const index = events.findLastIndex(e => e.type === 'weather')
  events[index] = { type: 'weather', actor: 'axis', dice: [3, 5] }
  let g = replay({ ...record, events }).state
  assert.equal(g.weather.E, 'normal')
  assert.equal(g.depots.Base.stock.fuel, 82)
  assert.equal(g.depots.Strip.stock.water, 18)
  assert.equal(g.units.Scout.hex, 'E2519')
  assert.equal(g.phase, 'breakdown')
  assert.equal(breakdownChecks(g, 'cw')[0].column, 1)
  assert.equal(breakdownChecks(state, 'cw')[0].column, 2)
  g = transition(g, { type:'order', actor:'cw', name:'breakdown.check', data:{ unit:'Scout', dice:[1,1] } })
  for (const actor of ['axis', 'cw']) g = transition(g, { type: 'done', actor, phase: 'breakdown' })
  assert.equal(g.phase, 'position')
})

test('Airlift | the open check can roll two ways without changing the saved position', () => {
  assert.equal(state.turn, 102)
  assert.equal(state.stage, 2)
  assert.equal(state.phase, 'breakdown')
  assert.ok(availableOrders(state, 'cw').some(o => o.name === 'breakdown.check'))
  const sealed = transition(state, { type: 'done', actor: 'axis', phase: 'breakdown' })
  assert.throws(() => transition(sealed, { type: 'done', actor: 'cw', phase: 'breakdown' }), /§21\.24/)
  for (const roll of [1, 6]) {
    let g = transition(state, { type: 'order', actor: 'cw', name: 'breakdown.check',
      data: { unit: 'Scout', dice: [roll, roll] } })
    const markers = Object.values(g.registers.breakdown.markers)
    assert.equal(g.units.Scout.toe, roll === 1 ? 1 : 0)
    assert.equal(g.units.Scout.stock.fuel, roll === 1 ? 7 : 0)
    assert.equal(markers.length, roll === 1 ? 0 : 1)
    if (roll === 6) {
      assert.equal(markers[0].hex, 'E2519')
      assert.equal(markers[0].fuel, 7)
    }
    // Both continuations must reach scoring without fixture changes.
    for (let i = 0; i < 300 && g.phase !== 'victory'; i++) g = transition(g, controls(g)[0])
    assert.equal(g.phase, 'victory')
    g = transition(g, controls(g)[0])
    assert.equal(g.phase, 'finished')
    assert.equal(g.result?.rule, '63.91')
  }
  assert.equal(state.units.Scout.toe, 1)
  assert.equal(state.units.Scout.stock.fuel, 7)
  assert.deepEqual(state, replay(record).state)
})
