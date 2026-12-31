import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createGame } from '../src/engine.ts'
import type { Game, Side, Unit } from '../src/model.ts'
import { ensureSite } from '../src/rules/engineering.ts'
import { routePrice } from '../src/rules/movement.ts'
import { makeUnit } from '../src/units.ts'
import { routeSteps } from '../src/world/board.ts'
import { adjacent, cells, isLand, neighbors, place } from '../src/world/map.ts'
import { canTraverse, distances, pathfinder, retreatPaths, trace, traversable } from '../src/world/paths.ts'

function game() {
  const s = createGame({ mode: 'land' })
  s.world = { seed: 42, draws: 0, control: {} }
  return s
}

function counter(s: Game, id: string, side: Side, hex: string, fields: Partial<Unit> = {}) {
  const u = makeUnit(side, { id, kind: 'infantry', hex, cpa: 10, toe: 12, stock: { ammo: 1 } })
  s.units[id] = Object.assign(u, fields)
  s.registers.combat.profiles[id] = {
    attack: 1, defense: 1, barrage: 0, antiArmor: 0, protection: 0, vulnerability: 0,
    parenthesized: false, parenthesizedAnti: false, halftrack: false, flak: false, heavyInfantry: false,
  }
  return u
}

test('paths fail closed on unknown, disconnected, sea or out-of-bounds cells and invalid budgets', () => {
  const s = game()
  for (const at of ['A1815', 'A9999', 'Base', 'Tripoli', 'M0505']) {
    assert.equal(trace(s, 'axis', 'A0119', at, 10), null)
    assert.equal(trace(s, 'axis', at, 'A0119', 10), null)
    assert.equal(trace(s, 'axis', at, at, 0), null)
  }
  assert.deepEqual(trace(s, 'axis', 'A0119', 'A0119', 0), { cost: 0, path: [] })
  assert.deepEqual(distances(s, 'axis', 'A0119', 0), new Map([['A0119', 0]]))
  assert.equal(distances(s, 'axis', 'Base', Infinity).size, 0)
  for (const budget of [-1, NaN]) {
    assert.equal(trace(s, 'axis', 'A0119', 'A0119', budget), null)
    assert.equal(distances(s, 'axis', 'A0119', budget).size, 0)
  }
  assert.equal(trace(s, 'cw', 'A2109', 'A2108', 2), null)
  assert.equal(trace(s, 'axis', 'A2109', 'A2108', 2)?.cost, 2)
})

test('§8.37 and E-031 price the actual terrain, seam and direction, including half CP', () => {
  const s = game()
  assert.deepEqual(trace(s, 'axis', 'A1015', 'A1014', 2), { cost: 2, path: ['A1014'] })
  assert.equal(trace(s, 'axis', 'A1015', 'A1014', 1.49, 'foot'), null)
  assert.equal(trace(s, 'axis', 'A1015', 'A1014', 1.5, 'foot')?.cost, 1.5)
  assert.equal(trace(s, 'axis', 'A1014', 'A1015', 1)?.cost, 1)
  assert.equal(trace(s, 'axis', 'A0825', 'A0925', 4)?.cost, 4)
  assert.equal(trace(s, 'axis', 'A0925', 'A0825', 6)?.cost, 6)
  assert.equal(trace(s, 'axis', 'A1633', 'B1701', 2)?.cost, 2)
  assert.equal(trace(s, 'cw', 'B4933', 'C4901', .5)?.cost, .5)
  assert.equal(trace(s, 'cw', 'B4933', 'C4901', 1, 'foot')?.cost, 1)
})

test('§§8.42–44 and R-117 distinguish vehicle, infantry and railroad access', () => {
  const s = game()
  assert.equal(trace(s, 'axis', 'A0119', 'A0118', 3), null)
  assert.equal(trace(s, 'axis', 'A0118', 'A0119', 3), null)
  assert.equal(trace(s, 'axis', 'A0119', 'A0118', 3, 'foot')?.cost, 3)
  assert.equal(trace(s, 'axis', 'A4132', 'A4133', 10), null)
  assert.equal(trace(s, 'axis', 'A4133', 'A4132', 9)?.cost, 9)
  assert.equal(trace(s, 'axis', 'A4132', 'A4133', 4.5, 'foot')?.cost, 4.5)
  assert.equal(trace(s, 'axis', 'E3211', 'E3312', .5)?.cost, .5)
  assert.equal(trace(s, 'axis', 'E3211', 'E3312', 1, 'foot')?.cost, 1)
  ensureSite(s, 'E3312').rail = 'destroyed'
  assert.equal(trace(s, 'axis', 'E3211', 'E3312', 1), null)
})

test('§§29.44, 29.55–58 apply weather to roads, wadis, bridges and river crossings', () => {
  const s = game()
  assert.equal(trace(s, 'axis', 'A1417', 'A1517', .5)?.cost, .5)
  assert.equal(trace(s, 'axis', 'A1512', 'A1513', 3, 'foot')?.cost, 3)
  assert.equal(trace(s, 'axis', 'E4026', 'E4127', 8)?.cost, 8)
  assert.equal(trace(s, 'axis', 'E0127', 'E0128', 10, 'foot')?.cost, 10)
  s.weather.A = 'sand'
  assert.equal(trace(s, 'axis', 'A1417', 'A1517', 1)?.cost, 1)
  assert.equal(trace(s, 'axis', 'A0119', 'A0120', 4)?.cost, 4)
  s.weather.A = s.weather.E = 'rain'
  assert.equal(trace(s, 'axis', 'A1417', 'A1517', 1)?.cost, 1)
  assert.equal(trace(s, 'axis', 'A1512', 'A1513', 3, 'foot'), null)
  assert.equal(trace(s, 'axis', 'E4026', 'E4127', 8), null)
  assert.equal(trace(s, 'axis', 'E0127', 'E0128', 10, 'foot'), null)
  assert.equal(trace(s, 'axis', 'E2329', 'E2428', 2)?.cost, 2)
})

test('§24.52 and §26.1 reflect work and mine changes without consuming stock or revealing fields', () => {
  const s = game()
  ensureSite(s, 'A1417').road = 'destroyed'
  assert.equal(trace(s, 'axis', 'A1417', 'A1517', .5), null)
  assert.equal(trace(s, 'axis', 'A1417', 'A1517', 1)?.cost, 1)
  ensureSite(s, 'A1417').road = 'built'
  assert.equal(trace(s, 'axis', 'A1417', 'A1517', .5)?.cost, .5)
  ensureSite(s, 'A0120').mine = { side: 'cw', dummy: false, revealed: false }
  const original = structuredClone(s)
  assert.equal(trace(s, 'cw', 'A0119', 'A0120', 6)?.cost, 6)
  assert.equal(trace(s, 'axis', 'A0119', 'A0120', 31), null)
  assert.equal(trace(s, 'axis', 'A0119', 'A0120', 32)?.cost, 32)
  assert.deepEqual(s, original)
})

test('R-110 and R-119 check both supply endpoints and every transit hex for combat units and ZOC', () => {
  const s = game()
  s.world!.control.A0120 = 'cw'
  const foe = counter(s, 'enemy', 'cw', 'A0120', { kind: 'truck' })
  assert.equal(trace(s, 'axis', 'A0119', 'A0121', 4)?.cost, 4)
  foe.kind = 'infantry'
  const p = pathfinder(s, 'axis')
  assert.equal(p.trace('A0119', 'A0121', 4), null)
  assert.equal(p.trace('A0119', 'A0120', 2), null)
  assert.equal(p.trace('A0120', 'A0119', 2), null)
  assert.equal(p.toAny(['A0120'], Infinity).size, 0)
  assert.equal(p.toAny(['A0119'], 2).has('A0120'), false)
  assert.equal(p.trace('A0119', 'A0121', 6)?.cost, 6)
  foe.hex = 'A0220'
  foe.stacking = 2
  assert.equal(trace(s, 'axis', 'A0119', 'A0120', 2), null)
  assert.equal(trace(s, 'axis', 'A0120', 'A0120', 0), null)
  const ally = counter(s, 'friendly', 'axis', 'A0120', { kind: 'truck' })
  assert.equal(trace(s, 'axis', 'A0119', 'A0120', 2), null)
  ally.kind = 'infantry'
  assert.equal(trace(s, 'axis', 'A0119', 'A0120', 2)?.cost, 2)
  assert.equal(pathfinder(s, 'axis').toAny(['A0120'], 2).get('A0119'), 2)
})

test('§§28.24 and 54.14 can measure to or through hostile units without opening a supply line', () => {
  const s = game()
  counter(s, 'guard', 'cw', 'A0120', { stacking: 2 })
  const p = pathfinder(s, 'axis')
  assert.equal(p.trace('A0119', 'A0121', 4, 'foot'), null)
  assert.deepEqual(p.trace('A0119', 'A0121', 4, 'escape'), { cost: 4, path: ['A0120', 'A0121'] })
  assert.equal(p.toAny(['A0121'], 4, 'escape').get('A0119'), 4)
  assert.equal(pathfinder(s, 'axis', { ignoreUnits: true }).distances('A0119', 2).get('A0120'), 2)
})

test('§9.33 a convoy route can bypass full roads on ordinary terrain but not at an escarpment', () => {
  const s = game()
  s.mode = 'logistics'
  s.logistics = true
  const column = counter(s, 'column', 'axis', 'A1517', { stacking: 5 })
  assert.equal(trace(s, 'axis', 'A1417', 'A1517', 2)?.cost, 2)
  s.registers.movement.markers.column = { hex: column.hex, terrain: 'clear', via: 'open' }
  assert.equal(trace(s, 'axis', 'A1417', 'A1517', 2)?.cost, .5)
  column.hex = 'A4132'
  assert.equal(trace(s, 'axis', 'A4133', 'A4132', 9), null)
  column.stacking = 4.5
  assert.equal(trace(s, 'axis', 'A4133', 'A4132', 9)?.cost, 9)
})

test('§§21.64 and 22.63 distinguish towing a marker from moving a tank delivery squadron', () => {
  const s = game()
  const enemy = counter(s, 'enemy', 'cw', 'A0120', { kind: 'truck' })
  const marker = () => pathfinder(s, 'axis', { towing: 'marker' })
  const squad = () => pathfinder(s, 'axis', { towing: 'squad', towingOrigin: 'A0120' })
  assert.equal(trace(s, 'axis', 'A0119', 'A0120', 2)?.cost, 2)
  assert.equal(marker().trace('A0119', 'A0120', 2), null)
  enemy.hex = 'A0220'
  enemy.kind = 'infantry'
  enemy.stacking = 2
  counter(s, 'escort', 'axis', 'A0120')
  assert.equal(marker().trace('A0119', 'A0120', 2)?.cost, 2)
  assert.equal(pathfinder(s, 'axis', { towing: 'squad', towingOrigin: 'A0119' }).trace('A0119', 'A0120', 2), null)
  assert.equal(squad().trace('A0120', 'A0119', 2)?.cost, 2)
})

test('§16.22 measures five traversed hexes, allowing the target ZOC and blocking unrelated patrol obstructions', () => {
  const s = game()
  const scout = counter(s, 'scout', 'axis', 'A0119', { kind: 'recce', motorized: true })
  const target = counter(s, 'target', 'cw', 'A0124', { stacking: 2 })
  const patrol = () => trace(s, 'axis', scout.hex, target.hex, 8, 'patrol', [scout])
  assert.deepEqual(patrol(), { cost: 5, path: ['A0120', 'A0121', 'A0122', 'A0123', 'A0124'] })
  assert.deepEqual(distances(s, 'axis', scout.hex, 5, 'patrol', [scout]), new Map([['A0124', 5]]))
  assert.equal(trace(s, 'axis', scout.hex, 'A0122', 5, 'patrol', [scout]), null)
  target.hex = 'A0125'
  assert.equal(patrol(), null)
  target.hex = 'A0124'
  const obstruction = counter(s, 'obstruction', 'cw', 'A0221', { stacking: 2 })
  assert.equal(patrol(), null)
  obstruction.stacking = 1
  obstruction.hex = 'A0121'
  assert.equal(patrol(), null)
  obstruction.status = 'eliminated'
  assert.equal(patrol()?.cost, 5)
  s.weather.A = 'rain'
  assert.equal(patrol(), null)
  s.weather.A = 'sand'
  assert.equal(patrol(), null)
})

test('patrol and §53.31 terrain access depends on every participant and counts hexes instead of CP', () => {
  const s = game()
  const scout = counter(s, 'scout', 'axis', 'A0119', { kind: 'recce', motorized: true })
  const tank = counter(s, 'tank', 'axis', 'A0119', { kind: 'armor', motorized: true })
  const enemy = counter(s, 'enemy', 'cw', 'A0118')
  assert.equal(trace(s, 'axis', scout.hex, enemy.hex, 1, 'patrol', [scout])?.cost, 1)
  assert.equal(trace(s, 'axis', scout.hex, enemy.hex, 1, 'patrol', [scout, tank]), null)
  assert.equal(traversable(s, tank, 1).has(enemy.hex), false)
  assert.equal(traversable(s, scout, 1).get(enemy.hex), 1)
  scout.hex = 'A0127'
  enemy.hex = 'A0128'
  s.registers.movement.profiles.scout = { mobility: 'motorcycle', flak: false }
  assert.equal(trace(s, 'axis', scout.hex, enemy.hex, 1, 'patrol', [scout]), null)
})

test('§53.31 single-destination searches agree with the whole traversable area at seams and marshes', () => {
  const s = game()
  for (const from of ['A1233', 'A0119', 'D0215', 'D0216', 'E1830']) {
    const destinations = new Set([from])
    for (let i = 0; i < 3; i++) for (const at of [...destinations])
      for (const next of neighbors(at)) destinations.add(next)
    for (const kind of ['armor', 'infantry', 'recce'] as const) {
      const u = counter(s, kind, 'axis', from, { kind, motorized: kind !== 'infantry' })
      const area = traversable(s, u, 3)
      for (const to of destinations) assert.equal(canTraverse(s, u, to, 3), area.has(to), kind + ' ' + from + ' ' + to)
    }
  }
})

test('§9.35 forbids overstacking and hostile ZOC even on a retreat transit hex', () => {
  const s = game()
  const u = counter(s, 'mover', 'axis', 'A0119')
  const retreats = () => retreatPaths(s, 'axis', u.hex, 2, [u])
  const path = retreats().find(r => r.path.at(-1) === 'A0121')
  assert.deepEqual(path?.steps.map(step => step.to), ['A0120', 'A0121'])
  assert.equal(path?.cost, 4)
  const crowd = counter(s, 'crowd', 'axis', 'A0120', { stacking: 6 })
  assert.equal(retreats().some(r => r.path.includes(crowd.hex)), false)
  crowd.status = 'eliminated'
  counter(s, 'block', 'cw', 'A0220', { stacking: 2 })
  assert.equal(retreats().some(r => r.path.includes('A0120')), false)
  crowd.status = 'active'
  crowd.stacking = 1
  assert.equal(retreats().some(r => r.path.includes('A0120')), true)
})

test('Dijkstra finds a lower-CP detour and a least-cost goal with stable tie breaks', () => {
  const s = game()
  const p = pathfinder(s, 'axis')
  assert.deepEqual(p.trace('A4132', 'A4232', 6, 'foot'), { cost: 6, path: ['A4133', 'A4232'] })
  assert.deepEqual(p.nearest('A0119', ['A0121', 'A0219', 'A0120'], 5), { to: 'A0120', cost: 2, path: ['A0120'] })
  assert.deepEqual(p.nearest('A0119', ['A0120', 'A0219', 'A0121'], 5), { to: 'A0120', cost: 2, path: ['A0120'] })
  assert.equal(p.nearest('A0119', [], Infinity), null)
  assert.deepEqual(p.nearest('A0119', ['A0119'], 0), { to: 'A0119', cost: 0, path: [] })
})

test('multi-source reverse costs honor forward entry prices and reach every eligible D-sheet source', () => {
  const s = game(), p = pathfinder(s, 'axis')
  assert.equal(p.toAny(['A1014'], 1.5).has('A1015'), false)
  assert.equal(p.toAny(['A1014'], 1.5, 'foot').get('A1015'), 1.5)
  assert.equal(p.toAny(['A1015'], 1).get('A1014'), 1)
  const sources = [...cells.keys()].filter(h => h[0] === 'D' && isLand(h))
  const result = p.toAny(sources, Infinity)
  assert.ok(result.size > 6000)
  for (const at of sources) assert.equal(result.get(at), 0)
  for (const at of [...place('tobruk'), ...place('nofilia'), 'E1730']) {
    const hit = p.nearest(at, sources, Infinity)
    assert.ok(hit)
    assert.equal(hit.cost, result.get(at))
    assert.ok(sources.includes(hit.to))
    let prev = at, cost = 0
    for (const next of hit.path) {
      assert.ok(adjacent(prev, next))
      cost += p.trace(prev, next, 20)!.cost
      prev = next
    }
    assert.equal(prev, hit.to)
    assert.equal(cost, hit.cost)
  }
})

test('every mainland distance equals the cheapest legal forward step plus the remaining distance', () => {
  // Check the Bellman optimality equation independently of the search queue
  // and its edge cache, including hexes with no way to reach any source.
  const s = game()
  const sources = new Set([...place('cairo'), ...place('tobruk'), ...place('nofilia')])
  for (const weather of ['normal', 'rain', 'sand'] as const) {
    s.weather = { A: weather, B: weather, C: weather, D: weather, E: weather }
    const p = pathfinder(s, 'axis')
    for (const kind of ['truck', 'foot'] as const) {
      const u = makeUnit('axis', {
        id: 'test', kind: kind === 'truck' ? 'truck' : 'infantry',
        cpa: kind === 'truck' ? 30 : 10, hex: 'trace', toe: 1,
      })
      const costs = p.toAny(sources, Infinity, kind)
      for (const at of cells.keys()) {
        if (!isLand(at) || at[0] === 'M') continue
        let best = sources.has(at) ? 0 : Infinity
        for (const next of neighbors(at)) {
          const remaining = costs.get(next)
          if (remaining === undefined) continue
          for (const step of routeSteps(s, at, next)) {
            const price = routePrice(s, u, at, step)
            if (price) best = Math.min(best, price.cp + remaining)
          }
        }
        assert.equal(costs.get(at) ?? Infinity, best, [at, weather, kind].join(' '))
      }
    }
  }
})
