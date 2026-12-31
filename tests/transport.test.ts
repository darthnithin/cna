import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyStock, type Game, type Side, type Stock } from '../src/model.ts'
import { act, advance, fixture } from '../src/testing.ts'
import { makeUnit } from '../src/units.ts'
import { addTrucks, assignTrucks, attachedTrucks, chargeConvoy, firstLine, truckLoss } from '../src/rules/transport.ts'
import { immobilize } from '../src/rules/breakdown.ts'
import { draw } from '../src/rules/supply.ts'
import { air, shootDown } from '../src/rules/air.ts'
import { ensureSite } from '../src/rules/engineering.ts'
import { convoyOptions, transport } from '../src/play/transport.ts'
import { movement } from '../src/play/movement.ts'

function dump(s: Game, id: string, hex: string, stock: Partial<Stock> = {}, side: Side = 'axis') {
  s.depots[id] = { id, hex, kind: s.logistics ? 'dump' : 'regular', stock: { ...emptyStock(), ...stock }, side }
}
function drive(s: Game, truck: string, path: { to: string, via?: string, terrain?: string }[]) {
  return act(s, 'transport.move', s.phasing!, { truck, path, clearOfEnemyZoc: true })
}
function rail(s: Game, route: string[], load: unknown, direction = 'east') {
  return act(s, 'transport.rail', s.phasing!, { route, load, direction, clearCoastalLine: true })
}

test('§59.45 setup cargo is additional. §49.18 truck can burn it but other formations cannot', () => {
  let s = fixture('setup')
  s = act(s, 'unit.add', 'axis', { id: 'haul', hex: 'D2201', kind: 'truck', toe: 2, cpa: 20 })
  const spec = { truck: 'haul', type: 'light', cargo: { fuel: 50, stores: 6 } }
  assert.throws(() => act(s, 'transport.profile', 'axis', { ...spec, cargo: { fuel: 51, stores: 6 } }), /capacity/)
  s = act(s, 'transport.profile', 'axis', spec)
  assert.equal(s.units.haul.cpa, 40)
  assert.throws(() => act(s, 'transport.profile', 'axis', spec))
  const infantry = makeUnit('axis', { id: 'I', hex: 'D2201', kind: 'infantry', toe: 1, cpa: 8 })
  assert.throws(() => draw(s, infantry, 'stores', 1), /insufficient/)
  assert.throws(() => drive(s, 'haul', [{ to: 'D2202' }]), /unavailable/)
  s.phase = 'trucks'
  assert.throws(() => drive(s, 'haul', [{ to: 'D2202', terrain: 'desert' }]), /desert/)
  s = drive(s, 'haul', [{ to: 'D2202' }])
  assert.equal(s.registers.transport.trucks.haul.cargo.fuel, 48)
  assert.equal(s.registers.breakdown.wear.haul.bp, 5)
  s = drive(s, 'haul', [{ to: 'D2203' }])
  assert.equal(s.units.haul.cp, 4)
  assert.equal(s.registers.transport.trucks.haul.cargo.fuel, 48)
  s = drive(s, 'haul', [{ to: 'D2204' }])
  assert.equal(s.registers.transport.trucks.haul.cargo.fuel, 46)
})

test('§53.24 load in distribution is free, later unload costs two CP and cannot exceed extended CPA', () => {
  let s = fixture('distribution')
  addTrucks(s, 'axis', 'group', 'C1508', 'medium', 3)
  dump(s, 'from', 'C1508', { fuel: 20, ammo: 20 })
  dump(s, 'to', 'C1509')
  const order = { truck: 'group', depot: 'from', resource: 'ammo', amount: 12 }
  assert.throws(() => act(s, 'transport.load', 'axis', { ...order, amount: 13 }), /capacity/)
  assert.equal(s.depots.from.stock.ammo, 20)
  s = act(s, 'transport.load', 'axis', order)
  assert.equal(s.units.group.cp, 0)
  assert.equal(s.depots.from.stock.ammo, 8)
  s.phase = 'trucks'
  s = drive(s, 'group', [{ to: 'C1509', via: 'road' }])
  assert.equal(s.depots.from.stock.fuel, 17)
  assert.equal(s.units.group.cp, 0.5)
  const bad = structuredClone(s)
  bad.units.group.cp = 29
  const unload = { ...order, depot: 'to' }
  assert.throws(() => act(bad, 'transport.unload', 'axis', unload), /extended CPA/)
  assert.equal(bad.depots.to.stock.ammo, 0)
  s = act(s, 'transport.unload', 'axis', unload)
  assert.equal(s.units.group.cp, 2.5)
  assert.equal(s.depots.to.stock.ammo, 12)
  assert.equal(s.registers.transport.trucks.group.cargo.ammo, 0)
})

test('§53.25 a relay inherits the first truck budget even when the second truck is faster', () => {
  let s = fixture('trucks')
  addTrucks(s, 'axis', 'source', 'C1202', 'medium', 1)
  addTrucks(s, 'axis', 'fresh', 'C1202', 'light', 2)
  s.units.source.cp = 25
  s.registers.transport.trucks.source.cargo.ammo = 4
  s.units.fresh.stock.fuel = 10
  dump(s, 'mid', 'C1202')
  const load = { resource: 'ammo', amount: 4, depot: 'mid' }
  s = act(s, 'transport.unload', 'axis', { ...load, truck: 'source' })
  s = act(s, 'transport.load', 'axis', { ...load, truck: 'fresh' })
  assert.equal(s.registers.transport.trucks.fresh.remaining.ammo, 1)
  assert.throws(() => drive(s, 'fresh', [{ to: 'C1203' }]), /53.25/)
  assert.equal(s.units.fresh.stock.fuel, 10)
  s = drive(s, 'fresh', [{ to: 'C1203', via: 'road' }])
  assert.equal(s.registers.transport.trucks.fresh.remaining.ammo, 0.5)
})

test('§8.98 splitting an active convoy preserves stocks, expenditure, wear and delivery limits', () => {
  let s = fixture('trucks')
  addTrucks(s, 'axis', 'parent', 'C2205', 'medium', 5)
  s.units.parent.stock.fuel = 30
  s.registers.transport.trucks.parent.cargo.stores = 60
  s = drive(s, 'parent', [{ to: 'C2206' }])
  const split = { truck: 'parent', id: 'child', points: 2, cargo: { stores: 30 } }
  assert.throws(() => act(s, 'transport.split', 'axis', { ...split, cargo: { stores: 31 } }), /capacity/)
  s = act(s, 'transport.split', 'axis', split)
  assert.equal(s.units.parent.toe, 3)
  assert.equal(s.units.child.toe, 2)
  assert.equal(s.units.parent.stock.fuel + s.units.child.stock.fuel, 25)
  assert.equal(s.registers.transport.trucks.child.cargo.stores, 30)
  assert.equal(s.registers.transport.trucks.parent.cargo.stores, 30)
  assert.equal(s.registers.breakdown.wear.child.bp, 4)
  assert.equal(s.units.child.cp, 2)
  s = drive(s, 'child', [{ to: 'C2207' }])
  assert.equal(s.units.parent.hex, 'C2206')
  assert.equal(s.units.child.cp, 4)
})

test('§§8.91–98, 21.43–45, 53.23 mount all TOE, preserve first-line restrictions, dismount on loss', () => {
  let s = fixture('reorganization')
  s.units.battalion = makeUnit('axis', { id: 'battalion', kind: 'infantry', toe: 3, cpa: 8, hex: 'C1102' })
  addTrucks(s, 'axis', 'a', 'C1102', 'heavy', 1)
  addTrucks(s, 'axis', 'b', 'C1102', 'medium', 1)
  dump(s, 'pump', 'C1102', { fuel: 10 })
  const payload = { target: 'battalion', duty: 'infantry', trucks: ['a'] }
  assert.throws(() => act(s, 'transport.assign', 'axis', payload), /Insufficient/)
  s = act(s, 'transport.assign', 'axis', { ...payload, trucks: ['a', 'b'] })
  assert.equal(s.units.battalion.cpa, 20)
  assert.equal(attachedTrucks(s, s.units.battalion).length, 2)
  assert.ok(firstLine(s, s.units.a))
  s.units.battalion.cohesion = -5
  assert.throws(() => act(s, 'transport.assign', 'axis', { trucks: ['a'], duty: 'convoy' }), /53.23/)
  s.phase = 'movement'
  s = act(s, 'movement.move', 'axis', { unit: 'battalion', path: [{ to: 'C1103' }] })
  assert.equal(s.depots.pump.stock.fuel, 8)
  assert.equal(s.units.a.hex, 'C1103')
  assert.equal(s.units.b.cp, 2)
  s.phase = 'breakdown'
  immobilize(s, s.units.a, 1, 'C1103')
  assert.equal(s.units.battalion.cpa, 8)
  assert.equal(s.units.battalion.cp, 3)
  assert.equal(s.units.battalion.motorized, false)
  assert.equal(s.units.a.status, 'eliminated')
})

test('§21.43 empty attached trucks preserve motorization only if they can take the whole load', () => {
  let s = fixture('reorganization')
  s.units.foot = makeUnit('axis', { id: 'foot', kind: 'infantry', toe: 2, cpa: 8, hex: 'C1102' })
  addTrucks(s, 'axis', 'mount', 'C1102', 'heavy', 1)
  addTrucks(s, 'axis', 'spare', 'C1102', 'medium', 2)
  s = act(s, 'transport.assign', 'axis', { trucks: ['mount'], duty: 'infantry', target: 'foot' })
  s = act(s, 'transport.assign', 'axis', { trucks: ['spare'], duty: 'cargo', target: 'foot' })
  s.phase = 'breakdown'
  const loaded = structuredClone(s)
  loaded.registers.transport.trucks.spare.cargo.ammo = 1
  immobilize(loaded, loaded.units.mount, 1, 'C1102')
  assert.equal(loaded.units.foot.motorized, false)
  assert.equal(loaded.units.foot.cp, 1)
  immobilize(s, s.units.mount, 1, 'C1102')
  assert.equal(s.units.foot.motorized, true)
  assert.equal(s.units.foot.cp, 0)
  assert.equal(s.registers.transport.trucks.spare.duty, 'infantry')
})

test('§§21.45, 27.58 lost cargo can be salvaged only on breakdown, not destruction', () => {
  let s = fixture('trucks')
  addTrucks(s, 'axis', 'H', 'D3311', 'heavy', 2)
  addTrucks(s, 'axis', 'M', 'D3311', 'medium', 1)
  const t = s.registers.transport.trucks.H
  t.cargo.water = 80
  t.cargo.ammo = 6
  truckLoss(s, s.units.H, 1, 'D3311', true, 'water')
  assert.equal(t.cargo.water, 0)
  assert.equal(t.cargo.ammo, 6)
  assert.equal(s.registers.transport.stranded.length, 0)
  s.units.H.cp = 26
  immobilize(s, s.units.H, 1, 'D3311')
  const d = { broken: 'H', truck: 'M', resource: 'ammo', amount: 4 }
  addTrucks(s, 'axis', 'late', 'D3311', 'medium', 1)
  assert.throws(() => act(s, 'transport.salvage', 'axis', { ...d, truck: 'late' }), /21.45/)
  s = act(s, 'transport.salvage', 'axis', d)
  assert.equal(s.units.M.cp, 2)
  assert.equal(s.registers.transport.trucks.M.remaining.ammo, 2)
  assert.throws(() => chargeConvoy(s, s.units.M, 3), /53.25/)
  assert.equal(s.registers.transport.trucks.M.cargo.ammo, 4)
  assert.equal(s.registers.transport.stranded[0].cargo.ammo, 2)
  assert.throws(() => act(s, 'transport.salvage', 'axis', d))
})

test('§53.22 involuntary overrun disables trucks, §8.88 loading in a box prevents transit', () => {
  let s = fixture('distribution')
  addTrucks(s, 'axis', 't', 'Tripoli', 'heavy', 2)
  dump(s, 's', 'Tripoli', { stores: 100, fuel: 60 })
  s = act(s, 'transport.load', 'axis', { truck: 't', depot: 's', resource: 'stores', amount: 30 })
  s.phase = 'trucks'
  assert.throws(() => act(s, 'movement.transit', 'axis', { unit: 't', to: 'Tripolitania' }), /8.88/)
  chargeConvoy(s, s.units.t, 31, true)
  assert.equal(s.units.t.status, 'eliminated')
  assert.equal(s.registers.transport.stranded[0].cargo.stores, 30)
})

test('§§8.73–78 rail capacity applies per leg, prevents train reuse and denies rest RP', () => {
  let s = fixture('rail', { phasing: 'cw' })
  for (const [key, location] of [['a', 'D1601'], ['b', 'D1602']]) {
    s.units[key] = makeUnit('cw', { id: key, kind: 'infantry', hex: location, cpa: 8, stacking: 2, toe: 5, cohesion: -4 })
  }
  const path = ['D1601', 'D1602', 'D1603']
  const load = { kind: 'troops', passengers: [{ unit: 'a', to: 'D1602' }, { unit: 'b' }] }
  assert.throws(() => rail(s, path, { ...load, passengers: [{ unit: 'a' }, { unit: 'b' }] }), /8.75/)
  s.units.b.cp = 1
  assert.throws(() => rail(s, path, load), /8.73/)
  assert.equal(s.units.a.hex, path[0])
  s.units.b.cp = 0
  s = rail(s, path, load)
  assert.equal(s.units.a.hex, path[1])
  assert.equal(s.units.b.hex, path[2])
  assert.equal(s.units.a.cp, 0)
  assert.ok(s.units.a.railUsed)
  assert.throws(() => rail(s, path, load), /8.74/)
  assert.throws(() => rail(s, path.toReversed(), { kind: 'troops', passengers: [{ unit: 'b' }] }, 'west'), /8.73/)
  s.phase = 'stageEnd'
  s = advance(s)
  assert.equal(s.units.b.cohesion, -4)
  assert.equal(s.units.b.railUsed, false)
  assert.equal(s.registers.transport.rail.cw.east, false)
})

test('§54.31–35 one commodity, 1500 tons per direction, received goods stay put', () => {
  let s = fixture('rail', { phasing: 'cw' })
  const path = ['D2501', 'D2502']
  dump(s, 'origin', path[0], { ammo: 800 }, 'cw')
  dump(s, 'end', path[1], {}, 'cw')
  const load = { kind: 'cargo', from: 'origin', to: 'end', resource: 'ammo', amount: 375 }
  assert.throws(() => rail(s, path, { ...load, amount: 376 }), /tonnage/)
  assert.throws(() => rail(s, path, { ...load, resource: 'water' }))
  assert.throws(() => rail(s, path, { ...load, resource: 'fuel', stores: 2 }))
  assert.throws(() => rail(s, ['Benghazi', 'Barce'], load), /8.71/)
  assert.throws(() => rail(s, ['D2501', 'D2503'], load), /continuous/)
  s = rail(s, path, load)
  assert.equal(s.depots.origin.stock.ammo, 425)
  assert.equal(s.depots.end.stock.ammo, 375)
  assert.throws(() => rail(s, path.toReversed(), { ...load, from: 'end', to: 'origin' }, 'west'), /54.35/)
})

test('§§54.41–46 Axis needs control, imports and capacity. Losing the line destroys stock', () => {
  let s = fixture('trucks')
  const route = ['D2101', 'D2102', 'D2103', 'D2104', 'D2105']
  const load = { kind: 'cargo', from: 'base', to: 'out', resource: 'stores', amount: 300 }
  dump(s, 'base', route[0], { stores: 1000, fuel: 300 })
  dump(s, 'out', route[4])
  assert.throws(() => rail({ ...s, phase: 'rail' }, route, load), /54.41/)
  s = act(s, 'transport.control', 'referee', { controlled: route, coastalLine: true })
  s = act(s, 'transport.activate', 'axis', { depot: 'base', sets: 1, imported: true })
  assert.equal(s.depots.base.stock.stores, 750)
  assert.equal(s.depots.base.stock.fuel, 200)
  s.phase = 'rail'
  assert.throws(() => rail(s, route, { ...load, amount: 301 }), /tonnage/)
  assert.throws(() => rail({ ...s, railClosure: { turn: s.turn, stage: s.stage } }, route, load))
  s = rail(s, route, load)
  assert.equal(s.depots.out.stock.stores, 300)
  assert.equal(s.registers.transport.rollingStock, 1)
  s = act(s, 'transport.control', 'referee', { controlled: route.slice(0, 4), coastalLine: true })
  assert.equal(s.registers.transport.rollingStock, 0)
  s = act(s, 'transport.control', 'referee', { controlled: route, coastalLine: true })
  assert.equal(s.registers.transport.rollingStock, 0)
})

test('§54.44 one Axis SP requires 900 tons and travels only in the rail phase', () => {
  let s = fixture('trucks')
  const route = ['D2101', 'D2102', 'D2103', 'D2104', 'D2105']
  dump(s, 'base', route[0], { stores: 1000, fuel: 300 })
  s.units.unit = makeUnit('axis', { id: 'unit', toe: 7, hex: route[0], kind: 'infantry', cpa: 10 })
  const load = { kind: 'troops', passengers: [{ unit: 'unit' }] }
  s = act(s, 'transport.control', 'referee', { controlled: route, coastalLine: true })
  s = act(s, 'transport.activate', 'axis', { depot: 'base', sets: 2, imported: true })
  assert.throws(() => rail({ ...s, phase: 'rail' }, route, load), /54.44/)
  s = act(s, 'transport.activate', 'axis', { depot: 'base', sets: 1, imported: true })
  assert.throws(() => rail(s, route, load), /unavailable/)
  s.phase = 'rail'
  s = rail(s, route, load)
  assert.equal(s.units.unit.hex, route.at(-1))
  assert.equal(s.depots.base.stock.fuel, 0)
})

function carrier(s: Game, count: number, hex = 'C1401') {
  addTrucks(s, 'axis', 'motor', hex, 'medium', count)
  dump(s, 'real', hex, { fuel: 5, ammo: 1 })
  return act(s, 'transport.assign', 'axis', { trucks: ['motor'], duty: 'supply', target: 'real' })
}
function deliverCounter(s: Game, to: string, extra = {}) {
  return act(s, 'transport.motor', 'axis', { depot: 'real', path: [{ to }], clearOfEnemyZoc: true, ...extra })
}

test('§§32.24, 32.32–33, 32.58 supply counter needs thirty motorization points, one fuel and a single phase', () => {
  let s = carrier(fixture('reorganization', { mode: 'land' }), 29)
  s.phase = 'trucks'
  assert.throws(() => deliverCounter(s, 'C1402'), /Missing motorization/)
  s = carrier(fixture('reorganization', { mode: 'land' }), 30)
  assert.equal(s.units.motor.cpa, 15)
  s.phase = 'movement'
  assert.throws(() => deliverCounter(s, 'C1402'), /escort/)
  s.phase = 'trucks'
  s = deliverCounter(s, 'C1402')
  s = deliverCounter(s, 'C1403')
  assert.equal(s.units.motor.hex, s.depots.real.hex)
  assert.equal(s.units.motor.cp, 4)
  assert.equal(s.depots.real.stock.fuel, 4)
  assert.throws(() => deliverCounter({ ...s, phase: 'movement' }, 'C1404'), /single friendly phase/)
  s.units.motor.cp = 14
  assert.throws(() => deliverCounter(s, 'C1404'), /32.58/)
  assert.equal(s.depots.real.hex, 'C1403')
})

test('§§32.32, 32.58 dummy supply carriers cost no fuel and can react only to eligible movers', () => {
  let s = carrier(fixture('reorganization', { mode: 'land' }), 6)
  s.depots.real.kind = 'dummy'
  s.depots.real.stock = emptyStock()
  s.units.enemy = makeUnit('cw', { id: 'enemy', kind: 'recce', hex: 'C1402', toe: 1, cpa: 35 })
  s.phase = 'reaction'
  s.phasing = 'cw'
  s.registers.movement.trigger = { mover: 'enemy', adjacent: ['motor'], declared: null, rommel: false, stack: [], ground: [] }
  assert.throws(() => deliverCounter(s, 'C1301', { enemy: 'enemy' }), /35 CPA/)
  s.units.enemy.cpa = 34
  s = deliverCounter(s, 'C1301', { enemy: 'enemy' })
  assert.equal(s.units.motor.hex, 'C1301')
  assert.deepEqual(s.depots.real.stock, emptyStock())
  assert.deepEqual(s.registers.movement.trigger?.adjacent, [])
  assert.ok(s.registers.movement.vacated.includes('C1401'))
})

test('§§47.14, 47.31–32 air depots use fifty points, fuel their own truck and convert at 60 fuel', () => {
  let s = carrier(fixture('reorganization', { mode: 'air' }), 50)
  s.depots.real.kind = 'depot'
  s.depots.real.stock.fuel = 61
  s.phase = 'movement'
  assert.throws(() => deliverCounter(s, 'C1402'), /truck phase only/)
  s.phase = 'trucks'
  s.units.motor.toe = 49
  assert.throws(() => deliverCounter(s, 'C1402'), /47.31/)
  s.units.motor.toe++
  s = deliverCounter(s, 'C1402')
  assert.equal(s.depots.real.stock.fuel, 60)
  assert.equal(s.depots.real.kind, 'regular')
})

test('§§8.83–88, 32.32 a supply load in Tripoli has to wait. It can stop and reverse a multi-stage journey', () => {
  let s = carrier(fixture('reorganization', { mode: 'land' }), 30, 'Tripoli')
  const go = (to: string) => act(s, 'transport.transit', 'axis', { depot: 'real', to })
  s.phase = 'trucks'
  assert.throws(() => go('A2802'), /8.88/)
  assert.throws(() => deliverCounter(s, 'A2802'), /8.83/)
  s.phase = 'stageEnd'
  s = advance(s)
  s.phase = 'trucks'
  s.phasing = 'axis'
  s = go('A2802')
  assert.equal(s.units.motor.cp, 15)
  assert.equal(s.depots.real.stock.fuel, 4)
  assert.equal(s.registers.movement.transit.motor.position, 1)
  assert.equal(s.units.motor.hex, s.depots.real.hex)
  assert.throws(() => go('A2802'))
  s.phase = 'stageEnd'
  s = advance(s)
  s.phase = 'trucks'
  s.phasing = 'axis'
  assert.throws(() => go('Gabes'), /8.84/)
  const entrance = go('A2802')
  assert.equal(entrance.depots.real.hex, 'A2802')
  s = go('Tripoli')
  assert.equal(s.depots.real.hex, 'Tripoli')
  assert.equal(s.depots.real.stock.fuel, 3)
  assert.equal(s.registers.movement.transit.motor, undefined)
})

test('§§32.34, 47.33 rail carries two ordinary supply counters or one depot', () => {
  let s = fixture('rail', { mode: 'air', phasing: 'cw' })
  const route = ['D2501', 'D2502']
  dump(s, 'a', route[0], { fuel: 60 }, 'cw')
  dump(s, 'b', route[0], { ammo: 5 }, 'cw')
  const both = { kind: 'counters', depots: ['a', 'b'] }
  const moved = rail(s, route, both)
  assert.equal(moved.depots.a.hex, route[1])
  assert.equal(moved.depots.b.hex, route[1])
  assert.throws(() => rail(moved, route.toReversed(), both, 'west'), /already moved/)
  s.depots.a.kind = 'depot'
  s.depots.a.stock.fuel = 65
  assert.throws(() => rail(s, route, both), /entire train/)
  s = rail(s, route, { kind: 'counters', depots: ['a'] })
  assert.equal(s.depots.a.hex, route[1])
  assert.equal(s.depots.b.hex, route[0])
})

test('§32.37 abstract airlift needs an HQ, 12 fuel, legal sites and the unused weekly transport', () => {
  let s = fixture('reorganization', { mode: 'land' })
  const to = 'C1804'
  dump(s, 'a', 'C1001', { fuel: 10 })
  dump(s, 'b', 'C1001', { ammo: 1 })
  s.units.hq = makeUnit('axis', { id: 'hq', kind: 'hq', toe: 1, cpa: 15, stacking: 2, hex: to })
  const order = { depot: 'a', to, hq: 'hq', eligibleSites: true, clearRadius: true, withinFront: true }
  assert.throws(() => act(s, 'transport.airlift', 'axis', order), /insufficient/)
  s.depots.a.stock.fuel = 30
  const enemy = makeUnit('cw', { id: 'enemy', kind: 'infantry', toe: 2, cpa: 10, hex: 'C1006' })
  s.units.enemy = enemy
  assert.throws(() => act(s, 'transport.airlift', 'axis', order), /five hexes/)
  delete s.units.enemy
  s = act(s, 'transport.airlift', 'axis', order)
  assert.equal(s.depots.a.stock.fuel, 18)
  assert.equal(s.depots.a.hex, to)
  assert.equal(s.registers.transport.carried.a, 'air')
  assert.throws(() => act(s, 'transport.airlift', 'axis', { ...order, depot: 'b' }), /unused weekly airlift/)
})

test('§59.66B extra motorization point loads must be used first, even against a named depot', () => {
  let s = fixture('setup', { mode: 'land' })
  s = act(s, 'unit.add', 'axis', { id: 'haul', hex: 'D2201', kind: 'truck', toe: 2, cpa: 20 })
  s = act(s, 'unit.add', 'axis', { id: 'line', hex: 'D2201', kind: 'infantry', toe: 2, cpa: 8 })
  const data = { truck: 'haul', host: 'line', type: 'medium', cargo: { ammo: 1, fuel: 3 } }
  assert.throws(() => act(s, 'transport.profile', 'axis', { ...data, cargo: { ammo: 1, fuel: 4 } }), /59.66/)
  s = act(s, 'transport.profile', 'axis', data)
  const detach = { trucks: ['haul'], duty: 'convoy' }
  assert.throws(() => act(s, 'transport.assign', 'axis', detach), /59.66/)
  dump(s, 'other', 'D2201', { fuel: 15, ammo: 10 })
  draw(s, s.units.line, 'ammo', 2, 'other')
  draw(s, s.units.line, 'fuel', 3, 'other')
  assert.equal(s.depots.other.stock.ammo, 9)
  assert.equal(s.depots.other.stock.fuel, 15)
  s = act(s, 'transport.assign', 'axis', detach)
  assert.equal(s.registers.transport.trucks.haul.duty, 'convoy')
})

test('§53.31 mounted troops surrender only when an enemy can reach the marsh and no friendly unit can', () => {
  for (const [enemy, friend] of [[true, false], [true, true], [false, false]]) {
    const s = board('movement')
    regiment(s, 'axis', 'passengers', 'D0215')
    if (enemy) regiment(s, 'cw', 'enemy', 'D0216')
    if (friend) regiment(s, 'axis', 'help', 'D0214')
    addTrucks(s, 'axis', 'bogged', 'D0215', 'medium', 10)
    assignTrucks(s, 'axis', { trucks: ['bogged'], duty: 'infantry', target: 'passengers' })
    transport.auto!(s)
    assert.equal(s.units.bogged.status, 'eliminated')
    assert.equal(s.units.passengers.motorized, false)
    assert.equal(s.units.passengers.status, enemy && !friend ? 'captured' : 'active')
  }
})

test('§53.31–32 salt marsh abandonment, opposed recovery and 10 CP to both participants', () => {
  let s = fixture('movement')
  addTrucks(s, 'axis', 'bogged', 'C1302', 'heavy', 2)
  s.units.help = makeUnit('axis', { id: 'help', kind: 'engineer', hex: 'C1301', cpa: 10, toe: 1 })
  s = act(s, 'transport.abandon', 'axis', {
    truck: 'bogged', offRoadSaltMarsh: true, enemyWithinThree: false, friendlyWithinThree: true,
  })
  assert.equal(s.units.bogged.status, 'eliminated')
  const data = { unit: 'bogged', engineer: 'help', safeDryAdjacentHex: true }
  s.units.guard = makeUnit('cw', { id: 'guard', kind: 'infantry', hex: 'C1303', cpa: 10, toe: 1 })
  assert.throws(() => act(s, 'transport.recover', 'axis', data), /Enemy blocks/)
  delete s.units.guard
  s = act(s, 'transport.recover', 'axis', data)
  assert.equal(s.units.bogged.toe, 2)
  assert.equal(s.units.bogged.hex, 'C1301')
  assert.equal(s.units.bogged.cp, 10)
  assert.equal(s.units.help.cp, 10)
  assert.equal(s.registers.transport.trucks.bogged.host, 'help')
  assert.throws(() => act(s, 'transport.recover', 'axis', data))
})

function board(phase: Game['phase'], mode: Game['mode'] = 'full', phasing: Side = 'axis') {
  return fixture(phase, { mode, phasing, world: { seed: 39, draws: 0, control: {} } })
}
function command(s: Game, name: string, data: unknown, actor: Side = s.phasing!) {
  const next = structuredClone(s)
  const p = [...transport.plays, ...movement.plays].find(p => p.name === name)!
  assert.ok(p && p.phases.includes(s.phase) && (!p.available || p.available(s, actor)), 'Unexpected phase or mode')
  p.run(next, actor, data)
  return next
}
function regiment(s: Game, side: Side, id: string, hex: string) {
  s.units[id] = makeUnit(side, { id, hex, toe: 10, cpa: 10, kind: 'infantry', stacking: 2, stock: { ammo: 10 } })
  s.registers.combat.profiles[id] = {
    attack: 1, defense: 1, antiArmor: 0, barrage: 0, vulnerability: 0, protection: 0,
    parenthesized: false, parenthesizedAnti: false, heavyInfantry: false, flak: false, halftrack: false,
  }
}

test('Authoritative convoy uses the printed road and its current condition, refusing invented maps or costs', () => {
  let s = board('trucks')
  addTrucks(s, 'axis', 'fleet', 'D3324', 'medium', 3)
  s.units.fleet.stock.fuel = 18
  const order = { truck: 'fleet', path: ['D3325'] }
  for (const forged of [{ cp: 0 }, { mineRolls: [1] }, { clearOfEnemyZoc: true }, { engineer: true }])
    assert.throws(() => command(s, 'transport.move', { ...order, ...forged }))
  assert.throws(() => command(s, 'transport.move', { ...order, path: ['D3327'] }), /passable/)
  const road = command(s, 'transport.move', order)
  assert.equal(road.units.fleet.cp, 0.5)
  assert.equal(road.units.fleet.stock.fuel, 15)
  assert.equal(road.world!.control.D3325, 'axis')
  assert.equal(road.registers.transport.lastConvoy?.truck, 'fleet')
  ensureSite(s, 'D3325').road = 'destroyed'
  assert.throws(() => command(s, 'transport.move', { ...order, via: ['road'] }), /passable/)
  s = command(s, 'transport.move', order)
  assert.equal(s.units.fleet.cp, 1)
  assert.equal(s.registers.movement.markers.fleet.via, 'track')
})

test('§10.29 convoy checks live control and permits cover by a friendly combat unit', () => {
  let s = board('trucks')
  addTrucks(s, 'axis', 't', 'D3324', 'medium', 2)
  s.units.t.stock.fuel = 12
  regiment(s, 'cw', 'enemy', 'D3225')
  const move = { truck: 't', path: ['D3325'] }
  assert.ok(!convoyOptions(s, 'axis', 't').includes('D3325'))
  assert.throws(() => command(s, 'transport.move', move), /10.29/)
  regiment(s, 'axis', 'cover', 'D3325')
  assert.ok(convoyOptions(s, 'axis', 't').includes('D3325'))
  s = command(s, 'transport.move', move)
  assert.equal(s.units.t.hex, 'D3325')
  assert.throws(() => command(s, 'transport.move', { ...move, path: ['D3225'] }), /Enemy occupies/)
})

test('Convoy inquiries respect resources, remaining CP, mines and ownership without consuming anything', () => {
  const s = board('trucks')
  addTrucks(s, 'axis', 't', 'D3324', 'medium', 3)
  assert.deepEqual(convoyOptions(s, 'axis', 't'), [])
  s.units.t.stock.fuel = 18
  ensureSite(s, 'D3325').mine = { side: 'cw', dummy: false, revealed: false }
  const before = structuredClone(s)
  const options = convoyOptions(s, 'axis', 't')
  assert.ok(options.includes('D3325'))
  assert.deepEqual(convoyOptions(s, 'cw', 't'), [])
  for (const to of options) command(s, 'transport.move', { truck: 't', path: [to] })
  assert.deepEqual(s, before)
  s.units.t.cp = 10
  assert.ok(!convoyOptions(s, 'axis', 't').includes('D3325'))
  s.units.t.cp = 0
  s.registers.transport.trucks.t.cargo.ammo = 1
  s.registers.transport.trucks.t.remaining.ammo = 0
  assert.deepEqual(convoyOptions(s, 'axis', 't'), [])
})

test('Abstract carrier inquiries require a legal route and fuel, including eligible reactions', () => {
  const s = carrier(board('reorganization', 'land'), 30, 'D3324')
  s.phase = 'trucks'
  const before = structuredClone(s)
  const options = convoyOptions(s, 'axis', 'motor')
  assert.ok(options.includes('D3325'))
  assert.deepEqual(s, before)
  for (const to of options) command(s, 'transport.motor', { depot: 'real', path: [to] })
  for (const id of ['a', 'b', 'c']) dump(s, id, 'D3325', { ammo: 2 })
  assert.ok(!convoyOptions(s, 'axis', 'motor').includes('D3325'))
  s.depots.real.stock.fuel = 0
  assert.deepEqual(convoyOptions(s, 'axis', 'motor'), [])
  s.depots.real.stock.fuel = 2
  s.phase = 'reaction'
  s.phasing = 'cw'
  s.units.enemy = makeUnit('cw', { id: 'enemy', kind: 'recce', hex: 'D3325', toe: 1, cpa: 35 })
  s.registers.movement.trigger = { mover: 'enemy', adjacent: ['motor'], declared: null, rommel: false, stack: [], ground: [] }
  assert.deepEqual(convoyOptions(s, 'axis', 'motor'), [])
  s.units.enemy.cpa = 34
  s.units.enemy.commandBonus = true
  assert.deepEqual(convoyOptions(s, 'axis', 'motor'), [])
  s.units.enemy.commandBonus = false
  const choices = convoyOptions(s, 'axis', 'motor')
  assert.ok(choices.length)
  for (const to of choices) command(s, 'transport.motor', { depot: 'real', path: [to] }, 'axis')
})

test('§26.25 mine rolls and resulting truck losses are deterministic under replay', () => {
  const s = board('trucks')
  addTrucks(s, 'axis', 't', 'D3324', 'medium', 3)
  s.units.t.stock.fuel = 18
  ensureSite(s, 'D3325').mine = { side: 'cw', dummy: false, revealed: false }
  const d = { truck: 't', path: ['D3325'] }
  const a = command(s, 'transport.move', d)
  assert.deepEqual(a, command(s, 'transport.move', d))
  assert.equal(a.world!.draws, 1)
  assert.ok(a.registers.engineering.sites.D3325.mine!.revealed)
  assert.equal(a.units.t.cp, 20.5)
  assert.equal(s.world!.draws, 0)
})

test('§§8.98, 26.25 different groups on one trace move together and take one mine roll', () => {
  const s = board('trucks')
  s.world!.seed = 2
  for (const key of ['first', 'second']) {
    addTrucks(s, 'axis', key, 'D3324', key === 'first' ? 'heavy' : 'medium', 2)
    s.units[key].stock.fuel = 12
  }
  const single = { truck: 'first', path: ['D3325'] }
  const joint = { ...single, with: ['second'] }
  assert.throws(() => command(s, 'transport.move', { ...single, with: ['first'] }), /distinct/)
  const alone = command(s, 'transport.move', single)
  assert.ok(!convoyOptions(alone, 'axis', 'second').includes('D3325'))
  assert.throws(() => command(alone, 'transport.move', { ...single, truck: 'second' }), /8.98/)
  const through = command(alone, 'transport.move', { truck: 'second', path: ['D3325', 'D3326'] })
  assert.equal(through.units.second.hex, 'D3326')
  ensureSite(s, 'D3325').mine = { side: 'cw', dummy: false, revealed: false }
  const moved = command(s, 'transport.move', joint)
  assert.equal(moved.world!.draws, 1)
  assert.equal(moved.units.first.toe, 1)
  assert.equal(moved.units.second.toe, 2)
  assert.deepEqual(moved.registers.transport.lastConvoy?.group, ['first', 'second'])
  for (const u of [moved.units.first, moved.units.second]) {
    assert.equal(u.hex, 'D3325')
    assert.equal(u.cp, 20.5)
  }
})

test('§9.33 combined convoy road space is checked before choosing a route', () => {
  const s = board('trucks')
  for (const key of ['a', 'b']) {
    addTrucks(s, 'axis', key, 'D3324', 'medium', 26)
    s.units[key].stock.fuel = 52
  }
  const move = { truck: 'a', with: ['b'], path: ['D3325'] }
  assert.throws(() => command(s, 'transport.move', { ...move, via: ['road'] }), /9.33/)
  const moved = command(s, 'transport.move', move)
  assert.ok(moved.units.a.cp > 0.5)
  assert.equal(moved.units.a.cp, moved.units.b.cp)
})

test('R-005 simultaneous troops and changing supply loads in land mode. R-071 separates logistics trains', () => {
  const route = ['D3323', 'D3324', 'D3325']
  const s = board('rail', 'land', 'cw')
  regiment(s, 'cw', 'br', route[0])
  for (const [key, at] of [['a', route[0]], ['b', route[0]], ['c', route[1]]])
    dump(s, key, at, { fuel: 1 }, 'cw')
  const load = {
    kind: 'mixed', passengers: [{ unit: 'br' }],
    counters: [{ depot: 'a', to: route[1] }, { depot: 'b' }, { depot: 'c' }],
  }
  const moved = command(s, 'transport.rail', { route, load })
  assert.equal(moved.depots.a.hex, route[1])
  assert.equal(moved.depots.b.hex, route[2])
  assert.equal(moved.depots.c.hex, route[2])
  assert.equal(moved.units.br.hex, route[2])
  assert.ok(moved.units.br.railUsed)
  assert.throws(() => command(s, 'transport.rail', { route, load, direction: 'west' }))
  assert.throws(() => command({ ...s, logistics: true }, 'transport.rail', { route, load }), /32.34/)
  assert.throws(() => command(s, 'transport.rail',
    { route, load: { ...load, counters: ['a', 'b', 'c'].map(depot => ({ depot })) } }), /47.33/)
})

test('Rail transport accounts per leg, checks occupied cuts, intact rail, historical lines and ZOCs', () => {
  const route = ['D3323', 'D3324', 'D3325']
  const s = board('rail', 'full', 'cw')
  dump(s, 'a', route[0], { ammo: 375 }, 'cw')
  dump(s, 'b', route[1], { ammo: 375 }, 'cw')
  dump(s, 'c', route[2], {}, 'cw')
  const deliveries = [{ from: 'a', to: 'b', amount: 375 }, { from: 'b', to: 'c', amount: 375 }]
  const load = { kind: 'freight', resource: 'ammo', deliveries }
  const moved = command(s, 'transport.rail', { route, load })
  assert.deepEqual(['a','b','c'].map(key => moved.depots[key].stock.ammo), [0, 375, 375])
  assert.throws(() => command(s, 'transport.rail', { route, load: {
    ...load, deliveries: [{ ...deliveries[0], to: 'c' }, deliveries[1]],
  } }), /tonnage/)
  assert.throws(() => command(s, 'transport.rail', { route: ['A4933', 'B4901'], load }), /8.76/)
  assert.throws(() => command(s, 'transport.rail', { route: ['D3323', 'D3423'], load }), /8.76/)
  ensureSite(s, route[1]).rail = 'destroyed'
  assert.throws(() => command(s, 'transport.rail', { route, load }), /8.76/)
  ensureSite(s, route[1]).rail = 'built'
  regiment(s, 'axis', 'guard', 'D3328')
  assert.throws(() => command(s, 'transport.rail', { route, load }), /8.78/)
  s.units.guard.hex = 'D3224'
  assert.throws(() => command(s, 'transport.rail', { route, load }), /8.73/)
})

test('E-033, R-072 prove Axis rail control and imports from state. Lost stock cannot be purchased twice', () => {
  let s = board('trucks')
  const route = ['D3323', 'D3324', 'D3325', 'D3326', 'D3327']
  dump(s, 'base', route[0], { stores: 900, fuel: 300 })
  dump(s, 'dest', route[4])
  const data = { depot: 'base', sets: 1 }
  assert.throws(() => command(s, 'transport.activate', { ...data, imported: true }))
  assert.throws(() => command(s, 'transport.activate', data), /Import/)
  s.registers.shipping.imported = { stores: 250, fuel: 100 }
  s.world!.railControl = Object.fromEntries(route.slice(0, 4).map(h => [h, 'axis']))
  assert.throws(() => command(s, 'transport.activate', data), /54.43/)
  s.world!.railControl[route[4]] = 'axis'
  s = command(s, 'transport.activate', data)
  assert.equal(s.registers.transport.rollingStock, 1)
  s.phase = 'rail'
  const emplaced = 'unit:it:1st-tobruk-cd-arty-group'
  s.units[emplaced] = makeUnit('axis', { id: emplaced, hex: route[0], toe: 1, kind: 'gun', cpa: 0 })
  assert.throws(() => command(s, 'transport.rail', {
    route, load: { kind: 'troops', passengers: [{ unit: emplaced }] },
  }), /3.4/)
  delete s.units[emplaced]
  const load = { kind: 'cargo', from: 'base', to: 'dest', resource: 'stores', amount: 300 }
  s = command(s, 'transport.rail', { route, load })
  assert.equal(s.depots.dest.stock.stores, 300)
  s.world!.railControl!.D3325 = 'cw'
  transport.auto!(s)
  assert.equal(s.registers.transport.rollingStock, 0)
  s.world!.railControl!.D3325 = 'axis'
  s.phase = 'trucks'
  assert.throws(() => command(s, 'transport.activate', data), /Import/)
})

test('§§54.43–45 Axis rolling stock cannot operate on isolated rails, transfers on reconnection and survives a cut once', () => {
  let s = board('trucks')
  const west = ['D3323', 'D3324', 'D3325', 'D3326', 'D3327']
  const east = ['D3329', 'D3330', 'D3230', 'D3231', 'D3232', 'D3133']
  s.world!.railControl = Object.fromEntries([...west, ...east].map(h => [h, 'axis']))
  dump(s, 'base', west[0], { stores: 250, fuel: 100 })
  dump(s, 'east', east[0], { stores: 300 })
  dump(s, 'dest', east.at(-1)!)
  s.registers.shipping.imported = { stores: 250, fuel: 100 }
  s = command(s, 'transport.activate', { depot: 'base', sets: 1 })
  s.phase = 'rail'
  const data = { route: east, load: { kind: 'cargo', from: 'east', to: 'dest', resource: 'stores', amount: 300 } }
  assert.throws(() => command(s, 'transport.rail', data), /rolling stock/)
  s.world!.railControl!.D3328 = 'axis'
  transport.auto!(s)
  assert.equal(s.registers.transport.railStocks.length, 1)
  assert.equal(command(s, 'transport.rail', data).depots.dest.stock.stores, 300)
  s.world!.railControl!.D3328 = 'cw'
  transport.auto!(s)
  assert.equal(s.registers.transport.rollingStock, 1)
  assert.equal(s.registers.transport.railStocks.find(c => c.hexes.includes(west[0]))?.lots, 0)
  assert.equal(command(s, 'transport.rail', data).depots.dest.stock.stores, 300)
  s.world!.railControl!.D3230 = 'cw'
  transport.auto!(s)
  assert.equal(s.registers.transport.rollingStock, 0)
})

test('R-124 computes airlift eligibility from actual sites and the division HQ location, including a shell', () => {
  let s = board('reorganization', 'land')
  dump(s, 's', 'C4807', { fuel: 17, ammo: 1 })
  const division = 'unit:it:ariete-132nd-div-hq', regiment = 'unit:it:132-regt-corazzata-hq'
  for (const key of [division, regiment]) s.units[key] = makeUnit('axis', {
    id: key, kind: 'hq', toe: 1, stacking: 0, hex: key === division ? 'D3323' : 'D3326', cpa: 30,
  })
  const data = { depot: 's', to: 'D3326' }
  assert.throws(() => command(s, 'transport.airlift', { ...data, withinFront: true }))
  assert.throws(() => command(s, 'transport.airlift', data), /foremost/)
  s.units[division].hex = 'D3327'
  s = command(s, 'transport.airlift', data)
  assert.equal(s.depots.s.hex, 'D3326')
  assert.equal(s.depots.s.stock.fuel, 5)
})

test('§32.54 authoritative historical priority and motorization depend on OA and carrier counts', () => {
  let s = board('reorganization', 'land')
  const historical = 'unit:it:5th-bersaglieri-mitrg-bn'
  for (const id of [historical, 'leg']) s.units[id] = makeUnit('axis', { id, kind: 'infantry', hex: 'C1401', toe: 2, cpa: 10 })
  addTrucks(s, 'axis', 'T', 'C1401', 'medium', 2)
  const data = { duty: 'infantry', trucks: ['T'], target: 'leg' }
  assert.throws(() => command(s, 'transport.assign', { ...data, historicalPriority: true }))
  assert.throws(() => command(s, 'transport.assign', data), /32.54/)
  s = command(s, 'transport.assign', { ...data, target: historical })
  assert.equal(s.units[historical].cpa, 20)
  assert.equal(s.registers.transport.trucks.T.host, historical)
  assert.throws(() => command(s, 'transport.assign', data), /32.54/)
})

test('§47.35 the actual survivors of a transport flight determine abstract airlift capacity', () => {
  let s = board('setup', 'air', 'cw')
  s = act(s, 'air.base', 'cw', { id: 'base', hex: 'E1121' })
  s = act(s, 'air.base', 'cw', { id: 'goal', hex: 'E1125' })
  const planes: string[] = []
  for (const squadron of ['alpha','bravo']) {
    s = act(s, 'air.squadron', 'cw', { id: squadron, base: 'base', nation: 'cw', kind: 'transport' })
    const ids = Array.from({ length: 10 }, (_, i) => squadron + i)
    s = act(s, 'air.add', 'cw', { ids, kind: 'transport', model: 'Dakota', squadron, range: 12,
      transportToe: 1, transportTons: 4, capabilities: ['transport', 'drop'] })
    planes.push(...ids)
  }
  dump(s, 'unit', 'E1121', { fuel: 25, ammo: 10 }, 'cw')
  s.phase = 'declaration'
  air.enter!(s)
  s.phase = 'airAssignment'
  s = act(s, 'air.assign', 'cw', { id: 'cw:flight', planes, target: 'E1125', mission: 'transport', distance: 4, destination: 'goal' })
  s = advance(s)
  s.phase = 'airMission'
  const d = { depot: 'unit', to: 'E1125', flight: 'flight' }
  const intercepted = structuredClone(s)
  shootDown(intercepted, intercepted.registers.air.planes.bravo0)
  assert.throws(() => command(intercepted, 'transport.airlift', d, 'cw'), /surviving/)
  s = command(s, 'transport.airlift', d, 'cw')
  assert.equal(s.depots.unit.hex, 'E1125')
  assert.ok(planes.every(p => s.registers.air.planes[p].flight?.status === 'complete'))
})
