import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Game, Side, Unit } from '../src/model.ts'
import { transition } from '../src/engine.ts'
import { runAction } from '../src/gameplay.ts'
import { act, advance, fixture } from '../src/testing.ts'
import { makeUnit } from '../src/units.ts'
import { cost, distance, offMapDistance, progress, satisfy } from '../src/rules/movement.ts'
import { movement as plays, movementProbe, moveOptions, needsReaction, retreatRoute } from '../src/play/movement.ts'
import { ensureSite } from '../src/rules/engineering.ts'
import { addTrucks, configure } from '../src/rules/transport.ts'
import { cell, distance as mapDistance } from '../src/world/map.ts'
import { boardIndex } from '../src/world/board.ts'

function counter(s: Game, id: string, side: Side, hex: string, props: Partial<Unit> = {}) {
  const u = makeUnit(side, { id, kind: 'infantry', hex, cpa: 10, toe: 4,
    stock: { fuel: 500, water: 100, stores: 20, ammo: 100 } })
  s.units[id] = Object.assign(u, props)
  return u
}
const card = (hex: string) => ({ to: hex })
function move(s: Game, unit: string, steps: string[], more: object = {}) {
  return act(s, 'movement.move', s.phasing!, { unit, path: steps.map(card), ...more })
}
function until(s: Game, phase: Game['phase']) {
  for (let i = 0; i < 30 && s.phase !== phase; i++) s = advance(s)
  assert.equal(s.phase, phase)
  return s
}
function repeat(s: Game) {
  return transition(until(s, 'release'), { type: 'release', actor: s.phasing, repeat: true })
}

test('§56.26 board distances use alternating rows and 33-column sections', () => {
  for (const at of ['B4808', 'B4810', 'B4709', 'B4710', 'B4909', 'B4910'])
    assert.equal(distance('B4809', at), 1)
  assert.equal(distance('B4809', 'B4708'), 2)
  assert.equal(distance('C4807', 'B1725'), 31)
  assert.equal(distance('B4809', 'B1725'), 31)
  assert.equal(distance('B4833', 'C 4801'), 1)
  assert.equal(distance('A2629', 'E2629'), 132)
  assert.equal(distance('Tobruk', 'C4807'), null)
})

test('§8.37 and errata halve track terrain and side costs without rounding per hex', () => {
  const s = fixture('movement')
  const u = counter(s, 'arm', 'axis', 'B4809', { kind: 'armor', motorized: true, cpa: 25 })
  const road = (via: string) => ({ to: 'B4810', terrain: 'rough', edge: 'wadi', via })
  assert.deepEqual(cost(s, u, u.hex, road('open')), { cp: 8, bp: 16, sandCp: 0 })
  assert.deepEqual(cost(s, u, u.hex, road('track')), { cp: 4, bp: 8, sandCp: 0 })
  assert.deepEqual(cost(s, u, u.hex, road('track'), 'lightTruck'), { cp: 4, bp: 10, sandCp: 0 })
  assert.deepEqual(cost(s, u, u.hex, road('road')), { cp: 0.5, bp: 0.5, sandCp: 0 })
  assert.deepEqual(cost(s, u, u.hex, road('unfinished')), cost(s, u, u.hex, road('track')))
  s.weather.B = 'rain'
  assert.throws(() => cost(s, u, u.hex, road('track')), /Flooded wadi/)
  assert.deepEqual(cost(s, u, u.hex, road('road')), { cp: 4, bp: 4, sandCp: 0 })
  s.weather.B = 'sand'
  assert.deepEqual(cost(s, u, u.hex, road('open')), { cp: 16, bp: 16, sandCp: 16 })
  assert.deepEqual(cost(s, u, u.hex, { to: 'B4810', terrain: 'delta' }), { cp: 4, bp: 2, sandCp: 0 })
})

test('§§8.32–45, 29.58 prohibit vehicle obstacles and leaving marsh off-road', () => {
  let s = fixture('movement')
  const u = counter(s, 'arm', 'axis', 'B4809', { kind: 'armor', motorized: true, cpa: 25 })
  for (const step of [
    { edge: 'upEscarpment', via: 'road' }, { edge: 'downEscarpment' }, { terrain: 'swamp' },
    { terrain: 'marsh' }, { edge: 'majorRiver' }, { edge: 'sea' }, { edge: 'lake' },
  ]) assert.throws(() => cost(s, u, u.hex, { to: 'B4810', ...step }))
  assert.throws(() => cost(s, u, u.hex, { to: 'B4810', terrain: 'desert', via: 'track' }, 'motorcycle'))
  assert.deepEqual(cost(s, u, u.hex, { to: 'B4810', edge: 'downEscarpment', via: 'track' }),
    { cp: 9, bp: 8, sandCp: 0 })
  s.weather.B = 'rain'
  assert.throws(() => cost(s, u, u.hex, { to: 'B4810', terrain: 'delta' }), /delta/)
  s = act(s, 'movement.move', 'axis', { unit: 'arm', path: [{ to: 'B4810', terrain: 'marsh', via: 'track' }] })
  assert.throws(() => move(s, 'arm', ['B4811']), /marsh/)
})

test('§§8.13 and 8.19 reject jumps, enemy occupation and crossing Marble Arch', () => {
  const s = fixture('movement', { phasing: 'cw' })
  counter(s, 'p', 'cw', 'A2109')
  counter(s, 'e', 'axis', 'A2110')
  assert.throws(() => move(s, 'p', ['A2108']), /Marble Arch/)
  assert.throws(() => move(s, 'p', ['A2110']), /Enemy-occupied/)
  assert.throws(() => move(s, 'p', ['A2111']), /adjoining/)
  assert.throws(() => move(s, 'p', ['A2109']), /adjoining/)
  assert.throws(() => act(s, 'movement.move', 'axis', { unit: 'e', path: [card('A2111')] }))
  assert.equal(s.units.p.cp, 0)
})

test('§§6, 8.17 charge contact and engaged separately, 150% ceiling rejects atomically', () => {
  const s = fixture('movement')
  const u = counter(s, 'p', 'axis', 'D2001', { cpa: 8 })
  const data = ['D2002', 'D2003', 'D2004', 'D2005']
  let p = move(s, 'p', data, { contact: true })
  assert.equal(p.units.p.cp, 10)
  assert.equal(p.units.p.cohesion, -2)
  u.engaged = true
  p = move(s, 'p', data, { contact: true })
  assert.equal(p.units.p.cp, 12)
  assert.equal(p.units.p.engaged, false)
  assert.throws(() => move(p, 'p', ['D2006']), /150%/)
  assert.equal(p.units.p.hex, 'D2005')
  assert.equal(s.units.p.hex, 'D2001')
})

test('§§8.23, 18.25 repeat travel requires proximity or immediate release', () => {
  let s = fixture('reserve')
  counter(s, 'p', 'axis', 'D2001')
  counter(s, 'r', 'axis', 'D2001')
  s = advance(act(s, 'reserve.designate', 'axis', { units: ['r'] }))
  s = move(s, 'p', ['D2002'])
  s = move(s, 'r', ['D2002'])
  assert.throws(() => move(s, 'r', ['D2003']), /Reserve/)
  s = act(until(s, 'release'), 'reserve.release', 'axis', { units: ['r'] })
  s = repeat(s)
  assert.throws(() => move(s, 'p', ['D2003']), /8.23/)
  s = move(s, 'r', ['D2003'])
  s = repeat(s)
  assert.throws(() => move(s, 'r', ['D2004']), /8.23/)
})

test('§§8.5 and 49.13 reaction suspends and resumes the original fuel block', () => {
  let s = fixture('movement')
  counter(s, 'p', 'axis', 'D2001', { cpa: 25, toe: 2, motorized: true, fuelRate: 3 })
  counter(s, 'e', 'cw', 'D2003', { cpa: 20, motorized: true })
  s = move(s, 'p', ['D2002'])
  const r = transition(s, { type: 'react', actor: 'axis' })
  assert.throws(() => move(r, 'p', ['D2001']))
  const after = act(r, 'movement.react', 'cw', { unit: 'e', path: [card('D2004')] })
  assert.equal(after.units.e.cp, 2)
  assert.throws(() => act(after, 'movement.react', 'cw', { unit: 'e', path: [card('D2005')] }))
  s = move(advance(after), 'p', ['D2003'])
  assert.equal(s.units.p.stock.fuel, 494)
  assert.equal(s.units.p.cp, 4)
  assert.equal(s.registers.movement.vacated.includes('D2003'), true)
})

test('§8.53 reaction checks speed with declaration, prior contact, and §8.54 size exception', () => {
  const s = fixture('movement')
  counter(s, 'p', 'axis', 'D2001', { cpa: 26, motorized: true })
  const v = counter(s, 'e', 'cw', 'D2003', { cpa: 20, motorized: true })
  function react(declareAssault: boolean, contact = false) {
    const r = transition(move(s, 'p', ['D2002'], { declareAssault }), { type: 'react', actor: 'axis' })
    return act(r, 'movement.react', 'cw', { unit: 'e', contact, path: [card('D2004')] })
  }
  assert.throws(() => react(true), /Faster/)
  assert.throws(() => react(false, true), /already/)
  assert.equal(react(false).units.e.hex, 'D2004')
  v.stacking = 5
  v.kind = 'infantry'
  assert.equal(react(true).units.e.hex, 'D2004')
})

test('§§10.23 and 10.31 require stopping and addressing every recorded ZOC', () => {
  let s = fixture('movement')
  counter(s, 'p', 'axis', 'D2001')
  const step = { to: 'D2002', zones: [{ hex: 'D2003', battalions: 2 }] }
  const enter = (contact: boolean, rest: object[] = []) =>
    act(s, 'movement.move', 'axis', { unit: 'p', contact, path: [step, ...rest] })
  assert.throws(() => enter(false, [card('D2102')]), /Stop immediately/)
  assert.throws(() => enter(true), /10.24/)
  s = enter(false)
  assert.throws(() => move(s, 'p', ['D2001']), /10.23/)
  s = until(s, 'barrage')
  s = act(s, 'movement.resolve', 'referee', { kind: 'barrage', target: 'D2003', actual: 1 })
  const insufficient = until(s, 'assault')
  assert.throws(() => advance(insufficient), /10.3/)
  const failed = act(insufficient, 'movement.resolve', 'referee', { kind: 'probe', target: 'D2003', basic: -5 })
  assert.throws(() => advance(failed), /10.3/)
  const probe = act(insufficient, 'movement.resolve', 'referee', { kind: 'probe', target: 'D2003', basic: -4 })
  assert.equal(advance(probe).phase, 'release')
  satisfy(s, 'D2003', 'barrage', 1)
  assert.equal(until(s, 'release').phase, 'release')
})

test('§10.36 compulsory retreat costs terrain CP and three extra disorganization', () => {
  let s = fixture('movement')
  counter(s, 'p', 'axis', 'D2005')
  s = act(s, 'movement.observe', 'cw', { unit: 'p', near: true, zones: [{ hex: 'D2006' }] })
  s = until(s, 'assault')
  const d = { unit: 'p', target: 'D2006' }
  assert.throws(() => act(s, 'movement.withdraw', 'axis', { ...d, path: ['D2004', 'D2003', 'D2004'].map(card) }))
  const next = act(s, 'movement.withdraw', 'axis', { ...d, path: ['D2004', 'D2003', 'D2002'].map(card) })
  assert.equal(next.units.p.cp, 10)
  assert.equal(next.units.p.cohesion, -3)
  assert.equal(advance(next).phase, 'release')
  assert.equal(act(s, 'movement.withdraw', 'axis', { ...d, blockedByZoc: true }).units.p.status, 'captured')
})

test('§§9.31–33 and 32.9 road-space limit does not replace stacking at a stop', () => {
  const s = fixture('movement')
  counter(s, 'p', 'axis', 'D2001', { motorized: true, cpa: 20 })
  for (let i = 0; i < 5; i++) counter(s, 'p' + i, 'axis', 'D2002')
  const d = { unit: 'p', path: [{ to: 'D2002', via: 'road' }, card('D2003')] }
  assert.throws(() => act(s, 'movement.move', 'axis', d), /9.33/)
  assert.equal(move(s, 'p', ['D2002', 'D2003']).units.p.hex, 'D2003')
  assert.equal(act({ ...s, mode: 'land', logistics: false }, 'movement.move', 'axis', d).units.p.cp, 2.5)
  counter(s, 'last', 'axis', 'D2002')
  assert.throws(() => move(s, 'p', ['D2002']), /9.31/)
  assert.equal(move(s, 'p', ['D2002', 'D2003']).units.p.hex, 'D2003')
})

test('§§6.3 and 26 mines incur full terrain surcharge and a die unless escorted', () => {
  const s = fixture('movement')
  counter(s, 'p', 'axis', 'D2001', { kind: 'armor', cpa: 25, motorized: true })
  const step = { to: 'D2002', mine: 'enemy' }
  assert.throws(() => act(s, 'movement.move', 'axis', { unit: 'p', path: [step] }), /mine roll/)
  const exposed = act(s, 'movement.move', 'axis', { unit: 'p', path: [{ ...step, mineRolls: { p: 5 } }] })
  assert.equal(exposed.units.p.cp, 27)
  assert.equal(exposed.units.p.toe, 3)
  counter(s, 'q', 'axis', 'D2001', { kind: 'engineer' })
  const escorted = act(s, 'movement.move', 'axis', { unit: 'p', stack: ['q'], path: [step] })
  assert.equal(escorted.units.p.cp, 6)
  assert.equal(escorted.units.p.toe, 4)
  assert.equal(escorted.units.q.cp, 4)
})

test('§8.8 transit can reverse, consumes the stage CPA, and skips breakdown', () => {
  assert.equal(offMapDistance('Tunis', 'A2802', 10), 14)
  assert.equal(offMapDistance('A2802', 'Tunis', 20), 5)
  assert.equal(offMapDistance('A2802', 'Tunis', 25), 4)
  let s = fixture('movement')
  counter(s, 'p', 'axis', 'Tripoli', { cpa: 20, motorized: true, kind: 'armor', fuelRate: 1 })
  const step = (to: string) => act(s, 'movement.transit', 'axis', { unit: 'p', to })
  s = step('A2802')
  assert.equal(s.units.p.stock.fuel, 484)
  assert.equal(s.units.p.cp, 20)
  assert.equal(s.registers.breakdown.wear.p, undefined)
  assert.throws(() => step('A2802'))
  assert.throws(() => move(s, 'p', ['D2003']))
  s = advance({ ...s, phase: 'stageEnd' })
  s = { ...s, phase: 'movement', phasing: 'axis' }
  assert.throws(() => step('Gabes'))
  assert.equal(step('Tripoli').units.p.hex, 'Tripoli')
  assert.equal(step('A2802').units.p.hex, 'A2802')
})

function real(phase: Game['phase'] = 'movement'): Game {
  return fixture(phase, { world: { seed: 42, draws: 0, control: {} } })
}
function choose(s: Game, name: string, actor: Side, choices: unknown): Game {
  const draft = structuredClone(s)
  plays.plays.find(p => p.name === 'movement.' + name)!.run(draft, actor, choices)
  return draft
}
function stationed(s: Game, key: string, side: Side, location: string, props: Partial<Unit> = {}) {
  const u = counter(s, key, side, location, { stacking: 2, toe: 5, maxToe: 5, ...props })
  s.registers.combat.profiles[key] = {
    attack: 1, defense: 2, antiArmor: 0, barrage: 0, vulnerability: 0, protection: 0,
    parenthesized: false, parenthesizedAnti: false, heavyInfantry: false, flak: false, halftrack: false,
  }
  return u
}

test('Digital §8.13 rejects manufactured prices, crossings, outcomes and illegal destinations', () => {
  const s = real()
  stationed(s, 'unit:it:test', 'axis', 'A3933', { motorized: true, cpa: 20, kind: 'armor' })
  const o = { unit: 'unit:it:test', path: ['B3901'] }
  for (const payload of [
    { ...o, terrain: 'clear' }, { ...o, path: [{ to: 'B3901', via: 'road' }] },
    { ...o, contact: false }, { ...o, via: ['road'] }, { ...o, cp: 0.5 },
    { ...o, zones: [] }, { ...o, path: ['B9999'] }, { ...o, path: ['E3613'] }, o,
  ]) assert.throws(() => choose(s, 'move', 'axis', payload))
  const before = structuredClone(s)
  const options = moveOptions(s, 'axis', o.unit)
  assert.deepEqual(before, s)
  assert(!options.includes('B3901'))
  assert.deepEqual(moveOptions(s, 'cw', o.unit), [])
  assert.deepEqual(moveOptions(s, 'axis', 'missing'), [])
  for (const to of options) assert.equal(choose(s, 'move', 'axis', { ...o, path: [to] }).units[o.unit].hex, to)
})

test('R-002, E-031 digital road and track, double-feature wadi, replay and occupation', () => {
  let s = real()
  stationed(s, 'p', 'axis', 'D2001')
  const m = { unit: 'p', path: ['D2002', 'D2003', 'D2004'] }
  assert.throws(() => choose(s, 'move', 'axis', { ...m, via: ['road', 'auto', 'auto'] }))
  const t = choose(s, 'move', 'axis', m)
  assert.equal(t.units.p.cp, 5)
  assert.deepEqual(t.world!.control, { D2002: 'axis', D2003: 'axis', D2004: 'axis' })
  assert.deepEqual(t, choose(s, 'move', 'axis', m))
  assert.equal(choose(s, 'move', 'axis', { ...m, via: ['open', 'auto', 'auto'] }).units.p.cp, 6)
  s = real()
  stationed(s, 'p', 'axis', 'A2032')
  const downhill = { unit: 'p', path: ['A2033'] }
  assert.equal(choose(s, 'move', 'axis', downhill).units.p.cp, 2)
  assert.equal(choose(s, 'move', 'axis', { ...downhill, via: ['open'] }).units.p.cp, 4)
  s.weather.A = 'rain'
  assert.throws(() => choose(s, 'move', 'axis', downhill))
})

test('R-139 permits a reaction to a new ZOC, stops after the first approach and checks prior ZOCs', () => {
  const s = real()
  stationed(s, 'p', 'axis', 'D2001', { motorized: true, cpa: 20 })
  stationed(s, 'd', 'cw', 'D2003', { motorized: true, cpa: 20 })
  plays.enter!(s)
  const d = { unit: 'p', path: ['D2002', 'D2102'] }
  const t = choose(s, 'move', 'axis', d)
  assert.equal(t.units.p.hex, 'D2002')
  assert.equal(needsReaction(t), true)
  assert.deepEqual(moveOptions(t, 'axis', 'p'), [])
  assert.throws(() => choose(t, 'move', 'axis', { unit: 'p', path: ['D2001'] }))
  const paused = transition(t, { type: 'react', actor: 'axis' })
  assert(moveOptions(paused, 'cw', 'd').includes('D2004'))
  assert.throws(() => choose(paused, 'react', 'cw', { unit: 'd', path: ['D2103'] }))
  const r = choose(paused, 'react', 'cw', { unit: 'd', path: ['D2004', 'D2005', 'D2006'] })
  assert.equal(r.units.d.cp, 6)
  assert.throws(() => choose(r, 'react', 'cw', { unit: 'd', path: ['D2007'] }))
  const next = advance(r)
  plays.auto!(next)
  const finished = advance(next)
  assert.deepEqual(finished.registers.movement.eligible, [])
  assert.deepEqual(finished.registers.movement.hold, {})
  stationed(s, 'a', 'axis', 'D2103')
  plays.enter!(s)
  assert.equal(needsReaction(choose(s, 'move', 'axis', d)), false)
})

test('E-009 and R-001 automatic surrender on approach, §35.12 unsupported SGSU escape or loss', () => {
  const s = real()
  stationed(s, 'p', 'axis', 'D2001')
  stationed(s, 'dead', 'cw', 'D2003', { cohesion: -26 })
  const attack = { unit: 'p', path: ['D2002'] }
  assert.equal(choose(s, 'move', 'axis', attack).units.dead.status, 'captured')
  delete s.units.dead
  counter(s, 'crew', 'cw', 'D2003', { kind: 'sgsu', motorized: true, cpa: 25, stacking: 0, toe: 1 })
  const t = choose(s, 'move', 'axis', attack)
  assert.equal(needsReaction(t), true)
  const window = transition(t, { type: 'react', actor: 'axis' })
  assert.equal(advance(window).units.crew.status, 'eliminated')
  const safe = choose(window, 'react', 'cw', { unit: 'crew', path: ['D2004'] })
  assert.equal(advance(safe).units.crew.status, 'active')
})

test('R-017, §22.63 An escorted squadron can react only within its remaining 25 CP', () => {
  const s = real()
  stationed(s, 'p', 'axis', 'D2001')
  stationed(s, 'escort', 'cw', 'D2003')
  const crew = counter(s, 'squad', 'cw', 'D2003', {
    kind: 'recovery', motorized: true, cpa: 25, stacking: 0, toe: 1, cp: 25,
  })
  const approach = { unit: 'p', path: ['D2002'] }
  assert.equal(needsReaction(choose(s, 'move', 'axis', approach)), false)
  crew.cp = 20
  const window = transition(choose(s, 'move', 'axis', approach), { type: 'react', actor: 'axis' })
  const order = { unit: 'squad', path: ['D2004', 'D2005'] }
  assert(moveOptions(window, 'cw', 'squad').includes('D2004'))
  assert.equal(choose(window, 'react', 'cw', order).units.squad.cp, 24)
  assert.throws(() => choose(window, 'react', 'cw', { ...order, path: [...order.path, 'D2006'] }), /22.63/)
  window.units.squad.cp = 24
  assert(!moveOptions(window, 'cw', 'squad').includes('D2004'))
  stationed(window, 'cover', 'cw', 'D2103')
  assert.throws(() => retreatRoute(window, [window.units.squad, window.units.escort], ['D2103'], false), /22.63/)
  s.phase = 'trucks'
  s.phasing = 'cw'
  assert(movementProbe(s, 'cw')('squad').includes('D2004'))
  crew.cp = 25
  assert.deepEqual(moveOptions(s, 'cw', 'squad'), [])
})

test('R-003 stationary ZOC holding and R-118 automatic three-hex CP forfeiture', () => {
  const s = real()
  stationed(s, 'p', 'axis', 'D2004')
  stationed(s, 'd', 'cw', 'D2005')
  plays.enter!(s)
  assert.throws(() => choose(s, 'move', 'axis', { unit: 'p', path: ['D2105'] }), /10.24/)
  const leaving = choose(s, 'move', 'axis', { unit: 'p', path: ['D2003'] })
  assert.equal(leaving.units.p.cp, 4)
  plays.auto!(s)
  const t = advance(s)
  assert.deepEqual(t.registers.movement.hold.D2005.units, ['p'])
  assert.equal(t.registers.movement.hold.D2005.minimum, 1)
  const end = until(t, 'assault')
  plays.auto!(end)
  assert.equal(end.units.p.cp, 10)
  assert.equal(end.units.p.cohesion, -3)
  assert.equal(mapDistance('D2004', end.units.p.hex), 3)
  assert(mapDistance('D2005', end.units.p.hex) >= 3)
  assert.deepEqual(end.registers.movement.hold, {})
  assert.equal(advance(end).phase, 'release')
})

test('§10.36 and R-120 distinguish a ZOC-blocked escape from a dry tank', () => {
  const s = real('assault')
  const stranded = stationed(s, 'p', 'axis', 'D2004', {
    kind: 'armor', toe: 10, maxToe: 10, motorized: true, cpa: 25, fuelRate: 1,
  })
  stationed(s, 'd', 'cw', 'D2005')
  s.registers.movement.hold.D2005 = { units: ['p'], minimum: 1, fired: 0 }
  const trapped = structuredClone(s)
  for (const h of ['D2103', 'D1903', 'D2002']) stationed(trapped, h, 'cw', h)
  plays.auto!(trapped)
  assert.equal(trapped.units.p.status, 'captured')
  assert.deepEqual(trapped.registers.movement.hold, {})
  stranded.stock.fuel = 0
  plays.auto!(s)
  assert.equal(s.units.p.status, 'active')
  assert.equal(s.units.p.toe, 7)
  assert.equal(s.units.p.hex, 'D2004')
  assert.equal(s.units.p.cohesion, -3)
  assert.equal(s.units.p.cp, 25)
  assert.deepEqual(s.registers.movement.hold, {})
})

test('§§10.36, 52 forced exits settle control before water and debit only an actual escape', () => {
  const s = real('assault')
  const u = stationed(s, 'p', 'axis', 'D2004', { kind: 'armor', motorized: true, cpa: 25, fuelRate: 1 })
  stationed(s, 'd', 'cw', 'D2005')
  s.registers.movement.hold.D2005 = { units: ['p'], minimum: 1, fired: 0 }
  s.registers.rations.units.p = {
    stores: 'full', water: 'idle', stagesWithoutWater: 0, weeksWithoutStores: 0,
    pastaMissing: false, pastaCap: false, originalCohesion: null, sgsuFuel: true,
  }
  u.stock.water = u.toe - 1
  const trapped = structuredClone(s), supplied = structuredClone(s)
  for (const h of ['D2103', 'D1903', 'D2002']) stationed(trapped, h, 'cw', h)
  plays.auto!(trapped)
  assert.equal(trapped.units.p.status, 'captured')
  plays.auto!(s)
  assert.equal(s.units.p.hex, 'D2004')
  assert.equal(s.units.p.toe, 3)
  assert.equal(s.units.p.stock.water, 4)
  assert.equal(s.registers.rations.units.p.water, 'idle')
  assert.equal(s.world!.draws, 0)
  supplied.units.p.stock.water++
  plays.auto!(supplied)
  assert.notEqual(supplied.units.p.hex, 'D2004')
  assert.equal(supplied.units.p.stock.water, 0)
  assert.equal(supplied.registers.rations.units.p.water, 'full')
})

test('§8.53 declared fast assault cannot be replaced by fire alone', () => {
  const s = real()
  stationed(s, 'p', 'axis', 'D2001', { motorized: true, cpa: 30 })
  stationed(s, 'd', 'cw', 'D2003', { stacking: 1, motorized: true, cpa: 20 })
  const attack = { unit: 'p', path: ['D2002'], declareAssault: true }
  s.registers.combat.profiles.p.attack = 0
  assert.throws(() => choose(s, 'move', 'axis', attack), /15.21/)
  s.registers.combat.profiles.p.attack = 1
  s.units.p.stock.ammo = 0
  assert.throws(() => choose(s, 'move', 'axis', attack), /ammo|50\./i)
  s.units.p.stock.ammo = 100
  const t = choose(s, 'move', 'axis', attack)
  assert.equal(needsReaction(t), false)
  assert.deepEqual(t.registers.movement.hold.D2003.assault, ['p'])
  satisfy(t, 'D2003', 'barrage', 10)
  assert(t.registers.movement.hold.D2003)
  satisfy(t, 'D2003', 'assault', 0, ['p'])
  assert.equal(t.registers.movement.hold.D2003, undefined)
})

test('§§8.3, 53 Movement inquiry routes truck counters to independent convoy movement', () => {
  const s = real('trucks')
  addTrucks(s, 'axis', 'convoy', 'D3324', 'medium', 3)
  s.units.convoy.stock.fuel = 18
  const before = structuredClone(s)
  const moves = movementProbe(s, 'axis')('convoy')
  assert(moves.includes('D3325'))
  assert(!moves.includes('D3327'))
  assert.deepEqual(moves, moveOptions(s, 'axis', 'convoy'))
  assert.deepEqual(s, before)
  s.units.convoy.stock.fuel = 0
  assert.deepEqual(moveOptions(s, 'axis', 'convoy'), [])
})

test('§32.58 D Unescorted supply reactions use the approaching force’s effective 35 CPA threshold', () => {
  const setup = fixture('reorganization', { mode: 'land', world: { seed: 42, draws: 0, control: {} } })
  addTrucks(setup, 'cw', 'motor', 'D2003', 'medium', 30)
  setup.depots.load = { id: 'load', side: 'cw', hex: 'D2003', kind: 'regular',
    stock: { fuel: 5, ammo: 1, water: 0, stores: 0 } }
  const s = act(setup, 'transport.assign', 'cw', { duty: 'supply', target: 'load', trucks: ['motor'] })
  s.phase = 'movement'
  const lead = stationed(s, 'fast', 'axis', 'D2001', { motorized: true, cpa: 35, stacking: 1 })
  const approach = { unit: 'fast', path: ['D2002'] }
  assert.equal(needsReaction(choose(s, 'move', 'axis', approach)), false)
  lead.cpa = 30
  lead.commandBonus = true
  s.registers.command.follow = lead.id
  assert.equal(needsReaction(choose(s, 'move', 'axis', approach)), false)
  lead.commandBonus = false
  s.registers.command.follow = null
  lead.cpa = 34
  for (const stacking of [1, 2]) {
    const match = structuredClone(s)
    match.units.fast.stacking = stacking
    runAction(match, { name: 'movement.move', actor: 'axis', data: approach })
    assert.equal(match.phase, 'reaction')
    assert.deepEqual(match.registers.movement.trigger?.adjacent, ['motor'])
    assert(moveOptions(match, 'cw', 'motor').includes('D2004'))
    const passed = structuredClone(match)
    runAction(passed, { name: 'pass', actor: 'cw', data: {} })
    assert.equal(passed.units.motor.status, stacking === 2 ? 'captured' : 'active')
    runAction(match, { name: 'transport.motor', actor: 'cw', data: { depot: 'load', path: ['D2004'] } })
    assert.deepEqual(match.registers.movement.trigger?.adjacent, [])
    assert.equal(match.depots.load.hex, 'D2004')
    assert.equal(match.units.motor.hex, 'D2004')
    assert.equal(match.depots.load.stock.fuel, 4)
  }
})

test('§27.44 A hidden raider pauses a route only while the counter may still search', () => {
  const s = real()
  stationed(s, 'scout', 'axis', 'D2001')
  counter(s, 'raider', 'cw', 'D2002', { kind: 'raider' })
  s.registers.recon.raiders.raider = {
    hidden: true, water: true, supplied: true, raids: [], reaction: false, replaceAt: 0,
  }
  const march = { unit: 'scout', path: ['D2002', 'D2003'] }
  const t = choose(s, 'move', 'axis', march)
  assert.equal(t.units.scout.hex, 'D2002')
  assert.deepEqual(t.registers.recon.entered, ['scout'])
  assert.equal(t.world!.draws, 0)
  s.registers.recon.spotters.push('scout')
  assert.equal(choose(s, 'move', 'axis', march).units.scout.hex, 'D2003')
})

test('§3.61 Route validation cannot probe hidden raiders with bad geometry, CP or declarations', () => {
  for (const hidden of [false, true]) {
    const s = real()
    const scout = stationed(s, 'scout', 'axis', 'D2001')
    if (hidden) {
      counter(s, 'party', 'cw', 'D2002', { kind: 'raider' })
      s.registers.recon.raiders.party = {
        hidden: true, water: true, supplied: true, raids: [], reaction: false, replaceAt: 0,
      }
    }
    const order = { unit: 'scout', path: ['D2002', 'D2003'] }
    const submit = (data: object) => choose(s, 'move', 'axis', { ...order, ...data })
    for (const bad of ['E9999', 'D2005', 'D2002'])
      assert.throws(() => submit({ path: ['D2002', bad] }), /8.13/)
    assert.throws(() => submit({ via: ['auto', 'railroad'] }), /passable/)
    assert.throws(() => submit({ declareAssault: true }), /8.53/)
    scout.cp = 13 // Has the first two points available, but not the next two.
    assert.throws(() => submit({}), /8.17/)
    scout.cp = 0
    stationed(s, 'defender', 'cw', 'D2004')
    const t = submit({ declareAssault: 'D2004' })
    assert.equal(t.units.scout.hex, hidden ? 'D2002' : 'D2003')
    assert.equal(t.registers.movement.trigger?.declared, hidden ? null : 'D2004')
    assert.equal(t.world!.draws, 0)
    // A search is optional. It cannot force a halt in an already full stack.
    stationed(s, 'column', 'axis', 'D2002', { stacking: 6 })
    assert.equal(submit({}).units.scout.hex, 'D2003')
  }
})

test('§§3.61, 26.11 Real and dummy fields reject the same impossible continuation or declaration', () => {
  for (const dummy of [false, true]) {
    const s = real()
    s.world!.seed = 2
    stationed(s, 'v', 'axis', 'D2003', { kind: 'armor', motorized: true, toe: 1, cpa: 25 })
    ensureSite(s, 'D2004').mine = { side: 'cw', dummy, revealed: false }
    const order = { unit: 'v', path: ['D2004'] }
    const submit = (data: object) => choose(s, 'move', 'axis', { ...order, ...data })
    assert.throws(() => submit({ path: ['D2004', 'D9999'] }), /8.13/)
    assert.throws(() => submit({ declareAssault: true }), /8.53/)
    assert.equal(s.world!.draws, 0)
    const t = submit({ path: ['D2004', 'D2005'] })
    assert.equal(t.units.v.hex, 'D2004')
    assert.equal(t.units.v.status, dummy ? 'active' : 'eliminated')
    assert.equal(t.world!.draws, dummy ? 0 : 1)
    stationed(s, 'wing', 'axis', 'D2003')
    stationed(s, 'defender', 'cw', 'D2005', { motorized: true, cpa: 18, stacking: 1 })
    const arrival = submit({ stack: ['wing'], declareAssault: true })
    assert.equal(arrival.registers.movement.trigger?.mover, dummy ? 'v' : 'wing')
    assert.equal(arrival.registers.movement.trigger?.declared, dummy ? 'D2005' : null)
    assert.equal(needsReaction(arrival), !dummy)
  }
})

test('§20.42 A retired replacement defender leaves no stale probe exemption', () => {
  const s = real()
  s.registers.movement.probes.expired = ['D2004']
  assert.deepEqual(advance(s).registers.movement.probes, {})
})

test('R-189 forced setup excess may shrink but cannot grow back', () => {
  const s = real('setup')
  for (let i = 0; i < 7; i++) counter(s, 'p' + i, 'axis', 'D2001')
  counter(s, 'extra', 'axis', 'D2002')
  plays.auto!(s)
  assert.equal(s.world!.stackAllowance!.D2001, 7)
  s.phase = 'movement'
  assert.throws(() => choose(s, 'move', 'axis', { unit: 'extra', path: ['D2001'] }))
  const t = choose(s, 'move', 'axis', { unit: 'p0', path: ['D2002'] })
  assert.equal(t.world!.stackAllowance!.D2001, undefined)
  assert.throws(() => choose(t, 'move', 'axis', { unit: 'p0', path: ['D2001'] }))
  assert.equal(boardIndex(t).stackValue('D2001', 'axis'), 6)
})

test('§§23.21, 26.25 deterministic mine loss, no supplied dice, engineer escort', () => {
  const s = real()
  stationed(s, 'tank', 'axis', 'D2003', { motorized: true, kind: 'armor', cpa: 25 })
  ensureSite(s, 'D2004').mine = { side: 'cw', dummy: false, revealed: false }
  const d = { unit: 'tank', path: ['D2004'] }
  assert.throws(() => choose(s, 'move', 'axis', { ...d, mineRolls: { tank: 1 } }))
  const t = choose(s, 'move', 'axis', d)
  assert.equal(t.world!.draws, 1)
  assert.equal(t.units.tank.cp, 27)
  assert.deepEqual(choose(s, 'move', 'axis', d), t)
  counter(s, 'eng', 'axis', 'D2003', { kind: 'engineer' })
  const safe = choose(s, 'move', 'axis', { ...d, stack: ['eng'] })
  assert.equal(safe.world!.draws, 0)
  assert.equal(safe.units.tank.cp, 6)
  assert.equal(safe.units.eng.cp, 4)
})

test('§§9.35, 10.26 retreat route uses the real map and checks occupied friendly ZOC negation', () => {
  const s = real('retreat')
  const u = stationed(s, 'p', 'cw', 'D2003')
  stationed(s, 'd', 'axis', 'D2005')
  assert.throws(() => retreatRoute(s, [u], ['D2004'], true), /enemy control/)
  counter(s, 'friend', 'cw', 'D2004')
  assert.equal(retreatRoute(s, [u], ['D2004'], true)[0].terrain, cell('D2004').terrain)
  assert.throws(() => retreatRoute(s, [u], ['D2004', 'D2005'], true), /Enemy-occupied/)
})

test('R-004 an attached mixed formation uses its slowest legal rate for the full route', () => {
  const s = real()
  counter(s, 'root', 'axis', 'A2032', { kind: 'infantry', stacking: 3 })
  counter(s, 'attached', 'axis', 'A2032', { kind: 'armor', motorized: true, cpa: 25 })
  s.registers.forces.attached.attached = 'root'
  const t = choose(s, 'move', 'axis', { unit: 'attached', path: ['A2033'] })
  assert.equal(t.units.root.hex, 'A2033')
  assert.equal(t.units.attached.hex, 'A2033')
  assert.equal(t.units.attached.cp, 4)
  assert.equal(t.units.root.cp, 4)
  assert.equal(t.units.root.stock.fuel, 500)
})

test('§§49, 52 formation suggestions cannot double count water or fuel and never debit the draft', () => {
  const s = real()
  for (const key of ['a', 'b']) {
    const v = counter(s, key, 'axis', 'D2004', { kind: 'armor', motorized: true, cpa: 25, fuelRate: 1 })
    v.stock.water = v.stock.fuel = 0
    s.registers.rations.units[key] = {
      stores: 'full', water: 'idle', stagesWithoutWater: 0, weeksWithoutStores: 0,
      pastaMissing: false, pastaCap: false, originalCohesion: null, sgsuFuel: true,
    }
  }
  s.registers.forces.attached.b = 'a'
  const stock = { fuel: 8, water: 4, ammo: 0, stores: 0 }
  s.depots.here = { id: 'here', hex: 'D2004', side: 'axis', kind: 'dump', stock }
  const order = { unit: 'a', path: ['D2005'] }
  assert.throws(() => choose(s, 'move', 'axis', order), /Water shortage/)
  assert.deepEqual(moveOptions(s, 'axis', 'a'), [])
  stock.water = 8
  stock.fuel = 4
  assert.deepEqual(moveOptions(s, 'axis', 'a'), [])
  assert.throws(() => choose(s, 'move', 'axis', order), /fuel/)
  stock.fuel = 8
  const before = structuredClone(s)
  const query = movementProbe(s, 'axis')
  assert(query('b').includes('D2005'))
  const detached = query('a')
  detached.length = 0
  assert(query('a').includes('D2005'))
  assert.deepEqual(s, before)
  const t = choose(s, 'move', 'axis', order)
  assert.equal(t.depots.here.stock.water, 0)
  assert.equal(t.depots.here.stock.fuel, 0)
})

test('a formation preview preserves first-line draw order and interrupted fuel origins', () => {
  const s = real()
  const u = counter(s, 'tank', 'axis', 'D2004', { kind: 'armor', motorized: true, cpa: 25, fuelRate: 1 })
  u.stock.fuel = 0
  const trucks = s.registers.transport.trucks
  for (const id of ['first', 'next']) {
    addTrucks(s, u.side, id, u.hex, 'medium', 1)
    s.units[id].stock.fuel = 10
    trucks[id].cargo.fuel = 4
  }
  // Attach in the opposite order. The first load must pay for the tank
  // before that truck can move with its exhausted cargo allowance.
  for (const id of ['next', 'first']) configure(s, s.units[id], 'cargo', u.id)
  trucks.first.remaining.fuel = 0
  const before = structuredClone(s)
  assert.ok(movementProbe(s, 'axis')(u.id).includes('D2005'))
  assert.deepEqual(s, before)
  const moved = choose(s, 'move', 'axis', { unit: u.id, path: ['D2005'] })
  assert.equal(moved.registers.transport.trucks.first.cargo.fuel, 0)
  assert.equal(moved.registers.transport.trucks.next.cargo.fuel, 4)
  trucks.first.cargo.fuel = trucks.next.cargo.fuel = 0
  progress(s, u).cp = 5
  s.registers.supply.origins[u.id] = 'D2003'
  s.depots.here = { id: 'here', side: u.side, hex: u.hex, kind: 'dump', stock: { ...u.stock, fuel: 4 } }
  assert.deepEqual(movementProbe(s, 'axis')(u.id), [])
  s.depots.here.hex = 'D2003'
  assert.ok(movementProbe(s, 'axis')(u.id).includes('D2005'))
  assert.equal(s.depots.here.stock.fuel, 4)
})

test('E-040, §8.85 A2802 is the real gateway and overflow follows the coastal road', () => {
  const s = real()
  counter(s, 'u', 'axis', 'Tripolitania', { cpa: 25, motorized: true })
  const d = { unit: 'u', to: 'A2802' }
  assert.equal(choose(s, 'transit', 'axis', d).units.u.hex, 'A2802')
  for (let i = 0; i < 5; i++) counter(s, 'so' + i, 'axis', 'A2802')
  const t = choose(s, 'transit', 'axis', d)
  assert.equal(t.units.u.hex, 'A2703')
  assert.equal(t.world!.control.A2703, 'axis')
  assert.throws(() => choose(t, 'move', 'axis', { unit: 'u', path: ['A2704'] }), /8.83/)
})

test('§§8.84, 19 a western formation stays together at the slowest transit band', () => {
  const s = real()
  counter(s, 'fast', 'axis', 'Tunis', { cpa: 25, motorized: true })
  counter(s, 'slow', 'axis', 'Tunis', { cpa: 20, motorized: true })
  s.registers.forces.attached.slow = 'fast'
  const t = choose(s, 'transit', 'axis', { unit: 'slow', to: 'Gabes' })
  assert.equal(t.units.slow.hex, 'Transit Tunis-Gabes 1')
  assert.equal(t.units.fast.hex, t.units.slow.hex)
  assert.equal(t.units.slow.cp, 20)
  assert.equal(t.units.fast.cp, 25)
})
