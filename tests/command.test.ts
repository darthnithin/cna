import assert from 'node:assert/strict'
import test from 'node:test'
import { act, advance, fixture } from '../src/testing.ts'
import { effectiveCPA, makeUnit, spend } from '../src/units.ts'
import type { Game } from '../src/model.ts'
import { command } from '../src/play/command.ts'
import { transition } from '../src/engine.ts'
import { createMatch, replay } from '../src/match.ts'
import { movement, needsReaction } from '../src/play/movement.ts'
import { retreat } from '../src/play/combat.ts'
import { zocs } from '../src/world/board.ts'
import { escapeRoute } from '../src/world/command.ts'

function platoon(id: string, hex = 'C3910', side: 'cw' | 'axis' = 'axis') {
  return makeUnit(side, { id, hex, kind: 'infantry', cpa: 8, toe: 6 })
}

function opening(): Game {
  const s = fixture('stageEnd', {
    scenario: 'tobruk', mode: 'land', turn: 27, rommel: 'present',
    units: { A: platoon('A'), B: platoon('B'), C: platoon('C', 'C3909') },
  })
  s.registers.command.hex = 'C3910'
  const declared = advance(s)
  declared.phasing = 'axis'
  return declared
}

const path = Array.from({ length: 5 }, (_, i) => ({ to: 'C39' + (11 + i) }))

test('§31, R-137 only opening counters qualify, and latecomers wait until the next stage', () => {
  const s = opening()
  assert.equal(s.registers.command.hex, 'C3910')
  assert.equal(effectiveCPA(s.units.A), 13)
  assert.equal(effectiveCPA(s.units.B), 13)
  assert.equal(effectiveCPA(s.units.C), 8)
  assert.equal(command.plays.some(p => p.name === 'command.station'), false)
  s.phase = 'movement'
  assert.throws(() => act(s, 'command.accompany', 'axis', { unit: 'C' }), /start together/)
  const joined = act(s, 'movement.move', 'axis', { unit: 'C', path: [{ to: 'C3910' }] })
  assert.equal(effectiveCPA(joined.units.C), 8)
  joined.phase = 'stageEnd'
  const next = advance(joined)
  assert.equal(next.phase, 'declaration')
  assert.equal(effectiveCPA(next.units.C), 13)
  assert.equal(next.units.C.cp, 0)
})

test('§§6.21, 31 following a moving stack preserves the bonus until actual separation', () => {
  const s = opening()
  s.phase = 'movement'
  const escort = act(s, 'command.accompany', 'axis', { unit: 'B' })
  const moved = act(escort, 'movement.move', 'axis', { unit: 'A', stack: ['B'], path })
  assert.equal(moved.registers.command.hex, 'C3915')
  assert.equal(moved.registers.command.cp, 10)
  assert.equal(moved.units.A.cohesion, 0)
  assert.equal(moved.units.B.commandSaved, 2)
  assert.equal(moved.units.B.cpa, 8)
  assert.equal(moved.units.B.motorized, false)
  const left = act(moved, 'command.move', 'axis', { path: [{ to: 'C3916' }] })
  assert.equal(left.units.A.cohesion, -2)
  assert.equal(left.units.B.cohesion, -2)
  const back = act(left, 'command.move', 'axis', { path: [{ to: 'C3915' }] })
  assert.equal(back.units.A.cohesion, -2)
  assert.equal(effectiveCPA(back.units.A), 8)
  assert.equal(back.units.B.commandSaved, 0)
  assert.equal(moved.units.A.cohesion, 0, 'transaction preserves prior snapshots')
})

test('§31 separation includes a round trip and a stack split even if the leader returns', () => {
  const s = opening()
  s.phase = 'movement'
  const circuit = { unit: 'A', path: [{ to: 'C3911' }, { to: 'C3910' }] }
  const alone = act(s, 'movement.move', 'axis', circuit)
  assert.equal(effectiveCPA(alone.units.A), 8)
  assert.equal(effectiveCPA(alone.units.B), 13)
  const withA = act(s, 'command.accompany', 'axis', { unit: 'A' })
  const together = act(withA, 'movement.move', 'axis', circuit)
  assert.equal(effectiveCPA(together.units.A), 13)
  assert.equal(effectiveCPA(together.units.B), 8)
  assert.equal(together.registers.command.cp, 4)
})

test('§31 actual DP savings survive CPA changes, with a maximum of five charged at loss', () => {
  const s = opening()
  spend(s.units.A, 16, true)
  spend(s.units.B, 10)
  assert.equal(s.units.A.commandSaved, 5)
  assert.equal(s.units.A.cohesion, -3)
  s.units.B.cpa = 30
  s.phase = 'reorganization'
  s.phasing = 'cw'
  s.units.scout = makeUnit('cw', { id: 'scout', kind: 'recce', cpa: 45, hex: 'C3911', toe: 3 })
  const raid = act(s, 'recon.form', 'cw', { from: 'scout', veteran: true })
  raid.phase = 'movement'
  const dead = act(raid, 'recon.move', 'cw', {
    unit: 'LRDG-1', path: [{ to: 'C3910' }], raid: { kind: 'rommel', dice: [6, 6], rommelHere: true },
    outsideMajorCity: true,
  })
  assert.equal(dead.rommel, 'lost')
  assert.equal(dead.units.A.cohesion, -8)
  assert.equal(dead.units.B.cohesion, -2)
  assert.equal(dead.units.B.cpa, 30)
  assert.equal(dead.registers.command.hex, null)
  dead.phase = 'stageEnd'
  assert.equal(advance(dead).units.A.cohesion, -8)
})

test('§§8.17, 31 a complete stage keeps earned CP and the voluntary cap uses base CPA', () => {
  const s = opening()
  assert.throws(() => spend(s.units.A, 13), /150%/)
  s.phase = 'movement'
  const escort = act(s, 'command.accompany', 'axis', { unit: 'A' })
  const moved = act(escort, 'movement.move', 'axis', { unit: 'A', path })
  moved.phase = 'stageEnd'
  const next = advance(moved)
  assert.equal(next.units.A.cohesion, 0)
  assert.equal(next.units.A.commandSaved, 0)
  assert.equal(next.registers.command.cp, 0)
  assert.equal(effectiveCPA(next.units.A), 13)
  assert.equal(effectiveCPA(next.units.B), 8)
})

test('§31 the commander uses medium vehicle costs, including on foot columns, limited to 60 CP', () => {
  const s = opening()
  s.phase = 'movement'
  const escort = act(s, 'command.accompany', 'axis', { unit: 'A' })
  const mountain = { unit: 'A', path: [{ to: 'C3911', terrain: 'mountain' }] }
  const moved = act(escort, 'movement.move', 'axis', mountain)
  assert.equal(moved.units.A.cp, 4)
  assert.equal(moved.registers.command.cp, 6)
  const crossing = { path: [{ to: 'C3912', edge: 'upEscarpment' }] }
  assert.throws(() => act(moved, 'command.move', 'axis', crossing), /escarpment/)
  const long = Array.from({ length: 9 }, (_, i) => ({ to: 'C39' + (12 + i), terrain: 'mountain' }))
  const full = act(moved, 'command.move', 'axis', { path: long })
  assert.equal(full.registers.command.cp, 60)
  assert.throws(() => act(full, 'command.move', 'axis', { path: [{ to: 'C3921' }] }), /60 CP/)
  assert.equal(full.registers.command.hex, 'C3920')
})

test('§31 an LRDG cannot prompt a retreat before assault', () => {
  const s = opening()
  s.phase = 'retreat'
  s.phasing = 'cw'
  s.units.LRDG = makeUnit('cw', { id: 'LRDG', kind: 'raider', hex: 'C3810', cpa: 50, toe: 1 })
  assert.throws(() => act(s, 'command.move', 'axis', { path: [{ to: 'C3911' }] }), /LRDG/)
})

test('R-137 units leaving Rommel must pass ration and reserve limits at normal CPA', () => {
  const s = opening()
  s.phase = 'movement'
  s.units.A.rationLimited = true
  s.units.B.released = 1
  const move = { unit: 'A', stack: ['B'], path }
  assert.throws(() => act(s, 'movement.move', 'axis', move), /exceed CPA/)
  assert.throws(() => act(s, 'movement.move', 'axis', { unit: 'B', path }), /Released reserve/)
  const escort = act(s, 'command.accompany', 'axis', { unit: 'A' })
  const both = act(escort, 'movement.move', 'axis', move)
  assert.equal(both.units.A.cp, 10)
  assert.equal(both.units.B.commandSaved, 2)
  assert.throws(() => act(escort, 'movement.move', 'axis', { path }), /needs a unit/)
})

function situation(): Game {
  const s = fixture('movement', { scenario: 'tobruk', mode: 'land', turn: 27, rommel: 'present' })
  s.world = { seed: 42, draws: 0, control: {} }
  s.registers.command.hex = 'C3910'
  return s
}

function choose(s: Game, name: string, data: unknown): Game {
  const action = command.plays.find(a => a.name === 'command.' + name)!
  assert.ok(action.phases.includes(s.phase))
  assert.equal(action.role, 'axis')
  const copy = structuredClone(s)
  action.run(copy, 'axis', data)
  return copy
}

test('§8.37, E-031 autonomous travel derives terrain and does not accept map evidence or die rolls', () => {
  const s = situation()
  assert.throws(() => choose(s, 'move', { path: ['C3911'], near: true }))
  assert.throws(() => choose(s, 'move', { path: [{ to: 'C3911', via: 'open', terrain: 'city' }] }))
  assert.throws(() => choose(s, 'move', { path: ['C3911'], dice: [1] }))
  assert.throws(() => choose(s, 'move', { path: ['C3912'] }), /connected/)
  assert.throws(() => choose(s, 'move', { path: [{ to: 'C3911', via: 'road' }] }), /connected/)
  const route = { path: ['C3911', 'C3912'] }
  const moved = choose(s, 'move', route)
  assert.equal(moved.registers.command.cp, 3)
  assert.equal(moved.world!.control.C3911, 'axis')
  assert.deepEqual(choose(JSON.parse(JSON.stringify(s)), 'move', route), moved)
  assert.equal(s.world!.draws, 0)
  s.weather.C = 'sand'
  assert.equal(choose(s, 'move', route).registers.command.cp, 6)
  s.units.enemy = platoon('enemy', 'C3911', 'cw')
  assert.throws(() => choose(s, 'move', route), /occupied/)
})

test('§§7.2, 8.8, E-040, R-135 western boxes permit transit on arrival but confer no initiative', () => {
  let s = situation()
  s.rommel = 'off-map'
  s.registers.command.hex = 'Tripoli'
  s.turn = 20
  s.stage = 2
  assert.throws(() => choose(s, 'move', { path: ['A2802'] }), /unavailable|No movement/)
  assert.throws(() => choose(s, 'transit', { to: 'A2802' }), /one western leg/)
  const leg = choose(s, 'transit', { to: 'Tripolitania' })
  assert.equal(leg.rommel, 'off-map')
  assert.throws(() => choose(leg, 'transit', { to: 'A2802' }), /unavailable/)
  leg.phase = 'stageEnd'
  s = advance(leg)
  s.phase = 'movement'
  s.phasing = 'axis'
  s = choose(s, 'transit', { to: 'A2802' })
  assert.equal(s.rommel, 'present')
  assert.equal(s.registers.command.cp, 60)
  assert.equal(s.registers.command.hex, 'A2802')
})

test('§7.2 initiative checks the nationality and physical location of active combat troops', () => {
  const s = situation()
  s.phase = 'initiative'
  const key = 'unit:de:3-aufkl-bn'
  s.units[key] = platoon(key, 'Tripoli')
  command.enter!(s)
  assert.equal(s.german, false)
  s.units[key].hex = 'A1816'
  command.enter!(s)
  assert.equal(s.german, true)
  s.units[key].status = 'captured'
  command.enter!(s)
  assert.equal(s.german, false)
})

test('§31 a recall suspends command and an occupied return hex diverts him to German troops', () => {
  const s = situation()
  s.phase = 'rommel'
  s.units.A = platoon('A')
  const away = transition(s, { type: 'rommel', actor: 'axis', dice: [6, 6] })
  assert.equal(away.rommel, 'away')
  away.phase = 'stageEnd'
  const next = advance(away)
  assert.equal(next.phase, 'declaration')
  assert.equal(effectiveCPA(next.units.A), 8)
  next.phase = 'movement'
  next.phasing = 'axis'
  assert.throws(() => choose(next, 'move', { path: ['C3911'] }), /No movement/)
  next.turn++
  next.stage = 1
  next.phase = 'rommel'
  next.units.A.status = 'withdrawn'
  next.units.CW = platoon('CW', 'C3910', 'cw')
  next.units.Italian = platoon('Italian', 'C3911')
  const german = 'unit:de:3-aufkl-bn'
  next.units[german] = platoon(german, 'C3912')
  const returned = transition(next, { type: 'rommel', actor: 'axis', dice: [5, 6] })
  command.enter!(returned)
  assert.equal(returned.rommel, 'present')
  assert.equal(returned.registers.command.hex, 'C3912')
})

function threat() {
  const s = situation()
  s.phasing = 'cw'
  s.units.CW = makeUnit('cw', { id: 'CW', kind: 'infantry', toe: 6, stacking: 2, cpa: 8, hex: 'C3909' })
  s.phase = 'position'
  return act(s, 'combat.position', 'cw', { unit: 'CW', ratings: { attack: 10, defense: 10 } })
}

test('§§8.53, 10.29, R-138 and R-139 a lone leader gets one chance to react before capture', () => {
  const before = threat()
  before.phase = 'movement'
  before.units.CW.hex = 'C3908'
  movement.plays.find(a => a.name === 'movement.move')!.run(before, 'cw', { unit: 'CW', path: ['C3909'] })
  assert.ok(needsReaction(before))
  assert.ok(before.registers.movement.trigger?.rommel)
  const s = transition(before, { type: 'react', actor: 'cw' })
  assert.equal(zocs(s, 'C3910', 'cw').length, 1)
  s.registers.movement.trigger!.rommel = false
  assert.throws(() => choose(s, 'move', { path: ['C3911'] }), /No movement/)
  s.registers.movement.trigger!.rommel = true
  const declined = advance(s)
  assert.equal(declined.rommel, 'lost')
  assert.equal(declined.registers.command.hex, null)
  assert.throws(() => choose(s, 'move', { path: ['C4009'] }), /8.55/)
  const fled = choose(s, 'move', { path: ['C3911'] })
  assert.equal(fled.registers.command.cp, 2)
  assert.throws(() => choose(fled, 'move', { path: ['C3912'] }), /No movement/)
  assert.equal(advance(fled).rommel, 'present')
  s.units.guard = platoon('guard')
  assert.equal(advance(s).rommel, 'present')
})

test('§§13, 31 a player-ordered retreat remains one stack despite differing unit costs', () => {
  let s = opening()
  s.world = { seed: 42, draws: 0, control: {} }
  s.phase = 'retreat'
  s.phasing = 'cw'
  s.units.CW = platoon('CW', 'C3810', 'cw')
  s = choose(s, 'accompany', { unit: 'B' })
  retreat.run(s, 'axis', { unit: 'A', stack: ['B'], path: ['C3911'] })
  assert.equal(s.registers.command.hex, 'C3911')
  assert.equal(s.registers.command.cp, 2)
  assert.equal(effectiveCPA(s.units.A), 13)
  assert.equal(effectiveCPA(s.units.B), 13)
  assert.equal(s.registers.command.retreated, true)
})

test('§31.2, R-138 allows retreat through enemy control but forbids unsupported voluntary entry', () => {
  const s = threat()
  s.phase = 'movement'
  s.phasing = 'axis'
  assert.throws(() => choose(s, 'move', { path: ['C4009'] }), /10.29/)
  const paid = choose(s, 'move', { path: ['C3911'] })
  assert.equal(paid.registers.command.cp, 4)
  s.phase = 'retreat'
  s.phasing = 'cw'
  assert.equal(advance(choose(s, 'move', { path: ['C4009'] })).rommel, 'lost')
  const clear = choose(s, 'move', { path: ['C4009', 'C4010'] })
  assert.equal(clear.registers.command.cp, 3) // Clear, then a track.
  assert.equal(advance(clear).rommel, 'present')
})

function assaulted(defenders: number) {
  let s = threat()
  s.units.guard = makeUnit('axis', { id: 'guard', kind: 'infantry', hex: 'C3910', toe: defenders, cpa: 8 })
  s.units.guard.stock.ammo = s.units.CW.stock.ammo = 100
  s = act(s, 'combat.position', 'axis', { unit: 'guard', ratings: { attack: 10, defense: 10 } })
  for (let i = 0; i < 8 && s.phase !== 'forcePlan'; i++) s = advance(s)
  for (const u of Object.values(s.units)) {
    s = act(s, 'combat.force', u.side, { assignments: [{ unit: u.id, target: 'C3910', close: u.toe }] })
  }
  s = advance(advance(s))
  return act(s, 'combat.assault', 'cw', {
    target: 'C3910', terrain: 'clear', attacker: { morale: [3, 4], dice: [3, 4], prisoners: 2 },
    defender: { morale: [3, 4], dice: defenders === 1 ? [1, 2] : [1, 6], prisoners: 4 },
  })
}

test('§§15.82, 17.28, R-140 leader follows surviving defenders or retreats independently at once', () => {
  const fallback = { fallback: { to: 'C3911', hexes: 1, cp: 2, route: [{ to: 'C3911' }] } }
  let s = assaulted(3)
  assert.equal(s.registers.combat.pending!.defense.morale, 1)
  assert.equal(s.registers.combat.pending!.retreat, 1)
  const together = act(s, 'combat.resolve', 'referee', fallback)
  assert.equal(together.units.guard.status, 'active')
  assert.equal(together.registers.command.hex, together.units.guard.hex)
  assert.equal(together.registers.command.cp, 2)
  assert.equal(together.registers.command.defending, null)
  s = assaulted(1)
  s.world!.control.C4807 = 'axis'
  const escaped = act(s, 'combat.resolve', 'referee', fallback)
  assert.notEqual(escaped.units.guard.status, 'active')
  assert.equal(escaped.rommel, 'present')
  assert.notEqual(escaped.registers.command.hex, 'C3910')
  assert.equal(zocs(escaped, escaped.registers.command.hex!, 'cw').length, 0)
  assert.ok(escaped.registers.command.cp > 0)
  s.registers.command.cp = 60
  assert.equal(act(s, 'combat.resolve', 'referee', fallback).rommel, 'lost')
})

test('R-140 the leader cannot retreat through an enemy counter even with unused CP', () => {
  const s = threat()
  for (const at of ['C3911', 'C4010', 'C4009', 'C3809', 'C3810']) s.units[at] = platoon(at, at, 'cw')
  assert.equal(escapeRoute(s, 1), null)
})

test('§31 public match orders move Rommel with the DAK HQ and replay identically', () => {
  const match = createMatch({ scenario: 'tobruk', mode: 'land', seed: 12 })
  for (let i = 0; i < 100 && !(match.actor === 'axis' && match.phase === 'movement'); i++) {
    match.submit(match.port(match.actor!).status().choices[0])
  }
  const axis = match.port('axis'), unit = 'unit:de:dak-hq'
  const start = match.snapshot(), from = start.registers.command.hex!
  assert.equal(start.units[unit].hex, from)
  assert.equal(start.units['unit:de:rommel'], undefined)
  assert.ok(axis.status().orders.includes('command.accompany'))
  assert.equal(axis.validate({ name: 'command.move', data: { path: [from], dice: [1, 1] } }).ok, false)
  const to = axis.moves(unit)[0]
  assert.ok(to)
  match.submit({ actor: 'axis', name: 'command.accompany', data: { unit } })
  match.submit({ actor: 'axis', name: 'movement.move', data: { unit, path: [to] } })
  const end = match.snapshot()
  assert.equal(end.registers.command.hex, to)
  assert.ok(end.registers.command.cp > 0)
  assert.equal(end.units[unit].commandBonus, true)
  assert.ok(end.registers.command.escorts.length < start.registers.command.escorts.length)
  assert.equal(replay(match.log()).hash, match.hash)
})
