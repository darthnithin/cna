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

The version tested next is frozen as `commander`. No selection or tuning uses the held-out or confirmation samples.
