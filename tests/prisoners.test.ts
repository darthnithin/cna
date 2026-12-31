import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame, publicState } from '../src/engine.ts'
import { configSchema, nextPlayer, runAction, startGame } from '../src/gameplay.ts'
import { emptyStock, type Game, type Side, type UnitKind } from '../src/model.ts'
import { createMatch, replay } from '../src/match.ts'
import { movement } from '../src/play/movement.ts'
import { autoFeed, inspectZoc, intakeWindow, nearestRations, passIntake, prisoners as play } from '../src/play/prisoners.ts'
import { plays, resolvePlay } from '../src/play/registry.ts'
import { ensureSite } from '../src/rules/engineering.ts'
import { patrolCapture, recapture, recordCapture, surrenderUnit } from '../src/rules/prisoners.ts'
import { addTrucks } from '../src/rules/transport.ts'
import { addCounter } from '../src/setup/oa.ts'
import { act, advance, fixture } from '../src/testing.ts'
import { makeUnit } from '../src/units.ts'

const book = (s: Game) => s.registers.prisoners
const groups = (s: Game) => Object.values(book(s).parties)
const victim = (side: Side, id: string, hex: string, toe: number, kind: UnitKind = 'infantry') =>
  makeUnit(side, { id, hex, kind, toe, cpa: 10, stock: { ammo: toe } })
const declaration = { hex: 'C3219', recipient: 'ax', adjacentAndPassable: true }
function front(people = 6): Game {
  return fixture('movement', { units: {
    cw: victim('cw', 'cw', 'C3219', people),
    ax: victim('axis', 'ax', 'C3220', 8),
  } })
}
function guarding(s: Game, id = 'guard') {
  return act(s, 'prisoners.detail', 'axis', { unit: 'ax', guard: id })
}
function camp(n = 10) {
  let s = guarding(act(front(n), 'prisoners.surrender', 'cw', declaration))
  s = act(s, 'prisoners.secure', 'axis', { party: 'pow1', camp: n > 5 })
  return s
}
const walk = (x: number, n: number) => Array.from({ length: n }, (_, i) => ({ to: 'C32' + (x + i) }))

test('§17.52 surrender is of the entire stack, with one destruction roll per class and 2 CP to the receiver', () => {
  const s = front()
  s.units.tank = victim('cw', 'tank', 'C3219', 7, 'armor')
  s.units.gun = victim('cw', 'gun', 'C3219', 3, 'gun')
  s.depots.dump = { id: 'dump', side: 'axis', hex: 'C3220', kind: 'dump', stock: emptyStock() }
  const t = act(s, 'prisoners.surrender', 'cw', {
    ...declaration, receivingDump: 'dump',
    weapons: { roll: 4, selected: [{ unit: 'tank', points: 5 }, { unit: 'gun', points: 3 }] },
  })
  assert.equal(s.units.ax.cp, 0)
  assert.equal(t.units.ax.cp, 2)
  for (const k of ['tank', 'gun', 'cw']) {
    assert.equal(t.units[k].status, 'captured')
    assert.equal(t.units[k].toe, 0)
  }
  assert.equal(t.depots.dump.stock.ammo, 6)
  assert.equal(groups(t)[0].points, 6)
  assert.equal(groups(t)[0].side, 'cw')
  assert.deepEqual(Object.values(t.registers.forces.lots).map(m => [m.side, m.kind, m.quantity, m.ready]),
    [['axis', 'tank', 5, true], ['axis', 'gun', 3, true]])
  assert.deepEqual(t.registers.breakdown.markers, {})
  assert.equal('registers' in publicState(t), false)
})

test('§17.52–56 no surrender in steps b–f, to a distant recipient, without 2 CP, or with ineligible scuttling', () => {
  for (const phase of ['barragePlan', 'barrage', 'retreat', 'forcePlan', 'antiArmor', 'assault'] as const)
    assert.throws(() => act({ ...front(), phase }, 'prisoners.surrender', 'cw', declaration))
  assert.equal(act({ ...front(), phase: 'position' }, 'prisoners.surrender', 'cw', declaration).units.cw.status, 'captured')
  const s = front()
  s.units.ax.cp = 14
  assert.throws(() => act(s, 'prisoners.surrender', 'cw', declaration))
  s.units.ax.cp = 0
  s.units.ax.hex = 'C3222'
  assert.throws(() => act(s, 'prisoners.surrender', 'cw', declaration))
  s.units.ax.hex = 'C3220'
  s.units.truck = victim('cw', 'truck', 'C3219', 4, 'truck')
  assert.throws(() => act(s, 'prisoners.surrender', 'cw', {
    ...declaration, trucks: { roll: 6, selected: [{ unit: 'truck', points: 4 }] },
  }), /17.55/)
  assert.equal(s.units.ax.cp, 0)
})

test('§§15.86, 16.33, 28.11 capture hooks keep personnel and intact equipment separate', () => {
  const s = front()
  const tanks = victim('cw', 'light', 'C3219', 3, 'armor')
  recordCapture(s, tanks, 2)
  patrolCapture(s, tanks, 1, 'axis', 'C3220')
  assert.equal(tanks.toe, 3)
  assert.equal(groups(s)[0].points, 1)
  assert.equal(Object.values(s.registers.forces.lots)[0].quantity, 2)
  surrenderUnit(s, s.units.cw)
  assert.equal(s.units.cw.status, 'captured')
  assert.equal(groups(s)[1].points, 6)
  assert.throws(() => surrenderUnit(s, s.units.cw))
})

test('§28.12 initial transfer costs nothing, ends immediately at departure, and can only be made once', () => {
  const s = act(front(4), 'prisoners.surrender', 'cw', declaration)
  const move = (g: Game, path: string[]) => act(g, 'prisoners.secure', 'axis',
    { party: 'pow1', transfer: { path, clearAndPassable: true } })
  assert.throws(() => move(s, ['C3221', 'C3222', 'C3223', 'C3224']))
  assert.throws(() => move(s, ['C3225']))
  s.units.enemy = victim('cw', 'enemy', 'C3221', 1)
  assert.throws(() => move(s, ['C3221']))
  delete s.units.enemy
  const t = move(s, ['C3221', 'C3222', 'C3223'])
  assert.equal(groups(t)[0].hex, 'C3223')
  assert.equal(groups(t)[0].cp, 0)
  assert.throws(() => move(t, ['C3224']))
  const egypt = front()
  patrolCapture(egypt, egypt.units.ax, 3, 'cw', 'E3612')
  assert.equal(groups(act(egypt, 'prisoners.secure', 'cw', {
    party: 'pow1', transfer: { path: ['E3613'], clearAndPassable: true },
  })).length, 0)
})

test('§28.14 split the counter before exceeding 40, camp needs more than five and a guard', () => {
  const s = guarding(act(front(41), 'prisoners.surrender', 'cw', declaration))
  assert.throws(() => act(s, 'prisoners.secure', 'axis', { party: 'pow1', camp: true }), /40/)
  assert.throws(() => act(s, 'prisoners.secure', 'axis', { party: 'pow1', points: 5, camp: true }))
  const t = act(s, 'prisoners.secure', 'axis', { party: 'pow1', points: 40, camp: true })
  assert.equal(book(t).parties.pow2.points, 40)
  assert.equal(book(t).parties.pow1.points, 1)
  assert.equal(book(t).camps.C3220, 'axis')
})

test('§28.17 errata one guard per five marching, one per camp, eight CP shared across legs', () => {
  let s = camp(12)
  const order = { from: 'C3220', path: walk(21, 3), parties: [{ party: 'pow1', points: 5 }], guards: ['guard'] }
  assert.throws(() => act(s, 'prisoners.escort', 'axis', order))
  s.phase = 'trucks'
  assert.throws(() => act(s, 'prisoners.escort', 'axis', order), /28.24/)
  s = guarding(s, 'spare')
  assert.throws(() => act(s, 'prisoners.escort', 'axis', { ...order, parties: [{ party: 'pow1', points: 6 }] }), /28.17/)
  s = act(s, 'prisoners.escort', 'axis', order)
  assert.equal(book(s).parties.pow1.points, 7)
  assert.equal(book(s).parties.pow2.cp, 6)
  assert.equal(book(s).camps.C3220, 'axis')
  const second = { from: 'C3223', path: walk(24, 2), parties: [{ party: 'pow2' }], guards: ['guard'] }
  assert.throws(() => act(s, 'prisoners.escort', 'axis', second), /8 CP/)
  s = act(s, 'prisoners.escort', 'axis', { ...second, path: walk(24, 1) })
  assert.equal(book(s).parties.pow2.cp, 8)
})

test('§§28.18, 54.2 transport uses truck seats for guards too and spends loading CP', () => {
  let s = camp(5)
  s.phase = 'trucks'
  const order = { from: 'C3220', path: walk(21, 1), parties: [{ party: 'pow1' }], guards: ['guard'], truck: 'transport' }
  s.units.transport = makeUnit('axis', { id: 'transport', kind: 'truck', hex: 'C3220', toe: 5, maxToe: 6, cpa: 30, stock: { fuel: 20 } })
  assert.throws(() => act(s, 'prisoners.escort', 'axis', order), /empty truck/)
  s.units.transport.toe = 6
  s = act(s, 'prisoners.escort', 'axis', order)
  // Two inherited CPs for accepting the surrender plus load and unload.
  assert.equal(s.units.guard.cp, 6)
  assert.equal(s.units.transport.hex, 'C3221')
  assert.equal(s.units.transport.cp, 6)
  assert.equal(groups(s)[0].cp, 0)
})

test('§28.22 only unused guards can return to their own formation and never duplicate TOE', () => {
  let s = camp()
  assert.equal(s.units.ax.toe, 7)
  assert.equal(s.units.guard.cpa, 10)
  assert.throws(() => act(s, 'prisoners.return', 'axis', { guard: 'guard' }))
  s = guarding(s, 'extra')
  s = act(s, 'prisoners.return', 'axis', { guard: 'extra' })
  assert.equal(s.units.ax.toe, 7)
  assert.equal(s.units.extra, undefined)
  assert.throws(() => act(s, 'prisoners.return', 'axis', { guard: 'extra' }))
})

test('§28.23 excess points escape immediately, surviving guards keep the rest', () => {
  let s = guarding(act(front(7), 'prisoners.surrender', 'cw', declaration))
  s = advance(s)
  assert.deepEqual(groups(s).map(p => [p.state, p.points]), [['held', 5], ['escaped', 2]])
  s.units.guard.hex = 'C3221'
  recapture(s, s.units.guard)
  assert.ok(groups(s).every(g => g.state === 'escaped' && g.hex === 'C3220'))
  s.units.guard.hex = 'C3220'
  recapture(s, s.units.guard)
  assert.ok(groups(s).every(g => g.state === 'intake'))
})

test('§28.24 distant escapees lose a rounded 10% without water, then become non-ready replacements after four turns', () => {
  let s = advance(act(front(11), 'prisoners.surrender', 'cw', declaration))
  assert.equal(groups(s)[0].state, 'escaped')
  s = advance({ ...s, phase: 'stageEnd' })
  assert.equal(groups(s)[0].points, 9)
  s.units.friend = victim('cw', 'friend', 'C3224', 1)
  const recover = (distance: number) => act(s, 'prisoners.recover', 'cw',
    { party: 'pow1', at: { type: 'unit', unit: 'friend', distance } })
  assert.throws(() => recover(9))
  s = recover(8)
  assert.equal(groups(s).length, 0)
  const [lot] = Object.values(s.registers.forces.lots)
  assert.deepEqual(lot.due, { turn: 6, stage: 2 })
  assert.equal(lot.quantity, 9)
  assert.equal(lot.state, 'planned')
  assert.equal(lot.ready, false)
})

test('§§28.24, 29.35 hot weather drinking water prevents attrition for one stage only', () => {
  let s = advance(act(front(11), 'prisoners.surrender', 'cw', declaration))
  s.weather.C = 'hot'
  s.depots.water = { id: 'water', hex: 'C3220', side: 'cw', kind: 'dump', stock: { ...emptyStock(), water: 2 } }
  s = act(s, 'prisoners.water', 'cw', { party: 'pow1', source: { dump: 'water' } })
  assert.equal(s.depots.water.stock.water, 0)
  s = advance({ ...s, phase: 'stageEnd' })
  assert.equal(groups(s)[0].points, 11)
  assert.equal(groups(s)[0].watered, false)
})

test('§§28.15, 51.12, 51.17 first priority per hex, nearest dump only for the shortfall, guard fed weekly', () => {
  let s = act(createGame({ scenario: 'tobruk' }), 'prisoners.benghazi', 'cw', { guard: 'G' })
  s.phase = 'stores'
  s.depots.local = { id: 'local', hex: 'A4827', side: 'cw', kind: 'dump', stock: { ...emptyStock(), stores: 1 } }
  s.depots.far = { id: 'far', hex: 'B5504', side: 'cw', kind: 'dump', stock: { ...emptyStock(), stores: 10 } }
  const stores = () => act(s, 'rations.stores', 'cw', { unit: 'G', source: 'far' })
  const feed = (id: string) => act(s, 'prisoners.feed', 'cw', { hex: 'A4827', source: { type: 'dump', id, nearest: true } })
  assert.throws(stores, /51.12/)
  assert.throws(() => feed('far'), /51.12/)
  s = feed('local')
  assert.equal(book(s).meals.cw.A4827, 1)
  assert.throws(stores, /51.12/)
  s = feed('far')
  s = stores()
  assert.equal(s.depots.far.stock.stores, 7)
  assert.throws(() => feed('far'))
  s = { ...s, phase: 'organization', turn: s.turn + 1, stage: 2, pending: ['water'] }
  assert.throws(() => advance(s), /51.12/)
  s = feed('far')
  assert.equal(s.depots.far.stock.stores, 5)
  assert.equal(advance(s).phase, 'water')
})

test('§§3.36 and 10.29 isolated HQ capture costs no CP, but a real defense or escort prevents capture', () => {
  let s = front()
  s.units.HQ = victim('cw', 'HQ', 'C3219', 4, 'hq')
  const capture = () => act(s, 'prisoners.isolated', 'axis', {
    unit: 'HQ', captor: 'ax', noCombatRatings: true,
    zone: { stacking: 2, rawDefense: 10, projectsIntoHex: true },
  })
  assert.throws(capture, /escort/)
  delete s.units.cw
  s = act({ ...s, phase: 'position' }, 'combat.position', 'cw', {
    unit: 'HQ', ratings: { parenthesized: true, defense: 1 },
  })
  assert.throws(capture, /parenthesized/)
  delete s.registers.combat.profiles.HQ
  const t = capture()
  assert.equal(t.units.HQ.status, 'captured')
  assert.equal(t.units.ax.cp, 0)
  assert.equal(groups(t)[0].points, 1)
})

test('§17.56 destruction of first-line trucks is rounded down once, surviving trucks change hands', () => {
  let s = front(4)
  s.units.t = victim('cw', 't', 'C3219', 7, 'truck')
  s = act({ ...s, phase: 'setup' }, 'transport.assign', 'cw', { trucks: ['t'], duty: 'cargo', target: 'cw' })
  s.phase = 'movement'
  s.depots.lost = { id: 'lost', side: 'cw', hex: 'C3219', kind: 'dump', stock: { ...emptyStock(), stores: 9, ammo: 5 } }
  s = act(s, 'prisoners.surrender', 'cw', { ...declaration, trucks: { roll: 4, selected: [{ unit: 't', points: 7 }] } })
  const trucks = Object.values(s.units).filter(u => u.kind === 'truck' && u.status === 'active')
  assert.deepEqual(trucks.map(u => [u.side, u.toe, u.hex]), [['axis', 3, 'C3220']])
  assert.equal(s.depots.lost.side, 'axis')
  assert.deepEqual(s.depots.lost.stock, { ...emptyStock(), stores: 5, ammo: 2 })
})

function nextTruckStage(s: Game) {
  let t = advance({ ...s, phase: 'stageEnd' })
  if (s.stage === 3) t = advance({ ...t, phase: 'turnEnd' })
  t.phase = 'trucks'
  t.phasing = 'axis'
  return t
}

function western() {
  const initial = front(5)
  initial.units.cw.hex = 'A2810'
  initial.units.ax.hex = 'A2809'
  let s = guarding(act(initial, 'prisoners.surrender', 'cw', { ...declaration, hex: 'A2810' }))
  for (const box of ['Tripolitania', 'Sirte', 'Transit A2802-Tripolitania 2']) {
    assert.throws(() => act(s, 'prisoners.secure', 'axis',
      { party: 'pow1', transfer: { path: [box], clearAndPassable: true } }))
  }
  s = act(s, 'prisoners.secure', 'axis', { party: 'pow1' })
  s.phase = 'trucks'
  return act(s, 'prisoners.escort', 'axis', { from: 'A2809', parties: [{ party: 'pow1' }], guards: ['guard'],
    path: Array.from({ length: 7 }, (_, i) => ({ to: 'A280' + (8 - i), via: 'road' })) })
}

test('§§8.85, 28.16 Axis departure via A2802 takes three full stages on foot and prisoners cannot bypass the leg', () => {
  let s = western()
  const transit = () => act(s, 'prisoners.transit', 'axis', {
    from: s.units.guard.hex, to: 'Tripolitania', parties: [{ party: 'pow1' }], guards: ['guard'],
  })
  assert.equal(s.units.guard.hex, 'A2802')
  assert.throws(transit, /8.85/)
  for (let i = 1; i <= 3; ++i) {
    s = nextTruckStage(s)
    s = transit()
    assert.equal(s.units.guard.cp, 10)
    if (i !== 3) {
      assert.equal(groups(s)[0].hex, s.units.guard.hex)
      assert.equal(groups(s)[0].cp, 8)
      assert.equal(s.registers.movement.transit.guard.position, i)
      assert.throws(transit)
      assert.throws(() => act(s, 'movement.transit', 'axis', { unit: 'guard', to: 'Tripolitania' }))
    }
  }
  assert.equal(groups(s).length, 0)
  assert.equal(s.units.guard.hex, 'Tripolitania')
  assert.equal(s.registers.movement.transit.guard, undefined)
  s = nextTruckStage(s)
  s = act(s, 'prisoners.transit', 'axis', { from: 'Tripolitania', to: 'A2802', guards: ['guard'] })
  assert.equal(s.registers.movement.transit.guard.position, 1)
})

test('§§8.83, 28.18 motorized departure pays fuel once and uses a full stage for guards and truck', () => {
  let s = nextTruckStage(western())
  s.units.t = makeUnit('axis', { id: 't', kind: 'truck', hex: 'A2802', toe: 6, cpa: 30, stock: { fuel: 100 } })
  s = act(s, 'prisoners.transit', 'axis', {
    from: 'A2802', to: 'Tripolitania', parties: [{ party: 'pow1' }], guards: ['guard'], truck: 't',
  })
  assert.equal(s.units.t.stock.fuel, 64)
  assert.equal(s.units.t.cp, 30)
  assert.equal(s.units.guard.cp, 10)
  assert.equal(s.units.t.hex, 'Tripolitania')
  assert.equal(s.units.guard.hex, 'Tripolitania')
  assert.equal(groups(s).length, 0)
})

test('§28.24 escapees can leave a stationary captor, stop at a friendly unit and await training', () => {
  let s = advance(act(front(3), 'prisoners.surrender', 'cw', declaration))
  s.phase = 'trucks'
  s.phasing = 'cw'
  s.units.friend = victim('cw', 'friend', 'C3224', 1)
  const move = (n: number) => act(s, 'prisoners.escapeMove', 'cw', { party: 'pow1', path: walk(21, n), towardFriendly: true })
  assert.throws(() => move(5), /contact/)
  s = move(4)
  assert.equal(groups(s).length, 0)
  const [l] = Object.values(s.registers.forces.lots)
  assert.equal(l.hex, 'E1830')
  assert.equal(l.quantity, 3)
  assert.equal(l.ready, false)
})

function authority(s: Game) {
  s.world = { seed: 42, draws: 0, control: {} }
  return s
}
function choose(s: Game, name: string, side: Side, data: unknown) {
  const command = play.plays.find(p => p.name === 'prisoners.' + name)
  assert.ok(command)
  const next = structuredClone(s)
  command.run(next, side, data)
  return next
}
const terms = { hex: 'C3219', to: 'C3220' }

test('§28.14 the commander may establish a camp after securing a party larger than five', () => {
  for (const n of [5,6]) {
    let s = choose(authority(front(n)), 'surrender', 'cw', terms)
    const party = groups(s)[0].id
    s = choose(s, 'detail', 'axis', { unit: 'ax' })
    if (n > 5) s = choose(s, 'detail', 'axis', { unit: 'ax' })
    s = choose(s, 'secure', 'axis', { party })
    assert.equal(book(s).camps.C3220,undefined)
    assert.equal(plays(s,'axis').some(p=>p.name === 'prisoners.camp'),n > 5)
    assert.throws(() => choose(s,'camp','axis',{hex:'C3221'}),/camp/)
    if (n === 5) assert.throws(() => choose(s,'camp','axis',{hex:'C3220'}),/camp/)
    else {
      s = choose(s,'camp','axis',{hex:'C3220'})
      assert.equal(book(s).camps.C3220,'axis')
      assert.equal(groups(s)[0].points,6)
      assert.equal(plays(s,'axis').some(p=>p.name === 'prisoners.camp'),false)
    }
  }
})

test('Authoritative §17.52–56 checks real approaches, rejects claimed rolls and uses the replay stream', () => {
  const s = authority(front(6))
  s.units.tanks = victim('cw', 'tanks', 'C3219', 10, 'armor')
  const data = { ...terms, weapons: [{ unit: 'tanks', points: 10 }] }
  assert.throws(() => choose(s, 'surrender', 'cw', { ...data, adjacentAndPassable: true }))
  assert.throws(() => choose(s, 'surrender', 'cw', { ...data, weapons: [{ unit: 'tanks', points: 10, roll: 6 }] }))
  const t = choose(s, 'surrender', 'cw', data)
  assert.deepEqual(choose(s, 'surrender', 'cw', data), t)
  assert.equal(s.world!.draws, 0)
  assert.equal(t.world!.draws, 1)
  const [lot] = Object.values(t.registers.forces.lots)
  assert.equal(lot.quantity, 7)
  assert.equal(lot.captured, true)
  assert.equal(lot.ready, true)
  assert.equal(lot.hex, 'C3220')
  assert.equal(t.depots['spoils:1'].stock.ammo, 6)
  s.units.ax.hex = 'C3221'
  assert.throws(() => choose(s, 'surrender', 'cw', { ...data, to: 'C3221' }))
  s.units.ax.hex = 'E3613'
  s.units.cw.hex = 'E3514'
  assert.throws(() => choose(s, 'surrender', 'cw', { hex: 'E3514', to: 'E3613' }))
})

test('Authoritative §§17.51, 19.86 captures colocated replacement lots and anti-tank augmentation', () => {
  let s = front()
  s.phase = 'setup'
  s = act(s, 'forces.receive', 'cw', {
    id: 'men', kind: 'infantry', model: 'rifles', quantity: 4, hex: 'C3219', schedule: 'setup',
  })
  s = act(s, 'forces.receive', 'cw', {
    id: 'gunlot', kind: 'gun', model: '6-pounder', quantity: 2, hex: 'C3219', schedule: 'setup',
  })
  s.registers.forces.guns.cw = { model: '2-pounder', quantity: 3, baseCpa: 10 }
  s.phase = 'movement'
  s = choose(authority(s), 'surrender', 'cw', terms)
  assert.equal(s.registers.forces.guns.cw, undefined)
  assert.equal(s.registers.forces.lots.men, undefined)
  assert.equal(s.registers.forces.lots.gunlot, undefined)
  assert.deepEqual(groups(s).map(g => g.points), [6, 4])
  assert.deepEqual(Object.values(s.registers.forces.lots).map(l => [l.model, l.quantity, l.captured]),
    [['2-pounder', 3, true], ['6-pounder', 2, true]])
})

test('Authoritative §§28.12–18 use terrain, registered enemy ZOCs and actual guard strength', () => {
  let s = choose(authority(front(4)), 'surrender', 'cw', terms)
  const party = groups(s)[0].id
  assert.throws(() => choose(s, 'secure', 'axis', { party }))
  s = choose(s, 'detail', 'axis', { unit: 'ax' })
  assert.throws(() => choose(s, 'secure', 'axis', { party, path: ['FakeTown'] }))
  assert.throws(() => choose(s, 'secure', 'axis', { party, path: ['C3221'], clearAndPassable: true }))
  s = choose(s, 'secure', 'axis', { party })
  s.phase = 'trucks'
  const route = { guards: ['guard:axis:1'], parties: [{ party }], path: ['C3221', 'C3222', 'C3223'] }
  assert.throws(() => choose(s, 'escort', 'axis', { ...route, path: [{ to: 'C3221', via: 'road' }] }))
  const marched = choose(s, 'escort', 'axis', route)
  // Two clear hexes and a track at half price per E-031.
  assert.equal(groups(marched)[0].cp, 5)
  assert.equal(marched.units['guard:axis:1'].cp, 7)
  assert.equal(marched.world!.control.C3222, 'axis')
  const threatened = structuredClone(s)
  for (const k of ['v', 'w']) {
    threatened.units[k] = victim('cw', k, 'C3321', 6)
    threatened.registers.combat.profiles[k] = { ...s.registers.combat.profiles['guard:axis:1'], attack: 1, defense: 1 }
  }
  assert.throws(() => choose(threatened, 'escort', 'axis', route), /10.29/)
})

test('Authoritative §§28.14, 28.23, R-145 close oversized intakes without a deadlock or silent loss', () => {
  let s = choose(authority(front(47)), 'surrender', 'cw', terms)
  s = choose(s, 'detail', 'axis', { unit: 'ax' })
  play.auto!(s)
  assert.equal(intakeWindow(s), 'axis')
  passIntake(s, 'axis')
  assert.deepEqual(groups(s).map(g => [g.state, g.points]).sort(), [['escaped', 7], ['held', 40]])
  assert.equal(book(s).parties['pow:cw:1'].state, 'escaped')
  assert.equal(book(s).camps.C3220, 'axis')
  assert.deepEqual(s.world!.prisonerTransfers, [{ turn: 2, stage: 1, side: 'cw', hex: 'C3220', points: 7, kind: 'escape' }])
  const prior = structuredClone(s)
  play.auto!(s)
  assert.deepEqual(s, prior)
  const u = s.units.reinforcement = victim('axis', 'reinforcement', 'C3220', 3)
  recapture(s, u)
  assert.equal(book(s).parties['pow:axis:1'].state, 'intake')
  assert.equal(book(s).parties['pow:cw:1'], undefined)
  assert.equal(s.world!.prisonerTransfers?.at(-1)?.kind, 'recapture')
})

test('Authoritative §§3.36, 10.29 and R-164 distinguish a real ZOC from an adjacent unit', () => {
  let s = authority(front(1))
  s.units.cw.kind = 'hq'
  s.units.cw.stacking = 0
  inspectZoc(s)
  assert.equal(s.units.cw.status, 'active')
  s.units.b = victim('axis', 'b', 'C3220', 8)
  s.phase = 'position'
  for (const key of ['ax', 'b'])
    s = act(s, 'combat.position', 'axis', { unit: key, ratings: { defense: 2, attack: 1 } })
  const tank = s.units.hull = victim('cw', 'hull', 'C3219', 1, 'armor')
  tank.toe = 0
  s.registers.breakdown.depleted.push(tank.id)
  inspectZoc(s)
  assert.equal(s.units.cw.status, 'captured')
  assert.equal(tank.status, 'captured')
  assert.equal(s.registers.breakdown.depleted.length, 0)
  assert.equal(groups(s).length, 1)
  assert.equal(groups(s)[0].points, 1)
  assert.equal(groups(s)[0].hex, 'C3220')
  assert.equal(s.units.ax.cp, 0)
})

test('Authoritative §§28.15, 51.12 and R-053 ration priority, nearest dump, partial release and unlimited base', () => {
  const s = authority(camp(13))
  s.phase = 'organization'
  s.depots.far = { id: 'far', side: 'axis', hex: 'C3226', kind: 'dump', stock: { ...emptyStock(), stores: 7 } }
  s.depots.near = { id: 'near', side: 'axis', hex: 'C3221', kind: 'dump', stock: { ...emptyStock(), stores: 1 } }
  s.depots.foe = { id: 'foe', side: 'cw', hex: 'C3220', kind: 'dump', stock: { ...emptyStock(), stores: 20 } }
  assert.deepEqual(nearestRations(s, 'axis', 'C3220'), { dumps: ['near', 'far'], base: false })
  play.enter!(s)
  autoFeed(s)
  assert.equal(s.depots.near.stock.stores, 0)
  assert.equal(s.depots.far.stock.stores, 5)
  assert.equal(s.depots.foe.stock.stores, 20)
  s.stage = 2
  s.depots.far.stock.stores = 1
  play.enter!(s)
  assert.equal(book(s).camps.C3220, undefined)
  assert.deepEqual(groups(s).map(g => [g.points, g.state]), [[5, 'held'], [8, 'escaped']])
  assert.deepEqual(book(s).meals.axis, {})
  s.world!.control.E3613 = 'cw'
  assert.deepEqual(nearestRations(s, 'cw', 'E3614'), { dumps: [], base: true })
})

test('Authoritative §28.24 rescue uses an eight-CP search ignoring the captor, with training at the home base', () => {
  const s = choose(authority(front(7)), 'surrender', 'cw', terms)
  s.units.support = victim('cw', 'support', 'C3224', 1)
  s.units.blocker = victim('axis', 'blocker', 'C3221', 10)
  passIntake(s, 'axis')
  assert.equal(groups(s).length, 0)
  const [lot] = Object.values(s.registers.forces.lots)
  assert.equal(lot.hex, 'E1830')
  assert.deepEqual(lot.due, { turn: 6, stage: 1 })
  assert.equal(lot.ready, false)
  assert.equal(lot.quantity, 7)
})

test('Authoritative §§28.24, 52.41 actual water stock prevents attrition for one stage only', () => {
  let s = choose(authority(front(11)), 'surrender', 'cw', terms)
  passIntake(s, 'axis')
  assert.equal(groups(s)[0].state, 'escaped')
  s.phase = 'stageEnd'
  s.weather.C = 'hot'
  s.depots.local = { id: 'local', side: 'cw', hex: 'C3220', kind: 'dump', stock: { ...emptyStock(), water: 2 } }
  play.auto!(s)
  assert.equal(s.depots.local.stock.water, 0)
  s = advance(s)
  assert.equal(groups(s)[0].points, 11)
  s.phase = 'stageEnd'
  play.auto!(s)
  s = advance(s)
  assert.equal(groups(s)[0].points, 9)
})

test('Authoritative §§61.36, 64.3 setup provisions exactly one Benghazi camp in both eligible scenarios', () => {
  for (const scenario of ['tobruk', 'fox', 'campaign'] as const) {
    const s = authority(createGame({ scenario }))
    play.enter!(s)
    play.enter!(s)
    const n = scenario === 'campaign' ? 0 : 1
    assert.equal(groups(s).length, n)
    assert.equal(Object.keys(book(s).guards).length, n)
    if (n) {
      assert.equal(groups(s)[0].points, 10)
      assert.equal(groups(s)[0].italian, true)
      assert.equal(book(s).camps.A4827, 'cw')
      assert.equal(s.units['guard:cw:benghazi'].stock.ammo, s.logistics ? 1 : 0)
    }
  }
})

test('R-152, E-012 capture separates armored cars, unarmored reconnaissance, model variants and ground crews', () => {
  let s = front()
  s.phase = 'setup'
  for (const key of ['armoredCar', 'motorcycle', 'camel', 'unarmoredRecce']) {
    s.units[key] = victim('cw', key, 'C3219', 4, 'recce')
    s = act(s, 'forces.profile', 'cw', { unit: key, specialty: key })
    recordCapture(s, s.units[key], 3)
  }
  recordCapture(s, victim('cw', 'tanks', 'C3219', 4, 'armor'), 1, 'C3220', 'cruiser')
  recordCapture(s, victim('cw', 'crew', 'C3219', 1, 'sgsu'), 1)
  assert.deepEqual(groups(s).map(g => [g.origin, g.points]), [['motorcycle', 3], ['camel', 3], ['unarmoredRecce', 3]])
  assert.deepEqual(Object.values(s.registers.forces.lots).map(l => [l.model, l.quantity]), [['armoredCar', 6], ['cruiser', 1]])
})

test('Authoritative §28.12 automatically uses an existing guard within three unobstructed hexes', () => {
  for (const at of ['C3222', 'C3225']) {
    let s = authority(front(6))
    s.units.det = victim('axis', 'det', at, 3)
    s = choose(s, 'detail', 'axis', { unit: 'det' })
    s = choose(s, 'surrender', 'cw', terms)
    s.confirmed = ['axis']
    resolvePlay(s)
    assert.equal(intakeWindow(s), 'axis')
    passIntake(s, 'axis')
    assert.deepEqual(s.confirmed, ['axis'])
    const [g] = groups(s)
    assert.equal(g.cp, 0)
    assert.equal(g.points, 6)
    if (at === 'C3222') {
      assert.equal(g.state, 'held')
      assert.equal(g.hex, at)
      assert.equal(book(s).camps[at], 'axis')
      assert.equal(s.units['guard:axis:1'].cp, 0)
    } else {
      assert.equal(g.state, 'escaped')
      assert.equal(g.hex, 'C3220')
    }
  }
})

test('§28.14 the default placement fills the local camp and moves only its overflow to a second guard', () => {
  let s = authority(front(47))
  s.units.det = victim('axis', 'det', 'C3222', 2)
  for (const unit of ['ax', 'det']) s = choose(s, 'detail', 'axis', { unit })
  s = choose(s, 'surrender', 'cw', terms)
  passIntake(s, 'axis')
  assert.deepEqual(groups(s).map(g => [g.state, g.hex, g.points]).sort(), [['held', 'C3220', 40], ['held', 'C3222', 7]])
  assert.deepEqual(book(s).camps, { C3220: 'axis', C3222: 'axis' })
  assert.equal(s.world!.prisonerTransfers, undefined)
})

test('Authoritative §28.24 escape moves closer to safety and uses a water supply along the route', () => {
  let s = choose(authority(front(6)), 'surrender', 'cw', terms)
  s.units.support = victim('cw', 'support', 'C3230', 1)
  passIntake(s, 'axis')
  assert.equal(groups(s)[0].state, 'escaped')
  s.phasing = 'cw'
  s.phase = 'trucks'
  s.depots.water = { id: 'water', side: 'cw', hex: 'C3221', kind: 'dump', stock: { ...emptyStock(), water: 1 } }
  const party = groups(s)[0].id
  assert.throws(() => choose(s, 'escapeMove', 'cw', { party, path: ['C3320'] }), /28.24/)
  s = choose(s, 'escapeMove', 'cw', { party, path: ['C3221', 'C3222'] })
  assert.equal(groups(s)[0].watered, true)
  assert.equal(s.depots.water.stock.water, 0)
  assert.equal(groups(s)[0].cp, 4)
  assert.equal(groups(s)[0].hex, 'C3222')
})

test('Authoritative §§8.85, 28.16 use A2802 to reach the Tripolitania departure point', () => {
  let s = authority(western())
  const data = { guards: ['guard'], parties: [{ party: 'pow1' }], to: 'Tripolitania' }
  assert.throws(() => choose(s, 'transit', 'axis', data))
  for (let stage = 0; stage < 3; stage++) {
    s = nextTruckStage(s)
    s = choose(s, 'transit', 'axis', data)
  }
  assert.equal(groups(s).length, 0)
  assert.equal(s.units.guard.hex, 'Tripolitania')
  for (let stage = 0; stage < 3; stage++) {
    s = nextTruckStage(s)
    s = choose(s, 'transit', 'axis', { guards: ['guard'], to: 'A2802' })
  }
  assert.equal(s.units.guard.hex, 'A2802')
  assert.equal(s.world!.control.A2802, 'axis')
})

test('§§3.34–36, 17.51 a staff without weapons still yields one prisoner and mixed weapons retain their models', () => {
  const s = authority(createGame({ scenario: 'tobruk', mode: 'full' }))
  const bare = addCounter(s, 'unit:cw:2-spt', 'C3220')
  const guns = addCounter(s, 'unit:it:61st-regt-mtr-hq', 'C3221')
  const tanks = addCounter(s, 'unit:cw:5-rtr', 'C3222')
  assert.equal(bare.toe, 0)
  surrenderUnit(s, bare)
  surrenderUnit(s, guns)
  surrenderUnit(s, tanks)
  assert.deepEqual(groups(s).map(g => [g.origin, g.points]), [[bare.id, 1], [guns.id, 1]])
  assert.deepEqual(Object.values(s.registers.forces.lots).map(l => [l.model, l.quantity]).sort(), [
    ['weapon:cw:a13-cruiser', 4], ['weapon:cw:a9-cruiser', 1], ['weapon:it:65-17-gun', 2],
  ])
})

test('§§26.25, 28.18 convoy mine entry uses the basic truck CPA, a seeded loss and a mandatory stop', () => {
  const s = authority(camp(2))
  s.phase = 'trucks'
  s.world!.seed = 2
  s.units.ax.hex = s.units.guard.hex = groups(s)[0].hex = 'D3324'
  addTrucks(s, 'axis', 'truck', 'D3324', 'medium', 3)
  s.units.truck.stock.fuel = 18
  ensureSite(s, 'D3325').mine = { side: 'cw', dummy: false, revealed: false }
  const order = { guards: ['guard'], truck: 'truck', parties: [{ party: 'pow1' }], path: ['D3325', 'D3326'] }
  const t = choose(s, 'escort', 'axis', order)
  assert.deepEqual(t, choose(s, 'escort', 'axis', order))
  assert.equal(t.registers.engineering.sites.D3325.mine!.revealed, true)
  assert.equal(t.units.truck.cp, 24.5)
  assert.equal(t.units.truck.toe, 2)
  assert.equal(t.units.guard.hex, 'D3325')
  assert.equal(groups(t)[0].hex, 'D3325')
  assert.equal(groups(t)[0].points, 2)
  assert.equal(t.world!.draws, 1)
  assert.equal(s.world!.draws, 0)
})

test('§28.25 a detail formed or returned in place has not moved into the escapees’ hex', () => {
  let s = choose(authority(front(3)), 'surrender', 'cw', terms)
  passIntake(s, 'axis')
  s = choose(s, 'detail', 'axis', { unit: 'ax' })
  assert.equal(groups(s)[0].state, 'escaped')
  s = choose(s, 'return', 'axis', { guard: 'guard:axis:1' })
  assert.equal(groups(s)[0].state, 'escaped')
  assert.equal(s.units.ax.toe, 8)
  assert.equal(s.world!.prisonerTransfers!.length, 1)
})

test('§§17.52, 28.24 an opening Last Chance surrender across the D/E seam closes without a referee', () => {
  const s = startGame(configSchema.parse({ scenario: 'last-chance', mode: 'full', seed: 42 }))
  const pass = () => runAction(s, { actor: nextPlayer(s)!, name: 'pass', data: {} })
  pass()
  pass()
  assert.equal(s.phase, 'railPlan')
  runAction(s, { actor: 'cw', name: 'prisoners.surrender', data: { hex: 'E3101', to: 'D3133' } })
  const n = groups(s).reduce((sum, g) => sum + g.points, 0)
  assert.equal(n, 48)
  assert.ok(groups(s).every(g => g.state === 'intake' && g.hex === 'D3133'))
  // 56 captured RP plus two existing SP. The compulsory load may shrink only.
  assert.equal(s.world!.stackAllowance?.D3133, 14)
  const staffed = structuredClone(s)
  runAction(staffed, { actor: 'axis', name: 'prisoners.detail', data: { unit: 'unit:it:23rd-bersaglieri-mtr-bn' } })
  runAction(staffed, { actor: 'axis', name: 'pass', data: {} })
  assert.equal(book(staffed).camps.D3133, 'axis')
  assert.equal(groups(staffed).filter(g => g.state === 'held').reduce((sum, g) => sum + g.points, 0), 40)
  assert.equal(nextPlayer(s), 'axis')
  pass()
  assert.equal(s.phase, 'railPlan')
  assert.equal(nextPlayer(s), 'cw')
  assert.equal(groups(s).length, 0)
  assert.equal(s.world!.prisonerTransfers!.reduce((sum, transfer) => sum + transfer.points, 0), n)
  const repatriated = Object.values(s.registers.forces.lots).filter(l => l.model === 'repatriated')
  assert.equal(repatriated.reduce((sum, l) => sum + l.quantity, 0), n)
  assert.ok(repatriated.every(l => l.side === 'cw' && !l.ready && l.due.turn === 106 && l.due.stage === 1))
})

test('§§9.14, 17.54, R-152, R-189 only compulsory capture raises the limit, and relief expires as RP depart', () => {
  let s = authority(front(3))
  s.units.tank = victim('cw', 'tank', 'C3219', 31, 'armor')
  s = choose(s, 'surrender', 'cw', terms)
  passIntake(s, 'axis')
  assert.equal(s.world!.stackAllowance?.C3220, 8)
  s.phase = 'stageEnd'
  const [lot] = Object.values(s.registers.forces.lots)
  lot.quantity -= 5
  movement.auto!(s)
  assert.equal(s.world!.stackAllowance?.C3220, 7)
  s.units.extra = victim('axis', 'extra', 'C3220', 6)
  assert.throws(() => movement.auto!(s), /9.14/)
  delete s.units.extra
  lot.quantity -= 5
  movement.auto!(s)
  assert.equal(s.world!.stackAllowance?.C3220, undefined)
})

test('§28.12 the capturing commander gets the first decision after an opposing voluntary surrender', () => {
  const m = createMatch({ scenario: 'last-chance', mode: 'land' })
  while (m.phase !== 'movement') {
    assert.ok(m.length < 150)
    m.submit({ actor: m.actor!, name: 'pass' })
  }
  assert.equal(m.actor, 'axis')
  const cw = m.port('cw'), axis = m.port('axis')
  m.submit({ actor: 'axis', name: 'prisoners.surrender', data: { hex: 'D3032', to: 'D3033' } })
  assert.equal(m.phase, 'movement')
  assert.equal(m.actor, 'cw')
  assert.equal(cw.status().interrupt, 'prisoners')
  assert.deepEqual(cw.status().orders.sort(), ['prisoners.detail', 'prisoners.secure'])
  assert.deepEqual(cw.status().choices, [{ name: 'pass', actor: 'cw', data: {} }])
  assert.deepEqual(axis.status().orders, [])
  assert.deepEqual(axis.moves('unit:de:15-krad-bn'), [])
  assert.deepEqual(cw.moves('unit:cw:2-28-aus'), [])
  assert.equal(axis.validate({ name: 'pass' }).ok, false)
  assert.equal(cw.validate({ name: 'movement.move', data: { unit: 'unit:cw:2-28-aus', path: ['D3033'] } }).ok, false)
  const pending = Object.values(cw.view().registers.prisoners.parties)
  assert.equal(pending.length, 15)
  assert.equal(pending.reduce((total, p) => total + p.points, 0), 51)
  assert.deepEqual(axis.view().registers.prisoners.parties, {})
  m.submit({ actor: 'cw', name: 'prisoners.detail', data: { unit: 'unit:cw:2-28-aus' } })
  m.submit({ actor: 'cw', name: 'prisoners.secure', data: { party: 'pow:cw:1', path: ['E3001'] } })
  const group = cw.view().registers.prisoners.parties['pow:cw:1']
  assert.deepEqual([group.state, group.hex, group.cp], ['held', 'E3001', 0])
  assert.equal(m.actor, 'cw')
  m.submit({ actor: 'cw', name: 'pass' })
  assert.equal(m.actor, 'axis')
  assert.equal(m.phase, 'movement')
  assert.equal(axis.status().interrupt, null)
  const after = cw.view().registers.prisoners
  assert.equal(after.camps.E3001, 'cw')
  assert.equal(Object.values(after.parties).reduce((total, p) => total + p.points, 0), 40)
  assert.equal(after.transfers.reduce((total, p) => total + p.points, 0), 11)
  assert.equal(replay(m.log()).hash, m.hash)
})

test('§28.12 both sides take prisoners together and a sealed placement stays sealed during each intake', () => {
  const s = authority(front(8))
  s.phase = 'position'
  s.confirmed = ['axis']
  for (const key of ['ax', 'cw', 'ax', 'cw']) {
    const host = key === 'ax' ? s.units.cw : s.units.ax
    patrolCapture(s, s.units[key], 3, host.side, host.hex)
  }
  assert.equal(nextPlayer(s), 'axis')
  assert.deepEqual(plays(s, 'cw'), [])
  assert.ok(plays(s, 'axis').every(p => ['prisoners.secure', 'prisoners.detail'].includes(p.name)))
  assert.throws(() => passIntake(s, 'cw'))
  runAction(s, { actor: 'axis', name: 'prisoners.detail', data: { unit: 'ax' } })
  assert.deepEqual(s.confirmed, ['axis'])
  runAction(s, { actor: 'axis', name: 'pass', data: {} })
  assert.equal(intakeWindow(s), 'cw')
  assert.equal(nextPlayer(s), 'cw')
  assert.ok(groups(s).every(g => g.state === (g.side === 'cw' ? 'held' : 'intake')))
  runAction(s, { actor: 'cw', name: 'prisoners.detail', data: { unit: 'cw' } })
  runAction(s, { actor: 'cw', name: 'pass', data: {} })
  assert.equal(intakeWindow(s), null)
  assert.equal(nextPlayer(s), 'cw')
  assert.deepEqual(s.confirmed, ['axis'])
  assert.deepEqual(book(s).camps, { C3220: 'axis', C3219: 'cw' })
  assert.equal(groups(s).filter(g => g.state === 'held').length, 4)
  assert.ok(plays(s, 'cw').some(p => p.name === 'combat.position'))
})

test('§§3.36, 28.12 a capture during automatic resolution suspends and then resumes the phase exactly once', () => {
  const s = authority(front(1))
  s.units.cw.kind = 'hq'
  s.units.cw.stacking = 0
  s.units.b = victim('axis', 'b', 'C3220', 8)
  for (const key of ['ax', 'b']) s.registers.combat.profiles[key] = {
    attack: 1, defense: 2, barrage: 0, antiArmor: 0, vulnerability: 0, protection: 0,
    heavyInfantry: false, parenthesized: false, parenthesizedAnti: false, flak: false, halftrack: false,
  }
  runAction(s, { actor: 'axis', name: 'pass', data: {} })
  assert.equal(s.phase, 'movement')
  assert.equal(intakeWindow(s), 'axis')
  assert.deepEqual(s.world!.pendingControl, { type: 'done', actor: 'axis', phase: 'movement' })
  assert.equal(groups(s)[0].state, 'intake')
  const passed = structuredClone(s)
  runAction(passed, { actor: 'axis', name: 'pass', data: {} })
  assert.equal(passed.world!.pendingControl, undefined)
  assert.equal(intakeWindow(passed), null)
  assert.equal(passed.world!.prisonerTransfers?.length, 1)
  runAction(s, { actor: 'axis', name: 'prisoners.detail', data: { unit: 'ax' } })
  assert.equal(s.phase, 'movement')
  runAction(s, { actor: 'axis', name: 'prisoners.secure', data: { party: 'pow:axis:1' } })
  assert.notEqual(s.phase, 'movement')
  assert.equal(s.world!.pendingControl, undefined)
  assert.equal(intakeWindow(s), null)
  assert.deepEqual(groups(s).map(g => [g.state, g.points]), [['held', 1]])
})
