import assert from 'node:assert/strict'
import { parseArgs } from 'node:util'
import { catalog, countStages, index } from '../src/calendar.ts'
import { configSchema, nextPlayer, runAction, startGame } from '../src/gameplay.ts'
import { replay, stateHash, type GameLog } from '../src/match.ts'
import { modes, scenarios } from '../src/model.ts'
import { diceSince } from '../src/random.ts'
import { expectedReceipt } from './check-receipts.ts'

const { values } = parseArgs({ options: {
  scenario: { type: 'string', multiple: true }, mode: { type: 'string', multiple: true }, seed: { type: 'string' },
  check: { type: 'boolean' },
} })
const starts = values.scenario ?? [...scenarios]
const variants = values.mode ?? [...modes]
let done = 0
let total = 0
for (const mode of variants) for (const scenario of starts) {
  if (scenario === 'brevity' && !values.mode && mode !== 'land') continue
  total++
  const options = configSchema.parse({ scenario, mode, seed: Number(values.seed ?? 1979) })
  const expected = values.check && expectedReceipt('defaults', options)
  const s = startGame(options)
  const log: GameLog = { version: 2, options, setupDice: diceSince(s,0), actions: [], stateHash: '' }
  const seen = new Set<number>()
  const participants = new Set<string>()
  const start = performance.now()
  try {
    // Compile a log in-place for speed. Pass only, with all mandatory
    // effects enabled. The public replay reader checks the result independently.
    while (s.phase !== 'finished') {
      const actor = nextPlayer(s)
      assert.ok(actor)
      assert.ok(log.actions.length < 100_000)
      const { turn, stage, phase } = s
      const count = s.world!.draws
      if (phase === (scenario === 'brevity' ? 'movement' : 'declaration')) seen.add(index(s))
      participants.add(actor)
      const event = { actor, name: 'pass', data: {} }
      runAction(s, event)
      log.actions.push({ turn, stage, phase, ...event, dice: diceSince(s, count) })
    }
    assert.equal(participants.size, 2)
    assert.ok(s.result)
    if (s.result.level !== 'automatic') {
      assert.equal(index(s), index(catalog[s.scenario].end))
      assert.equal(seen.size, countStages(s.scenario))
    }
    assert.ok(Object.values(s.units).every(u => Number.isFinite(u.toe) && u.toe >= 0 &&
      Object.values(u.stock).every(v => Number.isFinite(v) && v >= 0)))
    log.stateHash = stateHash(s)
    const again = replay(JSON.parse(JSON.stringify(log)))
    assert.deepStrictEqual(again.snapshot(), s)
    assert.deepStrictEqual(again.log(), log)
    const receipt = { scenario, mode, stages: seen.size, actions: log.actions.length, dice: s.world!.draws,
      end: s.turn + '.' + s.stage, result: s.result, hash: log.stateHash }
    if (expected) assert.deepStrictEqual(receipt, expected)
    console.log(JSON.stringify({ ...receipt, seconds: Math.round((performance.now()-start)/100)/10 }))
    done++
  } catch (error) {
    console.error('FAILED', scenario, mode, s.turn + '.' + s.stage, s.phase, log.actions.length, String(error).slice(0,600))
    if (error instanceof Error) console.error(error.stack?.split('\n').slice(-7).join('\n'))
    process.exitCode = 1
  }
}
console.log('Passed ' + done + '/' + total + ' complete default-policy playthroughs and full-state replays.')
