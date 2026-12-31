/**
 * Public-API samples. Each play and each replay gets a fresh process.
 * Example: node tools/benchmark.ts --scenario last-chance --rounds 3 \
 *   --revision 942b78a --revision 0bd19d0 --revision working
 *
 * A revision uses its own source and data with the installed dependencies.
 * The first play supplies the common replay log. Pass --log to keep that log
 * or to require every run to match an existing JSON or gzip record.
 * --commanders REV runs that revision's original scriptedBot implementations
 * against every tested Match, including clients that request complete views.
 * --warmup N first exercises N complete, checked games in each worker.
 * --only compare-ports performs an untimed check of each committed position.
 * --only profile also attributes play time to setup, public calls and submit.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { cpus } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { readJson, writeJson } from '../src/files.ts'
import type { Bot, GameLog, Mode, PlayerPort, ScenarioId } from '../src/index.ts'

const { values } = parseArgs({ options: {
  scenario: { type: 'string', default: 'last-chance' },
  mode: { type: 'string', default: 'full' },
  seed: { type: 'string', default: '1979' },
  rounds: { type: 'string', default: '1' },
  warmup: { type: 'string', default: '0' },
  revision: { type: 'string', multiple: true },
  commanders: { type: 'string' },
  log: { type: 'string' }, only: { type: 'string' },
  // Internal worker argument. The driver has already frozen this source.
  root: { type: 'string' },
} })
const config = { scenario: values.scenario as ScenarioId, mode: values.mode as Mode, seed: Number(values.seed) }
const operations = values.only ? [values.only] : ['play', 'replay']
const warmup = Number(values.warmup)
assert.ok(Number.isSafeInteger(warmup) && warmup >= 0, 'Expected a nonnegative whole --warmup count')
assert.ok(operations.every(op => ['play', 'replay', 'setup', 'profile', 'compare-ports'].includes(op)),
  'Expected --only play, replay, setup, profile or compare-ports')

type Engine = typeof import('../src/index.ts')
const load = (root: string): Promise<Engine> => import(pathToFileURL(join(root, 'src/index.ts')).href)

/** Diagnostic timings only. The submit interval runs from the return of
 * the bot through the host's onStep callback. Decisions include port calls. */
function profiler(client: Engine) {
  const bin = () => ({ calls: 0, elapsedMs: 0 })
  const stats = { setup: bin(), decision: bin(), status: bin(), view: bin(), moves: bin(), validate: bin(), submit: bin() }
  function timed<F extends (...args: never[]) => unknown>(key: keyof typeof stats, fn: F): F {
    return ((...args: Parameters<F>) => {
      const start = performance.now()
      try { return fn(...args) }
      finally { stats[key].elapsedMs += performance.now() - start; stats[key].calls++ }
    }) as F
  }
  let returned = 0, start = 0
  function commander(): Bot {
    const choose = timed('decision', client.scriptedBot())
    let wrapped: PlayerPort | undefined
    return port => {
      if (!stats.setup.calls) stats.setup = { calls: 1, elapsedMs: performance.now() - start }
      wrapped ??= Object.freeze({ side: port.side, status: timed('status', port.status), view: timed('view', port.view),
        moves: timed('moves', port.moves), validate: timed('validate', port.validate) })
      const action = choose(wrapped)
      returned = performance.now()
      return action
    }
  }
  function run(engine: Engine) {
    start = performance.now()
    return engine.playBots(config, { axis: commander(), cw: commander() }, () => {
      stats.submit.elapsedMs += performance.now() - returned
      stats.submit.calls++
    })
  }
  return { stats, run }
}

async function sample(root: string, operation: string, file: string) {
  const engine = await load(root)
  const playing = operation === 'play' || operation === 'profile'
  const client = values.commanders && playing ? await load(values.commanders) : engine
  const profile = operation === 'profile' ? profiler(client) : undefined
  const reference = existsSync(file) ? readJson(file) as GameLog : undefined
  if (operation === 'replay') assert.ok(reference, 'Standalone replay needs an existing --log')
  const cpuStart = process.cpuUsage()
  const start = performance.now()
  const match = profile ? profile.run(engine) : operation === 'setup' ? engine.createMatch(config)
    : operation === 'play' ? engine.playBots(config, values.commanders
      ? { axis: client.scriptedBot(), cw: client.scriptedBot() } : undefined) : engine.replay(reference)
  const elapsedMs = performance.now() - start
  const cpu = process.cpuUsage(cpuStart)
  const timings = { elapsedMs, cpuMs: (cpu.user + cpu.system) / 1000, maxRssKiB: process.resourceUsage().maxRSS }

  // Deliberately outside the timing window, including the first file write.
  const record = match.log()
  assert.deepEqual(record.options, { ...config, openingRoll: false })
  if (operation === 'setup') {
    if (reference) {
      assert.deepEqual(record.options, reference.options)
      assert.deepEqual(record.setupDice, reference.setupDice)
    }
    return { ...timings, hash: record.stateHash }
  }
  assert.equal(match.phase, 'finished')
  assert.equal(match.actor, null)
  assert.ok(match.result)
  const dice = record.actions.reduce((sum, a) => sum + a.dice.length, record.setupDice.length)
  const stages = new Set(record.actions.filter(a => a.phase === 'declaration').map(a => a.turn + '.' + a.stage)).size
  assert.equal(dice, match.snapshot().world!.draws)
  if (match.result.level !== 'automatic') assert.equal(stages, engine.countStages(config.scenario))
  if (reference) {
    assert.deepEqual(record.setupDice, reference.setupDice)
    assert.equal(record.actions.length, reference.actions.length)
    for (let i = 0; i < record.actions.length; i++) {
      if (!isDeepStrictEqual(record.actions[i], reference.actions[i]))
        assert.deepEqual(record.actions[i], reference.actions[i], 'Different receipt at action ' + (i + 1))
    }
    assert.equal(record.stateHash, reference.stateHash)
  } else writeJson(file, record)
  // Replayed object keys can be inserted in schema order. Digest the common
  // reference after checking all its receipts, regardless of file encoding.
  const logHash = createHash('sha256').update(JSON.stringify(reference ?? record)).digest('hex')
  if (reference && playing)
    assert.equal(createHash('sha256').update(JSON.stringify(record)).digest('hex'), logHash, 'Different active log encoding')
  return { ...timings, stages, actions: match.length, dice, result: match.result, hash: record.stateHash, logHash,
    profile: profile?.stats }
}
type Sample = Awaited<ReturnType<typeof sample>>
const print = (row: unknown) => console.log(JSON.stringify(row))
const repo = resolve(import.meta.dirname, '..')

function freeze(revision: string, folder: string) {
  if (revision === 'working') return { revision, root: repo }
  const commit = execFileSync('git', ['rev-parse', '--verify', '--end-of-options', revision + '^{commit}'],
    { cwd: repo, encoding: 'utf8' }).trim()
  const archive = execFileSync('git', ['archive', commit, 'package.json', 'src', 'data'],
    { cwd: repo, maxBuffer: 64 * 1024 * 1024 })
  mkdirSync(folder)
  execFileSync('tar', ['-x', '-C', folder], { input: archive })
  return { revision, root: folder, commit }
}

function median(values: number[]) {
  values.sort((a, b) => a - b)
  return (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2
}

async function run(folder: string) {
  const rounds = Number(values.rounds)
  assert.ok(Number.isSafeInteger(rounds) && rounds >= 1, 'Expected a positive whole --rounds count')
  const revisions = values.revision ?? ['working']
  assert.equal(new Set(revisions).size, revisions.length, 'Duplicate --revision')
  const builds = revisions.map((rev, i) => freeze(rev, join(folder, String(i))))
  const clients = values.commanders ? freeze(values.commanders, join(folder, 'clients')) : undefined
  const log = values.log ? resolve(values.log) : join(folder, 'common.json')
  print({ node: process.version, cpu: cpus()[0].model, platform: process.platform, arch: process.arch, config, rounds, warmup,
    revisions: builds.map(({ revision, commit }) => commit ?? revision), commanders: clients?.commit ?? clients?.revision })
  if (values.only === 'compare-ports') {
    assert.ok(!clients && rounds === 1 && warmup === 0, 'Port comparison uses one common log without timed rounds')
    assert.ok(builds.length > 1, 'A port comparison requires at least two revisions')
    const { comparePorts } = await import('./compare-ports.ts')
    const engines = await Promise.all(builds.map(async b => ({ revision: b.revision, engine: await load(b.root) })))
    const existing = existsSync(log)
    const record = existing ? readJson(log) as GameLog : engines[0].engine.playBots(config).log()
    assert.deepEqual(record.options, { ...config, openingRoll: false })
    const result = comparePorts(engines, record)
    if (!existing && values.log) writeJson(log, record)
    print(result)
    return
  }
  const results: (Sample & { operation: string, revision: string })[] = []
  for (let round = 0; round < rounds; round++) {
    // Rotate who runs first, including every build once in each round.
    for (let i = 0; i < builds.length; i++) {
      const { revision, root } = builds[(i + round) % builds.length]
      for (const operation of operations) {
        const args = [import.meta.filename, '--root', root, '--only', operation, '--log', log,
          '--scenario', config.scenario, '--mode', config.mode, '--seed', String(config.seed)]
        if (warmup) args.push('--warmup', String(warmup))
        if (clients) args.push('--commanders', clients.root)
        const row: Sample = JSON.parse(execFileSync(process.execPath, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }))
        if (results.length) assert.equal(row.hash, results[0].hash)
        const result = { round: round + 1, operation, revision, ...row }
        print(result)
        results.push(result)
      }
    }
  }
  for (const operation of operations) {
    const medians = revisions.map(revision => {
      const runs = results.filter(x => x.operation === operation && x.revision === revision)
      return { revision, elapsedMs: median(runs.map(x => x.elapsedMs)), cpuMs: median(runs.map(x => x.cpuMs)) }
    })
    print({ operation, medians: medians.map(m => ({ ...m,
      elapsedSpeedup: medians[0].elapsedMs / m.elapsedMs, cpuSpeedup: medians[0].cpuMs / m.cpuMs })) })
  }
}

if (values.root) {
  for (let i = 0; i < warmup; i++) await sample(values.root, operations[0], values.log!)
  print(await sample(values.root, operations[0], values.log!))
} else {
  const parent = join(repo, 'coverage')
  mkdirSync(parent, { recursive: true })
  const folder = mkdtempSync(join(parent, 'bench-'))
  try { await run(folder) } finally { rmSync(folder, { recursive: true, force: true }) }
}
