import assert from 'node:assert/strict'
import { test } from 'node:test'
import { act, advance, fixture } from '../src/testing.ts'
import { transition, waitingFor } from '../src/engine.ts'
import { nextPlayer, runAction } from '../src/gameplay.ts'
import { Match, type Decision } from '../src/match.ts'
import { makeUnit } from '../src/units.ts'
import { emptyStock, type Game } from '../src/model.ts'
import { exposeDummy, freeSupply, knownUnit, patrolActor, recordLanding, rommelPenalty } from '../src/rules/recon.ts'
import { airSite } from '../src/rules/engineering.ts'
import { interceptWindow, recon as playPack, reconView } from '../src/play/recon.ts'
import { addCounter, counterBlocks } from '../src/setup/oa.ts'
import { neighbors } from '../src/world/map.ts'

const target = 'C1914'
const party = { unit: 'scouts', points: 2, distance: 4, clearPath: true }
function patrol() {
  const s = fixture('patrol')
  s.units.scouts = makeUnit('axis', { id: 'scouts', kind: 'recce', cpa: 45, hex: 'C1910', toe: 3, stock: { fuel: 6, ammo: 3 } })
  s.units.defender = makeUnit('cw', { id: 'defender', kind: 'infantry', cpa: 8, hex: target, toe: 5 })
  return s
}

function launch(s: Game, points = 2) {
  return act(s, 'recon.patrol', 'axis', { target, parties: [{ ...party, points }] })
}

test('§16.3 Patrol is an ordered exchange, debits the origin, and discloses no inventories', () => {
  let s = launch(patrol())
  assert.equal(patrolActor(s), 'cw')
  assert.equal(s.units.scouts.stock.fuel, 2)
  assert.equal(s.units.scouts.stock.ammo, 1)
  assert.equal(s.units.scouts.hex, 'C1910')
  assert.throws(() => advance(s), /16.3/)
  assert.throws(() => act(s, 'recon.observe', 'axis', { survival: 4, intel: 4 }))
  assert.throws(() => act(s, 'recon.contact', 'axis', {}))
  s = act(s, 'recon.contact', 'cw', {})
  assert.equal(patrolActor(s), 'axis')
  assert.throws(() => act(s, 'recon.observe', 'axis', { intel: 4 }), /16.32/)
  s = act(s, 'recon.observe', 'axis', { survival: 4, intel: 4 })
  assert.equal(s.registers.recon.patrol?.result.survivors, 2)
  assert.throws(() => act(s, 'recon.report', 'cw', { units: [{ unit: 'defender', estimate: 2 }] }), /16.51/)
  s = act(s, 'recon.report', 'cw', { units: [{ unit: 'defender', estimate: 3 }] })
  s = act(s, 'recon.objective', 'axis', { roll: 5 })
  assert.equal(s.units.defender.toe, 4)
  assert.equal(s.registers.recon.patrol, null)
  assert.equal(patrolActor(s), null)
  assert.deepEqual(s.registers.recon.lastPatrol, {
    target, patrolPoints: 2, survivors: 2, objectiveLoss: 'captured',
    contacts: [{ designation: 'defender', kind: 'infantry', motorized: false, toe: 3 }],
  })
  assert.equal(Object.values(s.registers.prisoners.parties)[0].hex, s.units.scouts.hex)
  assert.throws(() => launch(s, 1), /16.13/)
})

test('§§16.11–22 Errata, range, weather and the separate phasing-side and target prohibitions', () => {
  const s = patrol()
  s.units.scouts.kind = 'armor'
  for (const equipment of [undefined, 'MkVI', 'Stuart', 'L6']) {
    assert.throws(() => act(s, 'recon.patrol', 'axis', { target, parties: [{ ...party, equipment }] }))
  }
  s.units.scouts.italian = true
  assert.equal(act(s, 'recon.patrol', 'axis', { target, parties: [{ ...party, equipment: 'L6' }] }).phase, 'patrol')
  s.units.scouts.kind = 'recce'
  for (const changes of [{ distance: 3 }, { distance: 6 }, { clearPath: false }, { points: 3 }]) {
    assert.throws(() => act(s, 'recon.patrol', 'axis', { target, parties: [{ ...party, ...changes }] }))
  }
  s.units.scouts.cohesion = -8
  assert.throws(() => launch(s))
  s.units.scouts.cohesion = -7
  s.weather.C = 'sand'
  assert.throws(() => launch(s), /16.17/)
  s.weather.C = 'normal'
  s.fought.axis = true
  assert.throws(() => launch(s), /16.21/)
  s.fought.axis = false
  s.bombarded.push(target)
  assert.throws(() => launch(s), /16.21/)
  assert.equal(s.units.scouts.stock.ammo, 3)
})

test('§16.34 Wiped patrol still inflicts objective loss and cannot carry off prisoners', () => {
  let s = patrol()
  s.units.scouts.kind = 'infantry'
  s = act(launch(s), 'recon.contact', 'cw', {})
  assert.throws(() => act(s, 'recon.observe', 'axis', { survival: 6, intel: 6 }))
  s = act(s, 'recon.observe', 'axis', { survival: 6 })
  assert.equal(s.units.scouts.toe, 1)
  assert.equal(s.registers.recon.patrol?.step, 'objective')
  assert.equal(Object.values(s.registers.prisoners.parties)[0].points, 1)
  s = act(s, 'recon.objective', 'axis', { roll: 5 })
  assert.equal(s.registers.recon.lastPatrol?.objectiveLoss, 'killed')
  assert.equal(s.units.defender.toe, 4)
  assert.equal(Object.keys(s.registers.prisoners.parties).length, 1)
})

test('§16.32 No combat units skips survival, and truck loss precedes engineers and AA', () => {
  let s = patrol()
  s.units.defender.kind = 'engineer'
  s.units.supply = makeUnit('cw', { id: 'supply', kind: 'truck', toe: 1, cpa: 30, hex: target })
  s.units.flak = makeUnit('cw', { id: 'flak', kind: 'gun', toe: 1, cpa: 15, hex: target })
  s = act(launch(s, 1), 'recon.contact', 'cw', { flak: ['flak'] })
  assert.throws(() => act(s, 'recon.observe', 'axis', { survival: 4, intel: 1 }), /16.32/)
  s = act(s, 'recon.observe', 'axis', { intel: 1 })
  s = act(s, 'recon.objective', 'axis', { roll: 6 })
  assert.equal(s.units.supply.status, 'eliminated')
  assert.equal(s.units.defender.toe, 5)
  assert.equal(s.units.flak.toe, 1)
})

test('§16.4 Deception can name an actual tank formation, but disappears in assault', () => {
  let s = patrol()
  s.phase = 'construction'
  s.units.defender.stock.stores = 20
  const data = { formation: 'defender', includesItalians: false }
  s = act(s, 'recon.dummy', 'cw', data)
  assert.equal(s.units.defender.stock.stores, 10)
  assert.throws(() => act(s, 'recon.dummy', 'cw', data), /16.43/)
  s.phase = 'patrol'
  s = act(launch(s), 'recon.contact', 'cw', {})
  s = act(s, 'recon.observe', 'axis', { survival: 1, intel: 2 })
  s = act(s, 'recon.report', 'cw', { units: [], dummy: { designation: '7 RTR', estimate: 20 } })
  s = act(s, 'recon.objective', 'axis', { roll: 1 })
  assert.deepEqual(s.registers.recon.lastPatrol?.contacts, [
    { designation: '7 RTR', kind: 'armor', motorized: true, toe: 20 },
  ])
  s.units.defender.kind = 'armor'
  exposeDummy(s, target, false)
  assert.equal(s.registers.recon.dummies[target].side, 'cw')
  exposeDummy(s, target, true)
  assert.equal(s.registers.recon.dummies[target], undefined)
})

const key = 'LRDG-1'
const form = { from: 'source', veteran: true }
function raiders(logistics = false) {
  const s = fixture('reorganization', { turn: 58, phasing: 'cw', first: 'cw', mode: logistics ? 'full' : 'land' })
  s.units.source = makeUnit('cw', { id: 'source', kind: 'recce', cpa: 45, hex: 'C1913', toe: 3 })
  return act(s, 'recon.form', 'cw', form)
}
function raid(s: Game, objective: unknown) {
  return act({ ...s, phase: 'movement' }, 'recon.move', 'cw', {
    unit: key, path: s.units[key].hex === target ? [] : [{ to: target }], raid: objective, outsideMajorCity: true,
  })
}

test('§27.1–4 Spotting incurs a counter cooldown through the twelfth following stage', () => {
  let s = raiders()
  assert.equal(s.units.source.toe, 2)
  assert.equal(s.units[key].cpa, 50)
  assert.throws(() => act(s, 'recon.form', 'cw', form), /27.16/)
  s.phase = 'movement'
  const move = { unit: key, path: [{ to: target, enemyControl: true, spotting: 6 }] }
  s = act(s, 'recon.move', 'cw', move)
  assert.equal(s.units[key].status, 'eliminated')
  s.phase = 'reorganization'
  s.turn += 4
  assert.throws(() => act(s, 'recon.form', 'cw', form), /27.16/)
  s.stage = 2
  s = act(s, 'recon.form', 'cw', form)
  assert.equal(s.units[key].status, 'active')
  assert.equal(s.units.source.toe, 1)
})

test('§27.35, 27.52 Weekly draw and raid charge once, preserve rail and forbid repeat', () => {
  let s = raiders(true)
  const pipe = { kind: 'pipeline', pipePresent: true, roll: 4 }
  assert.throws(() => raid(s, pipe), /27.35/)
  s.depots.dump = { id: 'dump', side: 'cw', kind: 'dump', hex: s.units.source.hex, stock: { ...emptyStock(), ammo: 1, fuel: 2 } }
  s = act(s, 'recon.resupply', 'cw', { unit: key, provisions: true, water: 'oasis' })
  assert.deepEqual(s.depots.dump.stock, emptyStock())
  s = raid(s, pipe)
  assert.equal(s.units[key].cp, 7)
  assert.equal(s.registers.rations.broken[target], true)
  assert.equal(s.registers.recon.raiders[key].hidden, false)
  assert.throws(() => raid(s, pipe), /27.91/)
  s.units[key].cp = 49
  assert.throws(() => act(s, 'recon.move', 'cw', { unit: key, path: [{ to: 'C1915' }] }), /27.37/)
})

test('§27.55 Guard equality follows the chart, and failure destroys the raider', () => {
  const s = raiders()
  s.units.guard = makeUnit('axis', { id: 'guard', kind: 'infantry', toe: 4, cpa: 8, hex: target })
  s.depots.dump = { id: 'dump', side: 'axis', kind: 'regular', hex: target, stock: { ...emptyStock(), ammo: 20, fuel: 30 } }
  function attempt(strength: number) { return raid(s, { kind: 'dump', depot: 'dump', guards: { strength, dice: [4, 4] }, roll: 2 }) }
  const hit = attempt(8)
  assert.equal(hit.units[key].status, 'active')
  assert.equal(hit.depots.dump.stock.ammo, 18)
  assert.equal(hit.depots.dump.stock.fuel, 27)
  const failed = attempt(9)
  assert.equal(failed.units[key].status, 'eliminated')
  assert.equal(failed.depots.dump.stock.fuel, 30)
})

test('§27.59 Convoy interception uses the opposing truck window and separate entry and exit budgets', () => {
  let s = raiders(true)
  s.depots.base = { id: 'base', side: 'cw', kind: 'dump', hex: s.units[key].hex, stock: { ...emptyStock(), ammo: 1, fuel: 2 } }
  s = act(s, 'recon.resupply', 'cw', { unit: key, provisions: true })
  s.phase = 'trucks'
  s.phasing = 'axis'
  s.units.trucks = makeUnit('axis', { id: 'trucks', kind: 'truck', toe: 4, cpa: 30, hex: target, stock: { water: 10 } })
  const data = {
    unit: key, path: [{ to: target }], raid: { kind: 'convoy', truck: 'trucks', replacements: 'none', roll: 1 },
    outsideMajorCity: true, escape: [{ to: 'C1915' }],
  }
  assert.throws(() => act(s, 'recon.intercept', 'cw', { ...data, path: [{ to: target, terrain: 'mountain' }] }), /27.59/)
  s = act(s, 'recon.intercept', 'cw', data)
  assert.equal(s.units[key].cp, 9)
  assert.equal(s.units[key].hex, 'C1915')
  assert.equal(s.units.trucks.toe, 3)
  assert.equal(s.units.trucks.cp, 5)
})

test('§27.92 Rommel wound covers two future turns, capture is permanent, El Alamein excludes raids', () => {
  const s = raiders()
  s.rommel = 'present'
  const attempt = (a: number, b: number) => raid(s, { kind: 'rommel', dice: [a, b], rommelHere: true })
  const wounded = attempt(1, 1)
  assert.equal(wounded.units[key].cp, 12)
  assert.equal(rommelPenalty(wounded), false)
  for (const dt of [1, 2, 3]) assert.equal(rommelPenalty({ ...wounded, turn: s.turn + dt }), dt < 3)
  const captured = attempt(6, 6)
  assert.equal(captured.rommel, 'lost')
  assert.equal(rommelPenalty({ ...captured, turn: 100 }), true)
  s.scenario = 'last-chance'
  assert.throws(() => attempt(6, 6), /63.5/)
})

function airfield(s: Game) {
  s.phase = 'setup'
  s = act(s, 'air.base', 'axis', { id: 'airfield', hex: target, level: 4 })
  s = act(s, 'air.squadron', 'axis', { id: 'Jagd', base: 'airfield', kind: 'fighter', nation: 'german' })
  s = act(s, 'air.add', 'axis', { squadron: 'Jagd', kind: 'fighter', model: 'A', ids: ['a', 'b'], range: 16 })
  return act(s, 'air.add', 'axis', { squadron: 'Jagd', kind: 'fighter', model: 'B', ids: ['c', 'd'], range: 16 })
}

test('§27.53–54 Combined raid charges both attacks and hits the chosen grounded plane', () => {
  let s = airfield({ ...raiders(), mode: 'air', air: true })
  s = raid(s, { kind: 'air', field: 1, planes: 2, victims: ['a'] })
  assert.equal(s.units[key].cp, 12)
  assert.equal(airSite(s, target)?.level, 3)
  assert(!s.registers.air.planes.a || s.registers.air.planes.a.damage)
  assert.throws(() => raid(s, { kind: 'air', field: 1 }))
})

test('§§27.84–88 SAS raids by model, tracks monthly and intervening-stage limits and three-stage supply', () => {
  let s = airfield(fixture('setup', { turn: 58, phasing: 'cw', first: 'cw' }))
  s.units.sas = makeUnit('cw', { id: 'sas', kind: 'infantry', toe: 2, hex: target, cpa: 15, motorized: false })
  s = act(s, 'forces.profile', 'cw', { unit: 'sas', specialty: 'sas', veteran: true })
  s.phase = 'movement'
  recordLanding(s, s.units.sas)
  assert(freeSupply({ ...s, stage: 3 }, s.units.sas))
  assert(!freeSupply({ ...s, turn: 59 }, s.units.sas))
  const data = { unit: 'sas', roll: 6, victims: ['a', 'c'] }
  assert.throws(() => act(s, 'recon.sas', 'cw', { ...data, victims: ['a', 'b'] }), /27.54/)
  s = act(s, 'recon.sas', 'cw', data)
  assert.equal(s.units.sas.cp, 3)
  assert.throws(() => act({ ...s, turn: 60 }, 'recon.sas', 'cw', data), /27.87/)
  const next = act({ ...s, turn: 60, stage: 2 }, 'recon.sas', 'cw', { unit: 'sas', roll: 1 })
  assert.equal(next.units.sas.cp, 6)
})

test('§§16.13–14, 16.7 Three points can combine. All eighteen survivor/die cells select eligible contacts', () => {
  const s = patrol()
  s.units.support = makeUnit('axis', { id: 'support', kind: 'recce', cpa: 30, hex: 'C1915', toe: 2, stock: { fuel: 4, ammo: 2 } })
  for (const id of ['a', 'b', 'c', 'd', 'e', 'ignored']) s.units[id] = { ...s.units.defender, id }
  s.units.hq = { ...s.units.defender, id: 'hq', kind: 'hq' }
  s.units.aa = { ...s.units.defender, id: 'aa', kind: 'gun' }
  s.units.company = { ...s.units.defender, id: 'company', stacking: 0 }
  const matrix = [[0, 0, 1, 1, 2, 3], [0, 1, 1, 2, 3, 4], [1, 1, 2, 3, 4, 6]]
  for (const [i, row] of matrix.entries()) {
    const parties: unknown[] = [{ ...party, points: Math.min(i + 1, 2) }]
    if (i === 2) parties.push({ ...party, unit: 'support', points: 1, distance: 1 })
    const pending = act(s, 'recon.patrol', 'axis', { target, parties, ignore: ['ignored'] })
    const revealed = act(pending, 'recon.contact', 'cw', { flak: ['aa'] })
    for (const [j, n] of row.entries()) {
      const result = act(revealed, 'recon.observe', 'axis', { survival: 4, intel: j + 1 })
      assert.equal(result.registers.recon.patrol!.required, n)
      assert.deepEqual(waitingFor(result), [n ? 'cw' : 'axis'])
    }
    if (i !== 2) continue
    let next = act(revealed, 'recon.observe', 'axis', { survival: 4, intel: 6 })
    const names = ['defender', 'a', 'b', 'c', 'd', 'e']
    const report = (list: string[]) => act(next, 'recon.report', 'cw', { units: list.map(unit => ({ unit, estimate: 5 })) })
    for (const name of ['hq', 'ignored', 'aa', 'company', 'defender']) {
      assert.throws(() => report([...names.slice(0, 5), name]), /16.51/)
    }
    next = report(names)
    next = act(next, 'recon.objective', 'axis', { roll: 5, returnWith: 'support' })
    assert.deepEqual(waitingFor(next), ['cw'])
    assert.throws(() => act(next, 'recon.loss', 'cw', { unit: 'aa' }), /16.34/)
    next = act(next, 'recon.loss', 'cw', { unit: 'ignored' })
    assert.equal(next.units.ignored.toe, 4)
    assert.equal(Object.values(next.registers.prisoners.parties)[0].hex, 'C1915')
    assert.throws(() => act(next, 'recon.patrol', 'axis', { target, parties: [{ ...party, unit: 'support', points: 1 }] }), /16.13/)
  }
})

test('§32.25 Patrol supplies are waived in the land game. Detailed shortages roll back all charges', () => {
  const full = patrol()
  full.units.scouts.stock.fuel = 0
  assert.throws(() => launch(full), /fuel/)
  assert.equal(full.units.scouts.stock.ammo, 3)
  assert.deepEqual(full.registers.recon.sent, {})
  const land = fixture('patrol', { mode: 'land', units: full.units })
  const next = launch(land)
  assert.deepEqual(next.units.scouts.stock, land.units.scouts.stock)
})

test('§§27.1–2 DSA requires German armored recce. Jalo setup and both LRDG counters are finite', () => {
  const s = fixture('reorganization')
  s.units.source = makeUnit('axis', { id: 'source', kind: 'recce', toe: 3, cpa: 30, hex: target })
  assert.throws(() => act(s, 'recon.form', 'axis', form), /27.2/)
  const dsa = { ...form, armored: true }
  assert.throws(() => act(s, 'recon.form', 'axis', { ...dsa, slot: 2 }), /27.2/)
  s.units.source.italian = true
  assert.throws(() => act(s, 'recon.form', 'axis', dsa), /27.2/)
  s.units.source.italian = false
  const active = act(s, 'recon.form', 'axis', dsa)
  assert.equal(active.units.DSA.stacking, 0)
  assert.equal(active.units.source.toe, 2)
  const jalo = act(fixture('setup', { scenario: 'tobruk', turn: 26, stage: 3 }), 'recon.form', 'cw', {})
  assert.equal(jalo.units[key].hex, 'B0513')
  assert.throws(() => act(jalo, 'recon.form', 'cw', { slot: 2 }), /61.31/)
  assert.throws(() => act(fixture('setup'), 'recon.form', 'cw', {}))
  const two = act(raiders(), 'recon.form', 'cw', { ...form, slot: 2 })
  assert.equal(two.units['LRDG-2'].status, 'active')
  assert.equal(two.units.source.toe, 1)
  assert.throws(() => act(two, 'recon.form', 'cw', { ...form, slot: 3 }))
})

test('§§27.36, 27.44 An unsuccessful paid search opens a reaction. Re-entry cannot buy a second search', () => {
  let s = raiders()
  s.phase = 'movement'
  s.phasing = 'axis'
  s.units.source.hex = 'C1910'
  s.units.search = makeUnit('axis', { id: 'search', kind: 'recce', toe: 2, cpa: 40, hex: 'C1912', stock: { fuel: 2 } })
  s = act(s, 'movement.move', 'axis', { unit: 'search', path: [{ to: 'C1913' }] })
  const spot = { unit: 'search', raider: key, roll: 4, entered: true }
  s = act(s, 'recon.spot', 'axis', spot)
  assert.equal(s.units.search.cp, 3)
  assert.throws(() => act(s, 'recon.spot', 'axis', spot), /27.44/)
  s = transition(s, { type: 'react', actor: 'axis' })
  assert.throws(() => act(s, 'recon.react', 'cw', {
    unit: key, path: [{ to: target, enemyControl: true, spotting: 3 }],
  }), /8.55/)
  s = act(s, 'recon.react', 'cw', { unit: key, path: [{ to: target }] })
  assert.equal(s.registers.recon.raiders[key].hidden, true)
  assert.equal(s.units[key].hex, target)
  assert.equal(s.units[key].cp, 2)
  assert.throws(() => act(s, 'recon.react', 'cw', { unit: key, path: [{ to: 'C1915' }] }), /27.36/)
  assert.equal(advance(s).phase, 'movement')
})

test('§27.35 Dry raiders are eliminated only at the last stage. Water alone suffices when stationary', () => {
  const dry = raiders(true)
  assert.equal(advance({ ...dry, phase: 'stageEnd', stage: 2 }).units[key].status, 'active')
  const dead = advance({ ...dry, phase: 'stageEnd', stage: 3 })
  assert.equal(dead.units[key].status, 'eliminated')
  const s = act(dry, 'recon.resupply', 'cw', { unit: key, water: 'bir' })
  const next = advance({ ...s, phase: 'stageEnd', stage: 3 })
  assert.equal(next.units[key].status, 'active')
  assert.equal(next.registers.recon.raiders[key].water, false)
})

test('§27.88 Escorted SAS moves secretly at 30 CPA until home or loss of the escort', () => {
  let s = raiders()
  s.phase = 'setup'
  s.units.sas = makeUnit('cw', { id: 'sas', kind: 'infantry', toe: 2, cpa: 15, hex: s.units[key].hex, motorized: false })
  s = act(s, 'forces.profile', 'cw', { unit: 'sas', specialty: 'sas' })
  s.phase = 'movement'
  s = act(s, 'recon.escort', 'cw', { raider: key, sas: 'sas' })
  assert.equal(s.units.sas.cpa, 30)
  assert.throws(() => act(s, 'movement.move', 'cw', { unit: 'sas', path: [{ to: target }] }))
  const safe = act(s, 'recon.move', 'cw', { unit: key, path: [{ to: target }] })
  assert.equal(safe.units.sas.hex, target)
  assert.equal(safe.units.sas.cp, safe.units[key].cp)
  assert.equal(act(safe, 'recon.home', 'cw', { friendlyHome: true }).units.sas.cpa, 15)
  const spotted = act(s, 'recon.move', 'cw', { unit: key, path: [{ to: target, enemyControl: true, spotting: 6 }] })
  assert.equal(spotted.units.sas.hex, target)
  assert.equal(spotted.units.sas.status, 'active')
  assert.equal(spotted.units.sas.cpa, 15)
  assert.equal(spotted.registers.recon.escort, null)
})

test('§27.91 Convoy raids remove selected loads, apply replacement counterfire and cannot repeat', () => {
  let s = raiders(true)
  s.depots.source = { id: 'source', side: 'cw', hex: s.units[key].hex, kind: 'dump', stock: { ...emptyStock(), fuel: 2, ammo: 1 } }
  s = act(s, 'recon.resupply', 'cw', { unit: key, provisions: true })
  s.phase = 'distribution'
  s.units.line = makeUnit('axis', { id: 'line', kind: 'truck', toe: 4, cpa: 30, hex: target, stock: { water: 10 } })
  s.depots.cargo = { id: 'cargo', side: 'axis', hex: target, kind: 'dump', stock: { ...emptyStock(), fuel: 120, ammo: 8 } }
  for (const [resource, amount] of [['ammo', 8], ['fuel', 120]]) {
    s = act(s, 'transport.load', 'axis', { truck: 'line', depot: 'cargo', resource, amount })
  }
  const objective = { kind: 'convoy', truck: 'line', replacements: 'some' }
  const hit = raid(s, { ...objective, roll: 2, cargo: 'ammo' })
  assert.equal(hit.units.line.toe, 3)
  assert.deepEqual(hit.registers.transport.trucks.line.cargo, { ...emptyStock(), ammo: 4, fuel: 120 })
  assert.throws(() => raid(hit, { ...objective, roll: 3 }), /27.91/)
  assert.throws(() => raid(s, { ...objective, roll: 1, cargo: 'stores' }), /27.58/)
  assert.throws(() => raid(s, { ...objective, roll: 6 }), /27.91/)
  for (const [counterfire, expected] of [[4, 'active'], [5, 'eliminated']]) {
    const next = raid(s, { ...objective, roll: 6, counterfire })
    assert.equal(next.units[key].status, expected)
    assert.equal(next.units.line.toe, 4)
  }
  const lost = raid(s, { ...objective, replacements: 'all' })
  assert.equal(lost.units[key].status, 'eliminated')
  assert.equal(lost.units.line.toe, 4)
})

test('§§27.52–56 A guarded dummy still risks the raider, and known major-city coordinates override attestations', () => {
  const s = raiders()
  s.units.flak = makeUnit('axis', { id: 'flak', kind: 'gun', cpa: 20, hex: target, toe: 1 })
  s.depots.dummy = { id: 'dummy', kind: 'dummy', side: 'axis', hex: target, stock: emptyStock() }
  const objective = { kind: 'dump', depot: 'dummy', guards: { strength: 3, dice: [2, 2] } }
  assert.throws(() => raid(s, objective), /27.56/)
  const fired = raid(s, { ...objective, roll: 6 })
  assert.equal(fired.units[key].status, 'eliminated')
  assert.equal(fired.depots.dummy, undefined)
  assert.throws(() => raid(s, { kind: 'pipeline', pipePresent: true, roll: 4 }), /27.5/)
  const city = 'C4807'
  s.depots.dummy.hex = city
  s.units[key].hex = city
  s.phase = 'movement'
  assert.throws(() => act(s, 'recon.move', 'cw', {
    unit: key, path: [], raid: { kind: 'dump', depot: 'dummy' }, outsideMajorCity: true,
  }), /27.91/)
})

test('§§27.63–65 Raiding Rommel risks the last CP and observes the scenario attempt limit', () => {
  const s = raiders()
  s.rommel = 'present'
  const attempt = { kind: 'rommel', rommelHere: true, dice: [1, 2] }
  assert.equal(raid(s, attempt).units[key].status, 'active')
  s.units.HQ = makeUnit('axis', { id: 'HQ', kind: 'hq', toe: 1, hex: target, cpa: 30 })
  assert.equal(raid(s, attempt).units[key].status, 'eliminated')
  s.units[key].cp = 38
  const ended = raid(s, { ...attempt, dice: [5, 6], related: true })
  assert.equal(ended.units[key].status, 'eliminated')
  assert.equal(ended.rommel, 'lost')
  s.registers.recon.rommelRaids = 1
  assert.throws(() => raid({ ...s, scenario: 'crusader' }, attempt), /27.64/)
  s.registers.recon.rommelRaids = 4
  assert.throws(() => raid(s, attempt), /27.64/)
})

// Authoritative bot interface. Exercise the same commands as the play registry,
// applying them to a copy to preserve the match's transactional boundary.
function choose(s: Game, name: string, side: 'axis' | 'cw', data: unknown) {
  const next = structuredClone(s)
  const action = playPack.plays.find(p => p.name === 'recon.' + name)
  assert(action)
  action.run(next, side, data)
  return next
}
function mapped(phase: Game['phase'] = 'patrol', seed = 42, mode: Game['mode'] = 'land') {
  return fixture(phase, { turn: 58, mode, world: { seed, draws: 0, control: {} }, phasing: 'cw', first: 'cw' })
}

const lrdg = 'unit:cw:lrdg-1'
const patrolCommand = { target, parties: [{ unit: 'unit:cw:11-hus', points: 2 }] }
function scoutParties() {
  const s = mapped()
  addCounter(s, 'unit:cw:11-hus', 'C1910')
  addCounter(s, 'unit:de:3-aufkl-bn', target)
  return s
}

test('§§16.22, 16.5 Mapped patrol runs all checks and dice from choices alone, with private reports', () => {
  const start = scoutParties()
  const run = () => choose(start, 'patrol', 'cw', patrolCommand)
  const s = run()
  assert.deepEqual(s, run())
  assert.equal(s.world?.draws, 3)
  assert.equal(s.registers.recon.patrol, null)
  const report = reconView(s, 'cw').patrols[target]
  assert.equal(report.contacts.length, 1)
  assert.equal(report.contacts[0].designation, 'unit:de:3-aufkl-bn')
  assert.equal(report.objectiveLoss, 'killed')
  assert.equal(s.units['unit:de:3-aufkl-bn'].toe, start.units['unit:de:3-aufkl-bn'].toe - 1)
  assert.deepEqual(reconView(s, 'axis').patrols, {})
  assert(knownUnit(s, 'cw', 'unit:de:3-aufkl-bn'))
  s.units['unit:de:3-aufkl-bn'].hex = 'C1915'
  assert(!knownUnit(s, 'cw', 'unit:de:3-aufkl-bn'))
  report.contacts.length = 0
  assert.equal(reconView(s, 'cw').patrols[target].contacts.length, 1)
  for (const forged of [{ survival: 1 }, { roll: 6 }, { flak: [] }, { clearPath: true }, { contact: {} }])
    assert.throws(() => choose(start, 'patrol', 'cw', { ...patrolCommand, ...forged }))
  assert.throws(() => choose(start, 'patrol', 'cw', { target, parties: [party] }))
  assert.equal(start.world?.draws, 0)
  assert(!playPack.plays.some(p => /\.(observe|report|loss|objective|contact)$/.test(p.name)))
})

test('§§3.62, 20.42 A temporary replacement defender cannot expose the private lot ID', () => {
  const s = scoutParties()
  const id = 'rp-defense:weapon:de:secret-model'
  delete s.units['unit:de:3-aufkl-bn']
  s.units[id] = makeUnit('axis', { id, kind: 'infantry', toe: 3, hex: target, cpa: 10 })
  const result = choose(s, 'patrol', 'cw', { ...patrolCommand, ignore: [id] })
  const view = reconView(result, 'cw')
  assert.equal(view.patrols[target].contacts[0].designation, 'Replacements')
  assert.deepEqual(view.known, [])
  assert(!JSON.stringify(view).includes(id))
  const ignored = choose(s, 'patrol', 'cw', { ...patrolCommand, ignore: ['Replacements'] })
  assert.deepEqual(reconView(ignored, 'cw').patrols[target].contacts, [])
})

test('§§16.17, 16.22 The mapped path rejects storms, enemy rings and out-of-range targets', () => {
  const blocked = scoutParties()
  blocked.weather.C = 'rain'
  assert.throws(() => choose(blocked, 'patrol', 'cw', patrolCommand), /16.17/)
  blocked.weather.C = 'normal'
  for (const h of neighbors('C1910')) {
    blocked.units[h] = makeUnit('axis', { id: h, kind: 'infantry', toe: 4, hex: h, cpa: 10 })
  }
  assert.throws(() => choose(blocked, 'patrol', 'cw', patrolCommand), /16.22/)
  const distant = scoutParties()
  distant.units['unit:cw:11-hus'].hex = 'C1908'
  assert.throws(() => choose(distant, 'patrol', 'cw', patrolCommand), /16.22/)
})

test('§§16.4, 3.62 Deception is a legal choice, and its report does not identify the dummy', () => {
  const s = scoutParties()
  s.phase = 'construction'
  const claim = { formation: 'unit:de:3-aufkl-bn', designation: 'unit:de:tank-bn', strength: 10 }
  const built = choose(s, 'dummy', 'axis', claim)
  assert.equal(reconView(built, 'axis').dummies.length, 1)
  assert.equal(reconView(built, 'cw').dummies.length, 0)
  built.phase = 'patrol'
  const result = choose(built, 'patrol', 'cw', patrolCommand)
  assert.equal(result.registers.recon.dummies[target].identified, true)
  assert.deepEqual(reconView(result, 'cw').patrols[target].contacts, [
    { designation: claim.designation, kind: 'armor', motorized: true, toe: 10 },
  ])
  const skip = choose(built, 'patrol', 'cw', { ...patrolCommand, ignore: [claim.designation] })
  assert.equal(reconView(skip, 'cw').patrols[target].contacts[0].designation, claim.formation)
})

test('E-010 Only the selected light tank component is committed and lost', () => {
  const s = mapped('patrol', 4)
  const u = addCounter(s, 'unit:cw:6-rtr', 'C1910', { toe: [
    { weapon: 'weapon:cw:mark-vi-light', points: 1 }, { weapon: 'weapon:cw:stuart-m3', points: 1 },
    { weapon: 'weapon:cw:matilda-mk-ii', points: 5 },
  ] })
  addCounter(s, 'unit:de:3-aufkl-bn', target)
  const at = (equipment: string, points = 1) => ({ unit: u.id, points, equipment })
  assert.throws(() => choose(s, 'patrol', 'cw', { target, parties: [at('Stuart', 2)] }), /16.11/)
  assert.throws(() => choose(s, 'patrol', 'cw', { target, parties: [at('L6')] }), /16.11/)
  const lost = choose(s, 'patrol', 'cw', { target, parties: [at('MkVI'), at('Stuart')] })
  assert.equal(lost.units[u.id].toe, 5)
  assert.deepEqual(counterBlocks(lost, lost.units[u.id]).map(b => [b.model, b.points]), [['weapon:cw:matilda-mk-ii', 5]])
  assert.equal(lost.world?.draws, 2)
})

test('R-147–150 Authoritative formation requires a qualified unit and consumes exactly one counter point', () => {
  const s = mapped('reorganization')
  const source = addCounter(s, 'unit:cw:11-hus', 'C1913')
  const german = addCounter(s, 'unit:de:3-aufkl-bn', target)
  source.morale--
  assert.throws(() => choose(s, 'form', 'cw', { from: source.id }), /27.12/)
  source.morale++
  assert.throws(() => choose(s, 'form', 'cw', { from: source.id, veteran: true }))
  const formed = choose(s, 'form', 'cw', { from: source.id })
  assert.equal(formed.units[lrdg].hex, source.hex)
  assert.equal(formed.units[source.id].toe, source.toe - 1)
  const axis = choose(formed, 'form', 'axis', { from: german.id })
  assert.equal(axis.units['unit:de:dsa'].hex, german.hex)
  assert.equal(axis.units[german.id].toe, german.toe - 1)
  assert.equal(reconView(axis, 'cw').raiders.length, 1)
  assert.equal(reconView(axis, 'axis').raiders.length, 1)
})

test('§27.52 The mapped pipeline must exist, travel is connected, and seeded dice decide the result', () => {
  const s = mapped('setup', 7, 'logistics')
  addCounter(s, lrdg, 'C1913')
  s.phase = 'movement'
  const path = [{ to: target }]
  const order = { unit: lrdg, path, raid: { kind: 'pipeline' } }
  assert.throws(() => choose(s, 'move', 'cw', order), /27.52/)
  assert.throws(() => choose(s, 'move', 'cw', { ...order, path: [{ to: 'C1916' }] }), /8.13/)
  s.registers.rations.pipes[target] = 'C1915'
  for (const data of [
    { ...order, raid: { kind: 'pipeline', roll: 1 } },
    { ...order, outsideMajorCity: true },
    { ...order, path: [{ to: target, terrain: 'clear' }] },
    { ...order, path: [{ to: target, enemyControl: false }] },
  ]) assert.throws(() => choose(s, 'move', 'cw', data))
  const hit = choose(s, 'move', 'cw', order)
  assert.equal(hit.registers.rations.broken[target], true)
  assert.equal(hit.units[lrdg].cp, 7)
  assert.equal(hit.world?.draws, 1)
  assert.equal(reconView(hit, 'cw').lastRaid?.result, 'Pipeline cut')
  assert.equal(reconView(hit, 'axis').lastRaid, null)
})

test('§27.6 Rommel attacks use the registered station and seeded dice', () => {
  const s = mapped('setup', 7)
  addCounter(s, lrdg, 'C1913')
  s.phase = 'movement'
  s.rommel = 'present'
  s.registers.command.hex = 'C1915'
  const attack = { unit: lrdg, path: [{ to: target }], raid: { kind: 'rommel' } }
  assert.throws(() => choose(s, 'move', 'cw', attack), /27.62/)
  s.registers.command.hex = target
  const hit = choose(s, 'move', 'cw', attack)
  assert.equal(hit.world?.draws, 2)
  assert.equal(hit.units[lrdg].cp, 12)
  assert.equal(rommelPenalty({ ...hit, turn: 59 }), true)
  assert.equal(reconView(hit, 'cw').rommelAttempts, 1)
  assert.throws(() => choose(s, 'move', 'cw', { ...attack, raid: { kind: 'rommel', related: true } }))
})

test('§27.41 Enemy control comes from actual board strength and cannot be evaded by omitting the die', () => {
  const s = mapped('setup', 4)
  addCounter(s, lrdg, 'C1913')
  s.phase = 'movement'
  const data = { unit: lrdg, path: [target] }
  const safe = choose(s, 'move', 'cw', data)
  assert.equal(safe.world?.draws, 0)
  assert.equal(safe.registers.recon.raiders[lrdg].hidden, true)
  for (const name of ['3', '33', '165', '580']) addCounter(s, 'unit:de:' + name + '-aufkl-bn', 'C1915')
  const spotted = choose(s, 'move', 'cw', data)
  assert.equal(spotted.world?.draws, 1)
  assert.equal(spotted.units[lrdg].status, 'eliminated')
  assert.equal(reconView(spotted, 'cw').lastRaid?.result, 'Spotted')
  assert.equal(reconView(spotted, 'cw').raiders[0].wait, 13)
  s.rommel = 'present'
  s.registers.command.hex = target
  const stopped = choose(s, 'move', 'cw', { ...data, raid: { kind: 'rommel' } })
  assert.equal(stopped.world?.draws, 1)
  assert.equal(stopped.registers.recon.rommelRaids, 0)
  assert.equal(stopped.rommel, 'present')
  s.units[lrdg].cp = 48
  assert.throws(() => choose(s, 'move', 'cw', { ...data, path: [target, 'C1913'] }), /27.37/)
  assert.throws(() => choose(s, 'move', 'cw', { ...data, raid: { kind: 'rommel' } }), /27.37/)
  assert.equal(s.world?.draws, 0)
})

test('§27.41 A doomed approach cannot validate a bad route or reveal the first spotting die', () => {
  const path = ['C3120', 'C3219', 'C3319', 'C3418', 'C3518']
  for (const seed of [1, 2, 1979]) {
    const host = new Match({ scenario: 'graziani', mode: 'land', seed })
    const cw = host.port('cw')
    for (const phase of ['reorganization', 'movement']) {
      while (host.length < 100 && !(host.phase === phase && host.actor === 'cw'))
        host.submit({ actor: host.actor!, name: 'pass' })
      assert.equal(host.phase, phase)
      if (phase === 'reorganization')
        host.submit({ actor: 'cw', name: 'recon.form', data: { from: 'unit:cw:11-hus' } })
    }
    const before = host.hash
    const name = 'recon.move'
    const invalid: Decision['data'][] = [
      { unit: lrdg, path: [...path, 'bogus'] },
      { unit: lrdg, path, raid: { kind: 'rommel' } },
    ]
    for (const data of invalid) {
      assert(!cw.validate({ name, data }).ok)
      assert.throws(() => host.submit({ actor: 'cw', name, data }))
    }
    const data = { unit: lrdg, path }
    assert(cw.validate({ name, data }).ok)
    assert.equal(host.hash, before)
    host.submit({ actor: 'cw', name, data })
    assert.equal(host.log().actions.at(-1)!.dice.length, 1)
    if (seed === 1) {
      assert.deepEqual(host.log().actions.at(-1)!.dice, [6])
      assert.equal(host.snapshot().units[lrdg].status, 'eliminated')
    } else assert.equal(host.snapshot().units[lrdg].status, 'active')
  }
})

test('§27.59 The real turn controller gives a nearby raider one private convoy decision', () => {
  const s = mapped('setup', 7, 'logistics')
  s.scenario = 'crusader'
  addCounter(s, lrdg, 'C1913')
  s.phase = 'trucks'
  s.phasing = 'axis'
  const id = 'truck:axis:convoy:0:heavy:1'
  s.units[id] = makeUnit('axis', { id, kind: 'truck', toe: 4, cpa: 30, hex: 'C1918', stock: { water: 10 } })
  s.registers.transport.lastConvoy = { truck: id, replacements: 'none' }
  assert.equal(interceptWindow(s), null)
  s.units[id].hex = target
  assert.equal(nextPlayer(s), 'cw')
  assert.deepEqual(reconView(s, 'cw').intercept, { actor: 'cw', unit: lrdg, hex: target, path: [target] })
  assert.equal(reconView(s, 'axis').intercept, null)
  const pass = structuredClone(s)
  runAction(pass, { actor: 'cw', name: 'pass', data: {} })
  assert.equal(nextPlayer(pass), 'axis')
  assert.equal(pass.phase, 'trucks')
  assert.equal(pass.units[id].cp, 0)
  const attack = { actor: 'cw' as const, name: 'recon.intercept',
    data: { unit: lrdg, path: [target], raid: { kind: 'convoy' }, escape: ['C1915'] } }
  // A lethal defense cannot license an escape that exceeds the CP budget.
  const doomed = structuredClone(s)
  doomed.registers.transport.lastConvoy!.replacements = 'all'
  doomed.units[lrdg].cp = 43
  assert.throws(() => runAction(doomed, attack), /27.37/)
  assert.equal(doomed.world?.draws, 0)
  assert.throws(() => runAction(structuredClone(s), {
    ...attack, data: { ...attack.data, raid: { kind: 'convoy', truck: id, replacements: 'none' } },
  }))
  runAction(s, attack)
  assert.equal(nextPlayer(s), 'axis')
  assert.equal(s.phase, 'trucks')
  assert.equal(s.units[id].cp, 5)
  assert.equal(s.units[id].toe, 3)
  assert.equal(s.units[lrdg].cp, 9)
  assert.equal(interceptWindow(s), null)
  assert.throws(() => runAction(s, attack))
})

test('§§27.35, 52.13 The automatic issue draws a single finite well and only one week of supplies', () => {
  const s = mapped('reorganization', 4, 'logistics')
  const u = addCounter(s, lrdg, 'C1913')
  const h = u.hex
  const r = s.registers.recon.raiders[lrdg]
  s.registers.rations.wells[h] = { kind: 'bir', failed: false, depleted: false, poisoned: false, secretTo: null }
  s.depots.dump = { id: 'dump', side: 'cw', hex: h, kind: 'dump', stock: { ...emptyStock(), ammo: 10, fuel: 20 } }
  assert(!r.supplied)
  playPack.auto!(s)
  assert(r.supplied && r.water)
  assert.equal(s.registers.rations.wells[h].drawn, true)
  const state = structuredClone(s)
  playPack.auto!(s)
  assert.deepEqual(s, state)
  assert.equal(s.depots.dump.stock.ammo, 9)
  assert.equal(s.depots.dump.stock.fuel, 18)
})

test('§27.91 Guards, dummy status and aircraft victims are engine facts, including air raid ordering', () => {
  const s = mapped('setup', 7, 'air')
  addCounter(s, lrdg, 'C1913')
  const field = airfield(s)
  field.phase = 'movement'
  const data = { unit: lrdg, path: [target], raid: { kind: 'air', target: 'both' } }
  assert.throws(() => choose(field, 'move', 'cw', { ...data, raid: { ...data.raid, victims: ['a'] } }))
  assert.throws(() => choose(field, 'move', 'cw', { ...data, raid: { kind: 'dump', guards: { strength: 0 } } }))
  const result = choose(field, 'move', 'cw', data)
  assert.equal(result.world?.draws, 2)
  assert.equal(airSite(result, target)?.level, 3)
  assert.equal(result.units[lrdg].cp, 12)
  assert.equal(reconView(result, 'cw').lastRaid?.result, 'Airfield damaged and aircraft destroyed')
  const denied = structuredClone(field)
  addCounter(denied, 'unit:de:3-aufkl-bn', target)
  assert.throws(() => choose(denied, 'move', 'cw', data), /27.5/)
})

test('R-147 Jalo setup, one authentic mapped move, separate player views and exact replay', () => {
  const host = new Match({ scenario: 'tobruk', mode: 'land', seed: 42 })
  const cw = host.port('cw'), axis = host.port('axis')
  const initial = cw.view().units[lrdg]
  assert.equal(initial.hex, 'B0513')
  assert(axis.view().enemy.units.some(u => u.id === lrdg))
  for (let i = 0; i < 120 && !(host.phase === 'movement' && host.actor === 'cw'); i++) {
    host.submit({ actor: host.actor!, name: 'pass' })
  }
  assert.equal(host.phase, 'movement')
  assert.equal(host.actor, 'cw')
  const before = host.hash
  assert(!cw.validate({ name: 'recon.move', data: { unit: lrdg, path: ['B0515'] } }).ok)
  assert.equal(host.hash, before)
  host.submit({ actor: 'cw', name: 'recon.move', data: { unit: lrdg, path: ['B0514'] } })
  assert.equal(cw.view().units[lrdg].hex, 'B0514')
  assert.equal(cw.view().units[lrdg].cp, 4)
  assert(!axis.view().enemy.units.some(u => u.id === lrdg))
  assert.deepEqual(Match.replay(host.log()).snapshot(), host.snapshot())
})

test('E-027 A paid search by the actual entering counter interrupts movement and allows escape', () => {
  const s = mapped('setup', 8)
  s.scenario = 'crusader'
  const u = addCounter(s, lrdg, 'C1913')
  const v = addCounter(s, 'unit:de:3-aufkl-bn', 'C1912')
  v.stock.fuel = 4
  s.phase = 'movement'
  s.phasing = 'axis'
  const data = { unit: v.id, raider: u.id }
  assert.deepEqual(reconView(s, 'axis').spotting, [])
  runAction(s, { actor: 'axis', name: 'movement.move', data: { unit: v.id, path: ['C1913'] } })
  assert.deepEqual(reconView(s, 'axis').spotting, [data])
  assert.deepEqual(reconView(s, 'cw').spotting, [])
  const before = v.cp
  runAction(s, { actor: 'axis', name: 'recon.spot', data })
  assert.equal(v.cp, before + 1)
  assert.equal(s.phase, 'reaction')
  assert.equal(nextPlayer(s), 'cw')
  runAction(s, { actor: 'cw', name: 'recon.react', data: { unit: u.id, path: [target] } })
  assert.equal(u.hex, target)
  assert.equal(u.cp, 2)
  if ((s.phase as string) === 'reaction') runAction(s, { actor: 'cw', name: 'pass', data: {} })
  assert.equal(s.phase, 'movement')
  assert.equal(nextPlayer(s), 'axis')
  assert.deepEqual(reconView(s, 'axis').spotting, [])
})

test('§27.59 A convoy crossing raider range stops at the first reachable intermediate hex', () => {
  const s = mapped('setup', 8, 'logistics')
  s.scenario = 'crusader'
  addCounter(s, lrdg, 'C1913')
  s.phase = 'trucks'
  s.phasing = 'axis'
  const id = 'truck:axis:convoy:0:heavy:1'
  s.units[id] = makeUnit('axis', { id, kind: 'truck', hex: 'C1918', cpa: 30, toe: 4, stock: { fuel: 100, water: 20 } })
  const route = ['C1917', 'C1916', 'C1915', 'C1914', 'C1913', 'C1912', 'C1911', 'C1910']
  const march = (path: string[]) => {
    const next = structuredClone(s)
    runAction(next, { actor: 'axis', name: 'transport.move', data: { truck: id, path } })
    return next
  }
  const stopped = march(route)
  assert.equal(stopped.units[id].hex, 'C1915')
  assert.equal(nextPlayer(stopped), 'cw')
  assert.deepEqual(reconView(stopped, 'cw').intercept, {
    actor: 'cw', unit: lrdg, hex: 'C1915', path: ['C1914', 'C1915'],
  })
  assert.deepEqual(stopped, march(route.slice(0, 3)))
})

test('§27.59 A multi-group convoy stops together and every surviving component is charged once', () => {
  const s = mapped('setup', 8, 'logistics')
  s.scenario = 'crusader'
  addCounter(s, lrdg, 'C1913')
  s.phase = 'trucks'
  s.phasing = 'axis'
  const group = ['lead', 'second']
  for (const id of group) {
    s.units[id] = makeUnit('axis', { id, kind: 'truck', hex: 'C1918', cpa: 30, toe: 4, stock: { fuel: 100, water: 20 } })
  }
  runAction(s, { actor: 'axis', name: 'transport.move', data: {
    truck: 'lead', with: ['second'], path: ['C1917', 'C1916', 'C1915', 'C1914', 'C1913'],
  } })
  assert.equal(nextPlayer(s), 'cw')
  assert.deepEqual(s.registers.transport.lastConvoy?.group, group)
  const paid = group.map(k => s.units[k].cp)
  const option = reconView(s, 'cw').intercept!
  runAction(s, { actor: 'cw', name: 'recon.intercept', data: { unit: lrdg, path: option.path, raid: { kind: 'convoy' } } })
  assert.equal(nextPlayer(s), 'axis')
  for (const [i, id] of group.entries()) {
    assert.equal(s.units[id].hex, 'C1915')
    assert.equal(s.units[id].cp, paid[i] + 5)
    assert(s.registers.recon.raiders[lrdg].raids.includes('truck-' + id))
  }
})

test('§§27.82, 35.12, 35.27 A ground crew can flee the SAS and leave planes exposed to a raid', () => {
  const start = mapped('setup', 4, 'air')
  const sas = addCounter(start, 'unit:cw:sas', 'C1912')
  const s = airfield(start)
  s.phase = 'movement'
  const march = (to: string) => runAction(s, {
    actor: 'cw', name: 'movement.move', data: { unit: sas.id, path: [to] },
  })
  const pass = { actor: 'axis' as const, name: 'pass', data: {} }
  march('C1913')
  assert.equal(s.phase, 'reaction')
  const stay = structuredClone(s)
  runAction(stay, pass)
  assert.equal(stay.units.Jagd.status, 'eliminated')
  assert.equal(Object.keys(stay.registers.air.captured).length, 4)
  runAction(s, { actor: 'axis', name: 'movement.react', data: { unit: 'Jagd', path: ['C1915'] } })
  runAction(s, pass)
  march(target)
  runAction(s, pass)
  assert.equal(Object.keys(s.registers.air.planes).length, 4)
  runAction(s, { actor: 'cw', name: 'recon.sas', data: { unit: sas.id } })
  assert.equal(s.registers.air.bases.airfield.side, 'axis')
  assert.equal(Object.keys(s.registers.air.planes).length, 2)
  assert.equal(Object.keys(s.registers.air.captured).length, 0)
})

test('E-028 Public SAS command derives aircraft losses and verifies the return hex for its escort', () => {
  const start = mapped('setup', 4, 'air')
  addCounter(start, lrdg, target)
  const sas = addCounter(start, 'unit:cw:sas', target)
  let s = airfield(start)
  s.phase = 'movement'
  assert.throws(() => choose(s, 'sas', 'cw', { unit: sas.id, roll: 6 }))
  s = choose(s, 'sas', 'cw', { unit: sas.id })
  assert.equal(s.world?.draws, 1)
  assert.equal(reconView(s, 'cw').lastRaid?.result, '2 aircraft destroyed')
  assert.equal(s.units[sas.id].cp, 3)
  assert.throws(() => choose(s, 'sas', 'cw', { unit: sas.id }), /27.87/)
  s = choose(s, 'escort', 'cw', { sas: sas.id, raider: lrdg })
  assert.equal(s.units[sas.id].cpa, 30)
  assert.throws(() => choose(s, 'home', 'cw', { friendlyHome: true }))
  assert.throws(() => choose(s, 'home', 'cw', {}), /27.88/)
  s.world!.control.C1915 = 'cw'
  s = choose(s, 'move', 'cw', { unit: lrdg, path: ['C1915'] })
  assert.equal(s.units[sas.id].hex, 'C1915')
  s = choose(s, 'home', 'cw', {})
  assert.equal(s.units[sas.id].cpa, sas.cpa)
  assert.equal(s.registers.recon.escort, null)
})
