# Comparing Operation Brevity

The same eleven standing orders were played through two engines. The three combat plans ran on 23 seeds apiece and eight more games exercised setup, legal and illegal movement, objectives, readiness and a refusal to retreat.

**All 77 pairs agreed on control at every checkpoint and on the winner, victory grade and score.** Both engines reproduced their own final states from their logs. Comparing individual counters exposed issues hidden by the score. One error here changed the order of morale and casualty rolls. The [decision record](decisions/brevity.md#independent-engine-check) describes the correction and eight remaining differences, B1–B8. The [receipts](brevity.json) identify the differences in each game.

| Check | Result |
| --- | ---: |
| Paired game positions | 1,808 |
| Paired unit readings | 43,324 |
| Shared die faces in order | 333 |
| Deliberately illegal orders rejected on each side | 2 |
| Axis / Commonwealth victories in each engine | 74 / 3 |

The plans are probes, with most forces stationary. The victory distribution says little about balance or playing strength. Brevity covers two stages on map C. It has no air war, naval game or supply system. These tests do not compare those systems or establish that every rule in either engine is correct.

## Every score through legal play

These five games reach the full scoring range through movement alone. A second test sends just the orders through fresh public player ports and replays the log. It does not assign control or change a unit’s position directly.

| Plan | Last movement that matters | Allied objectives | Result in both engines |
| --- | --- | ---: | --- |
| `stand-fast` | Both sides hold their deployments | 0 | Axis victory |
| `long-approach` | The Hussars halt for contact while the riflemen reach Halfaya | 1 | Axis victory |
| `recapture` | German II/5 returns to Fort Capuzzo in the last half-stage | 2 | Allied marginal |
| `take-the-road` | The Hussars go through Capuzzo to Sollum and the riflemen take Halfaya | 3 | Allied tactical |
| `drive-to-bardia` | The Italian garrison withdraws and the Hussars continue to Bardia | 4 | Allied decisive |

## How to repeat it

The reference is [memoriesadrift/cna-engine at b3130f5](https://github.com/memoriesadrift/cna-engine/tree/b3130f57c94f67cc0ab520ac61ca51a94c983d02) with the [891165d data submodule](https://github.com/memoriesadrift/cna/tree/891165d0233364b691c3a197045c0cf3b0e572c3). The local data import is from [7806771](https://github.com/memoriesadrift/cna/tree/7806771d14d85d92ab0642af46b005781e5dd864). I compared the data and rulings directories across those two source revisions and found no content difference. The driver checks both peer revisions, tracked changes and byte equality of the training scenario before building. The [one-page scenario](https://obj.vassalengine.org/images/5/55/CNA_Operation_Brevity.pdf) supplies an independent check of the transcription.

Use Node 24 or later and a current stable Rust toolchain with Cargo. In the prepared checkout, run `npm run compare:brevity` directly. It uses the pinned repository in `.git/peer` and can use a private Rust installation under `.git/rust` without changing your shell. A fresh clone has neither cache. With a local Rust toolchain, run these commands at the project root with a new directory for the reference checkout.

~~~sh
npm ci
git clone https://github.com/memoriesadrift/cna-engine.git ../cna-engine
git -C ../cna-engine checkout --detach b3130f57c94f67cc0ab520ac61ca51a94c983d02
git -C ../cna-engine submodule update --init vendor/cna
npm run compare:brevity -- --peer ../cna-engine --traces dist/brevity
~~~

Omit `--traces` to skip the per-game files. The default compares the new run against the committed report. `--write` replaces that report only after every classified difference passes the checks. Update it only after examining the evidence. For a local check without Rust, run `node --test tests/brevity-comparison.test.ts`. It exercises all 77 plans against the saved die faces and verifies the local decisions, intermediate positions and results. A [complete two-engine example](../tests/fixtures/brevity-1979.json.gz) includes both native command sequences for the original Halfaya discrepancy.

## What was compared

1. The [standing orders](../tools/brevity/orders.ts) specify the nine freely placed units, two reinforcements, paths, blind barrage targets, force allocations, assaults and conditional retreat routes. Both hosts use their own map, costs and combat resolution. The peer requests explicit declarations of eligible ZOCs. Its driver declares all the sources it offers. Both decline optional reactions. The different protocols take 4,105 and 2,881 submissions respectively, including confirmations and the two rejected moves in each.
2. The [Rust bridge](../tools/brevity/peer.rs) links the unmodified `cna-game` library built with Cargo’s locked dependency versions. It calls the native order handler, reads die faces from a copy of the native random generator, checks that the copy ends in the same state and replays the native log. Rejections must leave the peer unchanged.
3. The [local driver](../tools/brevity/local.ts) uses the same faces on a private draft. Simply using the same seed would yield different die rolls. The driver uses the normal parser, legality checks, transitions and scoring. It re-applies every accepted order to a fresh game, checks each set of rolls and compares the entire state. Player ports, match options and public replay logs cannot override dice.
4. The [checker](../tools/brevity/judge.ts) compares deployment, every march, each combat step, arrivals and the stage endings. It verifies unit identity, allegiance, location, remaining strength, weapons by model, movement allowance, CP spent, basic morale, cohesion, objectives, rolls, combat readings and score. It checks simultaneous anti-armor fire by side. It fails on an unknown discrepancy, a changed exception or an unexpected rejection. Report digests cover the native submissions, normalized positions, combat readings and receipts. The two engines have different private representations. Exact private equality is checked separately within each engine.

`take-the-road` is the positive control for an Allied win. `long-approach` uses the same physical path without the intermediate waypoints. `stand-at-halfaya` explicitly holds the hex on the same dice that produced a retreat in `take-halfaya`. Those pairs separate a command-protocol difference from a combat-rule difference.
