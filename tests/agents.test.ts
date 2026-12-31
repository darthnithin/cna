import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { readJson } from '../src/files.ts'
import { replay, sides, type GameLog } from '../src/index.ts'

function cli(...args: string[]) {
  const run = spawnSync(process.execPath, ['src/cli.ts', 'play', ...args], {
    input: '', encoding: 'utf8', timeout: 30_000,
  })
  assert.ifError(run.error)
  return run
}

function sandbox(t: test.TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'agent games '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return (name: string) => join(dir, name)
}

const agent = 'examples/agent.mjs'
test('external players | independent processes play an entire printed scenario through scoring', t => {
  const path = sandbox(t), log = path('log.json.gz'), state = path('final.json')
  const run = cli('--scenario', 'last-chance', '--axis-agent', agent, '--cw-agent', agent,
    '--log', log, '--state', state, '--agent-timeout-ms', '15000')
  assert.equal(run.status, 0, run.stderr)
  const m = replay(readJson(log))
  assert.equal(m.phase, 'finished')
  assert.equal(m.hash, JSON.parse(run.stdout).stateHash)
  for (const side of sides) assert.ok(m.log().actions.some(a => a.actor === side && a.name === 'movement.move'))
  assert.equal(readFileSync(state, 'utf8'), JSON.stringify(m.snapshot(), null, 2) + '\n')
})

test('external players | route interruptions privately and replay sealed orders with exact handovers', t => {
  const path = sandbox(t), log = readJson('examples/last-chance.json') as GameLog
  // Give each program only its own decisions, without the seed, dice or opponent orders.
  for (const side of sides) {
    const own = log.actions.flatMap(({ actor, name, data }, revision) =>
      side === actor ? [{ revision, action: { actor, name, data } }] : [])
    writeFileSync(path(side + '.mjs'), `
      import assert from 'node:assert/strict'
      import { writeFileSync } from 'node:fs'
      import { createInterface } from 'node:readline'
      const input = createInterface({ input: process.stdin })[Symbol.asyncIterator]()
      async function read() { return JSON.parse((await input.next()).value) }
      async function ask(q) { console.log(JSON.stringify(q)); return read() }
      const side = '${side}', decisions = ${JSON.stringify(own)}
      const interrupts = []
      let first = true
      for (const {revision, action} of decisions) {
        const firstLine = await read()
        assert.equal(firstLine.event, 'turn')
        const s = firstLine.status
        assert.equal(s.actor, side)
        assert.equal(s.current, side)
        assert.equal(s.revision, revision)
        if (s.interrupt) interrupts.push(s.interrupt)
        if (first) {
          first = false
          const wrong = side === 'cw' ? 'axis' : 'cw'
          console.log('invalid json')
          assert.equal((await read()).ok, false)
          assert.equal((await ask({ op:'view', actor:wrong })).ok, false)
          const {view} = await ask({ op:'view', registers:[] })
          assert.equal(view.actor, side)
          assert.ok(Object.values(view.units).every(u => u.side === side))
          assert.ok(!Object.hasOwn(view, 'seed') && !Object.hasOwn(view, 'world'))
          assert.equal((await ask({ op:'submit', revision, action:{...action, actor:wrong} })).ok, false)
          assert.equal((await ask({ op:'submit', revision:revision + 1, action })).ok, false)
          assert.equal((await ask({ op:'validate', action })).ok, true)
          assert.deepEqual((await ask({ op:'status' })).status, s)
        }
        assert.deepEqual(await ask({ op:'submit', revision, action }),
          { ok:true, accepted:true, revision:revision+1 })
      }
      const last = await read()
      assert.deepEqual(Object.keys(last).sort(), ['event', 'result'])
      assert.equal(last.event, 'finished')
      writeFileSync(${JSON.stringify(path(side + '.receipt'))}, JSON.stringify({ interrupts, result:last.result }))
    `)
  }
  const saved = path('game.json.gz')
  const run = cli('--axis-agent', path('axis.mjs'), '--cw-agent', path('cw.mjs'), '--log', saved)
  assert.equal(run.status, 0, run.stderr)
  assert.deepEqual(readJson(saved), log)
  const interrupts = new Set<string>()
  for (const side of sides) {
    const last = JSON.parse(readFileSync(path(side + '.receipt'), 'utf8'))
    assert.deepEqual(last.result, JSON.parse(run.stdout).result)
    for (const i of last.interrupts) interrupts.add(i)
  }
  assert.ok(interrupts.has('fallback') && interrupts.has('prisoners'))
})

test('external players | a crash saves only accepted orders and a fresh process can continue', t => {
  const path = sandbox(t), stopped = path('stopped.mjs'), log = path('partial.json.gz')
  writeFileSync(stopped, `
    import { createInterface } from 'node:readline'
    const input = createInterface({ input: process.stdin })[Symbol.asyncIterator]()
    const {status} = JSON.parse((await input.next()).value)
    console.log(JSON.stringify({op:'submit', revision:status.revision, action:{actor:status.actor, name:'pass'}}))
    await input.next()
    process.exit(1)
  `)
  const bad = cli('--scenario', 'brevity', '--axis-agent', stopped, '--cw', 'commander', '--log', log)
  assert.notEqual(bad.status, 0)
  assert.match(bad.stderr, /Agent axis stopped at revision/)
  assert.equal(bad.stdout, '')
  const partial = replay(readJson(log))
  assert.ok(partial.length > 0 && partial.actor === 'axis' && !partial.result)
  const newLog = path('complete.json.gz')
  const again = cli('--resume', log, '--axis-agent', agent, '--cw', 'commander', '--log', newLog)
  assert.equal(again.status, 0, again.stderr)
  const full = replay(readJson(newLog))
  assert.equal(full.phase, 'finished')
  assert.deepEqual(full.log().actions.slice(0, partial.length), partial.log().actions)
})

test('external players | refuse ambiguous seats and stop on a missing or silent agent', t => {
  const path = sandbox(t), silent = path('silent.mjs')
  writeFileSync(silent, 'process.stdin.resume()')
  assert.match(cli('--cw', 'commander', '--cw-agent', agent).stderr, /Choose one/)
  assert.match(cli('--cw-agent', agent, '--agent-timeout-ms', '0').stderr, /positive timer/)
  assert.match(cli('--axis-agent', agent, '--cw-agent', path('absent')).stderr, /ENOENT/)
  const result = cli('--axis-agent', silent, '--agent-timeout-ms', '250')
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /exceeded 250 ms/)
})
