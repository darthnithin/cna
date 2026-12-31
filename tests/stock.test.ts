import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame } from '../src/engine.ts'
import { Match } from '../src/match.ts'
import { emptyStock, modes, scenarios, sides, type Game, type Mode, type ScenarioId, type Side } from '../src/model.ts'
import { addDepot, ammoCapacity, assertCapacity, deposit, tankCapacity } from '../src/rules/supply.ts'
import { checkCapacity } from '../src/rules/transport.ts'
import { deploy } from '../src/setup/deployment.ts'
import { ground } from '../src/setup/ground.ts'
import { historicalMotorization } from '../src/setup/oa.ts'
import { skies } from '../src/setup/skies.ts'
import { assignFirstLine, checkConvoySites, stock } from '../src/setup/stock.ts'
import { makeUnit } from '../src/units.ts'
import { boardIndex, isCombat } from '../src/world/board.ts'
import { cell, country, distance, isLand, neighbors, place } from '../src/world/map.ts'

function start(scenario: ScenarioId, mode: Mode) {
  const s = createGame({ scenario, mode })
  s.world = { seed: 42, draws: 0, control: {} }
  deploy(s)
  ground(s)
  skies(s)
  stock(s)
  return s
}

const trucks = (s: Game, side: Side) => Object.entries(s.registers.transport.trucks)
  .filter(([id]) => s.units[id].side === side).map(([id, t]) => ({ ...t, u: s.units[id] }))
const holdings = (s: Game, side: Side) => Object.values(s.depots).filter(d => d.side === side)
const counters = (s: Game, h: string) => Object.values(s.depots).filter(d => d.hex === h)
const sum = (s: Game, side: Side) => {
  const fleet = trucks(s, side)
  const counters = holdings(s, side)
  return [
    fleet.filter(t => t.host).reduce((n, t) => n + t.u.toe, 0),
    fleet.filter(t => !t.host).reduce((n, t) => n + t.u.toe, 0),
    ...(['ammo', 'fuel', 'stores', 'water'] as const).map(k => counters.reduce((n, d) => n + d.stock[k], 0)),
    counters.filter(d => d.kind === 'dummy').length,
  ]
}

// Totals by printed start. Compare first-line points, convoy points, then the four
// depot ledgers and dummy counters. Intrinsic tanks and free cargo are separate.
const totals: Record<number, Record<Mode, [number[], number[]]>> = {
  1: {
    land: [[305, 305, 375, 1036, 0, 0, 6], [147, 115, 600, 810, 0, 0, 3]],
    air: [[305, 355, 575, 1111, 0, 0, 6], [147, 165, 640, 834, 0, 0, 3]],
    logistics: [[323, 325, 2750, 11550, 3650, 400, 2], [159, 126, 1750, 4250, 4600, 0, 1]],
    full: [[360, 420, 3950, 12400, 3750, 500, 2], [177, 195, 1950, 4500, 4650, 0, 1]],
  },
  26: {
    land: [[375, 290, 720, 800, 0, 0, 3], [118, 240, 740, 570, 0, 0, 4]],
    air: [[375, 340, 740, 830, 0, 0, 3], [118, 335, 780, 630, 0, 0, 4]],
    logistics: [[440, 400, 4000, 12600, 1450, 1100, 2], [133, 350, 3250, 3150, 2750, 0, 3]],
    full: [[440, 435, 4050, 12650, 1450, 1100, 2], [133, 405, 3500, 3330, 2800, 0, 3]],
  },
  57: {
    land: [[583, 250, 520, 1055, 0, 0, 2], [923, 550, 760, 870, 0, 0, 2]],
    air: [[583, 310, 790, 1415, 0, 0, 2], [923, 650, 1065, 1335, 0, 0, 2]],
    logistics: [[675, 315, 3000, 10300, 2300, 1950, 2], [932, 630, 3100, 5900, 1800, 2500, 2]],
    full: [[751, 440, 4350, 13450, 2525, 2400, 2], [1036, 800, 4520, 10100, 2095, 3090, 2]],
  },
  102: {
    land: [[752, 425, 1050, 1050, 0, 0, 3], [1074, 950, 600, 380, 0, 0, 0]],
    air: [[752, 525, 1400, 1860, 0, 0, 3], [1074, 1110, 680, 740, 0, 0, 0]],
    logistics: [[881, 486, 5900, 13000, 3250, 3800, 3], [1187, 1035, 2750, 3750, 1900, 2850, 3]],
    full: [[979, 690, 7450, 16400, 3575, 4350, 3], [1319, 1310, 3500, 5000, 2000, 3500, 3]],
  },
}

test('§§59–64 all eight starts in four modes conserve printed supply and truck totals', () => {
  for (const scenario of scenarios) for (const mode of modes) {
    const s = start(scenario, mode)
    const label = scenario + '/' + mode
    const board = boardIndex(s)
    assert.deepEqual(sides.map(side => sum(s, side)), totals[s.turn][mode], label)
    for (const u of Object.values(s.units)) {
      if (u.status !== 'active') continue
      const fuel = s.logistics ? tankCapacity(s, u) : 0
      const ammo = s.logistics ? ammoCapacity(s, u) : 0
      assert.deepEqual(u.stock, { fuel, ammo, water: 0, stores: 0 }, label + ' ' + u.id)
    }
    for (const side of sides) {
      checkConvoySites(s, side)
      const bases = Object.values(s.registers.air.bases).filter(b => b.side === side && b.region === 'map')
      const lift = new Map<string, number>()
      for (const t of trucks(s, side)) {
        const u = t.u
        assert.ok(isLand(u.hex) || u.hex === 'Tripoli' || u.hex === 'Tripolitania', label + ' ' + u.hex)
        if (t.host) {
          assert.equal(u.hex, s.units[t.host].hex)
          assert.equal(s.units[t.host].side, side)
        } else if (isLand(u.hex)) {
          const site = cell(u.hex).settlement
          assert.ok(site === 'major-city' || site === 'village' || site === 'oasis' ||
            board.occupied(u.hex, side).some(v => isCombat(s, v)) || bases.some(b => b.hex === u.hex) ||
            counters(s, u.hex).some(d => d.side === side && d.kind !== 'dummy'), label + ' ' + u.hex)
          assert.ok(!board.hostileZone(u.hex, side), label + ' ' + u.hex)
        }
        if (u.id.includes(':air:')) assert.ok(bases.some(b => b.hex === u.hex))
        if (s.logistics) {
          checkCapacity(t, u.toe)
          assert.equal(u.stock.fuel, u.toe * (t.type === 'light' ? 8 : 6))
          if (t.duty === 'cargo') assert.ok(t.cargo.water > 0)
        } else {
          assert.equal(t.type, 'medium')
          if (t.duty === 'cargo') assert.equal(t.cargo.ammo + t.cargo.fuel / 3, u.toe)
        }
        if (t.duty === 'infantry') {
          assert.deepEqual(t.cargo, emptyStock())
          assert.ok(s.units[t.host!].motorized)
          assert.ok(historicalMotorization(s, s.units[t.host!]))
          const capacity = { light: 0.5, medium: 1, heavy: 2 }[t.type]
          lift.set(t.host!, (lift.get(t.host!) ?? 0) + u.toe * capacity)
        }
      }
      for (const [id, seats] of lift) {
        assert.ok(seats >= s.units[id].toe + (s.registers.forces.guns[id]?.quantity ?? 0), 'R-123 ' + id)
      }
      for (const d of holdings(s, side)) {
        assertCapacity(s, d)
        assert.ok(isLand(d.hex) || d.hex === 'Tripoli')
        assert.ok(!board.controlled(d.hex, side === 'cw' ? 'axis' : 'cw'), label + ' ' + d.hex)
        if (d.kind === 'dummy') {
          assert.deepEqual(d.stock, emptyStock())
          assert.ok(!bases.some(b => b.hex === d.hex))
        }
        if (s.logistics) assert.equal(counters(s, d.hex).length, 1)
      }
      if (s.logistics) for (const b of bases) assert.equal(counters(s, b.hex)[0]?.kind, 'dump')
    }
    assert.throws(() => stock(s), /already issued/)
  }
})

test('§60.34, §60.44 and R-189 preserve the starting overfill without permitting more stores', () => {
  const s = start('graziani', 'full')
  const matruh = counters(s, 'D3714')[0]
  assert.equal(matruh.stock.stores, 4000)
  assert.throws(() => deposit(s, matruh, 'stores', 1), /capacity/)
  const cw = Object.values(s.units).filter(u => u.side === 'cw' && u.status === 'active')
  const dumps = holdings(s, 'axis').filter(d => d.stock.ammo >= 1000 || d.kind === 'dummy')
  assert.equal(dumps.length, 4)
  for (const d of dumps) {
    assert.equal(cell(d.hex).sheet, 'C')
    assert.equal(country(d.hex), 'libya')
    assert.ok(cw.every(u => distance(u.hex, d.hex) > 4))
  }
  const land = start('italian', 'land')
  assert.equal(counters(land, 'D3714').length, 5)
  land.phase = 'arrivals'
  assert.throws(() => addDepot(land, {
    id: 'extra', side: 'cw', kind: 'regular', hex: 'D3714', stock: { ...emptyStock(), ammo: 1 },
  }), /stack/)
})

test('R-102 and R-160 place Rommel’s Arrival points on their eligible starting routes', () => {
  const s = start('tobruk', 'land')
  const free = (side: Side) => trucks(s, side).filter(t => !t.host)
  const cities = [...place('cairo'), ...place('alexandria')]
  assert.equal(free('cw').reduce((n, t) => n + (cities.includes(t.u.hex) ? t.u.toe : 0), 0), 150)
  for (const t of free('axis')) {
    assert.ok(t.u.hex.startsWith('A'))
    assert.ok(counters(s, t.u.hex).some(d => d.side === 'axis' && d.kind === 'regular'))
  }
  const full = start('fox', 'full')
  const columns = trucks(full, 'axis').filter(t => t.host && t.origin === 'german')
  assert.deepEqual(['light', 'medium', 'heavy'].map(k =>
    columns.reduce((n, t) => t.type === k ? n + t.u.toe : n, 0)), [20, 90, 15])
  const pool = holdings(full, 'axis').filter(d => d.stock.fuel >= 3000 && d.hex !== 'Tripoli')
  assert.equal(pool.length, 3)
  assert.equal(pool.reduce((n, d) => n + d.stock.fuel, 0), 9600)
})

test('§§62.31, 62.34 and 62.41 retain named truck lots and keep optional convoys outside Tobruk', () => {
  const s = start('crusader', 'full')
  const named = (side: Side, key: string) => ['light', 'medium', 'heavy'].map(k => trucks(s, side)
    .reduce((n, t) => t.host === key && t.type === k ? n + t.u.toe : n, 0))
  assert.deepEqual(named('cw', 'unit:cw:4-sa'), [2, 3, 1])
  for (const id of ['iiim', 'liim']) assert.deepEqual(named('axis', 'unit:it:' + id + '-tank-bn'), [2, 6, 0])
  for (const t of trucks(s, 'cw').filter(t => !t.host)) {
    assert.ok(distance(t.u.hex, 'C4807') > (t.u.id.includes(':air:') ? 0 : 5))
  }
})

test('§63.82–83 calculate the front from deployed Axis units and the actual sheet seam', () => {
  const s = start('last-chance', 'air')
  const compulsory = ['E3002', 'E2805', 'E2403']
  const front = new Set(compulsory)
  const x = (h: string) => 2 * cell(h).q + cell(h).row
  for (const u of Object.values(s.units)) {
    if (u.side !== 'axis' || ['truck', 'sgsu'].includes(u.kind)) continue
    for (const h of neighbors(u.hex)) if (isLand(h) && x(h) > x(u.hex)) front.add(h)
  }
  for (const h of compulsory) assert.ok(counters(s, h).some(d => d.side === 'cw'))
  for (const d of holdings(s, 'cw')) {
    if (d.stock.fuel === 20) assert.ok(front.has(d.hex))
    else assert.ok([...front].every(h => distance(h, d.hex) > (d.kind === 'depot' ? 3 : 2)))
  }
  for (const h of ['D3714', 'C4807']) {
    assert.ok(counters(s, h).some(d => d.kind === 'depot' && d.stock.fuel === 180))
  }
})

test('§59.45 forbids extra arrival cargo and rejects unassigned or wrong-side first-line groups', () => {
  const s = createGame({ mode: 'full' })
  const u = makeUnit('cw', { id: 'A', kind: 'infantry', toe: 4, cpa: 10, hex: 'C4807' })
  s.units[u.id] = u
  assert.throws(() => stock(s), /deployed scenario/)
  assert.throws(() => assignFirstLine(s, 'axis', [u], { medium: 1 }, 'x'), /No active formation/)
  s.phase = 'arrivals'
  const [id] = assignFirstLine(s, 'cw', [u], { medium: 1 }, 'return')
  assert.deepEqual(s.registers.transport.trucks[id].cargo, emptyStock())
  assert.equal(s.units[id].stock.fuel, 6)
})

test('§59.45 free cargo replaces the manifest without debiting a dump, tank or hidden group', () => {
  const m = new Match({ scenario: 'graziani', mode: 'full', seed: 1979 })
  const before = m.snapshot()
  const axis = m.port('axis')
  const cargo = trucks(before, 'axis').find(t => t.duty === 'cargo' && t.type === 'light')!.u
  const mounted = trucks(before, 'axis').find(t => t.duty === 'infantry')!.u
  const other = trucks(before, 'cw').find(t => t.duty === 'cargo')!.u
  const name = 'setup.load'
  assert.ok(axis.status().orders.includes(name))
  const illegal = (truck: string, cargo: Record<string, number>) =>
    assert.equal(axis.validate({ name, data: { truck, cargo } }).ok, false)
  illegal(cargo.id, { water: cargo.toe * 40, ammo: 1 })
  illegal(cargo.id, { fuel: -1 })
  illegal(cargo.id, { ammo: 0.5 })
  illegal(mounted.id, { fuel: 1 })
  illegal(other.id, { ammo: 1 })
  assert.equal(m.length, 0)
  m.submit({ actor: 'axis', name, data: { truck: cargo.id, cargo: { water: cargo.toe * 40 } } })
  m.submit({ actor: 'axis', name, data: { truck: cargo.id, cargo: { ammo: cargo.toe * 2 } } })
  const convoy = trucks(before, 'axis').find(t => t.duty === 'convoy' && t.type === 'heavy' && t.u.hex === 'Tripoli')!.u
  m.submit({ actor: 'axis', name, data: { truck: convoy.id, cargo: { fuel: convoy.toe * 250 } } })
  const after = m.snapshot()
  assert.deepEqual(after.registers.transport.trucks[cargo.id].cargo, { ...emptyStock(), ammo: cargo.toe * 2 })
  assert.deepEqual(after.registers.transport.trucks[convoy.id].cargo, { ...emptyStock(), fuel: convoy.toe * 250 })
  assert.deepEqual(after.units[cargo.id].stock, cargo.stock)
  assert.deepEqual(after.units[convoy.id].stock, convoy.stock)
  assert.deepEqual(after.depots, before.depots)
  assert.equal(axis.status().orders.includes('setup.bonusSupply'), false)
  m.submit({ actor: 'axis', name: 'pass' })
  illegal(cargo.id, { ammo: 0 })
  m.submit({ actor: 'cw', name: 'pass' })
  illegal(cargo.id, { ammo: 0 })
  assert.equal(Match.replay(m.log()).hash, m.hash)
})

test('§59.66B spends complete attached point allowances and leaves unassigned and mounted points out', () => {
  const m = new Match({ scenario: 'graziani', mode: 'land' })
  const fleet = trucks(m.snapshot(), 'axis')
  const { u } = fleet.find(t => t.duty === 'cargo' && t.u.toe > 1)!
  const name = 'setup.load'
  for (const cargo of [{ ammo: u.toe, fuel: 3 }, { fuel: 2 }, { stores: 1 }, { water: 1 }]) {
    assert.equal(m.validate({ actor: 'axis', name, data: { truck: u.id, cargo } }).ok, false)
  }
  for (const duty of ['convoy', 'infantry']) {
    const truck = fleet.find(t => t.duty === duty)!.u.id
    assert.equal(m.validate({ actor: 'axis', name, data: { truck, cargo: { ammo: 1 } } }).ok, false)
  }
  const cargo = { fuel: 3 * (u.toe - 1), ammo: 1 }
  m.submit({ actor: 'axis', name, data: { truck: u.id, cargo } })
  assert.deepEqual(m.snapshot().registers.transport.trucks[u.id].cargo, { ...emptyStock(), ...cargo })
  m.submit({ actor: 'axis', name, data: { truck: u.id, cargo: {} } })
  assert.deepEqual(m.snapshot().registers.transport.trucks[u.id].cargo, emptyStock())
})

test('§59.66C reserves and releases actual carriers, respects overfull sites and replays both sides', () => {
  const m = new Match({ scenario: 'graziani', mode: 'air' })
  const name = 'setup.bonusSupply'
  const before = m.snapshot()
  const air = 'truck:axis:air:2:medium:0'
  const road = 'truck:axis:convoy:0:medium:0'
  const issue = (truck: string, kind: string) => m.submit({ actor: 'axis', name, data: { truck, kind } })
  assert.throws(() => issue(road, 'depot'), /Ineligible pool/)
  issue(air, 'depot')
  const opening = m.snapshot()
  const id = opening.registers.transport.trucks[air].host!
  assert.equal(opening.depots[id].kind, 'depot')
  assert.deepEqual(opening.depots[id].stock, { ...emptyStock(), ammo: 40, fuel: 180 })
  assert.equal(opening.registers.supply.received.axis, before.registers.supply.received.axis + 1)
  assert.throws(() => issue(air, 'regular'), /unassigned/)
  assert.throws(() => m.submit({ actor: 'axis', name: 'setup.returnSupply', data: { depot: 'depot:axis:1' } }), /optional/)
  m.submit({ actor: 'axis', name: 'setup.returnSupply', data: { depot: id } })
  assert.deepEqual(m.snapshot().depots, before.depots)
  assert.equal(m.snapshot().registers.supply.received.axis, before.registers.supply.received.axis)
  issue(air, 'regular')
  assert.throws(() => issue(air, 'regular'), /Insufficient/)
  issue(road, 'regular')
  const loaded = m.snapshot()
  assert.equal(loaded.units[air].toe, 20)
  assert.equal(loaded.units[road].toe, 150)
  for (const t of trucks(loaded, 'axis').filter(t => t.duty === 'supply')) {
    const d = loaded.depots[t.host!]
    assert.equal(d.hex, t.u.hex)
    assert.equal(t.u.toe, 30)
    assert.deepEqual(d.stock, { ...emptyStock(), ammo: 40, fuel: 60 })
  }
  assert.deepEqual(sum(loaded, 'axis').slice(2, 4), [655, 1231])
  m.submit({ actor: 'axis', name: 'pass' })
  const previous = m.hash
  assert.throws(() => m.submit({ actor: 'cw', name, data: {
    truck: 'truck:cw:convoy:2:medium:0', kind: 'regular',
  } }), /stack is full/)
  assert.equal(m.hash, previous)
  m.submit({ actor: 'cw', name, data: { truck: 'truck:cw:air:3:medium:0', kind: 'depot' } })
  m.submit({ actor: 'cw', name: 'pass' })
  assert.equal(Match.replay(JSON.parse(JSON.stringify(m.log()))).hash, m.hash)
})

test('§§59.43–44, 59.66C combine only same-category motorization points at the same site', () => {
  const m = new Match({ scenario: 'last-chance', mode: 'air' })
  const name = 'setup.convoy'
  const truck = 'truck:axis:air:1:medium:0'
  const road = 'truck:axis:convoy:0:medium:0'
  const move = (truck: string, to: string, points: number) =>
    m.submit({ actor: 'axis', name, data: { truck, to, points } })
  const depot = () => m.submit({ actor: 'axis', name: 'setup.bonusSupply', data: {
    truck: 'truck:axis:air:1:medium:1', kind: 'depot',
  } })
  assert.throws(() => move(truck, 'D3132', 17), /air facility/)
  assert.throws(() => move(road, 'E3002', 1), /Enemy site/)
  assert.throws(() => move(road, 'D9999', 1), /Illegal convoy/)
  assert.throws(() => move(road, 'D3520', 32), /Insufficient/)
  move(road, 'D3520', 17)
  assert.throws(depot, /Insufficient/)
  move(truck, 'D3520', 17)
  depot()
  const s = m.snapshot()
  const carriers = trucks(s, 'axis').filter(t => t.duty === 'supply')
  assert.deepEqual(carriers.map(t => t.u.toe).sort((a, b) => a - b), [17, 33])
  assert.ok(carriers.every(t => t.u.hex === 'D3520' && t.u.id.includes(':air:')))
  assert.equal(trucks(s, 'axis').reduce((sum, t) => sum + t.u.toe, 0), 752 + 525)
  assert.equal(Match.replay(m.log()).hash, m.hash)
})

test('§59.42 reassigns first-line points only within their printed allotment and only for complete units', () => {
  const m = new Match({ scenario: 'graziani', mode: 'full' })
  const target = 'unit:it:129th-infantry-bn'
  const truck = 'truck:axis:line:0:2'
  const before = m.snapshot()
  const mount = (truck: string, points: number) => m.submit({ actor: 'axis', name: 'setup.firstLine',
    data: { duty: 'infantry', trucks: [{ truck, points }], target } })
  assert.throws(() => mount(truck, 4), /whole unit/)
  assert.throws(() => mount('truck:axis:line:1:2', 5), /allotment/)
  assert.throws(() => mount('truck:axis:convoy:0:medium:0', 5), /allotment/)
  mount(truck, 5)
  const after = m.snapshot()
  const v = trucks(after, 'axis').find(t => t.host === target && t.duty === 'infantry')!
  assert.equal(after.units[target].motorized, true)
  assert.equal(v.u.toe, 5)
  assert.deepEqual(v.cargo, emptyStock())
  assert.equal(v.u.stock.fuel + after.units[truck].stock.fuel, before.units[truck].stock.fuel)
  assert.equal(v.u.hex, after.units[target].hex)
  assert.deepEqual(sum(after, 'axis'), sum(before, 'axis'))
  m.submit({ actor: 'axis', name: 'setup.dismount', data: { unit: target } })
  const off = m.snapshot()
  assert.equal(off.units[target].motorized, false)
  assert.equal(off.units[target].cpa, before.units[target].cpa)
  assert.equal(off.registers.transport.trucks[v.u.id].duty, 'cargo')
  assert.equal(off.registers.transport.trucks[v.u.id].host, target)
  assert.equal(Match.replay(m.log()).hash, m.hash)
})

test('§32.54 historical motorization has priority even when abstract manifests can be revised', () => {
  const m = new Match({ scenario: 'graziani', mode: 'land' })
  const actor = 'axis'
  const name = 'setup.firstLine'
  const target = 'unit:it:i-libyan-mtr-bn'
  m.submit({ actor, name: 'setup.dismount', data: { unit: target } })
  assert.throws(() => m.submit({ actor, name, data: {
    duty: 'infantry', trucks: [{ truck: 'truck:axis:line:0:1', points: 5 }], target: 'unit:it:129th-infantry-bn',
  } }), /historically motorized/)
  m.submit({ actor, name, data: { target, duty: 'infantry', trucks: [{ truck: 'truck:axis:line:6:1' }] } })
  assert.equal(m.snapshot().units[target].motorized, true)
})

test('§§59.52–53, 60.34 reject illegal allocation edits and preserve forced and hidden stock', () => {
  const m = new Match({ scenario: 'graziani', mode: 'full' })
  const before = m.snapshot()
  const plan = m.port('axis').view().openingSupplies!
  assert.deepEqual(plan, before.world!.openingSupplies!.axis)
  const [fixed, dump, dummy, air, second] = [0, 5, 7, 10, 11].map(i => plan[i].id)
  const change = (changes: {id: string, hex?: string, stock?: Record<string, number>}[]) =>
    m.submit({ actor: 'axis', name: 'setup.supplies', data: { changes } })
  assert.throws(() => change([{ id: fixed, hex: 'C4102' }]), /no choice/)
  assert.throws(() => change([{ id: dump, hex: 'C4102' }]), /capacity/)
  assert.throws(() => change([{ id: dummy, hex: 'C4507' }]), /dummy/)
  assert.throws(() => change([{ id: dump, stock: { ammo: 9 } }]), /pooled/)
  assert.throws(() => change([{ id: air, stock: { ammo: 200 } }]), /balance/)
  assert.throws(() => change([{ id: 'allocation:cw:1', hex: 'D2903' }]), /friendly/)
  assert.equal(m.length, 0)
  change([{ id: dummy, hex: 'C4102' }, { id: air, stock: { ammo: 200 } }, { id: second, stock: { ammo: 100 } }])
  const s = m.snapshot()
  assert.equal(counters(s, 'C4102')[0].kind, 'dummy')
  assert.equal(counters(s, 'B5504')[0].stock.ammo, 200)
  assert.deepEqual(sum(s, 'axis'), sum(before, 'axis'))
  assert.deepEqual(holdings(s, 'cw'), holdings(before, 'cw'))
  assert.deepEqual(s.registers.supply.excess, before.registers.supply.excess)
  m.submit({ actor: 'axis', name: 'pass' })
  m.submit({ actor: 'cw', name: 'pass' })
  assert.equal(m.snapshot().world!.openingSupplies, undefined)
  assert.equal(Match.replay(m.log()).hash, m.hash)
})

test('§61.36 supports atomic swaps and keeps air and land shares independent at a merged dump', () => {
  const m = new Match({ scenario: 'tobruk', mode: 'full' })
  m.submit({ actor: 'axis', name: 'pass' })
  const before = m.snapshot()
  const plan = before.world!.openingSupplies!.cw
  const change = (changes: {id: string, hex?: string, stock?: Record<string, number>}[]) =>
    m.submit({ actor: 'cw', name: 'setup.supplies', data: { changes } })
  const [a, b, c] = plan.slice(2, 5)
  const shift = (x: number, y: number, z: number) => [
    { id: a.id, stock: { ammo: x } }, { id: b.id, stock: { ammo: y } }, { id: c.id, stock: { ammo: z } },
  ]
  assert.throws(() => change(shift(426, 53, 88)), /limits/)
  assert.throws(() => change(shift(425, 49, 93)), /limits/)
  assert.throws(() => change([{ id: plan[7].id, hex: plan[13].hex }]), /distinct|merge/)
  change([...shift(425, 54, 88), { id: plan[7].id, hex: plan[13].hex }, { id: plan[13].id, hex: plan[7].hex }])
  const s = m.snapshot()
  const air = plan.find(d => d.row === 4 && d.hex === a.hex)!
  assert.equal(counters(s, a.hex).length, 1)
  assert.equal(counters(s, a.hex)[0].stock.ammo, 425 + air.stock.ammo)
  assert.equal(counters(s, plan[7].hex)[0].kind, 'dummy')
  assert.equal(counters(s, plan[13].hex)[0].kind, 'dump')
  assert.deepEqual(sum(before, 'cw'), sum(s, 'cw'))
})

test('§§62.45, 63.35 and 63.45 enforce named sites, per-pool shares and regional counts', () => {
  const m = new Match({ scenario: 'crusader', mode: 'full' })
  const actor = 'axis', name = 'setup.supplies'
  const a = (n: number, hex: string) => ({ id: 'allocation:axis:' + n, hex })
  assert.throws(() => m.submit({ actor, name, data: { changes: [a(7, 'B4932')] } }), /named sites/)
  m.submit({ actor, name, data: { changes: [a(7, 'B4920'), a(9, 'B4933')] } })
  const end = new Match({ scenario: 'last-chance', mode: 'full' })
  const fuel = (n: number, fuel: number) => ({ id: 'allocation:axis:' + n, stock: { fuel } })
  assert.throws(() => end.submit({ actor, name, data: { changes: [fuel(1, 1321), fuel(2, 679)] } }), /third/)
  assert.throws(() => end.submit({ actor, name, data: { changes: [fuel(5, 168), fuel(6, 166)] } }), /third/)
  assert.throws(() => end.submit({ actor, name, data: { changes: [a(8, 'D2909'), a(9, 'D2814')] } }), /five dumps/)
  end.submit({ actor, name, data: { changes: [a(8, 'D2909'), fuel(1, 1320), fuel(2, 680)] } })
  end.submit({ actor, name: 'pass' })
  assert.throws(() => end.submit({ actor: 'cw', name, data: {
    changes: [{ id: 'allocation:cw:6', hex: 'E2806' }],
  } }), /compulsory/)
  end.submit({ actor: 'cw', name, data: { changes: [{ id: 'allocation:cw:9', hex: 'E2806' }] } })
  const s = end.snapshot()
  assert.equal(counters(s, 'E2806')[0].stock.fuel, 600)
  assert.deepEqual(counters(s, 'E3109')[0].stock, emptyStock())
  assert.equal(Match.replay(end.log()).hash, end.hash)
})
