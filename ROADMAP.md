# Campaign engine roadmap

All eight printed games have completed under two scripted commanders. The independent Brevity comparison found a combat sequencing bug. Both published replays and all 44 standalone checks now use the correction. The optimized engine has passed the same checks. Both 3D replays have been verified. Bot evaluation and repeated performance measurements are under way.

## 1. Standalone game engine — verified

- [x] Run the eight printed scenarios in land, air, logistics and full modes. Own the entire board, turn sequence, both armies, hidden orders, random stream and scoring in the engine.
- [x] Replace referee input with commander orders. Compute terrain, hexside, adjacency, stacking, control, zones of control, routes and supply eligibility from the current position.
- [x] Check the CC0 data against the supplied rulebook and printed material. Compare the separate September 1979 correction sheet with the indexed errata. Record source IDs and judgments in the [decision log](DECISIONS.md).
- [x] Drive a complete scenario from setup to scoring with two [scripted commanders](src/bots.ts). Replay the [saved orders and dice](examples/last-chance.json) to an identical full state, including both private ledgers, using the source and built CLI. Test rejections and altered receipts.
- [x] Inspect both players' visible records at every setup and throughout the example. Keep host diagnostics and private snapshots out of the player protocol.
- [x] Exercise discretionary setup and interacting procedures. Run all eight games with active commanders and replay them to identical private states. The [333-stage campaign](examples/campaign.json.gz) records 33,839 orders and 7,893 rolls.
- [x] Complete all 32 scenario and mode combinations and compare both published examples with the packaged CLI byte for byte. [Verification results](docs/verification.md) include limitations, repeatable commands and the [reference digests](docs/verification.json).
- [x] Test contested openings for the three eligible starts and a second 333-stage campaign in air mode with earned aces.

See [running a match](docs/playing.md) and [scenario clocks](docs/scenarios.md). The default-policy matrix checks compulsory procedures. Active games exercise player strategy and optional orders.

### Performance — in progress in parallel

- [x] Reduce copying during long games with rollback checkpoints and reuse of exactly validated moves. Exercise rejections after multiple rolls and compare the next decisions with replay.
- [x] Integrate the performance changes, correct the Oasis roster exchange and [verify all 44 games and 77 Brevity pairs](docs/verification.md#retesting-the-faster-engine).
- [x] Repeat the [corrected-map comparison](docs/performance-current.md) against the checkpoint version. Median campaign play took 94.15 seconds instead of 567.03 seconds. All 24 campaign and short-game timings matched the published orders, rolls and final states.
- [ ] Finish repeated measurements against the original implementation on its own frozen data. Aim for 5× faster active play. Require identical decisions, dice, scores and game state.

## 2. Independent Operation Brevity comparison — verified for eleven plans

- [x] Pin [memoriesadrift/cna-engine](https://github.com/memoriesadrift/cna-engine/tree/b3130f57c94f67cc0ab520ac61ca51a94c983d02) and check that both use the same [training scenario](data/scenarios/operation-brevity.json).
- [x] Drive 77 paired games with [shared orders](tools/brevity/orders.ts) and exact die faces. Verify each engine’s native replay. Both rejected the same two illegal moves and consumed the same 333 rolls.
- [x] Compare 1,808 positions and 43,324 unit readings. Check errata and rulings before judging differences. All controls and scores matched. [B1–B8](docs/decisions/brevity.md#independent-engine-check) explain the remaining differences in state and procedure.
- [x] [Correct the assault sequence](docs/decisions/combat.md#roll-order-for-close-assault), repeat the [independent comparison](docs/brevity-comparison.md) and preserve the [receipts](docs/brevity.json) and [offline regression tests](tests/brevity-comparison.test.ts).

## 3. 3D campaign viewer — verified

- [x] Render the real board, terrain, key routes and positions from a recorded campaign. Deliver a portable viewer that works offline.
- [x] Make time navigable by turn, stage and action. Support inspection of units, movement, combat and supply without changing the replay. Distinguish the two player perspectives from an omniscient postgame view.
- [x] [Read both exported files back](tools/verify-viewer.ts) and match every order, die and final digest to its log. Check both perspectives and the map at 429 campaign positions and 47 Last Chance positions.
- [x] Verify navigation, legibility and rendering in Chrome. Inspect desktop, narrow and phone-sized layouts. Physical touchscreen gestures remain untested. [Controls and examples](docs/viewer.md)

## 4. Improve a playing bot — in progress

- [x] Check [paired histories](tests/paired-positions.test.ts) that differ only in the opponent's private information. Test legal moves, validation and both player interfaces.
- [x] Fix [evaluation seeds and scoring](docs/tournament.md) before tuning the challenger.
- [x] Build a [reproducible tournament harness](tools/tournament.ts) with side swaps, independent replay checks and separate tuning and holdout seeds.
- [x] Preserve the original script as the baseline. Give all contenders the same player-facing information and legal-order interface.
- [x] [Measure lost ground and supply shortfalls](docs/tournament.md#development-runs). Improve movement, objective selection, combat, logistics and endgame decisions. Run a full campaign with the improved commander on both sides.
- [ ] Play paired matches with each contender on each side. Fix the scenario and seed within each pair. Keep evaluation positions separate from tuning positions and report wins, draws, scores, illegal orders and runtime.
- [ ] Rerun the strongest policies with fresh seeds, validate their logs and retain measured improvements with replay examples. Record the limits of the evaluation.
