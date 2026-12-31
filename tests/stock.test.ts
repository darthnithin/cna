import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame } from '../src/engine.ts'
import { emptyStock, modes, scenarios, sides, type Game, type Mode, type ScenarioId, type Side } from '../src/model.ts'
import { addDepot, ammoCapacity, assertCapacity, deposit, tankCapacity } from '../src/rules/supply.ts'
import { checkCapacity } from '../src/rules/transport.ts'
import { deploy } from '../src/setup/deployment.ts'
import { ground } from '../src/setup/ground.ts'
import { historicalMotorization } from '../src/setup/oa.ts'
import { skies } from '../src/setup/skies.ts'
import { assignFirstLine, stock } from '../src/setup/stock.ts'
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
