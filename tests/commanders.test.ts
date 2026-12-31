import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { botFactory, botNames, commanderBot, createMatch, playBots, replay, scriptedBot, type PlayerPort } from '../src/index.ts'
import { readJson } from '../src/files.ts'
import { playerView } from '../src/observation.ts'
import { withdrawalPlanner } from '../src/strategy/withdrawal.ts'
import { place } from '../src/world/map.ts'

function cli(...args: string[]) {
  const result = spawnSync(process.execPath, ['src/cli.ts', ...args], { input: '', encoding: 'utf8' })
  assert.ifError(result.error)
  return result
}

test('bot registry | each seat gets a fresh player, with the reference as default', () => {
  assert.equal(botFactory(), scriptedBot)
  assert.equal(botFactory('commander'), commanderBot)
  for (const name of botNames) assert.notEqual(botFactory(name)(), botFactory(name)())
  for (const name of ['constructor', '__proto__', 'toString', '', 'Commander']) {
    assert.throws(() => botFactory(name), /Unknown commander/)
  }
})

test('commander | replenish a posted column with supplies and local water through the public port', () => {
  const m = createMatch({ scenario: 'campaign', mode: 'full', seed: 1979 })
  const bots = { cw: scriptedBot(), axis: commanderBot() }
  const ports = { axis: m.port('axis'), cw: m.port('cw') }
  const seen = new Set<string>()
  while (!seen.has('rations.draw')) {
    const actor = m.actor!
    assert.ok(actor && m.length < 120)
    const order = bots[actor](ports[actor])
    const truck = order.data?.truck
    if (actor === 'axis' && m.phase === 'distribution' && typeof truck === 'string') {
      const cargo = () => ports.axis.view(['transport']).registers.transport.trucks[truck].cargo
      const before = cargo()
      m.submit({ actor, ...order })
      const resource = order.name === 'rations.draw' ? 'water' : 'stores'
      assert.ok(cargo()[resource] > before[resource])
      seen.add(order.name)
    } else m.submit({ actor, ...order })
  }
  assert.ok(seen.has('transport.load'))
  assert.deepEqual(replay(m.log()).snapshot(), m.snapshot())
})

test('commander | release rear battalions only in the final six weeks and retain a guard', () => {
  const m = createMatch({ scenario: 'campaign', mode: 'full', seed: 1979 })
  const state = m.snapshot(), original = m.port('cw')
  state.phase = 'reorganization'
  const hex = place('cairo')[0]
  const delta = new Set([...place('cairo'), ...place('alexandria')])
  for (const u of Object.values(state.units)) if (delta.has(u.hex)) u.hex = place('mersa-matruh')[0]
  // Three free battalions, plus one hosting trucks, one in training and a flak unit.
  for (const id of ['8-fld', '1-ches', '2-kor', '2-sctgds', '1-wlch', '9-haa']) state.units['unit:cw:' + id].hex = hex
  const p: PlayerPort = { ...original, view: playerView(() => state, 'cw'), validate: () => ({ ok: true }) }
  const tick = (turn: number) => ({ ...p.status(), turn, stage: 1 as const, phase: 'reorganization' as const,
    orders: ['forces.withdraw'] })
  const choose = withdrawalPlanner()
  assert.equal(choose(p, tick(105)), undefined)
  const first = choose(p, tick(106)), second = choose(p, tick(106))
  assert.equal(first?.name, 'forces.withdraw')
  assert.equal(second?.name, 'forces.withdraw')
  const released = [first?.data?.unit, second?.data?.unit]
  assert.equal(new Set(released).size, 2)
  assert.ok(released.includes('unit:cw:1-ches'))
  assert.ok(released.includes('unit:cw:8-fld') || released.includes('unit:cw:2-kor'))
  assert.equal(choose(p, tick(106)), undefined)
  const threat = state.units[p.view([]).enemy.units[0].id]
  threat.hex = place('alexandria')[0]
  assert.ok(p.view([]).enemy.units.some(u => u.hex === threat.hex))
  assert.equal(choose(p, tick(107)), undefined)
})

test('CLI | select sides independently, reproduce the public API and replay without policies', () => {
  const temp = mkdtempSync(join(tmpdir(), 'cna-players-'))
  const file = join(temp, 'trial.json.gz')
  const options = { scenario: 'brevity', seed: 1979 } as const
  try {
    for (const side of ['axis', 'cw'] as const) {
      const run = cli('play', '--scenario', 'brevity', '--seed', '1979', '--' + side, 'commander', '--log', file)
      assert.equal(run.status, 0, run.stderr)
      const log = readJson(file)
      const reference = playBots(options, { axis: scriptedBot(), cw: scriptedBot(), [side]: commanderBot() })
      assert.deepEqual(log, reference.log())
      assert.equal(JSON.parse(run.stdout).stateHash, reference.hash)
      assert.equal(replay(log).hash, reference.hash)
    }
    assert.match(cli('replay', file, '--cw', 'scripted').stderr, /only for play/)
    assert.match(cli('play', '--scenario', 'brevity', '--axis', 'missing').stderr, /Unknown commander/)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})

function openingThrough(scenario: 'italian' | 'tobruk', side: 'axis' | 'cw', turn: number) {
  const match = createMatch({ scenario, mode: 'full', seed: 1979 })
  const ports = { axis: match.port('axis'), cw: match.port('cw') }
  const bots = { axis: scriptedBot(), cw: scriptedBot(), [side]: commanderBot() }
  while (match.actor) {
    const actor = match.actor, p = ports[actor]
    if (p.status().turn > turn) break
    assert.ok(match.length < 2300)
    match.submit({ actor, ...bots[actor](p) })
  }
  assert.ok(match.actor)
  assert.deepEqual(replay(match.log()).snapshot(), match.snapshot())
  return match
}

test('commander | reach the two western villages by separate routes and construct real dumps', () => {
  const m = openingThrough('italian', 'cw', 5)
  const v = m.port('cw').view([])
  for (const [name, id] of [['agedabia', 'unit:cw:2-rflbde'], ['mersa-brega', 'unit:cw:1-fr-mtr-marine']]) {
    const hex = place(name)[0]
    assert.equal(v.units[id].hex, hex)
    assert.ok(Object.values(v.depots).some(d => d.hex === hex && d.kind === 'dump'))
    assert.ok(m.log().actions.some(a => a.name === 'supply.build' && a.data.unit === id))
  }
})

test('commander | detach the engineers and attack the Tobruk perimeter from the west', () => {
  const m = openingThrough('tobruk', 'axis', 31)
  const actions = m.log().actions.filter(a => a.actor === 'axis')
  const split = actions.findIndex(a => a.name === 'forces.detach' && a.data.unit === 'unit:de:200-pi-bn')
  const attack = actions.findIndex(a => a.name === 'combat.assault' && a.data.target === place('tobruk')[0])
  assert.ok(split >= 0 && attack > split)
})
