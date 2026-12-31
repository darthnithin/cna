import { test } from 'node:test'
import assert from 'node:assert/strict'
import { act, advance, fixture } from '../src/testing.ts'
import { lose, makeUnit } from '../src/units.ts'
import type { Game, Side, UnitKind } from '../src/model.ts'
import { breakdown, breakdownChecks, canTravel, destroyed, immobilize, replacementStack, resolveVehicleCapture, travel, travelLot } from '../src/rules/breakdown.ts'
import { receiveRepaired } from '../src/rules/forces.ts'
import { createGame } from '../src/engine.ts'
import { issue } from '../src/registry.ts'
import { breakdown as commands, dispatchOptions, resolveWear } from '../src/play/breakdown.ts'
import { inspectZoc } from '../src/play/prisoners.ts'
import { movementProbe } from '../src/play/movement.ts'
import { counterBlocks } from '../src/setup/oa.ts'
import intervals from '../data/tables/breakdown.json' with { type: 'json' }
import repairs from '../data/tables/vehicle-repair.json' with { type: 'json' }
import wrecks from '../data/tables/destroyed-tank-repair.json' with { type: 'json' }

const state = (s: Game) => s.registers.breakdown
const marks = (s: Game) => Object.values(state(s).markers)
const add = (s: Game, id: string, toe: number, kind: UnitKind = 'armor', hex = 'C4807', side: Side = 'axis') =>
  s.units[id] = makeUnit(side, { id, toe, kind, hex, cpa: kind === 'recovery' ? 25 : 20 })
const check = (s: Game, key: string, d66: number, threatened: string[] = []) =>
  act(s, 'breakdown.check', s.units[key].side, { unit: key, dice: [Math.floor(d66 / 10), d66 % 10], threatened })
const prepare = (s: Game, marker: string, points: number, extra: object = {}) =>
  act(s, 'breakdown.prepare', s.phasing!, { parts: [{ marker, points }], field: false, enemyZone: false, ...extra })
const roll = (s: Game, ...dice: number[]) => act(s, 'breakdown.roll', s.phasing!, { dice })

test('§21.34 worked example uses independent ordered dice and cumulative BAR + heat', () => {
  let s = fixture('setup')
  add(s, 'trucks', 30, 'truck')
  add(s, 'crusaders', 20)
  s = act(s, 'breakdown.profile', 'axis', { unit: 'crusaders', model: 'Crusader I', bar: 1 })
  s.weather.C = 'hot'
  s.phase = 'movement'
  for (const u of Object.values(s.units)) travel(s, u, 35, 20, 0)
  s.phase = 'breakdown'
  assert.throws(() => advance(s), /breakdown/i)
  s = check(s, 'trucks', 33)
  assert.equal(s.units.trucks.toe, 27)
  assert.throws(() => advance(s), /breakdown/i)
  s = check(s, 'crusaders', 61)
  assert.equal(s.units.crusaders.toe, 13)
  assert.deepEqual(marks(s).map(m => [m.kind, m.points]), [['truck', 3], ['tank', 7]])
  assert.equal(advance(s).phase, 'position')
})

test('§21.38 every d66 is defined, each column monotone, 71+ caps before BAR', () => {
  const totals: number[] = []
  for (const bp of [4, 11, 21, 31, 41, 51, 61, 71, 100]) {
    const s = fixture('breakdown')
    const u = add(s, 'A', 100)
    travel(s, u, bp, 5, 0)
    let prev = 0, total = 0
    for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) {
      const qty = 100 - check(s, 'A', 10 * a + b).units.A.toe
      const column = intervals.columns.find(c => bp >= c.min && (c.max === null || bp <= c.max))!.id
      const expected = intervals.rows.find(r => r.column === column && 10 * a + b >= r.dice.from && 10 * a + b <= r.dice.to)!
      assert.equal(qty, expected.percent === 33 ? 34 : expected.percent)
      assert([0, 10, 25, 34, 50, 75].includes(qty) && qty >= prev)
      prev = qty
      total += qty
    }
    totals.push(total)
    assert.equal(s.units.A.toe, 100, 'queries never mutate the source state')
  }
  assert.equal(totals[7], totals[8])
  for (let i = 1; i < 8; i++) assert(totals[i] > totals[i - 1])
})

test('§21.25 points persist into the other player turn, late retreats check before leaving', () => {
  let s = fixture('setup')
  add(s, 'M', 9)
  assert.throws(() => act(s, 'breakdown.profile', 'axis', { unit: 'M', model: 'M13/40', bar: 2 }), /Errata/)
  s = act(s, 'breakdown.profile', 'axis', { unit: 'M', model: 'M13/40', bar: 1 })
  s.phase = 'breakdown'
  travel(s, s.units.M, 15, 8, 0)
  s = check(s, 'M', 11)
  assert.equal(state(s).wear.M.last, 3)
  travel(s, s.units.M, 2, 1, 0)
  assert.throws(() => check(s, 'M', 66))
  s = advance(s)
  s.phase = 'retreat'
  s.phasing = 'cw'
  travel(s, s.units.M, 10, 4, 0)
  assert(!canTravel(s, s.units.M))
  assert.throws(() => advance(s), /breakdown/i)
  s = check(s, 'M', 66)
  assert.equal(s.units.M.toe, 4)
  assert.equal(state(s).wear.M.bp, 27)
  s.phase = 'stageEnd'
  breakdown.leave!(s)
  assert.deepEqual(state(s).wear, {})
})

test('§21.11 exceptions, §21.27 hard minimum, §21.35 solo and §29.45 exactly half in sand', () => {
  let s = fixture('breakdown')
  for (const kind of ['hq', 'gun', 'infantry', 'engineer'] as const)
    travel(s, add(s, kind, 3, kind), 90, 3, 0)
  assert.deepEqual(state(s).wear, {})
  travel(s, add(s, 'A', 1), 3, 2, 2)
  assert.throws(() => check(s, 'A', 66))
  travel(s, s.units.A, 0.5, 2, 0)
  s = check(s, 'A', 33)
  assert.equal(state(s).wear.A.last, 2)
  assert.equal(s.units.A.toe, 1)
  s.logistics = false
  travel(s, add(s, 'mot', 10, 'truck'), 90, 5, 0)
  assert(!state(s).wear.mot)
})

test('§21.36 combines same BAR stacks and allocates losses proportionally, §21.41 splits the marker', () => {
  let s = fixture('movement')
  for (const u of [add(s, 'A', 6), add(s, 'B', 2)]) {
    travel(s, u, 31, 2, 0)
    u.hex = 'C4808'
  }
  s.phase = 'breakdown'
  s = check(s, 'A', 65, ['A'])
  assert.equal(s.units.A.toe, 3)
  assert.equal(s.units.B.toe, 1)
  assert.deepEqual(marks(s).map(m => [m.hex, m.points]), [['C4807', 2], ['C4808', 1], ['C4808', 1]])
  assert.throws(() => check(s, 'B', 66))
})

test('§21.63 partial tow separates markers and onboard fuel, §22.13 blocks repair after towing', () => {
  let s = fixture('towing')
  const u = add(s, 'A', 4)
  u.stock.fuel = 40
  immobilize(s, u, 4, u.hex)
  assert.equal(u.status, 'eliminated')
  assert.deepEqual(state(s).depleted, ['A'])
  assert.equal(u.stock.fuel, 0)
  const d = { parts: [{ marker: 'M1', points: 2 }], path: [{ to: 'C4808' }], clearTowardNearest: true }
  assert.throws(() => act(s, 'breakdown.tow', 'axis', { ...d, path: [{ to: 'C4810' }] }))
  s = act(s, 'breakdown.tow', 'axis', d)
  assert.deepEqual(marks(s).map(m => [m.hex, m.towed, m.points, m.fuel]), [['C4807', false, 2, 20], ['C4808', true, 2, 20]])
  s = advance(s)
  assert.throws(() => prepare(s, 'M2', 1), /towed/)
  s.phase = 'stageEnd'
  breakdown.leave!(s)
  assert(!state(s).markers.M2.towed)
})

test('§§21.52, 14.52 adjacent capture differs from entry, protected vehicles are safe', () => {
  let s = fixture('movement')
  add(s, 'A', 4)
  const b = add(s, 'B', 8, 'armor', 'C4808', 'cw')
  immobilize(s, b, 2, b.hex)
  destroyed(s, b, 1)
  const take = (marker: string, scrap = false) => act(s, 'breakdown.capture', 'axis', {
    unit: 'A', marker, scrap, unprotectedAndReachable: true,
  })
  assert.throws(() => take('M1'), /Defended/)
  b.hex = 'C4809'
  s = take('M1')
  assert.equal(state(s).markers.M1.side, 'axis')
  assert.throws(() => take('M2', true), /Enter/)
  s.units.A.hex = 'C4808'
  s = take('M2', true)
  assert.equal(marks(s).length, 1)
})

test('§22.42 prepays all repairs before rolling. A failed or junked result still consumes supply', () => {
  let s = fixture('repair')
  const u = add(s, 'A', 8, 'armor', 'Tripoli')
  s.depots.work = { id: 'work', side: 'axis', hex: u.hex, kind: 'dump', stock: { ammo: 0, water: 0, fuel: 10, stores: 6 } }
  destroyed(s, u, 4)
  assert.throws(() => prepare(s, 'M1', 4), /stores/)
  assert.equal(s.depots.work.stock.fuel, 10)
  s = prepare(s, 'M1', 3)
  assert.equal(s.depots.work.stock.fuel, 4)
  assert.equal(s.depots.work.stock.stores, 0)
  assert.throws(() => advance(s), /prepaid/)
  assert.throws(() => roll(s, 2, 6), /dice/)
  s = roll(s, 3, 4, 6)
  assert.equal(state(s).markers.M1.points, 2)
  assert.throws(() => prepare(s, 'M1', 1))
  const repaired = Object.values(s.registers.forces.lots)
  assert.deepEqual(repaired.map(l => [l.kind, l.ready, l.quantity, l.hex]), [['tank', true, 1, 'Tripoli']])
})

test('§22.34 damage uses levels lost, not remaining fort level. Major repair ignores weather and enemy ZOC', () => {
  let s = fixture('setup', { phasing: 'cw' })
  s = act(s, 'breakdown.seed', 'cw', { hex: 'E3613', kind: 'tank', model: 'M13/40', origin: 'italian', points: 8 })
  s.phase = 'repair'
  s.weather.E = 'sand'
  s.registers.engineering.sites.E3613.fort = 2
  assert.throws(() => prepare(s, 'M1', 8, { field: true }), /Storm/)
  s = roll(prepare(s, 'M1', 8, { enemyZone: true }), 1)
  assert.equal(state(s).markers.M1.points, 4)
})

test('§§22.62–66 squadron repairs native wrecks only and cannot both tow and repair', () => {
  let s = fixture('repair', { phasing: 'cw' })
  const q = add(s, 'Q', 1, 'recovery', 'E3613', 'cw')
  const u = add(s, 'A', 5, 'armor', q.hex, 'cw')
  destroyed(s, u, 3)
  const field = { field: true, squad: q.id }
  assert.throws(() => prepare(s, 'M1', 3, { field: true }), /squadron/)
  s = roll(prepare(s, 'M1', 3, field), 1, 2, 6)
  assert.equal(state(s).markers.M1.points, 2)
  s.phase = 'towing'
  const tow = { parts: [{ marker: 'M1', points: 2 }], squad: 'Q', path: [{ to: 'E3614' }], clearTowardNearest: true }
  assert.throws(() => act(s, 'breakdown.tow', 'cw', tow), /already used/)
  s.phase = 'turnEnd'
  breakdown.leave!(s)
  s.phase = 'towing'
  s = act(s, 'breakdown.tow', 'cw', tow)
  assert.equal(s.units.Q.hex, 'E3614')
  assert.equal(state(s).markers.M1.hex, 'E3614')
})

test('§62.32 Crusader repair shop tanks cannot start until the second OpStage', () => {
  let s = fixture('setup', { scenario: 'crusader', turn: 57, stage: 3, phasing: 'cw' })
  s = act(s, 'breakdown.seed', 'cw', { hex: 'E3613', kind: 'tank', model: 'Matilda', origin: 'cw', points: 7 })
  s.phase = 'repair'
  assert.throws(() => prepare(s, 'M1', 7), /unavailable/)
  s.phase = 'stageEnd'
  breakdown.leave!(s)
  s.phase = 'repair'
  s = roll(prepare(s, 'M1', 7), 1)
  assert.equal(state(s).markers.M1.points, 1)
})

test('§§8, 21 a real route triggers a private, mandatory check at the destination', () => {
  let s = fixture('setup')
  s = act(s, 'unit.add', 'axis', { id: 'A', toe: 8, kind: 'armor', hex: 'C4807', cpa: 25, fuelRate: 1, stock: { fuel: 20 } })
  s.phase = 'movement'
  s = advance(act(s, 'movement.move', 'axis', { unit: 'A', path: [{ to: 'C4808' }] }))
  assert.equal(s.phase, 'breakdown')
  assert.deepEqual(breakdownChecks(s, 'cw'), [])
  assert.deepEqual(breakdownChecks(s, 'axis'), [{
    unit: 'A', units: ['A'], hex: 'C4808', type: 'tank', bar: 0, points: 8, column: 1, range: '4–10',
  }])
  assert.throws(() => act(s, 'breakdown.check', 'cw', { unit: 'A', dice: [1, 1] }))
  s = check(s, 'A', 66)
  assert.equal(s.units.A.toe, 5)
  assert.equal(state(s).markers.M1.points, 3)
  assert.equal(s.units.A.stock.fuel + state(s).markers.M1.fuel, 12)
  assert.deepEqual(breakdownChecks(s, 'axis'), [])
})

test('§21.25 a replacement lot reusing an exhausted ID starts at zero BP', () => {
  const s = match()
  s.phase = 'trucks'
  s.phasing = 'cw'
  const original = receiveRepaired(s, 'cw', 'E3613', 'tank', 'Sherman', 1)
  travelLot(s, original, 11, 10, 0)
  issue(s, 'breakdown.check', 'cw', { unit: '#R:' + original, dice: [6, 6] })
  assert.equal(s.registers.forces.lots[original], undefined)
  assert.equal(state(s).wear['#R:' + original], undefined)
  const opposing = receiveRepaired(s, 'axis', 'C4807', 'tank', 'PzIII', 1)
  assert.notEqual(opposing, original)
  const next = receiveRepaired(s, 'cw', 'E3613', 'tank', 'Sherman', 1)
  assert.equal(next, original)
  travelLot(s, next, 4, 2, 0)
  assert.equal(breakdownChecks(s, 'cw')[0].column, 1)
})

test('§§20.45, 21.11 delivered tank points incur wear before reaching a recipient', () => {
  let s = fixture('repair', { phasing: 'cw' })
  add(s, 'A', 2, 'armor', 'E3614', 'cw')
  const lot = receiveRepaired(s, 'cw', 'E3613', 'tank', 'Sherman', 6)
  s = act(s, 'forces.designate', 'cw', { unit: 'A', lot })
  s.phase = 'trucks'
  const payload = { lot, to: 'E3614', cp: 4, bp: 4, fuelRate: 1 }
  s = act(s, 'forces.deliver', 'cw', payload)
  assert.throws(() => advance(s), /breakdown/i)
  assert.throws(() => act(s, 'forces.deliver', 'cw', { ...payload, to: 'E3615' }))
  const [group] = breakdownChecks(s, 'cw')
  assert.equal(group.unit, '#R:' + lot)
  s = act(s, 'breakdown.check', 'cw', { unit: group.unit, dice: [6, 6] })
  assert.equal(s.registers.forces.lots[lot].quantity, 4)
  assert.equal(state(s).markers.M1.points, 2)
  assert.equal(state(s).markers.M1.hex, 'E3614')
})

test('§§8.89, 21.67 ordinary western towing takes six stages to Tripoli with no repair while in transit', () => {
  let s = fixture('setup')
  s = act(s, 'breakdown.seed', 'axis', { kind: 'tank', model: 'PzIII', origin: 'german', points: 2, hex: 'A2802' })
  const tow = { parts: [{ marker: 'M1', points: 2 }], path: 'Tripoli', clearTowardNearest: true }
  for (let i = 1; i <= 6; i++) {
    s.phase = 'towing'
    s = act(s, 'breakdown.tow', 'axis', tow)
    assert.throws(() => act(s, 'breakdown.tow', 'axis', tow), /towed/)
    s.phase = 'stageEnd'
    breakdown.leave!(s)
    if (i === 3) assert.equal(state(s).markers.M1.hex, 'Tripolitania')
    if (i <= 2 || i === 4 || i === 5) {
      s.phase = 'repair'
      assert.throws(() => prepare(s, 'M1', 1), /transit/)
    }
  }
  assert.equal(state(s).markers.M1.hex, 'Tripoli')
})

test('§22.63 unescorted recovery squadron returns no sooner than eight turns later', () => {
  let s = fixture('movement', { turn: 19 })
  add(s, 'A', 4)
  add(s, 'Q', 1, 'recovery', 'C4808', 'cw')
  s = act(s, 'breakdown.overrun', 'axis', { unit: 'A', squad: 'Q', inZone: true })
  assert.equal(s.units.Q.status, 'eliminated')
  s.phase = 'arrivals'
  s.turn = 26
  const request = { squad: 'Q', hex: 'E3613' }
  assert.throws(() => act(s, 'breakdown.return', 'cw', request))
  s.turn = 27
  s = act(s, 'breakdown.return', 'cw', request)
  assert.equal(s.units.Q.status, 'active')
  assert.equal(s.units.Q.hex, 'E3613')
  assert.throws(() => act(s, 'breakdown.return', 'cw', request))
})

test('§61.38 refit and repair yield trained replacement points and allow 75% release', () => {
  let s = fixture('setup', { scenario: 'tobruk', turn: 26, stage: 3, phasing: 'cw' })
  add(s, 'A', 8, 'armor', 'E3613', 'cw')
  s = act(s, 'forces.profile', 'cw', { unit: 'A', seventhArmored: true })
  s = advance(act(s, 'breakdown.refit', 'cw', { unit: 'A' }))
  s.phase = 'repair'
  s.phasing = 'cw'
  s = roll(prepare(s, 'M1', 8), 1)
  const [lot] = Object.keys(s.registers.forces.lots)
  assert.equal(s.registers.forces.lots[lot].ready, true)
  s.turn = 27
  s.stage = 1
  s.phase = 'reorganization'
  s = act(s, 'forces.designate', 'cw', { unit: 'A', lot })
  s = act(s, 'forces.absorb', 'cw', { unit: 'A', lot, quantity: 6 })
  s = act(s, 'forces.release', 'cw', { unit: 'A' })
  assert.equal(s.units.A.status, 'active')
  assert.equal(s.units.A.toe, 6)
  assert.equal(s.units.A.cp, 3)
  assert.deepEqual(state(s).depleted, [])
  assert.deepEqual(s.registers.forces.held, {})
})

function match(scenario: Game['scenario'] = 'last-chance', seed = 30) {
  const s = createGame({ scenario })
  s.world = { seed, draws: 0, control: {} }
  return s
}
const play = (s: Game, name: string, owner: Side, data: unknown) => {
  const action = commands.plays.find(p => p.name === 'breakdown.' + name)!
  assert(action.phases.includes(s.phase))
  action.run(s, owner, data)
}
const part = (marker: string, points: number) => ({ parts: [{ marker, points }] })
const seedLot = (s: Game, owner: Side, hex: string, points: number, destroyed = false) =>
  issue(s, 'breakdown.seed', owner, { hex, kind: 'tank', model: 'tank',
    origin: owner === 'axis' ? 'german' : 'cw', points, destroyed })

test('world §§60–63 seed the printed disabled lots and the missing recovery counters only when due', () => {
  for (const scenario of ['campaign', 'graziani', 'italian', 'crusader', 'last-chance', 'long-retreat'] as const) {
    const s = match(scenario)
    commands.enter!(s)
    const early = ['campaign', 'graziani', 'italian'].includes(scenario)
    assert.deepEqual(marks(s).map(m => m.points), early ? [2, 1] : scenario === 'crusader' ? [3, 15, 18, 7, 8] : [3, 1])
    assert(marks(s).every(m => m.held === (scenario === 'crusader')))
    const crews = Object.values(s.units).filter(u => u.kind === 'recovery')
    assert.equal(crews.length, early ? 0 : 4)
    assert(crews.every(u => u.stacking === 0 && u.cpa === 25 && u.stock.fuel === 5))
  }
  const s = match('campaign')
  s.phase = 'arrivals'
  s.turn = 24
  s.stage = 3
  commands.enter!(s)
  assert.equal(s.units['recovery:de:M'].hex, 'Tripoli')
  s.turn = 29
  s.stage = 2
  commands.enter!(s)
  assert.equal(s.units['recovery:cw:A'].hex, 'E1730')
  assert.equal(Object.keys(s.units).length, 4)
})

test('world §61.38, R-164 keeps a depleted 4 RTR shell and leaves the reassigned 6 RTR operational', () => {
  const s = match('tobruk')
  const u = add(s, 'unit:cw:4-rtr', 10, 'armor', 'E3613', 'cw')
  u.stock.ammo = 30
  const other = add(s, 'unit:cw:6-rtr', 5, 'armor', 'A2022', 'cw')
  s.registers.oa = { [u.id]: { code: 'g', holdings: [{ weapon: 'weapon:cw:matilda-mk-ii', points: 10 }] } }
  commands.enter!(s)
  assert.equal(u.toe, 0)
  assert.equal(u.status, 'active')
  assert.equal(u.stock.ammo, 0)
  assert.equal(other.toe, 5)
  assert.deepEqual(state(s).depleted, [u.id])
  assert.deepEqual(marks(s).map(m => [m.model, m.points]), [['weapon:cw:matilda-mk-ii', 10]])
  assert.equal(s.units['recovery:de:M'].hex, 'Tripolitania')
})

test('world §21.28–36 separates mixed equipment by BAR and debits the selected O/A models reproducibly', () => {
  const s = match()
  const u = add(s, 'unit:cw:3-hus', 8, 'armor', 'C4807', 'cw')
  s.registers.oa = { [u.id]: { code: 'g', holdings: [
    { weapon: 'weapon:cw:a9-cruiser', points: 2 },
    { weapon: 'weapon:cw:a10-cruiser', points: 4 },
    { weapon: 'weapon:cw:sherman', points: 2 },
  ] } }
  s.phase = 'movement'
  travel(s, u, 4, 4, 0)
  u.hex = 'C4806'
  const groups = breakdownChecks(s, 'cw')
  assert.deepEqual(groups.map(g => [g.bar, g.points]), [[1, 6], [0, 2]])
  assert.equal(s.world!.draws, 0)
  s.phase = 'breakdown'
  const copy = structuredClone(s)
  commands.auto!(s)
  commands.auto!(copy)
  assert.deepEqual(s, copy)
  assert.equal(s.world!.draws, 4)
  assert.deepEqual(breakdownChecks(s, 'cw'), [])
  assert.deepEqual(counterBlocks(s, u).slice(0, 2).map(b => b.points), [1, 2])
  assert.equal(u.toe + marks(s).reduce((n, m) => n + m.points, 0), 8)
  assert(marks(s).every(m => m.hex === 'C4806'))
  commands.auto!(s)
  assert.equal(s.world!.draws, 4)
})

test('world §4.49 changes German BAR at GT31, R-125 distinguishes carriers and armoured cars', () => {
  const s = match('tobruk')
  const pz = add(s, 'unit:de:i-5-pz-bn', 3)
  const car = add(s, 'unit:cw:11-hus', 5, 'recce', 'C4807', 'cw')
  const scout = add(s, 'unit:cw:51-recce', 5, 'recce', 'C4807', 'cw')
  s.registers.oa = {
    [pz.id]: { code: 'f', holdings: [{ weapon: 'weapon:de:pz-iii-h', points: 3 }] },
    [car.id]: { code: 'll', holdings: [{ weapon: 'armoured-car', points: 5 }] },
    [scout.id]: { code: 'll', holdings: [{ weapon: 'recce', points: 5 }] },
  }
  s.phase = 'breakdown'
  for (const u of Object.values(s.units)) travel(s, u, 12, 10, 0)
  assert.deepEqual(breakdownChecks(s, 'cw').map(g => g.bar), [-1, 0])
  assert.equal(breakdownChecks(s, 'axis')[0].bar, 1)
  s.turn = 31
  assert.equal(breakdownChecks(s, 'axis')[0].bar, 0)
})

test('world §21.41 determines exposed departure before the enemy leaves and respects an intervening screen', () => {
  for (const screen of [false, true]) {
    const s = match()
    const u = add(s, 'A', 6, 'armor', 'D2010', 'cw')
    const v = add(s, 'B', 12, 'infantry', 'D2012')
    v.stacking = 2
    if (screen) add(s, 'C', 1, 'infantry', 'D2011', 'cw')
    s.phase = 'movement'
    travel(s, u, 4, 4, 0)
    u.hex = 'D2009'
    v.hex = 'D2022'
    s.phase = 'breakdown'
    resolveWear(s)
    assert.equal(u.toe, 4)
    assert.deepEqual(marks(s).map(m => m.hex), screen ? ['D2009'] : ['D2010', 'D2009'])
  }
})

test('world §§21–22 use a legal tow and automatic prepaid repairs. Agents cannot submit routes, facts or rolls', () => {
  const s = match('campaign', 7)
  seedLot(s, 'cw', 'E3513', 6)
  s.phasing = 'cw'
  s.phase = 'towing'
  const tow = part('M1', 6)
  assert.throws(() => play(s, 'tow', 'cw', { ...tow, path: ['E1931'] }))
  assert.throws(() => play(s, 'tow', 'cw', { ...tow, clearTowardNearest: true }))
  assert.throws(() => play(s, 'tow', 'axis', tow))
  play(s, 'tow', 'cw', tow)
  assert.equal(state(s).markers.M1.hex, 'E3613')
  s.phase = 'repair'
  assert.throws(() => play(s, 'repair', 'cw', tow), /towed/)
  s.phase = 'stageEnd'
  breakdown.leave!(s)
  s.phase = 'repair'
  assert.throws(() => play(s, 'repair', 'cw', { ...tow, enemyZone: false }))
  assert.throws(() => play(s, 'repair', 'cw', { ...tow, dice: [1] }))
  play(s, 'repair', 'cw', tow)
  assert.equal(s.world!.draws, 0)
  commands.auto!(s)
  assert.equal(s.world!.draws, 1)
  assert.equal(state(s).markers.M1.points, 1)
  assert.equal(Object.values(s.registers.forces.lots)[0].quantity, 5)
  breakdown.leave!(s)
  assert.equal(state(s).jobs.length, 0)
})

test('world §§14.52 and 21.5 only award captures on a legal approach, with a single free relocation', () => {
  const s = match()
  const u = add(s, 'A', 7, 'armor', 'C4806')
  seedLot(s, 'cw', 'C4807', 2)
  seedLot(s, 'cw', 'C4807', 1, true)
  s.phase = 'movement'
  u.stacking = 0
  resolveVehicleCapture(s, u)
  assert(marks(s).every(m => m.side === 'cw'))
  u.stacking = 1
  resolveVehicleCapture(s, u)
  assert.deepEqual(marks(s).map(m => m.side), ['axis', 'cw'])
  assert.throws(() => play(s, 'claim', 'axis', { marker: 'M1', path: ['E3613'] }))
  const claim = { marker: 'M1', path: ['C4806'] }
  play(s, 'claim', 'axis', claim)
  assert.equal(state(s).markers.M1.hex, 'C4806')
  assert.throws(() => play(s, 'claim', 'axis', claim))
  u.hex = 'C4807'
  resolveVehicleCapture(s, u)
  play(s, 'claim', 'axis', { marker: 'M2', scrap: true })
  assert.equal(marks(s).length, 1)
})

test('world §22.63 applies the same eight-turn return after a barrage or a lost escort', () => {
  const s = match('campaign')
  const squad = add(s, 'Q', 1, 'recovery', 'C3219', 'cw')
  const escort = add(s, 'E', 5, 'infantry', 'C3219', 'cw')
  s.phase = 'position'
  s.phasing = 'axis'
  for (const key of ['A', 'B']) {
    add(s, key, 8, 'infantry', 'C3220').stock.ammo = 8
    issue(s, 'combat.position', 'axis', { unit: key, ratings: { defense: 2, attack: 1 } })
  }
  resolveVehicleCapture(s, s.units.A)
  assert.equal(squad.status, 'active')
  escort.hex = 'C3218'
  inspectZoc(s)
  assert.equal(squad.status, 'eliminated')
  assert.deepEqual(state(s).returns, { Q: s.turn + 8 })
  assert.deepEqual(s.registers.forces.lots, {})
  const casualty = add(s, 'G', 1, 'recovery', 'C3228')
  lose(casualty, 1)
  s.phase = 'stageEnd'
  breakdown.leave!(s)
  assert.deepEqual(state(s).returns, { Q: s.turn + 8, G: s.turn + 8 })
  s.turn += 7
  breakdown.leave!(s)
  s.phase = 'arrivals'
  commands.enter!(s)
  assert.equal(casualty.status, 'eliminated')
  s.turn++
  commands.enter!(s)
  assert.equal(squad.status, 'active')
  assert.equal(squad.hex, 'E1730')
  assert.equal(casualty.status, 'active')
  assert.equal(casualty.hex, 'Tripoli')
  assert.deepEqual(state(s).returns, {})
})

test('world R-016 routes a recovery squad only on the map and in the convoy phase', () => {
  const s = match('crusader')
  commands.enter!(s)
  s.phase = 'trucks'
  s.phasing = 'cw'
  const q = s.units['recovery:cw:A']
  const request = { squad: q.id, path: ['E1731'] }
  assert.throws(() => play(s, 'dispatch', 'cw', { ...request, path: ['E3513'] }))
  assert.throws(() => play(s, 'dispatch', 'cw', { ...request, clear: true }))
  play(s, 'dispatch', 'cw', request)
  assert.equal(q.hex, 'E1731')
  assert(q.cp > 0)
  assert.equal(s.world!.draws, 0)
})

test('world §22.63 recovery inquiries preserve state and agree with actual dispatches', () => {
  const s = match('campaign')
  const q = add(s, 'Q', 1, 'recovery', 'C3219', 'cw')
  q.stacking = 0
  q.stock.fuel = 5
  add(s, 'A', 2, 'infantry', 'C3220')
  s.phase = 'trucks'
  s.phasing = 'cw'
  const before = structuredClone(s)
  const choices = dispatchOptions(s, 'cw', q.id)
  assert(choices.length)
  assert.deepEqual(movementProbe(s, 'cw')(q.id), choices)
  assert(!choices.includes('C3220'))
  for (const to of choices) {
    const copy = structuredClone(s)
    play(copy, 'dispatch', 'cw', { squad: q.id, path: [to] })
    assert.equal(copy.units.Q.hex, to)
    assert(copy.units.Q.cp > 0)
    assert.equal(copy.world!.control[to], 'cw')
    assert.equal(copy.registers.movement.markers.Q.hex, to)
  }
  assert.deepEqual(dispatchOptions(s, 'axis', q.id), [])
  assert.deepEqual(s, before)
  q.stock.fuel = 0
  assert.deepEqual(dispatchOptions(s, 'cw', q.id), [])
  q.stock.fuel = 5
  q.cp = 25
  assert.deepEqual(dispatchOptions(s, 'cw', q.id), [])
  q.cp = 0
  s.phase = 'movement'
  assert.deepEqual(dispatchOptions(s, 'cw', q.id), [])
})

test('§22.8 all tank die rows agree with the chart, including single-point stars and the major 8', () => {
  for (const kind of ['field', 'major', 'temporary'] as const) {
    const column = kind === 'field' ? 'field_tank_percent' : kind === 'major' ? 'major_facility_percent' : 'temporary_facility_percent'
    for (const points of [1, 12]) {
      for (let value = kind === 'field' ? 0 : 1; value <= (kind === 'field' ? 6 : 8); ++value) {
        const row = repairs.rows.find(r => r.die.from <= value && r.die.to >= value)!
        const pct = row[column]!
        const result = points === 1 && row.single_point_ignores_ten_percent.includes(column) ? 0 :
          pct === 33 ? Math.ceil(points / 3) : Math.ceil(points * pct / 100)
        let s = fixture('setup', { mode: 'land', phasing: 'cw' })
        const at = 'E3613'
        seedLot(s, 'cw', at, points)
        s.phase = 'repair'
        const site = s.registers.engineering.sites[at]
        if (kind !== 'field') site.repair = { type: kind, owner: 'cw', damage: Math.max(0, value - 6) }
        else add(s, 'U', 1, value === 0 ? 'recovery' : 'infantry', at, 'cw')
        s = prepare(s, 'M1', points, { field: kind === 'field', squad: value === 0 ? 'U' : undefined })
        s = roll(s, Math.max(1, Math.min(6, value)))
        assert.equal(points - (marks(s)[0]?.points ?? 0), result, kind + ' modified die ' + value + ', ' + points + ' points')
      }
    }
  }
})

test('§22.44 all facility wreck outcomes match nationality, die and temporary-facility penalty', () => {
  for (const actor of ['axis', 'cw'] as const) for (const origin of ['german', 'italian', 'cw'] as const) {
    const column = actor === 'cw' ? 'cw_facility' : origin === 'german' ? 'axis_facility_german' :
      origin === 'cw' ? 'axis_facility_commonwealth' : 'axis_facility_italian'
    for (const type of ['major', 'temporary'] as const) for (let die = 1; die <= 6; ++die) {
      let s = fixture('setup', { mode: 'land', phasing: actor })
      const at = 'E3613'
      s.registers.engineering.sites[at].repair = { type, owner: actor, damage: 0 }
      issue(s, 'breakdown.seed', actor, { hex: at, origin, points: 1, kind: 'tank', destroyed: true, model: 'tank' })
      s.phase = 'repair'
      s = roll(prepare(s, 'M1', 1), die)
      const value = die + Number(type === 'temporary')
      const expected = wrecks.rows.find(r => r.die.from <= value && value <= r.die.to)![column]
      const [lot] = Object.values(s.registers.forces.lots)
      const actual = lot ? 'repaired' : marks(s).length ? null : 'junked'
      assert.equal(actual, expected)
      if (lot) {
        assert.equal(lot.captured, (actor === 'cw') !== (origin === 'cw'))
        assert.equal(lot.italian, origin === 'italian')
      }
    }
  }
})

test('§§9.4, 22.64 each squadron shelters only three tank replacements from the stacking limit', () => {
  const s = match()
  const h = 'E3613'
  const q = add(s, 'Q', 1, 'recovery', h, 'cw')
  const lot = receiveRepaired(s, 'cw', 'E3714', 'tank', 'Sherman', 3)
  assert.equal(replacementStack(s, 'cw', h, lot), 0)
  receiveRepaired(s, 'cw', h, 'gun', 'Bishop', 4)
  receiveRepaired(s, 'cw', h, 'tank', 'Sherman', 1)
  assert.equal(replacementStack(s, 'cw', h, lot), 1)
  q.status = 'eliminated'
  assert.equal(replacementStack(s, 'cw', h, lot), 2)
})

test('commander protocol resolves a paid repair, rejects forged facts and replays from the seed', async () => {
  const { createMatch, replay } = await import('../src/match.ts')
  const m = createMatch({ scenario: 'graziani', mode: 'land', seed: 42 })
  while ((m.phase !== 'repair' || m.actor !== 'cw') && m.actor && m.length < 200)
    m.submit({ actor: m.actor, name: 'pass' })
  assert.equal(m.phase, 'repair')
  assert.equal(m.actor, 'cw')
  const request = { actor: 'cw' as const, name: 'breakdown.repair', data: part('M1', 2) }
  const before = m.hash
  assert(!m.validate({ ...request, data: { ...request.data, dice: [1] } }).ok)
  assert(!m.validate({ actor: 'cw', name: 'breakdown.roll', data: { dice: [1] } }).ok)
  assert.equal(m.hash, before)
  m.submit(request)
  if (m.phase === 'repair') m.submit({ actor: 'cw', name: 'pass' })
  const result = m.snapshot()
  assert.equal(state(result).jobs.length, 0)
  assert(Object.values(result.registers.forces.lots).some(l => l.model === 'weapon:cw:a9-cruiser' && l.ready))
  assert.equal(replay(m.log()).hash, m.hash)
})
