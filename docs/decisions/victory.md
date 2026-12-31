# Victory adjudication

[The scorer](../../src/victory.ts) takes the scenario ID and facts agreed by the players at the table. The referee checks the map, unit classes, local supplies, routes and production sheets. The scorer validates the shape of those facts, evaluates objectives, totals points and returns a winner, level and rule number. Campaign automatic victories under §§64.71–72 take precedence during play.

Use `exampleFacts(scenario)` for a fresh editable form or `factsSchema(scenario)` for its Zod schema. In `control`, use `"axis"` or `"cw"` only if the location qualifies under the applicable rule. A missing key or `null` means neither side qualifies. The example forms show every accepted location key. Entering the untouched example can award a win by default under §§61.8 and 63.92.

```ts
import { score } from './src/victory.ts'

score('crusader', { control: { tobruk: 'axis', bardia: 'cw', sollum: 'cw' } })
// { winner: 'axis', level: 'tactical', rule: '62.8', points: { axis: 6, cw: 5 } }

score('fox', {
  control: { tobruk: 'axis', derna: 'cw', benghazi: 'cw' },
  unusedReplacements: { axis: 10, cw: 17 },
  withdrawals: [{
    unit: '1 RTR', kind: 'armor', city: 'cairo', toe: 6, maxToe: 8,
    out: { turn: 40, stage: 2 }, returned: { turn: 46, stage: 2 },
  }],
})
// { winner: 'axis', level: 'marginal', rule: '64.76', points: { axis: 210, cw: 168 } }
```

## What counts

| Scenario | Facts and judgment |
| --- | --- |
| Graziani’s Offensive, §60.81 | Use combat units in supply. Axis occupation of any hex in Alexandria or Cairo needs a convoy route from map D. Other Axis objectives trace to Tobruk. Commonwealth objectives trace to Alexandria or Cairo. Halfaya here means C3922. Check each side’s highest qualifying level independently. The rules give no tie-break, so equal levels or neither side qualifying yield a draw. |
| Italian Campaign, §60.82 | Count combat units with a non-parenthesized close assault rating and a one-turn route to a dump or city linked to the appropriate capital, Tripoli or Cairo. Set `axisHasSupply` to false only when **no** Italian combat unit on the map can trace supply. That produces a Commonwealth strategic win. Otherwise compare the geographic scores. |
| Race for Tobruk, §61.8 | Axis possession of Tobruk wins. Bardia increases that win to decisive. To earn a strategic Axis or smashing Commonwealth result, the side must hold all three named cities plus two or more distinct Egyptian cities or villages in `egyptianTowns`. The fallback clause assigns the win to the Commonwealth even if Tobruk has no qualifying holder. |
| Operation Crusader, §62.8 | A combat unit needs a month of supplies and a week of ammunition. Award Halfaya Pass only for both hexes. Compare the point difference. The suggested loss comparison is optional and excluded from the official result. |
| Last Chance, §63.91 | Set `axisBrigadeInAlexandria` if a brigade-equivalent or larger occupies any Alexandria hex. This wins regardless of supply. Otherwise compare `axisToeOnE` with `cwToeOnD` after subtracting `cwSpecialToeOnD`, the Layforce and SAS strength included in that total. |
| Long Retreat, §63.92 | All occupying combat units must have a week of stores, ammunition for two firings of all weapons and fuel for 20 capability points. Only Axis locations score. Zero Axis points gives the Commonwealth victory. |
| Both campaigns, §§64.73–76 | At least one combat unit of one TOE point or more must have a week of water and stores, fuel for 20 capability points and ammunition for three firings. Supply `unusedReplacements` from each side’s remaining allowance, excluding trucks, aircraft and Commonwealth infantry. For `fox`, first apply the pool changes in §§64.53–54. Each eligible unused point adds one victory point. |

For point comparisons with no stated tie-break, equal totals yield a draw. In the campaign, two nonpositive scores draw. If a return penalty makes the Commonwealth score negative, zero Axis points cannot establish a winning ratio. Keep the penalty in the report. A positive score against zero or less earns the highest ratio level. This handles return penalties without division by zero or a negative ratio.

## Voluntary withdrawals

Under §§20.9 and 64.75, list one record per voluntary absence of an eligible Commonwealth combat battalion or equivalent. Exclude companies, anti-aircraft units and scheduled withdrawals. Use the same unit ID on every absence. The scorer checks the allowed kinds (`infantry`, `armor`, `artillery`, `anti-tank`), origin at the start of the stage (`alexandria` or `cairo`), strength of at least 75%, scenario dates and six months between a return and the next departure.

`out` is the first stage away and `returned` is the first stage back. Use `null` if still away at the end. Count a week for every three complete stages within one absence, discarding incomplete weeks. Use the game’s four-week months for a 72-stage waiting period. Apply the three-point cap across all absences of a given unit, then subtract two for each return. The rule states a per-unit limit and gives no reset on return.

## Source checks

I checked the supplied EPUB addenda (pages 044–045) and the [September 1979 SPI errata](https://www.spigames.net/db_pages/ERR_CampaignforNorthAfrica.pdf) first. Their scenario corrections address setup and force records. The victory rules remain unchanged.

- The EPUB’s references in §§60.22–23 point to §60.7, which covers construction. The matching victory headings are §§60.81–82 on EPUB page 078. The [RulesPal transcription](https://www.rulespal.com/campaign-for-north-africa/rulebook) also resolves the Italian and Commonwealth column order.
- The Bardia value for Commonwealth control in §62.8 (EPUB 083) and the location weights in §63.92 (EPUB 087) are damaged. [RulesPal](https://www.rulespal.com/campaign-for-north-africa/rulebook) and [a second scan transcription](https://www.scribd.com/document/418512277/SPI-the-Campaign-for-North-Africa) agree on three for Bardia and on all seven Long Retreat values.
- In §64.73 (EPUB 087), read the stray dash before Sollum’s Commonwealth value as a separator. In §§64.75–76 (EPUB 088), use half a point per week and inclusive upper ratios of 1½ and 2½ for marginal and decisive wins. [RulesPal](https://www.rulespal.com/campaign-for-north-africa/rulebook) preserves these values. A literal four points per week in the OCR would exceed the three-point cap immediately.
