/** Trusted match host. Neither policy has access to these reports during play. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import {
  isLand, other, playableScenarios, playBots, replay, scriptedBot, sides,
  type Bot, type Game, type GameLog, type PlayerPort, type ScenarioId, type Side,
} from '../src/index.ts'
import { writeJson } from '../src/files.ts'
import { finalFacts } from '../src/world/victory.ts'
import { fieldBot, maneuverBot, supplyBot } from '../src/strategy/index.ts'

export const samples = {
  development: [1979, 1942, 48],
  holdout: [31217, 59141, 81563],
  confirmation: [106261, 140279],
} as const
type Sample = keyof typeof samples
export type Entrant = { name: string, create: () => Bot }
const known: Record<string, () => Bot> = {
  scripted: scriptedBot, maneuver: maneuverBot, supply: supplyBot, field: fieldBot,
}

function measured(create: () => Bot) {
  const counters = { checks: 0, rejectedChecks: 0 }
  const decide = create()
  let port: PlayerPort | undefined
  function bot(p: PlayerPort) {
    // As in playBots, the player retains a single capability for the game.
    port ??= Object.freeze({
      ...p, validate(action: Parameters<PlayerPort['validate']>[0]) {
        counters.checks++
        const result = p.validate(action)
        if (!result.ok) counters.rejectedChecks++
        return result
      },
    })
    return decide(port)
  }
  return { bot, counters }
}

function ledger(state: Game, log: GameLog, side: Side) {
  const orders: Record<string, number> = {}
  let dry = 0, hungry = 0, onMap = 0
  for (const a of log.actions) if (a.actor === side) orders[a.name] = (orders[a.name] ?? 0) + 1
  for (const u of Object.values(state.units)) {
    if (u.side !== side || u.status !== 'active' || !isLand(u.hex) || !u.toe) continue
    onMap++
    const r = state.registers.rations.units[u.id]
    if (r?.water === 'short') dry++
    if (r?.stores === 'short') hungry++
  }
  return { orders, onMap, dry, hungry }
}

export function playLeg(scenario: ScenarioId, seed: number, side: Side, challenger: Entrant, opponent: Entrant) {
  const axis = measured((side === 'axis' ? challenger : opponent).create)
  const cw = measured((side === 'cw' ? challenger : opponent).create)
  const mode = scenario === 'brevity' ? 'land' as const : 'full' as const
  const start = performance.now()
  // An illegal submission throws with the actor, revision and phase. Never
  // silently substitute a pass, award a forfeit or skip a failed seed.
  const game = playBots({ scenario, mode, seed }, { axis: axis.bot, cw: cw.bot })
  const playMs = Math.round(performance.now() - start)
  const log = game.log(), bytes = JSON.stringify(log), state = game.snapshot()
  const result = game.result
  assert.ok(result && game.phase === 'finished' && game.actor === null)
  const read = performance.now()
  const copy = replay(JSON.parse(bytes))
  const replayMs = Math.round(performance.now() - read)
  assert.equal(copy.hash, log.stateHash)
  assert.ok(isDeepStrictEqual(copy.log(), log), 'Replayed log differs')
  assert.ok(isDeepStrictEqual(copy.snapshot(), state), 'Replayed private state differs')
  const receipt = {
    scenario, mode, seed, side, challenger: challenger.name, opponent: opponent.name,
    result, score: result.winner === 'draw' ? 0.5 : Number(result.winner === side),
    orders: log.actions.length, dice: state.world!.draws,
    axis: { ...axis.counters, ...ledger(state, log, 'axis') },
    cw: { ...cw.counters, ...ledger(state, log, 'cw') },
    facts: result.level === 'automatic' ? null : finalFacts(state),
    illegal: 0, verified: true, playMs, replayMs,
    stateHash: copy.hash, logHash: createHash('sha256').update(bytes).digest('hex'),
  }
  return { receipt, log }
}

export type Receipt = ReturnType<typeof playLeg>['receipt']
export function* paired(scenario: ScenarioId, seed: number, challenger: Entrant, opponent: Entrant) {
  for (const side of sides) yield playLeg(scenario, seed, side, challenger, opponent)
}

function totals(games: Receipt[]) {
  const sum = (f: (r: Receipt) => number) => games.reduce((n, r) => n + f(r), 0)
  return {
    games: games.length, wins: sum(r => Number(r.score === 1)), draws: sum(r => Number(r.score === .5)),
    losses: sum(r => Number(!r.score)), points: sum(r => r.score),
    illegal: sum(r => r.illegal), rejectedChecks: sum(r => r[r.side].rejectedChecks),
    opponentRejectedChecks: sum(r => r[other(r.side)].rejectedChecks),
    orders: sum(r => r.orders), dice: sum(r => r.dice), playMs: sum(r => r.playMs), replayMs: sum(r => r.replayMs),
  }
}

export function summarize(games: Receipt[]) {
  assert.ok(games.length, 'No games')
  const keys = new Set<string>()
  const [first] = games
  for (const r of games) {
    assert.equal(r.challenger, first.challenger)
    assert.equal(r.opponent, first.opponent)
    assert.equal(r.illegal, 0)
    assert.ok(r.verified)
    assert.equal(r.score, r.result.winner === 'draw' ? .5 : Number(r.result.winner === r.side))
    assert.equal(r.mode, r.scenario === 'brevity' ? 'land' : 'full')
    const key = [r.scenario, r.seed, r.side].join('/')
    assert.ok(!keys.has(key), 'Duplicate leg ' + key)
    keys.add(key)
  }
  for (const r of games)
    assert.ok(keys.has([r.scenario, r.seed, other(r.side)].join('/')), 'Missing return leg')
  const row = (g: Receipt[]) => ({
    ...totals(g), axis: totals(g.filter(r => r.side === 'axis')), cw: totals(g.filter(r => r.side === 'cw')),
  })
  const printed = games.filter(r => r.scenario !== 'brevity')
  const byScenario = Object.fromEntries([...new Set(games.map(r => r.scenario))]
    .map(s => [s, row(games.filter(r => r.scenario === s))]))
  return { challenger: first.challenger, opponent: first.opponent, printed: row(printed), byScenario }
}

function entrant(name: string) {
  assert.ok(Object.hasOwn(known, name), 'Unknown commander. Choose ' + Object.keys(known).join(', '))
  return { name, create: known[name] }
}

function main() {
  const { values: v } = parseArgs({ options: {
    sample: { type: 'string', default: 'development' },
    challenger: { type: 'string', default: 'scripted' }, opponent: { type: 'string', default: 'scripted' },
    scenario: { type: 'string', multiple: true }, seed: { type: 'string', multiple: true },
    save: { type: 'string' },
  } })
  assert.ok(Object.hasOwn(samples, v.sample), 'Choose development, holdout or confirmation')
  assert.ok(!v.seed || v.sample === 'development', 'Only development trials accept custom seeds')
  const seeds = v.seed?.map(Number) ?? samples[v.sample as Sample]
  const scenarios = v.scenario ?? playableScenarios
  assert.equal(new Set(scenarios).size, scenarios.length, 'Duplicate scenario')
  assert.equal(new Set(seeds).size, seeds.length, 'Duplicate seed')
  for (const s of scenarios) assert.ok(playableScenarios.some(id => id === s), 'Unknown scenario ' + s)
  for (const seed of seeds) {
    assert.ok(Number.isSafeInteger(seed) && seed >= 0 && seed <= 0xffffffff)
    if (v.seed) assert.ok(![...samples.holdout, ...samples.confirmation].some(x => x === seed), 'Reserved sample')
  }
  const challenger = entrant(v.challenger), opponent = entrant(v.opponent)
  const results: Receipt[] = []
  if (v.save) mkdirSync(v.save, { recursive: true })
  for (const scenario of scenarios as readonly ScenarioId[]) for (const seed of seeds) {
    for (const { receipt, log } of paired(scenario, seed, challenger, opponent)) {
      if (v.save) writeJson(join(v.save, [scenario, seed, challenger.name, opponent.name, receipt.side].join('-') + '.json.gz'), log)
      results.push(receipt)
      console.log(JSON.stringify(receipt))
    }
  }
  console.log(JSON.stringify({ sample: v.sample, ...summarize(results) }))
}
if (import.meta.main) main()
