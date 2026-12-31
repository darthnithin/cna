# The Campaign for North Africa

A deterministic TypeScript engine for SPI’s 1979 board game. Two bots can play any of the [eight printed scenarios](docs/scenarios.md) from setup to scoring without a physical board or a referee.

[![The XX(L) Tank Battalion at Emr Eivallis, with its movement order and fuel expenditure visible in the replay](assets/campaign-replay.png)](docs/viewer.md#follow-a-tank-battalion)

*Emr Eivallis, October 1940. The battalion has ten fuel points left. [It takes five to reach Sollum.](docs/viewer.md#follow-a-tank-battalion)*

## Play a game

Start with *The Last Chance*, a three-stage battle at El Alamein. You’ll need **Node.js 24 or later**.

```sh
npm ci
npm run build
node dist/cna.mjs play --scenario last-chance --log dist/game.json.gz
node dist/cna.mjs viewer --log dist/game.json.gz --out dist/game.html
```

Open `dist/game.html` in a browser. Press **Space** to play, step through orders with **←** and **→**, or select a stack to inspect its units. The page works offline.

Replay the log to check every die roll and the final state hash. With the default bots and seed (`1979`), the Commonwealth wins 257–0.

```sh
node dist/cna.mjs replay dist/game.json.gz
```

## Watch agents play live

```sh
npm run watch -- --axis commander --cw scripted --log dist/live.json.gz
```

Open the private link printed in the terminal. Press **Space** to pause your view, drag the timeline back or inspect a unit. The agents keep playing. **Go live** or **End** catches up.

Switch between **Axis**, **Commonwealth** and **All sides** with the eye icon. The [live viewer](docs/viewer.md#watch-a-live-match) receives both sides’ records, so keep the link with the host. You can also add `--watch` to `play` with external agents or to a `session`.

## Watch the full campaign

Run `npm run viewer` and open `dist/campaign.html`. The [recording](examples/campaign.json.gz) covers 333 stages and 33,839 orders from 1940 to 1943.

To find the scene above, press **T**, enter **1518** and select **XX(L) Tank Bn**. Choose **Next unit order** to follow the battalion to Sollum. The [viewer guide](docs/viewer.md) also walks through an air mission, a fuel transfer and a supply route across the Western Desert.

## Write a bot

Use the [TypeScript API](docs/playing.md#write-a-bot-in-typescript) or send orders over [JSON Lines](docs/playing.md#run-external-agents). Try the [example agent](examples/agent.mjs) as the Axis against `commander`.

```sh
node dist/cna.mjs play --axis-agent examples/agent.mjs --cw commander
```

Each bot sees its own forces and what it has learned about the enemy. To move a battalion, send its ID and a path. The engine checks terrain, hexsides, stacking, enemy zones of control and fuel. A rejected order leaves the game state unchanged, including the next die roll.

Run only trusted agents. They inherit your operating system permissions. Logs and replay pages contain both sides’ private records.

## Rules and verification

The [decision log](DECISIONS.md) explains disputed rules and cites the [September 1979 errata](docs/audit/errata.md) and community rulings. The [map, rosters and tables](data/README.md) come from [memoriesadrift/cna](https://github.com/memoriesadrift/cna) under [CC0](data/LICENSE-DATA).

Playing [Operation Brevity](docs/brevity-comparison.md) with the same orders and dice as [cna-engine](https://github.com/memoriesadrift/cna-engine) exposed a bug. This engine rolled for attacker losses before checking defender morale. After the fix, both engines agreed on objective control and scoring in all 77 games. [Eight differences in procedure and unit state](docs/decisions/brevity.md#independent-engine-check) remain.

- `npm run verify` runs the data audits, type checks, tests, build and replay checks.
- `npm run verify:scenarios` plays and replays all [32 combinations of scenario and mode](docs/verification.md#mandatory-procedures) using default decisions.

[State machine](docs/playing.md#read-the-state-machine) · [Portable build](docs/portable.md) · [Bot trials](docs/tournament.md) · [Benchmarks](docs/performance-current.md) · [Roadmap](ROADMAP.md)
