import assert from 'node:assert/strict'
import test from 'node:test'
import type { Game, Side } from '../src/model.ts'
import { act, advance, fixture } from '../src/testing.ts'
import {
  aircombat, bombardment, effectiveManeuver, flakResult, killThreshold, maneuverBonus, navalReconnaissance, reconnaissance, strafing,
} from '../src/rules/aircombat.ts'
import { capacity } from '../src/rules/air.ts'
import { aircombat as autoCombat } from '../src/play/aircombat.ts'
import { air as autoAir } from '../src/play/air.ts'
import { addCounter, counterBlocks } from '../src/setup/oa.ts'
import { convoyAA, convoyReport, portInfo } from '../src/rules/shipping.ts'

const setup = () => fixture('setup', { phasing: null })
const at = 'C2323'
const plane = (s: Game, id: string) => s.registers.air.planes[id]
const fight = (s: Game) => s.registers.aircombat.engagement
function add(s: Game, side: Side, kind: 'fighter' | 'bomber', ids: string[], options = {}) {
  const base = side + 'Field'
  const squadron = side + kind
  if (!s.registers.air.bases[base]) {
    s = act(s, 'air.base', side, { id: base, hex: side === 'axis' ? 'C1212' : 'C2626' })
  }
  s = act(s, 'air.squadron', side, { id: squadron, base, nation: side === 'axis' ? 'german' : 'cw', kind })
  const card = kind === 'fighter'
    ? { model: 'Hurricane', tacAir: 5, capabilities: ['capO', 'capD', 'suppression', 'strafing'] }
    : { model: 'He111', tacAir: 2, bombs: 20, nightBomber: true, capabilities: ['bombing', 'torpedo', 'recon', 'mining'] }
  return act(s, 'air.add', side, { ids, squadron, kind, range: 100, maneuver: 30, ...card, ...options })
}

function fly(s: Game, side: Side, planes: string[], mission: string, options = {}) {
  if (s.phase === 'setup') s.phase = 'airAssignment'
  return act(s, 'air.assign', side, { id: 'flight-' + planes[0], planes, mission, target: at, distance: 40, ...options })
}
function combat(s: Game) {
  s = advance(advance(s))
  assert.equal(s.phase, 'airCombat')
  return s
}
function missions(s: Game) {
  s = advance(advance(advance(combat(s))))
  assert.equal(s.phase, 'airMission')
  return s
}

test('§§40.8, 41.5, 45.4–5, 46.3 sequential dice, capped columns and corrected barrage alignment', () => {
  assert.deepEqual([0, 1, 4, -8, 15, -21].map(maneuverBonus), [0, 1, 2, -3, 4, -5])
  assert.deepEqual([-13, -12, -2, 0, 2, 3, 12, 30].map(killThreshold), [0, 11, 12, 14, 16, 22, 56, 56])
  assert.equal(bombardment('ship', 6, 51, 'torpedo'), 1)
  assert.equal(bombardment('ship', 6, 51), 0)
  assert.equal(bombardment('dump', 471, 66), 75)
  assert.equal(bombardment('convoy', 500, 66), 50)
  assert.throws(() => bombardment('port', 6, 11, 'torpedo'))
  assert.throws(() => bombardment('truck', 19, 19))
  assert.throws(() => strafing(10, 70))
  assert.equal(strafing(15, 66), 2)
  assert.equal(strafing(15, 66, -1), 1)
  assert.deepEqual(flakResult(1, false, true, 23, 66, 66), { destroyed: 0, aborted: 0 })
  assert.deepEqual(flakResult(1, false, true, 24, 66, 66), { destroyed: 1, aborted: 1 })
  assert.deepEqual(flakResult(37, false, false, 1, 66, 66), { destroyed: 5, aborted: 7 })
  assert.deepEqual(flakResult(37, true, false, 1, 66), { destroyed: 3, aborted: 0 })
  const rolls = Array.from({ length: 36 }, (_, i) => 11 + 10 * Math.floor(i / 6) + i % 6)
  for (const target of ['personnel', 'fort', 'rail', 'road', 'port', 'dump', 'convoy'] as const) {
    for (const roll of rolls) {
      let previous = 0
      for (let column = 1; column <= 11; column++) {
        const value = bombardment(target, column, roll, 'column')
        assert.equal(bombardment(target, column * 2, roll, 'barrage'), value)
        assert.ok(value >= previous)
        previous = value
      }
    }
  }
})

test('§§45.14–24 mandatory contact, initiative, first fire and no fire from a downed fighter', () => {
  let s = add(add(setup(), 'axis', 'fighter', ['a']), 'cw', 'fighter', ['b'], { maneuver: 34 })
  s = combat(fly(fly(s, 'axis', ['a'], 'capO'), 'cw', ['b'], 'capD'))
  assert.throws(() => advance(s), /opposed CAP/)
  s = act(s, 'aircombat.encounter', 'referee', { at })
  const pairs = [{ attacker: 'a', defender: 'b' }]
  assert.throws(() => act(s, 'aircombat.match', 'cw', { pairs }))
  assert.throws(() => act(s, 'aircombat.match', 'axis', { pairs: [] }))
  assert.throws(() => act(s, 'air.abort', 'cw', { planes: ['b'] }))
  s = act(s, 'aircombat.match', 'axis', { pairs })
  assert.throws(() => advance(s), /matchups/)
  assert.throws(() => act(s, 'aircombat.fire', 'referee', { attacker: 13 }), /Roll for b/)
  assert.deepEqual(fight(s)?.line, pairs)
  s = act(s, 'aircombat.fire', 'referee', { attacker: 12 })
  assert.equal(fight(s), null)
  assert.equal(plane(s, 'b').damage, 'shot')
  assert.equal(plane(s, 'a').damage, null)
  assert.throws(() => act(s, 'aircombat.fire', 'referee', { attacker: 12 }))
  assert.equal(advance(s).phase, 'suppression')
})

test('§§45.19, 45.24, 45.31–36 only one reply to a pileup, then excess fighters face the bomber formation', () => {
  const bombers = ['b1', 'b2', 'b3', 'b4', 'b5', 'b6']
  let s = add(add(add(setup(), 'axis', 'fighter', ['a1', 'a2']), 'cw', 'fighter', ['escort']), 'cw', 'bomber', bombers)
  s = fly(fly(fly(s, 'axis', ['a1', 'a2'], 'capO'), 'cw', ['escort'], 'capD'), 'cw', bombers, 'bombing', { objective: 'fort' })
  s = act(combat(s), 'aircombat.encounter', 'referee', { at })
  const pairs = ['a1', 'a2'].map(attacker => ({ attacker, defender: 'escort' }))
  s = act(s, 'aircombat.match', 'axis', { pairs })
  assert.throws(() => act(s, 'aircombat.fire', 'referee', { attacker: 11 }), /Roll for escort/)
  s = act(s, 'aircombat.fire', 'referee', { defender: 66, attacker: 66 })
  s = act(s, 'aircombat.fire', 'referee', { attacker: 66 })
  assert.equal(fight(s)?.wave, 'screen')
  assert.equal(fight(s)?.excess, 1)
  assert.equal(fight(s)?.formation.b1, 1)
  assert.throws(() => act(s, 'aircombat.match', 'axis', { pairs: pairs.map(p => ({ ...p, defender: 'b1' })) }))
  s = act(s, 'aircombat.match', 'axis', { pairs: [{ attacker: 'a1', defender: 'b1' }] })
  s = act(s, 'aircombat.fire', 'referee', { defender: 66, attacker: 21 })
  assert.equal(fight(s), null)
  assert.equal(plane(s, 'b1').flight?.status, 'flying')
  assert.throws(() => act(s, 'aircombat.encounter', 'referee', { at }), /twice/)
  assert.equal(advance(s).phase, 'suppression')
})

test('§45.14 no defensive patrol initiates, so both missions are canceled', () => {
  const s = add(add(setup(), 'axis', 'fighter', ['a']), 'cw', 'bomber', ['b'])
  const contact = combat(fly(fly(s, 'axis', ['a'], 'capD'), 'cw', ['b'], 'bombing', { objective: 'fort' }))
  const back = act(contact, 'aircombat.encounter', 'referee', { at })
  assert.equal(plane(back, 'a').flight?.status, 'aborted')
  assert.equal(plane(back, 'b').flight?.status, 'aborted')
  assert.equal(fight(back), null)
})

test('§§40.74–75, 46.24–27 suppression precedes flak, heavy guns still fire, losses precede aborts', () => {
  const support = ['f1', 'f2', 'f3']
  let s = add(add(setup(), 'axis', 'fighter', support), 'axis', 'bomber', ['b1', 'b2', 'b3'])
  s = act(s, 'unit.add', 'cw', { id: 'battery', hex: at, toe: 3, kind: 'gun', cpa: 10, stock: { ammo: 5 } })
  s = combat(fly(fly(s, 'axis', support, 'suppression'), 'axis', ['b1', 'b2', 'b3'], 'bombing', { objective: 'fort' }))
  s = advance(s)
  assert.throws(() => advance(s), /suppression/)
  s = act(s, 'aircombat.suppress', 'axis', { at })
  assert.equal(s.registers.aircombat.last?.amount, 1)
  s = advance(s)
  const guns = [{ unit: 'battery', toe: 1, rating: 1 }]
  const order = { against: 'b1', guns, kill: 66, abort: 66, priority: ['b3', 'b1'] }
  assert.throws(() => act(s, 'aircombat.flak', 'cw', { ...order, against: 'f1' }))
  const light = act(s, 'aircombat.flak', 'cw', order)
  assert.equal(light.units.battery.stock.ammo, 3)
  assert.equal(plane(light, 'b3').flight?.status, 'flying')
  assert.throws(() => act(light, 'aircombat.flak', 'cw', order), /already/)
  s = act(s, 'aircombat.flak', 'cw', { ...order, guns: [{ ...guns[0], heavy: true }] })
  assert.equal(s.units.battery.stock.ammo, 3)
  assert.equal(plane(s, 'b3'), undefined)
  assert.equal(plane(s, 'b1').flight?.status, 'aborted')
  assert.equal(plane(s, 'b2').flight?.status, 'flying')
})

test('§41.35 surviving bombload destroys a percentage of every commodity exactly once', () => {
  let s = add(setup(), 'axis', 'bomber', ['b'])
  s = act(s, 'supply.add', 'cw', { id: 'stock', kind: 'dump', hex: at, stock: { fuel: 100, ammo: 15, water: 5, stores: 10 } })
  s = missions(fly(s, 'axis', ['b'], 'bombing', { objective: 'dump' }))
  assert.throws(() => advance(s), /remaining flight/)
  const strike = { planes: ['b'], target: 'stock', roll: 66 }
  assert.throws(() => act(s, 'aircombat.strike', 'axis', { ...strike, planes: ['b', 'b'] }))
  s = act(s, 'aircombat.strike', 'axis', strike)
  assert.deepEqual(s.depots.stock.stock, { fuel: 90, ammo: 13, water: 4, stores: 9 })
  assert.throws(() => act(s, 'aircombat.strike', 'axis', strike))
  assert.ok(s.bombarded.includes(at))
  s = advance(advance(s))
  assert.equal(s.phase, 'airMaintenance')
  assert.equal(plane(s, 'b').flight, null)
  assert.equal(plane(s, 'b').loaded, false)
})

test('§§41.31, 41.91–92 pins affect the active player through its half of the stage', () => {
  let s = add(add(setup(), 'axis', 'bomber', ['a']), 'cw', 'bomber', ['b'])
  for (const side of ['axis', 'cw'] as const) {
    s = act(s, 'unit.add', side, { id: side, hex: at, kind: 'infantry', toe: 4, cpa: 10 })
  }
  s = missions(fly(fly(s, 'axis', ['a'], 'bombing', { objective: 'personnel' }), 'cw', ['b'], 'bombing', { objective: 'personnel' }))
  s = act(s, 'aircombat.strike', 'axis', { planes: ['a'], roll: 66 })
  s = act(s, 'aircombat.strike', 'cw', { planes: ['b'], roll: 66 })
  assert.ok(s.units.axis.airPinned && s.units.cw.airPinned)
  s.phase = 'reserve'
  s.phasing = 'cw'
  aircombat.enter!(s)
  assert.ok(!s.units.axis.airPinned && s.units.cw.airPinned)
  s.phase = 'stageEnd'
  aircombat.leave!(s)
  assert.equal(s.units.cw.airPinned, false)
})

test('§40.63 a strafing result is a count of dice and grounds that many planes for repair', () => {
  let s = add(add(setup(), 'axis', 'fighter', ['a']), 'cw', 'fighter', ['f1', 'f2', 'f3'])
  s = missions(fly(s, 'axis', ['a'], 'strafing', { target: 'C2626', objective: 'grounded' }))
  const strike = { planes: ['a'], target: 'cwField', strafe: 66, priority: ['f2', 'f3'] }
  assert.throws(() => act(s, 'aircombat.strike', 'axis', strike), /secondary dice/)
  s = act(s, 'aircombat.strike', 'axis', { ...strike, dice: [2] })
  assert.equal(plane(s, 'f1').damage, null)
  assert.equal(plane(s, 'f2').damage, 'strafed')
  assert.equal(plane(s, 'f3').damage, 'strafed')
  assert.equal(capacity(s, s.registers.air.bases.cwField), 6)
})

test('§42.2 reports reveal armor before infantry and permit two TOE of uncertainty', () => {
  assert.equal(reconnaissance(28, 6), 'all')
  let s = add(setup(), 'cw', 'bomber', ['scout'])
  for (const kind of ['infantry', 'armor']) s = act(s, 'unit.add', 'axis', { id: kind, hex: at, kind, toe: 4, cpa: 10 })
  s = missions(fly(s, 'cw', ['scout'], 'recon'))
  const report = (unit: string, toe: number) => act(s, 'aircombat.recon', 'cw', { at, roll: 3, reports: [{ unit, toe }] })
  assert.throws(() => report('infantry', 4), /armor first/)
  assert.throws(() => report('armor', 1), /within two/)
  const resolved = report('armor', 6)
  assert.deepEqual(resolved.registers.aircombat.recon, [{ side: 'cw', target: at, reveals: [{ kind: 'armor', toe: 6 }] }])
  assert.equal(advance(resolved).phase, 'airReturn')
})

test('§§41.65–73, 42.53 search unlocks a single combined convoy strike only after mandatory flak', () => {
  assert.equal(navalReconnaissance(3, 22), true)
  assert.equal(navalReconnaissance(3, 23), false)
  let s = add(setup(), 'cw', 'bomber', ['scout', 'bomb', 'torpedo'])
  s = act(s, 'shipping.capacity', 'axis', { turn: 2, roll: 4 })
  s = act(s, 'shipping.plan', 'axis', { turn: 2, loads: [{ lane: 2, stage: 1, ammo: 250 }] })
  s.phase = 'airDesignation'
  s = act(s, 'air.designate', 'cw', { squadrons: ['cwbomber'], role: 'strategic' })
  s.phase = 'strategicAssignment'
  s = fly(s, 'cw', ['scout'], 'recon', { target: '2' })
  s.phase = 'convoySchedule'
  s = advance(s)
  assert.equal(s.phase, 'convoyRecon')
  assert.throws(() => advance(s), /remaining flight/)
  const miss = act(s, 'aircombat.recon', 'cw', { at: '2', roll: 13 })
  assert.equal(convoyReport(miss, 2), null)
  const lane = { objective: 'convoy', target: '2' }
  assert.throws(() => fly(advance(miss), 'cw', ['bomb'], 'bombing', lane), /located/)
  s = act(s, 'aircombat.recon', 'cw', { at: '2', roll: 12 })
  assert.deepEqual(convoyReport(s, 2), { size: 'small' })
  assert.equal(convoyAA(s, 2), 1)
  s = fly(fly(advance(s), 'cw', ['bomb'], 'bombing', lane), 'cw', ['torpedo'], 'torpedo', lane)
  s = advance(s)
  assert.equal(s.phase, 'convoyBattle')
  const strike = { planes: ['bomb', 'torpedo'], roll: 34 }
  assert.throws(() => act(s, 'aircombat.strike', 'cw', strike), /convoy flak/)
  s = act(s, 'aircombat.flak', 'axis', { against: 'bomb', kill: 11, abort: 11 })
  assert.throws(() => act(s, 'aircombat.strike', 'cw', { ...strike, planes: ['bomb'] }), /Total all/)
  s = act(s, 'aircombat.strike', 'cw', strike)
  assert.equal(s.registers.shipping.convoys[0].strike, 5)
  assert.equal(s.registers.shipping.convoys[0].loads[0].ammo, 237)
  assert.equal(advance(s).registers.shipping.convoys[0].sailed, true)
})

test('§§40.23–26, 45.11 an idle offensive patrol of three has to cover an adjacent mission', () => {
  const patrol = ['a1', 'a2', 'a3']
  let s = add(add(setup(), 'axis', 'fighter', patrol), 'cw', 'bomber', ['b'])
  s = fly(fly(s, 'axis', patrol, 'capO', { target: 'C2322' }), 'cw', ['b'], 'bombing', { objective: 'fort' })
  s = combat(s)
  assert.throws(() => advance(s), /opposed CAP/)
  assert.throws(() => act(s, 'aircombat.encounter', 'referee', { at }), /Include an offensive patrol/)
  assert.throws(() => act(s, 'aircombat.encounter', 'referee', { at: 'C2327', adjacent: patrol }), /adjacent zone/)
  s = act(s, 'aircombat.encounter', 'referee', { at, adjacent: patrol })
  const pairs = patrol.map(attacker => ({ attacker, defender: 'b' }))
  s = act(s, 'aircombat.match', 'axis', { pairs })
  s = act(s, 'aircombat.fire', 'referee', { defender: 66, attacker: 11 })
  assert.equal(plane(s, 'b'), undefined)
  assert.equal(fight(s), null)
  assert.equal(advance(s).phase, 'suppression')
})

test('§40.27 erratum permits repeated contact at different hexes, including on the return journey', () => {
  let s = add(add(setup(), 'axis', 'fighter', ['out', 'back']), 'cw', 'bomber', ['b'])
  s = act(s, 'unit.add', 'axis', { id: 'u', hex: at, toe: 4, cpa: 10, kind: 'infantry' })
  s = fly(fly(s, 'axis', ['out'], 'capO', { target: 'C2321' }), 'axis', ['back'], 'capO', { target: 'C2325' })
  s = combat(fly(s, 'cw', ['b'], 'bombing', { objective: 'personnel' }))
  const intercept = { side: 'axis', mission: 'flight-b' }
  s = act(s, 'aircombat.encounter', 'referee', { at: 'C2321', intercept })
  s = act(s, 'aircombat.match', 'axis', { pairs: [{ attacker: 'out', defender: 'b' }] })
  s = act(s, 'aircombat.fire', 'referee', { defender: 66, attacker: 66 })
  assert.throws(() => act(s, 'aircombat.encounter', 'referee', { at: 'C2321', intercept }), /one interception/)
  s = advance(advance(advance(s)))
  s = act(s, 'aircombat.strike', 'cw', { planes: ['b'], roll: 66 })
  assert.ok(s.units.u.airPinned)
  s = advance(s)
  s = act(s, 'aircombat.encounter', 'referee', { at: 'C2325', intercept })
  assert.throws(() => act(s, 'air.return', 'cw', { planes: ['b'] }), /engagement/)
  s = act(s, 'aircombat.match', 'axis', { pairs: [{ attacker: 'back', defender: 'b' }] })
  s = act(s, 'aircombat.fire', 'referee', { defender: 66, attacker: 11 })
  assert.equal(plane(s, 'b'), undefined)
  assert.ok(s.units.u.airPinned)
  assert.equal(advance(s).phase, 'airMaintenance')
})

test('§45.7 tank and ordnance jettison affect maneuver immediately, lost ordnance cannot be dropped', () => {
  let s = add(setup(), 'axis', 'fighter', ['a'], { range: 30, extendedRange: 60, extendedManeuver: 23 })
  s = add(s, 'cw', 'fighter', ['b'], { kind: 'fighterBomber', bombs: 15, loadedManeuver: 21, capabilities: ['bombing'] })
  s = combat(fly(fly(s, 'axis', ['a'], 'capO', { tanks: true }), 'cw', ['b'], 'bombing', { objective: 'personnel' }))
  s = act(s, 'aircombat.encounter', 'referee', { at })
  s = act(s, 'aircombat.match', 'axis', { pairs: [{ attacker: 'a', defender: 'b' }] })
  assert.equal(effectiveManeuver(plane(s, 'a')), 23)
  assert.equal(effectiveManeuver(plane(s, 'b')), 21)
  s = act(s, 'aircombat.jettison', 'axis', { plane: 'a', load: 'tanks' })
  s = act(s, 'aircombat.jettison', 'cw', { plane: 'b', load: 'bombs' })
  assert.equal(effectiveManeuver(plane(s, 'a')), 30)
  assert.equal(effectiveManeuver(plane(s, 'b')), 30)
  assert.throws(() => act(s, 'aircombat.jettison', 'axis', { plane: 'a', load: 'tanks' }))
  s = act(s, 'aircombat.fire', 'referee', { defender: 66, attacker: 66 })
  assert.equal(plane(s, 'b').flight?.status, 'aborted')
  s = advance(advance(advance(advance(s))))
  assert.equal(s.phase, 'airReturn')
  assert.throws(() => advance(s), /diversion or crash/)
})

test('§§41.44–49 nighttime search, flak shift, day before night and halved bombload', () => {
  let s = add(add(setup(), 'axis', 'fighter', ['a'], { nightFighter: true }), 'cw', 'bomber', ['day', 'night'], { bombs: 31 })
  const target = 'C4807'
  s = fly(s, 'axis', ['a'], 'capO', { target, night: true })
  s = fly(s, 'cw', ['day'], 'bombing', { target, objective: 'port' })
  s = combat(fly(s, 'cw', ['night'], 'bombing', { target, objective: 'port', night: true }))
  assert.throws(() => act(s, 'aircombat.encounter', 'referee', { at: target, night: true }), /search die/)
  s = act(s, 'aircombat.encounter', 'referee', { at: target, night: true, search: { axisfighter: 4 } })
  assert.equal(plane(s, 'a').flight?.status, 'aborted')
  s = advance(advance(s))
  s = act(s, 'aircombat.flak', 'axis', { against: 'night', fixedLight: 4, kill: 66, abort: 66 })
  assert.throws(() => act(s, 'aircombat.flak', 'axis', { against: 'day', fixedLight: 4, kill: 11, abort: 11 }), /Daytime/)
  s = advance(s)
  const strike = { planes: ['night'], target: 'tobruk', roll: 56 }
  assert.throws(() => act(s, 'aircombat.strike', 'cw', strike), /day missions/)
  s = act(s, 'aircombat.strike', 'cw', { ...strike, planes: ['day'] })
  assert.equal(portInfo(s, 'tobruk').damage, 1)
  s = act(s, 'aircombat.strike', 'cw', strike)
  assert.equal(portInfo(s, 'tobruk').damage, 1)
  assert.equal(s.registers.aircombat.last?.amount, 0)
})

test('§§41.39, 55.2 harbor mining uses the average capacity of six bombers', () => {
  const ids = ['b1', 'b2', 'b3', 'b4', 'b5', 'b6']
  let s = add(setup(), 'cw', 'bomber', ids)
  s = missions(fly(s, 'cw', ids, 'mining', { target: 'C4807', objective: 'mines' }))
  const run = { planes: ids, target: 'tobruk', dice: [3] }
  assert.throws(() => act(s, 'aircombat.strike', 'cw', { ...run, planes: ids.slice(1) }), /six bombers/)
  const miss = act(s, 'aircombat.strike', 'cw', { ...run, dice: [4] })
  assert.equal(portInfo(miss, 'tobruk').mines, 0)
  s = act(s, 'aircombat.strike', 'cw', run)
  assert.equal(portInfo(s, 'tobruk').mines, 1)
  assert.equal(portInfo(s, 'tobruk').damage, 0)
})

test('§44.18 Malta redeployment conserves both kinds of AA and reinforcement debits the monthly pool', () => {
  let s = act(setup(), 'air.base', 'cw', { id: 'base1', hex: 'Luqa', region: 'malta' })
  s = act(s, 'air.base', 'cw', { id: 'base2', hex: 'Hal Far', region: 'malta' })
  s = act(s, 'forces.pool', 'cw', { id: 'guns', kind: 'gun', model: 'HAA', aa: 'heavy', total: 10, limit: 3 })
  const allocate = (base: string, light: number, heavy = 0) => act(s, 'aircombat.maltaAA', 'cw', { allocations: [{ base, light, heavy }] })
  assert.throws(() => allocate('base1', 18), /allowance/)
  s = allocate('base1', 17)
  s.phase = 'reorganization'
  const order = { base: 'base1', pool: 'guns', weight: 'heavy' }
  s = act(s, 'aircombat.divert', 'cw', order)
  assert.equal(s.registers.forces.pools.guns.remaining, 9)
  assert.throws(() => act(s, 'aircombat.divert', 'cw', order), /month/)
  assert.throws(() => allocate('base2', 21), /existing/)
  s = allocate('base2', 17, 4)
  s.phase = 'stageEnd'
  aircombat.leave!(s)
  assert.deepEqual(s.registers.aircombat.malta.batteries, { 'Hal Far': { light: 17, heavy: 4 } })
})

test('§44.24 a Malta raid must resolve the airfield’s AA before bombing and removes temporary aircraft afterward', () => {
  let s = act(setup(), 'air.base', 'cw', { id: 'base1', hex: 'Luqa', region: 'malta' })
  s = act(s, 'aircombat.maltaAA', 'cw', { allocations: [{ base: 'base1', light: 1 }] })
  s = act(s, 'air.base', 'axis', { id: 'axisField', hex: 'Sicily', region: 'sicily' })
  s = add(s, 'axis', 'bomber', ['raid'])
  s.phase = 'airDesignation'
  s = act(s, 'air.designate', 'axis', { squadrons: ['axisbomber'], role: 'strategic' })
  s = act(advance(s), 'air.commit', 'axis', { level: 2, dice: [1, 1] })
  assert.equal(plane(s, 'Malta-1').temporary, true)
  s = fly(advance(s), 'axis', ['raid', 'Malta-1'], 'bombing', { target: 'Luqa', objective: 'airfield' })
  s = advance(s)
  const strike = { planes: ['raid', 'Malta-1'], target: 'base1', roll: 66 }
  assert.throws(() => act(s, 'aircombat.strike', 'axis', strike), /Maltese flak/)
  s = act(s, 'aircombat.flak', 'cw', { against: 'raid', kill: 11, abort: 11 })
  s = act(s, 'aircombat.strike', 'axis', strike)
  assert.equal(capacity(s, s.registers.air.bases.base1), 5)
  assert.throws(() => act(s, 'aircombat.encounter', 'referee', { at: 'Luqa' }))
  s = advance(s)
  assert.equal(plane(s, 'Malta-1'), undefined)
  assert.ok(plane(s, 'raid'))
})

function board(s: Game, seed = 42) {
  s.world = { seed, draws: 0, control: {} }
  return s
}
function command(s: Game, actor: Side, name: string, data: object) {
  const play = [...autoCombat.plays, ...autoAir.plays].find(p => p.name === name)!
  assert.ok(play.phases.includes(s.phase) && (!play.available || play.available(s, actor)))
  play.run(s, actor, data)
}
function resolve(s: Game) {
  autoCombat.auto!(s)
  autoAir.auto!(s)
  const next = advance(s)
  autoCombat.enter!(next)
  return next
}

test('§§40, 45 locked commander orders automatically resolve both waves with deterministic rolls', () => {
  const patrol = ['a', 'b', 'c'], raid = ['r1', 'r2', 'r3']
  let s = board(add(add(add(setup(), 'axis', 'fighter', patrol), 'cw', 'fighter', ['f']), 'cw', 'bomber', raid))
  s.phase = 'airAssignment'
  command(s, 'axis', 'air.assign', { id: 'patrol', planes: patrol, mission: 'capO', target: at })
  command(s, 'cw', 'air.assign', { id: 'escort', planes: ['f'], mission: 'capD', target: at })
  command(s, 'cw', 'air.assign', { id: 'strike', planes: raid, mission: 'bombing', target: at, objective: 'fort' })
  s = combat(s)
  assert.throws(() => command(s, 'axis', 'aircombat.patrol', { flight: 'patrol', engage: false }), /cannot decline/)
  assert.throws(() => command(s, 'axis', 'aircombat.patrol', { flight: 'patrol', dice: [1, 1] }))
  assert.throws(() => command(s, 'cw', 'aircombat.patrol', { flight: 'patrol' }), /no such flight/)
  command(s, 'axis', 'aircombat.patrol', { flight: 'patrol', pursue: true, focus: true })
  const copy = structuredClone(s)
  const first = resolve(s), second = resolve(copy)
  assert.deepEqual(first, second)
  assert.equal(first.phase, 'suppression')
  assert.equal(fight(first), null)
  assert.ok(first.world!.draws >= 4)
  const log = first.world!.aircombat!.reports.axis
  assert.ok(log.some(item => item.models?.includes('He111')))
  assert.deepEqual(log, first.world!.aircombat!.reports.cw)
  const returned = resolve(resolve(resolve(resolve(first))))
  assert.equal(returned.phase, 'airMaintenance')
  assert.ok(!Object.values(returned.registers.air.planes).some(p => !p.damage && p.flight))
})

test('§46.11 live Bofors guns spend two ammo per firing TOE, then take flak-destruction losses', () => {
  let s = board(add(setup(), 'axis', 'bomber', ['a', 'b', 'c'], { bombs: 320 }))
  const battery = addCounter(s, 'unit:cw:1-laa', at)
  battery.stock.ammo = 12
  s = combat(fly(s, 'axis', ['a', 'b', 'c'], 'bombing', { objective: 'flak' }))
  s = resolve(resolve(s))
  assert.throws(() => command(s, 'cw', 'aircombat.battery', { unit: battery.id, limit: 7 }), /strength points/)
  const held = structuredClone(s)
  command(held, 'cw', 'aircombat.battery', { unit: battery.id, limit: 0 })
  assert.equal(resolve(held).units[battery.id].stock.ammo, 12)
  s = resolve(s)
  assert.equal(s.phase, 'airMission')
  assert.equal(s.units[battery.id].stock.ammo, 0)
  assert.equal(s.world!.aircombat!.reports.axis.find(item => item.kind === 'flak')?.points, 6)
  s = resolve(s)
  assert.ok(s.units[battery.id].toe < 6)
  assert.equal(counterBlocks(s, s.units[battery.id]).reduce((n, b) => n + b.points, 0), s.units[battery.id].toe)
})

test('§40.27 interceptions require an actual route crossing, never a declared map fact', () => {
  let s = board(add(add(setup(), 'axis', 'fighter', ['a']), 'cw', 'bomber', ['b']))
  s.phase = 'airAssignment'
  command(s, 'axis', 'air.assign', { id: 'sweep', planes: ['a'], mission: 'capO', target: 'C2424' })
  command(s, 'cw', 'air.assign', { id: 'raid', planes: ['b'], mission: 'bombing', objective: 'fort', target: at, via: ['C2424'] })
  s = combat(s)
  assert.throws(() => command(s, 'axis', 'aircombat.intercept', { flight: 'sweep', at, path: ['C2424'] }))
  assert.throws(() => command(s, 'axis', 'aircombat.intercept', { flight: 'sweep', at }), /Outside the patrol/)
  command(s, 'axis', 'aircombat.intercept', { flight: 'sweep', at: 'C2424' })
  const clear = structuredClone(s)
  clear.world!.airRoutes![plane(clear, 'b').flight!.id] = ['C2526', 'C2425', 'C2324', at]
  assert.equal(resolve(clear).world!.draws, 0)
  const contacted = resolve(s)
  assert.equal(contacted.world!.aircombat!.reports.cw[0].at, 'C2424')
  assert.deepEqual(contacted.registers.aircombat.intercepted, ['a'])
})

test('§§40.53, 41.35, R-171 abstract bombing shares a percentage across all supply counters in the hex', () => {
  let s = add(fixture('setup', { phasing: null, mode: 'air' }), 'axis', 'bomber', ['a'], { bombs: 500 })
  for (const id of ['d1', 'd2']) s = act(s, 'supply.add', 'cw', { id, kind: 'regular', hex: at })
  s = board(fly(s, 'axis', ['a'], 'bombing', { objective: 'dump' }))
  const data = { flight: 'flight-a', target: 1 }
  assert.throws(() => command(s, 'axis', 'aircombat.target', { ...data, roll: 66 }))
  assert.throws(() => command(s, 'axis', 'aircombat.target', { ...data, target: 'bogus' }), /outside assigned/)
  assert.throws(() => command(s, 'axis', 'aircombat.target', { ...data, target: 'd1' }), /outside assigned/)
  assert.equal(s.world!.draws, 0)
  const before = s.depots.d1.stock.fuel
  command(s, 'axis', 'aircombat.target', data)
  s = missions(s)
  assert.ok(!autoCombat.plays.find(p => p.name === 'aircombat.target')!.phases.includes(s.phase))
  s = resolve(s)
  assert.ok(s.depots.d1.stock.fuel < before)
  assert.deepEqual(s.depots.d1.stock, s.depots.d2.stock)
  assert.equal(s.world!.aircombat!.reports.cw[0].models, undefined)
  assert.deepEqual(s.world!.aircombat!.reports.axis[0].models, ['He111'])
})

test('§§40.92, 45.7, R-197 canonical model cards select the day, night and fighter-bomber ratings', () => {
  const s = add(setup(), 'axis', 'fighter', ['a'], {
    model: 'aircraft:de:bf-110', kind: 'fighterBomber', maneuver: 32, loadedManeuver: 28, bombs: 5,
    capabilities: ['capO', 'bombing'], nightFighter: true,
  })
  const fighter = fly(s, 'axis', ['a'], 'capO')
  const bomber = combat(fly(s, 'axis', ['a'], 'bombing', { objective: 'fort' }))
  const night = fly(s, 'axis', ['a'], 'capO', { night: true })
  assert.equal(effectiveManeuver(plane(fighter, 'a')), 30)
  assert.equal(effectiveManeuver(plane(night, 'a')), 32)
  assert.equal(effectiveManeuver(plane(bomber, 'a')), 28)
  assert.equal(effectiveManeuver({ ...plane(fighter, 'a'), model: 'aircraft:cw:blenheim-mk-ivf' }), 28)
})

test('§42.24 the owner can preselect a bounded estimate without choosing the opposing search result', () => {
  const scouts = Array.from({ length: 8 }, (_, i) => 's' + i)
  let s = add(setup(), 'cw', 'bomber', scouts)
  s = act(s, 'unit.add', 'axis', { id: 'inf', hex: at, kind: 'infantry', toe: 4, cpa: 10 })
  s = act(s, 'unit.add', 'axis', { id: 'truck', hex: at, kind: 'truck', toe: 35, cpa: 10 })
  s = board(missions(fly(s, 'cw', scouts, 'recon')))
  assert.throws(() => command(s, 'axis', 'aircombat.estimate', { unit: 'inf', offset: 3 }))
  command(s, 'axis', 'aircombat.estimate', { unit: 'inf', offset: -2 })
  s = resolve(s)
  assert.deepEqual(s.registers.aircombat.recon, [{ side: 'cw', target: at, reveals: [{ kind: 'infantry', toe: 2 }] }])
  assert.equal(s.units.inf.toe, 4)
  assert.deepEqual(s.world!.aircombat!.reports.axis, [])
})

test('§§41.65–73, 42.53 automatic convoy search, lane flak and one combined percentage run in order', () => {
  const scouts = Array.from({ length: 8 }, (_, i) => 's' + i)
  let s = add(setup(), 'cw', 'bomber', [...scouts, 'bomb', 'torpedo'])
  s = act(s, 'shipping.capacity', 'axis', { turn: 2, roll: 4 })
  s = act(s, 'shipping.plan', 'axis', { turn: 2, loads: [{ lane: 2, stage: 1, ammo: 250 }] })
  s.phase = 'airDesignation'
  s = act(s, 'air.designate', 'cw', { squadrons: ['cwbomber'], role: 'strategic' })
  s.phase = 'strategicAssignment'
  s = fly(s, 'cw', scouts, 'recon', { target: '2' })
  s.phase = 'convoySchedule'
  s = resolve(board(advance(s)))
  assert.deepEqual(convoyReport(s, 2), { size: 'small' })
  const lane = { objective: 'convoy', target: '2' }
  s = fly(fly(s, 'cw', ['bomb'], 'bombing', lane), 'cw', ['torpedo'], 'torpedo', lane)
  s = resolve(advance(s))
  assert.deepEqual(s.world!.aircombat!.reports.cw.map(r => r.kind), ['navalRecon', 'flak', 'convoy'])
  assert.equal(s.world!.aircombat!.reports.cw.at(-1)!.result, s.registers.shipping.convoys[0].strike)
  assert.ok(s.registers.shipping.convoys[0].sailed)
})

test('§41.85, R-111 Map A Tripoli has 26 fixed heavy points subject to ammunition', () => {
  let s = add(setup(), 'cw', 'bomber', ['raid'])
  s = act(s, 'supply.add', 'axis', { id: 'dump', kind: 'dump', hex: 'Tripoli', stock: { ammo: 60 } })
  s = board(combat(fly(s, 'cw', ['raid'], 'bombing', { target: 'Tripoli', objective: 'port' })))
  s = resolve(resolve(resolve(s)))
  assert.equal(s.world!.aircombat!.reports.cw.find(r => r.kind === 'flak')?.points, 26)
  assert.equal(s.depots.dump.stock.ammo, 8)
})

test('§40.75 even unaccompanied suppressors draw fire from the neutralized light points', () => {
  const patrol = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6']
  let s = board(add(setup(), 'axis', 'fighter', patrol))
  const battery = addCounter(s, 'unit:cw:1-laa', at)
  battery.stock.ammo = 12
  s = resolve(resolve(combat(fly(s, 'axis', patrol, 'suppression'))))
  assert.equal(s.phase, 'flak')
  assert.equal(s.units[battery.id].stock.ammo, 8)
  assert.equal(resolve(s).units[battery.id].stock.ammo, 8)
})

test('§41.31 a tank costs two pin results and ground crews are ineligible', () => {
  let s = add(setup(), 'axis', 'bomber', ['b'], { bombs: 100 })
  s = act(s, 'unit.add', 'cw', { id: 'crew', hex: at, kind: 'sgsu', toe: 1, cpa: 10 })
  s = act(s, 'unit.add', 'cw', { id: 'tank', hex: at, kind: 'armor', toe: 3, cpa: 10 })
  s = missions(fly(s, 'axis', ['b'], 'bombing', { objective: 'personnel' }))
  assert.equal(bombardment('personnel', 100, 66), 2)
  s = act(s, 'aircombat.strike', 'axis', { planes: ['b'], roll: 66 })
  assert.ok(s.units.tank.airPinned)
  assert.ok(!s.units.crew.airPinned)
})

test('§§3.62, 36.18 an unstaffed strip fires intrinsic flak without exposing the aircraft count', () => {
  let s = add(setup(), 'axis', 'fighter', ['f'])
  s = act(s, 'air.base', 'cw', { id: 'strip', hex: at, kind: 'strip' })
  s = board(combat(fly(s, 'axis', ['f'], 'strafing', { objective: 'grounded' })))
  s = resolve(resolve(resolve(s)))
  assert.deepEqual(s.world!.aircombat!.reports.axis[0].models, ['Hurricane'])
  assert.equal(s.world!.aircombat!.reports.cw[0].points, 1)
  assert.equal(s.world!.aircombat!.reports.cw[0].models, undefined)
})

test('§§25.23, 41.31–35 fortifications protect dumps while the level-two personnel erratum takes precedence', () => {
  let s = add(setup(), 'axis', 'bomber', ['a', 'b'], { bombs: 40 })
  s = act(s, 'unit.add', 'cw', { id: 'men', hex: at, kind: 'infantry', toe: 3, cpa: 10 })
  s = act(s, 'supply.add', 'cw', { id: 'dump', hex: at, kind: 'dump', stock: { fuel: 100 } })
  s = act(s, 'engineering.site', 'cw', { hex: at, terrain: 'clear', fort: 2 })
  s = missions(fly(fly(s, 'axis', ['a'], 'bombing', { objective: 'dump' }), 'axis', ['b'], 'bombing', { objective: 'personnel' }))
  s = act(s, 'aircombat.strike', 'axis', { planes: ['a'], target: 'dump', roll: 66 })
  assert.equal(s.depots.dump.stock.fuel, 100)
  s = act(s, 'aircombat.strike', 'axis', { planes: ['b'], roll: 66 })
  assert.ok(s.units.men.airPinned)
})

test('§45.0 a first-shot kill consumes only its own two dice', () => {
  let s = add(add(setup(), 'axis', 'fighter', ['a']), 'cw', 'fighter', ['b'])
  s = resolve(board(combat(fly(fly(s, 'axis', ['a'], 'capO'), 'cw', ['b'], 'capD')), 7))
  assert.equal(s.world!.draws, 2)
  assert.deepEqual(s.world!.aircombat!.reports.cw[0].rolls, [11])
  assert.equal(plane(s, 'b').damage, 'shot')
  assert.equal(plane(s, 'a').damage, null)
})

test('§41.36 destroying a one-level strip costs ten percent of grounded planes even on a four-level hit', () => {
  const fighters = Array.from({ length: 10 }, (_, i) => 'F' + i)
  let s = act(setup(), 'air.base', 'cw', { id: 'cwField', hex: at, kind: 'strip' })
  s = add(add(s, 'cw', 'fighter', fighters), 'axis', 'bomber', ['b'], { bombs: 500 })
  s = missions(fly(s, 'axis', ['b'], 'bombing', { objective: 'airfield' }))
  assert.equal(bombardment('airfield', 500, 66), 4)
  s = act(s, 'aircombat.strike', 'axis', { planes: ['b'], target: 'cwField', roll: 66 })
  assert.equal(capacity(s, s.registers.air.bases.cwField), 0)
  assert.equal(fighters.filter(id => plane(s, id)).length, 9)
})

test('§§40.18, 45.65 count a combat kill only after fighter recovery and preserve earned ratings above six', () => {
  let s = add(add(setup(), 'axis', 'fighter', ['a']), 'cw', 'fighter', ['b'])
  s = act(s, 'supply.add', 'cw', { id: 'kit', kind: 'dump', hex: 'C2626', stock: { stores: 1, fuel: 1 } })
  s = board(combat(fly(fly(s, 'axis', ['a'], 'capO'), 'cw', ['b'], 'capD')), 7)
  s.world!.earnedAces = { sequence: { axis: 0, cw: 0 }, pending: {} }
  s = resolve(s)
  const id = plane(s, 'a').flight!.pilotId!
  assert.equal(id, 'pilot:earned:axis:1')
  assert.equal(s.world!.earnedAces!.pending.b, id)
  assert.equal(s.registers.air.pilots[id].kills, 0)
  // Branch the same actual kill with and without material to recover the victim.
  s.phase = 'airMaintenance'
  const repaired = act(s, 'air.repair', 'cw', { plane: 'b', provider: 'cwfighter', die: 1 })
  assert.equal(repaired.registers.air.pilots[id].kills, 0)
  assert.deepEqual(repaired.world!.earnedAces!.pending, {})
  assert.equal(plane(repaired, 'b').damage, null)
  for (const prior of [0, 4, 24, 29, 34]) {
    Object.assign(s.registers.air.pilots[id], { kills: prior, rating: Math.floor(prior / 5) })
    const lost = act(s, 'air.repair', 'cw', { plane: 'b', provider: 'cwfighter', die: 2 })
    const pilot: Game['registers']['air']['pilots'][string] = lost.registers.air.pilots[id]
    assert.equal(pilot.kills, prior + 1)
    assert.equal(pilot.rating, Math.floor((prior + 1) / 5))
    assert.deepEqual(lost.world!.earnedAces!.pending, {})
    assert.equal(plane(lost, 'b'), undefined)
    plane(lost, 'a').flight = null
    lost.phase = 'reorganization'
    const reassigned = act(lost, 'air.pilot', 'axis', { id, model: 'Hurricane', squadron: 'axisfighter', rating: pilot.rating })
    assert.equal(reassigned.registers.air.pilots[id].kills, prior + 1)
  }
})

test('§40.18 only air-to-air fire awards an immediate bomber kill', () => {
  let s = add(add(setup(), 'axis', 'fighter', ['a']), 'cw', 'bomber', ['b'])
  s = board(combat(fly(fly(s, 'axis', ['a'], 'capO'), 'cw', ['b'], 'bombing', {objective: 'personnel'})), 137)
  s.world!.earnedAces = { sequence: { axis: 0, cw: 0 }, pending: {} }
  s = resolve(s)
  assert.equal(plane(s, 'b'), undefined)
  assert.equal(s.registers.air.pilots['pilot:earned:axis:1'].kills, 1)
  assert.deepEqual(s.world!.earnedAces!.pending, {})
})
