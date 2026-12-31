# Testing a commander

This protocol was fixed before tuning the challenger. The reference is the [original scripted bot](../src/bots.ts). Keep the reference available even when the challenger improves. Each bot receives only its own [player port](playing.md), including public geography, its own ledger choices, validation and candidate moves. A match gets two fresh bot instances. Neither player receives the seed, log, host state or score calculation. Scenario goals and rules are public.

## Results against the original script

The final [commander](../src/strategy/index.ts) earned just under three quarters of the available points on both reserved samples. The [paired score sheets](commander-results.md) give the game points, victory grade and separate records as Axis and Commonwealth.

| Eight printed starts | Wins | Draws | Losses | Commander points | Script points |
| --- | ---: | ---: | ---: | ---: | ---: |
| Held out | 32 | 6 | 10 | 35 of 48 (72.9%) | 13 of 48 (27.1%) |
| Confirmation | 22 | 3 | 7 | 23.5 of 32 (73.4%) | 8.5 of 32 (26.6%) |

The commander won on **both sides at every reserved seed** in The Italian Campaign, Operation Crusader and The Long Retreat. In The Last Chance it won every Commonwealth game but lost as the Axis on seeds 31217 and 140279. The [western supply expedition](viewer.md#see-how-a-supply-route-changes-the-result) illustrates one way to change the result. In all five Italian Campaign games as the Commonwealth the commander built two dumps and scored 100 to the script's 70.

The policy still has clear weaknesses. In The Race for Tobruk the Commonwealth always won. In both long campaigns the Axis always won. Changing the commander could change the score without reversing the outcome. Graziani's Offensive produced nine draws in ten games. These are repeated starts against a fixed opponent. They give no estimate of strength against a human or an adaptive strategy. The new policy specializes in the printed objectives, routes and starting forces.

The separate Brevity exercise gave six wins in the held-out sample and four in confirmation. All 90 games completed and replayed, with 790,136 accepted orders, 171,035 rolls and zero illegal submissions. The engine declined 3,873 of 29,641 proposed orders checked by the commander and 12,252 of 27,373 checked by the script. Each bot could change its mind before submitting. Most orders were passes, including phase confirmations. In the 48 held-out printed games, 33,905 commander orders and 27,950 script orders were other actions.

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

The `field` policy estimates the ammunition a firing plan can draw, combines batteries, commits several units to one assault and tries to occupy evacuated objectives. The first version lost an objective on Brevity. It committed both the 2nd Royal Tank Regiment and 11th Hussars in the first stage. Neither followed the earlier route into C4020 in the second stage. Keep the simpler maneuver policy in that two-stage game.

In The Last Chance, a long march around the defended part of the D/E boundary repeatedly stalled. Instead, the Axis can stage the independent counters allowed by §63.41 near open crossings, with water from Map D dumps and accompanying trucks. Leave the divisions in contact on the road. The exercise uses the published §63.91 count and [R-183](decisions/victory.md), including eligible gun units. It is a scenario-specific tactic. An opponent that contests the open approaches could blunt it.

The first crossings without water got only three points over the boundary on seed 1979. Using dumps without an effective screen scored 180, 182 and 180 over the three development seeds, all losses. Moving the remaining supplies by truck and holding the front scored 244–70, 245–61 and 245–295. The new policy also won all three Commonwealth games. Across the same six printed starts at 1979, `field` earned 9 of 12 points with eight wins, two draws and two losses, plus two wins in Brevity. All 37,074 orders and 20,885 rolls in the printed pairs replayed. The host rejected 608 tentative checks by the challenger and zero submitted orders.

The longer test of `supply` against the script on both sides of Campaign and Desert Fox at 1979 finished 2–0–2. All four outcomes were smashing Axis victories. The score stayed at 2,568–958 in Campaign and 2,401–878 in Desert Fox. The substantial value of unused replacements under §§64.74–76 means that a few more occupation points alone cannot overcome the disadvantage.

### Keeping a post supplied

In Campaign at seed 1979, holding Tobruk with an empty column lost its 200 occupation points at final inspection. The `commander` now sends water and stores to first-line trucks during distribution. The Axis ordered 116 loads and 135 water draws. It kept Tobruk supplied through the last scoring check and won 2,768–958 against the script. The same change in Desert Fox left the 2,401–878 result unchanged on either side.

As Commonwealth commander, the next version also released 21 battalions for other fronts under §64.75 and [R-109](decisions/victory.md). It looks for independent battalions in rear areas, keeps a guard and abandons the plan if enemy formations approach. The Commonwealth score rose to 1,015½ against 2,568, still a loss. The first full campaign with this policy on **both** sides finished 2,768–1,021. All 35,338 submitted orders were legal. They and the 4,323 die rolls reproduced the entire private state in a fresh match.

In Graziani the new policy concentrates on objectives that can give a tactical win. It avoids approaches up an escarpment and tries to keep forces in position for the assault. The three training pairs produced one win and five draws. Tests with the same seeds gave similar results on alternate approaches, so these games provide little evidence for a preferred route.

### Long marches

In [The Italian Campaign](../src/strategy/expedition.ts), attacking Tobruk directly cost the Commonwealth the 1979 game by 70–10. Two western villages, Agedabia and Mersa Brega, are worth 50 each. Reaching them requires transport and a viable supply line. The first fast column lost 1,633 carried fuel points in one breakdown phase. Shorter legs lowered the risk. The new commander estimates the wear on each crossing, tries to keep the stage under 20 breakdown points and checks the actual orders with the engine. It keeps clear of the visible enemy and constructs a dump at each objective. The rules still check both supply paths when scoring.

A first successful column narrowed the loss to 70–50. Using the 1st King's Royal Rifle Corps alongside the French Motor Marine Company won one of three development games. With the 2nd Rifle Brigade leading instead, the Commonwealth won 100–70 on all three development seeds. The same commander won all three return games as the Axis. Both plans use the starting force lists and allotments available to the player. The air convoy starts at an air facility under [§59.43](decisions/stock.md#moving-an-airfield-convoy-after-play-begins). R-096 and R-100 address the [Marine Company's deployment](decisions/arrivals.md).

The Race for Tobruk opens with the nearest Axis division 72 hexes from the objective. The earlier 60-hex search excluded it. The commander now plans farther ahead, adds truck columns to the 5th Light and Ariete divisions and detaches engineers near the perimeter under §§10.29 and 23.11. On 1979 the two formations reached C4806 and made six assaults. The Commonwealth held the city. This tactic demonstrated an ability to reach and fight for the objective. It has yet to show a win there as the Axis.

## Repeating the evaluation

Revision `1382ea0` froze `commander` before either reserved sample was run. Both samples used exactly that policy. Neither sample was used for selection or further tuning. The [result tables](commander-results.md) give the score, grade and seed for each pair. The tables distinguish wins from the Axis or Commonwealth's game points.

To run the experiment from scratch, create a fresh output directory and run the following commands from the project root. Each sample includes long campaigns, each played once and replayed once per leg.

```sh
mkdir -p coverage/trials
node tools/tournament.ts --challenger commander --sample holdout --save coverage/trials/holdout > coverage/trials/commander-holdout.jsonl
node tools/tournament.ts --challenger commander --sample confirmation --save coverage/trials/confirmation > coverage/trials/commander-confirmation.jsonl
npm run verify:tournament -- --receipts coverage/trials --logs coverage/trials
npm run verify:tournament -- --logs coverage/trials --replay
```

The first verification checks the new records against the new logs. The second compares the logs against the published records and reconstructs the terminal states, ignoring machine-dependent timings. For one sample, add `--sample holdout` or `--sample confirmation`. To check the published tables offline without replay files, use `node tools/report-tournament.ts`.

The [verifier](../tools/verify-tournament.ts) rejects a missing side, repeated seed within a side and scenario, incorrect score, altered log or mismatched receipt. During play the [runner](../tools/tournament.ts) compares each entire private state with a fresh reconstruction. The independent replay check recomputes the ordered rolls, end position and scored facts with both players absent. A failed game stops the run.

For a closer look, take any completed game from the output directory and build an [interactive replay](viewer.md).

```sh
node dist/cna.mjs viewer --log coverage/trials/holdout/italian-31217-commander-scripted-cw.json.gz --out trial.html
```
