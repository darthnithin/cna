import assert from 'node:assert/strict'
import test from 'node:test'
import { replay, scriptedBot } from '../src/index.ts'
import { paired, playLeg, samples, summarize, type Entrant } from '../tools/tournament.ts'
import { checkLog, checkReceipt } from '../tools/verify-tournament.ts'

const original = { name: 'scripted', create: scriptedBot }

test('tournament audit | require the exact orders, roll count, terminal state and scored evidence', () => {
  const { receipt, log } = playLeg('brevity', 1979, 'cw', original, original)
  checkReceipt(receipt)
  checkLog(receipt, log, true)
  assert.throws(() => checkReceipt({ ...receipt, facts: { objectives: 4 } }), /Victory facts/)
  assert.throws(() => checkReceipt({ ...receipt, orders: receipt.orders + 1 }), /Combined order count/)
  assert.throws(() => checkReceipt({ ...receipt, illegal: 1 }))
  assert.throws(() => checkLog({ ...receipt, dice: receipt.dice + 1 }, log))
  assert.throws(() => checkLog({ ...receipt, stateHash: '0'.repeat(64) }, log))
  const switched = structuredClone(log)
  switched.actions[0].actor = switched.actions[0].actor === 'cw' ? 'axis' : 'cw'
  assert.throws(() => checkLog(receipt, switched))
})

test('paired tournament | same opening, mirror assignments and replay both private states', () => {
  const seeds = Object.values(samples).flat()
  assert.equal(new Set(seeds).size, seeds.length)
  const [first, second] = [...paired('brevity', 1979, original, original)]
  assert.deepEqual(first.log, second.log)
  assert.equal(first.receipt.side, 'axis')
  assert.equal(second.receipt.side, 'cw')
  assert.equal(first.receipt.logHash, second.receipt.logHash)
  assert.equal(first.receipt.stateHash, replay(second.log).hash)
  assert.equal(first.receipt.score + second.receipt.score, 1)
  const report = summarize([first.receipt, second.receipt])
  assert.equal(report.printed.games, 0)
  assert.equal(report.byScenario.brevity.games, 2)
  assert.equal(report.byScenario.brevity.points, 1)
  assert.throws(() => summarize([first.receipt]), /return leg/)
  assert.throws(() => summarize([first.receipt, first.receipt]), /Duplicate/)
  assert.throws(() => summarize([first.receipt, { ...second.receipt, verified: false }]))
})

test('a failed candidate check is counted, an illegal submission fails the tournament', () => {
  const seen: string[] = []
  const checks: Entrant = { name: 'checks', create: () => {
    let first = true
    return p => {
      if (first) {
        seen.push(p.side)
        assert.equal(p.validate({ name: 'absent' }).ok, false)
        first = false
      }
      return { name: 'pass' }
    }
  } }
  const games = [...paired('brevity', 1979, checks, original)].map(r => r.receipt)
  assert.deepEqual(seen, ['axis','cw'])
  assert.equal(summarize(games).byScenario.brevity.rejectedChecks, 2)
  assert.equal(games[0].axis.rejectedChecks, 1)
  assert.equal(games[1].cw.rejectedChecks, 1)
  const illegal = { name: 'invalid', create: () => () => ({ name: 'absent' }) }
  assert.throws(() => playLeg('brevity', 1979, 'axis', illegal, original), /Bot action.*axis absent/)
})
