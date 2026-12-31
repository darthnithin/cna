# Campaign speed on the corrected map

The 333-stage campaign took **94 seconds** to play at the median, down from **567 seconds**. Each play used two script-driven players and issued 33,839 orders. Replay read those same orders and 7,893 die rolls and reached the same full state.

This is the comparison for the [published campaign](../examples/campaign.json.gz). The [original implementation benchmark](performance.md) holds an earlier map and combat sequence fixed across three other revisions. Each comparison uses a different reference log. Dividing times across the two comparisons would mix changes in the work performed with changes in implementation speed.

| Scenario and operation | Checkpoint `9c5c994` | Integrated `a3e68f0` | Elapsed speedup | CPU speedup |
| --- | ---: | ---: | ---: | ---: |
| Campaign play | 567.03 s | 94.15 s | 6.02× | 5.72× |
| Campaign replay | 337.97 s | 77.00 s | 4.39× | 4.19× |
| The Last Chance play | 3.54 s | 1.23 s | 2.89× | 2.41× |
| The Last Chance replay | 2.86 s | 0.90 s | 3.19× | 2.52× |

The baseline already includes transaction checkpoints. The second revision includes the integrated engine changes, selected player ledgers and a correction to the Oasis exchange. Both use the corrected map and assault sequence. The 5× target was met for active campaign play in this comparison. Shorter games, replay and different policies can show different gains.

## Reproduce the comparison

Run in a repository with both commits and the dependencies installed. The [benchmark](../tools/benchmark.ts) archives each revision's source and data, then runs each measurement in a fresh process. It alternates the starting revision across three rounds. The clock covers game creation and play or replay. Imports, reading the input file and checking results are outside the clock. CPU time includes user and system time across process threads.

```sh
node tools/benchmark.ts --rounds 3 --revision 9c5c994 --revision a3e68f0 --scenario campaign --log examples/campaign.json.gz
node tools/benchmark.ts --rounds 3 --revision 9c5c994 --revision a3e68f0 --scenario last-chance --log examples/last-chance.json
```

The [campaign samples](benchmarks/current-campaign.jsonl) and [short game samples](benchmarks/current-last-chance.jsonl) include every result and both revisions' full commit IDs. Each run compared the setup dice, individual order receipts, stage count, roll count and final state hash against the checked-in game. Active play also matched the encoded reference log. The host was a shared Apple M4 running Node.js 24.12.0 on macOS. Simultaneous work influenced timings. Speedups divide the unrounded medians.

## Player decisions on the corrected board

The [position comparison](../tools/compare-ports.ts) checked every decision of The Last Chance plus the final position. It compared `9c5c994`, `a3e68f0` and the integrated `f7f06aa`. All three agreed on both players' views, status, movement queries, validation results, private snapshots and logs. Reading the position after a successful validation showed the committed board until submission. Every out-of-turn pass was rejected.

| Reference | Positions | Views | Move queries | Validations | Out-of-turn rejections | Legal alternatives |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [Full, seed 1979](benchmarks/current-ports-full.jsonl) | 369 | 738 | 18,230 | 368 | 368 | 69 |
| [Land, seed 0](benchmarks/current-ports-land.jsonl) | 217 | 434 | 8,694 | 216 | 216 | 36 |

The earlier [frozen comparison](performance.md#equivalence-checks) made 15 fewer queries in full mode and one more in land mode. I repeated both games just before and after `5e039b6` to isolate the [assault roll correction](decisions/combat.md#roll-order-for-close-assault). The tester asks about every counter on the active roster during movement, reaction and trucking windows. The corrected combat results changed captures and the [temporary defenders](../src/play/forces.ts) generated from landed replacements. In full mode five extra defenders appeared at each of revisions 217, 333 and 335. In land mode the six roster count changes at revisions 100, 127, 128, 129, 130 and 145 sum to −1. The corrected runs changed Commonwealth points from 278 to 257 and from 362 to 367 respectively. Both corrected scores and roster sequences held through the optimization.

```sh
node tools/benchmark.ts --only compare-ports --scenario last-chance --log examples/last-chance.json \
  --revision 9c5c994 --revision a3e68f0 --revision f7f06aa
node tools/benchmark.ts --only compare-ports --scenario last-chance --mode land --seed 0 \
  --revision 9c5c994 --revision a3e68f0 --revision f7f06aa
```

## A later stress case

Giving the Axis a different supply policy changed Commonwealth traffic in Alexandria. Moving between its two hexes made the engine retry an entire queue of blocked Cairo arrivals after each movement. Under [§4.43a](decisions/arrivals.md), ordinary deliveries must use Cairo. A change confined to Alexandria cannot resolve a Cairo shortage. Commit `f0b6786` checks the city a delivery can actually use and retains both cities in the replay receipt. Returns can use either city. The Tiger convoy still checks tank capacity.

In one profiled replay of the 34,958-order game, time in order submission fell from 157.24 to 38.82 seconds. The complete game log and terminal hash `92a362b5b2ffd3a3df966d86d4a712fe7097e7908de3eddd6302b72a217a389e` matched. This was a diagnostic run on a different transcript. The table above excludes this later change.
