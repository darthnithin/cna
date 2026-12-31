# Standalone verification

Seed 1979, historical opening initiative, normal pilot rules. Each row represents a separate match from the printed opening to a scored terminal state. [Machine-readable receipts](verification.json) include full SHA-256 digests and order counts. The [source audits](../DECISIONS.md) check the readings behind these procedures. A deterministic replay alone cannot establish that a rule interpretation is correct.

## Two scripted commanders

The players used the same [player ports](playing.md) available to other bots. The host generated all map facts and dice. Each of the eight full-mode games was serialized and replayed without calling either player. The check requires deep equality of the complete private state, including both armies, supplies, aircraft, random stream, score and every receipt.

| Start | Stages | Orders | Dice | Outcome | Axis / CW points | Scoring |
| --- | ---: | ---: | ---: | --- | ---: | --- |
| Graziani’s Offensive | 18 | 1,984 | 676 | Draw | — | §60.81 |
| The Italian Campaign | 60 | 6,371 | 2,166 | Axis tactical | 70 / 0 | §60.82 |
| The Race for Tobruk | 37 | 3,842 | 484 | CW tactical | — | §61.8 |
| Operation Crusader | 23 | 2,506 | 861 | Draw | 0 / 0 | §62.8 |
| The Last Chance | 3 | 368 | 1,605 | CW tactical | 0 / 257 | §63.91 |
| The Long Retreat | 28 | 3,157 | 7,163 | CW tactical | 0 / 0 | §63.92 |
| The Campaign for North Africa | 333 | 33,839 | 7,893 | Axis smashing | 2,568 / 958 | §64.76 |
| The Desert Fox Campaign | 256 | 25,840 | 2,228 | Axis smashing | 2,401 / 878 | §64.76 |

These 758 stages used 77,907 orders and 23,076 die rolls. Order counts include phase confirmations. The scenario rules determine victory. In particular, zero point counters can coexist with a geographic victory. The scripts leave many discretionary choices at their defaults. Bot strength is evaluated separately.

The [short example](../examples/last-chance.json) and [333-stage campaign](../examples/campaign.json.gz) were also replayed through the portable CLI outside the checkout. Both matched the source engine byte for byte when the entire final state was written to JSON. As a second-seed check, the two commanders played The Last Chance in all four modes with seed 1942. The saved and replayed state files matched byte for byte in all four cases.

## Alternative commanders

Two additional recordings use the [new commander](tournament.md) at development seed 1979. In both cases the built CLI generated the same compressed log from a fresh start. The source and an isolated copy of the portable CLI replayed that log to byte-identical private state. The [viewer checks](viewer.md#verify-a-build) also read back every decision and die roll from the HTML and visited the stated number of distinct positions.

| Recording | Axis / CW | Orders | Dice | Axis / CW points | Positions checked in viewer |
| --- | --- | ---: | ---: | ---: | ---: |
| [The Italian Campaign](../examples/western-desert.json.gz) | scripted / commander | 6,301 | 2,481 | 70 / 100 | 152 |
| [The full campaign](../examples/commanders.json.gz) | commander / commander | 35,338 | 4,323 | 2,768 / 1,021 | 440 |

To reproduce these examples after `npm run build`, run

```sh
node dist/cna.mjs play --scenario italian --seed 1979 --cw commander --log italian.json.gz
node dist/cna.mjs play --scenario campaign --seed 1979 --axis commander --cw commander --log both.json.gz
cmp italian.json.gz examples/western-desert.json.gz
cmp both.json.gz examples/commanders.json.gz
npm run verify:example -- --log examples/western-desert.json.gz
npm run verify:example -- --log examples/commanders.json.gz
```

The [external player tests](../tests/agents.test.ts) deliver the 368 orders of The Last Chance through two independent processes with separate input and output. They also exercise rejection, timeout, disconnection and resumption. Running two copies of the [minimal external example](../examples/agent.mjs) at the same seed produces a separate 334-order game with six moves, 1,368 rolls and a Commonwealth tactical victory, 164 to 0.

## Live spectators

The packaged CLI played the 333-stage scripted campaign with `--watch --watch-ms 0`. One spectator received the entire stream while a second joined in Chrome, paused, rewound to setup, switched perspectives and rejoined late in the game. The first spectator reconstructed the same board history, orders, rolls, score and final digest as the published offline recording. The compressed log matched [the original](../examples/campaign.json.gz) byte for byte.

The [timeline tests](../tests/live.test.ts) compare all 369 positions in The Last Chance with the offline viewer. The [host tests](../tests/watch.test.ts) check independent readers, reconnects, JSON sessions, external agents, interrupted play and resumption.

## Mandatory procedures

The default policy takes the pass option whenever a decision is required. This exercises mandatory rules, clocks, receipts and scoring through all 3,032 stages across 32 games. Each entry below is the number of accepted orders. Each game passed a separate public replay and deep private-state comparison.

| Start | Land | Air | Logistics | Full |
| --- | ---: | ---: | ---: | ---: |
| Graziani’s Offensive | 982 | 1,458 | 1,324 | 1,774 |
| The Italian Campaign | 3,272 | 4,860 | 4,188 | 5,913 |
| The Race for Tobruk | 1,584 | 2,460 | 2,489 | 3,630 |
| Operation Crusader | 1,103 | 1,728 | 1,651 | 2,271 |
| The Last Chance | 208 | 272 | 253 | 318 |
| The Long Retreat | 1,651 | 2,349 | 2,084 | 2,800 |
| The Campaign for North Africa | 18,151 | 26,973 | 22,348 | 32,735 |
| The Desert Fox Campaign | 10,960 | 17,270 | 17,213 | 25,148 |

## Optional opening initiative

Each of the three eligible starts was also played in full mode with a contested opening. The seeds below give the other side the first declaration. Each played to the printed ending, then passed a separate replay with identical private state. In both El Alamein scenarios, the Commonwealth declared first for all three stages of GT 102. Crusader returned to a new contest each stage. The [reference results](verification.json) store these runs separately from the historical openings.

| Start | Seed | First declaration | Orders | Dice | Outcome |
| --- | ---: | --- | ---: | ---: | --- |
| Operation Crusader | 1942 | Axis | 2,504 | 1,170 | Draw |
| The Last Chance | 1942 | CW | 371 | 1,548 | CW tactical |
| The Long Retreat | 1944 | CW | 3,158 | 5,085 | CW tactical |

## Second complete campaign

Seed 1942 in `air` mode uses abstract supply, detailed air operations and the optional §40.18 earned-aces rule. The commanders reached the end of 111.3 after 333 stages, 29,383 orders and 22,807 rolls. Both play and replay gave an Axis victory, 2,933–978 under §64.76, with identical private state. Several settings changed from the main campaign, so the difference in score cannot be attributed to the ace rule. The [air combat tests](../tests/aircombat.test.ts) separately exercise earned status.

## Retesting the faster engine

I compared the games recorded immediately before the performance merge (9c5c994) with the integrated engine. The 12 active games reproduced their original compressed logs byte for byte, including 113,323 accepted orders. All 32 default runs matched their pinned receipts. The [Brevity comparison](brevity-comparison.md) also reproduced all 77 two-engine transcripts. The source and packaged CLI each reproduced the 333-stage campaign’s serialized private state. The terminal digest is `850775875731985c47e28a2ad175b1819e02d917aae16c293c19e4c3bf1f44e4`.

The first integration test caught a §63.41 setup failure. Exchanging companies of the 300th Oasis Battalion edited an indexed roster directly. [The exchange](../src/play/deployment.ts) now detaches the unit table and the attachment list first. The [deployment test](../tests/deployment.test.ts) exercises repeated exchanges and checks the resulting replay. The scripted game logs alone would have missed this optional action.

## Repeat the checks

Use Node.js 24 or later. The short example is included in the standard suite. The full campaign, replay and matrix commands take longer. The `--check` option compares each rerun with its published receipt. If a rule or data correction changes an outcome, investigate the first difference before updating these receipts.

```sh
npm ci
CNA_AUDIT_VIEWS=1 npm run verify
npm run verify:example -- --log examples/campaign.json.gz
npm run verify:scenarios -- --check
npm run verify:bots -- --scenario crusader --opening-roll --seed 1942 --check
npm run verify:bots -- --scenario last-chance --opening-roll --seed 1942 --check
npm run verify:bots -- --scenario long-retreat --opening-roll --seed 1944 --check
npm run verify:bots -- --scenario campaign --mode air --seed 1942 --earned-aces --check
for scenario in graziani italian tobruk crusader last-chance long-retreat campaign fox
do
  npm run verify:bots -- --scenario "$scenario" --mode full --seed 1979 --check
done
```
