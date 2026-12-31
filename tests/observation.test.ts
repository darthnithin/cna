import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyStock, modes, scenarios, sides, type Game, type Side, type UnitKind } from '../src/model.ts'
import { observe, type Observation, type ViewRegister } from '../src/observation.ts'
import { createMatch, replay, type Match } from '../src/match.ts'
import { playBots } from '../src/bots.ts'
import { act, fixture } from '../src/testing.ts'
import { makeUnit } from '../src/units.ts'
import { travelLot } from '../src/rules/breakdown.ts'
import { ensureSite } from '../src/rules/engineering.ts'
import { receiveRepaired } from '../src/rules/forces.ts'
import { identify } from '../src/rules/recon.ts'
import { addCounter } from '../src/setup/oa.ts'
import { forces } from '../src/play/forces.ts'

function board(phase: Game['phase'] = 'movement') {
  return fixture(phase, { mode: 'full', world: { seed: 1937539214, draws: 751, control: { C1010: 'cw' } } })
}
function put(s: Game, id: string, side: Side, kind: UnitKind = 'infantry', hex = 'C1010') {
  return s.units[id] = makeUnit(side, { id, hex, kind, toe: 4, cpa: 15, stock: { ammo: 4 } })
}

test('Observations are JSON values, reproducible, unprivileged, detached and read-only on the game', () => {
  const s = board()
  const u = addCounter(s, 'unit:cw:3-hus', 'C1010')
  u.toe -= 1
  const before = structuredClone(s)
  const v = observe(s, 'cw')
  assert.deepEqual(s, before)
  assert.deepEqual(v, JSON.parse(JSON.stringify(v)))
  assert.deepEqual(observe(s, 'cw'), v)
  assert.equal(v.registers.oa[u.id].holdings.reduce((n, item) => n + item.points, 0), u.toe)
  assert.equal(v.registers.forces.profiles[u.id].unit, u.id)
  assert.ok(v.registers.combat.profiles[u.id])
  assert.doesNotMatch(JSON.stringify(v), /1937539214|"world"|"draws"|"seed"/)
  v.units[u.id].stock.fuel = 333
  v.registers.oa[u.id].holdings[0].points++
  v.control.C1010 = 'axis'
  v.registers.forces.profiles[u.id].unit = 'false'
  v.weather.C = 'rain'
  assert.deepEqual(s, before)
  assert.throws(() => observe(s, 'referee' as Side), /side/)
  assert.throws(() => observe(fixture('setup'), 'cw'), /deployed/)
})

test('ledger selections only narrow an ordinary detached player view, in grant order', () => {
  const game = createMatch({ scenario: 'last-chance', mode: 'full' })
  for (const side of sides) {
    const port = game.port(side), full = port.view()
    const original: ReturnType<typeof port.view> = full
    const complete: Observation = original
    const keys: ViewRegister[] = ['movement']
    const dynamic = port.view(keys)
    assert.deepEqual(dynamic.registers.movement, complete.registers.movement)
    // @ts-expect-error A dynamic selection cannot promise the complete set.
    const partial: Observation = dynamic
    assert.equal(partial.registers.forces, undefined)
    const subset = port.view(['movement', 'forces', 'movement'])
    const { forces, movement } = full.registers
    assert.equal(JSON.stringify(subset), JSON.stringify({ ...full, registers: { forces, movement } }))
    assert.deepEqual(port.view([]), { ...full, registers: {} })
    assert.deepEqual(port.view(['world', 'seed', 'draws', '__proto__'] as never[]).registers, {})
    for (const name of Object.keys(full.registers) as (keyof typeof full.registers)[])
      assert.deepEqual(port.view([name]).registers, { [name]: full.registers[name] })
    Object.values(subset.units)[0].stock.fuel++
    subset.registers.forces.attached.fake = 'fake'
    assert.deepEqual(port.view(), full)
  }
})

test('§§3.62, 4.25, 19.41, E-028. Attached counters and hidden raiders stay off the other map', () => {
  const s = board()
  const parent = put(s, 'hq', 'cw', 'hq')
  put(s, 'hidden-infantry', 'cw')
  put(s, 'hidden-sas', 'cw')
  put(s, 'hidden-raider', 'cw', 'raider')
  put(s, 'hidden-guard', 'cw')
  put(s, 'hidden-shipper', 'cw', 'truck')
  put(s, 'hidden-west', 'cw', 'armor', 'Tripoli')
  put(s, 'hidden-casualty', 'cw').status = 'eliminated'
  s.registers.forces.attached['hidden-infantry'] = parent.id
  s.registers.recon.raiders['hidden-raider'] = {
    hidden: true, supplied: true, water: true, raids: [], reaction: false, replaceAt: 0,
  }
  s.registers.recon.escort = { raider: 'hidden-raider', sas: 'hidden-sas', cpa: 10 }
  s.registers.prisoners.guards['hidden-guard'] = { origin: 'hidden-infantry' }
  s.registers.transport.trucks['hidden-shipper'] = {
    type: 'heavy', origin: 'cw', duty: 'cargo', host: 'hq', moved: 0,
    cargo: { ...emptyStock(), stores: 4461 }, remaining: {}, handledInBox: false,
  }
  const v = observe(s, 'axis')
  assert.deepEqual(v.enemy.units, [{ id: 'hq', hex: 'C1010', side: 'cw', kind: 'hq', stacking: 1 }])
  assert.deepEqual(v.enemy.guards, ['C1010'])
  assert.deepEqual(v.enemy.convoys, [])
  assert.doesNotMatch(JSON.stringify(v), /hidden-|4461/)
  parent.toe = 1
  parent.pinned = true
  parent.reserve = 1
  parent.cohesion = -15
  parent.stock.ammo = 0
  s.registers.recon.raiders['hidden-raider'].water = false
  s.world!.seed++
  assert.deepEqual(observe(s, 'axis'), v)
  delete s.registers.forces.attached['hidden-infantry']
  assert.deepEqual(observe(s, 'axis').enemy.units.map(x => x.id), ['hq', 'hidden-infantry'])
  assert.equal(observe(s, 'cw').registers.transport.trucks['hidden-shipper'].cargo.stores, 4461)
})

test('§§3.62, 26.23, 52.14–16, 54.12. Deception and undiscovered well conditions leave no observable difference', () => {
  const s = board('construction')
  const cell = ensureSite(s, 'C1010')
  cell.mine = { side: 'axis', dummy: true, revealed: false }
  s.depots.secret = { id: 'secret', side: 'axis', hex: 'C1010', kind: 'dummy', stock: emptyStock() }
  s.registers.rations.wells.C1011 = { kind: 'bir', depleted: true, poisoned: false, secretTo: 'axis', failed: false }
  s.registers.engineering.projects.secret = {
    id: 'secret', side: 'axis', task: 'mine', crew: [], sites: ['C1011'], state: 'working', completed: 0, required: 2,
  }
  const own = observe(s, 'axis')
  assert.equal(own.registers.rations.wells.C1011.depleted, true)
  assert.equal(own.depots.secret.kind, 'dummy')
  const v = observe(s, 'cw')
  assert.deepEqual(v.enemy.depots, ['C1010'])
  assert.deepEqual(v.registers.engineering.sites.C1010.mine, { side: 'axis', revealed: false })
  assert.doesNotMatch(JSON.stringify(v), /secret/)
  cell.mine.dummy = false
  s.depots.secret.kind = 'dump'
  s.depots.secret.stock.fuel = 1289
  s.registers.rations.wells.C1011.poisoned = true
  s.registers.engineering.projects.secret.task = 'fort'
  ensureSite(s, 'C1011')
  assert.deepEqual(observe(s, 'cw'), v)
  cell.mine.revealed = true
  s.registers.rations.wells.C1011.secretTo = null
  const after = observe(s, 'cw')
  assert.deepEqual(after.registers.engineering.sites.C1010.mine, { side: 'axis', dummy: false, revealed: true })
  assert.equal(after.registers.rations.wells.C1011.poisoned, true)
})

test('§3.62. Enemy vehicle counters show marker locations without amounts or models', () => {
  const s = board()
  put(s, 'classified-vehicle-1', 'axis', 'truck')
  put(s, 'classified-vehicle-2', 'axis', 'truck')
  put(s, 'classified-abandoned', 'axis', 'truck', 'C1011').status = 'eliminated'
  s.registers.transport.abandoned['classified-abandoned'] = 2771
  for (const destroyed of [true, false]) {
    const id = 'classified-marker-' + Number(destroyed)
    s.registers.breakdown.markers[id] = {
      id, side: 'axis', hex: 'C1010', points: 2771, fuel: 1270, model: 'classified-model', kind: 'tank',
      origin: 'german', destroyed, held: false, towed: false,
    }
  }
  const v = observe(s, 'cw')
  assert.deepEqual(v.enemy.convoys, ['C1010'])
  assert.deepEqual(v.enemy.abandoned, ['C1011'])
  assert.deepEqual(v.enemy.breakdowns, ['C1010'])
  assert.deepEqual(v.enemy.destroyedTanks, ['C1010'])
  assert.doesNotMatch(JSON.stringify(v), /classified|2771|1270/)
  assert.equal(Object.keys(observe(s, 'axis').registers.breakdown.markers).length, 2)
})

test('R-143, R-182, R-188. A blind fire order retains its gun but hides the target mapping and resulting losses', () => {
  let s = board('position')
  put(s, 'battery', 'axis', 'gun', 'C1011')
  put(s, 'formation', 'cw', 'hq')
  put(s, 'classified-infantry', 'cw')
  s.registers.forces.attached['classified-infantry'] = 'formation'
  s.registers.recon.dummies.C1010 = { side: 'cw', claim: { designation: 'classified-dummy', estimate: 3 } }
  s = act(s, 'combat.position', 'axis', { unit: 'battery', ratings: { barrage: 10, vulnerability: 4 } })
  s = act(s, 'combat.position', 'cw', { unit: 'classified-infantry', ratings: { defense: 4 } })
  s.phase = 'barragePlan'
  const before = observe(s, 'cw')
  const base = structuredClone(s)
  const targets = observe(s, 'axis').registers.combat.barrageTargets
  assert.deepEqual(s, base)
  assert.deepEqual(targets, [{ hex: 'C1010', kind: 'infantry', count: 1 }, { hex: 'C1010', kind: 'armor', count: 1 }])
  s = act(s, 'combat.barragePlan', 'axis', {
    id: 'classified-order', target: { unit: 'classified-infantry' }, guns: [{ unit: 'battery', toe: 1 }],
  })
  assert.deepEqual(observe(s, 'cw'), before)
  s.world!.combatReports = [{ action: 'barrage', side: 'axis', hex: 'C1010', dice: [6, 6], actual: 1, pinned: true, loss: 2 }]
  s.registers.combat.barrages[0].result = { trucks: 3, truckOrder: ['classified-truck'], pin: true, loss: 2 }
  const v = observe(s, 'axis')
  assert.equal(v.registers.combat.barrages[0].guns[0].unit, 'battery')
  assert.deepEqual(v.registers.combat.reports, s.world!.combatReports)
  assert.doesNotMatch(JSON.stringify(v), /classified|truckOrder/)
})

test('R-144. Detection announces the lane and attack result without disclosing the convoy manifest or sinkings', () => {
  const s = board('convoyBattle')
  s.registers.shipping.convoys.push({
    turn: s.turn, lane: 4, tons: 5414, sailed: true, report: null, dice: 34, strike: 20,
    loads: [{ lane: 4, stage: 1, fuel: 1211, ammo: 27, stores: 99, regular: 0, depots: 0,
      replacements: ['classified-cargo'], losses: { 'classified-cargo': 20 } }],
  })
  assert.deepEqual(observe(s, 'cw').registers.shipping.convoys, [])
  s.registers.shipping.convoys[0].report = { size: 'medium' }
  assert.deepEqual(observe(s, 'cw').registers.shipping.convoys, [
    { lane: 4, turn: s.turn, report: { size: 'medium' }, dice: 34, strike: 20 },
  ])
  assert.doesNotMatch(JSON.stringify(observe(s, 'cw')), /classified-cargo|5414|1211/)
  assert.deepEqual(observe(s, 'axis').registers.shipping.convoys, s.registers.shipping.convoys)
})

test('R-145. The captor sees the detained party, escapees control their own strength, both retain the handover count', () => {
  const s = board('trucks')
  const group: Game['registers']['prisoners']['parties'][string] = {
    id: 'party', hex: 'C1010', state: 'held', side: 'cw', origin: 'hidden-original', points: 37,
    watered: true, moved: false, italian: false, freshEscape: false, cp: 0, present: ['secret-bystander'],
  }
  s.registers.prisoners.parties[group.id] = group
  s.registers.prisoners.camps.C1010 = 'axis'
  assert.deepEqual(observe(s, 'cw').registers.prisoners.parties, {})
  assert.deepEqual(observe(s, 'cw').enemy.prisoners, ['C1010'])
  const held = observe(s, 'axis').registers.prisoners.parties[group.id]
  assert.equal(held.points, 37)
  assert.doesNotMatch(JSON.stringify(held), /hidden-original|secret-bystander|freshEscape/)
  group.state = 'escaped'
  group.points = 31
  s.world!.prisonerTransfers = [{ turn: s.turn, stage: s.stage, hex: group.hex, side: group.side, kind: 'escape', points: 37 }]
  const axis = observe(s, 'axis').registers.prisoners
  const cw = observe(s, 'cw').registers.prisoners
  assert.equal(cw.parties[group.id].points, 31)
  assert.deepEqual(axis.parties, {})
  assert.deepEqual(observe(s, 'axis').enemy.prisoners, ['C1010'])
  assert.deepEqual(axis.transfers, cw.transfers)
  assert.equal(axis.transfers[0].points, 37)
})

test('§§3.62, 40.27, 40.33. Flights and pilots are private before deployment, hidden scrambles stay private', () => {
  let s = board('setup')
  s = act(s, 'air.base', 'cw', { id: 'base', hex: 'C1010' })
  s = act(s, 'air.squadron', 'cw', { id: 'squad', base: 'base', nation: 'cw', kind: 'fighter' })
  s = act(s, 'air.add', 'cw', {
    ids: ['private1', 'private2'], squadron: 'squad', kind: 'fighter', model: 'Hurricane',
    tacAir: 6, range: 40, maneuver: 30, capabilities: ['capO', 'capD', 'strafing', 'scramble'],
  })
  s.phase = 'airAssignment'
  const before = observe(s, 'axis')
  s = act(s, 'air.assign', 'cw', { id: 'private-mission', planes: ['private1', 'private2'], mission: 'capD', target: 'C1013', distance: 5 })
  s.world!.airRoutes = { 'private-mission': ['C1010', 'C1011', 'C1012', 'C1013'] }
  s.world!.aircombat = {
    patrol: { 'private-mission': { engage: true, pursue: false, focus: false } },
    targets: { 'private-mission': 'private-aim' }, intercept: { 'private-mission': 'C1012' },
    drop: { private1: ['tanks'] }, battery: {}, estimates: {}, neutralized: {},
    reports: { cw: [{ kind: 'recon', at: 'C1011', rolls: [4], result: 2 }], axis: [] },
  }
  s.registers.aircombat.recon.push({ side: 'cw', target: 'C1011', reveals: [{ kind: 'armor', toe: 3 }] })
  assert.deepEqual(observe(s, 'axis'), before)
  const own = observe(s, 'cw').registers
  assert.deepEqual(own.air.routes, s.world!.airRoutes)
  assert.deepEqual(own.aircombat.patrol, s.world!.aircombat.patrol)
  assert.deepEqual(own.aircombat.targets, s.world!.aircombat.targets)
  assert.deepEqual(own.aircombat.drop, s.world!.aircombat.drop)
  assert.deepEqual(own.aircombat.reports, s.world!.aircombat.reports.cw)
  assert.deepEqual(own.aircombat.recon, s.registers.aircombat.recon)
  s.phase = 'airDeployment'
  for (const p of Object.values(s.registers.air.planes)) p.flight!.status = 'flying'
  const deployed = observe(s, 'axis')
  assert.deepEqual(deployed.registers.air.enemyFlights, [{ target: 'C1013', night: false, classes: ['fighter'], raids: [] }])
  assert.doesNotMatch(JSON.stringify(deployed), /Hurricane|private/)
  s.registers.air.planes.private2.flight!.mission = 'scramble'
  s.registers.air.planes.private2.flight!.target = 'C1012'
  assert.deepEqual(observe(s, 'axis'), deployed)
  s.phase = 'airCombat'
  s.registers.air.planes.private1.flight!.mission = 'strafing'
  assert.deepEqual(observe(s, 'axis').registers.air.enemyFlights, [
    { target: 'C1012', night: false, classes: ['fighter'], raids: [] },
    { target: 'C1013', night: false, classes: [], raids: ['strafing'] },
  ])
  put(s, 'support', 'axis', 'sgsu', 'C1013')
  const groups = observe(s, 'axis').registers.air.enemyFlights
  assert.deepEqual(groups[1], { target: 'C1013', night: false, classes: ['fighter'], raids: [] })
  s.world!.deployedClasses = [
    { side: 'cw', target: 'C1012', night: false, kind: 'fighter', strike: null },
    { side: 'cw', target: 'C1013', night: false, kind: 'fighter', strike: 'strafing' },
  ]
  s.phase = 'flak'
  s.registers.air.planes.private1.flight = null
  assert.deepEqual(observe(s, 'axis').registers.air.enemyFlights, groups)
})

test('§§3.61, 26.23, 52.16. Public mine order and own water attempts do not reveal hidden conditions', () => {
  const s = board('construction')
  put(s, 'engineer', 'cw', 'engineer')
  put(s, 'crew', 'axis', 'engineer')
  s.registers.engineering.clearers = { engineer: 'C1010', crew: 'C1011' }
  ensureSite(s, 'C1011').mine = { side: 'axis', dummy: false, revealed: false }
  ensureSite(s, 'C1010').mine = { side: 'axis', dummy: true, revealed: false }
  const w = s.registers.rations.wells
  w.C1010 = { kind: 'bir', depleted: false, poisoned: false, secretTo: null, failed: false, drawn: true, drawnBy: 'cw' }
  w.C1011 = { kind: 'bir', depleted: false, poisoned: false, secretTo: null, failed: true, failedBy: 'axis' }
  const before = observe(s, 'cw')
  assert.deepEqual(before.registers.engineering.clearers, { engineer: 'C1010' })
  assert.deepEqual(before.registers.rations.wells, {
    C1010: { kind: 'bir', depleted: false, poisoned: false, drawn: true, failed: false, sweetener: null },
  })
  w.C1010.secretTo = 'axis'
  w.C1010.poisoned = true
  const works = s.registers.engineering
  works.sites.C1011.mine!.dummy = true
  works.sites.C1010.mine!.dummy = false
  works.sites = Object.fromEntries(Object.entries(works.sites).reverse())
  assert.equal(JSON.stringify(observe(s, 'cw')), JSON.stringify(before))
  const other = observe(s, 'axis')
  assert.equal(other.registers.rations.wells.C1010.drawn, false)
  assert.equal(other.registers.rations.wells.C1010.poisoned, true)
  assert.equal(other.registers.rations.wells.C1011.failed, true)
})

test('§10.16. Contact reports identify ZOC origins at friendly units without combat values or trigger details', () => {
  let s = board('position')
  put(s, 'mover', 'axis', 'infantry', 'B4910')
  for (const unit of ['one', 'two']) {
    put(s, unit, 'cw', 'infantry', 'B4809')
    s = act(s, 'combat.position', 'cw', { unit, ratings: { defense: 4 } })
  }
  s.phase = 'movement'
  s.registers.movement.advances = ['B4911']
  s.registers.movement.progress.mover = { cp: 2, stopped: true, near: true,
    zones: [{ hex: 'B4809', battalions: 2, basis: { stacking: 2, raw: 32, edge: 'none', canEnter: true } }],
  }
  const a = observe(s, 'axis').registers.movement
  assert.deepEqual(a.contact, { B4910: ['B4809'] })
  assert.deepEqual(a.advances, ['B4911'])
  assert.deepEqual(a.progress.mover.zones, ['B4809'])
  assert.doesNotMatch(JSON.stringify(a), /battalions|basis|raw/)
  assert.deepEqual(observe(s, 'cw').registers.movement.contact, {})
  s.phase = 'reaction'
  s.registers.movement.trigger = {
    mover: 'mover', stack: ['mover'], adjacent: ['one', 'two'], ground: ['one'], declared: 'B4809', rommel: true,
  }
  assert.deepEqual(observe(s, 'cw').registers.movement.trigger, {
    hex: 'B4910', declared: 'B4809', adjacent: ['one', 'two'], ground: ['one'],
  })
  assert.deepEqual(observe(s, 'axis').registers.movement.trigger?.adjacent, [])
})

test('R-182, R-188. Identified dummies and genuine patrol contacts use the same target format', () => {
  const s = board('patrol')
  put(s, 'formation', 'axis', 'hq')
  put(s, 'zeta', 'axis', 'armor')
  s.registers.forces.attached.zeta = 'formation'
  identify(s, 'cw', 'zeta')
  s.registers.recon.dummies.C1010 = { side: 'axis', claim: { designation: 'alpha', estimate: 3 }, identified: true }
  const v = observe(s, 'cw')
  assert.deepEqual(v.registers.recon.known, [{ unit: 'alpha', hex: 'C1010' }, { unit: 'zeta', hex: 'C1010' }])
  assert.deepEqual(v.registers.recon.dummies, [])
  assert.deepEqual(v.enemy.units.map(u => u.id), ['formation'])
})

test('A stand order stays private when the defender becomes the phasing player', () => {
  const s = board('forcePlan')
  s.world!.combatOrders = { submitted: ['cw'], priorities: { cw: ['secret'] }, stand: ['C1010'], order: {} }
  assert.deepEqual(observe(s, 'cw').registers.combat.stand, ['C1010'])
  assert.deepEqual(observe(s, 'axis').registers.combat.stand, [])
  s.phase = 'movement'
  s.phasing = 'cw'
  assert.deepEqual(observe(s, 'axis').registers.combat.stand, [])
  assert.deepEqual(observe(s, 'axis').registers.combat.priorities, [])
})

test('A mixed barrage ledger and a captured airlift source do not expose enemy records', () => {
  const s = board('barrage')
  put(s, 'battery', 'axis', 'gun')
  put(s, 'hidden-battery', 'cw', 'gun')
  put(s, 'brigade', 'cw', 'hq')
  s.registers.forces.attached['hidden-battery'] = 'brigade'
  s.registers.fleet.landGuns = ['battery', 'hidden-battery']
  s.registers.air.freight.supply = {
    id: 'supply', side: 'axis', hex: 'C1011', kind: 'dump', stock: { ...emptyStock(), ammo: 333 },
  }
  s.depots.supply = { ...s.registers.air.freight.supply, side: 'cw', stock: emptyStock() }
  const axis = observe(s, 'axis'), cw = observe(s, 'cw')
  assert.deepEqual(axis.registers.fleet.landGuns, ['battery'])
  assert.deepEqual(cw.registers.fleet.landGuns, ['hidden-battery'])
  assert.doesNotMatch(JSON.stringify(axis), /hidden-battery/)
  assert.deepEqual(axis.registers.air.freight, {})
  assert.deepEqual(cw.registers.air.freight, {})
  assert.equal(cw.depots.supply.stock.ammo, 0)
})

test('§§3.62, 20.42. A replacement marker retains the same public face during the defender step', () => {
  const s = board('movement')
  const lot = receiveRepaired(s, 'cw', 'C1010', 'tank', 'Matilda', 4)
  travelLot(s, lot, 1, 1, 0)
  const before = observe(s, 'axis')
  assert.deepEqual(before.enemy.replacements, ['C1010'])
  assert.deepEqual(before.registers.breakdown.wear, {})
  assert.equal(observe(s, 'cw').registers.breakdown.wear['#R:' + lot].replacement?.model, 'Matilda')
  forces.enter!(s)
  assert.ok(s.units['rp-defense:' + lot])
  assert.deepEqual(observe(s, 'axis'), before)
})

test('Only the controller sees wear by weapon, rail activation and an absent command marker', () => {
  const s = board('breakdown')
  put(s, 'first', 'axis', 'armor')
  put(s, 'second', 'cw', 'armor')
  s.registers.transport.activated = 17
  s.registers.transport.railStocks = [{ hexes: ['C1010'], lots: 17 }]
  s.registers.transport.routes = { first: 'C1012', second: 'C1013' }
  s.rommel = 'away'
  s.registers.command.hex = 'C1011'
  for (const unit of ['first', 'second']) {
    const model = 'classified-' + unit
    s.registers.breakdown.wear['#B:' + JSON.stringify([unit, model])] = {
      bp: 2, cp: 5, sandCp: 0, origin: 'C1011', last: 4, component: { unit, model }, threatened: true,
    }
  }
  const cw = observe(s, 'cw'), axis = observe(s, 'axis')
  assert.equal(axis.registers.command.hex, 'C1011')
  assert.equal(cw.registers.command.hex, null)
  assert.equal(axis.registers.transport.activated, 17)
  assert.equal('activated' in cw.registers.transport, false)
  assert.equal(axis.registers.transport.railStocks?.[0].lots, 17)
  assert.equal('railStocks' in cw.registers.transport, false)
  assert.deepEqual(cw.registers.transport.routes, { second: 'C1013' })
  assert.doesNotMatch(JSON.stringify(cw), /classified-first|threatened/)
  assert.doesNotMatch(JSON.stringify(axis), /classified-second|threatened/)
  assert.equal(Object.values(axis.registers.breakdown.wear)[0].component?.model, 'classified-first')
  s.rommel = 'present'
  assert.equal(observe(s, 'cw').registers.command.hex, 'C1011')
})

function checkViews(match: Match) {
  const hash = match.hash, s = match.snapshot()
  for (const side of sides) {
    const view = match.port(side).view()
    const exposed = new Set([
      ...view.enemy.units.map(u => u.id), ...view.registers.recon.known.map(c => c.unit),
      ...view.registers.recon.spotting.map(c => c.raider), ...Object.keys(view.registers.air.captured),
    ])
    const privateIds = new Set<string>()
    const { air, forces, prisoners, recon } = s.registers
    for (const face of view.enemy.units) {
      const u = s.units[face.id]
      assert.ok(u && u.side !== side && u.status === 'active')
      assert.ok(u.kind !== 'truck' && !u.id.startsWith('rp-defense:') && !prisoners.guards[u.id])
      assert.ok(!recon.raiders[u.id]?.hidden && recon.escort?.sas !== u.id)
      assert.notEqual(s.units[forces.attached[u.id]]?.status, 'active')
      assert.deepEqual(face, { id: u.id, side: u.side, kind: u.kind, hex: u.hex, stacking: u.stacking })
    }
    for (const ledger of [s.units, s.depots, air.planes, air.squadrons, air.pilots, forces.lots]) {
      for (const [id, record] of Object.entries(ledger)) {
        if (record.side !== side && !exposed.has(id)) privateIds.add(id)
      }
    }
    const context = [s.scenario, s.mode, side, s.turn, s.stage, s.phase, match.length].join(' ')
    function inspect(value: unknown, path: string) {
      if (typeof value === 'string' && privateIds.has(value)) assert.fail(context + ' leaked ' + value + ' at ' + path)
      if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) {
        if (privateIds.has(key)) assert.fail(context + ' leaked key ' + key + ' at ' + path)
        inspect(child, path + '.' + key)
      }
    }
    if (s.phase === 'setup') {
      assert.ok(privateIds.size && exposed.size)
      if (s.air) assert.ok(Object.keys(view.registers.air.planes).length)
    }
    assert.equal(Object.keys(view.units).length, Object.values(s.units).filter(u => u.side === side).length)
    inspect(view, 'view')
  }
  assert.equal(match.hash, hash)
}

test('A deployed full-game player port exposes no private enemy record IDs as keys or values', () => {
  checkViews(createMatch({ scenario: 'last-chance', mode: 'full', seed: 1979 }))
})

// The exhaustive pass serializes both command views after every decision.
// Keep this separate from the focused smoke test for quick development runs.
if (process.env.CNA_AUDIT_VIEWS === '1') {
  test('Both player views pass the record scan in every scenario and mode at setup', () => {
    for (const scenario of scenarios) for (const mode of modes) checkViews(createMatch({ scenario, mode, seed: 1979 }))
  })
  test('Both player views pass the record scan after every scripted action through victory and replay', () => {
    const match = playBots({ scenario: 'last-chance', mode: 'full', seed: 1979 }, undefined, checkViews)
    assert.equal(match.phase, 'finished')
    const replayed = replay(JSON.parse(JSON.stringify(match.log())))
    assert.deepEqual(replayed.snapshot(), match.snapshot())
    for (const side of sides) assert.deepEqual(replayed.port(side).view(), match.port(side).view())
  })
}
