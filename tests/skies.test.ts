import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame } from '../src/engine.ts'
import type { Game, Mode, ScenarioId, Side } from '../src/model.ts'
import { scenarios } from '../src/model.ts'
import { pair } from '../src/random.ts'
import { issue } from '../src/registry.ts'
import { capacity, fighter, type Plane } from '../src/rules/air.ts'
import { effectiveManeuver } from '../src/rules/aircombat.ts'
import { aircraftCard, fixedBase, skies } from '../src/setup/skies.ts'
import { scenarioData, table } from '../src/setup/scenario.ts'
import { cell, distance, isLand, place } from '../src/world/map.ts'

function initial(scenario: ScenarioId, mode: Mode = 'air', seed = 42): Game {
  const s = createGame({ scenario, mode })
  s.world = { seed, draws: 0, control: {} }
  skies(s)
  return s
}

function counts(s: Game, side: Side) {
  const a = s.registers.air
  const entries = Object.values(a.planes).filter(p => p.side === side)
  return [
    entries.length, entries.filter(p => p.refitted).length,
    Object.values(s.units).filter(u => u.kind === 'sgsu' && u.side === side).length,
    Object.values(a.pilots).filter(p => p.side === side).length,
  ]
}

function integrity(s: Game) {
  const a = s.registers.air
  const bySquad = new Map<string, Plane[]>()
  const slots = new Map<string, number>()
  for (const p of Object.values(a.planes)) {
    const q = a.squadrons[p.squadron]
    const b = a.bases[p.base]
    assert.equal(q.side, p.side)
    assert.equal(q.base, p.base)
    assert.equal(p.kind === 'boat', ['basin', 'alighting'].includes(b.kind))
    assert.ok(p.fueled && p.armed && !p.flown && !p.flight && !p.temporary)
    assert.equal(p.loaded, p.bombs > 0 || !!p.torpedoPoints)
    if (!bySquad.has(q.id)) bySquad.set(q.id, [])
    bySquad.get(q.id)!.push(p)
  }
  for (const q of Object.values(a.squadrons)) {
    const b = a.bases[q.base]
    slots.set(b.id, (slots.get(b.id) ?? 0) + 1)
    const planes = bySquad.get(q.id) ?? []
    if (b.region === 'map') {
      assert.equal(s.units[q.id].kind, 'sgsu')
      assert.equal(s.units[q.id].hex, b.hex)
      assert.equal(s.units[q.id].stacking, 0)
      assert.ok(planes.length > 0)
    } else if (b.region !== 'tripoli') assert.ok(!s.units[q.id])
    assert.ok(new Set(planes.map(p => p.nation)).size <= 1)
    const ready = b.region === 'malta' ? 18 : q.nation === 'italian' ? 9 : q.nation === 'cw' && s.turn >= 39 ? 18 : 12
    assert.ok(planes.filter(p => !p.reserve).length <= ready)
    assert.ok(planes.length <= (b.region === 'malta' ? 18 : ready * 4 / 3))
  }
  for (const b of Object.values(a.bases)) {
    if (b.region === 'map') {
      assert.ok(isLand(b.hex))
      if (b.kind === 'basin' || b.kind === 'alighting') assert.ok(cell(b.hex).coastal)
      assert.equal(b.majorCity, cell(b.hex).terrain === 'city')
      assert.equal(b.delta, cell(b.hex).terrain === 'delta')
    }
    assert.equal(capacity(s, b), b.level)
    assert.ok((slots.get(b.id) ?? 0) <= b.level)
  }
  for (const id of place('cairo')) assert.equal(a.bases['airfield:' + id]?.level, 6)
  for (const pilot of Object.values(a.pilots)) {
    assert.ok([1, 2, 3, 4, 6].includes(pilot.rating))
    assert.ok(bySquad.get(pilot.squadron)?.some(p => fighter(p) && p.model === pilot.model))
  }
}

test('§59.3 Every printed start has a complete, reproducible opening force in both Air Game modes', () => {
  for (const scenario of scenarios) {
    const s = initial(scenario)
    const a = s.registers.air
    integrity(s)
    const other = initial(scenario, 'full')
    assert.deepEqual(other.registers.air, a)
    assert.equal(other.world!.seed, s.world!.seed)
    const land = initial(scenario, 'land')
    const logistics = initial(scenario, 'logistics')
    for (const silent of [land, logistics]) {
      assert.deepEqual(silent.registers.air.planes, {})
      assert.deepEqual(silent.registers.air.bases, {})
      assert.deepEqual(silent.units, {})
      assert.equal(silent.world!.draws, 0)
    }
    const totals = Object.values(a.bases).filter(b => b.region === 'malta')
    const batteries = Object.values(s.registers.aircombat.malta.batteries)
    const expected = { 1: [5, 17], 26: [8, 26], 57: [14, 24], 102: [28, 48] }
    assert.equal(totals.length, 6)
    assert.deepEqual([
      totals.reduce((n, b) => n + b.level, 0), batteries.reduce((n, b) => n + b.light + b.heavy, 0),
    ], expected[s.turn as keyof typeof expected])
    assert.throws(() => skies(s), /already completed/)
  }
})

test('§60.32 corrected Z501s, §60.42 Free French, R-165 Malta groups and early withdrawal-sized formations', () => {
  const s = initial('graziani')
  const a = s.registers.air
  const planes = Object.values(a.planes)
  assert.deepEqual(counts(s, 'axis'), [394, 127, 39, 28])
  assert.deepEqual(counts(s, 'cw'), [174, 130, 14, 24])
  assert.equal(planes.filter(p => p.model === 'aircraft:it:cant-z-501-gabbiano' && p.refitted).length, 9)
  assert.ok(planes.every(p => !['italy', 'sicily', 'crete'].includes(a.bases[p.base].region)))
  assert.equal(a.bases['airfield:E3212'].side, 'cw')
  assert.equal(a.bases['airfield:E2212'], undefined)
  const french = planes.filter(p => /:(ms406|63-11)$/.test(p.model))
  assert.equal(french.length, 6)
  assert.equal(new Set(french.map(p => p.squadron)).size, 1)
  const island = planes.filter(p => a.bases[p.base].region === 'malta')
  assert.equal(island.length, 31)
  assert.equal(island.filter(p => p.refitted).length, 25)
  assert.equal(new Set(island.map(p => p.squadron)).size, 5)
  const units = Object.values(a.squadrons).filter(q => q.side === 'cw' && a.bases[q.base].hex.startsWith('E'))
    .map(q => planes.filter(p => p.squadron === q.id)).filter(ps => ps.length >= 12)
  assert.ok(units.filter(ps => ps.every(fighter)).length >= 3)
  assert.ok(units.filter(ps => ps.every(p => p.bombs >= 9)).length >= 2)
  assert.equal(s.world!.draws, 0)
})

test('§61.42 German aircraft arrive through 26.2. The March pilot table consumes exactly one seeded pair', () => {
  const s = initial('tobruk')
  const a = s.registers.air
  const rng = createGame()
  rng.world = { seed: 42, draws: 0, control: {} }
  const [x, y] = pair(rng)
  const rows = table('pilot-arrival').nations.find((n: { nation: string }) => n.nation === 'de').rows
  const pilots: number[] = rows.find((row: { dice: number }) => row.dice === x + y).pilots
  assert.deepEqual(counts(s, 'axis'), [325, 245, 17, 26 + pilots.reduce((n, p) => n + p, 0)])
  assert.deepEqual(counts(s, 'cw'), [113, 113, 5, 11])
  assert.equal(s.world!.draws, 2)
  assert.equal(s.world!.seed, rng.world.seed)
  const german = Object.values(a.planes).filter(p => p.nation === 'german')
  assert.equal(german.length, 170)
  assert.ok(german.every(p => p.refitted))
  assert.equal(german.filter(p => ['italy', 'sicily'].includes(a.bases[p.base].region)).length, 51)
  assert.equal(a.bases.crete, undefined)
  assert.equal(Object.values(a.planes).filter(p => p.base === 'strip:C4807').length, 16)
  assert.equal(Object.values(a.planes).filter(p => p.base === 'strip:C4807' && p.reserve).length, 4)
  assert.deepEqual([1, 2, 3, 4].map(r => Object.values(a.pilots)
    .filter(p => a.squadrons[p.squadron].nation === 'german' && p.rating === r).length), pilots)
})

test('§62.33 R-170 bomber correction, reduced off-map fields, map-correct oasis strips and Marseille', () => {
  const s = initial('crusader')
  const a = s.registers.air
  const planes = Object.values(a.planes)
  assert.deepEqual(counts(s, 'axis'), [431, 281, 56, 40])
  assert.deepEqual(counts(s, 'cw'), [702, 530, 35, 51])
  assert.equal(planes.filter(p => p.model === 'aircraft:cw:blenheim-mk-ivf').length, 24)
  assert.equal(planes.filter(p => p.model === 'aircraft:cw:blenheim-mk-iv' && p.kind === 'bomber').length, 142)
  assert.equal(planes.filter(p => p.model === 'aircraft:de:ju-87d' && a.squadrons[p.squadron].nation === 'italian').length, 9)
  assert.equal(a.pilots['pilot:marseille'].rating, 6)
  assert.equal(Object.values(a.pilots).filter(p => p.rating === 6).length, 1)
  for (const id of ['abu-seier', 'fayid']) {
    assert.equal(a.bases[id].level, 1)
    assert.equal(a.bases[id].maximum, 9)
  }
  for (const hex of ['C0919', 'C0718']) {
    assert.equal(cell(hex).settlement, 'oasis')
    assert.equal(a.bases['strip:' + hex].side, 'cw')
  }
  const bombers = planes.filter(p => /:(ju-88d|he-111)$/.test(p.model))
  assert.equal(bombers.length, 110)
  assert.ok(bombers.filter(p => p.base === 'crete').length >= 55)
  assert.ok(bombers.every(p => ['sicily', 'italy', 'crete'].includes(p.base)))
})

test('§63.3 and §63.43 El Alamein forces preserve all printed models and the Sicily limit', () => {
  const s = initial('last-chance')
  const a = s.registers.air
  const bases = Object.values(a.bases)
  const planes = Object.values(a.planes)
  assert.deepEqual(counts(s, 'axis'), [747, 457, 48, 77])
  assert.deepEqual(counts(s, 'cw'), [925, 887, 37, 70])
  const axis = bases.filter(b => b.side === 'axis' && b.region === 'map')
  assert.deepEqual(['airfield', 'strip', 'basin', 'alighting'].map(k => axis.filter(b => b.kind === k).length), [9, 8, 1, 1])
  const amiriya = bases.filter(b => b.kind === 'airfield' && distance(b.hex, 'E3212') <= 1)
  assert.equal(amiriya.length, 6)
  assert.ok(amiriya.every(b => cell(b.hex).terrain === 'clear'))
  assert.equal(Object.values(a.squadrons).filter(q => amiriya.some(b => b.id === q.base)).length, 28)
  assert.equal(Object.values(a.squadrons).filter(q => q.base === 'strip:E3512').length, 1)
  assert.equal(planes.filter(p => p.base === 'strip:E3512').length, 24)
  assert.equal(planes.filter(p => p.base === 'crete').length, 90)
  const north = planes.filter(p => p.base === 'italy' || p.base === 'sicily')
  assert.equal(north.length, 58)
  assert.ok(north.every(p => !p.refitted && p.nation === 'italian'))
  assert.equal(planes.filter(p => p.designation === 'Hurricane IIE' && p.model === 'aircraft:cw:hurricane-mk-iid').length, 16)
  assert.equal(planes.filter(p => p.designation === 'Wellington V' && p.model === 'aircraft:cw:wellington-mk-i').length, 5)
  const unused = planes.find(p => p.nation === 'german' && !p.refitted)!
  s.phase = 'airAssignment'
  assert.throws(() => issue(s, 'air.assign', 'axis', {
    id: 'early', planes: [unused.id], mission: 'bombing', target: a.bases[unused.base].hex, distance: 0, objective: 'road',
  }), /not ready/)
})

test('§34.6 chart configurations, September 1979 §4.44a and E-055 apply before deployment', () => {
  const rows = table('aircraft-characteristics').rows as { id: string, alternative_of?: string }[]
  for (const row of rows.filter(r => !r.alternative_of)) {
    const card = aircraftCard(row.id)
    assert.ok(Number.isInteger(card.tacAir) && card.tacAir >= 0)
    assert.ok(card.range > 0 && card.fuelRate > 0)
    assert.ok(card.capabilities.includes('transfer') && card.capabilities.length > 1)
  }
  assert.equal(aircraftCard('aircraft:cw:gladiator-mk-ii').fuelRate, 1)
  assert.equal(aircraftCard('aircraft:it:cant-z-506b-airone-35').range, 110)
  assert.ok(!aircraftCard('aircraft:de:bf-109e').capabilities.includes('dual'))
  assert.ok(aircraftCard('aircraft:it:c-202-folgore').capabilities.includes('dual'))
  const bf = Object.values(initial('crusader').registers.air.planes).find(p => p.model === 'aircraft:de:bf-110')!
  assert.equal(effectiveManeuver(bf), 30)
  assert.equal(bf.maneuver, 32)
  assert.equal(bf.loadedManeuver, 28)
  const hurricane = aircraftCard('aircraft:cw:hurricane-mk-iia')
  assert.deepEqual([hurricane.range, hurricane.extendedRange, hurricane.loadedRange], [44, 88, 39])
  assert.deepEqual([hurricane.maneuver, hurricane.extendedManeuver, hurricane.loadedManeuver], [36, 25, 33])
  const transporter = aircraftCard('aircraft:cw:valentia')
  assert.deepEqual([transporter.transportToe, transporter.transportTons], [0.25, 5])
  assert.equal(aircraftCard('aircraft:it:s-m-81-pipistrello').paratroops, true)
  assert.equal(aircraftCard('aircraft:cw:swordfish-mk-i').torpedoPoints, 8)
  assert.equal(aircraftCard('aircraft:cw:bombay-mk-i').transferRange, 203)
  assert.deepEqual(aircraftCard('aircraft:cw:wellington-mk-iv').loadouts?.map(v => [v.range, v.bombs]),
    [[220, 6], [157, 17], [126, 23]])
  assert.throws(() => aircraftCard('imaginary'), /Unknown aircraft/)
  assert.throws(() => aircraftCard('aircraft:cw:hurricane-mk-iia-or1'), /Unknown aircraft/)
  assert.throws(() => fixedBase('anything'), /Unknown fixed/)
})

test('Every published cohort retains its designation, chart row, theater and refit count', () => {
  for (const scenario of ['graziani', 'tobruk', 'crusader', 'last-chance'] as const) {
    const s = initial(scenario)
    const a = s.registers.air
    const expected = new Map<string, number>(), actual = new Map<string, number>()
    function count(map: Map<string, number>, key: string, n: number) {
      if (n) map.set(key, (map.get(key) ?? 0) + n)
    }
    // Traverse nested printed lines independently of the grouping algorithm.
    function visit(value: unknown, theater: string) {
      if (!value || typeof value !== 'object') return
      if ('aircraft_id' in value) {
        const row = value as { aircraft_id: string, type: string, available?: number, count?: number,
          refitted?: number, ready?: number }
        const n = row.count ?? row.available!
        const refit = row.refitted ?? row.ready ?? n
        const key = [theater, row.aircraft_id, row.type].join('/')
        count(expected, key, n)
        count(expected, key + '/refit', refit)
      } else for (const [k, v] of Object.entries(value)) visit(v, k === 'malta' ? k : theater)
    }
    for (const side of ['axis', 'cw']) visit(scenarioData(s).sides[side].air, side)
    if (s.turn === 26) {
      for (const month of table('axis-air-reinforcement-schedule').rows) {
        if (month.game_turns.from > 26) break
        for (const r of month.arrivals) if (r.nation === 'german') visit({ ...r, type: r.aircraft }, 'axis')
      }
    }
    for (const p of Object.values(a.planes)) {
      const key = [a.bases[p.base].region === 'malta' ? 'malta' : p.side, p.model, p.designation].join('/')
      count(actual, key, 1)
      if (p.refitted) count(actual, key + '/refit', 1)
    }
    assert.deepEqual(actual, expected, scenario)
  }
})

test('§24.73 Reject a discretionary facility on ground held by the enemy', () => {
  const s = createGame({ scenario: 'last-chance', mode: 'full' })
  s.world = { seed: 42, draws: 0, control: { E3817: 'axis' } }
  assert.throws(() => skies(s), /Enemy holds E3817/)
})
