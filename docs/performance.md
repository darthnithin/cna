# Engine performance on a fixed ruleset

The 333-stage campaign went from **21 minutes 12 seconds to 45.86 seconds**. Median elapsed time improved **27.74×** over the original and **8.32×** over the checkpoint version. Process CPU time improved **25.79×** and **7.68×** respectively. All 33,856 orders and 12,060 die rolls matched the reference.

The [raw measurements](audit/performance-samples.json) include 218 timed samples, state and log digests for each active game, final scores, source commits and the shared data tree. These results describe the original map and assault sequence. Later map and combat corrections intentionally change game records. Use a common ruleset when comparing builds.

For the campaign included in the portable package, see the [corrected map comparison](performance-current.md). It uses 33,839 orders and 7,893 rolls, with the checkpoint implementation as its baseline.

## Complete games

All games in the main comparison use full mode and seed 1979. `playBots` runs both scripted commanders through public `Match.port()` calls. Each active timing starts before game creation and ends at terminal scoring. A separate process replays the same recorded game from setup through the final state-hash check. Each cell gives **elapsed seconds / process CPU seconds**. Speedups compare the corresponding medians.

### Active play

| Scenario | Original | Checkpoints | Optimized | Gain over original | Gain over checkpoints |
|---|---:|---:|---:|---:|---:|
| Last Chance | 7.487 / 8.844 | 2.591 / 3.704 | 0.923 / 1.644 | 8.11× / 5.38× | 2.81× / 2.25× |
| Long Retreat | 102.304 / 108.378 | 46.831 / 51.582 | 7.708 / 10.712 | 13.27× / 10.12× | 6.08× / 4.82× |
| Crusader | 37.694 / 40.304 | 11.795 / 13.964 | 3.255 / 4.828 | 11.58× / 8.35× | 3.62× / 2.89× |
| Campaign | 1272.079 / 1369.710 | 381.344 / 407.710 | 45.856 / 53.116 | 27.74× / 25.79× | 8.32× / 7.68× |

### Standalone replay

| Scenario | Original | Checkpoints | Optimized | Gain over original | Gain over checkpoints |
|---|---:|---:|---:|---:|---:|
| Last Chance | 2.214 / 3.236 | 1.982 / 2.905 | 0.626 / 1.160 | 3.54× / 2.79× | 3.17× / 2.50× |
| Long Retreat | 16.678 / 19.872 | 16.655 / 19.503 | 5.354 / 7.718 | 3.12× / 2.57× | 3.11× / 2.53× |
| Crusader | 6.591 / 8.055 | 7.112 / 8.557 | 1.998 / 3.100 | 3.30× / 2.60× | 3.56× / 2.76× |
| Campaign | 120.155 / 125.243 | 109.570 / 114.483 | 23.115 / 26.847 | 5.20× / 4.67× | 4.74× / 4.26× |

The three builds share the same dependency lockfile and data. The original `942b78a` copied the complete game for each trial. The checkpoint version `0bd19d0` introduced a 32-order checkpoint, a prepared validation result and move queries tied to the current revision. The optimized engine is `d2c04f0`. Standalone replay already used a private match in the original version. Checkpoints primarily affect live games.

The six Last Chance rounds and three rounds for each longer game ran on a shared Apple M4 under Node v24.12.0. Original campaigns took 1,241.34–1,329.28 seconds and optimized ones took 40.35–47.23 seconds. The shortest game, Last Chance, showed the most variation. Optimized runs took 0.76–1.87 seconds. Within individual rounds its elapsed gains ranged from 6.58× to 12.49× over the original. The smallest gain in any round of the other three scenarios was 11.09×. All samples are retained.

Median process peak memory through campaign play was 1,066, 1,088 and 594 MiB for the original, checkpoint and optimized engines respectively.

## Original commanders and warm-up runs

The only changes to the scripted commanders are the ledger names supplied at seven `view` calls. The decision policy is unchanged. Calling `view()` still returns the entire permitted view. Requesting `view(['forces', 'movement'])` keeps the clock and map and narrows only the ledgers.

With the unmodified `scriptedBot` from `942b78a` on both sides, the optimized campaign took **73.56 seconds**, a **17.29×** gain over the original. Those clients always ask for complete views.

Each entry is the median of three games. For Campaign, the first two columns reuse the native runs above because those revisions already run the exact original clients. The optimized column comes from three additional runs. The other rows use the same archived commanders on all three builds in rotated order.

| Scenario | Original | Checkpoints | Optimized | Gain over original | Gain over checkpoints |
|---|---:|---:|---:|---:|---:|
| Last Chance | 7.025 / 8.469 | 2.651 / 3.821 | 1.135 / 1.868 | 6.19× / 4.53× | 2.33× / 2.05× |
| Long Retreat | 82.381 / 87.691 | 36.873 / 41.405 | 8.885 / 12.098 | 9.27× / 7.25× | 4.15× / 3.42× |
| Crusader | 38.777 / 41.613 | 12.127 / 14.518 | 4.320 / 6.067 | 8.98× / 6.86× | 2.81× / 2.39× |
| Campaign | 1272.079 / 1369.710 | 381.344 / 407.710 | 73.563 / 81.057 | 17.29× / 16.90× | 5.18× / 5.03× |

With two complete checked warm-ups per worker, three Last Chance rounds gave the following active-play medians. These are separate from the fresh-process results above.

| Scenario | Original | Checkpoints | Optimized | Gain over original | Gain over checkpoints |
|---|---:|---:|---:|---:|---:|
| Last Chance | 8.020 / 8.664 | 3.257 / 3.763 | 1.067 / 1.380 | 7.51× / 6.28× | 3.05× / 2.73× |

## Where time went

**Setup only** uses the same configuration and round counts as the main comparison. The benchmark checks the initial state hash before accepting a sample.

| Scenario | Original | Checkpoints | Optimized | Gain over original | Gain over checkpoints |
|---|---:|---:|---:|---:|---:|
| Last Chance | 0.239 / 0.335 | 0.241 / 0.338 | 0.106 / 0.177 | 2.26× / 1.90× | 2.27× / 1.91× |
| Long Retreat | 0.251 / 0.354 | 0.273 / 0.382 | 0.124 / 0.220 | 2.02× / 1.61× | 2.20× / 1.74× |
| Crusader | 0.168 / 0.242 | 0.170 / 0.244 | 0.089 / 0.147 | 1.88× / 1.65× | 1.90× / 1.66× |
| Campaign | 0.125 / 0.195 | 0.119 / 0.189 | 0.080 / 0.130 | 1.56× / 1.51× | 1.49× / 1.46× |

Three instrumented Last Chance rounds measured the public calls. Values are median total elapsed milliseconds per game. Setup runs through the first invocation of a commander. Decision time includes its port calls. The submit interval starts when a commander returns a decision and ends when the host calls its step callback. Independent medians and instrumentation overhead mean the rows need not sum to total game time.

| Operation | Calls | Original | Checkpoints | Optimized |
|---|---:|---:|---:|---:|
| setup | 1 | 280.1 | 272.9 | 122.3 |
| decision | 368 | 1447.7 | 1517.7 | 397.1 |
| status | 368 | 63.3 | 66.5 | 33.2 |
| view | 44 | 551.6 | 568.9 | 111.2 |
| moves | 38 | 94.7 | 100.8 | 49.4 |
| validate | 39 | 723.7 | 772.6 | 193.4 |
| submit | 368 | 6388.1 | 1373.2 | 565.3 |

In a separate campaign CPU profile with a 750 µs sampling interval, game copies accounted for 16.4% of samples within active play. View construction took 20.0%, including 12.4% for detaching public data. During the subsequent replay call, occupation updates and land arrivals each accounted for 16.6% of samples. These percentages include callees and can overlap. The sampling profiler was off for all timing tables.

### Engine changes and costs

- A successful preview stays private until exactly the same action is submitted. The comparison includes nested values, signed zero and key order. A different order or a read of committed state reconstructs that position from a checkpoint when needed. A failed draft also restores consumed dice and stores.
- Checkpoints start 32 actions apart. The interval doubles during uninterrupted play up to 128 and resets to eight after a restore. Reading the committed position during a preview or recovering from a late rule rejection can replay up to 127 accepted actions. The previous maximum was 31. This tradeoff matters for interactive clients that preview many alternatives.
- Private indexes preserve the iteration order of the unit, attachment, aircraft and squadron tables. The rows stay live. Insertions, replacements and deletions detach the indexed table first. Copies and serialized games contain no indexes.
- Combat planning, shared supply, movement trials, city stacking and air arrivals use local ledgers or indexes. A quick rejection can avoid a draft. Acceptance still runs the complete order and all compulsory effects. Bounded path tests retain direction, terrain and actual crossing restrictions.

## Equivalence checks

All eight full-mode starts reached scoring through public play and passed standalone replay. Counting each reference once gives 758 stages, 77,908 actions and 27,906 rolls, including setup. Every run checks setup dice, each action and its dice, the draw count, terminal state and victory. The active log digest covers the minified JSON including key order. Replay can reconstruct equivalent action objects in schema key order, so its checks compare the decoded receipts and exact final state hash.

| Scenario | Stages | Actions | Dice | State hash prefix |
|---|---:|---:|---:|---|
| The Last Chance | 3 | 368 | 1,671 | `de89c3ed0a9ce60d` |
| The Long Retreat | 28 | 3,143 | 7,432 | `6bcbbcc636d3d2aa` |
| Operation Crusader | 23 | 2,494 | 686 | `b30ab8262ce7dff5` |
| The Campaign for North Africa | 333 | 33,856 | 12,060 | `9c0c040f61fbc4ab` |
| Graziani’s Offensive | 18 | 1,972 | 670 | `c509952930ba738f` |
| The Italian Campaign | 60 | 6,393 | 2,675 | `39940198e52d3aa5` |
| The Race for Tobruk | 37 | 3,842 | 484 | `63d2416718ecb4c9` |
| The Desert Fox Campaign | 256 | 25,840 | 2,228 | `23fb3968f59d5d95` |

Campaign scored Axis 2,568 to Commonwealth 958 (§64.76). A separate end-to-end check compared the complete private board and replayed log after serialization. The independently recorded original and checkpoint campaign logs also agreed byte for byte after decompression and minification.

The untimed differential check covered all 369 Last Chance positions in full mode. Across all three builds it compared 738 complete player views, 738 status results and 18,215 move queries. It checked 368 accepted previews, 368 wrong-side rejections and 67 valid alternatives, then rechecked both players’ views and statuses while each accepted order was still pending. The land-mode comparison at seed 0 covered 217 positions and 8,695 move queries.

Three additional active-play and replay checks used Last Chance in land mode with seed 0, Graziani in logistics mode with seed 4294967295 and Tobruk in air mode with seed 2147483648.

A separate default-policy check covered all 32 combinations of scenario and mode. Both the original and optimized engines exercised 3,032 stages, 221,516 orders and 50,937 rolls each, with all mandatory effects enabled. Every log replayed to its full private board. All final hashes, dates, action and roll counts, and scores matched between builds. These pass-only runs are excluded from the timing comparisons.

The original-rules test run passed 762 of 763 cases at `d2c04f0`. The §63.41 Oasis exchange still wrote to an indexed table. **Use the follow-up fix `9798e45` with the engine series.** Applying just that change to the timed source passed all 763 cases. None of the timed commanders made an Oasis exchange. Timings above are for the pinned commit before this fix.

The extended observation audit passed all 19 cases, including both sides of all 32 scenario and mode combinations at setup, every Last Chance decision and the replay. The data audit and build passed. Source and bundled command lines produced the same complete state after 368 example actions. TypeScript passed for the engine, tools and tests. The full checkout had the same nine viewer errors as `0bd19d0`, including the missing Three.js dependency and geographic module.

## Reproduction

Run from a checkout with the [benchmark driver](../tools/benchmark.ts) at `5e6433e` or later and the three engine commits in its local Git history. Use Node 24.12.0 and the lockfile at `5e6433e` to match the measured environment. The driver extracts only source, data and the package manifest for each commit into an ignored temporary directory and removes it on exit.

The four main series ran with the driver at `d2c04f0`. The extended driver adds diagnostics, warm-ups and [position comparisons](../tools/compare-ports.ts) while preserving the same timing boundaries. A fresh Last Chance run with that driver reproduced both digests for all three builds in play and replay.

The first invocation in the loop creates or verifies a shared checkpoint-version log. Only the second invocation contributes timings to the comparison.

```sh
npm ci
for scenario in last-chance long-retreat crusader campaign
do
  rounds=3
  if test "$scenario" = last-chance
  then rounds=6
  fi
  reference="coverage/frozen-$scenario-1979.json.gz"
  node tools/benchmark.ts --scenario "$scenario" --mode full --seed 1979 \
    --revision 0bd19d0 --only play --log "$reference" > /dev/null
  node tools/benchmark.ts --scenario "$scenario" --mode full --seed 1979 \
    --revision 942b78a --revision 0bd19d0 --revision d2c04f0 --rounds "$rounds" \
    --log "$reference"
done
```

Without a supplied log the first game provides the common reference. An existing reference is read before timing. A standalone `--only replay` needs an existing log. Use a new path for each scenario. Current example logs can reflect later rules or map changes.

```sh
node tools/benchmark.ts --scenario last-chance --only compare-ports \
  --revision 942b78a --revision 0bd19d0 --revision d2c04f0

node tools/benchmark.ts --scenario last-chance --mode land --seed 0 --only compare-ports \
  --revision 942b78a --revision 0bd19d0 --revision d2c04f0

node tools/benchmark.ts --scenario long-retreat --only play --rounds 3 \
  --commanders 942b78a --revision 942b78a --revision 0bd19d0 --revision d2c04f0

node tools/benchmark.ts --scenario last-chance --only profile --rounds 3 \
  --revision 942b78a --revision 0bd19d0 --revision d2c04f0

node tools/benchmark.ts --scenario last-chance --warmup 2 --rounds 3 \
  --revision 942b78a --revision 0bd19d0 --revision d2c04f0
```

Use `--only setup` for game creation, `--only play` for active play alone and `--warmup 2` for two complete checked warm-ups in each fresh worker. The default runs both active play and standalone replay with zero warm-ups.

To reproduce the additional default-policy checks, run `node tools/verify-scenarios.ts --seed 1979` on each of `942b78a` and `d2c04f0`. Compare the 32 result rows except for elapsed seconds.

The diagnostic profiler wraps the two commanders and their public port methods, and uses the host step callback. To collect a separate V8 sample profile of the checked campaign on the optimized source, use `node --cpu-prof --cpu-prof-interval=750 --cpu-prof-dir=coverage tools/verify-bots.ts --scenario campaign --mode full --seed 1979 --log coverage/campaign.json.gz`.

### Measurement boundaries

Each round rotates which revision goes first. Each measured operation gets a fresh Node process. Module loading, archival work, reference-file I/O, and the benchmark's own log export and comparison are outside the timer. Replay includes schema validation, every action, per-action dice checks and the engine's terminal hash. Elapsed time uses `performance.now()`. CPU sums user and system time across process threads with `process.cpuUsage()`, so it can exceed elapsed time. Peak RSS is the process high-water mark through the timed operation, including module loading. The machine was shared. See the individual observations before using small timing differences to make decisions.
