import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame } from '../src/engine.ts'
import { Match, type Decision } from '../src/match.ts'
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

test('§§59.32–35 The agent port exposes its own roster and can redeploy without editing cards, pilots or stock', () => {
  const m = new Match({ scenario: 'graziani', mode: 'full', seed: 42 })
  const initial = m.snapshot()
  const axis = m.port('axis')
  const a = axis.view().registers.air
  for (const key of ['bases', 'planes', 'pilots', 'squadrons'] as const) {
    assert.deepEqual(Object.keys(a[key]), Object.values(initial.registers.air[key]).filter(x => x.side === 'axis').map(x => x.id))
  }
  assert.ok(axis.status().orders.includes('setup.air.ready'))
  assert.ok(!axis.status().orders.includes('setup.air.malta'))
  const first = a.squadrons['sgsu:italian:1']
  const second = a.squadrons['sgsu:italian:2']
  const group = Object.values(a.planes).filter(p => p.squadron === first.id)
  const selected = group.slice(-9).map(p => p.id)
  const name = 'setup.air.ready'
  const data = { squadron: first.id, planes: selected }
  for (const bad of [{ ...data, planes: selected.slice(1) }, { ...data, refitted: true },
    { ...data, planes: [...selected, selected[0]] }, { ...data, planes: [...selected.slice(1), 'plane:opening:cw:1'] }]) {
    assert.equal(axis.validate({ name, data: bad }).ok, false)
  }
  m.submit({ actor: 'axis', name, data })
  const after = axis.view().registers.air
  assert.deepEqual(group.map(p => after.planes[p.id].reserve), group.map(p => !selected.includes(p.id)))
  assert.deepEqual(group.map(p => after.planes[p.id].refitted), group.map(p => p.refitted))

  const pilot = a.pilots['pilot:italian:1']
  const target = Object.values(a.planes).find(p => p.model === 'aircraft:it:c-r-32')!
  const posted = { id: pilot.id, squadron: target.squadron, model: target.model }
  for (const bad of [{ ...posted, rating: 6 }, { ...posted, id: 'pilot:cw:1' }, { ...posted, model: group[0].model }]) {
    assert.equal(axis.validate({ name: 'setup.air.pilot', data: bad }).ok, false)
  }
  m.submit({ actor: 'axis', name: 'setup.air.pilot', data: posted })
  assert.deepEqual(axis.view().registers.air.pilots[pilot.id], { ...pilot, ...posted })

  const placement = { squadron: first.id, base: second.base }
  const rebase = 'setup.air.base'
  for (const base of ['sicily', 'airfield:E3212', 'nonexistent', 'basin:B5331']) {
    assert.equal(axis.validate({ name: rebase, data: { assignments: [{ ...placement, base }] } }).ok, false)
  }
  m.submit({ actor: 'axis', name: rebase, data: { assignments: [placement] } })
  const relocated = m.snapshot()
  assert.deepEqual(relocated.units[first.id], { ...initial.units[first.id], hex: a.bases[second.base].hex })
  assert.ok(group.every(p => relocated.registers.air.planes[p.id].base === second.base))
  assert.deepEqual(relocated.depots, initial.depots)
  assert.deepEqual(relocated.registers.transport, initial.registers.transport)
  const further = { squadron: 'sgsu:italian:3', base: second.base }
  assert.equal(axis.validate({ name: rebase, data: { assignments: [further] } }).ok, false)
  m.submit({ actor: 'axis', name: rebase, data: { assignments: [further, { squadron: first.id, base: first.base }] } })

  const assigned = 'setup.air.roster'
  const into = { squadron: second.id, planes: [group[0].id] }
  const moving = group.slice(0, 2).map(p => p.id)
  const unchanged = m.hash
  for (const assignments of [[{ ...into, planes: moving }], [into, { ...into, squadron: first.id }],
    [{ ...into, squadron: 'sgsu:italian:15' }], [{ ...into, squadron: 'sgsu:cw:1' }],
    [{ offmap: 'sicily', kind: 'fighter', planes: moving }]]) {
    assert.equal(axis.validate({ name: assigned, data: { assignments } }).ok, false)
  }
  assert.equal(m.hash, unchanged)
  m.submit({ actor: 'axis', name: assigned, data: { assignments: [into] } })
  const destination = axis.view().registers.air.planes[group[0].id]
  assert.equal(destination.squadron, second.id)
  assert.equal(destination.base, second.base)
  assert.equal(destination.refitted, group[0].refitted)
  m.submit({ actor: 'axis', name: 'pass' })

  const cw = m.port('cw')
  const c = cw.view().registers.air
  const sunderland = Object.values(c.planes).find(p => p.kind === 'boat' && p.refitted)!
  const box = { offmap: 'port-said', planes: [sunderland.id], kind: 'bomber' }
  assert.equal(cw.validate({ name: assigned, data: { assignments: [{ ...box, offmap: 'fayid' }] } }).ok, false)
  m.submit({ actor: 'cw', name: assigned, data: { assignments: [box] } })
  const listed = cw.view().registers.air.planes[sunderland.id]
  assert.equal(listed.base, 'port-said')
  assert.ok(!m.snapshot().units[listed.squadron])
  m.submit({ actor: 'cw', name: assigned, data: { assignments: [{ planes: [listed.id], squadron: sunderland.squadron }] } })
  assert.equal(cw.view().registers.air.squadrons[listed.squadron], undefined)

  const result = m.snapshot()
  for (const side of ['cw', 'axis'] as const) assert.deepEqual(counts(result, side), counts(initial, side))
  assert.equal(result.world!.draws, initial.world!.draws)
  integrity(result)
  m.submit({ actor: 'cw', name: 'pass' })
  assert.notEqual(m.phase, 'setup')
  assert.equal(axis.validate({ name, data }).ok, false)
  assert.equal(Match.replay(m.log()).hash, m.hash)
})

test('R-165 Malta capacity, AA and pilots are separate from African rosters and conserved across a swap', () => {
  const m = new Match({ scenario: 'graziani', mode: 'air' })
  m.submit({ actor: 'axis', name: 'pass' })
  const cw = m.port('cw')
  const a = cw.view().registers.air
  const q = Object.values(a.squadrons).find(q => q.base === 'safi')!
  const name = 'setup.air.malta'
  const levels = [{ base: q.base, level: 0 }, { base: 'luqa', level: 2 }]
  const aa = [{ base: 'luqa', light: 17 }]
  const assignments = [{ squadron: q.id, base: 'luqa' }]
  const adjust = { levels, aa, assignments }
  const hash = m.hash
  const invalid: Decision['data'][] = [{ levels }, { levels: [levels[1]] }, { aa: [{ base: 'luqa', light: 16 }] },
    { aa: [{ base: 'luqa', light: 17, heavy: 1 }] }, { aa: [{ base: 'fayid', light: 17 }] },
    { ...adjust, levels: [{ base: 'valletta', level: 2 }] }, { ...adjust, assignments: [...assignments, ...assignments] }]
  for (const data of invalid) {
    assert.equal(cw.validate({ name, data }).ok, false)
  }
  assert.equal(m.hash, hash)
  const ace = Object.values(a.pilots).find(p => a.squadrons[p.squadron].base === 'takali')!
  const fighter = Object.values(a.planes).find(p => p.model === ace.model && a.bases[p.base].region === 'map')!
  assert.equal(cw.validate({ name: 'setup.air.pilot',
    data: { id: ace.id, squadron: fighter.squadron, model: fighter.model } }).ok, false)
  assert.equal(cw.validate({ name: 'setup.air.roster', data: { assignments: [
    { squadron: ace.squadron, planes: [fighter.id] },
  ] } }).ok, false)
  m.submit({ actor: 'cw', name, data: adjust })
  const s = m.snapshot()
  assert.equal(s.registers.air.bases.safi.level, 0)
  assert.equal(s.registers.air.bases.luqa.level, 2)
  assert.equal(s.registers.air.squadrons[q.id].base, 'luqa')
  assert.deepEqual(s.registers.aircombat.malta.batteries, { [a.bases.luqa.hex]: { light: 17, heavy: 0 } })
  integrity(s)
  assert.equal(Match.replay(m.log()).hash, m.hash)
})

test('§§61.33, 62.43, 63.33 and 63.46 Printed locations and Mediterranean ceilings override free placement', () => {
  const name = 'setup.air.base'
  const march = new Match({ scenario: 'tobruk', mode: 'air' })
  march.submit({ actor: 'axis', name: 'pass' })
  const cw = march.port('cw')
  const roster = cw.view().registers.air
  const stationed = Object.values(roster.planes).filter(p => p.base === 'strip:C4807')
  const squadron = stationed[0].squadron
  assert.equal(cw.validate({ name, data: { assignments: [{ squadron, base: 'airfield:E3212' }] } }).ok, false)
  march.submit({ actor: 'cw', name: 'setup.air.ready', data: { squadron, planes: stationed.slice(4).map(p => p.id) } })
  assert.ok(cw.view().registers.air.planes[stationed[0].id].reserve)

  const nov = new Match({ scenario: 'crusader', mode: 'full' })
  const axis = nov.port('axis')
  const a = axis.view().registers.air
  const italian = Object.values(a.planes).find(p => fighter(p) && p.nation === 'italian')!
  assert.equal(axis.validate({ name: 'setup.air.pilot', data: {
    id: 'pilot:marseille', squadron: italian.squadron, model: italian.model,
  } }).ok, false)
  const transfers = Object.values(a.squadrons).filter(q => q.base === 'crete').map(q => ({ squadron: q.id, base: 'italy' }))
  assert.equal(axis.validate({ name, data: { assignments: transfers } }).ok, false)
  const extra = Object.values(a.squadrons).find(q => q.base === 'tripoli' && q.nation === 'italian')!
  assert.equal(axis.validate({ name, data: { assignments: [{ squadron: extra.id, base: italian.base }] } }).ok, false)
  nov.submit({ actor: 'axis', name, data: { assignments: transfers.slice(0, 1) } })
  assert.equal(axis.view().registers.air.squadrons[transfers[0].squadron].base, 'italy')
  assert.equal(Match.replay(nov.log()).hash, nov.hash)

  const july = new Match({ scenario: 'last-chance', mode: 'full' })
  const x = july.port('axis')
  const f = Object.values(x.view().registers.air.planes)
  const crete = f.find(p => p.base === 'crete')!
  assert.equal(x.validate({ name, data: { assignments: [{ squadron: crete.squadron, base: 'sicily' }] } }).ok, false)
  const detach = (index: number, n: number) => ({
    offmap: 'italy', kind: 'fighter', planes: f.filter(p => p.squadron === 'sgsu:italian:' + index).slice(0, n).map(p => p.id),
  })
  const post = 'setup.air.roster'
  assert.equal(x.validate({ name: post, data: { assignments: [detach(5, 9), detach(6, 8)] } }).ok, false)
  july.submit({ actor: 'axis', name: post, data: { assignments: [detach(5, 8), detach(6, 8)] } })
  assert.equal(Object.values(x.view().registers.air.planes).filter(p => p.base === 'italy' || p.base === 'sicily').length, 74)
  july.submit({ actor: 'axis', name: 'pass' })
  const british = july.port('cw').view().registers.air
  const complex = Object.values(british.squadrons).filter(q => distance(british.bases[q.base].hex, 'E3212') <= 1)
  const alt = complex.find(q => q.base !== complex[0].base)!
  const place = { squadron: complex[0].id, base: alt.base }
  assert.equal(july.port('cw').validate({ name, data: { assignments: [{ ...place, base: 'airfield:E3109' }] } }).ok, false)
  july.submit({ actor: 'cw', name, data: { assignments: [place, { squadron: alt.id, base: complex[0].base }] } })
  assert.equal(july.snapshot().units[complex[0].id].hex, british.bases[alt.base].hex)
  integrity(july.snapshot())
  assert.equal(Match.replay(july.log()).hash, july.hash)
})

test('§§24.73, 59.3, 61.42, 62.43, 63.33 and R-162 permit choosing facilities with crews, trucks and stock', () => {
  for (const [scenario, axis, axisTo, cw, cwTo] of [
    ['tobruk', 'airfield:A1715', 'A1716', 'strip:D3227', 'D3228'],
    ['crusader', 'strip:C4321', 'C4420', 'basin:E3614', 'E3715'],
    ['last-chance', 'airfield:D3714', 'D3715', 'airfield:E3613', 'E3714'],
  ] as const) for (const mode of ['full', 'air'] as const) {
    const m = new Match({ scenario, mode })
    for (const [actor, base, hex] of [['axis', axis, axisTo], ['cw', cw, cwTo]] as const) {
      const name = 'setup.air.facilities'
      const port = m.port(actor)
      const original = port.view()
      assert.ok(original.registers.air.facilities?.some(f => f.base === base))
      assert.ok(!original.registers.air.facilities?.some(f => f.base === 'airfield:E1730'))
      const qty = (w: typeof original) => Object.values(w.depots).reduce((v,d) => v + d.stock.fuel, 0)
      const b = original.registers.air.bases[base]
      const originalHash = m.hash
      const event = (to: string) => ({ actor, name, data: {changes: [{base,hex:to}]} })
      for (const to of ['M0101', 'E1730', 'A9999']) assert.throws(() => m.submit(event(to)))
      assert.equal(m.hash, originalHash)
      m.submit(event(hex))
      const v = port.view()
      assert.equal(v.registers.air.bases[base].hex, hex)
      assert.equal(qty(v), qty(original))
      for (const q of Object.values(v.registers.air.squadrons)) if (q.base === base) assert.equal(v.units[q.id].hex, hex)
      const works = m.snapshot().registers.engineering.sites
      const slot = b.kind === 'basin' ? 'boat' : 'air'
      assert.equal(works[hex][slot]?.kind, b.kind)
      assert.ok(!works[b.hex]?.[slot])
      for (const stock of v.openingSupplies ?? []) if (stock.base === base) assert.equal(stock.hex, hex)
      if (base === 'airfield:A1715') {
        for (const t of Object.values(original.units).filter(u => u.kind === 'truck' && u.hex === b.hex)) {
          // In the Air Game the general motorization group can stay at
          // the regular supply counter. The independent air pool follows.
          assert.equal(v.units[t.id].hex, mode === 'full' || t.id.includes(':air:') ? hex : b.hex)
        }
      }
      if (base === 'airfield:D3714') {
        assert.equal(works[b.hex].boat?.kind, 'basin')
        assert.equal(v.registers.air.bases['basin:D3714'].hex, b.hex)
        if (mode === 'full') {
          assert.equal(v.openingSupplies?.find(d => d.base === base)?.hex, hex)
          assert.equal(v.openingSupplies?.find(d => d.base === 'basin:D3714')?.hex, b.hex)
        }
      }
      m.submit({ actor, name: 'pass' })
    }
    assert.deepStrictEqual(Match.replay(JSON.parse(JSON.stringify(m.log()))).snapshot(), m.snapshot())
  }
})

test('§63.33 and R-167 distinguish the escarpment boundary, enemy separation, permanent bases and incompatible slots', () => {
  const m = new Match({ scenario: 'last-chance' })
  const name = 'setup.air.facilities'
  const move = (base: string, hex: string) => ({actor:m.actor!, name, data:{changes:[{base, hex}]}})
  assert.throws(() => m.submit(move('basin:D3714', 'D2010')), /terrain|site|placement|support|pool|capacity|facility/)
  assert.throws(() => m.submit(move('airfield:D3714', 'D3520')), /occupied/)
  const swap = { actor: 'axis' as const, name, data: { changes: [
    {base: 'airfield:D3714', hex: 'D3520'}, {base: 'airfield:D3520', hex: 'D3714'},
  ] } }
  m.submit(swap)
  assert.equal(m.port('axis').view().registers.air.bases['airfield:D3520'].hex, 'D3714')
  m.submit({actor:'axis', name:'pass'})
  const a = m.port('cw').view().registers.air
  const rule = a.facilities!.find(f => f.base === 'airfield:E3817')!
  assert.ok(rule.excluded.includes('E2103') && !rule.excluded.includes('E2104'))
  assert.equal(rule.enemyDistance, 5)
  const old = m.hash
  assert.throws(() => m.submit(move('airfield:E3817','E2103')), /Qattara/)
  assert.throws(() => m.submit(move('airfield:E3817','E2302')), /too close|Enemy|site|location/)
  assert.throws(() => m.submit(move('airfield:E1730','E2910')), /owner-placed/)
  assert.throws(() => m.submit(move('airfield:E3613','E2910')), /printed facility/)
  assert.equal(m.hash, old)
})
