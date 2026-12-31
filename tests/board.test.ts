import assert from 'node:assert/strict'
import { test } from 'node:test'
import { configSchema, startGame } from '../src/gameplay.ts'
import { stateHash } from '../src/match.ts'
import { modes, scenarios, sides, type Game, type Side, type Unit } from '../src/model.ts'
import { fixture } from '../src/testing.ts'
import { editAttachments, editUnits, indexRosters } from '../src/rosters.ts'
import { makeUnit } from '../src/units.ts'
import { ensureSite } from '../src/rules/engineering.ts'
import { forcesProfile, formation, receiveRepaired } from '../src/rules/forces.ts'
import { routePrice } from '../src/rules/movement.ts'
import { addCounter } from '../src/setup/oa.ts'
import { cells, isLand, neighbors } from '../src/world/map.ts'
import {
  boardIndex, controlled, hexHasAmmo, hostileZone, isCombat, occupied, railControlled,
  recordOccupation, routeStep, routeSteps, stackLimit, stackLoad, stackValue, tryRouteStep,
  updateControl, zocs,
} from '../src/world/board.ts'

function game(mode: Game['mode'] = 'land') {
  return fixture('movement', { mode, world: { seed: 42, draws: 0, control: {} } })
}

function counter(s: Game, id: string, side: Side, hex: string, props: Partial<Unit> = {}) {
  const u = makeUnit(side, { id, kind: 'infantry', hex, cpa: 10, toe: 5 })
  Object.assign(u, props)
  s.units[id] = u
  s.registers.combat.profiles[id] = {
    attack: 1, defense: 1, antiArmor: 0, barrage: 0, vulnerability: 0, protection: 0,
    parenthesized: false, parenthesizedAnti: false, heavyInfantry: false, flak: false, halftrack: false,
  }
  return u
}

test('§§8.13–8.37 actual adjoining hexes, directional seam features, roads and side costs', () => {
  const s = game()
  assert.deepEqual(routeStep(s, 'A1233', 'B1201'),
    { to: 'B1201', via: 'open', terrain: 'clear', edge: 'downSlope' })
  assert.deepEqual(routeStep(s, 'B1201', 'A1233'),
    { to: 'A1233', via: 'open', terrain: 'desert', edge: 'upSlope' })
  assert.equal(routeStep(s, 'A3933', 'B3901').edge, 'upEscarpment')
  assert.equal(routeStep(s, 'B3901', 'A3933').edge, 'downEscarpment')
  assert.equal(routeStep(s, 'B1633', 'C1501').edge, 'wadi')
  assert.equal(routeStep(s, 'D2833', 'E2901').edge, 'ridge')
  assert.equal(routeStep(s, 'A2032', 'A2033').edge, 'downSlope')
  const u = counter(s, 'march', 'axis', 'A2032')
  assert.equal(routePrice(s, u, u.hex, routeStep(s, u.hex, 'A2033'))?.cp, 2) // half (2 + slope 1 + wadi 1)
  assert.equal(routeStep(s, 'A2033', 'B1901').via, 'track')
  assert.equal(routeStep(s, 'A5533', 'B5501').via, 'road')
  assert.equal(routeStep(s, 'A5533', 'B5501', 'open').via, 'open')
  assert.equal(routeStep(s, 'E3614', 'E3714').terrain, 'city')
  assert.throws(() => routeStep(s, 'B1201', 'A1233', 'road'), /8.33/)
  assert.throws(() => routeStep(s, 'A1233', 'C1201'), /8.13/)
  assert.equal(tryRouteStep(s, 'A1233', 'A1233'), null)
  assert.equal(tryRouteStep(s, 'A1233', 'invalid'), null)
  assert.equal(tryRouteStep(s, 'C3924', 'C4023'), null) // sea
  assert.equal(tryRouteStep(s, 'M0505', 'M0506'), null) // Malta
})

test('R-002 and M-832 distinguish a partial shore, a bay, a lagoon and a causeway', () => {
  const s = game()
  assert.equal(tryRouteStep(s, 'B5330', 'B5331'), null)
  assert.equal(tryRouteStep(s, 'E3717', 'E3617'), null)
  assert.equal(routeStep(s, 'C3923', 'C3924').via, 'open')
  assert.equal(routeStep(s, 'D3519', 'D3520').via, 'open')
  assert.equal(routeStep(s, 'E3716', 'E3717').via, 'road')
  assert.equal(routeStep(s, 'E3614', 'E3714').via, 'road')
  assert.equal(tryRouteStep(s, 'E3614', 'E3714', 'open'), null)
  assert.equal(routeStep(s, 'A2802', 'A2703').via, 'road')
})

test('R-002, §§8.47, 24.52 only a connected road earns the benefit, damage reverts to track', () => {
  const s = game()
  const from = 'C1833', to = 'D1901'
  assert.equal(routeStep(s, from, to).via, 'track')
  ensureSite(s, from).road = 'built'
  assert.equal(tryRouteStep(s, from, to, 'road'), null)
  ensureSite(s, to).road = 'built'
  assert.equal(routeStep(s, from, to).via, 'road')
  assert.equal(tryRouteStep(s, from, to, 'track'), null)
  ensureSite(s, from).road = 'destroyed'
  assert.equal(routeStep(s, to, from).via, 'track')
  ensureSite(s, 'A5533').road = 'destroyed'
  assert.equal(routeStep(s, 'B5501', 'A5533').via, 'track')
  ensureSite(s, 'B4809').road = ensureSite(s, 'B4910').road = 'built'
  assert.equal(tryRouteStep(s, 'B4809', 'B4910', 'road'), null)
})

test('E-033, R-117 operational rail, the old historical line, damaged bridges and swamp', () => {
  const s = game()
  assert.deepEqual(routeSteps(s, 'D3133', 'E3101').map(x => x.via), ['road', 'railroad', 'open'])
  ensureSite(s, 'E3101').rail = 'destroyed'
  assert.deepEqual(routeSteps(s, 'D3133', 'E3101').map(x => x.via), ['road', 'open'])
  assert.equal(tryRouteStep(s, 'A4933', 'B4901', 'railroad'), null)
  const from = 'C3633', to = 'D3601'
  ensureSite(s, from).rail = 'built'
  assert.equal(tryRouteStep(s, from, to, 'railroad'), null)
  ensureSite(s, to).rail = 'built'
  assert.equal(routeStep(s, from, to).via, 'railroad')
  assert.equal(tryRouteStep(s, 'E3210', 'E3311'), null)
  const u = counter(s, 'armor', 'cw', 'E3211', { kind: 'armor', motorized: true })
  const step = routeStep(s, u.hex, 'E3312')
  assert.equal(step.via, 'railroad')
  assert.equal(step.terrain, 'swamp')
  assert.equal(routePrice(s, u, u.hex, step)?.cp, 0.5)
  ensureSite(s, 'E3312').rail = 'destroyed'
  assert.equal(tryRouteStep(s, u.hex, 'E3312'), null)
  ensureSite(s, 'E3312').rail = 'unfinished'
  assert.equal(tryRouteStep(s, u.hex, 'E3312'), null)
})

test('§§10.11–10.15 require >1 SP, 10 raw defense and cohesion above −26 on this draft', () => {
  const s = game()
  const a = counter(s, 'a', 'axis', 'B4809')
  const at = 'B4910'
  assert.deepEqual(zocs(s, at, 'axis'), [])
  const b = counter(s, 'b', 'axis', a.hex)
  const source = [{ hex: a.hex, battalions: 2 }]
  assert.deepEqual(zocs(s, at, 'axis'), source)
  b.toe--
  assert.deepEqual(zocs(s, at, 'axis'), [])
  b.toe++
  b.cohesion = -26
  assert.deepEqual(zocs(s, at, 'axis'), [])
  b.cohesion = -25
  assert.deepEqual(zocs(s, at, 'axis'), source)
  b.hex = 'A0114'
  assert.deepEqual(zocs(s, at, 'axis'), [])
  b.hex = a.hex
  b.status = 'captured'
  assert.deepEqual(occupied(s, a.hex), [a])
  assert.deepEqual(zocs(s, at, 'axis'), [])
})

test('§§10.21, 10.34 mobility filters, rain, escarpments and bridged major rivers', () => {
  const s = game()
  const a = counter(s, 'a', 'axis', 'A0114', { stacking: 3, kind: 'armor', motorized: true })
  s.registers.combat.profiles.a.defense = 2
  const blocked = (to: string) => assert.deepEqual(zocs(s, to, 'axis'), [])
  const projects = (to: string) => assert.deepEqual(zocs(s, to, 'axis'), [{ hex: a.hex, battalions: 1 }])
  blocked('A0115') // salt marsh, no track
  a.hex = 'A3727'
  projects('A3827')
  a.hex = 'A3933'
  blocked('B3901')
  a.hex = 'B3901'
  blocked('A3933')
  a.hex = 'E2329'
  blocked('E2428')
  a.hex = 'B1633'
  projects('C1501')
  s.weather.C = 'rain'
  blocked('C1501')
})

test('§§10.26–10.29, R-119 raw zones remain present while a friendly fighter cancels movement effects', () => {
  const s = game(), at = 'B4910'
  counter(s, 'a', 'axis', 'B4809', { stacking: 2, toe: 10, maxToe: 10 })
  const truck = counter(s, 'truck', 'cw', at, { kind: 'truck' })
  const raider = counter(s, 'patrol', 'cw', at, { kind: 'raider' })
  const sas = counter(s, 'sas', 'cw', at)
  s.registers.recon.escort = { sas: sas.id, raider: raider.id, cpa: 10 }
  assert.deepEqual(occupied(s, at), [truck])
  assert.equal(hostileZone(s, at, 'cw'), true)
  const u = counter(s, 'cw', 'cw', at, { toe: 0 })
  assert.equal(isCombat(s, u), false)
  assert.equal(hostileZone(s, at, 'cw'), true)
  u.toe++
  const before = structuredClone(s)
  const index = boardIndex(s)
  assert.equal(index.hostileZone(at, 'cw'), false)
  assert.equal(index.zocs(at, 'axis').length, 1)
  assert.equal(index.zocs(at, 'cw').length, 0)
  assert.deepEqual(s, before)
})

test('§§3.31–34, 9.21–28, 10.34 count a formation once for SP and its individual non-gun battalions for holding off', () => {
  const s = game(), at = 'B4809'
  const hq = counter(s, 'hq', 'cw', at, { kind: 'hq', stacking: 3, toe: 0 })
  assert.equal(isCombat(s, hq), false)
  assert.equal(stackValue(s, at, 'cw'), 0)
  for (const id of ['one', 'two', 'guns']) {
    counter(s, id, 'cw', at, { kind: id === 'guns' ? 'gun' : 'infantry' })
    s.registers.forces.attached[id] = hq.id
  }
  assert.equal(isCombat(s, hq), true)
  assert.equal(stackValue(s, at, 'cw'), 3)
  assert.deepEqual(zocs(s, 'B4910', 'cw'), [{ hex: at, battalions: 2 }])
  for (const id of Object.keys(s.registers.forces.attached)) s.units[id].toe = 0
  assert.equal(isCombat(s, hq), false)
  assert.deepEqual(zocs(s, 'B4910', 'cw'), [])
})

test('formation membership keeps ledger order while checking the live chain of command', () => {
  const s = game(), f = s.registers.forces
  const hq = counter(s, 'HQ', 'axis', 'C3308', { kind: 'hq' })
  const branch = counter(s, 'branch', 'axis', hq.hex, { kind: 'hq' })
  const infantry = counter(s, 'foot', 'axis', hq.hex)
  const group = counter(s, '20', 'axis', hq.hex, { kind: 'hq' })
  f.attached = { branch: hq.id, foot: branch.id, [group.id]: hq.id }
  const members = () => formation(s, hq).map(u => u.id)
  assert.deepEqual(members(), ['20', 'branch', 'foot'])
  indexRosters(s)
  assert.deepEqual(members(), ['20', 'branch', 'foot'])
  assert.equal(isCombat(s, hq), true)
  branch.hex = 'C3309'
  assert.equal(isCombat(s, hq), false)
  branch.hex = hq.hex
  branch.status = 'eliminated'
  assert.deepEqual(members(), ['20'])
  assert.equal(isCombat(s, hq), false)
  editUnits(s)[branch.id] = { ...branch, status: 'active' }
  assert.equal(isCombat(s, hq), true)
  assert.throws(() => { delete f.attached[infantry.id] }, TypeError)
  delete editAttachments(f)[infantry.id]
  assert.equal(isCombat(s, hq), false)
  editAttachments(f)[infantry.id] = group.id
  indexRosters(s)
  assert.deepEqual(members(), ['20', 'foot', 'branch'])
  assert.equal(isCombat(s, hq), true)
  assert.deepEqual(structuredClone(f.attached), { branch: hq.id, 20: hq.id, foot: '20' })
})

test('§§3.34, 19.87, R-164 an HQ with organic or added guns can fight until the last gun is gone', () => {
  const s = game(), at = 'B4809'
  const hq = addCounter(s, 'unit:it:1st-libyan-regt-hq', at)
  assert.equal(hq.kind, 'hq')
  assert.equal(isCombat(s, hq), true)
  hq.toe = 0
  assert.equal(isCombat(s, hq), false)
  s.registers.forces.guns[hq.id] = { model: 'weapon:it:47-32-mod-37', quantity: 3, baseCpa: hq.cpa }
  assert.equal(isCombat(s, hq), true)
  assert.equal(stackValue(s, at, 'axis'), 0)
  for (const id of ['one', 'two']) counter(s, id, 'axis', at, { toe: 4, maxToe: 4 })
  assert.equal(zocs(s, 'B4910', 'axis').length, 1)
  delete s.registers.forces.guns[hq.id]
  assert.equal(isCombat(s, hq), false)
  assert.equal(zocs(s, 'B4910', 'axis').length, 0)
})

test('§§10.15 and 12.16 count anti-tank guns up front, excluding other guns placed back', () => {
  const s = game(), hex = 'B4809'
  counter(s, 'infantry', 'axis', hex)
  const u = counter(s, 'gun', 'axis', hex, { kind: 'gun' })
  s.registers.combat.positions[u.id] = 'back'
  assert.equal(zocs(s, 'B4910', 'axis').length, 0)
  s.registers.forces.profiles[u.id] = forcesProfile.parse({ unit: u.id, specialty: 'antiTank' })
  assert.deepEqual(zocs(s, 'B4910', 'axis'), [{ hex, battalions: 1 }])
  s.registers.combat.profiles[u.id].parenthesized = true
  assert.equal(zocs(s, 'B4910', 'axis').length, 0)
})

test('R-004, §10.21 one prohibited member prevents a mixed formation projecting into untracked salt marsh', () => {
  const s = game(), at = 'A0114'
  const hq = counter(s, 'hq', 'axis', at, { kind: 'hq', toe: 0, stacking: 2 })
  const foot = counter(s, 'foot', 'axis', at, { toe: 10, maxToe: 10 })
  const tank = counter(s, 'armor', 'axis', at, { kind: 'armor', motorized: true })
  s.registers.forces.attached[foot.id] = hq.id
  s.registers.forces.attached[tank.id] = hq.id
  assert.equal(zocs(s, 'A0115', 'axis').length, 0)
  tank.kind = 'infantry'
  tank.motorized = false
  assert.equal(zocs(s, 'A0115', 'axis').length, 1)
  tank.cohesion = -26
  foot.cohesion = -26
  counter(s, 'independent', 'axis', at, { toe: 10, maxToe: 10 })
  assert.equal(zocs(s, 'A0115', 'axis').length, 0)
})

test('§§9.4, 22.63–64 replacement lots count for terrain alone and the TDS carries three tanks free', () => {
  const s = game(), at = 'B4809'
  const lot = receiveRepaired(s, 'cw', at, 'tank', 'Matilda', 8)
  assert.equal(stackValue(s, at, 'cw'), 2)
  assert.equal(boardIndex(s).stackValue(at, 'cw'), 2)
  assert.equal(stackValue(s, at, 'axis'), 0)
  counter(s, 'recovery', 'cw', at, { kind: 'recovery', stacking: 0 })
  assert.deepEqual(stackLoad(s, at, occupied(s, at)), { points: 1, companies: 0 })
  counter(s, 'troops', 'cw', at, { toe: 10, maxToe: 10 })
  assert.equal(stackValue(s, at, 'cw'), 2)
  assert.equal(zocs(s, 'B4910', 'cw').length, 0)
  s.registers.forces.lots[lot].state = 'aboard'
  assert.equal(stackValue(s, at, 'cw'), 1)
})

test('§§9.14, 9.16, 9.25 terrain limits, assigned garrison, AA slots, 0+ guns and independent companies', () => {
  const s = game('full')
  assert.equal(stackLimit('A0721'), 3)
  assert.equal(stackLimit('B4809'), 6)
  assert.equal(stackLimit('E1730'), 8)
  const at = 'B4809'
  const u = counter(s, 'guards', 'cw', at)
  s.registers.movement.profiles[u.id] = { garrison: at, flak: false, mobility: 'standard' }
  counter(s, 'towed', 'cw', at, { kind: 'gun', cpa: 0, motorized: false })
  counter(s, 'company', 'cw', at, { stacking: 0 })
  for (let i = 0; i < 4; i++) {
    const aa = counter(s, 'aa' + i, 'cw', at, { kind: 'gun' })
    s.registers.movement.profiles[aa.id] = { flak: true, mobility: 'standard' }
  }
  const site = ensureSite(s, at)
  site.air = { kind: 'strip', level: 1 }
  assert.deepEqual(stackLoad(s, at, occupied(s, at)), { points: 3, companies: 1 })
  site.air = { kind: 'airfield', level: 3 }
  assert.equal(stackValue(s, at, 'cw'), 1)
  assert.equal(stackLoad(s, 'E1730', occupied(s, at)).points, 1)
  assert.equal(stackLoad(s, 'B4910', occupied(s, at)).points, 5)
})

test('E-038, R-191 logistics ZOC uses ammunition in the hex and changes immediately after expenditure', () => {
  const s = game('full')
  const u = counter(s, 'a', 'axis', 'B4809', { stacking: 3, toe: 10, maxToe: 10 })
  assert.equal(zocs(s, 'B4910', 'axis').length, 0)
  const d = s.depots.d = { id: 'd', hex: u.hex, side: u.side, kind: 'dump', stock: { ammo: 1, water: 0, fuel: 0, stores: 0 } }
  assert.equal(zocs(s, 'B4910', 'axis').length, 1)
  d.stock.ammo--
  assert.equal(zocs(s, 'B4910', 'axis').length, 0)
  const q = counter(s, 'q', 'axis', u.hex, { kind: 'truck' })
  q.stock.ammo = 1 // Neither a convoy's reserve nor its cargo in transit arms the hex.
  s.registers.transport.trucks[q.id] = {
    type: 'medium', origin: 'italian', duty: 'convoy', host: null, cargo: { ...d.stock, ammo: 1 },
    remaining: {}, moved: 0, handledInBox: false,
  }
  assert.equal(hexHasAmmo(s, u.hex, u.side), false)
  Object.assign(s.registers.transport.trucks[q.id], { duty: 'cargo', host: u.id })
  assert.equal(hexHasAmmo(s, u.hex, u.side), true)
  assert.equal(zocs(s, 'B4910', 'axis').length, 1)
})

test('§§9.16 and 9.25 allocate a scarce AA exemption to the sixth company when necessary', () => {
  const s = game('full'), at = 'B4809'
  ensureSite(s, at).air = { kind: 'strip', level: 1 }
  for (let i = 0; i < 5; i++) counter(s, 'company' + i, 'cw', at, { stacking: 0 })
  for (const sp of [1, 0]) {
    const u = counter(s, 'aa' + sp, 'cw', at, { kind: 'gun', stacking: sp })
    s.registers.movement.profiles[u.id] = { flak: true, mobility: 'standard' }
  }
  const stack = occupied(s, at)
  assert.deepEqual(stackLoad(s, at, stack), { points: 1, companies: 5 })
  assert.deepEqual(stackLoad(s, at, stack.reverse()), { points: 1, companies: 5 })
})

test('§§30.56 and 54.41 remember the last occupant separately from combat rail control', () => {
  const s = game()
  const at = 'D3133'
  const infantry = counter(s, 'cw', 'cw', at)
  updateControl(s)
  infantry.hex = 'E3101'
  assert.equal(railControlled(s, at, 'cw'), true)
  const truck = counter(s, 'truck', 'axis', at, { kind: 'truck' })
  assert.equal(controlled(s, at, 'axis'), true)
  assert.equal(railControlled(s, at, 'cw'), true)
  updateControl(s)
  truck.status = 'eliminated'
  assert.equal(controlled(s, at, 'axis'), true)
  assert.equal(railControlled(s, at, 'axis'), false)
  recordOccupation(s, at, 'axis', true)
  assert.equal(railControlled(s, at, 'axis'), true)
  assert.equal(controlled(s, 'E3101', 'cw'), true)
  recordOccupation(s, 'C4023', 'axis', true) // all sea
  assert.equal(controlled(s, 'C4023', 'axis'), false)
})

test('all scenario and mode starts have adjacent, occupied ZOC sources and unchanged hashes after a whole-board query', () => {
  for (const scenario of scenarios) for (const mode of modes) {
    const s = startGame(configSchema.parse({ scenario, mode, seed: 1979 }))
    const before = stateHash(s)
    const index = boardIndex(s)
    for (const side of sides) {
      const sources = new Set<string>()
      for (const at of cells.keys()) {
        const zones = index.zocs(at, side)
        if (!zones.length) continue
        assert.equal(zones.length, new Set(zones.map(z => z.hex)).size)
        for (const z of zones) {
          assert.ok(neighbors(at).includes(z.hex))
          assert.ok(isLand(at) && isLand(z.hex))
          assert.ok(index.occupied(z.hex, side).length > 0)
          sources.add(z.hex)
        }
      }
      assert.ok(sources.size > 0, [scenario, mode, side].join(' '))
    }
    assert.equal(stateHash(s), before)
  }
})
