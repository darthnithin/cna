import test from 'node:test'
import assert from 'node:assert/strict'
import { createMatch, playBots, replay, type Match, type Side } from '../src/index.ts'
import { routeSteps } from '../src/world/board.ts'
import { cells, neighbors } from '../src/world/map.ts'
import { finalFacts } from '../src/world/victory.ts'
import { score } from '../src/victory.ts'

const start = () => createMatch({ scenario: 'brevity' })
const pass = (m: Match) => m.submit({ actor: m.actor!, name: 'pass' })
const place = (m: Match, unit: string, at: string, actor: Side = m.actor!) =>
  m.submit({ actor, name: 'brevity.place', data: { unit, at } })

test('Brevity is confined to map C and step G, with one arrival window and no other modules', () => {
  assert.throws(() => createMatch({ scenario: 'brevity', mode: 'logistics' }), /Land Game/)
  const m = start()
  const first = m.snapshot()
  assert.equal(first.mode, 'land')
  const edge = [...cells.values()].find(c => c.sheet === 'C' && c.terrain !== 'sea' &&
    neighbors(c.id).some(h => h[0] === 'D' && cells.get(h)?.terrain !== 'sea'))!
  const beyond = neighbors(edge.id).find(h => h[0] === 'D' && cells.get(h)?.terrain !== 'sea')!
  assert.ok(routeSteps({ ...first, scenario: 'tobruk' }, edge.id, beyond).length)
  assert.deepEqual(routeSteps(first, edge.id, beyond), [])
  assert.equal(m.actor, 'axis')
  assert.equal(Object.keys(first.units).length, 14)
  assert.equal(m.port('axis').view().unplaced!.length, 8)
  assert.deepEqual(m.port('cw').view().unplaced, ['unit:cw:2-3-aus-at'])
  assert.deepEqual(m.port('axis').status().orders, ['brevity.place'])
  const halves: [number, Side][] = []
  const arrivals = []
  while (m.actor) {
    assert.ok(m.length < 100)
    if (m.phase === 'movement') halves.push([m.snapshot().stage, m.actor])
    if (m.phase === 'arrivals') arrivals.push(m.actor)
    pass(m)
  }
  assert.deepEqual(halves, [[1,'cw'],[1,'axis'],[2,'cw'],[2,'axis']])
  assert.deepEqual(arrivals, ['axis'])
  assert.equal(m.snapshot().world!.draws, 0)
  assert.equal(m.snapshot().stage, 2)
  assert.deepEqual(m.result, { winner: 'axis', level: 'victory', rule: 'Brevity', points: { axis: 4, cw: 0 } })
  assert.deepEqual(replay(m.log()).snapshot(), m.snapshot())
})

test('Brevity deployment reserves the three mandatory posts and enforces the I/62 companion', () => {
  const m = start()
  const initial = m.hash
  for (const at of ['D3920','C3622','C3723','C9999']) assert.throws(() => place(m, 'unit:de:3-aufkl-bn', at))
  assert.throws(() => place(m, 'unit:it:i-62-bn', 'C3922'), /share/)
  assert.throws(() => place(m, 'unit:de:i-8-pz-bn', 'C3714'))
  assert.throws(() => place(m, 'unit:it:ii-62-bn', 'C4020'))
  assert.equal(m.hash, initial)
  for (const id of ['de:3-aufkl-bn','de:33-aufkl-bn','de:i-75-arty-bn','de:ii-5-pz-bn'])
    place(m, 'unit:' + id, 'C3721')
  place(m, 'unit:it:i-62-bn', 'C3721')
  assert.throws(() => place(m, 'unit:de:15-krad-bn', 'C3721'), /garrison/)
  place(m, 'unit:de:15-krad-bn', 'C3922')
  pass(m)
  assert.throws(() => place(m, 'unit:cw:2-3-aus-at', 'C3823'), /Allied group/)
  place(m, 'unit:cw:2-3-aus-at', 'C3824')
  pass(m)
  const s = m.snapshot()
  for (const at of ['C4321','C3922','C4021','C4020']) assert.ok(Object.values(s.units).some(u => u.hex === at))
  assert.equal(s.units['unit:cw:2-3-aus-at'].hex, 'C3824')
  assert.equal(s.units['unit:cw:2-rflbde'].motorized, false)
  assert.equal(s.units['unit:it:57th-artillery-regt'].toe, 9)
  assert.equal(s.units['unit:cw:4-rtr'].cpa, 15)
  assert.equal(s.units['unit:cw:2-rtr'].cpa, 30)
})

test('Brevity arrivals use the designated land column, both at minus eleven', () => {
  const m = start()
  while (m.phase !== 'arrivals' && m.length < 50) pass(m)
  const tank = 'unit:de:i-8-pz-bn', gun = 'unit:de:33-pzjg-bn'
  assert.equal(m.actor, 'axis')
  for (const at of ['C3614', 'C3715', 'C4714']) assert.throws(() => place(m, gun, at))
  place(m, tank, 'C3714')
  assert.throws(() => place(m, tank, 'C3814'))
  place(m, gun, 'C4614')
  pass(m)
  const s = m.snapshot()
  assert.equal(s.units[tank].cohesion, -11)
  assert.equal(s.units[gun].cohesion, -11)
  assert.equal(s.units[gun].hex, 'C4614')
  assert.deepEqual(replay(m.log()).snapshot(), s)
})

test('Brevity remembers each last occupying side when the hex is vacant', () => {
  const m = start()
  pass(m)
  pass(m)
  const s = m.snapshot()
  for (const u of Object.values(s.units)) u.status = 'eliminated'
  const targets = ['C4321','C4021','C4020','C3922']
  for (let n = 0; n <= 4; n++) {
    if (n) s.world!.control[targets[n - 1]] = 'cw'
    const result = score(s.scenario, finalFacts(s))
    assert.equal(result.level, ['victory','victory','marginal','tactical','decisive'][n])
    assert.equal(result.winner, n < 2 ? 'axis' : 'cw')
    assert.deepEqual(result.points, { axis: 4 - n, cw: n })
  }
})

test('Brevity plays through the standard bot and replay interfaces without supplying board facts', () => {
  const m = playBots({ scenario: 'brevity', seed: 1979 })
  const record = m.log()
  assert.ok(m.result)
  assert.ok(record.actions.some(e => e.name === 'combat.assault'))
  for (const actor of ['axis','cw']) assert.ok(record.actions.some(e => e.actor === actor && e.name === 'movement.move'))
  assert.deepEqual(m.snapshot().registers.breakdown.wear, {})
  assert.deepEqual(replay(JSON.parse(JSON.stringify(record))).snapshot(), m.snapshot())
  assert.throws(() => replay({ ...record, options: { ...record.options, dice: [6] } }))
})
