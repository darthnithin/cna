# The Campaign for North Africa

Keep `cna.mjs`, `index.mjs`, `node/` and `data/` together. Open any included `.html` replay in a current browser. Everything is local. The engine needs Node.js 24 or newer. The 3D view needs WebGL 2, with a flat map available as a fallback.

## Play, replay and watch

Run these commands from this directory. They need no package installation or server.

```sh
node cna.mjs play --scenario last-chance --axis commander --cw scripted --seed 1979 --log game.json.gz --state played.json
node cna.mjs replay game.json.gz --state replayed.json
node cna.mjs viewer --log game.json.gz --out game.html
```

The first command plays a complete game. The second reconstructs both private ledgers, checks the rolls and verifies the final state. The output states should be byte-identical. Open `game.html` to follow it on the map. Each page contains the full game and can be moved on its own.

Use `node cna.mjs scenarios` for the nine starts. `campaign` spans 333 stages. `brevity` is a two-stage introductory exercise. The eight printed starts support `--mode land`, `air`, `logistics` and `full`. The default is `full` with two `scripted` commanders. `--axis commander` and `--cw commander` select the improved policy. Keep output paths separate from inputs.

## Watch live

```sh
node cna.mjs play --watch --axis commander --cw scripted --log live.json.gz
```

Open the private link printed in the terminal. Play starts on the first connection or after five seconds. **Space** pauses your view, **←** steps back and **End** or **Go live** returns to the latest decision. The agents continue while you review. Use the eye icon to switch perspectives. The link carries both sides’ records and works only on this computer.

Add `--watch-ms 0` to skip the default 1.6-second delay after non-routine orders. You can also use `--watch` with external players or a JSON Lines `session`. The session runs at the controller’s pace. After the host exits, keep the tab open to review the game or export the saved log with `node cna.mjs viewer --log live.json.gz --out live.html`.

## Four recordings

To recreate any included page from its log, use `node cna.mjs viewer --log examples/campaign.json.gz --out campaign.html` with the filenames below.

| Page | Recording in `examples/` | Start here |
| --- | --- | --- |
| `campaign.html` | `campaign.json.gz` | Press T, enter 1518 and select XX(L) Tank Bn. Follow its next order into Sollum. |
| `last-chance.html` | `last-chance.json` | At 51 inspect the Me Bf110C at Fuka. At 95 follow a fuel transfer. |
| `western-desert.html` | `western-desert.json.gz` | Inspect the Commonwealth supply route at 961, 1048, 1321 and 1379. |
| `commanders.html` | `commanders.json.gz` | At 33482 watch the Commonwealth withdraw the 8th Field Artillery Regt. |

Use Space to play or pause, the arrow keys to step, J for orders, / for search and F to see the theater. Select a stack on the map to inspect units, equipment and supplies. Miniatures represent classes where the log lacks precise equipment. Their sizes, markings and poses are illustrative.

## Plug in two agents

```sh
node cna.mjs play --scenario last-chance --axis-agent examples/agent.mjs --cw-agent examples/agent.mjs --log agents.json.gz
node cna.mjs replay agents.json.gz
```

Only run trusted local programs. The host uses separate streams for each side. Programs inherit your operating system permissions. Keep the spectator link, log, snapshots and HTML private until play ends.

`examples/agent.mjs` shows the protocol. Each program reads one JSON line at a time from stdin, sends requests on stdout and reserves stderr for diagnostics. A `turn` gives the actor, phase, revision and order names in `status`. Query `view`, `moves`, `hex`, `place`, `distance`, `schema` or `validate`. Send `submit` with the current revision and action. Wait for the next `turn` or a `finished` result. A rejected order leaves the board and revision unchanged. The host computes all geography, visibility, costs, rolls and scoring.

Add `--agent-timeout-ms 60000` to limit each decision to a minute. The default allows unlimited time. If an agent stops, restart from the accepted orders with `node cna.mjs play --resume agents.json.gz --axis-agent examples/agent.mjs --cw commander --log continued.json.gz`. Each process starts with fresh memory.

## Machine interfaces

`index.mjs` provides the engine API. Give players only `match.port('axis')` or `match.port('cw')`. `statechart.json` and `statechart.dot` describe phases, transitions and interruptions. `orders.json` lists order names, phases, roles and payload schemas. The game state determines whether an order is currently legal.

The board and tables derive from the CC0 data identified in `data/README.md` and `data/LICENSE-DATA`. The rules come from the supplied SPI game and its separate September 1979 corrections. The engine applies additional documented rulings. The source project contains the decision log, audits and full protocol guide. The Zod license is in `node/ZOD-LICENSE.txt`. Viewer dependency and font notices are embedded in each page.
