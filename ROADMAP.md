# Campaign engine roadmap

The independent comparison starts after standalone verification. The 3D viewer can progress in parallel because it reads verified game logs. Validate it against the corrected engine before benchmarking stronger bots. Keep the evidence and any unresolved rulings alongside the code so someone else can repeat each result.

## 1. Standalone game engine — verified

- [x] Run the eight printed scenarios in land, air, logistics and full modes. Own the entire board, turn sequence, both armies, hidden orders, random stream and scoring in the engine.
- [x] Replace referee input with commander orders. Compute terrain, hexside, adjacency, stacking, control, zones of control, routes and supply eligibility from the current position.
- [x] Check the CC0 data against the supplied rulebook and printed material. Compare the separate September 1979 correction sheet with the indexed errata. Record source IDs and judgments in the [decision log](DECISIONS.md).
- [x] Drive a complete scenario from setup to scoring with two [scripted commanders](src/bots.ts). Replay the [saved orders and dice](examples/last-chance.json) to an identical full state, including both private ledgers, using the source and built CLI. Test rejections and altered receipts.
- [x] Inspect both players' visible records at every setup and throughout the example. Keep host diagnostics and private snapshots out of the player protocol.
- [x] Exercise discretionary setup and interacting procedures. Run all eight games with active commanders and replay them to identical private states. The [333-stage campaign](examples/campaign.json.gz) records 33,856 orders and 12,060 rolls.
- [x] Complete all 32 scenario and mode combinations and compare both published examples with the packaged CLI byte for byte. [Verification results](docs/verification.md) include limitations, repeatable commands and the [reference digests](docs/verification.json).

See [running a match](docs/playing.md) and [scenario clocks](docs/scenarios.md). The default-policy matrix checks compulsory procedures. Active games exercise player strategy and optional orders.

### Performance — in progress in parallel

- [x] Reduce copying during long games with rollback checkpoints and reuse of exactly validated moves. Exercise rejections after multiple rolls and compare the next decisions with replay.
- [ ] Profile active play and replay. Aim for 5× faster active play against the original implementation. Measure the checkpoint version separately. Require identical decisions, dice, scores and game state on the same data before integrating changes.

## 2. Independent Operation Brevity comparison — in progress

- [ ] After the standalone checks, pin the revision of [memoriesadrift/cna-engine](https://github.com/memoriesadrift/cna-engine). Use the same [training scenario](data/scenarios/operation-brevity.json) in both implementations.
- [ ] Normalize the opening position, unit identities and units of measure. Drive both sides with the same orders and die faces. Log rejected orders and differences in roll consumption.
- [ ] Compare intermediate states, losses, movement, control and scoring. For every divergence, check the errata, indexed rulings, scenario sheet and printed rules. Record which behavior is justified and why.
- [ ] Correct confirmed errors, turn discrepancies into regression cases and rerun the comparisons until any remaining differences have explicit judgments.

## 3. 3D campaign viewer — in progress in parallel

- [ ] Render the real board, terrain, key routes and positions from a recorded campaign. Deliver a portable viewer that works offline.
- [ ] Make time navigable by turn, stage and action. Support inspection of units, movement, combat and supply without changing the replay. Distinguish the two player perspectives from an omniscient postgame view.
- [ ] Check selected positions and the final score against engine snapshots. Verify navigation, legibility and rendering on the target machine.

## 4. Improve a playing bot — queued

- [ ] After comparison and viewer verification, audit fog of war for paired positions that differ only in the opponent's private information.
- [ ] Build a reproducible tournament harness with side swaps, independent replay checks and separate tuning and holdout seeds.
- [ ] Preserve the original script as the baseline. Give all contenders the same player-facing information and legal-order interface.
- [ ] Measure where it loses ground or runs short of supply. Improve decisions iteratively, including movement, objectives, combat and logistics.
- [ ] Play paired matches with each contender on each side. Fix the scenario and seed within each pair. Keep evaluation positions separate from tuning positions and report wins, draws, scores, illegal orders and runtime.
- [ ] Rerun the strongest policies with fresh seeds, validate their logs and retain measured improvements with replay examples. Record the limits of the evaluation.
