# Running two commanders

The host owns one match. At each decision it asks the current commander for one order, applies it atomically and checks who goes next. Either side can interrupt the other, including during movement and combat. The program finishes when `match.actor` is `null` and `match.result` contains the verdict. A game needs no map input, die rolls or scoring decisions from the host.

## Read the state machine

Run `node src/cli.ts graph` to inspect the 62 public phases, 108 possible transitions and three interruption windows. The [chart](../src/statechart.ts) includes each phase's decision maker, rules, order names and ordered routes. A guard describes when its route applies. The [graph checks](../tests/match.test.ts) walk from setup and backward from the finish. They check structural reachability. The [scenario runs](verification.md) exercise the guards with actual positions.

The phase alone does not identify a position. The same movement phase can have different formations, supplies, weather, priorities and outstanding reactions. The host retains the complete position. A player uses its current status, view and validation queries to choose among the 168 order types. For example, the player supplies a unit and a path for `movement.move`. The engine reads the connected hexsides, computes costs, tests stacking and control, and decides whether the opponent may interrupt. A failed order restores the prior position and die stream.

Some internal resolution events use the label `referee` for work performed by the engine. Only the host can produce these events from the game state. The public API accepts orders from `axis` or `cw`. It rejects caller-specified rulings, terrain, zone of control, dice and victory inputs.

## Run a game

```sh
node src/cli.ts scenarios
node src/cli.ts play --scenario last-chance --mode full --seed 1979 --log game.json --state end.json
node src/cli.ts replay game.json --state again.json
cmp end.json again.json
```

In the [recorded example](../examples/last-chance.json) each side changes an opening load. During three stages both sides send aircraft on reconnaissance, move land units, plan artillery barrages, resolve assaults, drive trucks and unload fuel. The [scripted commanders](../src/bots.ts) use a short list of priorities and leave many optional orders unused. These scripts exercise the protocol. They make no claim to play well.

Choose one of the [eight scenarios](scenarios.md). The CLI starts with `last-chance` and the library with `campaign`. Both default to `full` mode and seed 1979. The seed is an unsigned 32-bit integer. Select `land` for land operations with abstract air and supply, `air` to add detailed air operations, `logistics` for detailed supply with abstract air, or `full` for both. `--opening-roll` contests the historical first initiative where permitted. `--earned-aces` selects §40.18 for the full-length `campaign` in `air` or `full` mode.

For a shorter training game, use `node src/cli.ts play --scenario brevity`. [Operation Brevity](decisions/brevity.md) covers two stages of land movement and combat on map C. Both verification scripts also accept `--scenario brevity` without a mode. The `--check` receipts cover the eight printed scenarios. The training game has its own [paired comparison](brevity-comparison.md).

## Watch the agents

```sh
node src/cli.ts play --watch --axis-agent examples/agent.mjs --cw commander --log live.json.gz
```

The host prints a private loopback link to stderr. Each spectator can [review the action independently](viewer.md#watch-a-live-match). Use `--watch-ms 0` to run without a display delay. The display delay falls outside each agent’s decision timer. The game log and the JSON on stdout have the same format as in ordinary play.

If you drive both seats from another program, launch `node src/cli.ts session --watch`. Read the link from stderr. Input and output stay on the usual JSON Lines streams, with no startup wait or display delay. Each successful `submit` advances the timeline. A query, validation or rejected submission leaves it unchanged. Keep the link out of both player streams.

## Choose the players

Use `--axis` and `--cw` with `play`. Leaving either side unspecified selects the original `scripted` player. A replay uses the recorded decisions and needs no bot settings.

```sh
node src/cli.ts play --scenario last-chance --axis commander --cw scripted --log crossing.json.gz
node src/cli.ts play --scenario brevity --axis commander --cw commander --log drill.json.gz
node src/cli.ts replay crossing.json.gz
```

| Name | What the player does |
| --- | --- |
| `scripted` | Plays the original demonstration. This is the reference for the published examples. |
| `maneuver` | Searches routes to scenario objectives and keeps sole garrisons in place. |
| `supply` | Adds opening deployments, truck manifests and garrison supply. |
| `field` | Coordinates fire and assault, exploits vacated objectives and stages crossings in The Last Chance. |
| `commander` | Concentrates the offensive in Graziani, plans long marches in Italy's campaign and the Race for Tobruk, resupplies garrisons and releases eligible rear battalions in the final weeks. |

The [paired tournament](tournament.md) compares these strategies. Each player is deterministic given its observation history. It can test a potential order with its port. Only an accepted submission changes the game. All these players rely on the engine defaults for many decisions.

From TypeScript, call `playBots(config, { axis: commanderBot(), cw: scriptedBot() })` or use `botFactory(name)()` to choose by name. Create a fresh bot for each game and each seat. The player remembers what it has already tried in a phase. Logs preserve the orders, while this private strategy memory belongs to the player.

## Write a bot in TypeScript

Save this alongside the repository's `src` directory and run it with Node.js 24 or newer. To run with the built package, change the import to `./dist/index.mjs`.

```ts
import assert from 'node:assert/strict'
import { createMatch, replay, scriptedBot } from './src/index.ts'

const match = createMatch({ scenario: 'last-chance', mode: 'full', seed: 1979 })
const bots = { axis: scriptedBot(), cw: scriptedBot() }
const ports = { axis: match.port('axis'), cw: match.port('cw') }
while (match.actor) {
  const side = match.actor
  const decision = bots[side](ports[side])
  match.submit({ ...decision, actor: side })
}
const log = JSON.parse(JSON.stringify(match.log()))
const copy = replay(log)
assert.deepStrictEqual(copy.snapshot(), match.snapshot())
assert.deepStrictEqual(copy.log(), log)
console.log(match.result, match.hash)
```

Replace either function in `bots` with a function that accepts one `PlayerPort` and returns a `Decision`. `playBots(config, bots)` supplies the same host loop. A bot may retain memory between calls. Replay never needs a bot's code or memory.

| Port method | Use |
| --- | --- |
| `status()` | Read the current turn, stage, phase, actor, interruption, choices and available order names. |
| `view()` | Read a detached view of the board, visible opponents, reports and private ledgers of this side. During setup, `deployment` and `openingSupplies` identify editable areas and allocations. |
| `view(['forces','movement'])` | Get the same position with just those two ledgers in `registers`. Pass `[]` to omit all ledgers. The exported `viewRegisters` array lists every selectable name. |
| `moves(unitId)` | Ask for candidate adjacent destinations during movement, reaction or truck movement. The answer uses the current position. Full paths, selected companions and supply sources are checked again on submission. |
| `validate(decision)` | Test one candidate on a private copy. Rejection has no effect on the log, position or random stream. Private rule failures are redacted. |

`status().choices` lists the finite control decisions, including `pass`. `status().orders` names commands the side can attempt. Some require a suitable unit or cargo. Retrieve a command's input schema with `orderSchema(name)` or `node src/cli.ts orders movement.move`. A schema describes syntax. Check the exact candidate using `validate`. For example, choose `unit` from `view().units`, then test `{ name: 'movement.move', data: { unit, path: [to] } }` for a hex from `moves(unit)`. A movement path excludes its starting hex. If the march triggers reaction, consult the new status and position before continuing it.

For transport, look up independent groups in `view().registers.transport.trucks`. Find a friendly `dump` in `view().depots`. The per-commodity `registers.supply.room[depot]` reports remaining capacity. A `transport.move` takes a truck ID and path. An ensuing `transport.unload` takes `truck`, `depot`, `resource` and `amount`. A move can consume fuel, trigger interception or lose trucks, so check the new view first.

Call `cell`, `edge`, `neighbors`, `adjacent`, `distance` and `place` for public map information. Distance measures hex range. A bridge, an enemy zone of control or the load on a road can change actual travel and supply costs. The rules engine prices the route and tests supply reachability.

## Decisions and interruptions

- A normal `pass` locks the commander's work in this phase. Joint orders close after both sides lock. The engine applies required charges, casualties, arrivals and other consequences and advances through automatic phases.
- Use `declare` to choose the first player and `select` to choose a pending organization segment. Passing uses the initiative holder first and the first pending segment. `railPlan` selects the railway closure. A pass uses the last slot or an outside date in a partial month. `repeat` requests the reserve movement cycle where available.
- During an interruption, use `status().current` and `status().interrupt`. `fallback` offers a defender retreat choice, `prisoners` asks a captor for disposition and `intercept` allows a raider to interrupt a convoy. A pass accepts automatic retreat, resolves outstanding intake or declines interception respectively. The suspended phase then continues. Passing on assault priority still resolves the pending attacks.
- The engine generates `node src/cli.ts graph` and `node src/cli.ts graph --dot` from its [phase graph](../src/graph.ts). The JSON also describes interruptions. Its nodes give possible transitions and order families. The current status accounts for scenario guards, side, locks and available assets.

## Run external agents

The [CLI host](../src/agent-host.ts) can launch two separate players. Use the same program twice, two different programs, or one program and a built-in bot. Try the small [JSON Lines player](../examples/agent.mjs) first. It asks for legal steps, measures distances and moves one formation per stage. It leaves the other choices to the engine defaults.

```sh
node src/cli.ts play --scenario last-chance --seed 1979 \
  --axis-agent examples/agent.mjs --cw-agent examples/agent.mjs \
  --log agents.json.gz --state played.json.gz
node src/cli.ts replay agents.json.gz --state replayed.json.gz
cmp played.json.gz replayed.json.gz
```

On this start the example players submit 334 orders, including six moves. The Commonwealth wins 164–0. Substitute `--cw commander` to face the stronger built-in player.

The path after either `--axis-agent` or `--cw-agent` names a local program. JavaScript and Node-compatible TypeScript files run with the host's Node executable. Other files must be executable and can use a shebang. A filename may contain spaces. No shell parses it. Each agent runs once per game, with the host's working directory, environment and operating system permissions. **Use only trusted local programs.** The two streams separate game information. They provide no sandbox against a program that reads files or inspects other processes.

### One request per line

1. Read a line from stdin. A message with `event` equal to `turn` contains a `status` object. Use its `actor`, `revision`, phase, legal order names and choices. A player can receive several decisions in succession or be called while the other side is moving.
2. Write one JSON request per line to stdout, flush and read one response. Send diagnostics to stderr. The [session requests below](#run-from-another-language) work here too. For example, ask for `{"op":"view","registers":["forces","transport"]}` or a unit's moves. The host selects your side. A request cannot choose a different view.
3. Send `submit` with the current revision and an action bearing your actor. An error leaves the revision unchanged. Correct the order and retry. An accepted submission receives only `{"ok":true,"accepted":true,"revision":1}` with the new revision. The next player's choices stay on that player's stream.
4. Wait for a new turn or an `event` of `finished` with the public `result`. The host writes the private log and final state. The agents never need the seed or the replay to act.

Set `--agent-timeout-ms 60000` to allow a minute per decision, including queries. By default there is no timer. An agent that disconnects before an order, or exceeds an enabled timer, stops play with an error. If any orders have been accepted, the host writes them to the requested `--log` file. It awards no victory for a disconnected agent.

```sh
node src/cli.ts play --resume partial.json.gz --axis-agent examples/agent.mjs \
  --cw commander --log continued.json.gz
```

On resume, the game and both private ledgers come from replay. A fresh player starts at the current position. Private memory held by the previous agent program is outside the game log. The [process tests](../tests/agents.test.ts) cover sealed orders, interruptions, rejected requests, timeouts and restart after a player exits.

## Run from another language

Start `node src/cli.ts session --scenario last-chance --mode full --seed 1979 --log partial.json`. The process sends one initial JSON status and then one response for each line of input. An example conversation sends these lines to a fresh session, in order.

```jsonl
{"op":"status"}
{"op":"schema","name":"setup.load"}
{"op":"hex","hex":"C3922"}
{"op":"distance","from":"C3922","to":"C4021"}
{"op":"place","id":"tobruk"}
{"op":"view"}
{"op":"view","registers":["forces","movement"]}
{"op":"validate","action":{"actor":"axis","name":"pass"}}
{"op":"submit","revision":0,"action":{"actor":"axis","name":"pass"}}
{"op":"submit","revision":1,"action":{"actor":"cw","name":"pass"}}
```

A `moves` request takes a `unit` field. The `submit` operation requires the current revision, which counts accepted orders. An invalid order, wrong actor or stale revision returns `ok: false`. Re-read `status` when resynchronizing. A successful response includes the new status. On end of input the host saves the log. Continue with `node src/cli.ts session --resume partial.json --log continued.json`.

The optional `registers` list can contain `oa`, `forces`, `movement`, `combat`, `engineering`, `supply`, `rations`, `transport`, `breakdown`, `prisoners`, `fleet`, `command`, `air`, `aircombat`, `recon` and `shipping`. Omitting the list requests every ledger the acting player may see. Selecting fewer keeps the same clock, units, visible enemy counters, depots and reports. For example, a transport decision can request just `["transport","supply"]`.

Choose a filename ending in `.json.gz` for a compressed log or state dump. The commands `replay` and `session --resume` detect gzip automatically. Only a log can be replayed or resumed.

On resume, read the first status line before sending an order. Route the decision by `current` even when the phase has not changed. During an assault, for example, the other commander can receive a prisoner or fallback decision. The [process restart test](../tests/protocol.test.ts) saves during sealed barrage planning, prisoner intake, reaction and fallback. Each fresh host must return the same status at the same revision and finish with the original receipts.

**Keep the coordinator private.** The JSON Lines stream serves whichever side is current. The host must route each response only to the intended commander. Do not give both bots direct access to that stream. Keep the full `Match`, its seed, the private diagnostic from `Match.validate`, state dumps and logs with the host. Isolate untrusted bots in separate processes. The in-process port is a programming interface, not an operating-system sandbox.

## Replay and checks

A version 2 log contains resolved options, setup dice, ordered actions and the SHA-256 digest of the entire game state. Each accepted action records its turn, stage, phase, side, command, data and the dice consumed before the next decision. Replay reconstructs setup and regenerates rolls from the seed. It rejects an illegal or out-of-sequence order, mismatched dice or a different final digest. The log may end at any decision. A snapshot is for inspection only. Keep the engine revision and data manifest with long-lived logs, as a rule correction can change a replay.

Use `npm run verify` for the standard checks. To check every setup and both observations after each Last Chance decision, run `CNA_AUDIT_VIEWS=1 node --test tests/observation.test.ts`. To narrow the long default-policy checks, use `npm run verify:scenarios -- --scenario tobruk --mode full`. See [decision notes](../DECISIONS.md) for how source discrepancies and forced defaults are handled.

`npm run verify:bots -- --scenario campaign --mode full --seed 1979 --log campaign.json` runs the two scripted players through the public interface and checks the complete log in a second engine instance. It verifies the stage count, both players' participation, the number of dice consumed, scoring and equality of the private state and receipts. It writes the log only after those checks succeed. Substitute `last-chance` for a short run. The campaign takes substantially longer than the normal test suite.

To verify a finished game in the source engine and the packaged CLI, run `npm run build`, then `npm run verify:example -- --log campaign.json`. This accepts plain or compressed JSON. It launches the packaged CLI from outside the checkout and compares the complete serialized state byte for byte, including both sides' private records.

For a regression check, add `--check` to `verify:bots` or `verify:scenarios`. This compares the new game with its [published result](verification.md) as well as its own replay. The historical starts use seed 1979 and normal ace rules. For example, `npm run verify:bots -- --scenario last-chance --check` checks the order counts for both sides, rolls consumed, score and final digest. Add `--opening-roll --seed 1942` to check the same scenario with a Commonwealth opening. The [long campaign log](../examples/campaign.json.gz) lets you rerun that game without asking either bot for decisions.
