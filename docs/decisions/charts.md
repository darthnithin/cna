# Land combat tables

[The chart functions](../../src/charts.ts) read two dice in physical order, large die first. For example, `[3, 4]` produces the sequential reading 34 and the sum 7. The player rolls once for each side in close assault. Only a capture result calls for another die. A positive shift moves right and a negative shift moves left.

```ts
import { actual, assault, rawLoss, prisoners } from './src/charts.ts'

const result = assault(actual(63) - 3, [3, 2], [2, 1], 1)
// +4 column. The attacker loses 5%. The defender loses 15%, checks
// for prisoners and must retreat one hex or accept another 10% loss.
const lost = rawLoss(70, result.defender, result.overrun) // 10 raw points if retreating
const taken = prisoners(lost, 4) // 5 of those 10 points
```

## Evidence and rulings

I checked the supplied EPUB’s addenda (044–045) and the [September 1979 corrections](https://www.spigames.net/db_pages/ERR_CampaignforNorthAfrica.pdf) before resolving inconsistencies. EPUB 017–027 contains the procedure and examples. The tables on 095–099 have missing columns and scrambled rows in the OCR. I checked the cells against the [printed chart booklet, pages 1–5](https://www.spigames.net/PDFv10/CNA_ChartsBothPlayers.pdf) and the [RulesPal transcription](https://www.rulespal.com/campaign-for-north-africa/rulebook). The two gap rulings below remain judgment calls. Neither appears in the corrections I found.

| Rule | Decision |
| --- | --- |
| §§11.32–34 | Use rating times participating strength, total raw points, then divide by ten and round halves up. The errata correct the multiplication sign. Anti-aircraft fire uses its own scale. The small-force exception in §15.28 belongs to the assault calculation. |
| §§12.34, 12.44, 12.46 | Apply the best single defensive terrain shift. A shift below the first column cancels the barrage. The separate truck roll ignores terrain under the EPUB addendum. Infer pinning from the class and casualty result at battalion level. The printed chart gives a different pin range from the example after §15.96, so use the chart. |
| §§14.35, 14.6 | A positive raw total below five can still fire on the zero column. A terrain shift can also reduce a stronger attack to that column. Zero raw fire gives no attack. The phasing side moves up one **row**, which spans two sequential rolls. The first row stays in place. |
| §§12.6, 14.6, 15.27 | Find the printed band first and then shift columns. Extra strength beyond the end band does not cancel adverse shifts. Clamp to the nearest end column after shifting, except for the barrage minimum. Use the value nearest zero to identify a multi-value assault band in the result. |
| §§15.4, 15.53 | Use one actual point of penalty per started group of three unsupported tanks, at most four. This matches the corrected four-tank example. The corrected organization table puts the two brigade sizes on equal terms against each other. |
| §§15.73–74, 15.79 | Read percentages using each side’s sequential result. Add the same two dice to test capture and either engagement or retreat. A retreat result cancels engagement. Crossing into the +11 band after shifts triggers an overrun. |
| §15.79, defender +4 | The errata put 34–45 in the 10% band, removing the overlap with the 15% band. |
| §15.79, defender +2 | The printed 10% band ends at 33 and the 5% band starts at 41. Assign the **missing 34, 35 and 36 to 10%**. This keeps the next printed start and puts the threshold between the +1 and +3 columns. |
| §15.79, attacker −2 | Treat the printed upper bound 18 as 16. Neither 17 nor 18 is a possible sequential roll, and 21 begins the next band. |
| §§15.73d, 15.83–89 | Count prisoners in raw assault points, round up, then allocate against the losses. The table and §15.73d give 50% on a 4, overriding the extended example’s 33%. A 3 gives the printed 33%. |
| §17.4, cohesion −4 | The −2 band ends at 55 and −3 starts at 61. Assign the **missing 56 to −2**, preserving the start of the next band. |
| §§17.23–28 | Check surrender before applying Rommel’s bonus. A base morale of +1 or better can replace surrender with a −4 modifier unless cohesion is −11 or worse or the opponent has triple strength. Apply the −3 to +3 cap before the command bonus, allowing a final +4 under the errata. |

[Regression tests](../../tests/charts.test.ts) exercise all 36 dice pairs per column, all 23,328 combinations of two players’ rolls over 18 assault bands, the corrected bounds, the gap rulings and the worked examples. The tests compare outcome totals across whole columns as well as individual cases.
