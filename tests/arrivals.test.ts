import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createGame } from '../src/engine.ts'
import type { Game, Mode, ScenarioId, Stage } from '../src/model.ts'
import { forces as commander } from '../src/play/forces.ts'
import { addTrucks } from '../src/rules/transport.ts'
import { canDepart, receiveRepaired } from '../src/rules/forces.ts'
import { damagePort, portInfo, useReplacementSP } from '../src/rules/shipping.ts'
import { arrivals, canRefit, divert, organizationChanges, startRefit, withdrawals } from '../src/setup/arrivals.ts'
import { addCounter, counterBlocks } from '../src/setup/oa.ts'
import { place } from '../src/world/map.ts'
import { stackLimit, stackValue } from '../src/world/board.ts'
import { makeUnit } from '../src/units.ts'

function state(scenario: ScenarioId = 'campaign', mode: Mode = 'full') {
  const s = createGame({ scenario, mode })
  s.world = { seed: 42, draws: 0, control: {} }
  return s
}
function land(s: Game, turn: number, stage: Stage) {
  Object.assign(s, { phase: 'arrivals', turn, stage })
  arrivals(s)
}
function leave(s: Game, turn: number, stage: Stage) {
  Object.assign(s, { phase: 'stageEnd', turn, stage })
  withdrawals(s)
}
function trucks(s: Game, side = 'cw') {
  const totals = { light: 0, medium: 0, heavy: 0 }
  for (const [key, t] of Object.entries(s.registers.transport.trucks)) {
    const u = s.units[key]
    if (u.status === 'active' && u.side === side) totals[t.type] += u.toe
  }
  return totals
}
const cairo = place('cairo'), alexandria = place('alexandria')
const cw = (id: string) => 'unit:cw:' + id
const de = (id: string) => 'unit:de:' + id

test('§4.42 brings a whole brigade at the printed instant, only once, with its attached troops', () => {
  const s = state('graziani')
  land(s, 1, 2)
  assert.equal(Object.keys(s.units).length, 0)
  land(s, 1, 3)
  const hq = s.units[cw('polish-hq')]
  assert.ok(cairo.includes(hq.hex))
  assert.equal(Object.keys(s.units).length, 8)
  for (const u of Object.values(s.units).filter(u => u !== hq)) {
    assert.equal(u.hex, hq.hex)
    assert.equal(u.cp, 0)
    assert.equal(s.registers.forces.assigned[u.id], hq.id)
    assert.equal(s.registers.forces.attached[u.id], hq.id)
  }
  const once = structuredClone(s)
  arrivals(s)
  assert.deepEqual(s, once)
  land(s, 2, 3)
  assert.equal(new Set(['2-rtr', '7-rtr', '6-nz-fld'].map(id => s.units[cw(id)].hex)).size, 3)
})

test('R-096 protects earlier scenario placements and casualties, R-100 enforces the track over OA dates', () => {
  const s = state()
  addCounter(s, cw('2-rtr'), 'D3714')
  s.units[cw('2-rtr')].status = 'eliminated'
  land(s, 2, 3)
  assert.equal(s.units[cw('2-rtr')].status, 'eliminated')
  land(s, 20, 2)
  assert.equal(s.registers.command.hex, 'Tripoli')
  assert.equal(s.registers.command.cp, 0)
  assert.equal(s.rommel, 'off-map')
  assert.equal(s.units[de('rommel')], undefined)
  assert.equal(s.units[de('dak-hq')].hex, 'Tripoli')
  assert.equal(s.german, false)
  land(s, 21, 1)
  assert.equal(s.units[de('3-aufkl-bn')].cp, 0)
  assert.equal(s.units[de('3-aufkl-bn')].hex, 'Tripoli')
  land(s, 21, 3)
  assert.equal(s.units[de('5-pz-regt-hq')], undefined)
  land(s, 22, 1)
  assert.ok(s.units[de('5-pz-regt-hq')])
  assert.equal(s.units[de('i-5-pz-bn')], undefined)
  land(s, 22, 2)
  assert.equal(s.registers.forces.assigned[de('i-5-pz-bn')], de('5-pz-regt-hq'))
  assert.equal(s.units[de('ii-5-pz-bn')], undefined)
  land(s, 65, 3)
  assert.equal(s.units[cw('1-fr-mtr-marine')], undefined)
})

test('§4.43a GT 65.3 and R-100 bring the Free French battalion and five trucks separately from the deployed company', () => {
  const s = state()
  const battalion = cw('1-marine'), company = cw('1-fr-mtr-marine')
  addCounter(s, company, 'D3714')
  land(s, 62, 2)
  assert.ok(s.units[cw('1-freefr-hq')])
  assert.equal(Object.hasOwn(s.units, battalion), false)
  land(s, 65, 1)
  assert.ok(s.units[cw('1-frstrs')])
  assert.equal(Object.hasOwn(s.units, battalion), false)
  land(s, 65, 2)
  assert.equal(Object.hasOwn(s.units, battalion), false)
  const before = trucks(s)
  land(s, 65, 3)
  assert.ok(cairo.includes(s.units[battalion].hex))
  assert.equal(s.registers.forces.assigned[battalion], cw('1-freefr-hq'))
  assert.deepEqual(trucks(s), { ...before, medium: before.medium + 5 })
  assert.equal(s.units[company].hex, 'D3714')
  assert.equal(s.registers.forces.assigned[company], undefined)
})

test('§61.38, R-181, E-035 and §58.43 carry the exact first-line trucks without an air deduction', () => {
  const s = state('fox', 'logistics')
  land(s, 27, 1)
  const brigade = s.units[cw('18-aus')]
  assert.ok(alexandria.includes(brigade.hex))
  assert.equal(canDepart(s, brigade), false)
  assert.equal(s.registers.forces.attached[cw('2-10-aus')], brigade.id)
  assert.deepEqual(trucks(s), { light: 12, medium: 30, heavy: 10 })
  land(s, 28, 2)
  assert.equal(s.units[cw('42-rtr')].toe, 10)
  assert.deepEqual(trucks(s), { light: 12, medium: 34, heavy: 10 })
  assert.ok(trucks(s, 'axis').light >= 25)
  for (const mode of ['land', 'air'] as const) {
    const a = state('tobruk', mode)
    land(a, 27, 1)
    assert.deepEqual(trucks(a), { light: 0, medium: mode === 'air' ? 40 : 30, heavy: 0 })
  }
})

test('§20.15 diverts one fresh battalion with its actual trucks, debits port capacity and leaves the balance', () => {
  for (const mode of ['full', 'land'] as const) {
    const s = state('campaign', mode)
    land(s, 21, 1)
    addCounter(s, cw('1-pol'), cairo[0])
    const id = de('3-aufkl-bn')
    const before = trucks(s, 'axis')
    assert.throws(() => divert(s, id, 11), /limit/)
    divert(s, id, 10)
    const p = portInfo(s, 'benghazi')
    assert.equal(s.units[id].hex, p.hex)
    assert.equal(s.units[id].cp, 0)
    assert.equal(p.replacementSP, 2)
    assert.deepEqual(trucks(s, 'axis'), before)
    const drivers = Object.values(s.units).filter(u => u.hex === p.hex && u.kind === 'truck')
    assert.equal(drivers.reduce((n, u) => n + u.toe, 0), 10)
    assert.ok(drivers.every(t => s.registers.transport.trucks[t.id].host === id))
    assert.throws(() => divert(s, de('39-pzjg-bn'), 0), /limit/)
    assert.throws(() => divert(s, id, 0), /newly arriving/)
  }
})

test('Arrival orders accept a destination choice without accepting referee declarations', () => {
  const s = state()
  land(s, 21, 1)
  const choice = commander.plays.find(p => p.name === 'forces.divert')!
  const unit = de('3-aufkl-bn')
  assert.equal(choice.role, 'axis')
  assert.equal(choice.available?.(s, 'axis'), true)
  for (const field of ['clearToBenghazi', 'combatUnits', 'stackLimit', 'efficiency', 'hex', 'roll']) {
    assert.throws(() => choice.run(s, 'axis', { unit, [field]: true }))
  }
  assert.equal(s.units[unit].hex, 'Tripoli')
  choice.run(s, 'axis', { unit })
  assert.equal(s.units[unit].hex, portInfo(s, 'benghazi').hex)
  assert.equal(commander.plays.some(p => ['forces.receive', 'forces.reinforce'].includes(p.name)), false)
})

test('§20.15 checks actual map positions, port efficiency, remaining capacity, date, and city stacking before diversion', () => {
  const id = de('3-aufkl-bn')
  for (const block of ['matruh', 'west', 'damage', 'capacity', 'stack', 'expired']) {
    const s = state()
    land(s, 21, 1)
    const port = portInfo(s, 'benghazi')
    if (block === 'matruh') addCounter(s, cw('1-pol'), place('mersa-matruh')[0])
    if (block === 'west') addCounter(s, cw('1-pol'), 'C4807')
    if (block === 'damage') damagePort(s, 'benghazi', 1)
    if (block === 'capacity') useReplacementSP(s, 'benghazi', 1)
    if (block === 'stack') {
      s.units.wall = makeUnit('axis', { id: 'wall', hex: port.hex, kind: 'infantry', toe: 5, cpa: 10, stacking: 8 })
    }
    if (block === 'expired') land(s, 21, 2)
    const before = structuredClone(s)
    assert.throws(() => divert(s, id, 10), /§20.15|§55.3/, block)
    assert.deepEqual(s, before)
  }
})

test('E-035 and R-157 remove the exact truck mix and use the corrected date for its return', () => {
  const s = state()
  const id = cw('32-army-tank-bde-hq')
  addCounter(s, id, cairo[0])
  addTrucks(s, 'cw', 'L', cairo[1], 'light', 4)
  addTrucks(s, 'cw', 'M', alexandria[0], 'medium', 8)
  addTrucks(s, 'cw', 'H', cairo[2], 'heavy', 5)
  land(s, 64, 2)
  assert.equal(s.units[id].status, 'active')
  leave(s, 64, 2)
  assert.equal(s.units[id].status, 'withdrawn')
  assert.deepEqual(trucks(s), { light: 0, medium: 0, heavy: 0 })
  land(s, 76, 2)
  assert.equal(s.units[id].status, 'active')
  assert.deepEqual(trucks(s), { light: 4, medium: 8, heavy: 5 })
})

test('R-154–156 count the original roster together even when detached, through the last movement', () => {
  const s = state()
  land(s, 5, 1)
  const id = cw('7-in-hq'), child = cw('1-rssx')
  const total = Object.values(s.units).filter(u => u.kind !== 'truck').reduce((n, u) => n + u.maxToe, 0)
  delete s.registers.forces.attached[child]
  delete s.registers.forces.assigned[child]
  s.units[child].toe -= Math.floor(total / 4)
  s.units[child].hex = 'D3714'
  land(s, 14, 3)
  assert.equal(s.units[id].status, 'active')
  s.units[child].hex = alexandria[1]
  leave(s, 14, 3)
  assert.equal(s.units[id].status, 'withdrawn')
  assert.equal(s.units[child].status, 'withdrawn')
  land(s, 30, 2)
  assert.equal(s.units[child].status, 'active')
  assert.equal(s.units[child].toe, s.units[child].maxToe)
  assert.equal(s.registers.forces.attached[child], id)
})

test('E-016, R-155–157 eliminate a late, depleted or under-transported formation with no return', () => {
  for (const reason of ['late', 'weak', 'transport']) {
    const s = state('campaign', 'land')
    land(s, 5, 1)
    const id = cw('7-in-hq')
    if (reason === 'late') s.units[id].hex = 'D3714'
    if (reason === 'weak') for (const u of Object.values(s.units)) if (u.kind === 'infantry') u.toe = 1
    if (reason === 'transport') for (const u of Object.values(s.units)) if (u.kind === 'truck') u.hex = 'D3714'
    leave(s, 14, 3)
    assert.equal(s.units[id].status, 'eliminated', reason)
    assert.ok(s.registers.forces.forfeited.includes(cw('1-rssx')))
    land(s, 30, 2)
    assert.equal(s.units[id].status, 'eliminated')
  }
})

test('E-016 deleting the §20.75 reference keeps scheduled replacement receipts independent of a missed withdrawal', () => {
  const campaign = state()
  land(campaign, 5, 1)
  land(campaign, 14, 3)
  const missed = structuredClone(campaign)
  const hq = cw('7-in-hq')
  missed.units[hq].hex = 'D3714'
  for (const s of [campaign, missed]) leave(s, 14, 3)
  assert.equal(campaign.units[hq].status, 'withdrawn')
  assert.equal(missed.units[hq].status, 'eliminated')
  for (const s of [campaign, missed]) land(s, 32, 3)
  const receipts = (s: Game) => Object.values(s.registers.forces.lots)
    .filter(l => !l.pool && l.side === 'cw')
    .map(l => [l.model, l.quantity, l.state, l.hex])
  assert.equal(receipts(campaign).length, 4)
  assert.deepEqual(receipts(missed), receipts(campaign))
})

test('§4.43a returning NZ battalions, Layforce, and the Tiger convoy have special strengths and cities', () => {
  const s = state('tobruk')
  land(s, 31, 1)
  for (const id of ['24-nz', '25-nz', '26-nz']) assert.equal(s.units[cw(id)].toe, 2)
  assert.equal(s.units[cw('1-armd-bde-hq')].toe, 0)
  assert.equal(s.units[cw('3-rtr')], undefined)
  land(s, 32, 3)
  const lots = Object.values(s.registers.forces.lots)
  assert.deepEqual(lots.map(l => l.quantity).sort((a, b) => a - b), [3, 4, 13, 27])
  assert.ok(lots.every(l => alexandria.includes(l.hex) && !l.ready && l.state === 'landed' && !l.pool))
  land(s, 35, 1)
  for (const id of ['18-nz', '19-nz', '20-nz', '21-nz', '22-nz', '23-nz', '28-mao']) {
    assert.equal(s.units[cw(id)].toe, 2, id)
  }
  const a = state()
  land(a, 19, 2)
  assert.ok(alexandria.includes(a.units[cw('a')].hex))
})

test('R-154/R-156 allow the strongest eligible substitute to leave in place of a depleted unit', () => {
  const s = state()
  const depleted = addCounter(s, cw('1-essex'), cairo[0])
  const replacement = addCounter(s, cw('1-rssx'), cairo[0])
  depleted.toe = 1
  addTrucks(s, 'cw', 'M', cairo[0], 'medium', 15)
  leave(s, 38, 2)
  assert.equal(depleted.status, 'active')
  assert.equal(replacement.status, 'withdrawn')
  land(s, 51, 3)
  assert.equal(s.units[replacement.id].status, 'active')
  assert.equal(s.units[depleted.id].toe, 1)
})

test('R-154 pick adds three battalions, leaves unrelated attached artillery in play, and removes the HQ alone', () => {
  const s = state()
  const hq = addCounter(s, cw('22-gds'), cairo[0])
  const gun = addCounter(s, cw('1-fld'), cairo[0])
  s.registers.forces.attached[gun.id] = hq.id
  const troops = ['1-rssx', '4-11-skh', '4-16-pjb', '1-essex'].map(id => addCounter(s, cw(id), cairo[0]))
  troops[0].toe = 1
  addTrucks(s, 'cw', 'M', cairo[0], 'medium', 26)
  leave(s, 97, 2)
  assert.equal(hq.status, 'withdrawn')
  assert.equal(gun.status, 'active')
  assert.equal(s.registers.forces.attached[gun.id], undefined)
  assert.equal(troops[0].status, 'active')
  assert.equal(troops.filter(u => u.status === 'withdrawn').length, 3)
})

test('§23.15 returns both surviving Royal Tank Regiments as ten Scorpions apiece', () => {
  const s = state()
  for (const id of ['42-rtr', '44-rtr']) addCounter(s, cw(id), cairo[0])
  addTrucks(s,'cw','M',cairo[0],'medium',22)
  leave(s, 93, 2)
  land(s, 99, 1)
  for (const id of ['42-rtr', '44-rtr']) {
    const u = s.units[cw(id)]
    assert.equal(u.toe, 10)
    assert.equal(s.registers.engineering.profiles[u.id], 'scorpion')
    assert.match(counterBlocks(s, u)[0].model, /scorpion/)
  }
})

test('§4.44b Selby loses its garrison status before disbanding and releasing attachments at Organization', () => {
  const s = state()
  const hq = addCounter(s, cw('selby-force-the-matruh-garrison'), 'D3714')
  const infantry = addCounter(s, cw('1-essex'), 'D3714')
  const f = s.registers.forces
  f.attached[infantry.id] = hq.id
  f.profiles[hq.id].garrison = 'D3714'
  s.registers.movement.profiles[hq.id].garrison = 'D3714'
  Object.assign(s, { turn: 12, stage: 2, phase: 'reorganization' })
  organizationChanges(s)
  assert.equal(f.profiles[hq.id].table, 'selby')
  assert.equal(f.profiles[hq.id].garrison, undefined)
  assert.equal(s.registers.movement.profiles[hq.id].garrison, undefined)
  Object.assign(s, { turn: 21, stage: 3 })
  organizationChanges(s)
  assert.equal(hq.status, 'withdrawn')
  assert.equal(infantry.status, 'active')
  assert.equal(f.attached[infantry.id], undefined)
})

test('§4.44b 21st Panzer inherits 5th Light, takes 104 and 155, renumbers I/75 with its surviving guns', () => {
  const s = state()
  const prev = de('5le-div-hq'), next = de('21-pz-div-hq'), first = de('i-75-arty-bn')
  for (const key of [prev, first, de('104-schutzen-regt-hq'), de('155-arty-regt-hq')]) addCounter(s, key, 'C4807')
  s.units[first].toe = 1
  const before = counterBlocks(s, s.units[first])[0].model
  land(s, 58, 2)
  const battalion = s.units[de('ii-155-arty-bn')]
  assert.equal(battalion.toe, 1)
  assert.equal(counterBlocks(s, battalion)[0].model, before)
  assert.equal(s.units[prev].status, 'withdrawn')
  assert.equal(s.units[first].status, 'withdrawn')
  assert.equal(s.units[next].hex, 'C4807')
  assert.equal(s.registers.forces.assigned[battalion.id], de('155-arty-regt-hq'))
  for (const id of [de('104-schutzen-regt-hq'), de('155-arty-regt-hq')]) assert.equal(s.registers.forces.assigned[id], next)
})

test('§4.44b Bishop refit requires an assigned RHA in Cairo and twelve consecutive stages; no duplicate 11 RHA', () => {
  const s = state()
  const name = cw('11-rha-1-armd-div')
  const guns = addCounter(s, name, cairo[0])
  const parent = addCounter(s, cw('1-armd-div-hq'), 'D3714')
  Object.assign(s, { turn: 89, stage: 1, phase: 'reorganization' })
  assert.throws(() => startRefit(s, name), /Ineligible/)
  s.registers.forces.assigned[name] = parent.id
  startRefit(s, name)
  assert.equal(canRefit(s, name), false)
  guns.toe -= 2
  leave(s, 92, 2)
  assert.equal(guns.toe, 4)
  land(s, 92, 3)
  assert.equal(s.units[cw('11-rha')], undefined)
  leave(s, 92, 3)
  assert.equal(s.units[name].toe, 6)
  assert.equal(counterBlocks(s, s.units[name])[0].model, 'weapon:cw:sp-25-pounder-gun')
})

test('§4.44b Deacon refit reserves only trained stock, refunds interruptions and exchanges one for one', () => {
  const s = state()
  const regt = addCounter(s, cw('102nd-anti-tank-regt'), cairo[0])
  const key = receiveRepaired(s, 'cw', cairo[0], 'gun', 'weapon:cw:sp-6-pounder', 3)
  const lots = s.registers.forces.lots
  Object.assign(s, { turn: 80, stage: 1, phase: 'reorganization' })
  assert.throws(() => startRefit(s, regt.id), /Ineligible/)
  lots[key].target = regt.id
  startRefit(s, regt.id)
  assert.equal(lots[key].locked, 3)
  regt.hex = alexandria[0]
  leave(s, 80, 1)
  assert.equal(lots[key].locked, 0)
  regt.hex = cairo[0]
  Object.assign(s, { turn: 81, stage: 1, phase: 'reorganization' })
  startRefit(s, regt.id)
  leave(s, 82, 3)
  assert.equal(lots[key], undefined)
  assert.deepEqual(Object.values(lots).map(l => [l.ready, l.quantity, l.model]), [[true, 3, 'weapon:cw:2-pounder']])
  assert.deepEqual(counterBlocks(s, regt).map(b => [b.points, b.model]), [[5, 'weapon:cw:2-pounder'], [3, 'weapon:cw:sp-6-pounder']])
})

test('A full or occupied Cairo delays landing without creating an illegal stack or losing the delivery', () => {
  const s = state()
  const air = s.registers.air
  Object.freeze(air)
  for (const row of Object.values(air)) if (row && typeof row === 'object') Object.freeze(row)
  for (const hex of cairo) {
    s.units[hex] = makeUnit('cw', { id: hex, hex, kind: 'infantry', toe: 6, cpa: 10, stacking: stackLimit(hex) })
  }
  land(s, 5, 1)
  assert.equal(s.units[cw('7-in-hq')], undefined)
  assert.equal(s.world!.landTrack!.pending.length, 1)
  assert.deepEqual(trucks(s), { light: 0, medium: 0, heavy: 0 })
  delete s.units[cairo[0]]
  s.world!.control[cairo[0]] = 'axis'
  land(s, 5, 2)
  assert.equal(s.units[cw('7-in-hq')], undefined)
  delete s.world!.control[cairo[0]]
  land(s, 5, 3)
  assert.equal(s.units[cw('7-in-hq')].hex, cairo[0])
  assert.ok(stackValue(s, cairo[0], 'cw') <= stackLimit(cairo[0]))
  assert.deepEqual(trucks(s), { light: 5, medium: 20, heavy: 0 })
  assert.deepEqual(s.world!.landTrack!.pending, [])
  assert.equal(s.registers.air, air)
})

test('§4.43a movement in Alexandria preserves the full receipt for a delivery waiting on Cairo', () => {
  const s = state()
  for (const h of cairo) s.world!.control[h] = 'axis'
  land(s, 5, 1)
  const blocked = s.world!.landTrack!.pending[0].blocked
  assert.ok(blocked)
  s.units.guard = makeUnit('cw', { id: 'guard', hex: alexandria[0], kind: 'infantry', toe: 6, cpa: 10, stacking: 1 })
  const retry = structuredClone(s)
  delete retry.world!.landTrack!.pending[0].blocked
  land(s, 5, 2)
  land(retry, 5, 2)
  assert.notEqual(s.world!.landTrack!.pending[0].blocked, blocked)
  assert.deepEqual(s, retry)
  assert.equal(s.units[cw('7-in-hq')], undefined)
  delete s.world!.control[cairo[0]]
  land(s, 5, 3)
  assert.equal(s.units[cw('7-in-hq')].hex, cairo[0])
  assert.deepEqual(s.world!.landTrack!.pending, [])
})

test('A blocked shipment cannot bypass its withdrawal deadline', () => {
  const s = state()
  for (const hex of cairo) s.world!.control[hex] = 'axis'
  land(s, 5, 1)
  assert.equal(s.world!.landTrack!.pending.length, 1)
  leave(s, 14, 3)
  assert.deepEqual(s.world!.landTrack!.pending, [])
  assert.ok(s.registers.forces.forfeited.includes(cw('7-in-hq')))
  s.world!.control = {}
  land(s, 30, 2)
  assert.equal(s.units[cw('7-in-hq')], undefined)
  assert.deepEqual(trucks(s), { light: 0, medium: 0, heavy: 0 })
})

test('The Tiger convoy uses partial stacking points and never lands through a blockade', () => {
  const s = state()
  for (const hex of alexandria) s.world!.control[hex] = 'axis'
  land(s, 32, 3)
  assert.equal(Object.keys(s.registers.forces.lots).length, 0)
  assert.equal(s.world!.landTrack!.pending.length, 1)
  for (const hex of alexandria) {
    delete s.world!.control[hex]
    s.units[hex] = makeUnit('cw', { id: hex, hex, kind: 'infantry', toe: 6, cpa: 10, stacking: 3 })
  }
  receiveRepaired(s, 'cw', alexandria[0], 'gun', 'weapon:cw:2-pounder', 3)
  land(s, 33, 1)
  assert.deepEqual(s.world!.landTrack!.pending, [])
  for (const hex of alexandria) assert.equal(stackValue(s, hex, 'cw'), 8)
  assert.equal(Object.values(s.registers.forces.lots).reduce((n, l) => n + l.quantity, 0), 50)
})

test('Compulsory OA changes preserve current strength, location, parent links and truck hosts', () => {
  const s = state()
  land(s, 15, 1)
  const old = cw('3-armd-bde-hq'), next = cw('32-army-tank-bde-hq')
  const where = s.units[old].hex
  s.units[old].cohesion = -3
  land(s, 51, 1)
  assert.equal(s.units[old].status, 'withdrawn')
  assert.equal(s.units[next].hex, where)
  assert.equal(s.units[next].cohesion, -3)
  assert.equal(s.registers.forces.assigned[cw('5-rtr')], next)
  assert.ok(!Object.values(s.registers.transport.trucks).some(t => t.host === old))
})

test('§§63.38, 63.47 disable all reinforcement and withdrawal events in The Last Chance', () => {
  const s = state('last-chance')
  land(s, 28, 2)
  leave(s, 64, 2)
  assert.deepEqual(s.units, {})
  assert.equal(s.world!.landTrack, undefined)
})
