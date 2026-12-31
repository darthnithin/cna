import assert from 'node:assert/strict'
import test from 'node:test'
import { index } from '../src/calendar.ts'
import { interrupt, runAction, prepareAction } from '../src/gameplay.ts'
import { createGame } from '../src/engine.ts'
import { createMatch, orderCatalog, replay } from '../src/match.ts'
import { scenarios, type Game, type Mode, type Phase, type ScenarioId, type Side } from '../src/model.ts'
import { fleet as orders } from '../src/play/fleet.ts'
import { act, advance, fixture } from '../src/testing.ts'
import { canBombard, damageShip, fleet, fleetRange, navalBarrage, noteBarrage, seaDistance, shipAA } from '../src/rules/fleet.ts'
import { freeSupply } from '../src/rules/recon.ts'
import { ensureSite } from '../src/rules/engineering.ts'
import { portInfo } from '../src/rules/shipping.ts'
import { addCounter } from '../src/setup/oa.ts'

const f = (s: Game) => s.registers.fleet
const cw = (s: Game, name: string, data: object = {}) => act(s, 'fleet.' + name, 'cw', data)
const axis = (s: Game, name: string, data: object = {}) => act(s, 'fleet.' + name, 'axis', data)
const start = (scenario: ScenarioId = 'campaign') => cw(createGame({ scenario }), 'muster')
const coastal = { ship: 'Valiant', to: 'coast', hex: 'C4807', range: 95 }
function at(s: Game, phase: Phase) {
  s.phase = phase
  fleet.enter?.(s)
  return s
}
function finish(s: Game, phase: Phase) {
  s.phase = phase
  fleet.leave?.(s)
}
function units(s: Game, id: string, hex = 'E3613', stacking = 1) {
  return act(s, 'unit.add', 'cw', { id, kind: 'infantry', hex, cpa: 10, toe: 4, stacking })
}

test('§§30.6, 60.45, 61.37, 62.37, 63.36 — scenario ship availability and locks', () => {
  const s = cw(createGame(), 'muster', { valletta: ['Dido', 'Lance', 'Mohawk'] })
  assert.equal(Object.values(f(s).ships).length, 11)
  assert.equal(f(s).ships.Dido.hex, 'Valletta')
  assert.throws(() => cw(s, 'muster'))
  assert.throws(() => cw(createGame(), 'muster', { valletta: ['Dido', 'Arethusa'] }))
  assert.throws(() => cw(at(s, 'fleetAssignment'), 'assign', coastal), /movement lock/)
  assert.equal(shipAA(s, 'Valiant'), 12)
  s.turn = 8
  s.stage = 3
  at(s, 'arrivals')
  assert.equal(Object.keys(f(s).ships).length, 16)
  assert.equal(f(s).ships.Ajax.guns, 3)
  s.turn = 33
  s.stage = 1
  at(s, 'arrivals')
  assert.equal(Object.keys(f(s).ships).length, 19)
  assert.equal(shipAA(s, 'Queen Elizabeth'), 12)
  for (const scenario of ['tobruk', 'fox'] as const) {
    const late = at(start(scenario), 'fleetAssignment')
    assert.throws(() => cw(late, 'assign', coastal))
    late.turn = 27
    assert.equal(f(cw(late, 'assign', coastal)).ships.Valiant.hex, 'C4807')
  }
  assert.equal(Object.keys(f(start('crusader')).ships).length, 19)
  assert.equal(Object.keys(f(start('last-chance')).ships).length, 9)
  assert.throws(() => cw(createGame({ scenario: 'long-retreat' }), 'muster', { ships: Array(9).fill('York') }))
})

test('§30.2 a rejected or successful barrage preview leaves the actual fleet ready', () => {
  const s = at(start('crusader'), 'barragePlan')
  s.phasing = 'cw'
  s.world = { seed:1979, draws:0, control:{} }
  ensureSite(s, 'E3613').road = 'built'
  const order = { actor:'cw' as const, name:'combat.barragePlan', data:{
    ships:['Valiant','Valiant'], target:{ hex:'E3613', facility:'road' },
  } }
  const before = structuredClone(s)
  assert.throws(() => prepareAction(s, order), /Warship/)
  assert.deepEqual(s, before)
  order.data.ships.pop()
  const trial = structuredClone(s)
  const apply = prepareAction(trial, order)
  assert.deepEqual(trial, before)
  apply()
  assert.equal(f(trial).ships.Valiant.fired, true)
  assert.deepEqual(s, before)
})

test('§30.16 Three consecutive sorties require six stages in port', () => {
  let s = start('crusader')
  assert.throws(() => cw(at(s, 'fleetAssignment'), 'assign', { ...coastal, range: 101 }))
  assert.throws(() => cw(s, 'assign', { ...coastal, hex: 'B3028' }))
  assert.throws(() => cw(s, 'assign', { ...coastal, range: 1 }))
  for (let n = 1; n <= 3; n++) {
    s = cw(at(s, 'fleetAssignment'), 'assign', coastal)
    assert.throws(() => cw(s, 'assign', coastal))
    finish(s, 'fleetAssignment')
    finish(s, 'stageEnd')
    assert.equal(f(s).ships.Valiant.rest, 2 * n)
  }
  for (let n = 6; n > 0; n--) {
    assert.throws(() => cw(at(s, 'fleetAssignment'), 'assign', coastal))
    finish(s, 'fleetAssignment')
    assert.equal(f(s).ships.Valiant.hex, 'E3613')
    finish(s, 'stageEnd')
  }
  assert.doesNotThrow(() => cw(at(s, 'fleetAssignment'), 'assign', coastal))
})

test('§30.18 Valletta can take five ships and passage takes a stage, with no refit debt', () => {
  let s = at(start('crusader'), 'fleetAssignment')
  for (const ship of ['Valiant', 'Dido', 'Fiji', 'Jervis', 'Arethusa']) {
    s = cw(s, 'assign', { ship, to: 'valletta' })
    assert.equal(f(s).ships[ship].hex, 'Passage')
  }
  assert.throws(() => cw(s, 'assign', { ship: 'Marne', to: 'valletta' }))
  finish(s, 'stageEnd')
  assert.equal(f(s).ships.Valiant.rest, 0)
  assert.equal(f(s).ships.Valiant.hex, 'Valletta')
  assert.throws(() => cw(at(s, 'fleetAssignment'), 'assign', coastal))
  s = cw(s, 'assign', { ship: 'Valiant', to: 'alexandria' })
  finish(s, 'stageEnd')
  assert.equal(f(s).ships.Valiant.hex, 'E3613')
})

test('§§30.34–38 Damage, the half-strength threshold, continuous repair and sinking', () => {
  let s = start('crusader')
  assert.throws(() => damageShip(s, 'Valiant', 2, 'C4807'))
  damageShip(s, 'Valiant', 4)
  assert.equal(shipAA(s, 'Valiant'), 4)
  assert.throws(() => cw(at(s, 'fleetAssignment'), 'assign', coastal))
  for (let i = 0; i < 6; i++) finish(s, 'fleetRepair')
  assert.equal(f(s).ships.Valiant.guns, 3)
  assert.throws(() => cw(at(s, 'fleetAssignment'), 'assign', coastal))
  for (let i = 0; i < 8; i++) finish(s, 'fleetRepair')
  assert.equal(shipAA(s, 'Valiant'), 8)
  assert.equal(f(s).ships.Valiant.repair, 2)
  s = cw(at(s, 'fleetAssignment'), 'assign', coastal)
  assert.equal(f(s).ships.Valiant.repair, 0)
  damageShip(s, 'Valiant', 9)
  for (let i = 0; i < 6; i++) finish(s, 'fleetRepair')
  assert.equal(f(s).ships.Valiant.guns, 0)
  assert.throws(() => shipAA(s, 'Valiant'))
  damageShip(s, 'York', 2)
  assert.equal(shipAA(s, 'York'), 4)
  assert.doesNotThrow(() => cw(at(s, 'fleetAssignment'), 'assign', { ...coastal, ship: 'York' }))
})

test('§30.2 Offshore bombardment uses reduced actual points, fires once and forces a return', () => {
  let s = start('crusader')
  damageShip(s, 'Valiant', 1)
  s = cw(at(s, 'fleetAssignment'), 'assign', coastal)
  s = cw(s, 'assign', { ...coastal, ship: 'Arethusa' })
  assert.throws(() => navalBarrage(s, 'Valiant', 'C4810', true))
  assert.equal(navalBarrage(s, 'Valiant', 'C4808', true), 2.5)
  assert.throws(() => navalBarrage(s, 'Valiant', 'C4807', false))
  assert.throws(() => navalBarrage(s, 'Arethusa', 'C4808', true))
  assert.equal(navalBarrage(s, 'Arethusa', 'C4807', false), 3)
  finish(s, 'stageEnd')
  assert.equal(f(s).ships.Valiant.alexDue, 2)
  assert.throws(() => cw(at(s, 'fleetAssignment'), 'assign', coastal))
  finish(s, 'fleetAssignment')
  assert.equal(f(s).ships.Valiant.station, 'alexandria')
})

test('§30.35 A shore battery fires simultaneously with its warship target', () => {
  let s = cw(fixture('setup'), 'muster')
  s = act(s, 'unit.add', 'axis', { id: 'art', kind: 'gun', hex: 'C4807', cpa: 15, toe: 4, stock: { ammo: 20 } })
  s = cw(at(s, 'fleetAssignment'), 'assign', coastal)
  s = act(at(s, 'position'), 'combat.position', 'axis', { unit: 'art', ratings: { barrage: 12, vulnerability: 6 } })
  s = advance(s)
  s = axis(s, 'shore', { ship: 'Valiant', guns: [{ unit: 'art', toe: 4 }] })
  assert.equal(f(s).shore.Valiant.points, 24)
  assert.equal(s.units.art.stock.ammo, 4)
  assert.equal(s.units.art.cp, 5)
  s = act(s, 'combat.barragePlan', 'cw', { id: 'support', ships: [{ ship: 'Valiant' }], target: { unit: 'art' } })
  assert.equal(s.registers.combat.barrages[0].actual, 6)
  s = advance(s)
  s = act(s, 'combat.barrage', 'referee', { id: 'support', dice: [1, 1] })
  assert.throws(() => advance(s), /shore fire/)
  s = axis(s, 'shoreRoll', { ship: 'Valiant', roll: 66 })
  assert.equal(f(s).ships.Valiant.guns, 6)
  s = advance(s)
  assert.equal(f(s).ships.Valiant.guns, 5)
  assert.equal(s.phase, 'retreat')
})

test('§§30.41–46, 62.37 Chariot executes on the seventh following stage, including Crusader', () => {
  for (const scenario of ['graziani', 'italian', 'tobruk', 'last-chance', 'long-retreat'] as const)
    assert.throws(() => axis(at(start(scenario), 'fleetAssignment'), 'planChariot'))
  let s = at(start('crusader'), 'fleetAssignment')
  s = axis(s, 'planChariot')
  assert.equal(f(s).chariot, index({ turn: 60, stage: 1 }))
  assert.throws(() => axis(s, 'planChariot'))
  s.turn = 59
  assert.throws(() => axis(at(s, 'airMission'), 'chariot', { roll: 6, damageDice: [] }))
  s.turn = 60
  s.stage = 1
  assert.throws(() => advance(s), /raid/)
  assert.throws(() => axis(s, 'chariot', { roll: 1, damageDice: [5, 6] }))
  s = axis(s, 'chariot', { roll: 1, damageDice: [3, 4, 2] })
  assert.equal(f(s).damage, 9)
  assert.throws(() => advance(s), /damage/)
  assert.throws(() => axis(s, 'allocate', { ship: 'Valiant', points: 7 }))
  s = axis(s, 'allocate', { ship: 'Valiant', points: 6 })
  s = axis(s, 'allocate', { ship: 'York', points: 3 })
  assert.equal(f(s).damage, 0)
  assert.equal(f(s).ships.Valiant.guns, 0)
  assert.equal(f(s).ships.York.aa, 2)
  assert.throws(() => axis(at(s, 'fleetAssignment'), 'planChariot'))
})

test('§§32.7, 47.7, 58.2 Secret abstract strike counts, weather, no duplicate plots and harbor targets', () => {
  assert.throws(() => axis(start(), 'strikeAllowance', { roll: 1 }))
  let s = cw(fixture('setup', { mode: 'logistics' }), 'muster')
  s = axis(s, 'strikeAllowance', { roll: 2 })
  assert.equal(f(s).attempts, 4)
  assert.throws(() => axis(s, 'strikeAllowance', { roll: 6 }))
  at(s, 'fleetAssignment')
  s.weather.E = 'sand'
  assert.throws(() => axis(s, 'plotStrike'))
  s.weather.E = 'normal'
  s = axis(s, 'plotStrike')
  s = cw(s, 'assign', coastal)
  assert.throws(() => axis(s, 'plotStrike'))
  s = advance(s)
  assert.throws(() => advance(s))
  s = axis(s, 'strike', { strength: 6, roll: 65 })
  assert.equal(f(s).attempts, 3)
  assert.equal(f(s).damage, 5)
  assert.throws(() => axis(s, 'allocate', { ship: 'Valiant', points: 1 }))
  s = axis(s, 'allocate', { ship: 'Arethusa', points: 3 })
  s = axis(s, 'allocate', { ship: 'Dido', points: 2 })
  assert.equal(advance(s).phase, 'reserve')
})

test('§§27.7, 30.36 Embarked commandos perish with their ship, landed commandos can reboard', () => {
  let s = units(start('crusader'), 'L')
  s = act(s, 'forces.profile', 'cw', { unit: 'L', specialty: 'layforce' })
  const d = { ...coastal, passenger: 'L', terrainCp: 1 }
  for (let n = 0; n < 3; n++) {
    at(s, 'declaration')
    assert.throws(() => cw(at(s, 'fleetAssignment'), 'assign', d))
    finish(s, 'stageEnd')
  }
  at(s, 'declaration')
  s = cw(at(s, 'fleetAssignment'), 'assign', d)
  const sunk = structuredClone(s)
  damageShip(sunk, 'Valiant', 6)
  assert.equal(sunk.units.L.status, 'eliminated')
  assert.equal(s.units.L.cp, 11)
  s.phasing = 'cw'
  at(s, 'reserve')
  assert.equal(s.units.L.hex, 'C4807')
  assert.equal(freeSupply(s, s.units.L), true)
  s = cw(at(s, 'retreat'), 'recover', { unit: 'L' })
  assert.equal(s.units.L.hex, 'E3613')
  assert.equal(f(s).ships.Valiant.hex, 'E3613')
})

test('§§30.51–58 Origin, CP, capacity and one troop transfer per port', () => {
  let s = units(units(fixture('setup'), 'A'), 'B')
  at(s, 'declaration')
  at(s, 'trucks')
  const d = { from: 'alexandria', to: 'mersaMatruh', units: ['A'] }
  assert.throws(() => cw(s, 'troops', d))
  s.phasing = 'cw'
  assert.throws(() => cw(s, 'troops', { ...d, units: ['A', 'B'] }))
  s.units.A.cp = 3
  assert.throws(() => cw(s, 'troops', d))
  noteBarrage(s, s.units.A, 3)
  s = cw(s, 'troops', d)
  assert.equal(s.units.A.cp, 13)
  assert.equal(s.units.A.hex, 'D3714')
  assert.throws(() => cw(s, 'troops', { ...d, units: ['B'] }))
})

test('§30.57 Receiving one SP takes 10% of available supply capacity, with rollback', () => {
  let s = units(fixture('setup'), 'A')
  s = act(s, 'supply.add', 'cw', { id: 'M', hex: 'D3714', kind: 'dump' })
  at(s, 'declaration')
  const data = { from: 'alexandria', to: 'mersaMatruh', type: 'stores', destination: 'M' }
  const transfer = { from: 'alexandria', to: 'mersaMatruh', units: ['A'] }
  s.phasing = 'cw'
  s = cw(at(s, 'shipping'), 'supplies', { ...data, amount: 225 })
  const full = cw(s, 'supplies', { ...data, amount: 1 })
  assert.throws(() => cw(at(full, 'trucks'), 'troops', transfer))
  assert.equal(full.units.A.hex, 'E3613')
  assert.equal(cw(at(s, 'trucks'), 'troops', transfer).units.A.hex, 'D3714')
})

test('§§56.31–35, 58.3 Coastal shipping pays tonnage, loading, sea, off-map and unloading costs', () => {
  let s = axis(fixture('setup', { mode: 'logistics' }), 'coastalSetup')
  s = act(s, 'supply.add', 'axis', { id: 'T', hex: 'Tripoli', kind: 'dump', stock: { fuel: 9000 } })
  s = act(s, 'supply.add', 'axis', { id: 'B', hex: 'A4827', kind: 'dump' })
  at(s, 'trucks')
  const load = { boat: 'A', source: 'T', type: 'fuel', amount: 8000 }
  assert.throws(() => axis(s, 'load', { ...load, amount: 8001 }))
  s = axis(s, 'load', load)
  assert.equal(s.depots.T.stock.fuel, 1000)
  assert.equal(portInfo(s, 'tripoli').used, 1000)
  const leg = { boat: 'A', seaHexes: 20, boxes: 2, to: { sea: 'A3519' } }
  assert.throws(() => axis(s, 'sail', { ...leg, boxes: 1 }))
  assert.throws(() => axis(s, 'sail', { ...leg, seaHexes: 21 }))
  assert.throws(() => axis(s, 'sail', { ...leg, to: { port: 'benghazi' } }))
  s = axis(s, 'sail', leg)
  assert.equal(f(s).boats.A?.cp, 50)
  assert.throws(() => axis(s, 'unload', { boat: 'A', destination: 'B' }))
  finish(s, 'stageEnd')
  at(s, 'trucks')
  const arrival = { boat: 'A', seaHexes: 15, to: { port: 'benghazi' } }
  assert.throws(() => axis(s, 'sail', { ...arrival, seaHexes: 14 }))
  assert.throws(() => axis(s, 'sail', { ...arrival, to: { port: 'alexandria' } }))
  s = axis(s, 'sail', arrival)
  s = axis(s, 'unload', { boat: 'A', destination: 'B' })
  assert.equal(f(s).boats.A?.cp, 20)
  assert.equal(s.depots.B.stock.fuel, 8000) // R-090, no second air-force charge
  assert.equal(portInfo(s, 'benghazi').used, 1000)
  assert.throws(() => axis(s, 'load', { ...load, source: 'B', amount: 1 }))
})

test('§§32.35, 47.34 Abstract air depots sail intact on two ships and cannot supply units at sea', () => {
  let s = axis(fixture('setup', { mode: 'air' }), 'coastalSetup')
  s = act(s, 'supply.add', 'axis', { id: 'H', hex: 'Tripoli', kind: 'depot' })
  at(s, 'trucks')
  assert.throws(() => axis(s, 'loadUnit', { boats: ['A', 'B'], depot: 'H' }))
  assert.throws(() => axis(s, 'loadUnit', { boats: ['D', 'D'], depot: 'H' }))
  s = axis(s, 'loadUnit', { boats: ['A', 'D'], depot: 'H' })
  assert.equal(s.depots.H, undefined)
  s = axis(s, 'sail', { boat: 'D', boxes: 1, seaHexes: 0, to: { sea: 'Tripolitania' } })
  finish(s, 'stageEnd')
  s.registers.transport.carried = {}
  at(s, 'trucks')
  s = axis(s, 'sail', { boat: 'D', boxes: 1, seaHexes: 30, to: { port: 'benghazi' } })
  assert.equal(f(s).boats.A?.port, 'benghazi')
  s = axis(s, 'unload', { boat: 'A' })
  assert.equal(s.depots.H.hex, 'A4827')
  assert.equal(s.depots.H.stock.fuel, 180)
  assert.equal(f(s).boats.D?.shipment, null)
  assert.equal(f(s).boats.D?.cp, 47.5)
  assert.equal(s.registers.transport.carried.H, 'sea')
})

test('§§32.36, 47.33 A simplified supply run replaces troop transport in that direction', () => {
  let s = units(fixture('setup', { mode: 'air', scenario: 'crusader', turn: 57, stage: 3 }), 'A')
  s = units(s, 'B', 'C4807')
  s = act(s, 'supply.add', 'cw', { id: 'S', hex: 'E3613', kind: 'regular' })
  s = act(s, 'supply.add', 'cw', { id: 'H', hex: 'E3613', kind: 'depot' })
  at(s, 'declaration')
  at(s, 'arrivals')
  const route = { from: 'alexandria', to: 'tobruk' }
  assert.throws(() => cw(s, 'supplyUnit', { ...route, depot: 'H' }))
  s = cw(s, 'supplyUnit', { ...route, depot: 'S' })
  assert.equal(s.depots.S.hex, 'C4807')
  assert.equal(s.registers.transport.carried.S, 'sea')
  const reverse = { from: 'tobruk', to: 'alexandria' }
  assert.throws(() => cw(s, 'supplyUnit', { ...reverse, depot: 'S' }))
  s.phasing = 'cw'
  at(s, 'trucks')
  assert.throws(() => cw(s, 'troops', { ...route, units: ['A'] }))
  assert.equal(cw(s, 'troops', { ...reverse, units: ['B'] }).units.B.hex, 'E3613')
})

test('§30.57 Half-tonnage threshold reduces only multi-SP receiving capacity', () => {
  let s = units(fixture('setup'), 'B', 'E3613', 2)
  s = act(s, 'shipping.port', 'referee', { port: 'benghazi', side: 'cw' })
  s = act(s, 'supply.add', 'cw', { id: 'D', hex: 'A4827', kind: 'dump' })
  at(s, 'declaration')
  s.phasing = 'cw'
  const route = { from: 'alexandria', to: 'benghazi' }
  const data = { ...route, destination: 'D', type: 'stores' }
  const full = cw(at(s, 'shipping'), 'supplies', { ...data, amount: 1250 })
  const below = cw(s, 'supplies', { ...data, amount: 1249 })
  assert.throws(() => cw(at(full, 'trucks'), 'troops', { ...route, units: ['B'] }))
  assert.equal(cw(at(below, 'trucks'), 'troops', { ...route, units: ['B'] }).units.B.hex, 'A4827')
})

test('§§30.17, 30.39, 55.25 San Giorgio fires only from an operational battery at Tobruk', () => {
  let s = cw(fixture('setup'), 'muster')
  const removed = act(s, 'shipping.port', 'referee', { port: 'tobruk', side: 'axis' })
  const off = { ...coastal, to: 'sea', hex: 'C4808' }
  const fire = { ship: 'Valiant', sanGiorgio: 'adjacent-sea' }
  const without = cw(at(removed, 'fleetAssignment'), 'assign', off)
  assert.throws(() => axis(at(without, 'barragePlan'), 'shore', fire))
  s = cw(at(s, 'fleetAssignment'), 'assign', off)
  s = cw(s, 'assign', { ...off, ship: 'Dido' })
  assert.throws(() => axis(at(s, 'barragePlan'), 'shore', { ...fire, sanGiorgio: 'same' }))
  s = axis(s, 'shore', fire)
  assert.equal(f(s).shore.Valiant.points, 2)
  assert.throws(() => axis(s, 'shore', { ...fire, ship: 'Dido' }))
})

test('§§30.16–18 A transfer consumes one stage and recovery can continue at Valletta', () => {
  let s = cw(at(start('crusader'), 'fleetAssignment'), 'assign', coastal)
  finish(s, 'stageEnd')
  finish(s, 'fleetAssignment')
  finish(s, 'stageEnd')
  assert.equal(f(s).ships.Valiant.rest, 1)
  s = cw(at(s, 'fleetAssignment'), 'assign', { ship: 'Valiant', to: 'valletta' })
  finish(s, 'stageEnd')
  assert.equal(f(s).ships.Valiant.rest, 1)
  finish(s, 'stageEnd')
  assert.equal(f(s).ships.Valiant.rest, 0)
})

test('§§30.43–46 All four clocks take the plotted raid to its prescribed completion segment', () => {
  for (const mode of ['full', 'land', 'air', 'logistics'] as const) {
    let s = cw(createGame({ scenario: 'crusader', mode }), 'muster')
    const phase = s.air ? 'airMission' : 'fleetRepair'
    let steps = 0
    while (s.phase !== phase || s.turn !== 60) {
      assert.ok(++steps < 700, 'Expected the raid within seven intervening operations cycles')
      if (s.phase === 'fleetAssignment' && s.turn === 57) {
        s = axis(s, 'planChariot')
        s = cw(s, 'assign', coastal)
      }
      if (s.phase === 'fleetAssignment' && s.turn === 58 && s.stage < 3)
        assert.equal(f(s).ships.Valiant.rest, 3 - s.stage)
      s = advance(s)
    }
    assert.equal(s.stage, 1)
    assert.equal(f(s).ships.Valiant.rest, 0)
    assert.equal(f(s).ships.Valiant.hex, 'E3613')
    assert.throws(() => advance(s), /raid/)
    for (const [roll, n] of [[1, 3], [2, 2], [3, 2], [4, 1], [5, 1], [6, 0]]) {
      const attacked = axis(s, 'chariot', { roll, damageDice: Array(n).fill(2) })
      assert.equal(f(attacked).damage, 2 * n)
      if (!n) assert.equal(advance(attacked).phase, s.air ? 'airReturn' : 'reserve')
    }
  }
})

test('§§12.15, 30.35 Split emplaced fire uses all raw points and one abstract ammunition charge', () => {
  let s = cw(fixture('setup', { mode: 'land' }), 'muster')
  s = act(s, 'unit.add', 'axis', { id: 'fixed', kind: 'gun', hex: 'C4807', cpa: 0, toe: 4, stock: { ammo: 4 } })
  s = units(s, 'land', 'C4808')
  s = cw(at(s, 'fleetAssignment'), 'assign', coastal)
  s = cw(s, 'assign', { ...coastal, ship: 'Dido' })
  s = act(at(s, 'position'), 'combat.position', 'axis', { unit: 'fixed', ratings: { barrage: 12, vulnerability: 1 } })
  s = advance(s)
  s = axis(s, 'shore', { ship: 'Valiant', guns: [{ unit: 'fixed', toe: 2 }] })
  assert.equal(f(s).shore.Valiant.points, 24)
  assert.equal(s.units.fixed.stock.ammo, 0)
  assert.throws(() => axis(s, 'shore', { ship: 'Dido', guns: [{ unit: 'fixed', toe: 3 }] }))
  assert.throws(() => act(s, 'combat.barragePlan', 'axis', {
    id: 'land', target: { unit: 'land' }, guns: [{ unit: 'fixed', toe: 1 }],
  }))
  s = axis(s, 'shore', { ship: 'Dido', guns: [{ unit: 'fixed', toe: 2 }] })
  assert.equal(s.units.fixed.cp, 5)
  assert.equal(f(s).shore.Dido.points, 24)
})

test('§§30.17, 30.35, 30.38 San Giorgio combines AA and land fire but cannot switch to naval targets', () => {
  let s = units(cw(fixture('setup'), 'muster'), 'cw', 'C4808')
  const removed = act(s, 'shipping.port', 'referee', { port: 'tobruk', side: 'axis' })
  assert.throws(() => shipAA(removed, 'San Giorgio'))
  s = cw(at(s, 'fleetAssignment'), 'assign', coastal)
  const plan = { id: 'san', ships: [{ ship: 'San Giorgio', adjacent: true }], target: { unit: 'cw' } }
  s = act(at(s, 'barragePlan'), 'combat.barragePlan', 'axis', plan)
  assert.equal(s.registers.combat.barrages[0].actual, 2)
  assert.equal(shipAA(s, 'San Giorgio'), 6)
  s = advance(s)
  s = act(s, 'combat.barrage', 'referee', { id: 'san', dice: [1, 1] })
  s = advance(s)
  assert.throws(() => axis(at(s, 'barragePlan'), 'shore', { ship: 'Valiant', sanGiorgio: 'same' }))
})

test('§§27.83–84 An SAS coastal pickup pays for the lifted leg and has three supplied stages', () => {
  let s = units(start('crusader'), 'SAS', coastal.hex)
  s = act(s, 'forces.profile', 'cw', { unit: 'SAS', specialty: 'sas' })
  at(s, 'declaration')
  s = cw(at(s, 'fleetAssignment'), 'assign', coastal)
  finish(s, 'stageEnd')
  s.turn = 58
  s.stage = 1
  at(s, 'declaration')
  at(s, 'fleetAssignment')
  const lift = { ...coastal, passenger: 'SAS', hex: 'C4321' }
  assert.throws(() => cw(s, 'assign', lift))
  assert.throws(() => cw(s, 'assign', { ...lift, liftRange: 2 }))
  s = cw(s, 'assign', { ...lift, liftRange: 18 })
  assert.equal(s.units.SAS.cp, 5)
  s.phasing = 'cw'
  at(s, 'reserve')
  assert.equal(s.units.SAS.hex, 'C4321')
  assert.equal(freeSupply(s, s.units.SAS), true)
  assert.throws(() => cw(at(s, 'retreat'), 'recover', { unit: 'SAS' }))
  s.stage = 3
  assert.equal(freeSupply(s, s.units.SAS), true)
  s.turn = 59
  s.stage = 1
  assert.equal(freeSupply(s, s.units.SAS), false)
})

function world(scenario: ScenarioId, mode: Mode = 'full') {
  const s = createGame({ scenario, mode })
  s.world = { seed: 42, draws: 0, control: {} }
  orders.enter!(s)
  return s
}

function choose(s: Game, side: Side, name: string, data: object = {}) {
  const draft = structuredClone(s)
  const action = orders.plays.find(p => p.name === 'fleet.' + name)
  assert.ok(action)
  action.run(draft, side, data)
  return draft
}

test('E-034, R-095 Default deployments cover every printed scenario without setup orders', () => {
  for (const id of scenarios) {
    let s = world(id)
    const n = s.turn === 1 ? 11 : s.turn === 102 ? 9 : 19
    assert.equal(Object.keys(f(s).ships).length, n)
    assert.equal(Object.keys(f(s).boats).length, 4)
    assert.equal(s.world!.draws, 0)
    const copy = structuredClone(s)
    orders.enter!(s)
    assert.deepEqual(s, copy)
    if (s.turn === 1) {
      s = choose(s, 'cw', 'muster', { valletta: ['Arethusa', 'Bedouin'] })
      assert.equal(f(s).ships.Arethusa.hex, 'M0805')
      assert.throws(() => choose(s, 'axis', 'coastalSetup', { A: 'derna' }))
      assert.equal(f(s).boats.A?.hex, 'Tripoli')
    }
    assert.throws(() => choose(s, 'axis', 'muster'))
  }
})

test('R-019 Orders use connected Mediterranean distances, excluding inland water and land', () => {
  assert.equal(fleetRange('B5829'), 100)
  assert.equal(fleetRange('B5925'), 105)
  assert.equal(fleetRange('C4807'), 84)
  assert.equal(fleetRange('E0821'), Infinity)
  assert.equal(fleetRange('C4707'), Infinity)
  assert.equal(fleetRange('outer-west'), Infinity)
  assert.equal(seaDistance('A4827', 'B5925'), 39)
  assert.equal(seaDistance('B5925', 'A4827'), 39)
  assert.equal(seaDistance('Tripoli', 'A2802'), 26)
  assert.equal(seaDistance('E0821', 'C4807'), Infinity)
  const s = at(world('crusader'), 'fleetAssignment')
  const x = { ship: 'Valiant', to: 'C4807' }
  for (const to of ['B5925', 'E0821', 'C4707', 'M0506', 'NoSuchCell'])
    assert.throws(() => choose(s, 'cw', 'assign', { ...x, to }))
  assert.throws(() => choose(s, 'cw', 'assign', { ...x, range: 12 }))
  assert.throws(() => choose(s, 'axis', 'assign', x))
  const far = choose(s, 'cw', 'assign', { ...x, to: 'B5829' })
  assert.equal(f(far).ships.Valiant.station, 'sea')
  const deployed = choose(s, 'cw', 'assign', x)
  assert.equal(f(deployed).ships.Valiant.station, 'coast')
  assert.equal(canBombard(deployed, 'Valiant', 'C4806'), true)
  assert.equal(canBombard(deployed, 'Valiant', 'C4808'), false)
  assert.equal(canBombard(deployed, 'Valiant', 'C4805'), false)
})

test('E-053, R-025, R-090 Axis bridge between western and eastern ports is traversable and priced', () => {
  let s = world('crusader', 'logistics')
  s = act(s, 'supply.add', 'axis', { id: 'west', kind: 'dump', hex: 'A4827', stock: { fuel: 400 } })
  s = act(s, 'supply.add', 'axis', { id: 'east', kind: 'dump', hex: 'B5925' })
  s.phasing = 'axis'
  at(s, 'trucks')
  s = choose(s, 'axis', 'load', { boat: 'A', source: 'west', type: 'fuel', amount: 400 })
  assert.throws(() => choose(s, 'axis', 'sail', { boat: 'A', to: 'derna', seaHexes: 1 }))
  assert.throws(() => choose(s, 'axis', 'sail', { boat: 'A', to: 'B6114' }))
  assert.throws(() => choose(s, 'axis', 'sail', { boat: 'A', to: 'tobruk' }))
  s = choose(s, 'axis', 'sail', { boat: 'A', to: 'derna' })
  s = choose(s, 'axis', 'unload', { boat: 'A', destination: 'east' })
  assert.equal(s.depots.east.stock.fuel, 400)
  assert.equal(f(s).boats.A?.cp, 49)
  assert.equal(f(s).boats.A?.port, 'derna')
  s = choose(s, 'axis', 'sail', { boat: 'D', to: 'nofilia' })
  assert.equal(f(s).boats.D?.cp, 27)
})

test('R-032 Secret strikes and Chariot use the seeded stream, optional allocation and mandatory defaults', () => {
  function run() {
    let s = world('crusader', 'land')
    assert.equal(s.world!.draws, 1)
    at(s, 'fleetAssignment')
    assert.throws(() => choose(s, 'axis', 'plotStrike', { roll: 6 }))
    s = choose(s, 'axis', 'plotStrike')
    s = choose(s, 'axis', 'planChariot')
    s = choose(s, 'cw', 'assign', { ship: 'Valiant', to: 'C4807' })
    finish(s, 'fleetAssignment')
    at(s, 'fleetRepair')
    orders.enter!(s)
    assert.equal(s.world!.draws, 4)
    assert.equal(f(s).damage, 1)
    assert.throws(() => choose(s, 'axis', 'allocate', { ship: 'Valiant', points: 1 }))
    s = choose(s, 'axis', 'allocate', { ship: 'Dido', points: 1 })
    assert.equal(f(s).ships.Dido.guns, 1)
    s.turn = 60
    s.stage = 1
    orders.enter!(s)
    assert.equal(f(s).damage, 6)
    assert.equal(s.world!.draws, 7)
    orders.auto!(s)
    assert.equal(f(s).damage, 0)
    assert.equal(f(s).ships.Barham.guns, 0)
    orders.enter!(s)
    assert.equal(s.world!.draws, 7)
    return s
  }
  assert.deepEqual(run(), run())
})

test('R-151, R-153 San Giorgio uses a garrison and a mapped sea face, with no ammunition or input dice', () => {
  let s = world('campaign')
  assert.throws(() => shipAA(s, 'San Giorgio'))
  s = act(s, 'unit.add', 'axis', { id: 'g', hex: 'C4807', kind: 'infantry', toe: 4, cpa: 10 })
  assert.equal(shipAA(s, 'San Giorgio'), 6)
  s.turn = 2
  at(s, 'fleetAssignment')
  s = choose(s, 'cw', 'assign', { ship: 'Valiant', to: 'C4808' })
  s = choose(s, 'cw', 'assign', { ship: 'Dido', to: 'C4806' })
  at(s, 'barragePlan')
  assert.throws(() => choose(s, 'axis', 'shore', { ship: 'Dido', sanGiorgio: true }))
  assert.throws(() => choose(s, 'axis', 'shore', { ship: 'Valiant', sanGiorgio: 'adjacent-sea' }))
  s = choose(s, 'axis', 'shore', { ship: 'Valiant', sanGiorgio: true })
  assert.equal(s.world!.draws, 0)
  at(s, 'barrage')
  orders.auto!(s)
  assert.equal(s.world!.draws, 2)
  orders.auto!(s)
  assert.equal(s.world!.draws, 2)
  finish(s, 'barrage')
})

test('§30.35 Mixed artillery batteries fire only eligible, uncommitted weapon points', () => {
  let s = world('campaign')
  const unit = 'unit:it:10th-gaf-s-di-c-arty-regt'
  const g = addCounter(s, unit, 'C4321')
  g.stock.ammo = 16
  s.turn = 2
  s.phasing = 'axis'
  at(s, 'fleetAssignment')
  for (const ship of ['Dido', 'Valiant', 'Arethusa']) s = choose(s, 'cw', 'assign', { ship, to: g.hex })
  s = act(at(s, 'position'), 'combat.position', 'axis', { unit, position: 'front' })
  at(s, 'barragePlan')
  const fire = (ship: string, toe: number, model?: string) => choose(s, 'axis', 'shore', {
    ship, guns: [{ unit, toe, ...(model ? { models: [{ model, toe }] } : {}) }],
  })
  assert.throws(() => fire('Valiant', 1, 'weapon:it:100-17-howitzer'))
  assert.throws(() => fire('Valiant', 5))
  s = fire('Valiant', 3, 'weapon:it:105-28-gun')
  assert.equal(f(s).shore.Valiant.points, 14)
  assert.throws(() => fire('Dido', 2))
  s = fire('Dido', 1)
  assert.equal(f(s).shore.Dido.points, 5)
  assert.equal(s.units[unit].stock.ammo, 0)
  assert.throws(() => fire('Arethusa', 1))
})

test('§§27.7–8 A real map landing enforces enemy occupation and terrain, then records control', () => {
  let s = units(world('crusader'), 'L')
  s = act(s, 'forces.profile', 'cw', { unit: 'L', specialty: 'layforce' })
  s = act(s, 'unit.add', 'axis', { id: 'g', hex: 'C4807', kind: 'infantry', toe: 4, cpa: 10 })
  f(s).ready.L = 3
  at(s, 'declaration')
  at(s, 'fleetAssignment')
  const x = { ship: 'Valiant', to: 'C4806', passenger: 'L' }
  assert.throws(() => choose(s, 'cw', 'assign', { ...x, to: 'C4807' }))
  assert.throws(() => choose(s, 'cw', 'assign', { ...x, to: 'C4808' }))
  assert.throws(() => choose(s, 'cw', 'assign', { ...x, terrainCp: 0 }))
  s = choose(s, 'cw', 'assign', x)
  assert.equal(s.units.L.cp, 12)
  at(s, 'reserve')
  assert.equal(s.units.L.hex, 'C4806')
  assert.equal(s.world!.control.C4806, 'cw')
  assert.ok(freeSupply(s, s.units.L))
})

test('Both commanders can plot privately through the player protocol and replay the same result', () => {
  const names = orderCatalog().map(o => o.name).filter(n => n.startsWith('fleet.'))
  assert.deepEqual(names, orders.plays.map(o => o.name).sort())
  for (const hidden of ['strikeAllowance', 'chariot', 'strike', 'shoreRoll'])
    assert.ok(!names.includes('fleet.' + hidden))

  const m = createMatch({ scenario: 'crusader', mode: 'land', seed: 42 })
  const allowance = f(m.snapshot()).attempts!
  let assigned = false, plotted = false
  while (!assigned || !plotted || m.phase === 'fleetAssignment' || m.phase === 'fleetRepair') {
    assert.ok(m.actor && m.length < 100, 'Expected both players to finish their first fleet orders')
    const actor = m.actor, p = m.port(actor)
    if (m.phase === 'fleetAssignment' && actor === 'cw' && !assigned) {
      const name = 'fleet.assign', data = { ship: 'Valiant', to: 'C4807' }
      const before = m.hash
      assert.equal(p.validate({ name, data: { ...data, range: 1 } }).ok, false)
      assert.equal(p.validate({ name, data: { ...data, to: 'C4707' } }).ok, false)
      assert.equal(m.hash, before)
      m.submit({ actor, name, data })
      const view = m.port('axis').view().registers.fleet
      assert.deepEqual(view.enemyShips, [])
      assigned = true
    } else if (m.phase === 'fleetAssignment' && actor === 'axis' && !plotted) {
      const name = 'fleet.planChariot'
      assert.equal(p.validate({ name, data: { roll: 1 } }).ok, false)
      m.submit({ actor, name: 'fleet.plotStrike' })
      assert.ok(!p.status().orders.includes('fleet.plotStrike'))
      m.submit({ actor, name })
      assert.ok(!p.status().orders.includes(name))
      assert.ok(!('chariot' in m.port('cw').view().registers.fleet))
      plotted = true
    } else m.submit({ actor, name: 'pass' })
  }
  const state = f(m.snapshot())
  assert.equal(state.chariot, index({ turn: 60, stage: 1 }))
  assert.equal(state.attempts, allowance - 1)
  assert.equal(state.plotted, false)
  assert.equal(state.damage, 0)
  assert.equal(state.ships.Valiant.hex, 'C4807')
  assert.equal(replay(m.log()).hash, m.hash)
})

test('§27.77 Layforce can defend then satisfy a mandatory retreat on its own landing ship', () => {
  let s = units(world('crusader'), 'L')
  s = act(s, 'forces.profile', 'cw', { unit: 'L', specialty: 'layforce' })
  s = act(s, 'unit.add', 'axis', { id: 'g', hex: 'C4807', kind: 'infantry', toe: 8, cpa: 10 })
  f(s).ready.L = 3
  at(s, 'declaration')
  at(s, 'fleetAssignment')
  s = choose(s, 'cw', 'assign', { ship:'Valiant', to:'C4806', passenger:'L' })
  at(s, 'reserve')
  s.phasing = s.initiative = s.first = 'axis'
  s.units.g.stock.ammo = 100
  s.phase = 'position'
  for (const [actor,unit] of [['cw','L'],['axis','g']] as const)
    s = act(s, 'combat.position', actor, {unit,position:'front',ratings:{attack:10,defense:10}})
  s.phase = 'forcePlan'
  runAction(s,{actor:'axis',name:'combat.force',data:{assignments:[{unit:'g',target:'C4806',close:8}]}})
  runAction(s,{actor:'axis',name:'pass',data:{}})
  runAction(s,{actor:'cw',name:'combat.force',data:{assignments:[]}})
  runAction(s,{actor:'cw',name:'pass',data:{}})
  assert.equal(s.phase,'assault')
  runAction(s,{actor:'axis',name:'pass',data:{}})
  assert.deepEqual(interrupt(s),{kind:'fallback',actor:'cw'})
  const embark = {actor:'cw',name:'combat.fallback',data:{layforce:'L'}} as const
  const invalid=structuredClone(s)
  f(invalid).ships.Valiant.landingParty=null
  assert.throws(()=>runAction(invalid,embark),/27.77/)
  const onShore=structuredClone(s)
  runAction(onShore,{actor:'cw',name:'combat.fallback',data:{path:[]}})
  assert.ok(onShore.units.L.toe < 4)
  runAction(s,embark)
  assert.equal(s.units.L.toe,4)
  assert.equal(s.units.L.hex,'E3613')
  assert.equal(f(s).ships.Valiant.hex,'E3613')
  assert.equal(f(s).ships.Valiant.landingParty,null)
  assert.equal(interrupt(s),null)
})
