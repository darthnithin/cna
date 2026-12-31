import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyStock, modes, organization, type Game, type Mode, type Phase, type Side, type Unit } from '../src/model.ts'
import { blank, controls, createGame, replay, transition, type Event } from '../src/internal.ts'
import { createMatch, replay as replayMatch } from '../src/index.ts'
import { act, fixture } from '../src/testing.ts'
import { makeUnit, spend } from '../src/units.ts'
import { supply as playSupply } from '../src/play/supply.ts'
import { addCounter } from '../src/setup/oa.ts'
import {
  accessibleDepots, ammoCapacity, ammoCost, availableStock, canFuelMove, captureAt, deposit, draw, drawAt, drawCombatAmmo,
  dumpRoom, fuelCost, fuelMove, hasStock, isLoose, outOfAmmo, owesAmmo, siteAt, supply, supplyIndex, supplyProbe, tankCapacity, unlimitedBase,
} from '../src/rules/supply.ts'

const at = 'B3501'
const game = (mode: Mode = 'full', phase: Phase = 'setup') => fixture(phase, {
  mode, air: mode === 'air' || mode === 'full', logistics: mode === 'logistics' || mode === 'full',
})
function add(s: Game, id: string, data: object = {}, side: Side = 'axis') {
  return act(s, 'supply.add', side, { id, hex: at, kind: s.logistics ? 'dump' : 'regular', ...data })
}
function put(s: Game, data: object = {}, side: Side = 'axis'): Unit {
  const u = makeUnit(side, { id: 'T', kind: 'armor', hex: at, cpa: 20, toe: 2, fuelRate: 4, ...data })
  s.units[u.id] = u
  return u
}

function world(mode: Mode = 'full'): Game {
  const s = game(mode)
  s.world = { seed: 42, draws: 0, control: {} }
  return s
}
function choose(s: Game, name: string, data: unknown, actor: Side = 'axis'): Game {
  const next = structuredClone(s)
  const op = playSupply.plays.find(o => o.name === name)
  assert.ok(op && op.phases.includes(s.phase))
  op.run(next, actor, data)
  return next
}

test('§§14–15 gun and close-assault charges share local stores in order, or fail without a debit', () => {
  for (const source of [undefined, 'A']) {
    const s = add(world(), 'A', { stock: { ammo: 8 } })
    const u = put(s)
    u.stock.ammo = 1
    const separate = structuredClone(s)
    draw(separate, separate.units.T, 'ammo', 3, source)
    draw(separate, separate.units.T, 'ammo', 4, source)
    drawCombatAmmo(s, u, 3, 4, source)
    assert.deepEqual(s, separate)
    for (const [available, charge] of [[2, 3], [3, 4], [6, 4]]) {
      u.stock.ammo = source ? 20 : 1
      s.depots.A.stock.ammo = source ? available : available - 1
      const before = structuredClone(s)
      assert.throws(() => drawCombatAmmo(s, u, 3, 4, source), new RegExp('need ' + charge))
      assert.deepEqual(s, before)
    }
  }
})

test('§§32.16, 47.13 and R-119 — automatic supply follows actual map costs, ZOCs and combat escorts', () => {
  let s = add(world('land'), 'A', { stock: { ammo: 1, fuel: 1 } })
  s = add(s, 'B', { stock: { ammo: 1, fuel: 1 } })
  s = add(s, 'C', { hex: 'D3714' })
  const u = put(s, { hex: 'B3502', cpa: 7 })
  s.phase = 'movement'
  assert.throws(() => act(s, 'supply.trace', 'axis', { unit: 'T', source: 'C', cp: 1, clearRoute: true }))
  const before = structuredClone(s)
  assert.deepEqual(accessibleDepots(s, u).map(d => d.id), ['A', 'B'])
  assert.equal(availableStock(s, u, 'fuel'), 2)
  assert.equal(canFuelMove(s, u, 1), true)
  assert.equal(canFuelMove(s, u, 1, 0, 'A'), false)
  assert.equal(fuelCost(s, u, 1), 2)
  assert.equal(outOfAmmo(s, u), false)
  assert.deepEqual(s, before)
  u.cpa = 6
  assert.equal(canFuelMove(s, u, 1), false)
  u.cpa = 7
  put(s, { id: 'Cw', kind: 'infantry', hex: 'B3601', cpa: 10, toe: 5, stacking: 2 }, 'cw')
  s.registers.combat.profiles.Cw = {
    defense: 2, attack: 1, antiArmor: 0, vulnerability: 0, protection: 0, barrage: 0,
    parenthesized: false, parenthesizedAnti: false, halftrack: false, flak: false, heavyInfantry: false,
  }
  assert.equal(outOfAmmo(s, u), true)
  assert.throws(() => fuelMove(s, u, 1, 0))
  assert.equal(s.depots.A.stock.fuel, 1)
  put(s, { id: 'escort', kind: 'infantry', cpa: 10 })
  fuelMove(s, u, 1, 0)
  assert.equal(s.depots.A.stock.fuel + s.depots.B.stock.fuel, 0)
  assert.equal(s.depots.C.stock.fuel, 60)
})

test('§47.12 — a forward CW SGSU draws from Alexandria without entering a cost or source', () => {
  const s = world('air')
  const u = put(s, { kind: 'sgsu', hex: 'E3513', cpa: 25 }, 'cw')
  draw(s, u, 'fuel', 2)
  assert.equal(availableStock(s, u, 'ammo'), Number.MAX_SAFE_INTEGER)
  u.hex = 'B3501'
  assert.throws(() => draw(s, u, 'fuel', 2))
})

test('§60.44 — Mersa Matruh begins over capacity and can only reduce the overage', () => {
  const s = add(world(), 'm', { hex: 'D3714', scenarioException: true, stock: { stores: 4000 } }, 'cw')
  const d = s.depots.m
  assert.equal(siteAt(s, 'D3714'), 'village')
  assert.equal(dumpRoom(s, d, 'stores'), 0)
  deposit(s, d, 'water', 10)
  drawAt(s, 'cw', d.hex, 'stores', 500)
  assert.throws(() => deposit(s, d, 'stores', 1))
  drawAt(s, 'cw', d.hex, 'stores', 501)
  assert.equal(dumpRoom(s, d, 'stores'), 1)
  deposit(s, d, 'stores', 1)
  assert.equal(d.stock.stores, 3000)
})

test('R-043, R-121, R-129, R-194 — whole fuel blocks, shared company ammunition and unarmed HQs', () => {
  const s = world()
  const u = put(s, { cpa: 12, stacking: 0 })
  assert.equal(tankCapacity(s, u), 24)
  assert.equal(fuelCost(s, u, 12), 24)
  assert.equal(ammoCapacity(s, u), 4)
  const hq = put(s, { id: 'HQ', kind: 'hq', toe: 1 })
  assert.equal(owesAmmo(s, hq), false)
  assert.equal(outOfAmmo(s, hq), false)
  const t = world('land')
  t.phasing = 'cw'
  assert.equal(ammoCost(t, u, 'assault', 2), 1)
  assert.equal(ammoCost(t, u, 'assault', 2, false, true), 0)
  assert.equal(ammoCost(t, u, 'barrage', 2), 1)
  assert.equal(ammoCost(t, hq, 'assault', 1), 0)
})

test('§19.8, R-194 — mixed tank models and attached guns each contribute their own rates', () => {
  const s = world()
  s.turn = 102
  s.scenario = 'last-chance'
  const tanks = addCounter(s, 'unit:cw:1-rtr', at)
  assert.equal(tankCapacity(s, tanks), 4 * 4 * 7 + 5 * 7 * 4)
  assert.equal(fuelCost(s, tanks, 20), (4 * 4 + 5 * 7) * 4)
  assert.equal(ammoCapacity(s, tanks), 9 * 3)
  const battalion = addCounter(s, 'unit:cw:1-krrc', at)
  assert.equal(battalion.toe, 6)
  assert.equal(s.registers.forces.guns[battalion.id].quantity, 2)
  assert.equal(ammoCapacity(s, battalion), 6 + 2 * 3)
  assert.equal(fuelCost(s, battalion, 5), 2)
})

test('R-018, R-073 — construction uses the chart, and warehouse stock cannot be demolished or captured', () => {
  let s = add(world(), 'Warehouse', { hex: 'Tripoli', stock: { fuel: 20000 } })
  put(s, { hex: 'Tripoli' })
  const foe = put(s, { id: 'Foe', hex: 'Tripoli' }, 'cw')
  captureAt(s, foe, 'Tripoli')
  assert.equal(s.depots.Warehouse.side, 'axis')
  s.phase = 'movement'
  assert.throws(() => choose(s, 'supply.demolish', { unit: 'T', depot: 'Warehouse' }))
  s.phase = 'setup'
  s = add(add(s, 'A'), 'B', { hex: 'B3502' })
  s.units.T.hex = 'B3503'
  s.phase = 'construction'
  assert.throws(() => choose(s, 'supply.build', { unit: 'T', clearOfEnemyZoc: true }))
  s = choose(s, 'supply.build', { unit: 'T', dummy: true })
  assert.equal(s.units.T.cp, 2)
  assert.ok(Object.values(s.depots).some(d => d.hex === 'B3503' && d.kind === 'dummy'))
})

test('Agent choices never accept rule facts, die rolls, capacities or manually declared traces', () => {
  assert.ok(!playSupply.plays.some(p => ['supply.add', 'supply.trace'].includes(p.name)))
  let s = add(world(), 'S', { stock: { stores: 50, ammo: 10 } })
  put(s, { kind: 'infantry' })
  s.phase = 'distribution'
  const refill = { unit: 'T', resource: 'ammo', amount: 2 }
  assert.throws(() => choose(s, 'supply.refill', { ...refill, action: 'barrage' }))
  assert.throws(() => choose(s, 'supply.refill', { ...refill, amount: 3 }))
  s = choose(s, 'supply.refill', refill)
  assert.equal(s.depots.S.stock.ammo, 8)
  s.phase = 'movement'
  const demolition = { unit: 'T', depot: 'S', thirds: 2 }
  assert.throws(() => choose(s, 'supply.demolish', { ...demolition, die: 6 }))
  assert.throws(() => choose(s, 'supply.demolish', { ...demolition, distantEnemy: false }))
  const a = choose(s, 'supply.demolish', demolition)
  assert.equal(a.world?.draws, 1)
  assert.deepEqual(a, choose(s, 'supply.demolish', demolition))
  assert.throws(() => choose(a, 'supply.demolish', demolition))
})

test('§32.16 — a bulk probe agrees with exact debits even when no one source has enough', () => {
  let s = add(world('land'), 'A', { stock: { ammo: 2, fuel: 1 } })
  s = add(s, 'B', { hex: 'B3602', stock: { ammo: 1, fuel: 1 } })
  const u = put(s, { hex: 'B3502' })
  const probe = supplyProbe(s, u.side)
  assert.equal(probe.canFuelMove(u, 5), true)
  assert.equal(probe.canFuelMove(u, 25), false)
  assert.equal(probe.hasStock(u, 'ammo', 3), true)
  assert.equal(probe.hasStock(u, 'ammo', 4), false)
  fuelMove(s, u, 5, 0)
  assert.equal(s.depots.A.stock.fuel + s.depots.B.stock.fuel, 0)
})

test('§32.17 — an actual Last Chance commander spends the seeded dice once and replays identically', () => {
  const match = createMatch({ mode: 'land', scenario: 'last-chance', seed: 42 })
  for (let i = 0; i < 100 && match.phase !== 'movement'; ++i) match.submit({ actor: match.actor!, name: 'pass' })
  assert.equal(match.phase, 'movement')
  const before = match.snapshot()
  const actor = match.actor!
  const name = 'supply.scuttle'
  const counters = Object.values(before.depots).filter(d => d.side === actor)
  const at = counters.find(d => Object.values(before.units).some(u => u.hex === d.hex && u.side === actor)
    && match.validate({ actor, name, data: { hex: d.hex } }).ok)?.hex
  assert.ok(at)
  const digest = match.hash
  assert.equal(match.validate({ actor, name, data: { hex: at, rolls: {} } }).ok, false)
  assert.equal(match.hash, digest)
  match.submit({ actor, name, data: { hex: at } })
  assert.equal(match.snapshot().world!.draws - before.world!.draws, counters.filter(d => d.hex === at).length)
  assert.equal(replayMatch(match.log()).hash, match.hash)
})

test('§§32.15, 47, 54.13 — mode, site, quantities and identities constrain registration', () => {
  const s = game()
  assert.throws(() => add(s, 'D', { kind: 'regular' }))
  assert.throws(() => add(game('air'), 'D', { kind: 'dump' }))
  assert.throws(() => add(game('land'), 'D', { kind: 'depot' }))
  assert.throws(() => add(s, 'D', { stock: { fuel: -1 } }))
  assert.throws(() => add(s, 'D', { stock: { water: 1.1 } }))
  assert.throws(() => add(s, 'D', { hex: 'In Transit 1' }), /54.13/)
  assert.throws(() => add(s, 'constructor'))
  assert.throws(() => add(s, 'D', { kind: 'dummy', stock: { ammo: 1 } }))
  assert.throws(() => add(s, 'D', { stock: { ammo: 1501 } }))
  assert.throws(() => add(s, 'D', { site: 'village', stock: { fuel: 8001 } }))
  const v = add(s, 'D', { site: 'village', stock: { fuel: 8000 } })
  assert.equal(siteAt(v, at), 'village')
  assert.throws(() => add(v, 'D', { hex: 'B3502' }))
  assert.throws(() => add(v, 'E'))
  assert.equal(siteAt(s, 'E 1829'), 'city')
  assert.equal(siteAt(s, 'Tripolitania'), 'box')
  assert.deepEqual(s.depots, {})
})

test('§§32.14, 32.18, 47.82, 59.65 — stacking, dummy entitlement and setup exceptions', () => {
  let s = game('air')
  const dummy = { kind: 'dummy', hex: 'B3502' }
  assert.throws(() => add(s, 'dummy', dummy))
  for (const id of ['1', '2', '3']) s = add(s, id)
  s = add(s, 'dummy', dummy)
  assert.throws(() => add(s, 'dummy2', dummy))
  assert.throws(() => add(s, '4'))
  s = add(s, '4', { kind: 'depot' })
  assert.throws(() => add(s, '5', { kind: 'depot' }))
  s = add(s, '5', { scenarioException: true })
  assert.equal(s.depots['4'].stock.fuel, 180)
  s.phase = 'arrivals'
  assert.throws(() => add(s, '6', { scenarioException: true }))
})

test('§§32.15–16 and 59.66 — consume attached stocks first, enforce trace and remove spent units', () => {
  let s = add(game('land'), 'A', { stock: { fuel: 3, ammo: 0 } })
  put(s, { hex: 'B3502', stock: { fuel: 1 } })
  s.phase = 'movement'
  const trace = { unit: 'T', source: 'A', cp: 10, clearRoute: true }
  assert.throws(() => act(s, 'supply.trace', 'axis', { ...trace, cp: 10.5 }))
  assert.throws(() => act(s, 'supply.trace', 'axis', { ...trace, clearRoute: false }))
  assert.throws(() => act(s, 'supply.trace', 'cw', trace))
  s = act(s, 'supply.trace', 'axis', trace)
  const t = s.units.T
  assert.equal(availableStock(s, t, 'fuel'), 4)
  draw(s, t, 'fuel', 2, 'A')
  assert.equal(t.stock.fuel, 0)
  assert.equal(s.depots.A.stock.fuel, 2)
  t.hex = 'B3503'
  assert.throws(() => draw(s, t, 'fuel', 1))
  t.hex = at
  draw(s, t, 'fuel', 2)
  assert.equal(s.depots.A, undefined)
})

test('§47.12–14 — air depot feeds ground support only, then becomes a regular supply unit', () => {
  let s = add(game('air'), 'D', { kind: 'depot', stock: { fuel: 62 } })
  const fighter = put(s)
  const crew = put(s, { id: 'crew', kind: 'sgsu' })
  assert.throws(() => draw(s, fighter, 'fuel', 1, 'D'))
  draw(s, crew, 'fuel', 2)
  assert.equal(s.depots.D.kind, 'regular')
  draw(s, fighter, 'fuel', 2, 'D')
  assert.equal(s.depots.D.stock.fuel, 58)
  put(s, { id: 'West', kind: 'sgsu', hex: 'E3012' }, 'cw')
  s.phase = 'airMaintenance'
  const trace = { unit: 'West', source: 'Alexandria', cp: 15, clearRoute: true }
  assert.throws(() => act(s, 'supply.trace', 'cw', { ...trace, cp: 16 }))
  s = act(s, 'supply.trace', 'cw', trace)
  draw(s, s.units.West, 'fuel', 30)
})

test('§59.66B — consume initial motorization loads before personal and named supply stocks', () => {
  let s = add(game('land'), 'D')
  put(s, { stock: { fuel: 1 } })
  put(s, { id: 'V', kind: 'truck', cpa: 30, toe: 2, fuelRate: 1 })
  s = act(s, 'transport.profile', 'axis', {
    truck: 'V', type: 'medium', host: 'T', cargo: { fuel: 3, ammo: 1 },
  })
  s.phase = 'movement'
  const t = s.units.T
  const cargo = s.registers.transport.trucks.V.cargo
  fuelMove(s, t, 1, 0, 'D')
  assert.equal(cargo.fuel, 1)
  assert.equal(t.stock.fuel, 1)
  assert.equal(s.depots.D.stock.fuel, 60)
  draw(s, t, 'ammo', 2, 'D')
  assert.equal(cargo.ammo, 0)
  assert.equal(s.depots.D.stock.ammo, 39)
})

test('§32.15 — redistribution is atomic, local, capped and never drains a restricted depot', () => {
  let s = add(add(add(game('air'), 'A'), 'B', { stock: { fuel: 58 } }), 'D', { kind: 'depot' })
  s.phase = 'distribution'
  const data = { from: 'A', to: 'B', resource: 'fuel', amount: 2 }
  assert.throws(() => act(s, 'supply.transfer', 'axis', { ...data, amount: 3 }))
  assert.throws(() => act(s, 'supply.transfer', 'axis', { ...data, from: 'D' }))
  assert.throws(() => act(s, 'supply.transfer', 'axis', { ...data, to: 'D' }))
  assert.equal(s.depots.A.stock.fuel, 60)
  s.registers.transport.carried.A = 'air'
  assert.throws(() => act(s, 'supply.transfer', 'axis', data))
  s.registers.transport.carried.A = 'rail'
  assert.throws(() => act(s, 'supply.transfer', 'axis', data))
  delete s.registers.transport.carried.A
  s = act(s, 'supply.transfer', 'axis', data)
  assert.equal(s.depots.A.stock.fuel, 58)
  assert.equal(s.depots.B.stock.fuel, 60)
})

test('§§36.17, 59.52–53 — airfields take a real dump and require an emergency for land use', () => {
  const field = { id: 'Field', hex: at }
  const d = add(game(), 'D', { kind: 'dummy' })
  assert.throws(() => act(d, 'air.base', 'axis', field), /59.53/)
  let s = act(game(), 'air.base', 'axis', field)
  assert.throws(() => add(s, 'D', { kind: 'dummy' }), /59.53/)
  s = add(s, 'D', { stock: { fuel: 12 } })
  const u = put(s)
  const crew = put(s, { id: 'Crew', kind: 'sgsu' })
  s.phase = 'distribution'
  draw(s, crew, 'fuel', 4)
  assert.equal(availableStock(s, u, 'fuel'), 0)
  const refill = { unit: 'T', resource: 'fuel', amount: 3 }
  assert.throws(() => act(s, 'supply.refill', 'axis', refill), /36.17/)
  s = act(s, 'supply.emergency', 'axis', { depot: 'D', emergency: true })
  s = act(s, 'supply.refill', 'axis', refill)
  assert.equal(s.units.T.stock.fuel, 3)
  assert.equal(s.depots.D.stock.fuel, 5)
  s.phase = 'stageEnd'
  supply.leave!(s)
  assert.equal(availableStock(s, s.units.T, 'fuel'), 3)
})

test('§32.23 — pay first movement, not each repeat, and pay again at first overrun even in combat', () => {
  const s = add(game('land'), 'D')
  const u = put(s)
  fuelMove(s, u, 10, 0)
  spend(u, 10)
  fuelMove(s, u, 10, 0)
  spend(u, 10)
  assert.equal(s.depots.D.stock.fuel, 58)
  spend(u, 2)
  supply.afterOrder!(s, 'combat', {})
  assert.equal(s.depots.D.stock.fuel, 56)
  fuelMove(s, u, 4, 0)
  assert.equal(s.depots.D.stock.fuel, 56)
  s.phase = 'stageEnd'
  supply.leave!(s)
  u.cp = 0
  fuelMove(s, u, 21, 0)
  assert.equal(s.depots.D.stock.fuel, 52)
})

test('§32.24 — motorized and leg infantry, tank companies and camel reconnaissance pay distinct costs', () => {
  const s = add(game('land'), 'D')
  const company = put(s, { id: 'A', stacking: 0 })
  const foot = put(s, { id: 'B', kind: 'infantry', cpa: 8 })
  const trucked = put(s, { id: 'C', kind: 'infantry', motorized: true })
  const recce = put(s, { id: 'R', kind: 'recce' })
  s.registers.movement.profiles.R = { mobility: 'camel', flak: false }
  for (const u of [company, foot, trucked, recce]) fuelMove(s, u, 1, 0)
  assert.equal(s.depots.D.stock.fuel, 58)
})

test('§49.13–16 — whole five-CP blocks survive pauses, a new segment uses the new hex', () => {
  const s = add(game(), 'D', { stock: { fuel: 100 } })
  const u = put(s)
  fuelMove(s, u, 3, 0, 'D')
  assert.equal(s.depots.D.stock.fuel, 92)
  u.hex = 'B3502'
  fuelMove(s, u, 2, 3, 'D')
  fuelMove(s, u, 7, 5, 'D')
  assert.equal(s.depots.D.stock.fuel, 76)
  assert.throws(() => fuelMove(s, u, 1, 0, 'D'))
  assert.equal(s.depots.D.stock.fuel, 76)
})

test('§§49.14, 50.17 — filling tanks is capped but fuel used directly from dump can exceed capacity', () => {
  let s = add(game(), 'D', { stock: { fuel: 100, ammo: 10 } })
  put(s)
  s.phase = 'distribution'
  const data = { unit: 'T', resource: 'fuel', amount: 32 }
  assert.throws(() => act(s, 'supply.refill', 'axis', { ...data, amount: 33 }))
  s = act(s, 'supply.refill', 'axis', data)
  assert.equal(s.units.T.stock.fuel, 32)
  assert.throws(() => act(s, 'supply.refill', 'axis', { ...data, resource: 'ammo', amount: 5 }))
  fuelMove(s, s.units.T, 25, 0, 'D')
  assert.equal(s.depots.D.stock.fuel, 28)
})

test('§49.17 — siphon only in emergency, charge both operating vehicles, reject destroyed markers', () => {
  let s = game('full', 'movement')
  put(s)
  put(s, { id: 'donor', stock: { fuel: 40 } })
  const data = { from: 'donor', to: 'T', amount: 8, emergency: true }
  assert.throws(() => act(s, 'supply.siphon', 'axis', { ...data, amount: 35 }))
  s = act(s, 'supply.siphon', 'axis', data)
  assert.equal(s.units.donor.stock.fuel, 32)
  assert.equal(s.units.T.stock.fuel, 8)
  assert.equal(s.units.T.cp + s.units.donor.cp, 6)
  assert.throws(() => act(s, 'supply.siphon', 'axis', data))
  s.units.T.stock.fuel = 0
  s.registers.breakdown.markers.M1 = { id: 'M1', kind: 'tank', model: 'A', origin: 'cw', side: 'cw',
    hex: at, points: 1, destroyed: true, towed: false, held: false, fuel: 12 }
  const marker = { ...data, from: 'M1', marker: true }
  assert.throws(() => act(s, 'supply.siphon', 'axis', marker))
  s.registers.breakdown.markers.M1.destroyed = false
  s = act(s, 'supply.siphon', 'axis', marker)
  assert.equal(s.registers.breakdown.markers.M1.fuel, 4)
})

test('§§29.34, 49.3, 52.44 — weekly loss changes after GT46 and heat excludes tanks, boxes and repeat entry', () => {
  const stock = { fuel: 101, water: 100, stores: 100 }
  let s = add(game(), 'D', { stock }, 'cw')
  s = add(s, 'Tripoli', { stock, hex: 'Tripoli' })
  const u = put(s, { stock })
  s.phase = 'stores'
  s.turn = 46
  supply.leave!(s)
  assert.equal(s.depots.D.stock.fuel, 92)
  assert.equal(s.depots.D.stock.water, 91)
  assert.equal(s.depots.D.stock.stores, 100)
  assert.equal(u.stock.fuel, 95)
  s.turn = 47
  supply.leave!(s)
  assert.equal(s.depots.D.stock.fuel, 87)
  const tank = u.stock.fuel, box = s.depots.Tripoli.stock.fuel
  s.phase = 'organization'
  s.pending = [...organization]
  s.weather = { A: 'hot', B: 'hot', C: 'hot', D: 'hot', E: 'hot' }
  supply.enter!(s)
  s.pending.pop()
  supply.enter!(s)
  assert.equal(s.depots.D.stock.fuel, 83)
  assert.equal(u.stock.fuel, tank)
  assert.equal(s.depots.Tripoli.stock.fuel, box)
})

test('§§50.2 and 32.21 — ammunition varies by role, firing strength and mode', () => {
  const s = game('full', 'barrage'), u = put(s, { kind: 'gun', toe: 4 })
  assert.equal(ammoCost(s, u, 'barrage', 4), 16)
  assert.equal(ammoCost(s, u, 'antiArmor', 3), 9)
  assert.equal(ammoCost(s, u, 'assault', 3), 6)
  const inf = put(s, { id: 'I', kind: 'infantry' })
  assert.equal(ammoCost(s, inf, 'assault', 2), 2)
  assert.equal(ammoCost(s, inf, 'assault', 2, true), 4)
  s.mode = 'air'
  s.logistics = false
  assert.equal(ammoCost(s, u, 'assault', 4), 2)
  assert.equal(ammoCost(s, u, 'barrage', 4), 4)
  s.phasing = 'cw'
  assert.equal(ammoCost(s, u, 'assault', 4), 1)
  assert.equal(ammoCost(s, u, 'barrage', 4), 2)
  assert.equal(ammoCost(s, u, 'flak', 4), 1)
  assert.equal(ammoCost(s, inf, 'flak', 2), 0)
})

test('§§32.13, 50.16, 51.16, 54.12 — capture and recapture reduce only specialized supplies', () => {
  const s = add(game(), 'D', { stock: { fuel: 10, ammo: 11, stores: 9, water: 50 } })
  const cw = put(s, { id: 'CW' }, 'cw')
  captureAt(s, cw, at)
  assert.equal(s.depots.D.side, 'cw')
  assert.deepEqual(s.depots.D.stock, { fuel: 10, ammo: 4, stores: 5, water: 50 })
  captureAt(s, put(s), at)
  assert.equal(s.depots.D.stock.ammo, 2)
  const abstract = add(game('land'), 'A')
  captureAt(abstract, cw, at)
  assert.equal(abstract.depots.A.stock.ammo, 40)
  const dummy = add(game(), 'X', { kind: 'dummy' })
  captureAt(dummy, cw, at)
  assert.equal(dummy.depots.X, undefined)
})

test('§24.9 — loose stores upgrade a cache into a dump only in construction and clear weather', () => {
  let s = game('full', 'distribution')
  put(s, { kind: 'infantry', cpa: 10 })
  s = act(s, 'supply.cache', 'axis', { id: 'cache', unit: 'T' })
  assert.ok(isLoose(s, s.depots.cache))
  s.depots.cache.stock.stores = 30
  const build = { unit: 'T', id: 'cache', clearOfEnemyZoc: true }
  assert.throws(() => act(s, 'supply.build', 'axis', build))
  s.phase = 'construction'
  s.weather.B = 'sand'
  assert.throws(() => act(s, 'supply.build', 'axis', build))
  s.weather.B = 'normal'
  s = act(s, 'supply.build', 'axis', build)
  assert.equal(s.depots.cache.stock.stores, 20)
  assert.equal(s.units.T.cp, 3)
  assert.equal(isLoose(s, s.depots.cache), false)
})

test('§32.17 — destruction uses every counter and all units before the first move', () => {
  let s = add(add(game('land'), 'a'), 'b')
  put(s, { cpa: 15 })
  put(s, { id: 'B', cpa: 10, stacking: 0 })
  s.phase = 'movement'
  const data = { hex: at, rolls: { a: 2, b: 3 } }
  s.registers.movement.started = true
  assert.throws(() => act(s, 'supply.scuttle', 'axis', data))
  s.registers.movement.started = false
  assert.throws(() => act(s, 'supply.scuttle', 'axis', { hex: at, rolls: { b: 3 } }))
  s = act(s, 'supply.scuttle', 'axis', data)
  assert.equal(s.depots.a, undefined)
  assert.ok(s.depots.b)
  assert.equal(s.units.T.cp, 8)
  assert.equal(s.units.B.cp, 5)
  assert.throws(() => act(s, 'supply.scuttle', 'axis', { hex: at, rolls: { b: 1 } }))
})

test('§54.17 errata — modified rolls of -1 and +7 mean none and total damage', () => {
  const stock = { ammo: 100, fuel: 100 }
  for (const [site, die, expected] of [['city', 2, 100], ['other', 6, 0]] as const) {
    let s = add(game(), 'D', { site, stock })
    put(s, { stacking: 1, cpa: 10 })
    s.phase = 'movement'
    const data = { unit: 'T', depot: 'D', thirds: site === 'city' ? 1 : 2, die, distantEnemy: false }
    s = act(s, 'supply.demolish', 'axis', data)
    assert.equal(s.depots.D.stock.fuel, expected)
    assert.equal(s.depots.D.stock.ammo, expected)
    assert.equal(s.units.T.cp, site === 'city' ? 4 : 7)
    assert.throws(() => act(s, 'supply.demolish', 'axis', data))
  }
})

test('§54.14 — retreat demolition requires vacating regardless of result', () => {
  let s = add(game(), 'D', { stock: { fuel: 500 } }, 'cw')
  put(s, { cpa: 12 }, 'cw')
  s.phase = 'retreat'
  const data = { unit: 'T', depot: 'D', die: 1, distantEnemy: false }
  assert.throws(() => act(s, 'supply.demolish', 'cw', { ...data, thirds: 2 }))
  s = act(s, 'supply.demolish', 'cw', data)
  assert.throws(() => supply.leave!(s))
  s.units.T.hex = 'B3502'
  supply.leave!(s)
  assert.deepEqual(s.registers.supply.mustRetreat, {})
})

test('§54.14 — an agent commits the demolition and a legal retreat in one decision', () => {
  const s = add(world(), 'D', { stock: { fuel: 100, water: 50 } }, 'cw')
  put(s, { kind: 'infantry', cpa: 10, fuelRate: 0, stock: { water: 1 } }, 'cw')
  s.phase = 'retreat'
  const d = { unit: 'T', depot: 'D' }
  assert.throws(() => choose(s, 'supply.demolish', d, 'cw'))
  assert.throws(() => choose(s, 'supply.demolish', { ...d, retreat: { path: ['D3714'] } }, 'cw'))
  assert.equal(s.world?.draws, 0)
  assert.equal(s.units.T.cp, 0)
  const next = choose(s, 'supply.demolish', { ...d, retreat: { path: ['B3502'] } }, 'cw')
  assert.equal(next.units.T.hex, 'B3502')
  assert.ok(next.units.T.cp > 4)
  assert.equal(next.world?.draws, 1)
  assert.ok(next.registers.combat.retreated.includes('T'))
  supply.leave!(next)
})

test('§57 — Commonwealth bases work without fictitious infinite stock in the save', () => {
  const s = game()
  for (const hex of ['E1730', 'E1931', 'Cairo', 'Alexandria', 'E3613']) {
    assert.ok(unlimitedBase(s, 'cw', hex))
    drawAt(s, 'cw', hex, 'stores', 1_000_000)
    assert.throws(() => drawAt(s, 'axis', hex, 'fuel', 1))
    assert.throws(() => drawAt(game('land'), 'cw', hex, 'ammo', 1))
  }
  const u = put(s, { hex: 'E1830' }, 'cw')
  draw(s, u, 'water', 1000)
  assert.deepEqual(u.stock, emptyStock())
  assert.deepEqual(s.depots, {})
  assert.deepEqual(JSON.parse(JSON.stringify(s)), s)
})

test('§§49.16, 50.15 — isolated convoy cargo is unavailable until assigned to a first-line unit', () => {
  let s = game()
  put(s, { stock: { ammo: 1 } })
  put(s, { id: 'V', kind: 'truck', cpa: 30, toe: 1, fuelRate: 1 })
  s = act(s, 'transport.profile', 'axis', { truck: 'V', type: 'medium', cargo: { ammo: 4 } })
  assert.equal(availableStock(s, s.units.T, 'ammo'), 1)
  s = act(s, 'transport.assign', 'axis', { trucks: ['V'], duty: 'cargo', target: 'T' })
  const u = s.units.T
  assert.equal(availableStock(s, u, 'ammo'), 5)
  assert.throws(() => draw(s, u, 'ammo', 6))
  assert.equal(u.stock.ammo, 1)
  draw(s, u, 'ammo', 4)
  assert.equal(u.stock.ammo, 0)
  assert.equal(s.registers.transport.trucks.V.cargo.ammo, 1)
})

test('Stationary supply batches preserve debit order, competing draws and split-route origins', () => {
  let s = add(game(), 'A', { stock: { ammo: 7 } })
  s = add(s, 'C', { hex: 'B3502', stock: { ammo: 5 } })
  s = add(s, 'Other', { hex: 'B3503', stock: { ammo: 6 } }, 'cw')
  put(s, { stock: { ammo: 1 } })
  put(s, { id: 'Y' })
  put(s, { id: 'V', kind: 'truck', cpa: 30, toe: 1, fuelRate: 1 })
  s = act(s, 'transport.profile', 'axis', { truck: 'V', type: 'medium', cargo: { ammo: 4 } })
  s = act(s, 'transport.assign', 'axis', { trucks: ['V'], duty: 'cargo', target: 'T' })
  const plain = structuredClone(s), index = supplyIndex(s)
  assert.ok(index)
  assert.equal(supplyIndex(game('land')), undefined)
  const split = { ...s.units.T, hex: 'B3502' }
  assert.equal(availableStock(s, split, 'ammo', undefined, index), 10)
  assert.equal(availableStock(s, split, 'ammo', 'A', index), 0)
  assert.equal(availableStock(s, s.units.T, 'ammo', undefined, index), 12)
  draw(s, s.units.T, 'ammo', 6, undefined, index)
  draw(plain, plain.units.T, 'ammo', 6)
  assert.deepEqual(s, plain)
  assert.equal(s.depots.A.stock.ammo, 6)
  assert.equal(hasStock(s, s.units.Y, 'ammo', 7, undefined, index), false)
  assert.throws(() => draw(s, s.units.Y, 'ammo', 7, undefined, index))
  draw(s, s.units.Y, 'ammo', 3, 'A', index)
  draw(plain, plain.units.Y, 'ammo', 3, 'A')
  assert.deepEqual(s, plain)
  assert.equal(availableStock(s, s.units.T, 'ammo', undefined, index), 3)
})

test('§49.16 — refilling can split first-line loads and dump stocks without spending the tank twice', () => {
  let s = add(world(), 'D', { stock: { fuel: 1 } })
  put(s, { stock: { fuel: 1 } })
  put(s, { id: 'V', kind: 'truck', cpa: 30, toe: 1, fuelRate: 1 })
  s = act(s, 'transport.profile', 'axis', { truck: 'V', type: 'medium', cargo: { fuel: 3 } })
  s = act(s, 'transport.assign', 'axis', { trucks: ['V'], duty: 'cargo', target: 'T' })
  s.phase = 'distribution'
  const fill = { unit: 'T', resource: 'fuel' }
  assert.throws(() => choose(s, 'supply.refill', { ...fill, amount: 5 }))
  s = choose(s, 'supply.refill', { ...fill, amount: 4 })
  assert.equal(s.units.T.stock.fuel, 5)
  assert.equal(s.registers.transport.trucks.V.cargo.fuel, 0)
  assert.equal(s.depots.D.stock.fuel, 0)
})

test('§§29, 32, 48–52 — hot opening stage with actual orders, movement, both players and replay in all modes', () => {
  for (const mode of modes) {
    const record = blank({ mode, scenario: 'campaign' })
    let s = createGame(record.options)
    const step = (e: Event) => {
      s = transition(s, e)
      record.events.push(e)
    }
    const order = (name: string, data: object) => step({ type: 'order', actor: 'axis', name, data })
    const until = (phase: Phase) => {
      for (let i = 0; i < 120 && s.phase !== phase; ++i) {
        const e = controls(s)[0]
        step(e.type === 'weather' ? { ...e, dice: [4, 1] } : e)
      }
      assert.equal(s.phase, phase)
    }
    order('unit.add', { id: 'T', kind: 'armor', hex: at, toe: 2, cpa: 20, fuelRate: 4 })
    order('supply.add', {
      id: 'D', hex: at, kind: s.logistics ? 'dump' : 'regular',
      stock: s.logistics ? { fuel: 100, ammo: 100, stores: 100, water: 100 } : {},
    })
    until('movement')
    assert.equal(s.weather.B, 'hot')
    // Whole-point losses are 6 weekly, then 4 from heat. An idle vehicle draws water on first use.
    assert.equal(s.depots.D.stock.fuel, s.logistics ? 90 : 60)
    const route = { unit: 'T', path: [{ to: 'B3502', via: 'road' }] }
    assert.throws(() => order('movement.move', { ...route, source: 'missing' }))
    assert.equal(s.units.T.hex, at)
    order('movement.move', { ...route, source: 'D' })
    until('stageEnd')
    step(controls(s)[0])
    assert.equal(s.stage, 2)
    assert.equal(s.units.T.cp, 0)
    assert.equal(s.units.T.hex, 'B3502')
    assert.deepEqual(s.depots.D.stock, s.logistics
      ? { fuel: 82, ammo: 100, stores: 92, water: 86 }
      : { fuel: 58, ammo: 40, stores: 0, water: 0 })
    assert.deepEqual(replay(JSON.parse(JSON.stringify(record))).state, s)
  }
})
