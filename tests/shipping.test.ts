import test from 'node:test'
import assert from 'node:assert/strict'
import { createGame } from '../src/engine.ts'
import { configSchema, runAction, startGame } from '../src/gameplay.ts'
import { createMatch, replay } from '../src/match.ts'
import { modes, scenarios, type Game, type Mode, type ScenarioId, type Side, type Stage } from '../src/model.ts'
import { shipping as orders, shippingView } from '../src/play/shipping.ts'
import { ground } from '../src/setup/ground.ts'
import { act, advance, fixture } from '../src/testing.ts'
import { makeUnit } from '../src/units.ts'
import { addTrucks } from '../src/rules/transport.ts'
import { addDepot } from '../src/rules/supply.ts'
import {
  abstractBombPoints, abstractGrant, capacityTons, convoyAA, convoyLocated, convoyReport, damagePort,
  locateConvoy, portInfo, shipping, shippingLevel, strikeConvoy, truckRate, usePort,
} from '../src/rules/shipping.ts'

const plan = (s: Game, turn: number, loads: unknown[]) => act(s, 'shipping.plan', 'axis', { turn, loads })
const roll = (s: Game, turn: number, die = 4) => act(s, 'shipping.capacity', 'axis', { turn, roll: die })
const locate = (s: Game, turn: number, lane = 2) => {
  s.phase = 'convoyRecon'
  s.turn = turn
  assert.equal(locateConvoy(s, lane), true)
}
function arrive(s: Game, turn: number, stage: Stage) {
  Object.assign(s, { phase: 'arrivals', turn, stage })
  shipping.enter!(s)
}
function endStage(s: Game) {
  s.phase = 'stageEnd'
  shipping.leave!(s)
}
function lot(s: Game, key: string, kind: 'tank' | 'truck' | 'infantry', quantity: number, stage: Stage = 1) {
  const pool = 'pool-' + key
  const model = kind === 'truck' ? 'medium' : key
  s = act(s, 'forces.pool', 'axis', { id: pool, kind, model, total: 50, limit: 50, tons: 30 })
  return act(s, 'forces.plan', 'axis', { pool, id: key, quantity, turn: 4, stage })
}

test('§56.21 plans next week by the receiving month, one binding roll with the ceiling in §56.5', () => {
  assert.equal(shippingLevel(54), 'D')
  assert.equal(shippingLevel(55), 'E')
  assert.equal(capacityTons('E', 4), 21000)
  assert.equal(capacityTons('B', 1), 9000)
  assert.equal(capacityTons('G', 6), 50000)
  for (let turn = 1; turn <= 110; turn++) assert.match(shippingLevel(turn)!, /^[A-G]$/)
  assert.equal(shippingLevel(111), undefined)
  const s = fixture('convoySchedule', { turn: 54 })
  assert.throws(() => roll(s, 54))
  assert.throws(() => roll(s, 56))
  assert.throws(() => roll(s, 55, 0))
  const t = roll(s, 55)
  assert.throws(() => roll(t, 55, 6))
  assert.deepEqual(t.registers.shipping.capacities, [{ turn: 55, level: 'E', tons: 21000 }])
  assert.throws(() => roll(fixture('convoySchedule', { turn: 110 }), 111))
  assert.equal(act(fixture('convoySchedule', { turn: 110 }), 'shipping.capacity', 'axis',
    { turn: 111, roll: 1, january1943: 'A' }).registers.shipping.capacities[0].tons, 7000)
})

function initialized(scenario: ScenarioId, mode: Mode = 'full') {
  const s = createGame({ scenario, mode })
  s.world = { seed: 42, draws: 0, control: {} }
  ground(s)
  orders.enter!(s)
  return s
}
function choose(s: Game, actor: Side, name: string, data: unknown) {
  const choice = orders.plays.find(p => p.name === name)!
  assert.ok(choice && choice.phases.includes(s.phase) && (choice.role === actor || choice.role === 'both'))
  assert.ok(!choice.available || choice.available(s, actor))
  choice.run(s, actor, data)
}

test('E-051, E-052 and R-097 seed all printed starts without a referee and never reroll', () => {
  const starts: Record<typeof scenarios[number], number[]> = {
    'last-chance': [102], 'long-retreat': [102], campaign: [1, 2], italian: [1, 2], graziani: [1, 2],
    tobruk: [27, 28], fox: [27, 28], crusader: [57, 58],
  }
  for (const scenario of scenarios) for (const mode of modes) {
    const s = initialized(scenario, mode)
    const draws = s.world!.draws
    const prior = structuredClone(s.registers.shipping)
    orders.enter!(s)
    assert.equal(s.world!.draws, draws)
    assert.deepEqual(s.registers.shipping, prior)
    orders.auto!(s)
    const book = s.registers.shipping
    assert.deepEqual(book.capacities.map(c => c.turn), s.logistics ? starts[scenario] : [])
    if (s.logistics) {
      assert.deepEqual([...new Set(book.convoys.map(c => c.turn))], starts[scenario])
      assert.ok(book.convoys.every(c => c.loads.length && c.loads.every(d => d.stage > 0)))
    } else {
      assert.ok(book.convoys.every(c => c.turn !== s.turn))
      if (scenario === 'last-chance') assert.deepEqual(book.grants, [])
    }
    if (s.turn === 1) {
      assert.ok(book.convoys.filter(c => c.turn === 1).every(c => c.sailed && c.loads[0].stage === 1))
      assert.ok(book.convoys.every(c => [2, 3, 6].includes(c.lane)))
    }
    arrive(s, s.turn, s.stage)
    if (s.logistics && s.turn !== 26) assert.ok(book.imported.fuel > 0 && book.imported.stores > 0)
  }
})

test('§56.2 commander chooses route and cargo. The stream, map, capacity and manifests stay authoritative', () => {
  const s = initialized('last-chance')
  const data = { turn: 102, lane: 2, cargo: 'fuel' }
  for (const name of ['roll', 'tons', 'control', 'side', 'strike', 'division']) {
    assert.throws(() => choose(s, 'axis', 'shipping.route', { ...data, [name]: 5 }))
  }
  assert.throws(() => choose(s, 'axis', 'shipping.plan', { turn: 102, loads: [{ lane: 1, stage: 1, stores: 1 }] }))
  assert.throws(() => choose(s, 'axis', 'shipping.route', { ...data, lane: 1 }))
  const cap = s.registers.shipping.capacities[0].tons
  choose(s, 'axis', 'shipping.route', data)
  orders.auto!(s)
  assert.equal(s.registers.shipping.convoys.length, 1)
  assert.equal(s.registers.shipping.convoys[0].loads[0].fuel, cap * 8)
  assert.equal(shippingView(s, 'cw').convoys.length, 0)
  assert.deepEqual(shippingView(s, 'cw').capacities, [])
  const own = shippingView(s, 'axis')
  own.capacities[0].tons = 1
  assert.equal(s.registers.shipping.capacities[0].tons, cap)
  assert.throws(() => choose(s, 'axis', 'shipping.route', data))
  arrive(s, 102, 1)
  assert.equal(s.registers.shipping.imported.fuel, cap * 8)
  assert.equal(portInfo(s, 'tripoli').used, cap)
})

test('§§20.64, 56.15, R-144 rejection restores a tentative booking and its private production record', () => {
  const m = createMatch({ scenario: 'tobruk', mode: 'full', seed: 42 })
  const axis = m.port('axis')
  assert.ok(axis.status().orders.includes('shipping.plan'))
  m.submit({ actor: 'axis', name: 'forces.plan', data: { pool: 'it:infantry', turn: 27, stage: 2, quantity: 5 } })
  const before = m.log()
  const lot = Object.values(m.snapshot().registers.forces.lots).find(l => l.side === 'axis' && l.pool === 'it:infantry')!
  const over = { name: 'shipping.plan', data: {
    turn: 27, loads: [{ lane: 2, stage: 2, replacements: [lot.id], stores: 100000 }],
  } }
  assert.equal(axis.validate(over).ok, false)
  assert.throws(() => m.submit({ actor: 'axis', ...over }))
  assert.deepEqual(m.log(), before)
  m.submit({ actor: 'axis', name: 'shipping.route', data: { turn: 27, lane: 2, cargo: 'stores' } })
  assert.equal(m.snapshot().registers.forces.lots[lot.id].state, 'aboard')
  assert.ok(axis.view().registers.shipping.convoys.length)
  assert.deepEqual(m.port('cw').view().registers.shipping.convoys, [])
  assert.equal(replay(m.log()).hash, m.hash)
})

test('R-032, R-126, R-144 derive the westernmost qualifying CW division and redact convoy losses', () => {
  const run = (positions: string[]) => {
    const s = initialized('last-chance', 'logistics')
    choose(s, 'axis', 'shipping.plan', { turn: 102, loads: [{ lane: 6, stage: 2, ammo: 100 }] })
    orders.auto!(s)
    for (const [i, place] of positions.entries()) {
      const name = 'division' + i
      s.units[name] = makeUnit('cw', { id: name, kind: 'infantry', hex: place, cpa: 10, toe: 10, stacking: 5 })
    }
    s.phase = 'convoySchedule'
    orders.enter!(s)
    const before = s.world!.draws
    orders.auto!(s)
    const draws = s.world!.draws - before
    const after = structuredClone(s.registers.shipping)
    orders.auto!(s)
    assert.deepEqual(s.registers.shipping, after)
    const view = shippingView(s, 'cw').convoys[0]
    assert.ok(view && !('loads' in view) && !('tons' in view))
    assert.equal(view.strike === null, !draws)
    return { draws, view, state: s.registers.shipping }
  }
  assert.equal(run(['B5925']).draws, 0)
  assert.equal(run(['B5925', 'E3613']).draws, 0)
  const hit = run(['A1816', 'B5925'])
  assert.equal(hit.draws, 2)
  assert.deepEqual(hit, run(['A1816', 'B5925']))
  assert.deepEqual(hit, run(['B5925', 'A1816']))
})

test('§56.15 actual control cancels a sailing. R-082 and R-151 distinguish wreck from blockage', () => {
  const s = initialized('graziani')
  choose(s, 'axis', 'shipping.plan', { turn: 2, loads: [{ lane: 6, stage: 1, stores: 100 }] })
  orders.auto!(s)
  assert.equal(portInfo(s, 'tobruk').sanGiorgio, true)
  arrive(s, 1, 1)
  s.world!.control.C4807 = 'cw'
  s.phase = 'stageEnd'
  s.units.eng = makeUnit('cw', { id: 'eng', kind: 'engineer', hex: 'C4807', cpa: 10, toe: 3 })
  orders.auto!(s)
  assert.equal(portInfo(s, 'tobruk').side, 'cw')
  assert.equal(portInfo(s, 'tobruk').sanGiorgio, false)
  assert.equal(portInfo(s, 'tobruk').efficiency, 2)
  assert.ok(!s.registers.shipping.convoys.some(c => c.lane === 6 && c.turn === 2))
  assert.equal(portInfo(initialized('tobruk'), 'tobruk').sanGiorgio, false)
})

test('R-093 and R-127 protect supply at low results, R-090 charges only the landed quarter', () => {
  for (const percent of [5, 10, 20, 25]) {
    const s = plan(roll(fixture('convoySchedule', { mode: 'logistics' }), 3), 3,
      [{ lane: 2, stage: 1, ammo: 1, stores: 13, fuel: 23 }])
    s.turn = 3
    s.phase = 'convoyAttack'
    strikeConvoy(s, 2, percent)
    arrive(s, 3, 1)
    const d = Object.values(s.depots)[0]
    assert.equal(d.stock.ammo, percent < 20 ? 1 : 0)
    assert.equal(d.stock.stores, percent < 20 ? 13 : 13 - Math.floor(percent * 13 / 100))
    assert.equal(d.stock.fuel, percent < 20 ? 5 : 4)
    assert.equal(s.registers.shipping.imported.fuel, d.stock.fuel)
  }
})

test('September errata §56.29 permits a precommitted permutation of the scenario months', () => {
  const s = createGame()
  const historical = 'BBBBBEFEDGCECDEACBBGFAFBDAGC'
  const variant = 'G' + historical.slice(1, 9) + 'B' + historical.slice(10)
  const set = (game: Game, levels: string) => act(game, 'shipping.sequence', 'axis', { levels })
  assert.throws(() => set(s, 'A'.repeat(28)), /counts/)
  assert.throws(() => set(s, [...historical].sort().join('')), /consecutive/)
  assert.throws(() => set(roll(s, 1), variant), /before any planning/)
  const t = set(s, variant)
  assert.throws(() => set(t, historical))
  assert.equal(roll(t, 1, 1).registers.shipping.capacities[0].tons, 35000)
  assert.equal(roll(s, 1, 1).registers.shipping.capacities[0].tons, 9000)
  assert.equal(set(createGame({ scenario: 'graziani' }), 'BB').registers.shipping.schedule, 'BB')
})

test('E-054 agreement protects prior rolls and rejects command payloads claiming a result', () => {
  const s = initialized('campaign')
  const initial = shippingView(s, 'axis').monthlyLevels
  const levels = initial.slice(0, 1) + 'G' + initial.slice(2, 9) + 'B' + initial.slice(10)
  const first = 'G' + initial.slice(1, 9) + 'B' + initial.slice(10)
  const before = structuredClone(s.registers.shipping.capacities)
  assert.throws(() => choose(s, 'axis', 'shipping.propose', { levels: first }), /already used/)
  choose(s, 'axis', 'shipping.propose', { levels })
  assert.equal(shippingView(s, 'cw').proposedLevels, levels)
  assert.equal(shippingView(s, 'axis').monthlyLevels, initial)
  const rejected = structuredClone(s)
  orders.auto!(rejected)
  assert.equal(shippingView(rejected, 'axis').monthlyLevels, initial)
  assert.equal(shippingView(rejected, 'cw').proposedLevels, null)
  s.confirmed.push('axis')
  assert.throws(() => choose(s, 'cw', 'shipping.accept', { levels }))
  choose(s, 'cw', 'shipping.accept', {})
  assert.equal(shippingView(s, 'cw').monthlyLevels, levels)
  assert.deepEqual(s.registers.shipping.capacities, before)
  s.confirmed = []
  orders.auto!(s)
  s.phase = 'convoySchedule'
  s.turn = 2
  orders.enter!(s)
  assert.equal(s.registers.shipping.capacities.find(c => c.turn === 3)?.level, 'G')
})

test('R-172 an abstract run can land through port damage, the Bizerta lock stays in force', () => {
  let s = fixture('convoySchedule', { mode: 'air' })
  s = act(s, 'shipping.grant', 'axis', { turn: 4, roll: 6 })
  s.turn = 3
  damagePort(s, 'benghazi', 3)
  const cargo = { regular: 3, stage: 1 }
  assert.throws(() => plan(s, 4, [{ ...cargo, lane: 1 }]))
  s = plan(s, 4, [{ ...cargo, lane: 3 }])
  arrive(s, 4, 1)
  assert.equal(portInfo(s, 'benghazi').efficiency, 0)
  assert.equal(Object.keys(s.depots).length, 3)
})

test('R-133 crew selection cannot forge a sweep die, and ownership follows the port hex', () => {
  const s = initialized('graziani', 'air')
  s.phase = 'construction'
  damagePort(s, 'tobruk', 2, true)
  const d = { port: 'tobruk', engineers: ['e'], task: 'sweep' }
  s.units.e = makeUnit('axis', { id: 'e', kind: 'engineer', hex: 'C4807', cpa: 10, toe: 3 })
  const before = s.world!.draws
  assert.throws(() => choose(s, 'axis', 'shipping.harbor', { ...d, rolls: [1, 1] }))
  assert.equal(before, s.world!.draws)
  choose(s, 'axis', 'shipping.harbor', d)
  assert.equal(before + 2, s.world!.draws)
  assert.equal(s.registers.shipping.projects.length, 1)
  s.world!.control.C4807 = 'cw'
  s.phase = 'movement'
  orders.auto!(s)
  assert.equal(s.registers.shipping.projects.length, 0)
  assert.equal(portInfo(s, 'tobruk').mines, 2)
})

test('§§41.65G, 56.25 the strategic crossing completes before the designated release stage', () => {
  let s = plan(roll(createGame(), 2), 2, [{ lane: 2, stage: 2, stores: 1200 }])
  for (let step = 0; step < 500 && !(s.turn === 2 && s.phase === 'arrivals' && s.stage === 2); step++) {
    if (s.phase === 'arrivals') assert.equal(s.registers.shipping.convoys[0].sailed, s.turn === 2)
    assert.deepEqual(s.depots, {})
    s = advance(s)
  }
  assert.equal(s.phase, 'arrivals')
  assert.equal(s.turn, 2)
  assert.equal(s.stage, 2)
  assert.equal(Object.values(s.depots)[0].stock.stores, 1200)
  assert.equal(portInfo(s, 'tripoli').used, 1200)
})

test('§56.12–27 lane, per-port and fleet ceilings are independent and transactional', () => {
  const empty = fixture('convoySchedule', { turn: 30 })
  const cargo = { lane: 4, stage: 1, ammo: 100 }
  assert.throws(() => plan(empty, 31, [cargo]))
  assert.throws(() => plan(roll(empty, 31), 31, [cargo]), /Greek/)
  const s = roll(fixture('convoySchedule', { turn: 31 }), 32, 1)
  assert.throws(() => plan(s, 32, [cargo, cargo]), /Combine/)
  assert.throws(() => plan(s, 32, [cargo, { lane: 3, stage: 1, stores: 2101 }]), /Port tonnage/)
  assert.throws(() => plan(s, 32, [cargo, { lane: 2, stage: 1, stores: 12601 }]), /total shipping/)
  assert.throws(() => plan(s, 32, [{ ...cargo, lane: 1 }]), /unavailable/)
  assert.throws(() => plan(s, 32, [{ ...cargo, water: 1 }]))
  assert.throws(() => plan(s, 32, [{ ...cargo, regular: 1 }]))
  assert.deepEqual(s.registers.shipping.convoys, [])
  const t = plan(s, 32, [cargo, { lane: 3, stage: 1, stores: 2100 }])
  assert.throws(() => plan(t, 32, [cargo]), /rerouted/)
  arrive(t, 32, 1)
  assert.equal(portInfo(t, 'benghazi').used, 2500)
  assert.equal(Object.keys(t.depots).length, 1)
  assert.deepEqual(Object.values(t.depots)[0].stock, { ammo: 100, stores: 2100, water: 0, fuel: 0 })
  assert.throws(() => usePort(t, 'benghazi', 1))
  endStage(t)
  assert.equal(portInfo(t, 'benghazi').used, 0)
})

test('§§55.3, 55.17 Bizerta requires an eligible double six, G overflow belongs only at Tripoli', () => {
  const locked = fixture('convoySchedule', { turn: 34 })
  assert.throws(() => act(locked, 'shipping.bizerta', 'axis', { dice: [6, 6] }))
  const failed = act({ ...locked, turn: 35 }, 'shipping.bizerta', 'axis', { dice: [6, 5] })
  assert.throws(() => act(failed, 'shipping.bizerta', 'axis', { dice: [6, 6] }))
  const open = act({ ...failed, turn: 36 }, 'shipping.bizerta', 'axis', { dice: [6, 6] })
  assert.equal(portInfo(open, 'bizerta').tons, 3333)
  assert.throws(() => act(open, 'shipping.bizerta', 'axis', { dice: [6, 6] }))
  const s = roll(open, 37, 6)
  assert.throws(() => plan(s, 37, [{ lane: 1, stage: 1, stores: 3334 }]))
  const t = plan(s, 37, [{ lane: 2, stage: 1, stores: 50000 }])
  arrive(t, 37, 1)
  assert.equal(Object.values(t.depots)[0].stock.stores, 50000)
})

test('§§60.37, 61.44, 62.47 allow only pre-game runs within playable stages', () => {
  const open = createGame()
  assert.throws(() => roll(open, 3))
  assert.equal(roll(roll(open, 1), 2).registers.shipping.capacities.length, 2)
  const fox = createGame({ scenario: 'fox' })
  assert.throws(() => roll(fox, 26))
  assert.equal(roll(roll(fox, 27), 28).registers.shipping.capacities.length, 2)
  const crusader = roll(createGame({ scenario: 'crusader' }), 57)
  assert.throws(() => plan(crusader, 57, [{ lane: 2, stage: 2, stores: 1 }]))
  const onTime = plan(crusader, 57, [{ lane: 2, stage: 3, stores: 1 }])
  arrive(onTime, 57, 3)
  assert.equal(Object.values(onTime.depots)[0].stock.stores, 1)
})

test('§§20.63–64, 55.3, 56.24 enforce replacement priority and port SP before loading', () => {
  let s = lot(fixture('convoySchedule'), 'rifles', 'infantry', 11)
  s = roll({ ...s, turn: 3 }, 4)
  const d = { lane: 2, stage: 1, replacements: ['rifles'] }
  assert.throws(() => plan(s, 4, [{ lane: 2, stage: 1, stores: 10 }]), /priority/)
  assert.throws(() => plan(s, 4, [{ ...d, lane: 3 }]), /capacity/)
  assert.throws(() => plan(s, 4, [{ ...d, stage: 2 }]))
  assert.equal(s.registers.forces.lots.rifles.state, 'planned')
  const ready = plan(s, 4, [d])
  assert.equal(ready.registers.forces.lots.rifles.state, 'aboard')
  arrive(ready, 4, 1)
  assert.equal(ready.registers.forces.lots.rifles.state, 'landed')
  assert.equal(portInfo(ready, 'tripoli').replacementSP, 2.2)
  assert.equal(portInfo(ready, 'tripoli').used, 0)
})

test('§§20.63, 61.44, 62.47 opening manifests reserve real production first and respect the requested stage', () => {
  for (const [scenario, turn, stage] of [['tobruk', 27, 2], ['crusader', 57, 3]] as const) {
    const s = startGame(configSchema.parse({ scenario, mode: 'full', seed: 42 }))
    runAction(s, { actor: 'axis', name: 'forces.plan', data: { pool: 'it:infantry', turn, stage, quantity: 5 } })
    const lot = Object.values(s.registers.forces.lots).find(l => l.side === 'axis' && l.pool === 'it:infantry')!
    assert.equal(lot.state, 'planned')
    orders.auto!(s)
    assert.equal(lot.state, 'aboard')
    const convoy = s.registers.shipping.convoys.find(c => c.turn === turn &&
      c.loads.some(d => d.stage === stage && d.replacements.includes(lot.id)))!
    const freight = convoy.loads.reduce((sum, d) => sum + 4 * d.ammo + d.fuel / 8 + d.stores, 0)
    assert.equal(convoy.tons, freight + 150)
    if (scenario === 'tobruk') {
      arrive(s, turn, 1)
      assert.equal(lot.state, 'aboard')
    }
    arrive(s, turn, stage)
    assert.equal(lot.state, 'landed')
    assert.equal(lot.hex, scenario === 'tobruk' ? 'Tripoli' : 'A4827')
    assert.equal(lot.quantity, 5)
  }
})

test('§§41.64–67, 42.53 keep recon reports limited, group like weapons before rounding, strike once', () => {
  let s = lot(lot(fixture('convoySchedule'), 'tank1', 'tank', 1), 'tank2', 'tank', 4)
  s = plan(roll({ ...s, turn: 3 }, 4), 4, [
    { lane: 2, stage: 1, fuel: 8000, ammo: 1, replacements: ['tank1', 'tank2'] },
    { lane: 2, stage: 2, ammo: 1, stores: 3000 },
  ])
  s.turn = 4
  s.phase = 'convoyBattle'
  assert.equal(convoyReport(s, 2), null)
  assert.equal(convoyAA(s, 2), 4)
  assert.throws(() => strikeConvoy(s, 2, 20))
  locate(s, 4)
  assert.equal(locateConvoy(s, 3), false)
  assert.ok(convoyLocated(s, 2))
  assert.deepEqual(convoyReport(s, 2), { size: 'small' })
  assert.throws(() => act(s, 'shipping.report', 'axis', { lane: 2, size: 'large' }))
  s = act(s, 'shipping.report', 'axis', { lane: 2, size: 'medium' })
  s.phase = 'convoyBattle'
  strikeConvoy(s, 2, 20)
  assert.throws(() => strikeConvoy(s, 2, 20))
  arrive(s, 4, 1)
  assert.equal(s.registers.forces.lots.tank1, undefined)
  assert.equal(s.registers.forces.lots.tank2.quantity, 4)
  assert.equal(Object.values(s.depots)[0].stock.stores, 0)
  endStage(s)
  arrive(s, 4, 2)
  assert.deepEqual(Object.values(s.depots)[0].stock, { fuel: 6400, ammo: 1, stores: 2400, water: 0 })
  assert.deepEqual(convoyReport(s, 2), { size: 'medium' })
  arrive(s, 4, 3)
  assert.equal(Object.values(s.depots)[0].stock.stores, 2400)
})

test('§56.15 losing the port cancels future runs without manufacturing a new shipment or losing the reserve', () => {
  let s = lot(fixture('convoySchedule'), 'g', 'infantry', 5)
  s = plan(roll({ ...s, turn: 3 }, 4), 4, [{ lane: 3, stage: 1, ammo: 20, replacements: ['g'] }])
  const t = act({ ...s, phase: 'movement' }, 'shipping.control', 'referee', { port: 'benghazi', side: 'cw' })
  assert.deepEqual(t.registers.shipping.convoys, [])
  assert.equal(t.registers.forces.pools['pool-g'].remaining, 50)
  assert.equal(t.registers.forces.lots.g, undefined)
  arrive(t, 4, 1)
  assert.deepEqual(t.depots, {})
})

test('§32.4 uses the planning month for Axis and the receiving month for CW, with §47 air depots', () => {
  let s = fixture('convoySchedule', { mode: 'air', turn: 27 })
  assert.deepEqual(abstractGrant(s, 'axis', 35, 1), { regular: 1, depots: 1 }) // May D, not June G
  assert.deepEqual(abstractGrant(s, 'cw', 30, 1), { regular: 1, depots: 1 })
  assert.deepEqual(abstractGrant(s, 'cw', 31, 1), { regular: 2, depots: 2 })
  assert.deepEqual(abstractGrant(s, 'cw', 83, 6), { regular: 7, depots: 3 })
  assert.throws(() => act(s, 'shipping.grant', 'cw', { turn: 30, roll: 5 }))
  assert.throws(() => act(s, 'shipping.grant', 'cw', { turn: 31, roll: 1, toAlexandria: 2 }))
  s = act(s, 'shipping.grant', 'cw', { turn: 31, roll: 6, toAlexandria: 2 })
  assert.throws(() => act(s, 'shipping.grant', 'cw', { turn: 31, roll: 6 }))
  arrive(s, 30, 3)
  assert.deepEqual(s.depots, {})
  arrive(s, 31, 1)
  assert.equal(Object.values(s.depots).filter(d => d.hex === 'E3613').length, 2)
  assert.equal(Object.values(s.depots).filter(d => d.kind === 'depot').length, 2)
  assert.equal(Object.keys(s.depots).length, 6)
  arrive(s, 31, 2)
  assert.equal(Object.keys(s.depots).length, 6)
})

test('§32.42 CW issues go to Cairo when Alexandria splits after the booking', () => {
  const s = initialized('graziani', 'air')
  assert.throws(() => choose(s, 'cw', 'shipping.alexandria', { turn: 3, units: 2 }))
  assert.throws(() => choose(s, 'cw', 'shipping.alexandria', { turn: 3, units: 1, control: 'cw' }))
  choose(s, 'cw', 'shipping.alexandria', { turn: 3, units: 1 })
  const split = structuredClone(s)
  split.world!.control.E3714 = 'axis'
  assert.equal(portInfo(split, 'alexandria').efficiency, 0)
  arrive(s, 3, 1)
  arrive(split, 3, 1)
  const countAlex = (state: Game) => Object.values(state.depots).filter(d => ['E3613', 'E3714'].includes(d.hex)).length
  assert.equal(countAlex(s), 1)
  assert.equal(countAlex(split), 0)
  assert.equal(Object.keys(split.depots).length, Object.keys(s.depots).length)
})

test('§47.62–65 bind simplified shipping to granted supply, preserve depots on 20%, and count motorization', () => {
  let s = lot(fixture('convoySchedule', { mode: 'air' }), 'mot', 'truck', 25)
  assert.throws(() => roll(s, 3))
  s = act(s, 'shipping.grant', 'axis', { turn: 4, roll: 6 })
  s.turn++
  const d = { lane: 2, stage: 1, regular: 3, depots: 3, replacements: ['mot'] }
  assert.throws(() => plan(s, 4, [d, { lane: 2, stage: 2, regular: 1 }]))
  assert.throws(() => plan(s, 4, [d, { lane: 3, stage: 2, regular: 1 }]))
  s = plan(s, 4, [d])
  locate(s, 4)
  const report = { supplies: 3, depots: 3, motorized: 25, tank: 0, gun: 0, infantry: 0, recce: 0 }
  assert.deepEqual(convoyReport(s, 2), report)
  s.phase = 'convoyBattle'
  strikeConvoy(s, 2, 20)
  arrive(s, 4, 1)
  assert.equal(s.units.mot.toe, 20)
  assert.equal(Object.values(s.depots).filter(d => d.kind === 'regular').length, 2)
  assert.equal(Object.values(s.depots).filter(d => d.kind === 'depot').length, 3)
  assert.deepEqual(convoyReport(s, 2), report)
})

test('§§32.63–66, 58.1, 58.3 abstract attacks ignore weather, apply port fuel deduction after bombing', () => {
  assert.equal(abstractBombPoints(1, 'A0218'), 121)
  assert.equal(abstractBombPoints(1, 'B2620'), 21)
  assert.equal(abstractBombPoints(1, 'C0202'), 0)
  let s = roll(fixture('convoySchedule', { mode: 'logistics' }), 3)
  s = plan(s, 3, [{ lane: 2, stage: 1, fuel: 400, ammo: 20 }])
  s.turn = 3
  s.phase = 'convoyAttack'
  s.weather.A = 'sand'
  s = act(s, 'shipping.bomb', 'cw', { lane: 2, division: 'A2018', dice: [6, 6] })
  assert.throws(() => act(s, 'shipping.bomb', 'cw', { lane: 2, division: 'A2018', dice: [6, 6] }))
  const pct = s.registers.shipping.convoys[0].strike!
  assert.ok(pct > 0)
  s = advance(s)
  assert.equal(s.phase, 'arrivals')
  assert.equal(Object.values(s.depots)[0].stock.fuel, 100 - pct)
  assert.equal(Object.values(s.depots)[0].stock.ammo, 20 - Math.ceil(20 * pct / 100))
})

test('§§32.44, 32.61–65 land-only grants provide regular counters with no air depots or tonnage roll', () => {
  let s = fixture('convoySchedule', { mode: 'land' })
  assert.throws(() => act(s, 'shipping.grant', 'axis', { turn: 3, roll: 6 }))
  s = act(s, 'shipping.grant', 'axis', { turn: 4, roll: 6 })
  s.turn++
  assert.throws(() => plan(s, 4, [{ lane: 3, stage: 1, depots: 1 }]))
  s = plan(s, 4, [{ lane: 3, stage: 1, regular: 3 }])
  s.turn++
  s.phase = 'convoyAttack'
  strikeConvoy(s, 3, 10)
  s = advance(s)
  assert.equal(Object.keys(s.depots).length, 3)
  assert.equal(Object.values(s.depots)[0].stock.ammo, 40)
})

test('§55.18 damaged ports delay excess cargo, then repair one level per bomb-free stage', () => {
  const s = plan(roll(fixture('convoySchedule'), 3), 3, [{ lane: 3, stage: 1, stores: 2500 }])
  damagePort(s, 'benghazi', 2)
  assert.equal(portInfo(s, 'benghazi').tons, 834)
  arrive(s, 3, 1)
  assert.equal(Object.values(s.depots)[0].stock.stores, 834)
  endStage(s)
  assert.equal(portInfo(s, 'benghazi').efficiency, 1)
  arrive(s, 3, 2)
  assert.equal(Object.values(s.depots)[0].stock.stores, 1668)
  endStage(s)
  assert.equal(portInfo(s, 'benghazi').efficiency, 2)
  arrive(s, 3, 3)
  assert.equal(Object.values(s.depots)[0].stock.stores, 2500)
})

test('§55.2 engineer work spends real stock, respects storms and clears only successful mine rolls', () => {
  let s = fixture('construction')
  assert.equal(portInfo(s, 'tobruk').efficiency, 2)
  assert.equal(portInfo(s, 'tobruk').sanGiorgio, true)
  s.units.e = makeUnit('axis', { id: 'e', kind: 'engineer', hex: 'C4807', cpa: 10, toe: 3 })
  addDepot(s, { id: 'd', hex: 'C4807', side: 'axis', kind: 'dump', stock: { ammo: 100, fuel: 0, stores: 50, water: 0 } })
  const clear = { port: 'tobruk', engineers: ['e'], task: 'clear' }
  s.weather.C = 'sand'
  assert.throws(() => act(s, 'shipping.harbor', 'axis', clear))
  s.weather.C = 'normal'
  s = act(s, 'shipping.harbor', 'axis', clear)
  assert.equal(portInfo(s, 'tobruk').efficiency, 2)
  assert.equal(s.depots.d.stock.ammo, 75)
  assert.equal(s.units.e.work, 'construction')
  assert.throws(() => act(s, 'shipping.harbor', 'axis', clear))
  damagePort(s, 'tobruk', 2, true)
  endStage(s)
  s.phase = 'constructionComplete'
  shipping.enter!(s)
  assert.equal(portInfo(s, 'tobruk').efficiency, 1)
  s.phase = 'construction'
  s.units.e.work = null
  const sweep = { ...clear, task: 'sweep', rolls: [1, 4] }
  assert.throws(() => act(s, 'shipping.harbor', 'axis', { ...sweep, rolls: [1] }))
  s = act(s, 'shipping.harbor', 'axis', sweep)
  endStage(s)
  s.phase = 'constructionComplete'
  shipping.enter!(s)
  assert.equal(portInfo(s, 'tobruk').mines, 1)
  assert.equal(portInfo(s, 'tobruk').efficiency, 2)
})

test('§§24.11–23, 55.26 a forced interruption wastes harbor supplies without completing work', () => {
  let s = fixture('construction')
  s.units.e = makeUnit('axis', { id: 'e', kind: 'engineer', hex: 'C4807', cpa: 10, toe: 3 })
  addDepot(s, { id: 'd', hex: 'C4807', side: 'axis', kind: 'dump', stock: { ammo: 100, fuel: 0, stores: 50, water: 10 } })
  s.weather.C = 'hot'
  const d = { port: 'tobruk', task: 'clear', engineers: ['e'] }
  s.units.e.pinned = true
  assert.throws(() => act(s, 'shipping.harbor', 'axis', d))
  s.units.e.pinned = false
  s = act(s, 'shipping.harbor', 'axis', d)
  assert.equal(s.depots.d.stock.water, 0)
  s.units.e.cp = 1
  endStage(s)
  s.phase = 'constructionComplete'
  shipping.enter!(s)
  assert.equal(portInfo(s, 'tobruk').efficiency, 2)
  assert.deepEqual(s.registers.shipping.projects, [])
  assert.equal(s.depots.d.stock.ammo, 75)
})

test('E-047, R-051 occupation after crossing transfers ashore cargo with captured conversion rates', () => {
  const s = initialized('last-chance')
  choose(s, 'axis', 'shipping.plan', { turn: 102, loads: [
    { lane: 3, stage: 2, stores: 11, ammo: 29, fuel: 40 },
  ] })
  orders.auto!(s)
  s.phase = 'convoyBattle'
  shipping.leave!(s)
  s.world!.control.A4827 = 'cw'
  s.phase = 'movement'
  orders.auto!(s)
  const supply = Object.values(s.depots).find(d => d.hex === 'A4827')!
  assert.equal(supply.side, 'cw')
  assert.deepEqual(supply.stock, { stores: 6, ammo: 10, fuel: 40, water: 0 })
  arrive(s, 102, 2)
  assert.deepEqual(s.registers.shipping.imported, { fuel: 0, stores: 0 })
  assert.equal(supply.stock.ammo, 10)
})

test('R-092 round the on-map fleet up and exclude trucks still overseas', () => {
  const s = fixture('transportLoss', { turn: 23, mode: 'logistics' })
  addTrucks(s, 'cw', 'small', 'D3714', 'medium', 1)
  addTrucks(s, 'cw', 'away', 'Malta', 'medium', 40)
  assert.throws(() => act(s, 'shipping.loss', 'cw', { priority: ['away'] }))
  const t = advance(s)
  assert.equal(t.units.small.status, 'eliminated')
  assert.equal(t.units.away.toe, 40)
})

test('§§32.57, 58.42 monthly truck losses allocated by side and type, preserve totals and prevent doubling', () => {
  assert.equal(truckRate(3, 'cw'), 6)
  assert.equal(truckRate(23, 'cw'), 10)
  assert.equal(truckRate(111, 'axis'), 4)
  let s = fixture('transportLoss', { turn: 23, mode: 'logistics' })
  addTrucks(s, 'cw', 'a', 'D3714', 'medium', 16)
  addTrucks(s, 'cw', 'b', 'D3714', 'medium', 30)
  addTrucks(s, 'cw', 'c', 'D3714', 'heavy', 54)
  addTrucks(s, 'axis', 'd', 'Tripoli', 'light', 100)
  s = act(s, 'shipping.loss', 'cw', { priority: ['b'] })
  assert.equal(s.units.a.toe, 16)
  assert.equal(s.units.b.toe, 25)
  assert.equal(s.units.c.toe, 49)
  assert.throws(() => act(s, 'shipping.loss', 'cw', { priority: ['a'] }))
  s = advance(s)
  assert.equal(s.units.b.toe, 25)
  assert.equal(s.units.d.toe, 99)
  assert.equal(s.phase, 'convoySchedule')
  const land = fixture('transportLoss', { turn: 23, mode: 'land' })
  addTrucks(land, 'cw', 'front', 'C4807', 'medium', 70)
  addTrucks(land, 'cw', 'rear', 'E3714', 'medium', 30)
  assert.throws(() => act(land, 'shipping.loss', 'cw', { priority: ['front'] }))
  const t = advance(land)
  assert.equal(t.units.front.toe, 70)
  assert.equal(t.units.rear.toe, 20)
})
