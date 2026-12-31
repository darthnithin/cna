import test from 'node:test'
import assert from 'node:assert/strict'
import { interrupt, nextPlayer, runAction, prepareAction } from '../src/gameplay.ts'
import { plays } from '../src/play/registry.ts'
import { observe } from '../src/observation.ts'
import { act, advance, fixture } from '../src/testing.ts'
import { combat as worldCombat, barrageTargets, checkDeclaredAssault } from '../src/play/combat.ts'
import { addCounter, counterBlocks } from '../src/setup/oa.ts'
import { edge } from '../src/world/map.ts'
import { makeUnit } from '../src/units.ts'
import { checkForce, reserveDefenders } from '../src/rules/combat.ts'
import { addTrucks, assignTrucks } from '../src/rules/transport.ts'
import type { Game, Side, Unit, UnitKind } from '../src/model.ts'

function counter(id: string, side: Side, kind: UnitKind, toe: number, hex = side === 'cw' ? 'B' : 'A') {
  return makeUnit(side, { id, kind, toe, hex, cpa: kind === 'armor' ? 25 : 10, stock: { ammo: 200, fuel: 100 } })
}
const foot = (id: string, side: Side, toe: number, hex?: string) => counter(id, side, 'infantry', toe, hex)
const tank = (id: string, side: Side, toe: number) => counter(id, side, 'armor', toe)
const battery = (id: string, side: Side, toe: number) => counter(id, side, 'gun', toe)

function start(...units: Unit[]) {
  return fixture('position', { units: Object.fromEntries(units.map(u => [u.id, u])) })
}
function position(s: Game, key: string, ratings: Record<string, number | boolean>, position = 'front') {
  return act(s, 'combat.position', s.units[key].side, { unit: key, ratings, position })
}

function force(s: Game, side: Side, ...entries: object[]) {
  return act(s, 'combat.force', side, { assignments: entries.map(e => ({ target: 'B', ...e })) })
}
function fire(s: Game, actor: Side, name: string, target: string, unit: string, toe: number) {
  return act(s, 'combat.barragePlan', actor, { id: name, target: { unit: target }, guns: [{ unit, toe }] })
}

function until(s: Game, phase: Game['phase']) {
  for (let i = 0; i < 12; i++) {
    if (s.phase === phase) return s
    s = advance(s)
  }
  assert.fail('Did not reach ' + phase)
}

const rifle = { attack: 10, defense: 10 }
const gun = { barrage: 10, vulnerability: 5 }
const panzer = { attack: 5, defense: 5, antiArmor: 10, protection: 3 }
const roll = { morale: [3, 4], dice: [6, 6] }
const quiet = { target: 'B', attacker: roll, defender: roll }

test('§§11.2, 12.44 simultaneous barrages can mutually destroy their firing guns', () => {
  let s = start(battery('gunA', 'axis', 1), battery('gunB', 'cw', 1), foot('bystander', 'axis', 3))
  s = advance(position(position(s, 'gunA', gun), 'gunB', gun))
  s = fire(s, 'axis', 'east', 'gunB', 'gunA', 1)
  s = fire(s, 'cw', 'west', 'gunA', 'gunB', 1)
  assert.equal(s.units.gunA.cp, 5)
  assert.equal(s.units.gunB.cp, 3)
  assert.equal(s.units.bystander.cp, 5)
  assert.equal(s.units.gunA.stock.ammo, 196)
  s = act(advance(s), 'combat.barrage', 'referee', { id: 'east', dice: [6, 6] })
  assert.throws(() => advance(s), /every planned/)
  assert.equal(s.units.gunB.status, 'active')
  assert.throws(() => act(s, 'combat.barrage', 'referee', { id: 'east', dice: [1, 1] }))
  s = act(s, 'combat.barrage', 'referee', { id: 'west', dice: [6, 6] })
  assert.equal(s.units.gunA.toe, 1)
  s = advance(s)
  assert.equal(s.units.gunA.status, 'eliminated')
  assert.equal(s.units.gunB.status, 'eliminated')
  assert.equal(s.units.bystander.cp, 5)
  assert.equal(s.fought.axis, false)
  assert.deepEqual(s.bombarded.sort(), ['A', 'B'])
})

test('§12.1 Back guns cannot coordinate, split or participate in assault', () => {
  let s = start(battery('how', 'axis', 4), battery('aux', 'axis', 2), foot('def', 'cw', 5), foot('2nd', 'cw', 2))
  s = position(s, 'how', { ...gun, attack: 3 }, 'back')
  s = advance(position(position(s, 'aux', gun), 'def', rifle))
  assert.throws(() => act(s, 'combat.barragePlan', 'axis', {
    id: 'A', target: { unit: 'def' }, guns: [{ unit: 'aux', toe: 1 }, { unit: 'how', toe: 2 }],
  }), /back battery/)
  assert.equal(s.units.aux.stock.ammo, 200)
  s = fire(s, 'axis', 'A', 'def', 'how', 2)
  assert.throws(() => fire(s, 'axis', 'B', '2nd', 'how', 2), /back battery/)
  s = act(advance(s), 'combat.barrage', 'referee', { id: 'A', dice: [1, 1] })
  s = until(s, 'forcePlan')
  assert.throws(() => force(s, 'axis', { unit: 'how', close: 2 }), /back/)
})

test('§§12.44, 15.56 a barrage pins only its target through this combat segment', () => {
  let s = start(battery('how', 'axis', 3), foot('atk', 'axis', 3), foot('def', 'cw', 3))
  s = position(position(position(s, 'how', gun), 'atk', rifle), 'def', rifle)
  s = advance(fire(advance(s), 'axis', 'A', 'def', 'how', 3))
  s = advance(act(s, 'combat.barrage', 'referee', { id: 'A', dice: [5, 6] }))
  assert.equal(s.units.def.pinned, true)
  assert.throws(() => act(s, 'combat.retreat', 'cw', { unit: 'def', adjacent: true, cp: 2, to: 'C', hexes: 1 }))
  s = advance(s)
  assert.throws(() => force(s, 'cw', { unit: 'def', close: 3 }))
  s = force(s, 'axis', { unit: 'atk', close: 3 })
  s = act(until(s, 'assault'), 'combat.assault', 'axis', quiet)
  const p = s.registers.combat.pending!
  assert.equal(p.defense.actual, 0)
  assert.equal(p.collapse, false)
  assert.equal(s.units.atk.cp, 5)
  assert.equal(s.units.def.cp, 3)
  assert.throws(() => advance(s), /committed/)
  s = advance(act(s, 'combat.resolve', 'referee', { fallback: 'stand' }))
  assert.equal(s.units.def.pinned, false)
  assert.equal(s.phase, 'release')
})

test('§13 retreat before assault checks adjacency and break costs, then excludes the withdrawn unit', () => {
  let s = position(start(foot('withdraw', 'cw', 5)), 'withdraw', rifle)
  s.units.withdraw.engaged = true
  s = until(s, 'retreat')
  const route = { unit: 'withdraw', adjacent: false, to: 'C', hexes: 2, cp: 5 }
  assert.throws(() => act(s, 'combat.retreat', 'cw', route), /one hex/)
  assert.throws(() => act(s, 'combat.retreat', 'cw', { ...route, hexes: 1, adjacent: true, fromZoc: true, intoZoc: true }), /ZOC/)
  const around = act(s, 'combat.retreat', 'cw', { ...route, adjacent: true, fromZoc: true, intoZoc: true })
  assert.equal(around.units.withdraw.cp, 9)
  const move = { ...route, hexes: 1, cp: 2, route: [{ to: 'C' }] }
  assert.throws(() => act(s, 'combat.retreat', 'axis', move))
  s = act(s, 'combat.retreat', 'cw', move)
  assert.equal(s.units.withdraw.hex, 'C')
  assert.equal(s.units.withdraw.cp, 6)
  assert.equal(s.units.withdraw.engaged, false)
  assert.deepEqual(s.registers.movement.vacated, ['B'])
  assert.throws(() => act(s, 'combat.retreat', 'cw', move))
  s = advance(s)
  assert.throws(() => force(s, 'cw', { unit: 'withdraw', target: 'C', close: 1 }), /withdrawn/)
})

test('§§14.26, 19.94 mixed guns fire by model and only the self-propelled gun can absorb armor damage', () => {
  let s = start(tank('t','axis',3),foot('d','cw',4))
  s = until(position(position(s,'t',panzer),'d',rifle),'forcePlan')
  const model = 'weapon:cw:17-pounder', secondModel = 'weapon:cw:sp-6-pounder'
  s.registers.forces.guns.d = {model,secondModel,baseCpa:10,quantity:2}
  s.registers.combat.profiles.d.augmented = {antiArmor:13,vulnerability:2,protection:1}
  s = force(s,'axis',{unit:'t',anti:2})
  assert.throws(() => force(s,'cw',{unit:'d',guns:2,gunModels:[model,model]}),/not available/)
  assert.throws(() => force(s,'cw',{unit:'d',guns:1,gunModels:[model,secondModel]}),/each firing gun/)
  const chosen = force(s,'cw',{unit:'d',guns:1,gunModels:[secondModel]})
  assert.deepEqual(chosen.registers.combat.forces.at(-1)?.gunModels,[secondModel])
  s = force(s,'cw',{unit:'d',guns:2})
  assert.deepEqual(s.registers.combat.forces.at(-1)?.gunModels,[model,secondModel])
  s = advance(s)
  s = act(s,'combat.antiArmor','referee',{target:'B',attacker:[5,5],defender:[5,5]})
  // 13 + 7 = 20 raw => 2 actual. Treating both guns as 17-pdr would yield 7 damage instead of 5.
  assert.equal(s.registers.combat.damage.find(h=>h.victim==='axis')?.points,5)
  const loss = (model: string) => act(s,'combat.armorLoss','cw',{target:'B',losses:[{unit:'d',role:'guns',toe:1,model}]})
  assert.throws(() => loss(model),/absorb/)
  s = loss(secondModel)
  s = act(s,'combat.armorLoss','axis',{target:'B',losses:[{unit:'t',role:'anti',toe:2}]})
  s = advance(s)
  assert.deepEqual(s.registers.forces.guns.d,{model,baseCpa:10,quantity:1})
  assert.equal(s.units.d.toe,4)
})

test('§14 paired anti-armor fire does not remove firepower until both losses are allocated', () => {
  let s = start(tank('t', 'axis', 2), tank('d', 'cw', 2))
  s = until(position(position(s, 't', panzer), 'd', panzer), 'forcePlan')
  assert.throws(() => force(s, 'axis', { unit: 't', anti: 2, close: 1 }), /serve twice/)
  s = force(s, 'axis', { unit: 't', anti: 1, close: 1 })
  s = force(s, 'cw', { unit: 'd', anti: 1, close: 1 })
  s = advance(s)
  assert.equal(s.units.t.stock.ammo, 197)
  assert.throws(() => advance(s), /anti-armor/)
  s = act(s, 'combat.antiArmor', 'referee', { target: 'B', attacker: [5, 5], defender: [5, 5] })
  assert.deepEqual(s.registers.combat.damage.map(h => h.points), [3, 3])
  assert.throws(() => act(s, 'combat.armorLoss', 'cw', { target: 'B', losses: [] }), /Absorb all/)
  s = act(s, 'combat.armorLoss', 'axis', { target: 'B', losses: [{ unit: 't', role: 'anti', toe: 1 }] })
  assert.equal(s.units.t.toe, 2)
  assert.throws(() => advance(s), /Allocate anti-armor/)
  s = act(s, 'combat.armorLoss', 'cw', { target: 'B', losses: [{ unit: 'd', role: 'close', toe: 1 }] })
  s = advance(s)
  assert.equal(s.units.d.toe, 1)
  assert.equal(s.units.t.toe, 1)
  assert.equal(Object.values(s.registers.breakdown.markers).filter(m => m.destroyed && m.hex === 'B').length, 2)
  s = act(s, 'combat.assault', 'axis', quiet)
  assert.equal(s.registers.combat.pending?.collapse, true)
  assert.equal(s.units.d.stock.ammo, 197)
  assert.equal(s.units.t.stock.ammo, 195)
  assert.equal(s.units.t.cp, 5)
  assert.throws(() => act(s, 'combat.resolve', 'referee', {}), /fallback/)
  s = act(s, 'combat.resolve', 'referee', { fallback: { to: 'C', cp: 6, hexes: 3 } })
  assert.equal(s.units.d.cohesion, -3)
  assert.equal(s.units.d.hex, 'C')
})

test('§14.23 allows a half reassignment only against an unarmored force', () => {
  let s = start(foot('a', 'axis', 5), foot('b', 'cw', 5))
  s = until(position(position(s, 'a', { ...rifle, antiArmor: 5 }), 'b', rifle), 'forcePlan')
  assert.throws(() => force(s, 'axis', { unit: 'a', anti: 5, reassign: 3 }), /half/)
  s = force(s, 'axis', { unit: 'a', anti: 5, reassign: 2 })
  s = advance(force(s, 'cw', { unit: 'b', close: 5 }))
  assert.deepEqual(s.registers.combat.forces.map(f => [f.anti, f.close]), [[3, 2], [0, 5]])
  assert.deepEqual(s.registers.combat.probes, ['B'])
  s = act(s, 'combat.antiArmor', 'referee', { target: 'B', attacker: [3, 4] })
  assert.deepEqual(s.fought, { axis: true, cw: false })
  assert.equal(advance(s).phase, 'assault')
})

test('§§8.17, 11.23–26 | sharing a hex with a full assault cannot veto a legal two-CP probe', () => {
  let plan = start(foot('scout', 'axis', 6), foot('column', 'axis', 6),
    foot('b', 'cw', 6), foot('c', 'cw', 6, 'C'))
  for (const key of ['scout','column','b','c']) plan = position(plan, key, rifle)
  plan = until(plan, 'forcePlan')
  plan.units.scout.cp = 13 // a CPA of ten permits at most 15 voluntarily
  const probe = { unit: 'scout', close: 1 }, assault = { unit: 'column', target: 'C', close: 6 }
  assert.throws(() => force(plan, 'axis', assault, { ...probe, close: 6 }), /150%/)
  for (const assignments of [[probe, assault], [assault, probe]]) {
    let s = force(plan, 'axis', ...assignments)
    s = force(s, 'cw', { unit: 'b', close: 6 }, { unit: 'c', target: 'C', close: 6 })
    s = until(s, 'assault')
    assert.deepEqual(s.registers.combat.probes, ['B'])
    for (const target of ['C', 'B']) {
      s = act(s, 'combat.assault', 'axis', { ...quiet, target })
      s = act(s, 'combat.resolve', 'referee', {})
    }
    assert.equal(s.units.scout.cp, 18)
    assert.equal(s.units.column.cp, 5)
    assert.deepEqual(s.registers.combat.assaultTargets, [])
  }
})

test('§§15.25, 15.9 classify probes across all committed targets, fully refund weak probe defense', () => {
  let s = start(foot('a', 'axis', 7), foot('b', 'cw', 9), foot('c', 'cw', 4, 'C'))
  for (const key of ['a', 'b', 'c']) s = position(s, key, rifle)
  s = until(s, 'forcePlan')
  const plan = (n: number) => force(s, 'axis', { unit: 'a', close: n }, { unit: 'a', target: 'C', close: 1 })
  assert.deepEqual(advance(plan(3)).registers.combat.probes, [])
  assert.deepEqual(advance(plan(2)).registers.combat.probes, ['B', 'C'])
  s = force(force(s, 'axis', { unit: 'a', close: 2 }), 'cw', { unit: 'b', close: 9 })
  s = act(until(s, 'assault'), 'combat.assault', 'axis', quiet)
  assert.equal(s.registers.combat.pending?.probe, true)
  assert.equal(s.registers.combat.pending?.engaged, false)
  assert.equal(s.units.a.cp, 2)
  assert.equal(s.units.b.cp, 0)
  assert.deepEqual(s.fought, { axis: true, cw: true })
  s = act(s, 'combat.resolve', 'referee', {})
  assert.deepEqual(s.registers.movement.probes, { a: ['B'], b: ['A'] })
  assert.throws(() => act(s, 'combat.assault', 'axis', quiet))
})

test('§15.73 uses the same dice for loss and retreat, with stack losses and displacement before release', () => {
  let s = start(foot('a', 'axis', 6), foot('b', 'cw', 3))
  s = until(position(position(s, 'a', rifle), 'b', rifle), 'forcePlan')
  s = force(force(s, 'axis', { unit: 'a', close: 6 }), 'cw', { unit: 'b', close: 3 })
  s = act(until(s, 'assault'), 'combat.assault', 'axis', {
    target: 'B', terrain: 'rough',
    attacker: { ...roll, dice: [3, 4] }, defender: { ...roll, dice: [5, 1] },
  })
  const p = s.registers.combat.pending!
  assert.equal(p.basic, 3)
  assert.equal(p.adjusted, 3)
  assert.equal(p.attackerLoss, 5)
  assert.equal(p.defenderLoss, 5)
  assert.equal(p.retreat, 1)
  assert.equal(s.units.a.toe, 6)
  const stand = act(s, 'combat.resolve', 'referee', { fallback: 'stand' })
  assert.equal(stand.units.b.hex, 'B')
  s = act(s, 'combat.resolve', 'referee', { fallback: { to: 'C', hexes: 1, cp: 2 } })
  assert.equal(s.units.a.toe, 5)
  assert.equal(s.units.a.cohesion, 3)
  assert.equal(s.units.b.toe, 2)
  assert.equal(s.units.b.cohesion, -3)
  assert.equal(s.units.b.cp, 5)
  assert.equal(s.units.b.hex, 'C')
  assert.equal(s.units.a.hex, 'A')
  assert.equal(advance(s).phase, 'release')
})

test('§§15.88, 50.12 surrender on assault uses pre-shot ammo, not a barrage or ZOC alone', () => {
  const a = foot('a', 'axis', 3), d = foot('d', 'cw', 3)
  d.stock.ammo = 0
  let s = until(position(position(start(a, d), 'd', rifle), 'a', rifle), 'forcePlan')
  assert.equal(s.units.d.status, 'active')
  const withAmmo = structuredClone(s)
  withAmmo.units.d.stock.ammo = 3
  s = advance(force(s, 'axis', { unit: 'a', close: 3 }))
  assert.equal(s.units.d.status, 'captured')
  assert.equal(s.units.d.toe, 0)
  assert.equal(s.units.a.stock.ammo, 197)
  assert.deepEqual(s.fought, { axis: true, cw: false })
  assert.equal(advance(advance(s)).phase, 'release')
  s = force(force(withAmmo, 'cw', { unit: 'd', close: 3 }), 'axis', { unit: 'a', close: 3 })
  s = act(until(s, 'assault'), 'combat.assault', 'axis', quiet)
  assert.equal(s.units.d.stock.ammo, 0)
  assert.equal(s.units.d.status, 'active')
})

test('§§6.27, 15.4, 15.64 resolve morale and combined arms after paying CP', () => {
  const a = tank('t', 'axis', 4), i = foot('i', 'axis', 3), d = foot('d', 'cw', 6)
  a.cohesion = -2
  i.cohesion = -6
  a.morale = 3
  i.morale = 1
  d.morale = 1
  let s = position(position(position(start(a, i, d), 't', panzer), 'i', rifle), 'd', rifle)
  s = force(until(s, 'forcePlan'), 'axis', { unit: 't', close: 4 }, { unit: 'i', close: 3 })
  s = force(s, 'cw', { unit: 'd', close: 6 })
  s = act(until(s, 'assault'), 'combat.assault', 'axis', { ...quiet, attacker: { ...roll, morale: [4, 3] } })
  const p = s.registers.combat.pending!
  assert.equal(p.attack.raw, 50)
  assert.equal(p.attack.actual, 4)
  assert.equal(p.attack.morale, 0)
  assert.equal(p.defense.morale, 1)
  assert.equal(p.adjusted, -3)
})

// The same sequence as the agent registry, with just the combat automation
// isolated here. Real rules, map, supply, staging and RNG are all in use.
function mapped(units: Unit[], seed = 42) {
  let s = start(...units)
  for (const u of units) s = position(s, u.id, u.kind === 'gun' ? gun : u.kind === 'armor' ? panzer : rifle)
  s.world = { seed, draws: 0, control: {} }
  worldCombat.enter!(s)
  return s
}

function play(s: Game, command: string, actor: Side, payload: unknown) {
  const p = worldCombat.plays.find(p => p.name === 'combat.' + command)!
  assert.ok(p.phases.includes(s.phase))
  const next = structuredClone(s)
  p.run(next, actor, payload)
  return next
}

function resolveTo(before: Game, phase: Game['phase']) {
  let s = structuredClone(before)
  for (let i = 0; i < 9; i++) {
    if (s.phase === phase) return s
    worldCombat.auto!(s)
    s = advance(s)
    worldCombat.enter!(s)
  }
  assert.fail('Unreached combat phase ' + phase)
}

test('World §§10.3, 15.82 compulsory engagements and legal retreats resolve and replay without a referee', () => {
  const s = mapped([foot('a', 'axis', 6, 'C3308'), foot('d', 'cw', 6, 'C3309')])
  s.registers.movement.hold.C3309 = { units: ['a'], minimum: 1, fired: 0 }
  const done = resolveTo(s, 'release')
  assert.deepEqual(done, resolveTo(s, 'release'))
  assert.equal(done.world!.draws, 8)
  assert.equal(done.world!.combatReports![0].action, 'assault')
  assert.equal(done.units.a.hex, 'C3308')
  assert.equal(done.units.d.hex, 'C3310')
  assert.equal(done.world!.control.C3310, 'cw')
  assert.equal(done.units.a.stock.ammo, 194)
  assert.deepEqual(done.registers.movement.advances, ['C3309'])
  assert.deepEqual(done.registers.movement.hold, {})
  assert.equal(s.world!.draws, 0)
})

test('World §12 simultaneous guns number anonymous classes once for both sides in map order', () => {
  const s = resolveTo(mapped([
    counter('aGun', 'axis', 'gun', 4, 'C3308'), counter('bGun', 'cw', 'gun', 4, 'C3309'),
    foot('a2', 'axis', 2, 'C3308'), foot('a1', 'axis', 2, 'C3308'),
    foot('b2', 'cw', 2, 'C3309'), foot('b1', 'cw', 2, 'C3309'),
  ]), 'barragePlan')
  const before = structuredClone(s)
  for (const side of ['cw','axis'] as const) {
    const hex = side === 'cw' ? 'C3308' : 'C3309'
    assert.deepEqual(barrageTargets(s, side), [{ hex, kind:'infantry', count:2 }, { hex, kind:'gun', count:1 }])
  }
  assert.deepEqual(s, before)
  assert.equal(s.world!.draws, 2)
  const ranks = s.world!.combatOrders!.order
  for (const side of ['a','b'])
    assert.deepEqual([1,2].map(i => ranks[JSON.stringify([side + i,''])]).sort(), [0,1])
})

test('World §12 a barrage trial isolates the stack, common dump and gun ledger through a late rejection', () => {
  const s = resolveTo(mapped([
    counter('one', 'axis', 'gun', 4, 'C3308'), counter('two', 'axis', 'gun', 4, 'C3308'),
    foot('crew', 'axis', 3, 'C3308'), foot('enemy', 'cw', 2, 'C3309'),
  ]), 'barragePlan')
  s.units.one.stock.ammo = s.units.two.stock.ammo = 0
  s.depots.dump = { id:'dump', side:'axis', kind:'dump', hex:'C3308',
    stock:{ ammo:4, fuel:0, water:0, stores:0 } }
  const order = { actor:'axis' as const, name:'combat.barragePlan', data:{
    target:{ hex:'C3309', kind:'infantry', number:1 }, guns:[{ unit:'one', toe:1 },{ unit:'two', toe:1 }],
  } }
  // The first battery can fail without allocating a ledger. Preserve the
  // public host diagnostic and the ordering of pin and ammunition checks.
  for (const pinned of [true, false]) {
    const dry = structuredClone(s)
    dry.units.one.pinned = pinned
    dry.depots.dump.stock.ammo = 3
    const unchanged = structuredClone(dry)
    const reason = pinned ? /Battery may not fire/ : /insufficient accessible ammo \(need 4\)/
    assert.throws(() => prepareAction(dry, order), reason)
    assert.deepEqual(dry, unchanged)
    assert.throws(() => runAction(unchanged, order), reason)
  }
  const before = structuredClone(s)
  assert.throws(() => prepareAction(s, order), /insufficient accessible ammo/)
  assert.deepEqual(s, before)
  order.data.guns.pop()
  const trial = structuredClone(s)
  const apply = prepareAction(trial, order)
  assert.deepEqual(trial, before)
  apply()
  assert.deepEqual(s, before)
  const submitted = structuredClone(s)
  runAction(submitted, order)
  assert.deepEqual(trial, submitted)
  assert.equal(trial.depots.dump.stock.ammo, 0)
  assert.equal(trial.units.crew.cp, 5)
  assert.deepEqual(trial.registers.combat.barraged, ['one','two','crew'])
})

test('World §§12.22–24, 16.46 anonymous target counts include a dummy. Queries never draw or reveal an ID', () => {
  let s = mapped([counter('gun', 'axis', 'gun', 5, 'C3308'), counter('tank', 'cw', 'armor', 6, 'C3309')])
  s.registers.recon.dummies.C3309 = { side: 'cw' }
  s = resolveTo(s, 'barragePlan')
  const copy = structuredClone(s)
  assert.deepEqual(barrageTargets(s, 'axis'), [{ hex: 'C3309', kind: 'armor', count: 2 }])
  assert.deepEqual(copy, s)
  const guns = [{ unit: 'gun', toe: 1 }]
  const target = { hex: 'C3309', kind: 'armor', number: 1 }
  assert.throws(() => play(s, 'barragePlan', 'axis', { guns, target: { unit: 'tank' } }))
  assert.throws(() => play(s, 'barragePlan', 'axis', { guns, target: { ...target, number: 3 } }))
  assert.throws(() => play(s, 'barragePlan', 'axis', { guns, target, dice: [6, 6] }))
  assert.throws(() => play(s, 'barragePlan', 'axis', { guns, target: { hex: 'C3309', known: 'tank' } }))
  s = play(s, 'barragePlan', 'axis', { guns, target })
  assert.throws(() => play(s, 'barragePlan', 'axis', { guns, target }), /second barrage/)
  s = play(s, 'barragePlan', 'axis', { guns, target: { ...target, number: 2 } })
  const plans = s.registers.combat.barrages
  assert.ok(plans.some(p => 'dummy' in p.target))
  assert.ok(plans.some(p => 'unit' in p.target))
  assert.equal(resolveTo(s, 'retreat').world!.combatReports!.length, 2)
})

test('World §§8.37, 14.34, 15.34 derive map restrictions and reject invented terrain, dice and costs', () => {
  assert.equal(edge('C3526', 'C3425').up, 'C3425')
  const start = mapped([counter('t', 'axis', 'armor', 5, 'C3526'), foot('d', 'cw', 6, 'C3425')])
  assert.throws(() => play(start, 'position', 'axis', { unit: 't', position: 'front', ratings: panzer }))
  const s = resolveTo(start, 'forcePlan')
  const order = { unit: 't', target: 'C3425', close: 5 }
  assert.throws(() => play(s, 'force', 'axis', { assignments: [order] }), /Motorized/)
  assert.throws(() => play(s, 'force', 'axis', { assignments: [{ ...order, upEscarpment: false }] }))
  assert.throws(() => play(s, 'force', 'axis', { assignments: [{ ...order, anti: 5, close: 0 }] }), /prohibited/)
  const r = resolveTo(start, 'retreat')
  assert.throws(() => play(r, 'retreat', 'cw', { unit: 'd', path: ['C3609'] }))
  assert.throws(() => play(r, 'retreat', 'cw', { unit: 'd', path: ['C3426'], cp: 0.5 }))
  const third = mapped([foot('a', 'axis', 6, 'C3308'), foot('b', 'cw', 3, 'C3310')])
  assert.throws(() => play(resolveTo(third, 'forcePlan'), 'force', 'axis', {
    assignments: [{ unit: 'a', target: 'C3310', close: 3 }],
  }), /adjacent/)
})

test('World §§14–15 roll simultaneous fire, default damage choices and refuse user-supplied losses and results', () => {
  let s = mapped([counter('a', 'axis', 'armor', 10, 'C3308'), counter('d', 'cw', 'armor', 10, 'C3309')])
  s = resolveTo(s, 'forcePlan')
  for (const [actor, key] of [['axis', 'a'], ['cw', 'd']] as const)
    s = play(s, 'force', actor, { assignments: [{ unit: key, target: 'C3309', anti: 5, close: 5 }] })
  s = resolveTo(s, 'antiArmor')
  assert.equal(s.world!.draws, 4)
  assert.deepEqual(s.fought, { axis: true, cw: true })
  assert.equal(s.units.a.toe, 10)
  assert.equal(s.units.d.toe, 10)
  assert.throws(() => play(s, 'armorLoss', 'cw', {
    target: 'C3309', losses: [{ unit: 'a', role: 'close', toe: 20 }],
  }))
  s = resolveTo(s, 'assault')
  assert.ok(s.units.a.toe + s.units.d.toe < 20)
  assert.throws(() => play(s, 'assault', 'axis', { target: 'C3309', edge: 2 }))
  assert.throws(() => play(s, 'assault', 'axis', { target: 'C3309', attacker: roll, defender: roll }))
  const selected = play(s, 'assault', 'axis', { target: 'C3309' })
  assert.deepEqual(resolveTo(s, 'release'), resolveTo(selected, 'release'))
  assert.equal(selected.world!.combatReports!.length, 3)
  assert.equal(selected.registers.combat.pending, null)
})

test('World §§13, 15.29, R-012 moving costs come from the map. An undefended assault can stand at a price', () => {
  const s = mapped([foot('a', 'axis', 10, 'C3308'), foot('b', 'cw', 10, 'C3309')])
  const r = play(resolveTo(s, 'retreat'), 'retreat', 'cw', { unit: 'b', path: ['C3310'] })
  assert.equal(r.units.b.cp, 2)
  assert.equal(r.units.b.hex, 'C3310')
  assert.deepEqual(r.registers.movement.vacated, ['C3309'])
  let n = play(resolveTo(s, 'forcePlan'), 'force', 'axis', {
    assignments: [{ unit: 'a', close: 10, target: 'C3309' }],
  })
  n = play(n, 'force', 'cw', { assignments: [], stand: ['C3309'] })
  n = resolveTo(n, 'release')
  assert.equal(n.units.b.toe, 7)
  assert.equal(n.units.b.hex, 'C3309')
  assert.equal(n.units.b.cohesion, -3)
  assert.equal(n.units.b.stock.ammo, 200)
  assert.deepEqual(n.fought, { axis: true, cw: false })
})

test('World §15.35 more difficult adjacent terrain reduces assault differential with unchanged dice', () => {
  function hit(at: string) {
    let s = mapped([foot('a', 'axis', 8, 'C3308'), foot('b', 'cw', 8, at)])
    s = play(resolveTo(s, 'forcePlan'), 'force', 'axis', { assignments: [{ unit: 'a', target: at, close: 8 }] })
    const r = resolveTo(s, 'release').world!.combatReports![0]
    assert.ok(r.action === 'assault' && r.result)
    return r.result.differential
  }
  assert.equal(hit('C3309') - hit('C3408'), 2)
})

function lastChance(...ids: string[]) {
  const s = fixture('setup', { scenario: 'last-chance', mode: 'full', turn: 102,
    world: { seed: 42, draws: 0, control: {} } })
  for (const key of ids) {
    const u = addCounter(s, key, key.startsWith('unit:cw:') ? 'C3309' : 'C3308')
    u.stock.ammo = 50
    u.stock.fuel = 30
  }
  s.phase = 'position'
  worldCombat.enter!(s)
  return s
}

test('World §§3.22, 11.35, 12.15 Italian mixed guns use eligible models and a single unarmored target', () => {
  const battery = 'unit:it:132nd-artillery-regt'
  const cw = 'unit:cw:3-hus'
  const s = resolveTo(lastChance(battery, cw), 'barragePlan')
  const target = { kind: 'armor', hex: 'C3309', number: 1 }
  const order = (toe: number, model?: string) => play(s, 'barragePlan', 'axis', {
    target, guns: [{ unit: battery, toe, ...(model ? { models: [{ model, toe }] } : {}) }],
  })
  assert.throws(() => order(4), /Battery strength/)
  assert.throws(() => order(1, 'weapon:it:heavy-90-53'), /specified gun/)
  assert.equal(order(3).registers.combat.barrages[0].raw, 27)
  assert.equal(order(2, 'weapon:it:105-28-gun').registers.combat.barrages[0].raw, 18)
  const mixed = lastChance(battery, cw)
  mixed.units.other = counter('other', 'cw', 'gun', 1, 'C3309')
  mixed.registers.combat.profiles.other = { ...mixed.registers.combat.profiles[cw], barrage: 1 }
  assert.deepEqual(barrageTargets(resolveTo(mixed, 'barragePlan'), 'cw'), [{ hex: 'C3308', kind: 'gun', count: 1 }])
})

test('World Italian O/A pp. 12–13 Tobruk emplacements keep their landward fire limit and combat CPA', () => {
  const unit = 'unit:it:2nd-tobruk-cd-arty-group'
  let s = lastChance(unit, 'unit:cw:3-hus')
  assert.equal(s.units[unit].cpa, 0)
  s = resolveTo(play(s, 'position', 'axis', { unit, position: 'back' }), 'barragePlan')
  const order = (toe: number) => play(s, 'barragePlan', 'axis', {
    target: { kind: 'armor', hex: 'C3309', number: 1 }, guns: [{ unit, toe }],
  })
  assert.throws(() => order(5), /Battery strength/)
  const shot = order(4)
  assert.equal(shot.registers.combat.barrages[0].raw, 32)
  assert.equal(shot.units[unit].cohesion, 0)
  assert.equal(shot.units[unit].cp, 5)
})

test('World §§8.53, 14.26, 15.83 mixed tank commitments, model-specific casualties and preflight are exact', () => {
  const unit = 'unit:de:i-5-pz-bn', enemy = 'unit:cw:3-hus'
  const s = resolveTo(lastChance(unit, enemy), 'forcePlan')
  const copy = structuredClone(s)
  checkDeclaredAssault(s, s.units[unit], 'C3309')
  assert.throws(() => checkDeclaredAssault(s, s.units[unit], 'C3310'))
  assert.deepEqual(s, copy)
  const target = 'C3309'
  const model = 'weapon:de:pz-iii-j-special'
  const offer = (close: number, count: number) => play(s, 'force', 'axis', {
    assignments: [{ unit, target, close, models: [{ model, close: count }] }],
  })
  assert.throws(() => offer(4, 3), /allocation does not match/)
  assert.throws(() => offer(5, 5), /insufficient points/)
  const issued = offer(4, 4)
  const v = play(issued, 'force', 'cw', { assignments: [{ unit: enemy, target, close: 7 }] })
  const beginning = resolveTo(v, 'assault')
  const fought = act(beginning, 'combat.assault', 'axis', {
    target, attacker: { ...roll, dice: [1, 1] }, defender: roll,
  })
  assert.equal(fought.registers.combat.pending!.attack.raw, 28)
  assert.equal(fought.registers.combat.pending!.defense.raw, 32)
  const outcome = resolveTo(fought, 'release')
  const after = counterBlocks(outcome, outcome.units[unit])
  assert.ok(outcome.units[unit].toe < 11)
  assert.equal(after.filter(p => p.model !== model).reduce((n, p) => n + p.points, 0), 7)
  assert.equal(outcome.units[unit].stock.ammo, 42)
})

test('World §§19.8, 63.48 an augmented bare HQ can fire its four separate anti-tank points', () => {
  const unit = 'unit:de:125-pzgren-regt-hq'
  const s = resolveTo(lastChance(unit, 'unit:cw:3-hus'), 'forcePlan')
  assert.equal(s.units[unit].toe, 0)
  const shoot = (guns: number) => play(s, 'force', 'axis', { assignments: [{ unit, target: 'C3309', guns }] })
  assert.throws(() => shoot(5), /unavailable/)
  const hit = resolveTo(shoot(4), 'antiArmor')
  assert.equal(hit.units[unit].stock.ammo, 38)
  assert.equal(hit.fought.axis, true)
  assert.equal(hit.world!.combatReports![0].action, 'antiArmor')
})

test('World §§32.21–22 short-range and fast defenders share two traces in sealed-plan order', () => {
  // Long Retreat GT103.3. The infantry can reach E2901 only. The armor
  // prefers that depot but can also use E2805. Firing its anti-armor guns
  // first must not consume the only point the infantry could have drawn.
  const infantry = foot('slow', 'cw', 3, 'E2801'), armor = counter('fast', 'cw', 'armor', 6, 'E2801')
  infantry.cpa = 8
  infantry.stock.ammo = armor.stock.ammo = 0
  let s = mapped([foot('attacker', 'axis', 6, 'E2701'), infantry, armor])
  s.mode = 'air'
  s.logistics = false
  for (const hex of ['E2901', 'E2805']) s.depots[hex] = {
    id: hex, hex, kind: 'regular', side: 'cw', stock: { fuel: 10, ammo: 1, water: 0, stores: 0 },
  }
  const target = 'E2801'
  s = resolveTo(s, 'forcePlan')
  s = play(s, 'force', 'axis', { assignments: [{ unit: 'attacker', target, close: 6 }] })
  s = play(s, 'force', 'cw', { assignments: [
    { unit: 'slow', target, close: 3 }, { unit: 'fast', target, anti: 2, close: 4 },
  ] })
  assert.equal(s.depots.E2901.stock.ammo, 1)
  const opening = resolveTo(s, 'antiArmor')
  assert.equal(opening.depots.E2901.stock.ammo, 0)
  assert.equal(opening.depots.E2805.stock.ammo, 0)
  assert.deepEqual(opening.registers.combat.debited, ['attacker', 'slow', 'fast'])
  assert.equal(resolveTo(opening, 'release').fought.cw, true)
})

test('World §§14–15 automatic defense retries guns, unsupported ratings and partial shares in strength order', () => {
  const target = 'C3309'
  let s = mapped([foot('a', 'axis', 6, 'C3308'), foot('weak', 'cw', 3, target),
    foot('strong', 'cw', 4, target), foot('restricted', 'cw', 2, target)])
  s = resolveTo(s, 'forcePlan')
  for (const u of Object.values(s.units)) if (u.side === 'cw') u.stock.ammo = 0
  s.depots.shared = { id: 'shared', hex: target, kind: 'dump', side: 'cw', stock: { fuel: 0, ammo: 6, water: 0, stores: 0 } }
  const p = s.registers.combat.profiles
  p.restricted.parenthesized = true
  p.weak.defense = 5
  p.strong.augmented = { antiArmor: 13, vulnerability: 2, protection: 1 }
  s.registers.forces.guns.strong = { model: 'weapon:cw:17-pounder', baseCpa: 10, quantity: 1 }
  s = play(s, 'force', 'axis', { assignments: [{ unit: 'a', target, close: 6 }] })
  worldCombat.auto!(s)
  const defense = s.registers.combat.forces.filter(f => f.side === 'cw')
  assert.deepEqual(defense.map(f => [f.unit, f.close, f.guns]), [['strong', 4, 0], ['weak', 2, 0]])
  assert.equal(s.depots.shared.stock.ammo, 6)
  assert.equal(resolveTo(s, 'release').depots.shared.stock.ammo, 0)
})

test('§§14, 32 successive defensive reservations agree with full validation of each prefix in both supply modes', () => {
  const target = 'C3309'
  const ids = ['ordered', 'first', 'second', 'third', 'fourth']
  for (const logistics of [false, true]) {
    const s = resolveTo(mapped(ids.map(id => foot(id, 'cw', 4, target))), 'forcePlan')
    s.mode = logistics ? 'full' : 'air'
    s.logistics = logistics
    for (const u of Object.values(s.units)) {
      u.stock.ammo = 0
      u.stacking = 0.5
    }
    s.depots.shared = { id: 'shared', hex: target, kind: logistics ? 'dump' : 'regular', side: 'cw',
      stock: { fuel: 0, ammo: logistics ? 7 : 2, water: 0, stores: 0 } }
    const before = structuredClone(s)
    const prefix = [{ unit: ids[0], target, close: 2 }]
    const reserve = reserveDefenders(s, 'cw', prefix, ids.map(unit => ({ unit })))
    for (const unit of ids.slice(1)) for (const close of [4, 2, 1]) {
      const f = { unit, target, close }
      const full = () => checkForce(s, 'cw', { assignments: [...prefix, f] })
      try { full() } catch {
        assert.throws(full, /insufficient accessible ammo/)
        assert.throws(() => reserve(f), /insufficient accessible ammo/)
        continue
      }
      reserve(f)
      prefix.push(f)
      break
    }
    assert.ok(prefix.length > 1 && prefix.length < ids.length)
    assert.deepEqual(s, before)
  }
})

test('World E-050 and R-177 dry German j and Italian t cannot initiate either mounted assault', () => {
  for (const unit of ['unit:de:i-104-schutzen-bn', 'unit:it:5th-bersaglieri-mitrg-bn']) {
    const s = resolveTo(lastChance(unit, 'unit:cw:3-hus'), 'forcePlan')
    const u = s.units[unit]
    const target = 'C3309'
    const action = (anti: number, close: number) =>
      play(s, 'force', 'axis', { assignments: [{ unit, target, anti, close }] })
    u.motorized = true
    u.stock.fuel = 0
    assert.throws(() => action(1, 0), /Fuel required/)
    assert.throws(() => action(0, 1), /Fuel required/)
    u.motorized = false
    assert.doesNotThrow(() => action(1, 0))
    assert.doesNotThrow(() => action(0, 1))
    u.motorized = true
    u.stock.fuel = 1
    assert.doesNotThrow(() => action(1, 0))
  }
})

test('World E-019 parenthesized engineers cannot defend alongside a gun-bearing HQ', () => {
  const unit = 'unit:de:200-pi-bn', hq = 'unit:de:125-pzgren-regt-hq'
  const initial = lastChance(unit, hq, 'unit:cw:3-hus')
  initial.phasing = 'cw'
  const s = resolveTo(initial, 'forcePlan')
  const defend = () => play(s, 'force', 'axis', { assignments: [{ unit, target: 'C3308', close: 1 }] })
  assert.throws(defend, /23.11/)
  s.units[hq].hex = 'C3307'
  assert.doesNotThrow(defend)
})

test('§§15.16, 15.84 forward gun losses reduce a split attack still to come', () => {
  let s = start(foot('a', 'axis', 8), battery('aGun', 'axis', 5),
    foot('b', 'cw', 10), foot('c', 'cw', 5, 'C'))
  for (const id of ['a', 'b', 'c']) s = position(s, id, rifle)
  s = position(s, 'aGun', { attack: 3, defense: 2, vulnerability: 9 })
  s = force(until(s, 'forcePlan'), 'axis', { unit: 'a', close: 8 },
    { unit: 'aGun', close: 1 }, { unit: 'aGun', close: 4, target: 'C' })
  s = force(s, 'cw', { unit: 'b', close: 10 }, { unit: 'c', close: 5, target: 'C' })
  s = act(until(s, 'assault'), 'combat.assault', 'axis', {
    ...quiet, attacker: { ...roll, dice: [1, 3], prisoners: 4 },
  })
  s = act(s, 'combat.resolve', 'referee', { attacker: ['aGun', 'a'] })
  const remaining = s.registers.combat.forces.find(f => f.unit === 'aGun' && f.target === 'C')!.close
  assert.ok(remaining < 4)
  assert.equal(remaining, s.units.aGun.toe)
  if (remaining) {
    s = act(s, 'combat.assault', 'axis', { ...quiet, target: 'C' })
    assert.equal(s.registers.combat.pending?.attack.raw, 3 * remaining)
  } else assert.deepEqual(s.registers.combat.assaultTargets, [])
})

test('§§12.46, 54.2 the casualties of a motorized battalion take their own carrying trucks', () => {
  let s = start(battery('how', 'axis', 8), foot('passengers', 'cw', 5))
  addTrucks(s, 'cw', 'unrelated', 'B', 'medium', 5)
  addTrucks(s, 'cw', 'carriers', 'B', 'light', 10)
  assignTrucks(s, 'cw', { trucks: ['carriers'], duty: 'infantry', target: 'passengers' })
  s = advance(position(position(s, 'how', gun), 'passengers', rifle))
  s = fire(s, 'axis', 'fire', 'passengers', 'how', 8)
  s = act(advance(s), 'combat.barrage', 'referee', { id: 'fire', dice: [6, 6], trucks: [1, 1] })
  s = advance(s)
  assert.equal(s.units.passengers.toe, 4)
  assert.equal(s.units.carriers.toe, 8)
  assert.equal(s.units.unrelated.toe, 5)
})

test('World §§11.25, 52.5 a replaceable assault order cannot consume idle water', () => {
  let s = mapped([counter('a', 'axis', 'armor', 6, 'C3308'), foot('d', 'cw', 6, 'C3309')])
  s.units.a.stock.water = 6
  s.registers.rations.units.a = { stores: null, weeksWithoutStores: 0, pastaMissing: false, pastaCap: false,
    originalCohesion: null, water: 'idle', stagesWithoutWater: 0, sgsuFuel: true }
  s = resolveTo(s, 'forcePlan')
  const planned = play(s, 'force', 'axis', { assignments: [{ unit: 'a', target: 'C3309', close: 6 }] })
  assert.equal(planned.units.a.stock.water, 6)
  assert.equal(planned.registers.rations.units.a.water, 'idle')
  const replaced = play(planned, 'force', 'axis', { assignments: [] })
  assert.equal(resolveTo(replaced, 'release').units.a.stock.water, 6)
  const sealed = resolveTo(planned, 'antiArmor')
  assert.equal(sealed.units.a.stock.water, 0)
  assert.equal(sealed.registers.rations.units.a.water, 'full')
})

test('§6.28 largest-unit morale averages inside each attached formation first', () => {
  const bg = counter('commandA', 'axis', 'hq', 1)
  const bg2 = counter('commandB', 'axis', 'hq', 1)
  bg.stacking = bg2.stacking = 3
  let s = start(bg, bg2, foot('a1', 'axis', 3), foot('a2', 'axis', 3), foot('b', 'axis', 3), foot('d', 'cw', 9))
  for (const key of ['a1', 'a2', 'b', 'd']) s = position(s, key, rifle)
  s.units.a1.morale = s.units.a2.morale = 3
  s.units.b.morale = -3
  s.registers.forces.attached = { a1: 'commandA', a2: 'commandA', b: 'commandB' }
  s = force(until(s, 'forcePlan'), 'axis', ...['a1', 'a2', 'b'].map(unit => ({ unit, close: 3 })))
  s = force(s, 'cw', { unit: 'd', close: 9 })
  s = act(until(s, 'assault'), 'combat.assault', 'axis', quiet)
  assert.equal(s.registers.combat.pending?.attack.morale, 0)
})

test('World E-050 uses the attached carriers’ fuel and foot CPA for a dry defense', () => {
  const unit = 'unit:de:i-104-schutzen-bn'
  const initial = lastChance(unit, 'unit:cw:3-hus')
  const host = initial.units[unit]
  const footCPA = host.cpa
  host.stock.fuel = 0
  addTrucks(initial, 'axis', 'carriers', host.hex, 'medium', host.toe)
  assignTrucks(initial, 'axis', { trucks: ['carriers'], duty: 'infantry', target: host.id })
  const attack = resolveTo(initial, 'forcePlan')
  const target = 'C3309'
  const order = () => play(attack, 'force', 'axis', { assignments: [{ unit, target, anti: 1 }] })
  assert.throws(order, /Fuel required/)
  attack.units.carriers.stock.fuel = 1
  assert.doesNotThrow(order)
  initial.phasing = 'cw'
  host.cp = footCPA
  let defense = resolveTo(initial, 'forcePlan')
  defense = play(defense, 'force', 'cw', { assignments: [{ unit: 'unit:cw:3-hus', target: 'C3308', anti: 2 }] })
  defense = resolveTo(defense, 'antiArmor')
  assert.equal(defense.units[unit].cohesion, -3)
  assert.equal(defense.units[unit].motorized, true)
  assert.ok(defense.units[unit].cpa > footCPA)
})

test('§15.82 and R-012 give the defender a choice after both selected and automatic assaults', () => {
  const s = mapped([foot('a', 'axis', 10, 'C3308'), foot('b', 'cw', 10, 'C3309')])
  let n = play(resolveTo(s, 'forcePlan'), 'force', 'axis', {
    assignments: [{ unit: 'a', close: 10, target: 'C3309' }],
  })
  n = play(n, 'force', 'cw', { assignments: [] })
  n = resolveTo(n, 'assault')
  const same = structuredClone(n)
  runAction(n, {actor:'axis',name:'combat.assault',data:{target:'C3309'}})
  runAction(same, {actor:'axis',name:'pass',data:{}})
  assert.deepEqual(n,same)
  assert.equal(nextPlayer(n),'cw')
  assert.deepEqual(interrupt(n),{kind:'fallback',actor:'cw'})
  assert.deepEqual(plays(n,'cw').map(x=>x.name),['combat.fallback'])
  assert.deepEqual(plays(n,'axis'),[])
  assert.deepEqual(observe(n,'cw').registers.combat.fallback,{target:'C3309',hexes:3})
  assert.equal(observe(n,'axis').registers.combat.fallback,null)
  const draws = n.world!.draws
  const decide = (path: string[]) => {
    const copy = structuredClone(n)
    runAction(copy, {actor:'cw',name:'combat.fallback',data:{path}})
    assert.equal(copy.world!.draws, draws)
    assert.equal(interrupt(copy),null)
    return copy.units.b
  }
  assert.throws(()=>decide(['C3308']))
  assert.throws(()=>decide(['C3324']))
  assert.throws(()=>decide(['C3310','C3311','C3312','C3313']))
  assert.throws(()=>runAction(structuredClone(n), {actor:'axis',name:'pass',data:{}}))
  assert.throws(()=>runAction(structuredClone(n), {actor:'cw',name:'combat.fallback',data:{layforce:'b'}}))
  assert.equal(decide([]).toe,7)
  assert.equal(decide(['C3310']).toe,8)
  assert.equal(decide(['C3310','C3311']).toe,9)
  const full = decide(['C3310','C3311','C3312'])
  assert.equal(full.hex,'C3312')
  assert.equal(full.toe,10)
  assert.equal(n.units.b.toe,10)
})
