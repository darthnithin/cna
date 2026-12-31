import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { gzipSync } from 'node:zlib'
import { buildSync } from 'esbuild'
import { nextPlayer, runAction, startGame } from '../src/gameplay.ts'
import { graph } from '../src/graph.ts'
import { createMatch, stateHash, type GameLog } from '../src/match.ts'
import { emptyStock, sides, type Game, type Side } from '../src/model.ts'
import { observe } from '../src/observation.ts'
import { oaCounters } from '../src/setup/oa.ts'
import { cells } from '../src/world/map.ts'
import { finalFacts } from '../src/world/victory.ts'
import { compileReel } from '../ui/reel-source.ts'
import { Reel, type Frame, type ReelUnit } from '../ui/reel.ts'

const example = readFileSync(new URL('../examples/last-chance.json', import.meta.url), 'utf8')
const unitFields = [
  'id', 'side', 'hex', 'status', 'kind', 'toe', 'maxToe', 'cohesion', 'cp', 'cpa', 'morale',
  'stacking', 'pinned', 'engaged', 'italian', 'motorized', 'reserve', 'railUsed', 'work',
] as const

function checkPosition(s: Game, f: Frame) {
  assert.deepEqual([f.turn, f.stage, f.phase, f.actor, f.first, f.phasing, f.initiative, f.repeat, f.rommel],
    [s.turn, s.stage, s.phase, nextPlayer(s), s.first, s.phasing, s.initiative, s.repeat, s.rommel])
  assert.deepEqual(f.result, s.result)
  assert.deepEqual(f.weather, s.weather)
  assert.deepEqual(f.control, s.world!.control)
  const command = s.registers.command.hex
  assert.equal(f.commandHex, s.rommel === 'present' && command && cells.has(command) ? command : null)
  assert.equal(f.units.length, Object.keys(s.units).length)
  assert.equal(new Set(f.units.map(u => u.id)).size, f.units.length)
  const expected = { cw: 0, axis: 0 }
  const passengers = new Set(Object.values(s.registers.fleet.ships).map(v => v.passenger))
  for (const u of f.units) {
    const ref = s.units[u.id]
    assert.ok(ref && !u.masked && u.name)
    for (const k of unitFields) assert.equal(u[k], ref[k], 'Wrong ' + k + ' for ' + u.id)
    const truck = s.registers.transport.trucks[u.id]
    assert.equal(u.truckOrigin, truck?.origin ?? null)
    const equipment = s.registers.oa?.[u.id]?.holdings.filter(h => h.points &&
      (h.weapon.startsWith('weapon:') || h.weapon === 'armoured-car')).sort((a, b) => b.points - a.points) ?? []
    assert.deepEqual(u.equipment.map(({ weapon, points }) => ({ weapon, points })), equipment)
    assert.deepEqual(u.stock, ref.stock)
    assert.deepEqual(u.cargo, truck?.cargo ?? emptyStock())
    assert.equal(u.host, truck?.host ?? null)
    assert.equal(u.attached, s.registers.forces.attached[u.id] ?? null)
    assert.equal(u.guns, s.registers.forces.guns[u.id]?.quantity ?? 0)
    assert.equal(u.airPinned, !!ref.airPinned)
    assert.equal(u.embarked, passengers.has(u.id))
    assert.equal(u.hidden, !!s.registers.recon.raiders[u.id]?.hidden || u.id === s.registers.recon.escort?.sas)
    if (ref.status === 'active' && !ref.id.startsWith('rp-defense:') &&
        !['raider', 'truck', 'sgsu', 'recovery'].includes(ref.kind)) expected[ref.side] += ref.toe
  }
  assert.equal(f.depots.length, Object.keys(s.depots).length)
  for (const { masked, ...d } of f.depots) {
    assert.ok(!masked)
    assert.deepEqual(d, s.depots[d.id])
  }
  for (const side of sides) {
    assert.equal(f.stats[side].toe, expected[side])
    const aircraft = Object.values(s.registers.air.planes).filter(p => p.side === side && !p.damage)
    const groups = f.air.filter(g => g.side === side)
    assert.equal(groups.reduce((n, g) => n + g.count, 0), aircraft.length)
    assert.equal(groups.filter(g => g.airborne).reduce((n, g) => n + g.count, 0),
      aircraft.filter(p => p.flight?.status === 'flying').length)
    const counts = new Map<string, number>()
    for (const p of aircraft) counts.set(p.model, (counts.get(p.model) ?? 0) + 1)
    for (const g of groups) counts.set(g.model, (counts.get(g.model) ?? 0) - g.count)
    assert.ok([...counts.values()].every(n => n === 0))
  }
}

function checkPerspective(reel: Reel, rev: number, s: Game, side: Side) {
  const f = reel.frame(rev, side), v = observe(s, side)
  const own = f.units.filter(u => !u.masked)
  const contacts = f.units.filter(u => u.masked)
  assert.deepEqual(own.map(u => u.id).sort(), Object.keys(v.units).sort())
  assert.ok(own.every(u => u.side === side))
  const byId = (u: {id: string}, v: {id: string}) => u.id.localeCompare(v.id)
  const face = ({ id, kind, side, hex, stacking }: ReelUnit) => ({ id, kind, side, hex, stacking })
  assert.deepEqual(contacts.filter(u => !u.id.startsWith('contact:')).map(face).sort(byId), v.enemy.units.sort(byId))
  assert.deepEqual(contacts.filter(u => u.id.includes(':Convoy:')).map(u => u.hex).sort(), v.enemy.convoys)
  assert.deepEqual(contacts.filter(u => u.id.includes(':Guard:')).map(u => u.hex).sort(), v.enemy.guards)
  for (const u of contacts) {
    assert.ok(u.side !== side && u.visible && !u.hidden && !u.pinned && !u.engaged && !u.formation)
    assert.deepEqual(u.stock, emptyStock())
    assert.deepEqual(u.cargo, emptyStock())
    assert.deepEqual([u.toe, u.maxToe, u.cp, u.cpa, u.cohesion, u.morale, u.guns], [0, 0, 0, 0, 0, 0, 0])
    assert.equal(u.attached, null)
    assert.equal(u.host, null)
    assert.deepEqual(u.equipment, [])
    assert.equal(u.truckOrigin, null)
  }
  const enemyDepots = f.depots.filter(d => d.masked)
  assert.deepEqual(enemyDepots.map(d => d.hex), v.enemy.depots)
  for (const d of enemyDepots) {
    assert.equal(d.kind, 'dump')
    assert.deepEqual(d.stock, emptyStock())
    assert.equal(s.depots[d.id], undefined)
  }
  assert.deepEqual(f.depots.filter(d => !d.masked).map(d => d.id).sort(), Object.keys(v.depots).sort())
  assert.ok(f.air.every(g => g.side === side))
  const opposingFleet = f.fleet.filter(ship => ship.side !== side)
  if (side === 'axis') assert.deepEqual(opposingFleet.map(({ name, hex }) => ({ name, hex })), v.registers.fleet.enemyShips)
  else assert.deepEqual(opposingFleet.map(({ id, hex }) => ({ id, hex })), v.registers.fleet.enemyBoats)
  assert.ok(Object.values(f.stats[side === 'cw' ? 'axis' : 'cw']).every(n => n === 0))
  assert.equal(f.victory, null)
}

test('Last Chance reel matches engine after every decision, including backward seeks across checkpoints', () => {
  const log: GameLog = JSON.parse(example)
  const packed = compileReel(log)
  assert.deepEqual(log, JSON.parse(example))
  const wire = JSON.stringify(packed)
  assert.ok(gzipSync(wire).length < 200_000, 'Unexpected growth in the projected Last Chance example')
  const reel = new Reel(JSON.parse(wire))
  assert.equal(reel.hash, log.stateHash)
  assert.deepEqual(reel.options, log.options)
  assert.deepEqual(reel.setupDice, log.setupDice)
  assert.equal(reel.actions.length, log.actions.length)
  const s = startGame(log.options)
  const samples = new Map<number, Frame>()
  const checked = new Set<string>()
  let prior: Frame | null = null
  for (let rev = 0; rev <= reel.actions.length; rev++) {
    if (rev) {
      const e = log.actions[rev - 1]
      const { revision, summary, unit, airframe, from, to, target, changed, ...actual } = reel.actions[rev - 1]
      const plane = unit ? s.registers.air.planes[unit] : undefined
      assert.equal(airframe?.model, plane?.model)
      if (plane?.designation) assert.equal(airframe?.designation,plane.designation)
      assert.deepEqual(actual, e)
      assert.equal(revision, rev)
      assert.ok(summary.length)
      assert.equal(changed, reel.affected(rev).length)
      assert.equal(reel.phaseTitles[e.phase], graph[e.phase].title)
      if (e.name === 'movement.move') {
        assert.equal(unit, e.data.unit)
        assert.equal(from, s.units[unit!].hex)
        assert.ok(reel.affected(rev).includes(unit!))
      }
      if (e.name === 'combat.assault' || e.name === 'air.assign') assert.equal(target, e.data.target)
      runAction(s, { actor: e.actor, name: e.name, data: e.data })
      if (e.name === 'movement.move') assert.equal(to, s.units[unit!].hex)
    }
    const f = reel.frame(rev)
    assert.equal(f.revision, rev)
    checkPosition(s, f)
    if (prior) for (const side of sides) {
      for (const key of ['arrived', 'reduced', 'restored'] as const) {
        assert.ok(f.stats[side][key] >= prior.stats[side][key])
      }
    }
    if (!checked.has(s.phase) && ['setup', 'airDeployment', 'movement', 'reaction', 'barrage', 'trucks', 'finished'].includes(s.phase)) {
      for (const side of sides) checkPerspective(reel, rev, s, side)
      checked.add(s.phase)
    }
    if (rev % 128 <= 1 || rev % 128 === 127 || rev === reel.actions.length) samples.set(rev, f)
    prior = f
  }
  assert.ok(checked.has('finished') && checked.has('movement'))
  assert.deepEqual(reel.result, s.result)
  assert.equal(reel.hash, stateHash(s))
  assert.deepEqual(reel.frame(log.actions.length).victory, finalFacts(s))
  assert.deepEqual(reel.stages.map(({ turn, stage }) => [turn, stage]), [[102, 1], [102, 2], [102, 3]])
  for (const { revision, turn, stage } of reel.stages) {
    assert.equal(reel.frame(revision).turn, turn)
    assert.equal(reel.frame(revision).stage, stage)
    if (revision) assert.notEqual(reel.frame(revision - 1).stage, stage)
  }
  for (const [rev, expected] of [...samples].reverse()) assert.deepEqual(reel.frame(rev), expected)
  const copy = reel.frame(0)
  const u = copy.units.find(u => oaCounters.has(u.id))!
  assert.equal(u.name, oaCounters.get(u.id)!.name)
  u.stock.fuel++
  copy.control.C1010 = 'cw'
  copy.weather.A = 'sand'
  copy.depots.length = 0
  copy.stats.cw.toe++
  assert.deepEqual(reel.frame(0), samples.get(0))
  for (const n of [-1, 0.5, NaN, reel.actions.length + 1]) assert.throws(() => reel.frame(n), RangeError)
})

test('Empty and partial logs retain the current actor and reject false stamps, dice and digest', () => {
  const m = createMatch({ scenario: 'graziani', mode: 'land', seed: 42 })
  const initial = new Reel(compileReel(m.log()))
  assert.equal(initial.actions.length, 0)
  assert.equal(initial.frame(0).actor, m.actor)
  assert.equal(initial.frame(0).phase, 'setup')
  m.submit({ actor: m.actor!, name: 'pass' })
  const partial = new Reel(compileReel(m.log()))
  assert.equal(partial.frame(1).actor, m.actor)
  assert.equal(partial.result, null)
  assert.equal(partial.frame(1).victory, null)
  const reject = (alter: (l: GameLog) => void, match: RegExp) => {
    const record = m.log()
    alter(record)
    assert.throws(() => compileReel(record), match)
  }
  reject(l => { l.setupDice.push(6) }, /dice differ/)
  reject(l => { l.actions[0].dice.push(2) }, /Action 1.*dice differ/)
  reject(l => { l.actions[0].actor = 'cw' }, /Action 1.*Waiting/)
  reject(l => { l.actions[0].turn++ }, /Out-of-sequence/)
  reject(l => { l.actions[0].stage = 2 }, /Out-of-sequence/)
  reject(l => { l.actions[0].phase = 'weather' }, /Out-of-sequence/)
  reject(l => { l.stateHash = '0'.repeat(64) }, /different state hash/)
  assert.throws(() => compileReel({ ...m.log(), snapshot: {} }))
})

test('Browser reader has no runtime dependencies or engine bundle', () => {
  const result = buildSync({
    entryPoints: [fileURLToPath(new URL('../ui/reel.ts', import.meta.url))],
    bundle: true, platform: 'browser', format: 'esm', write: false, metafile: true,
  })
  assert.equal(Object.keys(result.metafile.inputs).length, 1)
})
