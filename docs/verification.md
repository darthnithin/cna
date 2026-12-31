# Standalone verification

Seed 1979, historical opening initiative, normal pilot rules. Each row represents a separate match from the printed opening to a scored terminal state. [Machine-readable receipts](verification.json) include full SHA-256 digests and order counts. The [source audits](../DECISIONS.md) check the readings behind these procedures. A deterministic replay alone cannot establish that a rule interpretation is correct.

## Two scripted commanders

The players used the same [player ports](playing.md) available to other bots. The host generated all map facts and dice. Each of the eight full-mode games was serialized and replayed without calling either player. The check requires deep equality of the complete private state, including both armies, supplies, aircraft, random stream, score and every receipt.

| Start | Stages | Orders | Dice | Outcome | Axis / CW points | Scoring |
| --- | ---: | ---: | ---: | --- | ---: | --- |
| Graziani’s Offensive | 18 | 1,972 | 670 | Draw | — | §60.81 |
| The Italian Campaign | 60 | 6,393 | 2,675 | Axis tactical | 70 / 0 | §60.82 |
| The Race for Tobruk | 37 | 3,842 | 484 | CW tactical | — | §61.8 |
| Operation Crusader | 23 | 2,494 | 686 | Draw | 0 / 0 | §62.8 |
| The Last Chance | 3 | 368 | 1,671 | CW tactical | 0 / 278 | §63.91 |
| The Long Retreat | 28 | 3,143 | 7,432 | CW tactical | 0 / 0 | §63.92 |
| The Campaign for North Africa | 333 | 33,856 | 12,060 | Axis smashing | 2,568 / 958 | §64.76 |
| The Desert Fox Campaign | 256 | 25,840 | 2,228 | Axis smashing | 2,401 / 878 | §64.76 |

These 758 stages used 77,908 orders and 27,906 die rolls. Order counts include phase confirmations. The scenario rules determine victory. In particular, zero point counters can coexist with a geographic victory. The scripts leave many discretionary choices at their defaults. Bot strength is evaluated separately.

The [short example](../examples/last-chance.json) and [333-stage campaign](../examples/campaign.json.gz) were also replayed through the portable CLI outside the checkout. Both matched the source engine byte for byte when the entire final state was written to JSON. As a second-seed check, the two commanders played The Last Chance in all four modes with seed 1942. The saved and replayed state files matched byte for byte in all four cases.

## Mandatory procedures

The default policy takes the pass option whenever a decision is required. This exercises mandatory rules, clocks, receipts and scoring through all 3,032 stages across 32 games. Each entry below is the number of accepted orders. Each game passed a separate public replay and deep private-state comparison.

| Start | Land | Air | Logistics | Full |
| --- | ---: | ---: | ---: | ---: |
| Graziani’s Offensive | 982 | 1,458 | 1,324 | 1,774 |
| The Italian Campaign | 3,272 | 4,860 | 4,188 | 5,913 |
| The Race for Tobruk | 1,584 | 2,460 | 2,489 | 3,630 |
| Operation Crusader | 1,100 | 1,817 | 1,645 | 2,270 |
| The Last Chance | 210 | 270 | 250 | 319 |
| The Long Retreat | 1,652 | 2,364 | 2,088 | 2,799 |
| The Campaign for North Africa | 18,151 | 26,973 | 22,348 | 32,735 |
| The Desert Fox Campaign | 10,960 | 17,270 | 17,213 | 25,148 |

## Repeat the checks

Use Node.js 24 or later. The short example is included in the standard suite. The full campaign, replay and matrix commands take longer. The `--check` option compares each rerun with its published receipt. If a rule or data correction changes an outcome, investigate the first difference before updating these receipts.

```sh
npm ci
CNA_AUDIT_VIEWS=1 npm run verify
npm run verify:example -- --log examples/campaign.json.gz
npm run verify:scenarios -- --check
for scenario in graziani italian tobruk crusader last-chance long-retreat campaign fox
do
  npm run verify:bots -- --scenario "$scenario" --mode full --seed 1979 --check
done
```
