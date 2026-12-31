import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { createInterface } from 'node:readline'
import { resolve } from 'node:path'
import { createMatch, replay, orderCatalog, orderSchema, type Match } from './match.ts'
import { configSchema } from './gameplay.ts'
import { playBots } from './bots.ts'
import { respond, status } from './protocol.ts'
import { catalog, countStages } from './calendar.ts'
import { scenarios } from './model.ts'
import { check } from './rules.ts'
import { describeError } from './session.ts'
import { statechart, dot } from './statechart.ts'

const help = `CNA   •   The Campaign for North Africa
  node src/cli.ts play [--scenario last-chance] [--mode full] [--seed 1979] [--log file] [--state file]
  node src/cli.ts replay file [--state file]
  node src/cli.ts session [--scenario name] [--mode mode] [--seed n] [--resume file] [--log file]
  node src/cli.ts scenarios | orders [name] | graph [--dot]

play uses two scripted commanders. session reads one JSON request per line.
Use --opening-roll to contest an eligible scenario's historical initiative.
Use --earned-aces in the full-length campaign with air operations (§40.18).
A state dump and the log contain both sides' private records. Keep them with the host.`

function read(file: string) { return JSON.parse(readFileSync(file, 'utf8')) }
function print(data: unknown) { process.stdout.write(JSON.stringify(data) + '\n') }
function save(file: string, object: unknown) {
  writeFileSync(file, JSON.stringify(object, null, 2) + '\n')
}
function summary(m: Match) {
  const s = m.snapshot()
  const counts: Record<string, number> = {}
  for (const a of m.log().actions) counts[a.name] = (counts[a.name] ?? 0) + 1
  return { scenario: s.scenario, mode: s.mode, phase: s.phase, turn: s.turn, stage: s.stage,
    actions: m.length, counts, dice: s.world!.draws, result: m.result, stateHash: m.hash }
}
async function main() {
  const { positionals: [cmd, arg, ...rest], values: v } = parseArgs({
    allowPositionals: true, strict: true, options: {
      help: { type:'boolean', short:'h' }, scenario:{ type:'string' }, mode:{ type:'string' }, seed:{ type:'string' },
      'opening-roll': { type:'boolean' }, log:{ type:'string' }, state:{ type:'string' }, dot:{ type:'boolean' },
      resume:{ type:'string' }, 'earned-aces': { type:'boolean' },
    },
  })
  if (!cmd || cmd === 'help' || v.help) return console.log(help)
  check(!rest.length && (!arg || ['orders','replay'].includes(cmd)), 'Unexpected positional argument')
  if (cmd === 'scenarios') return print(scenarios.map(id => ({ id, ...catalog[id], stages: countStages(id) })))
  if (cmd === 'orders') return print(arg ? orderSchema(arg) : orderCatalog())
  if (cmd === 'graph') return v.dot ? console.log(dot()) : print(statechart())
  check(['play','session','replay'].includes(cmd), 'Unknown command. Run with --help.')
  check(!(v.log && v.state && resolve(v.log) === resolve(v.state)), 'Use separate log and state paths')
  check(!v.resume || cmd === 'session', '--resume is only for session')
  if (cmd === 'replay' || v.resume) {
    check(!v.scenario && !v.mode && !v.seed && !v['opening-roll'] && !v['earned-aces'], 'Replays use the options from the record')
    const source = arg ?? v.resume
    check(source, 'Specify a log file to replay')
    check(!v.state || resolve(source) !== resolve(v.state), 'Keep the input log separate from state output')
  }
  const config = configSchema.parse({scenario: v.scenario ?? 'last-chance', mode: v.mode,
    seed: v.seed === undefined ? undefined : Number(v.seed), openingRoll: v['opening-roll'],
    ...(v['earned-aces'] ? { earnedAces: true } : {}) })
  const match = cmd === 'replay' ? replay(read(arg!)) : v.resume ? replay(read(v.resume)) :
    cmd === 'play' ? playBots(config) : createMatch(config)
  if (cmd === 'session') {
    print({ok:true, status:status(match)})
    const input = createInterface({ input: process.stdin, crlfDelay: Infinity })
    for await (const line of input) {
      try { print(respond(match, JSON.parse(line))) }
      catch (e) { print({ ok: false, error: describeError(e), revision:match.length }) }
    }
  }
  if (v.log) save(v.log, match.log())
  if (v.state) save(v.state, match.snapshot())
  if (cmd !== 'session') print(summary(match))
}
main().catch((e: unknown) => {
  for (let cause = e; cause; cause = cause instanceof Error ? cause.cause : undefined)
    console.error(describeError(cause))
  process.exitCode = 1
})
