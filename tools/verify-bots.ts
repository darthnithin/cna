/** Slow acceptance check. Run the actual commander ports and public Match
 * transactions from setup through scoring, then discard the bot programs
 * and reproduce the entire game from the serialized receipts alone. */
import assert from 'node:assert/strict'
import { readJson, writeJson } from '../src/files.ts'
import { parseArgs } from 'node:util'
import { countStages, playBots, replay, sides } from '../src/index.ts'
import { configSchema } from '../src/gameplay.ts'
import { catalog, index } from '../src/calendar.ts'
import { expectedReceipt } from './check-receipts.ts'

const { values } = parseArgs({ options: {
  scenario: { type: 'string' }, mode: { type: 'string' }, seed: { type: 'string' },
  log: { type: 'string' }, 'earned-aces': { type: 'boolean' }, 'opening-roll': { type: 'boolean' },
  check: { type: 'boolean' },
} })
const options = configSchema.parse({
  scenario: values.scenario ?? 'campaign', mode: values.mode ?? (values.scenario === 'brevity' ? 'land' : 'full'),
  openingRoll: !!values['opening-roll'],
  seed: Number(values.seed ?? 1979), ...(values['earned-aces'] ? { earnedAces: true } : {}),
})
const expected = values.check && expectedReceipt('active', options)
const start = performance.now()
const elapsed = () => Math.round((performance.now() - start) / 100) / 10
const match = playBots(options, undefined, game => {
  if (game.length % 1000 === 0) console.error(game.length, game.phase, elapsed() + 's')
})
const state = match.snapshot()
const record = match.log()
const json = JSON.stringify(record)
assert.equal(state.phase, 'finished')
assert.ok(state.result)
assert.equal(match.actor, null)
const stagePhase = options.scenario === 'brevity' ? 'movement' : 'declaration'
const stages = new Set(record.actions.filter(a => a.phase === stagePhase).map(index)).size
if (state.result.level !== 'automatic') {
  assert.equal(stages, countStages(options.scenario))
  assert.equal(index(state), index(catalog[options.scenario].end))
}
const counts = Object.fromEntries(sides.map(side => {
  const orders = record.actions.filter(e => e.actor === side)
  assert.equal(orders[0].phase, 'setup')
  assert.ok(orders.some(e => e.name === 'movement.move'))
  const tally: Record<string, number> = {}
  for (const {name} of orders) tally[name] = (tally[name] ?? 0) + 1
  return [side, tally]
}))
const dice = record.actions.reduce((n, a) => n + a.dice.length, record.setupDice.length)
assert.equal(dice, state.world!.draws)
assert.equal(match.hash, record.stateHash)
const secondsToPlay = elapsed()
console.error('Scored', options.scenario, state.result, 'after', match.length, 'actions. Checking replay.')
const again = replay(JSON.parse(json))
assert.deepStrictEqual(again.snapshot(), state)
assert.deepStrictEqual(again.log(), record)
assert.equal(again.hash, match.hash)
const receipt = {
  stages, actions: match.length, dice, counts, units: Object.keys(state.units).length,
  result: state.result, hash: match.hash,
}
if (expected) assert.deepStrictEqual({ scenario: options.scenario, ...receipt }, expected)
if (values.log) {
  writeJson(values.log, record)
  assert.deepStrictEqual(readJson(values.log), record)
}
console.log(JSON.stringify({ options, ...receipt, secondsToPlay, secondsWithReplay: elapsed() }))
