/** Offline audit of the two fixed samples. A directory of saved games
 * additionally verifies every order and roll against its own receipt.
 * --replay reconstructs the terminal positions from those games again. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { readJson } from '../src/files.ts'
import { playableScenarios, replay, sides, type GameLog } from '../src/index.ts'
import { score } from '../src/victory.ts'
import { finalFacts } from '../src/world/victory.ts'
import { samples, summarize, type Receipt } from './tournament.ts'

export const evaluations = ['holdout', 'confirmation'] as const
type Evaluation = typeof evaluations[number]

function count(n: number) {
  assert.ok(Number.isSafeInteger(n) && n >= 0, 'Expected a non-negative integer')
  return n
}

export function checkReceipt(r: Receipt) {
  assert.ok(playableScenarios.includes(r.scenario) && sides.includes(r.side))
  assert.equal(r.illegal, 0)
  assert.equal(r.verified, true)
  assert.match(r.logHash, /^[0-9a-f]{64}$/)
  assert.match(r.stateHash, /^[0-9a-f]{64}$/)
  assert.equal(r.mode, r.scenario === 'brevity' ? 'land' : 'full')
  assert.equal(r.score, r.result.winner === 'draw' ? .5 : Number(r.side === r.result.winner))
  count(r.dice)
  count(r.playMs)
  count(r.replayMs)
  let submitted = 0
  for (const side of sides) {
    const ledger = r[side]
    assert.ok(count(ledger.checks) >= count(ledger.rejectedChecks))
    assert.ok(count(ledger.onMap) >= count(ledger.dry) && ledger.onMap >= count(ledger.hungry))
    for (const n of Object.values(ledger.orders)) submitted += count(n)
  }
  assert.ok(submitted > 0)
  assert.equal(submitted, r.orders, 'Combined order count')
  if (r.result.level === 'automatic') {
    assert.ok(r.scenario === 'campaign' || r.scenario === 'fox')
    assert.equal(r.facts, null)
  } else assert.deepEqual(score(r.scenario, r.facts), r.result, 'Victory facts and result disagree')
}

export function checkLog(r: Receipt, log: GameLog, run = false) {
  assert.equal(log.options.scenario, r.scenario)
  assert.equal(log.options.mode, r.mode)
  assert.equal(log.options.seed, r.seed)
  assert.equal(log.options.openingRoll, false)
  assert.ok(!log.options.earnedAces)
  assert.equal(log.stateHash, r.stateHash)
  assert.equal(log.actions.length, r.orders)
  assert.equal(createHash('sha256').update(JSON.stringify(log)).digest('hex'), r.logHash)
  const orders: Record<string, Record<string, number>> = { axis: {}, cw: {} }
  let dice = log.setupDice.length
  for (const a of log.actions) {
    const group = orders[a.actor]
    group[a.name] = 1 + (group[a.name] ?? 0)
    dice += a.dice.length
  }
  assert.equal(dice, r.dice)
  for (const side of sides) assert.deepEqual(orders[side], r[side].orders)
  if (!run) return
  const m = replay(log)
  assert.equal(m.phase, 'finished')
  assert.equal(m.actor, null)
  assert.deepEqual(m.result, r.result)
  assert.equal(m.hash, r.stateHash)
  assert.deepEqual(m.log(), log)
  if (r.facts !== null) assert.deepEqual(finalFacts(m.snapshot()), r.facts)
}

export function readSample(sample: Evaluation, folder: string) {
  const lines = readFileSync(join(folder, 'commander-' + sample + '.jsonl'), 'utf8').trim().split('\n')
  const summary = JSON.parse(lines.pop()!)
  const receipts: Receipt[] = lines.map(line => JSON.parse(line))
  const missing = new Set<string>()
  for (const scenario of playableScenarios) for (const seed of samples[sample]) for (const side of sides) {
    missing.add([scenario, seed, side].join('/'))
  }
  for (const r of receipts) {
    assert.equal(r.challenger, 'commander')
    assert.equal(r.opponent, 'scripted')
    const key = [r.scenario, r.seed, r.side].join('/')
    assert.ok(missing.delete(key), 'Unexpected or repeated game ' + key)
    checkReceipt(r)
  }
  assert.deepEqual([...missing], [], 'Missing games in ' + sample)
  assert.deepEqual(summary, { sample, ...summarize(receipts) })
  return receipts
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    receipts: { type: 'string', default: 'docs/benchmarks' },
    logs: { type: 'string' }, replay: { type: 'boolean' }, sample: { type: 'string' },
  } })
  assert.ok(!values.replay || values.logs, 'Use --replay with --logs <directory>')
  assert.ok(values.sample === undefined || evaluations.some(s => s === values.sample), 'Unknown sample')
  for (const sample of evaluations) {
    if (values.sample !== undefined && sample !== values.sample) continue
    const games = readSample(sample, values.receipts)
    if (values.logs) for (const r of games) {
      const name = [r.scenario, r.seed, r.challenger, r.opponent, r.side].join('-') + '.json.gz'
      const log = readJson(join(values.logs, sample, name)) as GameLog
      checkLog(r, log, values.replay)
      if (values.replay) console.log('Replayed', name, log.stateHash)
    }
    console.log('Verified', games.length, sample, 'receipts' + (values.logs ? ' and transcripts.' : '.'))
  }
}
