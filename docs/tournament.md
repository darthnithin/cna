# Testing a commander

This protocol was fixed before tuning the challenger. The reference is the [original scripted bot](../src/bots.ts). Keep the reference available even when the challenger improves. Each bot receives only its own [player port](playing.md), including public geography, its own ledger choices, validation and candidate moves. A match gets two fresh bot instances. Neither player receives the seed, log, host state or score calculation. Scenario goals and rules are public.

## Paired games

Within a pair use the same scenario, rules, opening and random seed. First give the challenger the Axis, then the Commonwealth. The engine consumes dice in order. Different actions can lead to different numbers of rolls, so a shared seed cannot guarantee identical rolls for particular events. A fair comparison requires playing both sides. For a repeatable dice-for-dice comparison of *identical* orders, see [Operation Brevity](brevity-comparison.md).

Each printed start uses full mode and historical opening initiative. Score all eight separately and together. Run the additional Brevity exercise in land mode and keep it out of the printed scenario totals. It has a different victory test and only two stages.

| Sample | Seeds | Use |
| --- | --- | --- |
| Development | 1979, 1942, 48 | Inspect games, tune, change the policy and compare successive versions. Shorter trials can use a subset. |
| Held out | 31217, 59141, 81563 | Compare the frozen challenger against the original script on every start. |
| Confirmation | 106261, 140279 | Repeat the frozen comparison on every start without further tuning. |

Report wins, draws and losses by side, and the share of available match points, counting a win as one and a draw as half. Each scenario has equal weight in the printed total. Report the game's own points and victory grades separately because their scales and the importance of geographic conditions differ. Keep the two fresh samples separate. Repeated seeds share an opening position and the opponent follows a fixed policy. These results test that matchup only.

## Validity and cost

- Replay each serialized order log in a new engine with neither bot present. Require equal logs, complete private states and terminal hashes. Keep a receipt for every game.
- A submitted illegal action, a failed replay or a game that stops short of a verdict fails the run. Count rejected candidate checks separately. The players can test proposed orders before submission.
- Record elapsed play and replay time separately. Exclude writing the receipts from both measurements. The [engine benchmark](../tools/benchmark.ts) holds the order log fixed to measure implementation speed. In this tournament a more active player may issue many more orders.
- Use [paired position tests](../tests/paired-positions.test.ts) to check that private changes leave matching opponent views and choices at selected decisions.

## Run a control pair

From the repository root use

```sh
node tools/tournament.ts --scenario brevity --seed 1979 --challenger scripted --opponent scripted --save coverage/control
```

The [runner](../tools/tournament.ts) prints one JSON line per game and one summary. Both sides follow the original script in this control. Expect identical logs, opposite scores and different timings. Use distinct output directories for different experiments. The two compressed logs can be opened with the normal replay command. Treat them as private until the match is over.

Repeat `--scenario` or `--seed` to combine development trials. Omit `--scenario` to play every start. The named samples use the fixed seeds above. Each receipt records host measurements after scoring, including objectives, the order mix and the number of on-map counters with strength and an explicit water or stores shortage at the end. It does not reconstruct earlier shortages from final stocks.

## Development runs

The first challenger, `maneuver`, changes marching orders only. It ranks the scenario's objectives, protects sole garrisons and searches the printed routes with extra cost near visible enemy counters. The host checks the resulting orders, including actual expenses, unknown hazards and interruptions. The original policy still makes every other choice.

It won all six Brevity games over the three development seeds. In the more demanding test of Graziani, Italian, Tobruk, Crusader, Last Chance and Long Retreat at seed 1979 it scored four wins, four draws and four losses. All 12 games replayed, totaling 36,207 orders. The result was level with the reference even though the challenger moved farther. In Crusader it occupied objectives but scored no points. In Long Retreat it brought a large formation to Mersa Matruh without enough usable supplies for the garrison. This motivated a separate supply policy.

The initial run stopped on a compulsory [probe charge](decisions/combat.md#a-probe-and-a-full-assault-from-the-same-hex). Both policies were rerun from setup after the engine correction. All 77 shared Brevity transcripts remained identical to the earlier comparison.

The `supply` policy adds discretionary deployment, cargo planning, resupply and small garrisons. It keeps a commander from sending a newly supplied garrison away while other soldiers occupy its post. With the same seed and six printed scenarios, it scored seven wins, two draws and three losses, or 8 of 12 match points. All 36,793 orders replayed. In Crusader the Axis went from a draw to a tactical win by keeping Bardia supplied. In Long Retreat it scored all 16 Axis occupation points under §63.92. Both games are sensitive to the initial setup. Neither result demonstrates success against an opponent who deliberately attacks those supply routes.
