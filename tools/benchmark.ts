/**
 * Cold public-API samples. Each play and each replay gets a fresh process.
 * Example: node tools/benchmark.ts --scenario last-chance --rounds 3 \
 *   --revision 942b78a --revision 0bd19d0 --revision working
 *
 * A revision uses its own source and data with the installed dependencies.
 * The first play supplies the common replay log. Pass --log to keep that log
 * or to require every run to match an existing JSON or gzip record.
 * --commanders REV runs that revision's original scriptedBot implementations
 * against every tested Match, including clients that request complete views.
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
import type { GameLog, Mode, ScenarioId } from '../src/index.ts'

const { values } = parseArgs({ options: {
  scenario: { type: 'string', default: 'last-chance' },
  mode: { type: 'string', default: 'full' },
  seed: { type: 'string', default: '1979' },
  rounds: { type: 'string', default: '1' },
  revision: { type: 'string', multiple: true },
  commanders: { type: 'string' },
  log: { type: 'string' }, only: { type: 'string' },
  // Internal worker argument. The driver has already frozen this source.
  root: { type: 'string' },
} })
const config = { scenario: values.scenario as ScenarioId, mode: values.mode as Mode, seed: Number(values.seed) }
const operations = values.only ? [values.only] : ['play', 'replay']
assert.ok(operations.every(op => ['play', 'replay', 'setup'].includes(op)), 'Expected --only play, replay or setup')

async function sample(root: string, operation: string, file: string) {
  const engine: typeof import('../src/index.ts') = await import(pathToFileURL(join(root, 'src/index.ts')).href)
  const client: typeof engine = values.commanders && operation === 'play'
    ? await import(pathToFileURL(join(values.commanders, 'src/index.ts')).href) : engine
  const reference = existsSync(file) ? readJson(file) as GameLog : undefined
  if (operation === 'replay') assert.ok(reference, 'Standalone replay needs an existing --log')
  const cpuStart = process.cpuUsage()
  const start = performance.now()
  const match = operation === 'setup' ? engine.createMatch(config)
    : operation === 'play' ? engine.playBots(config, values.commanders
      ? { axis: client.scriptedBot(), cw: client.scriptedBot() } : undefined) : engine.replay(reference)
  const elapsedMs = performance.now() - start
  const cpu = process.cpuUsage(cpuStart)
  const timings = { elapsedMs, cpuMs: (cpu.user + cpu.system) / 1000, maxRssKiB: process.resourceUsage().maxRSS }

  // Deliberately outside the timing window, including the first file write.
  const record = match.log()
  assert.deepEqual(record.options, { ...config, openingRoll: false })
  if (operation === 'setup') return { ...timings, hash: record.stateHash }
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
  if (reference && operation === 'play')
    assert.equal(createHash('sha256').update(JSON.stringify(record)).digest('hex'), logHash, 'Different active log encoding')
  return { ...timings, stages, actions: match.length, dice, result: match.result, hash: record.stateHash, logHash }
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

function run(folder: string) {
  const rounds = Number(values.rounds)
  assert.ok(Number.isSafeInteger(rounds) && rounds >= 1, 'Expected a positive whole --rounds count')
  const revisions = values.revision ?? ['working']
  assert.equal(new Set(revisions).size, revisions.length, 'Duplicate --revision')
  const builds = revisions.map((rev, i) => freeze(rev, join(folder, String(i))))
  const clients = values.commanders ? freeze(values.commanders, join(folder, 'clients')) : undefined
  const log = values.log ? resolve(values.log) : join(folder, 'common.json')
  print({ node: process.version, cpu: cpus()[0].model, platform: process.platform, arch: process.arch, config, rounds,
    revisions: builds.map(({ revision, commit }) => commit ?? revision), commanders: clients?.commit ?? clients?.revision })
  const results: (Sample & { operation: string, revision: string })[] = []
  for (let round = 0; round < rounds; round++) {
    // Rotate who runs first, including every build once in each round.
    for (let i = 0; i < builds.length; i++) {
      const { revision, root } = builds[(i + round) % builds.length]
      for (const operation of operations) {
        const args = [import.meta.filename, '--root', root, '--only', operation, '--log', log,
          '--scenario', config.scenario, '--mode', config.mode, '--seed', String(config.seed)]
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

if (values.root) print(await sample(values.root, operations[0], values.log!))
else {
  const parent = join(repo, 'coverage')
  mkdirSync(parent, { recursive: true })
  const folder = mkdtempSync(join(parent, 'bench-'))
  try { run(folder) } finally { rmSync(folder, { recursive: true, force: true }) }
}
