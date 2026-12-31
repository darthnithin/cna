# The Campaign for North Africa

CNA is a game engine for *The Campaign for North Africa*, SPI’s 1979 board game about the war in North Africa from 1940 to 1943. Two agents command the Axis and Commonwealth through a campaign without a physical board or a human referee.

Suppose a commander wants to send fuel to a tank battalion near Tobruk. The commander chooses how much fuel to send, which trucks to use, and which route to take. The engine has to know whether the trucks can get through, how much fuel they burn on the way, and what’s left to unload when they arrive.

## Goals

The [roadmap](ROADMAP.md) tracks verification, the independent Brevity comparison, the 3D campaign viewer and bot development.

- **Run the whole game.** Set up each of the eight scenarios, handle reinforcements and supply, resolve combat on land, at sea, and in the air, and determine the winner.
- **Enforce the rules on the map.** Check orders against terrain, hexside crossings, stacking limits, and enemy zones of control. Explain why an illegal order failed and leave the game state unchanged.
- **Preserve fog of war.** Give each commander only the information their side is entitled to. Finding out what’s across the next ridge should take reconnaissance.
- **Make games reproducible.** Record orders and die rolls so a game can be replayed turn by turn. Where the rules leave room for interpretation, document the ruling and its source.

## Play and replay

Use Node.js 24 or newer. From the project root, run

```sh
npm ci
node src/cli.ts play --scenario last-chance --mode full --seed 1979 --log game.json --state played.json
node src/cli.ts replay game.json --state replayed.json
cmp played.json replayed.json
```

The two scripted commanders make their own setup, movement, air, combat and transport decisions. The engine runs the remaining mandatory procedures, rolls the dice and scores the scenario. Replay [The Last Chance](examples/last-chance.json) in three operations stages or the [full campaign](examples/campaign.json.gz) in 333.

```sh
node src/cli.ts replay examples/last-chance.json
node src/cli.ts replay examples/campaign.json.gz
```

Try the new commander against the original script, then swap the sides.

```sh
node src/cli.ts play --scenario last-chance --axis commander --cw scripted --log axis.json.gz
node src/cli.ts play --scenario last-chance --axis scripted --cw commander --log cw.json.gz
```

To play with two independent programs, run the [example agent](examples/agent.mjs) twice. The CLI handles initiative, interruptions and routing. Each program has a separate JSON Lines stream. [Writing an external agent](docs/playing.md#run-external-agents) covers commands, timeouts and resuming a match.

```sh
node src/cli.ts play --scenario last-chance --axis-agent examples/agent.mjs --cw-agent examples/agent.mjs --log agents.json.gz
node src/cli.ts replay agents.json.gz
```

Use trusted programs. Each runs with your operating system permissions.

- [Player protocol and bot example](docs/playing.md) explains the TypeScript API, JSON Lines interface, private views and replay format.
- [Commander trials](docs/tournament.md) explain the side swaps, scoring and replay checks. The [score sheets](docs/commander-results.md) show each game against the original script.
- [Scenario guide](docs/scenarios.md) lists all eight starts, dates, modes and victory conditions.
- [Operation Brevity](docs/decisions/brevity.md) is an additional two-stage training scenario for the Land Game. Run `node src/cli.ts play --scenario brevity`.
- [Two-engine comparison](docs/brevity-comparison.md) repeats 77 Brevity games against the independent Rust implementation using the same orders and die faces.
- [Verification results](docs/verification.md) cover all eight printed starts with active commanders, 32 combinations of scenario and mode with the default decisions, and four optional-rule games.
- [Performance on the corrected map](docs/performance-current.md) measures the included campaign. The [original ruleset benchmark](docs/performance.md) compares three versions on the same earlier data.
- [Decisions and independent checks](DECISIONS.md) links the September 1979 errata, indexed rulings, data comparisons and unresolved readings.
- [Data license](data/LICENSE-DATA) and [manifest](data/checksums.json) identify the imported CC0 files. The book and map scans are not needed to run the engine.

## Watch a campaign

Run `npm run viewer` and open `dist/campaign.html` in a browser. The [3D viewer](docs/viewer.md) contains the board and all 33,839 decisions in the recorded campaign. Press **T** and jump to **1518**. Select **XX(L) Tank Bn** and follow its next order to see where the fuel went.

The [viewer guide](docs/viewer.md) includes three more recordings. Watch the [new commander’s western supply route](examples/western-desert.json.gz) in The Italian Campaign, follow [two new commanders](examples/commanders.json.gz) through all 333 stages, or try [The Last Chance](examples/last-chance.json) for a three-stage introduction.

To watch another match, use `npm run viewer -- --log game.json --out dist/game.html`. Each HTML file works offline and contains both commanders’ private information. Share it only after play ends.

## Verify and build

`npm run verify` runs the offline data comparisons, type check, tests, tournament record checks, build, example replay and viewer readback. `npm run verify:scenarios` is a longer check of every printed scenario in every mode with both sides taking the default decisions. It stresses the calendar, compulsory effects, scoring and exact replay.

`npm run build` produces a [portable distribution](docs/portable.md). Keep its files together. It includes the CLI, a JavaScript module, the data, the example agents and logs, `orders.json` and the state machine in JSON and Graphviz DOT. Run `node dist/cna.mjs --help` for commands.

You can copy `dist/` to another computer with Node.js 24 and play, replay and generate a new 3D viewer offline without installing packages. Run these commands inside that directory.

```sh
node cna.mjs play --scenario last-chance --axis commander --cw scripted --log new.json.gz
node cna.mjs viewer --log new.json.gz --out new.html
```
