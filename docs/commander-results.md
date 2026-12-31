# Commander against the original script

The [trial protocol](tournament.md) fixed the seeds and scoring before development. The same commander from revision `1382ea0` played both samples without further changes. Each pair swaps sides at one seed. The eight printed starts carry equal weight. Operation Brevity is a separate two-stage exercise.

The first table in each sample shows **wins–draws–losses** from the new commander’s perspective. A win earns one match point and a draw earns half. The original script earns the balance. CW means Commonwealth.

The score sheets give the outcome for the new commander, the grade of the victory, then the game’s own points in **Axis / Commonwealth** order where used. Some rules determine victory from geography, even with zero points. Different orders can consume different dice at the same seed.

Time is the sum of elapsed seconds across games on a shared machine. Replay measured one independent reconstruction per game. These figures quantify the cost of the trials. See the [fixed transcript benchmark](performance-current.md) for engine speed. Passes include phase confirmations. A declined proposal is an unsuccessful validation query before submission. No rejected proposal counts as a submitted order.

## Held out

[Full records](benchmarks/commander-holdout.jsonl) for seeds 31217, 59141, 81563.

| Scenario | As Axis | As CW | Combined | Match points | Share |
| --- | ---: | ---: | ---: | ---: | ---: |
| Graziani’s Offensive | 0–3–0 | 0–3–0 | 0–6–0 | 3 / 6 | 50.0% |
| The Italian Campaign | 3–0–0 | 3–0–0 | 6–0–0 | 6 / 6 | 100.0% |
| The Race for Tobruk | 0–0–3 | 3–0–0 | 3–0–3 | 3 / 6 | 50.0% |
| Operation Crusader | 3–0–0 | 3–0–0 | 6–0–0 | 6 / 6 | 100.0% |
| The Last Chance | 2–0–1 | 3–0–0 | 5–0–1 | 5 / 6 | 83.3% |
| The Long Retreat | 3–0–0 | 3–0–0 | 6–0–0 | 6 / 6 | 100.0% |
| The Campaign for North Africa | 3–0–0 | 0–0–3 | 3–0–3 | 3 / 6 | 50.0% |
| The Desert Fox Campaign | 3–0–0 | 0–0–3 | 3–0–3 | 3 / 6 | 50.0% |
| **Eight printed starts** | 17–3–4 | 15–3–6 | 32–6–10 | 35 / 48 | 72.9% |
| Brevity, separate | 3–0–0 | 3–0–0 | 6–0–0 | 6 / 6 | 100.0% |

### Work performed

| Starts | Games | Orders | Rolls | Illegal orders | Play | Replay |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Printed | 48 | 473,919 | 106,669 | 0 | 771.13 s | 322.78 s |
| Brevity | 6 | 408 | 323 | 0 | 0.07 s | 0.04 s |

| Starts | Player | Orders | Passes | Proposals checked | Proposals declined |
| --- | --- | ---: | ---: | ---: | ---: |
| Printed | Commander | 240,018 | 206,113 | 17,762 | 2,260 |
| Printed | Script | 233,901 | 205,951 | 17,319 | 8,194 |
| Brevity | Commander | 205 | 144 | 52 | 0 |
| Brevity | Script | 203 | 161 | 30 | 0 |

### Paired score sheets

| Scenario | Seed | Commander as Axis | Commander as CW |
| --- | ---: | --- | --- |
| Graziani’s Offensive | 31217 | Draw | Draw |
| Graziani’s Offensive | 59141 | Draw | Draw |
| Graziani’s Offensive | 81563 | Draw | Draw |
| The Italian Campaign | 31217 | Win · tactical · 110 / 0 | Win · tactical · 70 / 100 |
| The Italian Campaign | 59141 | Win · tactical · 110 / 0 | Win · tactical · 70 / 100 |
| The Italian Campaign | 81563 | Win · tactical · 90 / 0 | Win · tactical · 70 / 100 |
| The Race for Tobruk | 31217 | Loss · tactical | Win · smashing |
| The Race for Tobruk | 59141 | Loss · tactical | Win · smashing |
| The Race for Tobruk | 81563 | Loss · tactical | Win · smashing |
| Operation Crusader | 31217 | Win · tactical · 2 / 0 | Win · tactical · 0 / 1 |
| Operation Crusader | 59141 | Win · tactical · 2 / 0 | Win · tactical · 0 / 1 |
| Operation Crusader | 81563 | Win · tactical · 2 / 0 | Win · tactical · 0 / 2 |
| The Last Chance | 31217 | Loss · tactical · 243 / 286 | Win · tactical · 0 / 260 |
| The Last Chance | 59141 | Win · tactical · 243 / 97 | Win · tactical · 0 / 321 |
| The Last Chance | 81563 | Win · tactical · 242 / 225 | Win · tactical · 0 / 216 |
| The Long Retreat | 31217 | Win · strategic · 16 / 0 | Win · tactical · 0 / 0 |
| The Long Retreat | 59141 | Win · strategic · 16 / 0 | Win · tactical · 0 / 0 |
| The Long Retreat | 81563 | Win · strategic · 16 / 0 | Win · tactical · 0 / 0 |
| The Campaign for North Africa | 31217 | Win · smashing · 2,768 / 958 | Loss · smashing · 2,568 / 1,009 |
| The Campaign for North Africa | 59141 | Win · smashing · 2,768 / 958 | Loss · smashing · 2,568 / 1,017.5 |
| The Campaign for North Africa | 81563 | Win · smashing · 2,768 / 958 | Loss · smashing · 2,568 / 1,010 |
| The Desert Fox Campaign | 31217 | Win · smashing · 2,401 / 878 | Loss · smashing · 2,401 / 902.5 |
| The Desert Fox Campaign | 59141 | Win · smashing · 2,401 / 878 | Loss · smashing · 2,401 / 911.5 |
| The Desert Fox Campaign | 81563 | Win · smashing · 2,401 / 878 | Loss · smashing · 2,401 / 911.5 |
| Operation Brevity | 31217 | Win · victory · 4 / 0 | Win · tactical · 1 / 3 |
| Operation Brevity | 59141 | Win · victory · 4 / 0 | Win · marginal · 2 / 2 |
| Operation Brevity | 81563 | Win · victory · 4 / 0 | Win · marginal · 2 / 2 |

## Confirmation

[Full records](benchmarks/commander-confirmation.jsonl) for seeds 106261, 140279.

| Scenario | As Axis | As CW | Combined | Match points | Share |
| --- | ---: | ---: | ---: | ---: | ---: |
| Graziani’s Offensive | 1–1–0 | 0–2–0 | 1–3–0 | 2.5 / 4 | 62.5% |
| The Italian Campaign | 2–0–0 | 2–0–0 | 4–0–0 | 4 / 4 | 100.0% |
| The Race for Tobruk | 0–0–2 | 2–0–0 | 2–0–2 | 2 / 4 | 50.0% |
| Operation Crusader | 2–0–0 | 2–0–0 | 4–0–0 | 4 / 4 | 100.0% |
| The Last Chance | 1–0–1 | 2–0–0 | 3–0–1 | 3 / 4 | 75.0% |
| The Long Retreat | 2–0–0 | 2–0–0 | 4–0–0 | 4 / 4 | 100.0% |
| The Campaign for North Africa | 2–0–0 | 0–0–2 | 2–0–2 | 2 / 4 | 50.0% |
| The Desert Fox Campaign | 2–0–0 | 0–0–2 | 2–0–2 | 2 / 4 | 50.0% |
| **Eight printed starts** | 12–1–3 | 10–2–4 | 22–3–7 | 23.5 / 32 | 73.4% |
| Brevity, separate | 2–0–0 | 2–0–0 | 4–0–0 | 4 / 4 | 100.0% |

### Work performed

| Starts | Games | Orders | Rolls | Illegal orders | Play | Replay |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Printed | 32 | 315,543 | 63,837 | 0 | 544.35 s | 229.66 s |
| Brevity | 4 | 266 | 206 | 0 | 0.06 s | 0.04 s |

| Starts | Player | Orders | Passes | Proposals checked | Proposals declined |
| --- | --- | ---: | ---: | ---: | ---: |
| Printed | Commander | 160,628 | 137,374 | 11,793 | 1,613 |
| Printed | Script | 154,915 | 137,238 | 10,004 | 4,058 |
| Brevity | Commander | 135 | 96 | 34 | 0 |
| Brevity | Script | 131 | 103 | 20 | 0 |

### Paired score sheets

| Scenario | Seed | Commander as Axis | Commander as CW |
| --- | ---: | --- | --- |
| Graziani’s Offensive | 106261 | Win · tactical | Draw |
| Graziani’s Offensive | 140279 | Draw | Draw |
| The Italian Campaign | 106261 | Win · tactical · 90 / 0 | Win · tactical · 70 / 100 |
| The Italian Campaign | 140279 | Win · tactical · 90 / 0 | Win · tactical · 70 / 100 |
| The Race for Tobruk | 106261 | Loss · tactical | Win · smashing |
| The Race for Tobruk | 140279 | Loss · tactical | Win · smashing |
| Operation Crusader | 106261 | Win · tactical · 2 / 0 | Win · tactical · 0 / 1 |
| Operation Crusader | 140279 | Win · tactical · 2 / 0 | Win · tactical · 0 / 2 |
| The Last Chance | 106261 | Win · tactical · 244 / 227 | Win · tactical · 0 / 211 |
| The Last Chance | 140279 | Loss · tactical · 242 / 304 | Win · tactical · 0 / 218 |
| The Long Retreat | 106261 | Win · strategic · 16 / 0 | Win · tactical · 0 / 0 |
| The Long Retreat | 140279 | Win · strategic · 16 / 0 | Win · tactical · 0 / 0 |
| The Campaign for North Africa | 106261 | Win · smashing · 2,768 / 958 | Loss · smashing · 2,568 / 1,005.5 |
| The Campaign for North Africa | 140279 | Win · smashing · 2,768 / 958 | Loss · smashing · 2,568 / 1,010 |
| The Desert Fox Campaign | 106261 | Win · smashing · 2,401 / 878 | Loss · smashing · 2,401 / 911.5 |
| The Desert Fox Campaign | 140279 | Win · smashing · 2,401 / 878 | Loss · smashing · 2,401 / 909.5 |
| Operation Brevity | 106261 | Win · victory · 4 / 0 | Win · tactical · 1 / 3 |
| Operation Brevity | 140279 | Win · victory · 4 / 0 | Win · marginal · 2 / 2 |
