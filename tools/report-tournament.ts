/** Generate the public tables from the audited trials, never from development games. */
import { strict as assert } from 'node:assert'
import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { catalog, other, playableScenarios, sides } from '../src/index.ts'
import { samples, summarize, type Receipt } from './tournament.ts'
import { evaluations, readSample } from './verify-tournament.ts'

const report = 'docs/commander-results.md'
const names = { holdout: 'Held out', confirmation: 'Confirmation' }
type Totals = ReturnType<typeof summarize>['printed']
type Sample = typeof evaluations[number]
const fmt = (n: number) => n.toLocaleString('en-US')
const seconds = (ms: number) => (ms / 1000).toFixed(2) + ' s'
const record = (t: Pick<Totals, 'wins' | 'draws' | 'losses'>) => [t.wins, t.draws, t.losses].join('–')
const share = (t: Totals) => (100 * t.points / t.games).toFixed(1) + '%'
const row = (...cells: (string | number)[]) => '| ' + cells.join(' | ') + ' |'

function outcome({ score, result: { points, level } }: Receipt) {
  const result = score === 1 ? 'Win' : score === 0 ? 'Loss' : 'Draw'
  const grade = level === 'draw' ? '' : ' · ' + level
  return result + grade + (points ? ' · ' + fmt(points.axis) + ' / ' + fmt(points.cw) : '')
}

function series(sample: Sample, games: Receipt[]) {
  const { printed, byScenario } = summarize(games)
  const table = (label: string, t: Totals) => row(label, record(t.axis), record(t.cw), record(t),
    t.points + ' / ' + t.games, share(t))
  const output = [
    '## ' + names[sample], '',
    '[Full records](benchmarks/commander-' + sample + '.jsonl) for seeds ' + samples[sample].join(', ') + '.',
    '',
    row('Scenario', 'As Axis', 'As CW', 'Combined', 'Match points', 'Share'),
    row('---', '---:', '---:', '---:', '---:', '---:'),
    ...playableScenarios.filter(id => id !== 'brevity').map(id => table(catalog[id].title, byScenario[id])),
    table('**Eight printed starts**', printed),
    table('Brevity, separate', byScenario.brevity),
    '',
    '### Work performed', '',
    row('Starts', 'Games', 'Orders', 'Rolls', 'Illegal orders', 'Play', 'Replay'),
    row('---', '---:', '---:', '---:', '---:', '---:', '---:'),
  ]
  for (const [label, t] of [['Printed', printed], ['Brevity', byScenario.brevity]] as const)
    output.push(row(label, t.games, fmt(t.orders), fmt(t.dice), t.illegal, seconds(t.playMs), seconds(t.replayMs)))

  output.push('', row('Starts', 'Player', 'Orders', 'Passes', 'Proposals checked', 'Proposals declined'),
    row('---', '---', '---:', '---:', '---:', '---:'))
  for (const exercise of [false, true]) for (const challenger of [true, false]) {
    const rows = games.filter(r => (r.scenario === 'brevity') === exercise)
      .map(r => r[challenger ? r.side : other(r.side)])
    const count = (f: (r: Receipt['axis']) => number) => fmt(rows.reduce((sum, r) => sum + f(r), 0))
    output.push(row(exercise ? 'Brevity' : 'Printed', challenger ? 'Commander' : 'Script',
      count(r => Object.values(r.orders).reduce((a, b) => a + b, 0)), count(r => r.orders.pass ?? 0),
      count(r => r.checks), count(r => r.rejectedChecks)))
  }

  output.push('', '### Paired score sheets', '',
    row('Scenario', 'Seed', 'Commander as Axis', 'Commander as CW'),
    row('---', '---:', '---', '---'))
  for (const scenario of playableScenarios) for (const seed of samples[sample]) {
    const pair = games.filter(r => r.seed === seed && r.scenario === scenario)
    assert.equal(pair.length, 2)
    output.push(row(catalog[scenario].title, seed, ...sides.map(s => outcome(pair.find(r => r.side === s)!))))
  }
  return output
}

export function reportText() {
  const lines = [
    '# Commander against the original script', '',
    'The [trial protocol](tournament.md) fixed the seeds and scoring before development. The same commander from revision `1382ea0` played both samples without further changes. Each pair swaps sides at one seed. The eight printed starts carry equal weight. Operation Brevity is a separate two-stage exercise.', '',
    'The first table in each sample shows **wins–draws–losses** from the new commander’s perspective. A win earns one match point and a draw earns half. The original script earns the balance. CW means Commonwealth.', '',
    'The score sheets give the outcome for the new commander, the grade of the victory, then the game’s own points in **Axis / Commonwealth** order where used. Some rules determine victory from geography, even with zero points. Different orders can consume different dice at the same seed.', '',
    'Time is the sum of elapsed seconds across games on a shared machine. Replay measured one independent reconstruction per game. These figures quantify the cost of the trials. See the [fixed transcript benchmark](performance-current.md) for engine speed. Passes include phase confirmations. A declined proposal is an unsuccessful validation query before submission. No rejected proposal counts as a submitted order.', '',
  ]
  for (const sample of evaluations) lines.push(...series(sample, readSample(sample, 'docs/benchmarks')), '')
  return lines.join('\n')
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { write: { type: 'boolean' } } })
  const body = reportText()
  if (values.write) writeFileSync(report, body)
  else assert.equal(readFileSync(report, 'utf8'), body, 'Update the report from the verified trials')
  console.log(values.write ? 'Wrote' : 'Verified', report)
}
