import test from 'node:test'
import assert from 'node:assert/strict'
import { createGame } from '../src/engine.ts'
import { createMatch, replay } from '../src/index.ts'
import { act, advance, fixture } from '../src/testing.ts'
import type { Game, Mode, Phase, Side, UnitKind } from '../src/model.ts'
import { endStage, makeUnit } from '../src/units.ts'
import { engineering as choices } from '../src/play/engineering.ts'
import { air as airChoices } from '../src/play/air.ts'
import { ground } from '../src/setup/ground.ts'
import { addCounter } from '../src/setup/oa.ts'
import { routeSteps, zocs } from '../src/world/board.ts'
import {
  airSite, canDamageSite, damageSite, engineering, ensureSite, fortBusy, fortLevel, generalEngineer, isConstructionBattalion,
  mineAt, mineEngineer, railAt, repairSite, revealMine, roadAt,
} from '../src/rules/engineering.ts'

// Isolate the construction and stage hooks from unrelated combat and upkeep.
// Orders still go through the simulator's normal phase, actor and schema guards.
function phase(s: Game, value: Phase): Game {
  const copy = structuredClone(s)
  copy.phase = value
  engineering.enter!(copy)
  return copy
}

function close(s: Game) {
  const copy = phase(s, 'stageEnd')
  engineering.leave!(copy)
  endStage(copy)
  if (copy.stage === 3) {
    copy.turn++
    copy.stage = 1
  } else copy.stage++
  return copy
}

function rebuild(s: Game) {
  return phase(phase(phase(close(s), 'declaration'), 'constructionComplete'), 'construction')
}
const home = 'D2010'
function add(s: Game, key: string, kind: UnitKind, side: Side = 'cw', at = home, toe = 3) {
  return act(s, 'unit.add', side, { id: key, hex: at, kind, cpa: 10, toe })
}
function setup(side: Side = 'cw', extra: object = {}, stock = { stores: 600, ammo: 60, fuel: 300, water: 60 }) {
  let s = add(fixture('setup'), 'eng', 'engineer', side)
  s = act(s, 'engineering.site', side, { hex: home, terrain: 'clear', ...extra })
  return act(s, 'supply.add', side, { id: 'store', hex: home, kind: 'dump', stock })
}
function start(s: Game, task: string, crew = ['eng'], side: Side = 'cw', extra: object = {}) {
  return act(s, 'engineering.start', side, { id: 'works', task, crew, ...extra })
}
const resume = (s: Game) => act(s, 'engineering.continue', 'cw', { id: 'works' })
function finishThree(s: Game) {
  for (let i = 0; i < 2; i++) s = resume(rebuild(s))
  return rebuild(s)
}

test('§48 full sequence carries construction into the next turn and enforces the movement lock', () => {
  let s = createGame({ mode: 'full', scenario: 'graziani' })
  s = add(add(s, 'eng', 'engineer'), 'inf', 'infantry')
  s = act(s, 'supply.add', 'cw', { id: 'store', hex: home, kind: 'dump', stock: { stores: 300, water: 200 } })
  let stages = 0
  let attempts = 0
  for (let n = 0; n < 300; n++) {
    if (s.phase === 'constructionComplete' && s.turn === 2) break
    assert.equal(fortLevel(s, home), 0)
    if (s.phase === 'construction') {
      if (!stages++) {
        s = act(s, 'engineering.survey', 'cw', { hex: home, terrain: 'clear' })
        s = start(s, 'fort', ['eng', 'inf'])
      } else s = resume(s)
      // Weekly rations cost 1 + 12 stores. Construction charges 30 only once.
      assert.equal(s.depots.store.stock.stores, 257)
    }
    if (s.phase === 'movement' && s.phasing === 'cw') {
      attempts++
      assert.throws(() => act(s, 'movement.move', 'cw', { unit: 'eng', path: [{ to: 'D2011' }] }), /construction/)
    }
    s = advance(s)
  }
  assert.equal(stages, 3)
  assert.equal(attempts, 3)
  assert.equal(s.turn, 2)
  assert.equal(s.stage, 1)
  assert.equal(s.phase, 'constructionComplete')
  assert.equal(s.depots.store.stock.stores, 244)
  assert.equal(s.units.eng.work, null)
  assert.equal(fortLevel(s, home), 1)
})

test('§§24.11,42–46 progress is earned once per stage and applied in a later completion step', () => {
  let s = add(setup(), 'inf', 'infantry')
  s = add(s, 'other', 'engineer')
  s = phase(s, 'construction')
  assert.throws(() => start(s, 'fort'))
  assert.throws(() => start(s, 'fort', ['eng', 'inf'], 'cw', { enemyZoc: true }))
  s = start(s, 'fort', ['eng', 'inf'])
  assert.equal(s.depots.store.stock.stores, 570)
  assert.ok(fortBusy(s, home))
  assert.equal(s.units.eng.work, 'construction')
  assert.throws(() => start(s, 'mine', ['other'], 'cw', { id: 'overlap' }))
  assert.throws(() => resume(s))
  assert.throws(() => act(s, 'engineering.continue', 'axis', { id: 'works' }))
  s = resume(rebuild(s))
  s = resume(rebuild(s))
  assert.equal(s.depots.store.stock.stores, 570)
  s = close(s)
  assert.equal(fortLevel(s, home), 0)
  assert.equal(s.registers.engineering.projects.works.state, 'ready')
  s = phase(s, 'constructionComplete')
  assert.equal(fortLevel(s, home), 1)
  assert.equal(fortBusy(s, home), false)
  assert.equal(s.units.inf.work, null)
  assert.throws(() => start(s, 'mine'))
  assert.equal(fortLevel(phase(s, 'constructionComplete'), home), 1)
})

test('§24.12,21–23 an interruption does not refund committed materials or credit time', () => {
  let s = phase(add(setup(), 'inf', 'infantry'), 'construction')
  s.weather.D = 'hot'
  s = start(s, 'fort', ['eng', 'inf'])
  assert.equal(s.depots.store.stock.water, 50)
  s = phase(s, 'reaction')
  s.units.eng.cp = 2
  s = rebuild(s)
  assert.equal(s.registers.engineering.projects.works.completed, 0)
  assert.equal(s.depots.store.stock.stores, 570)
  s = rebuild(resume(s))
  assert.equal(s.depots.store.stock.water, 40)
  assert.equal(s.depots.store.stock.stores, 570)
  s.weather.D = 'rain'
  assert.throws(() => resume(s))
  s = rebuild(s)
  assert.equal(s.registers.engineering.projects.works.completed, 1)
  s.weather.D = 'normal'
  s = phase(resume(s), 'barrage')
  s.units.eng.pinned = true
  s = rebuild(s)
  assert.equal(s.registers.engineering.projects.works.completed, 1)
  s = phase(s, 'movement')
  s.units.eng.hex = 'D2011'
  s = rebuild(s)
  assert.equal(fortBusy(s, home), false)
  assert.equal(s.depots.store.stock.stores, 570)
})

test('§24.13 supply failures are atomic and abstract supply ignores construction costs', () => {
  const low = phase(setup('cw', {}, { stores: 30, ammo: 14, water: 2, fuel: 0 }), 'construction')
  assert.throws(() => start(low, 'mine'))
  assert.equal(low.depots.store.stock.stores, 30)
  assert.equal(low.units.eng.work, null)
  const abstract = add(fixture('setup', { mode: 'land' }), 'eng', 'engineer')
  const wired = act(abstract, 'engineering.site', 'cw', { hex: home, terrain: 'rough' })
  const site = phase(wired, 'construction')
  assert.throws(() => start(site, 'strip'))
  assert.equal(mineAt(rebuild(start(site, 'mine')), home)?.dummy, false)
})

test('§§24.31–38, 26 a dummy is revealed now, then removed after the movement segment', () => {
  let s = phase(setup('axis'), 'construction')
  assert.throws(() => start(s, 'mine', ['eng'], 'axis', { enemyZoc: true }))
  s = start(s, 'dummyMine', ['eng'], 'axis')
  assert.equal(s.depots.store.stock.stores, 597)
  assert.equal(s.depots.store.stock.ammo, 60)
  s = rebuild(s)
  assert.deepEqual(mineAt(s, home), { side: 'axis', dummy: true, revealed: false })
  assert.throws(() => start(s, 'mine', ['eng'], 'axis'))
  s = phase(s, 'movement')
  revealMine(s, home)
  assert.equal(mineAt(phase(s, 'reaction'), home)?.revealed, true)
  assert.equal(mineAt(phase(s, 'breakdown'), home), null)
})

test('§23.15 Scorpions clear only at six or more TOE, without CP expense, on stage close', () => {
  let s = act(fixture('setup'), 'engineering.site', 'axis', { hex: home, mine: 'real' })
  s = add(s, 'sc', 'armor', 'cw', home, 6)
  s = act(s, 'engineering.profile', 'cw', { unit: 'sc', role: 'scorpion' })
  assert.equal(generalEngineer(s, s.units.sc), null)
  assert.equal(mineEngineer(s, s.units.sc), 'battalion')
  const go = (game: Game) => start(phase(phase(game, 'declaration'), 'construction'), 'clearMine', ['sc'])
  const split = phase(go(s), 'barrage')
  split.units.sc.toe--
  assert.equal(mineEngineer(split, split.units.sc), null)
  assert.ok(mineAt(close(split), home))
  assert.throws(() => go(split))
  const busy = phase(go(s), 'movement')
  busy.units.sc.cp = 1
  assert.ok(mineAt(close(busy), home))
  assert.equal(mineAt(close(go(s)), home), null)
})

test('§§24.53–55 each adjacent road requires stores and an eligible crew', () => {
  let s = setup('cw', { road: 'unfinished' })
  for (const key of ['D2011', 'D2009', 'D1001']) {
    s = act(s, 'engineering.site', 'cw', { hex: key, road: 'destroyed' })
  }
  s = phase(s, 'construction')
  assert.throws(() => start(s, 'road', ['eng'], 'cw', { adjacent: ['D1001'] }))
  const job = start(s, 'road', ['eng'], 'cw', { adjacent: ['D2011', 'D2009'] })
  assert.equal(job.depots.store.stock.stores, 594)
  const done = rebuild(job)
  for (const key of [home, 'D2011', 'D2009']) assert.equal(roadAt(done, key), 'built')
  assert.equal(roadAt(done, 'D1001'), 'destroyed')
  const hit = act(phase(done, 'barrage'), 'engineering.damage', 'referee', { hex: home, target: 'road' })
  assert.equal(roadAt(hit, home), 'destroyed')
  assert.throws(() => start(done, 'road'))
})

test('§24.61–67 NZ companies extend only the railhead, in two stages or jointly in one', () => {
  const key = 'D3713'
  let s = fixture('setup')
  s = act(s, 'engineering.site', 'cw', { hex: key, rail: 'unfinished', terrain: 'clear' })
  s = act(s, 'supply.add', 'cw', { id: 'store', kind: 'dump', hex: key, stock: { stores: 2 } })
  for (const id of ['NZ10', 'NZ13']) {
    s = add(s, id, 'engineer', 'cw', key)
    s = act(s, 'engineering.profile', 'cw', { unit: id, role: 'nzRail' })
  }
  assert.ok(isConstructionBattalion(s, s.units.NZ10))
  s = phase(s, 'construction')
  assert.throws(() => start(s, 'road', ['NZ10']))
  assert.throws(() => start(s, 'rail', ['NZ10'], 'cw', { from: 'D3712' }))
  const single = rebuild(start(s, 'rail', ['NZ10'], 'cw', { from: 'D3714' }))
  assert.equal(railAt(single, key), 'unfinished')
  const finished = rebuild(resume(single))
  assert.equal(railAt(finished, key), 'built')
  assert.equal(finished.depots.store.stock.stores, 1)
  const pair = rebuild(start(s, 'rail', ['NZ10', 'NZ13'], 'cw', { from: 'D3714' }))
  assert.equal(pair.registers.engineering.railhead, key)
  assert.equal(railAt(pair, key), 'built')
})

test('§24.79 one land and one seaplane facility, unavailable during a full-price upgrade', () => {
  let s = setup('cw', { coastal: true })
  s = act(s, 'air.base', 'cw', { id: 'air', hex: home, kind: 'strip' })
  s = act(s, 'air.base', 'cw', { id: 'boat', hex: home, kind: 'alighting' })
  s = act(s, 'air.squadron', 'cw', { id: 'ground', base: 'air', nation: 'cw', kind: 'fighter' })
  assert.throws(() => act(s, 'air.base', 'cw', { id: 'conflict', hex: home, kind: 'airfield' }))
  assert.equal(canDamageSite(phase(s, 'barrage'), home, 'boat'), false)
  assert.equal(canDamageSite(phase(s, 'airMission'), home, 'boat'), true)
  s = start(phase(s, 'construction'), 'airfield', ['ground'])
  assert.equal(airSite(s, home)?.level, 0)
  assert.equal(airSite(s, home, true)?.level, 1)
  assert.equal(s.depots.store.stock.fuel, 250)
  assert.equal(s.depots.store.stock.stores, 500)
  s = finishThree(s)
  assert.deepEqual(airSite(s, home), { kind: 'airfield', level: 6 })
  s = act(phase(s, 'airMission'), 'engineering.damage', 'referee', { hex: home, target: 'air', loss: 2 })
  s = rebuild(start(phase(s, 'construction'), 'airLevel', ['ground']))
  assert.equal(airSite(s, home)?.level, 5)
})

test('§§22.34,24.84 city fortification must be restored before the facility', () => {
  const key = 'E3613'
  let s = add(add(fixture('setup'), 'eng', 'engineer', 'cw', key), 'inf', 'infantry', 'cw', key)
  assert.equal(fortLevel(s, key), 3)
  const damage = { hex: key, target: 'fort' }
  s = act(phase(s, 'airMission'), 'engineering.damage', 'referee', damage)
  assert.equal(fortLevel(s, key), 2)
  assert.equal(repairSite(s, key)?.levelLoss, 1)
  assert.throws(() => act(phase(s, 'barrage'), 'engineering.damage', 'referee', damage))
  s = phase(s, 'construction')
  assert.throws(() => start(s, 'repairLevel'))
  s = start(s, 'fort', ['eng', 'inf'], 'cw', { enemyZoc: true })
  s = finishThree(s)
  assert.equal(fortLevel(s, key), 3)
  assert.equal(repairSite(s, key)?.levelLoss, 1)
  s = rebuild(start(s, 'repairLevel'))
  assert.equal(repairSite(s, key)?.levelLoss, 0)
})

test('§24.83–88 dismantling ties up the facility and releases stock exactly once', () => {
  let s = start(phase(setup('cw', { village: true }), 'construction'), 'temporary')
  assert.equal(s.depots.store.stock.stores, 350)
  assert.equal(s.depots.store.stock.fuel, 150)
  s = finishThree(s)
  assert.equal(repairSite(s, home)?.type, 'temporary')
  s = start(s, 'dismantle')
  assert.equal(repairSite(s, home)?.type, 'disabled')
  s = rebuild(s)
  assert.equal(repairSite(s, home), null)
  const salvage = { depot: 'store', fuel: 25, stores: 120 }
  s = act(s, 'engineering.salvage', 'cw', salvage)
  assert.equal(s.depots.store.stock.stores, 470)
  assert.equal(s.depots.store.stock.fuel, 175)
  assert.throws(() => act(s, 'engineering.salvage', 'cw', salvage))
})

test('§§60–64 scenario-specific repair locations supersede §22.31', () => {
  for (const scenario of ['graziani', 'italian', 'campaign'] as const) {
    const s = fixture('setup', { scenario })
    assert.equal(repairSite(s, 'C4807')?.owner, 'axis')
    assert.equal(repairSite(s, 'A4827')?.owner, 'axis')
    assert.equal(repairSite(s, 'D3714')?.owner, 'cw')
  }
  for (const scenario of ['tobruk', 'fox', 'crusader'] as const) {
    const s = fixture('setup', { scenario })
    assert.equal(repairSite(s, 'C4807')?.owner, 'cw')
    if (scenario === 'crusader') assert.equal(repairSite(s, 'A4827')?.type, 'major')
  }
  const late = fixture('setup', { scenario: 'long-retreat' })
  assert.equal(repairSite(late, 'C4807')?.type, 'major')
  assert.equal(repairSite(late, 'D3714')?.owner, 'axis')
  assert.equal(repairSite(late, 'Tripoli')?.type, 'major')
})

test('§24.16 voluntary suspension and cancellation never duplicate resources or crew availability', () => {
  let s = start(phase(setup(), 'construction'), 'mine')
  s = act(s, 'engineering.cancel', 'cw', { id: 'works' })
  assert.equal(s.depots.store.stock.stores, 585)
  assert.equal(s.depots.store.stock.ammo, 45)
  assert.equal(s.units.eng.work, 'construction')
  assert.throws(() => start(s, 'dummyMine'))
  s = rebuild(s)
  assert.equal(mineAt(s, home), null)
  assert.equal(s.units.eng.work, null)
  assert.throws(() => resume(s))
})

test('§§24.51, 24.66 late survey records the printed map without repairing damage', () => {
  let s = phase(fixture('setup'), 'barrage')
  s = act(s, 'engineering.damage', 'referee', { hex: 'E3613', target: 'fort' })
  s = act(s, 'engineering.damage', 'referee', { hex: 'D3714', target: 'rail' })
  assert.ok(s.bombarded.includes('E3613'))
  s = phase(s, 'construction')
  s = act(s, 'engineering.survey', 'cw', { hex: 'E3613', coastal: true })
  assert.equal(fortLevel(s, 'E3613'), 2)
  assert.equal(repairSite(s, 'E3613')?.levelLoss, 1)
  assert.throws(() => act(s, 'engineering.survey', 'cw', { hex: 'D3714', rail: 'built' }))
  assert.throws(() => act(s, 'engineering.survey', 'cw', { hex: home, mine: 'real' }))
  assert.throws(() => act(s, 'engineering.survey', 'cw', { hex: 'A4827', rail: 'built' }))
  assert.equal(railAt(s, 'D3714'), 'destroyed')
})

test('§§23.13, 24.61–66 rail demolition and repair are separate work assignments', () => {
  let s = phase(setup('cw', { rail: 'built' }), 'construction')
  assert.throws(() => start(s, 'railRepair'))
  s = rebuild(start(s, 'railCut'))
  assert.equal(railAt(s, home), 'destroyed')
  assert.throws(() => start(s, 'railCut'))
  s = rebuild(start(s, 'railRepair'))
  assert.equal(railAt(s, home), 'built')
  assert.equal(s.depots.store.stock.stores, 599)
})

test('§§24.72, 29.42 Commonwealth HQ can build a basin only on a coast outside a storm', () => {
  let s = add(setup('cw', { coastal: true }), 'hq', 'hq')
  assert.throws(() => start(phase(s, 'construction'), 'basin', ['hq']))
  s = act(s, 'engineering.profile', 'cw', { unit: 'hq', role: 'hq' })
  s = phase(s, 'construction')
  s.weather.D = 'sand'
  assert.throws(() => start(s, 'basin', ['hq']))
  s.weather.D = 'normal'
  s = finishThree(start(s, 'basin', ['hq']))
  assert.deepEqual(airSite(s, home, true), { kind: 'basin', level: 3 })
  assert.equal(s.depots.store.stock.stores, 550)
  assert.equal(s.depots.store.stock.fuel, 275)
  assert.throws(() => start(phase(setup(), 'construction'), 'alighting'))
})

test('§§24.81, 41.37 temporary facilities outside cities may be neutralized or destroyed', () => {
  let s = phase(add(fixture('setup'), 'invader', 'infantry', 'axis', 'D3713'), 'airMission')
  s = act(s, 'engineering.damage', 'referee', { hex: 'D3714', target: 'repair' })
  assert.equal(repairSite(s, 'D3714')?.type, 'disabled')
  s = close(s)
  assert.equal(repairSite(s, 'D3714')?.type, 'temporary')
  s = phase(s, 'movement')
  s.phasing = 'axis'
  s = act(s, 'movement.move', 'axis', { unit: 'invader', path: [{ to: 'D3714' }] })
  s = act(s, 'engineering.overrun', 'axis', { unit: 'invader', target: 'repair' })
  assert.equal(repairSite(s, 'D3714'), null)
})

test('§24.78 Cairo has built-in airfields only in air-enabled games', () => {
  const full = fixture('setup')
  const land = fixture('setup', { mode: 'land' })
  for (const at of ['E1730', 'E1829', 'E1830', 'E1930', 'E1931']) {
    assert.deepEqual(airSite(full, at), { kind: 'airfield', level: 6 })
    assert.equal(airSite(land, at), null)
  }
  const named = act(full, 'air.base', 'cw', { id: 'Cairo', hex: 'E1829', kind: 'airfield' })
  assert.equal(named.registers.air.bases.Cairo.majorCity, true)
})

test('§§36.17, 59.53 a new air site and a dummy dump exclude each other in either order', () => {
  let s = act(fixture('setup'), 'unit.add', 'cw', {
    id: 'eng', kind: 'engineer', hex: home, cpa: 10, toe: 2, stock: { stores: 20, fuel: 10 },
  })
  s = add(s, 'inf', 'infantry')
  s = act(s, 'engineering.site', 'cw', { hex: home, terrain: 'clear' })
  const withDummy = act(s, 'supply.add', 'cw', { id: 'decoy', hex: home, kind: 'dummy' })
  assert.throws(() => start(phase(withDummy, 'construction'), 'strip'), /dummy/)
  const withStrip = start(phase(s, 'construction'), 'strip')
  assert.throws(() => act(withStrip, 'supply.build', 'cw',
    { id: 'decoy', unit: 'inf', dummy: true, clearOfEnemyZoc: true }), /air facility/)
})

test('§§24.52, 29.7 storms suspend work, except for the delta sandstorm exemption', () => {
  const s = phase(setup('cw', { terrain: 'delta', road: 'unfinished' }), 'construction')
  s.weather.D = 'rain'
  assert.throws(() => start(s, 'road'), /storm/)
  s.weather.D = 'sand'
  assert.equal(roadAt(rebuild(start(s, 'road')), home), 'built')
  assert.equal(fortLevel(s, 'e 3613'), 3)
})

// Agent-facing integration tests. Use the same geography, infrastructure,
// ZOC projection and transactional dispatch as a live scenario.
function worksGame(at: string, mode: Mode = 'land', side: Side = 'cw', scenario: Game['scenario'] = 'graziani') {
  const s = createGame({ scenario, mode })
  s.world = { seed: 42, draws: 0, control: {} }
  ground(s)
  s.phase = 'construction'
  s.units.builder = makeUnit(side, { id: 'builder', hex: at, kind: 'engineer', cpa: 10, toe: 6 })
  return s
}
function command(s: Game, action: string, data: unknown, side: Side = 'cw') {
  const result = structuredClone(s)
  const op = choices.plays.find(p => p.name === 'engineering.' + action)
  assert.ok(op)
  op.run(result, side, data)
  return result
}
function orderWork(s: Game, task: string, more: object = {}, side: Side = 'cw') {
  return command(s, 'start', { task, crew: ['builder'], ...more }, side)
}

test('No agent may invent terrain, defenses, capabilities, identifiers, or damage', () => {
  const s = worksGame('D0502')
  assert.deepEqual(choices.plays.map(p => p.name).sort(), [
    'engineering.cancel', 'engineering.continue', 'engineering.overrun', 'engineering.salvage', 'engineering.start',
  ])
  const before = structuredClone(s)
  for (const op of choices.plays) op.available?.(s, 'cw')
  assert.deepEqual(s, before)
  for (const extra of [{ id: 'fake' }, { enemyZoc: false }, { from: 'D3714' }, { terrain: 'clear' },
    { hex: home }, { stages: 0 }, { weather: 'normal' }, { cost: 0 }, { die: 1 }]) {
    assert.throws(() => orderWork(s, 'mine', extra), /Unrecognized/)
  }
  assert.throws(() => act(s, 'engineering.survey', 'cw', { hex: home, terrain: 'rough' }), /unavailable/)
  assert.throws(() => orderWork(s, 'mine', {}, 'axis'), /active unit/)
  assert.throws(() => orderWork(worksGame('C4808'), 'mine'), /land hex/)
  assert.throws(() => orderWork(worksGame('E9999'), 'mine'), /land hex/)
  const a = rebuild(orderWork(s, 'mine'))
  const b = rebuild(orderWork(structuredClone(s), 'mine'))
  assert.deepEqual(a, b)
  assert.equal(a.registers.engineering.sites.D0502.terrain, 'rough')
  assert.deepEqual(mineAt(a, 'D0502'), { side: 'cw', dummy: false, revealed: false })
  assert.deepEqual(s, before)
})

test('R-133, R-134 and §24.21 derive terrain, heat, costs and available local stores', () => {
  for (const at of ['D0215', 'D1713', 'D0117', 'E3613']) {
    assert.throws(() => orderWork(worksGame(at), 'dummyMine'), /24.35/)
  }
  const abstract = worksGame('D0502')
  abstract.weather.D = 'hot'
  assert.ok(mineAt(rebuild(orderWork(abstract, 'mine')), 'D0502'))
  const s = worksGame('D0502', 'full')
  s.weather.D = 'hot'
  s.depots.stock = { id: 'stock', hex: home, side: 'cw', kind: 'dump', stock: { stores: 15, ammo: 15, water: 10, fuel: 0 } }
  assert.throws(() => orderWork(s, 'mine', { source: 'stock' }), /24.13/)
  s.depots.stock.hex = 'D0502'
  s.depots.stock.stock.water = 9
  assert.throws(() => orderWork(s, 'mine', { source: 'stock' }), /water/)
  assert.equal(s.depots.stock.stock.stores, 15)
  s.depots.stock.stock.water++
  const charged = orderWork(s, 'mine', { source: 'stock' })
  assert.deepEqual(charged.depots.stock.stock, { stores: 0, ammo: 0, water: 0, fuel: 0 })
})

test('E-020, R-189 the road exemption leaves ordinary stacking in force, including a forced opening excess', () => {
  const s = worksGame(home)
  for (let n = 0; n < 6; n++) {
    const id = 'inf' + n
    s.units[id] = makeUnit('cw', { id, kind: 'infantry', hex: home, toe: 4, cpa: 10 })
  }
  assert.throws(() => orderWork(s, 'mine'), /ordinary stacking/)
  s.world!.stackAllowance = { [home]: 7 }
  const next = orderWork(s, 'mine')
  assert.equal(next.units.builder.work, 'construction')
  assert.equal(next.world!.stackAllowance![home], 7)
})

function opposition(s: Game, at: string) {
  s.phase = 'position'
  for (const id of ['foe1', 'foe2']) {
    s.units[id] = makeUnit('axis', { id, hex: at, kind: 'infantry', toe: 5, cpa: 10 })
    s = act(s, 'combat.position', 'axis', { unit: id, ratings: { defense: 1 } })
  }
  return phase(s, 'construction')
}
test('§24.44 fresh ZOC projections bar new construction even with friendly infantry, but permit restoration', () => {
  let s = worksGame(home)
  s.units.inf = makeUnit('cw', { id: 'inf', hex: home, kind: 'infantry', toe: 5, cpa: 10 })
  const fortCrew = { crew: ['builder', 'inf'] }
  const staged = rebuild(orderWork(s, 'fort', fortCrew))
  const id = Object.keys(staged.registers.engineering.projects)[0]
  assert.equal(id, 'work:cw:fort:' + home)
  assert.throws(() => command(staged, 'continue', { id, enemyZoc: false }), /Unrecognized/)
  const contested = opposition(staged, 'D2011')
  assert.deepEqual(zocs(contested, home, 'axis'), [{ hex: 'D2011', battalions: 2 }])
  assert.throws(() => command(contested, 'continue', { id }), /Enemy ZOC/)
  s = command(contested, 'cancel', { id })
  assert.throws(() => orderWork(s, 'fort', fortCrew), /Enemy ZOC/)
  assert.throws(() => orderWork(s, 'mine'), /Enemy ZOC/)
  ensureSite(s, home).foundation = 1
  s = orderWork(s, 'fort', fortCrew)
  assert.equal(s.registers.engineering.projects[id].state, 'working')
  s = rebuild(s)
  s.weather.D = 'rain'
  assert.throws(() => command(s, 'continue', { id }), /storm/)
  s.weather.D = 'normal'
  s = rebuild(command(s, 'continue', { id }))
  s = rebuild(command(s, 'continue', { id }))
  assert.equal(fortLevel(s, home), 1)
})

test('§§24.51–55 a mixed road junction is usable, bombable and repairable separately from its unfinished branch', () => {
  const at = 'B5920', neighbor = 'B5820'
  let s = worksGame(at, 'land', 'axis')
  const road = (to: string) => routeSteps(s, at, to).some(p => p.via === 'road')
  assert.equal(roadAt(s, at), 'unfinished')
  assert.equal(road('B5921'), true)
  assert.equal(road(neighbor), false)
  assert.equal(canDamageSite(s, at, 'road'), true)
  damageSite(s, at, 'road')
  assert.equal(road('B5921'), false)
  s = rebuild(orderWork(s, 'road', {}, 'axis'))
  assert.equal(road('B5921'), true)
  assert.equal(road(neighbor), false)
  assert.equal(roadAt(s, at), 'unfinished')
  assert.throws(() => orderWork(s, 'road', { adjacent: ['C4707'] }, 'axis'), /adjacent/)
  s.world!.control[neighbor] = 'cw'
  s.units.blocker = makeUnit('cw', { id: 'blocker', kind: 'infantry', hex: neighbor, cpa: 10, toe: 2 })
  assert.throws(() => orderWork(s, 'road', { adjacent: [neighbor] }, 'axis'), /holds worksite/)
  // Last occupation of an empty hex alone does not project a zone (§10).
  s.units.blocker.status = 'withdrawn'
  s = rebuild(orderWork(s, 'road', { adjacent: [neighbor] }, 'axis'))
  assert.equal(road(neighbor), true)
  assert.equal(roadAt(s, neighbor), 'built')
  assert.throws(() => orderWork(s, 'road', {}, 'axis'), /24.51/)
})

test('§24.67 track may follow only the western extension, including the Mersa Matruh spur', () => {
  let s = worksGame('D3514')
  s.registers.engineering.profiles.builder = 'nzRail'
  assert.equal(s.registers.engineering.railhead, 'D3714')
  assert.throws(() => orderWork(s, 'rail'), /railhead/)
  s.units.builder.hex = 'D3515'
  damageSite(s, 'D3615', 'rail')
  assert.throws(() => orderWork(s, 'rail'), /railhead/)
  s.units.builder.hex = 'D3615'
  s = rebuild(orderWork(s, 'railRepair'))
  s.units.builder.hex = 'D3515'
  s = rebuild(orderWork(s, 'rail'))
  assert.equal(railAt(s, 'D3515'), 'unfinished')
  s = rebuild(command(s, 'continue', { id: 'work:cw:rail:D3515' }))
  assert.equal(s.registers.engineering.railhead, 'D3515')
  assert.ok(routeSteps(s, 'D3615', 'D3515').some(step => step.via === 'railroad'))
  s.units.builder.hex = 'D3514'
  const crew = ['unit:cw:10-nz-rr', 'unit:cw:13-nz-rr']
  for (const key of crew) addCounter(s, key, 'D3514')
  s = rebuild(orderWork(s, 'rail', { crew }))
  assert.equal(s.registers.engineering.railhead, 'D3514')
  const crusader = worksGame('C3429', 'land', 'cw', 'crusader')
  crusader.registers.engineering.profiles.builder = 'nzRail'
  assert.ok(orderWork(crusader, 'rail'))
})

test('§§23.14, 24.42 an OA Pioneer may serve as either builder, but never both, and a corrected HQ cannot build', () => {
  const s = worksGame(home, 'air', 'cw', 'last-chance')
  const pioneer = addCounter(s, 'unit:cw:2-1-ausp', home)
  const hq = addCounter(s, 'unit:cw:9-aus', home)
  const qualified = addCounter(s, 'unit:cw:7th-armored-div-hq', home)
  assert.equal(generalEngineer(s, pioneer), 'battalion')
  assert.equal(generalEngineer(s, hq), null)
  assert.equal(generalEngineer(s, qualified), 'hq')
  assert.throws(() => orderWork(s, 'fort', { crew: [pioneer.id] }), /Wrong units/)
  assert.throws(() => orderWork(s, 'fort', { crew: [pioneer.id, hq.id] }), /Wrong units/)
  assert.ok(orderWork(s, 'fort', { crew: [pioneer.id, qualified.id] }))
  assert.ok(orderWork(s, 'airfield', { crew: [qualified.id] }))
  assert.throws(() => orderWork(s, 'strip', { crew: [qualified.id] }), /Wrong units/)
})

test('E-021 the map constrains seaplane sites and completed fields identify their operating side', () => {
  const s = worksGame('D3231', 'air')
  s.units.builder.kind = 'sgsu'
  assert.throws(() => orderWork(worksGame(home, 'air'), 'basin'), /coastal/)
  assert.throws(() => orderWork(worksGame('D3231', 'land'), 'basin'), /Air game/)
  let next = orderWork(s, 'basin')
  const id = 'work:cw:basin:D3231'
  next = rebuild(command(rebuild(next), 'continue', { id }))
  assert.deepEqual(next.world?.completedAirfields, [])
  next = phase(close(command(next, 'continue', { id })), 'constructionComplete')
  airChoices.enter!(next)
  assert.deepEqual(next.world?.completedAirfields, [{ hex: 'D3231', kind: 'basin', side: 'cw' }])
  assert.deepEqual(airSite(next, 'D3231', true), { kind: 'basin', level: 3 })
  assert.equal(next.registers.air.bases['basin:D3231'].side, 'cw')
  assert.deepEqual(rebuild(next).world?.completedAirfields, [])
})

test('§§24.81, 36.15 occupying engineers can demolish an enemy workshop, but cannot call this an airfield attack', () => {
  const s = worksGame('D3714', 'land', 'axis')
  s.phase = 'movement'
  s.phasing = 'axis'
  s.units.builder.hex = 'D3715'
  assert.throws(() => command(s, 'overrun', { unit: 'builder' }, 'axis'), /enemy temporary/)
  s.units.builder.hex = 'D3714'
  assert.throws(() => command(s, 'overrun', { unit: 'builder', target: 'air' }, 'axis'), /Unrecognized/)
  const next = command(s, 'overrun', { unit: 'builder' }, 'axis')
  assert.equal(repairSite(next, 'D3714'), null)
  assert.throws(() => command(next, 'overrun', { unit: 'builder' }, 'axis'), /enemy temporary/)
})

test('Agent protocol replays a legal concealed job from the actual Last Chance OA and rejects forged site facts', () => {
  const match = createMatch({ scenario: 'last-chance', mode: 'land', seed: 1961 })
  for (let step = 0; step < 100 && !(match.phase === 'construction' && match.actor === 'axis'); step++) {
    assert.ok(match.actor)
    match.submit({ actor: match.actor, name: 'pass' })
  }
  const axis = match.port('axis'), cw = match.port('cw')
  assert.ok(axis.status().orders.includes('engineering.start'))
  const makers = Object.keys(axis.view().registers.engineering.profiles)
  const mine = (unitId: string) => ({ name: 'engineering.start', data: { task: 'dummyMine', crew: [unitId] } })
  const before = match.hash
  const builder = makers.find(key => axis.validate(mine(key)).ok)
  assert.ok(builder)
  const action = mine(builder)
  assert.equal(axis.validate({ ...action, data: { ...action.data, enemyZoc: false } }).ok, false)
  assert.equal(match.hash, before)
  match.submit({ actor: 'axis', ...action })
  const [project] = Object.values(axis.view().registers.engineering.projects)
  assert.equal(project.task, 'dummyMine')
  assert.deepEqual(project.crew, [builder])
  assert.equal(cw.view().registers.engineering.projects[project.id], undefined)
  assert.equal(replay(JSON.parse(JSON.stringify(match.log()))).hash, match.hash)
})
