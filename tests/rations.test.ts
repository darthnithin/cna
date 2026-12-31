import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame } from '../src/engine.ts'
import { emptyStock, type Game, type Phase, type Side } from '../src/model.ts'
import { autoFeed } from '../src/play/prisoners.ts'
import { rations as orders } from '../src/play/rations.ts'
import { ground } from '../src/setup/ground.ts'
import { act, advance, fixture } from '../src/testing.ts'
import { makeUnit, spend } from '../src/units.ts'
import {
  canWaterMove, destroyPipeline, isHalfRationed, raiderWater, rations,
  requireWater, supplied, unlimited, weeklyRations,
} from '../src/rules/rations.ts'

function group(key = 'a', opts: Record<string, unknown> = {}) {
  return makeUnit('axis', { id: key, kind: 'infantry', hex: 'B2101', toe: 3, cpa: 8, ...opts })
}

// Exercise the pack's close hooks independently of unrelated combat/convoy phases.
function close(s: Game, phase: Phase) {
  s.phase = phase
  rations.leave!(s)
}

function placeDump(s: Game, key = 'd', at = 'B2101', stores = 0, water = 0) {
  s.depots[key] = { id: key, kind: 'dump', side: 'axis', hex: at, stock: { ...emptyStock(), stores, water } }
}

test('§51.23 validates need before issuing half rations and limits voluntary CP use', () => {
  let s = fixture('stores', { units: { a: group(), b: group('b') } })
  placeDump(s, 'd', 'B2101', 24)
  assert.throws(() => act(s, 'rations.stores', 'axis', { unit: 'a', ration: 'half' }), /shortage/)
  assert.equal(s.depots.d.stock.stores, 24)
  s.depots.d.stock.stores = 18
  s = act(s, 'rations.stores', 'axis', { unit: 'a', ration: 'half' })
  assert.equal(s.depots.d.stock.stores, 12)
  assert.throws(() => act(s, 'rations.stores', 'axis', { unit: 'a' }), /Not due/)
  s = advance(s)
  assert.equal(s.depots.d.stock.stores, 0)
  assert.equal(s.registers.rations.units.b.stores, 'full')
  assert.equal(isHalfRationed(s, s.units.a), true)
  assert.throws(() => spend(s.units.a, 9), /CPA/)
  spend(s.units.a, 9, true)
  assert.equal(s.units.a.cohesion, -1)
  close(s, 'turnEnd')
  assert.equal(s.units.a.rationLimited, false)
})

test('§§51.11–17 guards draw remotely only after exhausting local stock, special rates are per unit', () => {
  let s = fixture('stores', { units: {
    a: group('a', { toe: 1 }), h: group('h', { kind: 'hq' }), e: group('e', { kind: 'engineer' }),
    t: group('t', { kind: 'truck' }),
  } })
  s.registers.prisoners.guards.a = { origin: null }
  placeDump(s, 'd', 'B2101', 2)
  placeDump(s, 'remote', 'B2102', 2)
  assert.throws(() => act(s, 'rations.stores', 'axis', { unit: 'a', source: 'remote' }), /local/)
  for (const key of ['h', 'e']) s = act(s, 'rations.stores', 'axis', { unit: key })
  s = act(s, 'rations.stores', 'axis', { unit: 'a', source: 'remote' })
  assert.equal(s.depots.remote.stock.stores, 0)
  assert.equal(s.depots.d.stock.stores, 0)
  assert.throws(() => act(s, 'rations.stores', 'axis', { unit: 't' }))
})

test('§51.21 a parent suffering two attached shortages takes only one DP, a distant assignment none', () => {
  const s = fixture('stores', { units: {
    a: group(), b: group('b'),
    h: group('h', { kind: 'hq', stacking: 2, stock: { stores: 1 } }),
    d: group('d', { kind: 'hq', stacking: 5, stock: { stores: 1 } }),
    x: group('x', { kind: 'hq', stacking: 2, hex: 'A2014', stock: { stores: 1 } }),
  } })
  s.registers.forces.attached = { a: 'h', b: 'h', h: 'd' }
  s.registers.forces.assigned = { a: 'x' }
  close(s, 'stores')
  assert.deepEqual(Object.values(s.units).map(u => u.cohesion), [-1, -1, -1, -1, 0])
  assert.equal(s.registers.rations.units.h.stores, 'full')
})

test('§52.6 R-060 late pasta restores prior cohesion, the CPA cap lasts to turn end', () => {
  let s = fixture('stores', { units: {
    a: group('a', { italian: true, cohesion: -10, stock: { stores: 12 } }),
    b: group('b', { italian: true, stacking: 0, stock: { stores: 12 } }),
    c: group('c', { italian: true, stock: { water: 3, stores: 12 } }),
  } })
  s = act(s, 'rations.stores', 'axis', { unit: 'a' })
  s = advance(s)
  assert.equal(s.units.a.noRest, true)
  assert.equal(s.units.a.cohesion, -26)
  assert.equal(s.units.b.rationLimited, false)
  assert.equal(s.units.c.stock.water, 2)
  close(s, 'stageEnd')
  assert.equal(s.units.a.rationLimited, true)
  s.phase = 'water'
  placeDump(s, 'd', 'B2101', 0, 2)
  s = act(s, 'rations.pasta', 'axis', { unit: 'a' })
  assert.equal(s.units.a.cohesion, -10)
  assert.equal(s.units.a.noRest, false)
  assert.equal(s.units.a.rationLimited, true)
  assert.throws(() => spend(s.units.a, 9), /CPA/)
  assert.equal(s.depots.d.stock.water, 1)
  assert.throws(() => act(s, 'rations.pasta', 'axis', { unit: 'a' }))
  close(s, 'turnEnd')
  assert.equal(s.units.a.rationLimited, false)
})

test('§§48, 52.52–53 R-030 early attrition applies before later water, once only', () => {
  const s = fixture('water', { units: { a: group() } })
  close(s, 'water')
  close(s, 'attrition')
  assert.equal(s.units.a.toe, 3)
  assert.equal(requireWater(s, s.units.a, 'defend'), 0.5)
  assert.throws(() => requireWater(s, s.units.a, 'attack'), /shortage/)
  assert.throws(() => spend(s.units.a, 9), /CPA/)
  close(s, 'stageEnd')
  s.stage = 2
  s.units.a.stock.water = 1
  close(s, 'attrition')
  assert.equal(s.units.a.toe, 2)
  close(s, 'water')
  assert.equal(s.units.a.toe, 2)
  assert.equal(s.registers.rations.units.a.stagesWithoutWater, 0)
  close(s, 'stageEnd')
  s.stage = 3
  s.units.a.stock.water = 2
  s.weather.B = 'hot'
  close(s, 'water')
  close(s, 'attrition')
  assert.equal(s.units.a.stock.water, 0)
  assert.equal(s.units.a.toe, 2)
  assert.equal(s.registers.rations.units.a.stagesWithoutWater, 0)
  assert.equal(requireWater(s, s.units.a, 'defend'), 1)
})

test('§51.22 R-052 each infantry unit rounds separately on the second and fourth missed weeks', () => {
  const s = fixture('stores', { units: {
    a: group('a', { toe: 16, stock: { water: 12 } }),
    b: group('b', { toe: 10, stock: { water: 12 } }),
    g: group('g', { kind: 'gun', toe: 100 }),
  } })
  for (let week = 1; week <= 4; week++) {
    close(s, 'stores')
    assert.equal(s.units.a.cohesion, -week)
    for (const stage of [1, 2, 3] as const) {
      s.stage = stage
      close(s, 'water')
      close(s, 'attrition')
      close(s, 'stageEnd')
    }
    assert.equal(s.units.a.toe, week < 4 ? 16 : 15)
    assert.equal(s.units.b.toe, 10)
    assert.equal(s.units.g.toe, 100)
    close(s, 'turnEnd')
    s.turn++
  }
  placeDump(s, 'd', 'B2101', 100)
  close(s, 'stores')
  assert.equal(s.registers.rations.units.a.weeksWithoutStores, 0)
})

test('§52.42 vehicles draw only on first use, once across both player turns', () => {
  const s = fixture('water', { units: {
    a: group('a', { kind: 'armor', cpa: 20 }), b: group('b', { kind: 'truck', cpa: 30 }),
  } })
  s.weather.B = 'hot'
  placeDump(s, 'd', 'B2101', 0, 6)
  close(s, 'water')
  assert.equal(s.depots.d.stock.water, 6)
  requireWater(s, s.units.a, 'move')
  assert.equal(s.depots.d.stock.water, 0)
  s.phasing = 'cw'
  assert.equal(requireWater(s, s.units.a, 'defend'), 1)
  assert.equal(requireWater(s, s.units.b, 'defend'), 0.5)
  assert.throws(() => requireWater(s, s.units.b, 'move'), /shortage/)
  assert.throws(() => requireWater(s, s.units.b, 'attack'), /shortage/)
  close(s, 'attrition')
  assert.equal(s.units.b.toe, 3)
})

test('§35.14 charges one weekly store and a stage’s water and fuel before SGSU repairs', () => {
  const s = fixture('stores', { units: { a: group('a', { kind: 'sgsu', cpa: 20, stock: { stores: 1, water: 2, fuel: 1 } }) } })
  close(s, 'stores')
  close(s, 'water')
  assert.equal(supplied(s, s.units.a), true)
  assert.deepEqual(s.units.a.stock, { fuel: 0, water: 1, stores: 0, ammo: 0 })
  close(s, 'stageEnd')
  s.stage = 2
  close(s, 'water')
  assert.equal(supplied(s, s.units.a), false)
})

test('§§52.13–15, 52.7 starred draw needs a second die, depletion on 1, rain refills only its section', () => {
  let s = fixture('setup', { units: { a: group() } })
  s = act(s, 'rations.source', 'axis', { hex: 'B2101', kind: 'bir' })
  placeDump(s)
  s.phase = 'water'
  const draw = { unit: 'a', roll: 4, depot: 'd' }
  assert.throws(() => act(s, 'rations.draw', 'axis', draw), /second die/)
  s = act(s, 'rations.draw', 'axis', { ...draw, depletion: 2 })
  assert.equal(s.units.a.cp, 0)
  assert.equal(s.depots.d.stock.water, 200)
  assert.throws(() => act(s, 'rations.draw', 'axis', { ...draw, depletion: 1 }), /R-020/)
  close(s, 'stageEnd')
  s.phase = 'water'
  s.stage = 2
  s = act(s, 'rations.draw', 'axis', { ...draw, depletion: 1, drink: ['a'] })
  assert.equal(s.depots.d.stock.water, 399)
  assert.equal(s.registers.rations.wells.B2101.secretTo, 'axis')
  assert.throws(() => act(s, 'rations.draw', 'axis', draw), /unusable/)
  s.units.other = makeUnit('cw', { id: 'other', kind: 'infantry', hex: 'B2101', cpa: 8, toe: 3 })
  s.phase = 'movement'
  s.phasing = 'cw'
  s = act(s, 'rations.draw', 'cw', { unit: 'other' })
  assert.equal(s.units.other.cp, 1)
  assert.equal(s.registers.rations.wells.B2101.secretTo, null)
  close(s, 'stageEnd')
  s.phase = 'organization'
  s.weather.A = 'rain'
  rations.enter!(s)
  assert.equal(s.registers.rations.wells.B2101.depleted, true)
  close(s, 'stageEnd')
  s.phase = 'organization'
  s.weather.B = 'rain'
  rations.enter!(s)
  assert.equal(s.registers.rations.wells.B2101.depleted, false)
})

test('§§52.16–17 failed poisoning locks the well, repeated sweetening respects CPA', () => {
  let s = fixture('setup', { units: { a: group('a', { cpa: 10 }) } })
  s = act(s, 'rations.source', 'axis', { hex: 'B2101', kind: 'village' })
  s.phase = 'movement'
  s = act(s, 'rations.poison', 'axis', { unit: 'a', roll: 2 })
  assert.throws(() => act(s, 'rations.poison', 'axis', { unit: 'a', roll: 1 }), /failed/)
  close(s, 'stageEnd')
  s.units.a.cp = 0
  s.phase = 'movement'
  s = act(s, 'rations.poison', 'axis', { unit: 'a', roll: 1 })
  s = act(s, 'rations.sweeten', 'axis', { unit: 'a', roll: 4 })
  assert.equal(s.units.a.cp, 6)
  assert.throws(() => act(s, 'rations.sweeten', 'axis', { unit: 'a', roll: 3 }), /remaining CP/)
  close(s, 'stageEnd')
  s.units.a.cp = 0
  s.phase = 'movement'
  s = act(s, 'rations.sweeten', 'axis', { unit: 'a', roll: 3 })
  assert.equal(s.registers.rations.wells.B2101.poisoned, false)
})

test('§52.2 connected pipeline charges work and hot water, completes next stage and breaks downstream', () => {
  let s = fixture('setup', { units: {
    a: group('a', { kind: 'engineer', hex: 'B2103', stock: { stores: 10, water: 10 } }),
  } })
  s = act(s, 'rations.source', 'axis', { hex: 'B2101', kind: 'city' })
  s = act(s, 'rations.pipe', 'axis', { hex: 'B2102', from: 'B2101' })
  s.phase = 'construction'
  s.weather.B = 'hot'
  const cmd = { unit: 'a', from: 'B2102', enemyZoc: false }
  assert.throws(() => act(s, 'rations.build', 'axis', { ...cmd, from: 'B2101' }), /adjacent/)
  s = act(s, 'rations.build', 'axis', cmd)
  assert.equal(s.units.a.work, 'construction')
  assert.equal(s.registers.rations.pipes.B2103, undefined)
  assert.deepEqual(s.units.a.stock, emptyStock())
  close(s, 'stageEnd')
  s.stage = 2
  close(s, 'constructionComplete')
  assert.equal(s.registers.rations.pipes.B2103, 'B2102')
  close(s, 'water')
  assert.equal(s.registers.rations.units.a.water, 'full')
  close(s, 'stageEnd')
  destroyPipeline(s, 'B2102')
  close(s, 'water')
  assert.equal(s.registers.rations.units.a.water, 'short')
})

test('§24 storms block starting a pipeline, a later interruption forfeits the supplies', () => {
  let s = fixture('setup', { units: {
    e: group('e', { kind: 'engineer', hex: 'C4808', stock: { stores: 10 } }),
  } })
  s.phase = 'construction'
  const cmd = { unit: 'e', from: 'C4807', enemyZoc: false }
  s.weather.C = 'sand'
  assert.throws(() => act(s, 'rations.build', 'axis', cmd), /Storm/)
  s.weather.C = 'hot'
  assert.throws(() => act(s, 'rations.build', 'axis', cmd), /water/)
  assert.equal(s.units.e.stock.stores, 10)
  s.weather.C = 'normal'
  s = act(s, 'rations.build', 'axis', cmd)
  spend(s.units.e, 2, true)
  close(s, 'stageEnd')
  close(s, 'constructionComplete')
  assert.equal(s.registers.rations.pipes.C4808, undefined)
  assert.equal(s.units.e.stock.stores, 0)
})

test('§§32.11, 52.3 abstract modes skip consumption, oases supply ordinary food and water only', () => {
  const bare = fixture('stores', { mode: 'land', air: false, logistics: false, units: { a: group() } })
  assert.throws(() => act(bare, 'rations.stores', 'axis', { unit: 'a' }))
  close(bare, 'stores')
  close(bare, 'water')
  assert.deepEqual(bare.registers.rations.units, {})
  let s = fixture('setup', { units: { a: group('a', { italian: true }) } })
  s = act(s, 'rations.source', 'axis', { hex: 'B2101', kind: 'oasis' })
  assert.throws(() => act(s, 'rations.pipe', 'axis', { hex: 'B2102', from: 'B2101' }))
  close(s, 'stores')
  close(s, 'water')
  assert.equal(s.registers.rations.units.a.stores, 'full')
  assert.equal(s.registers.rations.units.a.water, 'full')
  assert.equal(s.registers.rations.units.a.pastaMissing, false)
  assert.deepEqual(s.units.a.stock, emptyStock())
})

test('§52.7 water yields and depletion markers use exactly the starred second rolls', () => {
  const water = { village: [100, 150, 200, 300, 350, 500], bir: [50, 100, 150, 200, 300, 400] }
  for (const kind of ['village', 'bir'] as const) for (let roll = 1; roll <= 6; roll++) {
    let s = fixture('setup', { units: { a: group() } })
    placeDump(s)
    s = act(s, 'rations.source', 'axis', { hex: 'B2101', kind })
    s.phase = 'movement'
    const starred = roll >= (kind === 'village' ? 5 : 4)
    const draw = { unit: 'a', depot: 'd', roll }
    assert.throws(() => act(s, 'rations.draw', 'axis', { ...draw, ...(!starred && { depletion: 1 }) }))
    s = act(s, 'rations.draw', 'axis', { ...draw, ...(starred && { depletion: 1 }) })
    assert.equal(s.units.a.cp, 1)
    assert.equal(s.depots.d.stock.water, water[kind][roll - 1])
    assert.equal(s.registers.rations.wells.B2101.depleted, starred)
  }
})

test('§52.51 rejected moves roll back water charges, dry vehicles do not move', () => {
  let s = fixture('water', { units: { a: group('a', { kind: 'armor', cpa: 25, stock: { fuel: 12 } }) } })
  close(s, 'water')
  s.phase = 'movement'
  const move = { unit: 'a', path: [{ to: 'B2102' }] }
  assert.throws(() => act(s, 'movement.move', 'axis', move), /Water shortage/)
  assert.equal(s.registers.rations.units.a.water, 'idle')
  placeDump(s, 'd', 'B2101', 0, 3)
  assert.throws(() => act(s, 'movement.move', 'axis', { unit: 'a', path: [{ to: 'B2106' }] }))
  assert.equal(s.depots.d.stock.water, 3)
  s = act(s, 'movement.move', 'axis', move)
  assert.equal(s.depots.d.stock.water, 0)
  assert.equal(s.units.a.hex, 'B2102')
})

test('§§6.3, 52.13 trucks draw directly without a dump and respect capacity', () => {
  let s = fixture('setup', { units: { t: group('t', { kind: 'truck', cpa: 30, toe: 1 }) } })
  s = act(s, 'rations.source', 'axis', { hex: 'B2101', kind: 'oasis' })
  s.phase = 'water'
  s = act(s, 'rations.draw', 'axis', { unit: 't', truck: 't', amount: 80 })
  assert.equal(s.units.t.cp, 0)
  assert.equal(s.registers.transport.trucks.t.cargo.water, 80)
  s.phase = 'trucks'
  assert.throws(() => act(s, 'rations.draw', 'axis', { unit: 't', truck: 't', amount: 21 }), /capacity/)
  assert.equal(s.units.t.cp, 0)
  s = act(s, 'rations.draw', 'axis', { unit: 't', truck: 't', amount: 20 })
  assert.equal(s.units.t.cp, 1)
  assert.equal(s.registers.transport.trucks.t.cargo.water, 100)
})

test('§§48, 52.53 Last Chance plays through all three stages, including unreported shortages', () => {
  let s = createGame({ scenario: 'last-chance', mode: 'logistics' })
  s = act(s, 'unit.add', 'axis', { id: 'a', kind: 'infantry', hex: 'B2101', toe: 3, cpa: 8, stock: { stores: 12 } })
  const remaining: number[] = []
  for (let n = 0; n < 400 && s.phase !== 'finished'; n++) {
    if (s.phase === 'stageEnd') remaining.push(s.units.a.toe)
    s = advance(s)
  }
  assert.equal(s.phase, 'finished')
  assert.deepEqual(remaining, [3, 2, 1])
  assert.equal(s.units.a.stock.stores, 0)
})

test('§52.53 all six-stage water patterns, including shortages spanning turns', () => {
  for (let pattern = 0; pattern < 64; pattern++) {
    const s = fixture('water', { units: { a: group('a', { toe: 6 }) } })
    let expected = 6
    for (let i = 0; i < 6; i++) {
      s.stage = ([1, 2, 3] as const)[i % 3]
      s.units.a.stock.water = (pattern >> i) & 1
      // On odd indices attrition is first. An available but unissued point
      // cannot save a counter whose preceding stage was dry (R-030).
      if (i && !((pattern >> (i - 1)) & 1) && (i % 2 || !((pattern >> i) & 1))) expected--
      close(s, i % 2 ? 'attrition' : 'water')
      close(s, i % 2 ? 'water' : 'attrition')
      assert.equal(s.units.a.toe, expected, 'water bit pattern ' + pattern + ' at stage ' + (i + 1))
      close(s, 'stageEnd')
      if (s.stage === 3) {
        close(s, 'turnEnd')
        s.turn++
      }
    }
  }
})

function world(phase: Phase, seed = 1): Game {
  return fixture(phase, { world: { seed, draws: 0, control: {} } })
}

function choose(s: Game, name: string, data: unknown, side: Side = 'axis') {
  const action = orders.plays.find(p => p.name === 'rations.' + name)
  assert.ok(action)
  const next = structuredClone(s)
  action.run(next, side, data)
  return next
}

test('§§51.12, 51.17 automatic guards eat after prisoners, even when the side already confirmed', () => {
  const s = act(createGame({ scenario: 'tobruk' }), 'prisoners.benghazi', 'cw', { guard: 'G' })
  s.phase = 'stores'
  s.world = { seed: 42, draws: 0, control: {} }
  for (const [id, at, stores] of [['local', 'A4827', 1], ['near', 'A4826', 2], ['far', 'B5504', 3]] as const) {
    placeDump(s, id, at, stores)
    s.depots[id].side = 'cw'
  }
  s.confirmed = ['cw']
  autoFeed(s)
  assert.equal(s.depots.local.stock.stores, 0)
  assert.equal(s.depots.near.stock.stores, 1)
  orders.auto!(s)
  assert.equal(s.depots.near.stock.stores, 0)
  assert.equal(s.depots.far.stock.stores, 2)
  assert.equal(s.registers.rations.units.G.stores, 'full')
  orders.auto!(s)
  close(s, 'stores')
  assert.equal(s.depots.far.stock.stores, 2)
})

test('§51.17 guard remote orders cannot skip a nearer stocked dump or take stores from the enemy', () => {
  const s = world('stores')
  s.units.g = group('g', { toe: 1 })
  s.registers.prisoners.guards.g = { origin: null }
  placeDump(s, 'far', 'B2103', 2)
  placeDump(s, 'near', 'B2102', 2)
  placeDump(s, 'other', 'B2001', 2)
  s.depots.other.side = 'cw'
  for (const source of ['far', 'other']) assert.throws(() => choose(s, 'stores', { unit: 'g', source }), /nearest/)
  const after = choose(s, 'stores', { unit: 'g', source: 'near' })
  assert.equal(after.depots.near.stock.stores, 0)
  assert.equal(after.depots.far.stock.stores, 2)
})

test('§§51, 52 R-062 units draw locally in priority order and late deliveries do not reverse attrition', () => {
  const s = world('stores')
  s.units.a = group()
  s.units.e = group('e', { kind: 'engineer' })
  placeDump(s, 'local', 'B2101', 7)
  placeDump(s, 'other', 'B2102', 100, 100)
  orders.auto!(s)
  assert.equal(s.registers.rations.units.e.stores, 'full')
  assert.equal(s.registers.rations.units.a.stores, 'half')
  assert.equal(s.depots.local.stock.stores, 0)
  close(s, 'stores')
  for (const stage of [1, 2] as const) {
    s.stage = stage
    s.phase = 'water'
    orders.auto!(s)
    close(s, 'water')
    close(s, 'attrition')
    if (stage === 1) close(s, 'stageEnd')
  }
  assert.equal(s.units.a.toe, 2)
  assert.equal(s.depots.other.stock.water, 100)
  s.phase = 'distribution'
  s.depots.local.stock.water = 2
  orders.auto!(s)
  assert.equal(requireWater(s, s.units.a, 'attack'), 1)
  assert.equal(s.units.a.toe, 2)
  assert.equal(s.depots.local.stock.water, 0)
})

test('§52.7 authoritative well draws reject supplied dice and recover identical outcomes from a seed', () => {
  const s = world('water')
  s.units.a = group('a', { hex: 'C3419' })
  placeDump(s, 'dump', 'C3419')
  const intent = { unit: 'a', drink: ['a'], depot: 'dump' }
  assert.throws(() => choose(s, 'draw', { ...intent, roll: 6 }))
  assert.throws(() => choose(s, 'draw', { ...intent, depletion: 6 }))
  assert.throws(() => choose(s, 'draw', { ...intent, kind: 'oasis' }))
  assert.throws(() => choose(s, 'draw', { ...intent, amount: 1001 }), /capacity/)
  assert.equal(s.world!.draws, 0)
  const after = choose(s, 'draw', intent)
  assert.deepEqual(after, choose(s, 'draw', intent))
  assert.equal(after.world!.draws, 2)
  assert.equal(after.depots.dump.stock.water, 199)
  assert.equal(after.registers.rations.wells.C3419.depleted, true)
  assert.equal(after.registers.rations.wells.C3419.secretTo, 'axis')
  assert.equal(after.registers.rations.wells.C3419.drawnBy, 'axis')
  assert.equal(after.registers.rations.units.a.water, 'full')
  assert.throws(() => choose(after, 'draw', { unit: 'a', depot: 'dump' }), /unusable/)
  close(after, 'stageEnd')
  assert.equal(after.registers.rations.wells.C3419.drawnBy, undefined)
  assert.equal(orders.plays.some(p => ['rations.pipe', 'rations.source'].includes(p.name)), false)
})

test('§§52.42, 52.6 automatic well issue covers personnel, pasta and vehicle radiators once', () => {
  const s = world('stores', 2)
  s.units.a = group('a', { hex: 'C3419', italian: true, cohesion: -10, stock: { stores: 12 } })
  s.units.b = group('b', { hex: 'C3419', kind: 'gun', stock: { stores: 12 } })
  placeDump(s, 'd', 'C3419')
  orders.auto!(s)
  close(s, 'stores')
  assert.equal(s.units.a.cohesion, -26)
  s.phase = 'water'
  s.weather.C = 'hot'
  s.confirmed = ['axis']
  orders.auto!(s)
  orders.auto!(s)
  close(s, 'water')
  assert.equal(s.world!.draws, 2)
  assert.equal(s.units.a.cohesion, -10)
  assert.equal(s.units.a.rationLimited, true)
  assert.equal(s.registers.rations.units.a.water, 'full')
  assert.equal(s.registers.rations.units.b.water, 'full')
  assert.equal(s.depots.d.stock.water, 300 - 2 - 1 - 6)
  assert.equal(requireWater(s, s.units.b, 'move'), 1)
  assert.equal(s.depots.d.stock.water, 291)
  assert.throws(() => raiderWater(s, s.units.a, 'bir'), /R-020/)
})

test('§52.17 R-021 seeded poisoning and repeated sweetening belong to a single crew per stage', () => {
  let s = world('movement', 8)
  for (const id of ['a', 'b']) s.units[id] = group(id, { hex: 'C3419', cpa: 12 })
  assert.throws(() => choose(s, 'poison', { unit: 'a', roll: 1 }))
  s = choose(s, 'poison', { unit: 'a' })
  assert.equal(s.registers.rations.wells.C3419.poisoned, true)
  s = choose(s, 'sweeten', { unit: 'a' })
  assert.throws(() => choose(s, 'sweeten', { unit: 'b' }), /R-021/)
  s = choose(s, 'sweeten', { unit: 'a' })
  assert.equal(s.units.a.cp, 11)
  assert.equal(s.world!.draws, 3)
  assert.equal(s.registers.rations.wells.C3419.poisoned, false)
  close(s, 'stageEnd')
  assert.equal(s.registers.rations.wells.C3419.sweetener, undefined)
})

test('§52.16 an attempted poisoning cannot discover an opposing hidden salt marker by validation', () => {
  let s = world('movement', 8)
  s.units.a = group('a', { hex: 'C3419' })
  s = choose(s, 'poison', { unit: 'a' })
  s.units.a.hex = 'C3420'
  s.units.b = makeUnit('cw', { id: 'b', kind: 'infantry', cpa: 8, toe: 3, hex: 'C3419' })
  s.phasing = 'cw'
  s = choose(s, 'poison', { unit: 'b' }, 'cw')
  const w = s.registers.rations.wells.C3419
  assert.equal(s.units.b.cp, 1)
  assert.equal(w.secretTo, 'axis')
  assert.equal(w.failedBy, 'cw')
  close(s, 'stageEnd')
  assert.equal(w.failedBy, undefined)
})

test('§52.2 pipeline projects read adjacency, enemy presence and the constructor from the map', () => {
  let s = world('construction')
  s.units.e = group('e', { kind: 'engineer', hex: 'C4806', stock: { stores: 10 } })
  const build = { unit: 'e', from: 'C4807' }
  assert.throws(() => choose(s, 'build', { ...build, enemyZoc: false }))
  assert.throws(() => choose(s, 'build', { ...build, from: 'C4321' }), /adjacent/)
  s.units.enemy = makeUnit('cw', { id: 'enemy', hex: 'C4807', toe: 3, cpa: 8, kind: 'infantry' })
  assert.throws(() => choose(s, 'build', build), /Enemy/)
  s.units.enemy.hex = 'C4805'
  s.units.enemy.stacking = 2
  s.units.enemy.stock.ammo = 3
  s.registers.combat.profiles.enemy = {
    attack: 3, defense: 4, barrage: 0, antiArmor: 0, protection: 0, vulnerability: 0,
    parenthesized: false, parenthesizedAnti: false, halftrack: false, flak: false, heavyInfantry: false,
  }
  assert.throws(() => choose(s, 'build', build), /Enemy/)
  s.units.enemy.hex = 'C4607'
  s.units.over = group('over', { hex: 'C4806', stacking: 7 })
  assert.throws(() => choose(s, 'build', build), /stacking/)
  delete s.units.over
  s = choose(s, 'build', build)
  close(s, 'stageEnd')
  close(s, 'constructionComplete')
  assert.equal(unlimited(s, s.units.e), true)
  s.phase = 'movement'
  assert.throws(() => choose(s, 'cut', { unit: 'e' }), /enemy pipeline/)
  s.phasing = 'cw'
  s.units.e.hex = 'C4807'
  s.units.enemy.hex = 'C4806'
  s = choose(s, 'cut', { unit: 'enemy' }, 'cw')
  assert.equal(unlimited(s, s.units.enemy), false)
})

test('§§52.22, 62.5, 63.73 R-061/R-166 eastern rail and pipeline follow live links across map sections', () => {
  const crusader = createGame({ scenario: 'crusader', mode: 'logistics' })
  crusader.world = { seed: 42, draws: 0, control: {} }
  ground(crusader)
  assert.equal(unlimited(crusader, { side: 'cw', hex: 'C3029' }), true)
  assert.equal(unlimited(crusader, { side: 'axis', hex: 'C3430' }), false)
  destroyPipeline(crusader, 'C3229')
  assert.equal(unlimited(crusader, { side: 'cw', hex: 'C3029' }), false)
  assert.equal(unlimited(crusader, { side: 'cw', hex: 'C3330' }), true)
  destroyPipeline(crusader, 'E3001')
  assert.equal(unlimited(crusader, { side: 'cw', hex: 'C3330' }), false)
  assert.equal(unlimited(crusader, { side: 'cw', hex: 'E3002' }), true)

  const late = createGame({ scenario: 'last-chance', mode: 'logistics' })
  late.world = { seed: 42, draws: 0, control: {} }
  ground(late)
  const rail = (side: Side, hex: string) => unlimited(late, { side, hex })
  assert.equal(rail('axis', 'C3430'), true)
  assert.equal(rail('cw', 'C3430'), false)
  assert.equal(rail('axis', 'E3002'), false)
  assert.equal(rail('cw', 'E3002'), true)
  for (const hex of ['E3001', 'E3101', 'D3133']) late.registers.engineering.sites[hex].rail = 'built'
  assert.equal(rail('axis', 'E3002'), true)
  assert.equal(rail('cw', 'C3430'), true)
  late.registers.engineering.sites.C4707.rail = 'destroyed'
  assert.equal(rail('axis', 'C3430'), false)
  assert.equal(rail('cw', 'C3430'), true)
})

test('§§52.51, 64.73 R-022 forecasts and move queries never charge stocks or mutate records', () => {
  const s = world('water')
  s.units.g = group('g', { kind: 'gun', italian: true, cpa: 12 })
  orders.auto!(s)
  close(s, 'water')
  const before = structuredClone(s)
  assert.equal(canWaterMove(s, s.units.g), false)
  assert.deepEqual(weeklyRations(s, s.units.g), { stores: 12, water: 10 })
  assert.deepEqual(s, before)
  placeDump(s, 'd', 'B2101', 12, 3)
  assert.equal(canWaterMove(s, s.units.g), true)
  assert.equal(s.depots.d.stock.water, 3)
  requireWater(s, s.units.g, 'move')
  assert.equal(s.depots.d.stock.water, 0)
  assert.equal(canWaterMove(s, s.units.g), true)
})
