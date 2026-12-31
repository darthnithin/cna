import { readJson, writeJson } from './files.ts'
import { parseArgs } from 'node:util'
import { createInterface } from 'node:readline'
import { basename, resolve } from 'node:path'
import { createMatch, replay, orderCatalog, orderSchema, type Match } from './match.ts'
import { configSchema } from './gameplay.ts'
import { playBots } from './bots.ts'
import { runAgents } from './agent-host.ts'
import { watchMatch } from './watch.ts'
import { botFactory, botNames } from './strategy/index.ts'
import { respond, status } from './protocol.ts'
import { catalog, countStages } from './calendar.ts'
import { playableScenarios } from './model.ts'
import { check } from './rules.ts'
import { describeError } from './session.ts'
import { statechart, dot } from './statechart.ts'

type Viewer = (log: string, output: string) => void
type Template = () => string | Promise<string>
function usage(viewer?: Viewer) {
  const cmd = viewer ? 'node cna.mjs' : 'node src/cli.ts'
  return `CNA   •   The Campaign for North Africa
  ${cmd} play [--scenario last-chance] [--mode full] [--seed 1979] [--log file] [--state file]
                       [--axis name | --axis-agent path] [--cw name | --cw-agent path]
                       [--agent-timeout-ms n] [--resume file] [--watch [--watch-ms n]]
  ${cmd} replay file [--state file]
  ${cmd} session [--scenario name] [--mode mode] [--seed n] [--resume file] [--log file] [--watch]
  ${cmd} scenarios | orders [name] | graph [--dot]${viewer ? '\n  node cna.mjs viewer --log game.json.gz --out game.html' : ''}

Choose a player for each side from ${botNames.join(', ')}.
Both default to scripted. session reads one JSON request per line.
An agent path runs a trusted program with its own JSON Lines stream.
With an external player, play can resume a log. There is no timeout by default.
Use --watch to print a private local 3D spectator link to stderr. It shows both sides.
With play, --watch-ms sets the delay after orders (default 1600, 0 for full speed).
Routine decisions have no delay. Pausing the viewer never pauses the match.
Use --opening-roll to contest an eligible scenario's historical initiative.
Use --earned-aces in the full-length campaign with air operations (§40.18).
Use .json.gz for compressed logs or snapshots. Both replay and --resume read gzip.
A state dump and the log contain both sides' private records. Keep them with the host.`
}

function print(data: unknown) { process.stdout.write(JSON.stringify(data) + '\n') }
function summary(m: Match) {
  const s = m.snapshot()
  const counts: Record<string, number> = {}
  for (const a of m.log().actions) counts[a.name] = (counts[a.name] ?? 0) + 1
  return { scenario: s.scenario, mode: s.mode, phase: s.phase, turn: s.turn, stage: s.stage,
    actions: m.length, counts, dice: s.world!.draws, result: m.result, stateHash: m.hash }
}
async function main(template: Template, viewer?: Viewer) {
  if (viewer && process.argv[2] === 'viewer') {
    const { values } = parseArgs({ args: process.argv.slice(3), options: {
      log: { type: 'string' }, out: { type: 'string' }, help: { type: 'boolean', short: 'h' },
    } })
    if (values.help) return console.log(usage(viewer))
    check(values.log && values.out, 'Use viewer --log <recording> --out <page.html>')
    return viewer(values.log, values.out)
  }
  const { positionals: [cmd, arg, ...rest], values: v } = parseArgs({
    allowPositionals: true, strict: true, options: {
      help: { type:'boolean', short:'h' }, scenario:{ type:'string' }, mode:{ type:'string' }, seed:{ type:'string' },
      'opening-roll': { type:'boolean' }, log:{ type:'string' }, state:{ type:'string' }, dot:{ type:'boolean' },
      resume:{ type:'string' }, 'earned-aces': { type:'boolean' },
      watch: { type:'boolean' }, 'watch-ms': { type:'string' },
      axis: { type:'string' }, cw: { type:'string' },
      'axis-agent': { type:'string' }, 'cw-agent': { type:'string' }, 'agent-timeout-ms': { type:'string' },
    },
  })
  if (!cmd || cmd === 'help' || v.help) return console.log(usage(viewer))
  const agents = v['axis-agent'] !== undefined || v['cw-agent'] !== undefined
  check(!v.watch || cmd === 'play' || cmd === 'session', '--watch is only for play or session')
  const pace = Number(v['watch-ms'] ?? 1600)
  check(v['watch-ms'] === undefined || v.watch && cmd === 'play' && /^\d+$/.test(v['watch-ms']) &&
    Number.isSafeInteger(pace) && pace <= 2147483647, '--watch-ms needs play --watch and a nonnegative timer interval')
  check(cmd === 'play' || !agents && v.axis === undefined && v.cw === undefined, 'Player options are only for play')
  for (const side of ['axis', 'cw'] as const) {
    const path = side === 'axis' ? v['axis-agent'] : v['cw-agent']
    if (path === undefined) continue
    check(path.trim().length && v[side] === undefined, 'Choose one program or one built-in player for ' + side)
    check(![v.log, v.state].some(out => out && resolve(out) === resolve(path)), 'Keep agent programs separate from output')
  }
  const timeout = Number(v['agent-timeout-ms'] ?? 0)
  check(v['agent-timeout-ms'] === undefined || agents && Number.isSafeInteger(timeout) && timeout > 0 && timeout <= 2147483647,
    '--agent-timeout-ms needs an external player and a positive timer interval')
  check(!rest.length && (!arg || ['orders','replay'].includes(cmd)), 'Unexpected positional argument')
  if (cmd === 'scenarios') return print(playableScenarios.map(id => ({ id, ...catalog[id], stages: countStages(id) })))
  if (cmd === 'orders') return print(arg ? orderSchema(arg) : orderCatalog())
  if (cmd === 'graph') return v.dot ? console.log(dot()) : print(statechart())
  check(['play','session','replay'].includes(cmd), 'Unknown command. Run with --help.')
  check(!(v.log && v.state && resolve(v.log) === resolve(v.state)), 'Use separate log and state paths')
  check(!v.resume || cmd === 'session' || agents, '--resume is only for session or play with an external player')
  if (cmd === 'replay' || v.resume) {
    check(!v.scenario && !v.mode && !v.seed && !v['opening-roll'] && !v['earned-aces'], 'Replays use the options from the record')
    const source = arg ?? v.resume
    check(source, 'Specify a log file to replay')
    check(!v.state || resolve(source) !== resolve(v.state), 'Keep the input log separate from state output')
  }
  const config = configSchema.parse({scenario: v.scenario ?? 'last-chance', mode: v.mode,
    seed: v.seed === undefined ? undefined : Number(v.seed), openingRoll: v['opening-roll'],
    ...(v['earned-aces'] ? { earnedAces: true } : {}) })
  const match = cmd === 'replay' ? replay(readJson(arg!)) : v.resume ? replay(readJson(v.resume)) :
    cmd === 'play' && !agents && !v.watch ? playBots(config, { axis: botFactory(v.axis)(), cw: botFactory(v.cw)() }) : createMatch(config)
  const entrants = cmd === 'play' && (agents || v.watch)
    ? { axis: v['axis-agent'] ?? botFactory(v.axis)(), cw: v['cw-agent'] ?? botFactory(v.cw)() } : undefined
  const watch = v.watch ? await watchMatch(match, await template(), {
    axis: cmd === 'session' ? 'Session' : v['axis-agent'] ? basename(v['axis-agent']) : v.axis ?? 'scripted',
    cw: cmd === 'session' ? 'Session' : v['cw-agent'] ? basename(v['cw-agent']) : v.cw ?? 'scripted',
  }) : undefined
  const stop = new AbortController()
  const interrupt = () => stop.abort()
  if (watch) {
    process.once('SIGINT', interrupt)
    console.error('Watch live (private, both sides)  ' + watch.url)
  }
  try {
    if (entrants) {
      if (watch && match.actor) {
        console.error('Play starts when you connect or in 5 seconds. Press Ctrl+C to stop the match.')
        await watch.ready(stop.signal)
      }
      await runAgents(match, entrants, timeout, watch && {
        signal: stop.signal, accepted: () => watch.publish(pace, stop.signal),
      })
    }
    if (cmd === 'session') {
      print({ok:true, status:status(match)})
      const input = createInterface({ input: process.stdin, crlfDelay: Infinity, signal: stop.signal })
      for await (const line of input) {
        const before = match.length
        try { print(respond(match, JSON.parse(line))) }
        catch (e) { print({ ok: false, error: describeError(e), revision:match.length }) }
        if (watch && before !== match.length) await watch.publish()
      }
      stop.signal.throwIfAborted()
    }
  } catch (error) {
    if (v.log && match.length) writeJson(v.log, match.log())
    if (!stop.signal.aborted) throw error
    process.exitCode = 130
    return
  } finally {
    process.off('SIGINT', interrupt)
    watch?.close()
  }
  if (v.log) writeJson(v.log, match.log())
  if (v.state) writeJson(v.state, match.snapshot())
  if (cmd !== 'session') print(summary(match))
}
export async function runCli(template: Template, viewer?: Viewer) {
  try { await main(template, viewer) }
  catch (e) {
    for (let cause = e; cause; cause = cause instanceof Error ? cause.cause : undefined)
      console.error(describeError(cause))
    process.exitCode = 1
  }
}
