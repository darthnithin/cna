import test from 'node:test'
import assert from 'node:assert/strict'
import printed from '../data/map/hexsides.json' with { type: 'json' }
import { createGame } from '../src/engine.ts'
import { configSchema, startGame } from '../src/gameplay.ts'
import { other, scenarios, type Game, type ScenarioId } from '../src/model.ts'
import { damageSite, fortLevel, mineAt, railAt, repairSite, roadAt } from '../src/rules/engineering.ts'
import { destroyPipeline, unlimited } from '../src/rules/rations.ts'
import { portId, portInfo } from '../src/rules/shipping.ts'
import { siteAt } from '../src/rules/supply.ts'
import { ground } from '../src/setup/ground.ts'
import { scenarioData } from '../src/setup/scenario.ts'
import { makeUnit } from '../src/units.ts'
import { boardIndex, railControlled, routeStep, tryRouteStep, updateControl, zocs } from '../src/world/board.ts'
import { cell, cells, distance, edge, isLand, neighbors, place } from '../src/world/map.ts'

function fresh(scenario: ScenarioId, mode: Game['mode'] = 'full', seed = 23) {
  const s = createGame({ scenario, mode })
  s.world = { seed, draws: 0, control: {} }
  return s
}
function start(...params: Parameters<typeof fresh>) {
  const s = fresh(...params)
  ground(s)
  return s
}
const works = (s: Game) => Object.entries(s.registers.engineering.sites)
const forts = (s: Game) => works(s).filter(([, site]) => site.fort && !site.city).map(([id]) => id).sort()

test('§§60–63 all eight starts install exactly the listed road and rail extensions, including seams', () => {
  for (const scenario of scenarios) {
    const s = start(scenario, 'land')
    const c = scenarioData(s).construction
    for (const { a, b, features, key } of printed.hexsides) {
      if (!b) continue
      for (const via of ['road', 'railroad'] as const) {
        if (!features.includes('unfinished-' + via)) continue
        const expected: boolean = edge(a, b).features.includes(via) || (c[via + '_hexsides_built']?.includes(key) ?? false)
        assert.equal(!!tryRouteStep(s, a, b, via), expected, scenario + ' ' + key)
        assert.equal(!!tryRouteStep(s, b, a, via), expected, scenario + ' ' + key)
      }
    }
    assert.equal(!!tryRouteStep(s, 'C3633', 'D3601', 'railroad'), s.turn >= 57)
    assert.equal(!!tryRouteStep(s, 'C1833', 'D1901', 'road'), s.turn === 102)
    assert.equal(!!tryRouteStep(s, 'B5620', 'B5720', 'road'), s.turn >= 57)
    assert.equal(railAt(s, 'A4933'), null)
    assert.equal(railAt(s, 'B4901'), null)
    assert.equal(railAt(s, 'D3615'), 'built')
    assert.equal(s.registers.engineering.railhead, s.turn < 57 ? 'D3714' : s.turn === 57 ? 'C3430' : 'C4807')
    assert.equal(Object.keys(s.registers.shipping.ports).length, portId.options.length)
    assert.equal(portInfo(s, 'tobruk').efficiency, s.turn < 57 ? 2 : 5)
    assert.equal(portInfo(s, 'tobruk').sanGiorgio, s.turn === 1)
    assert.equal(portInfo(s, 'benghazi').efficiency, s.turn === 26 ? 0 : s.turn === 102 ? 1 : 3)
    assert.equal(s.world!.control.D3714, s.turn === 102 ? 'axis' : 'cw')
    assert.equal(s.world!.control.E3714, 'cw')
    assert.equal(s.world!.control.Tripoli, 'axis')
    if (s.turn === 1) assert.equal(portInfo(s, 'sollum').side, 'cw')
    if (s.turn === 57) {
      for (const name of ['giarabub', 'giarabub-oasis-north', 'giarabub-oasis-south'])
        for (const at of place(name)) assert.equal(s.world!.control[at], 'cw')
    }
  }
})

test('§24.52 at a junction an unfinished branch leaves the main road open', () => {
  const s = start('graziani')
  assert.equal(roadAt(s, 'B5130'), 'built')
  assert.equal(roadAt(s, 'B5229'), 'built')
  assert.equal(routeStep(s, 'B5130', 'B5229').via, 'road')
  assert.equal(roadAt(s, 'B5920'), 'unfinished')
  assert.equal(roadAt(s, 'B5820'), 'unfinished')
  assert.equal(routeStep(s, 'B5921', 'B5920').via, 'road')
  assert.throws(() => routeStep(s, 'B5920', 'B5820', 'road'))
  assert.equal(routeStep(s, 'B5920', 'B5820').via, 'track')
  damageSite(s, 'B5920', 'road')
  assert.throws(() => routeStep(s, 'B5921', 'B5920', 'road'))
  assert.equal(roadAt(s, 'B5820'), 'unfinished')
  const later = start('crusader')
  assert.equal(routeStep(later, 'D2002', 'D2001').via, 'road')
  assert.equal(routeStep(later, 'D2001', 'D1901').via, 'track')
  damageSite(later, 'D2001', 'road')
  assert.throws(() => routeStep(later, 'D2002', 'D2001', 'road'))
})

test('§§22.31, 25.12 and 52.11 every settlement has its own source, with scenario repair overrides', () => {
  const s = start('graziani')
  const r = s.registers.rations
  for (const { id, settlement } of cells.values()) {
    if (!settlement) {
      assert.equal(r.wells[id], undefined)
      continue
    }
    const kind = settlement === 'major-city' ? 'city' : settlement
    assert.equal(r.wells[id].kind, kind)
    assert.equal(r.wells[id].depleted, false)
    if (kind === 'village' || kind === 'city') assert.equal(siteAt(s, id), kind)
  }
  for (const at of [...place('alexandria'), ...place('cairo')]) {
    assert.equal(fortLevel(s, at), 3)
    assert.equal(repairSite(s, at)?.type, 'major')
  }
  assert.equal(fortLevel(s, 'C4807'), 2)
  assert.deepEqual(forts(s), [])
  assert.equal(repairSite(s, 'C4807')?.type, 'temporary')
  assert.equal(repairSite(s, 'C4807')?.owner, 'axis')
  assert.equal(repairSite(s, 'Tripoli')?.type, 'major')
  assert.equal(r.wells.Gabes.kind, 'box')
  assert.equal(r.wells.C4108.kind, 'bir')
  assert.equal(r.wells.C0127.kind, 'oasis')
  assert.equal(repairSite(start('tobruk'), 'C4807')?.owner, 'cw')
  const crusader = start('crusader')
  assert.equal(repairSite(crusader, 'A4827')?.type, 'major')
  assert.equal(repairSite(crusader, 'C4321')?.owner, 'axis')
  assert.equal(repairSite(crusader, 'D3714')?.owner, 'cw')
  assert.equal(repairSite(start('long-retreat'), 'C4807')?.type, 'major')
})

test('R-061, R-166 water uses the actual railway, Crusader extension and three 1942 cuts', () => {
  const s = start('crusader')
  assert.deepEqual(s.registers.rations.pipes, { C3330: 'C3430', C3229: 'C3330', C3130: 'C3229', C3029: 'C3130' })
  const water = (hex: string) => unlimited(s, { side: 'cw', hex })
  assert.ok(water('D3714') && water('C3430') && water('C3029'))
  destroyPipeline(s, 'C3229')
  assert.ok(water('C3330'))
  assert.ok(!water('C3229') && !water('C3029'))
  damageSite(s, 'D3616', 'rail')
  assert.ok(!water('C3330') && water('E3002'))
  const late = start('last-chance')
  for (const at of ['D3133', 'E3101', 'E3001']) assert.equal(railAt(late, at), 'destroyed')
  assert.throws(() => routeStep(late, 'E3101', 'D3133', 'railroad'))
  assert.equal(routeStep(late, 'E3101', 'D3133', 'road').via, 'road')
  for (const side of ['cw', 'axis'] as const) {
    assert.equal(unlimited(late, { side, hex: 'D3232' }), side === 'axis')
    assert.equal(unlimited(late, { side, hex: 'E3002' }), side === 'cw')
    assert.equal(railControlled(late, 'D3232', side), side === 'axis')
    assert.equal(railControlled(late, 'E3002', side), side === 'cw')
  }
})

test('R-158, R-162 fixed forts cover land neighbours, chosen forts respect the final enemy ZOC', () => {
  const s = start('crusader')
  assert.deepEqual(forts(s), ['C4220', 'C4221', 'C4320', 'C4420', 'C4707', 'C4708', 'C4806'])
  for (const at of neighbors('C4807')) assert.equal(fortLevel(s, at), isLand(at) ? 2 : 0)
  const chosen = fresh('fox', 'land')
  for (const id of ['first', 'second']) {
    chosen.units[id] = makeUnit('axis', { id, kind: 'infantry', hex: 'C4707', toe: 5, cpa: 9 })
    chosen.registers.combat.profiles[id] = {
      attack: 1, defense: 1, antiArmor: 0, barrage: 0, vulnerability: 0, protection: 0,
      parenthesized: false, parenthesizedAnti: false, heavyInfantry: false, flak: false, halftrack: false,
    }
  }
  updateControl(chosen)
  ground(chosen)
  assert.ok(zocs(chosen, 'C4708', 'axis').length)
  assert.equal(fortLevel(chosen, 'C4708'), 0)
  assert.equal(fortLevel(chosen, 'C4707'), 0)
  for (const at of forts(chosen)) {
    assert.ok(distance('C4807', at) <= 2)
    assert.deepEqual(zocs(chosen, at, 'axis'), [])
  }
  assert.equal(forts(start('fox')).length, 4)
})

test('§63.76–77 minefields preserve named exceptions, exact hidden mix and deterministic owner choices', () => {
  const s = start('last-chance')
  const fixed = new Set<string>(scenarioData(s).construction.minefields)
  const fields = (x: Game) => works(x).flatMap(([at, site]) => site.mine ? [{ at, ...site.mine }] : [])
  const mines = fields(s)
  assert.deepEqual(mines, fields(start('long-retreat')))
  assert.notDeepEqual(mines, fields(start('last-chance', 'full', 42)))
  assert.equal(mines.length, 40)
  assert.equal(mines.filter(m => m.side === 'cw' && m.dummy).length, 5)
  assert.equal(mines.filter(m => m.side === 'axis' && m.dummy).length, 7)
  for (const at of fixed) assert.ok(mineAt(s, at))
  assert.equal(cell('D3233').terrain, 'marsh')
  assert.equal(mineAt(s, 'D3233')?.side, 'axis')
  for (const m of mines) {
    assert.equal(m.revealed, false)
    if (fixed.has(m.at)) continue
    assert.ok(['clear', 'gravel', 'rough'].includes(cell(m.at).terrain))
    if (m.side === 'cw') assert.equal(m.at[0], 'E')
    else assert.ok(distance(m.at, 'C4807') <= 3 ||
      (['A', 'B', 'C'].includes(m.at[0]) && distance(m.at, 'C4807') > 5))
  }
  assert.equal(mines.filter(m => m.side === 'cw').length, 15)
  assert.equal(mines.filter(m => distance(m.at, 'C4807') <= 3).length, 7)
  assert.equal(neighbors('C4321').filter(at => fortLevel(s, at)).length, 3)
  assert.throws(() => ground(createGame({ scenario: 'last-chance' })), /new match/)
})

test('R-162 chosen works remain legal after all opening units, supplies and aircraft arrive', () => {
  for (const scenario of ['tobruk', 'crusader', 'last-chance'] as const) {
    const s = startGame(configSchema.parse({ scenario, mode: 'full' }))
    const fixed = new Set<string>(scenarioData(s).construction.minefields)
    const board = boardIndex(s)
    for (const [at, site] of works(s)) {
      if (site.repair?.owner) assert.equal(board.controlled(at, other(site.repair.owner)), false, at)
      const fortSide = site.fort && !site.city
        ? s.turn === 26 ? 'cw' : s.turn === 102 && distance(at, 'C4321') === 1 ? 'axis' : null
        : null
      const side = fortSide ?? (fixed.has(at) ? null : site.mine?.side)
      if (!side) continue
      assert.equal(board.controlled(at, other(side)), false, at)
      assert.deepEqual(board.zocs(at, other(side)), [], at)
    }
  }
})
