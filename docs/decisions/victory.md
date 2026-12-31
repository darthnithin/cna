# Victory decisions

[Board evaluation](../../src/world/victory.ts) derives the facts from the position, supply routes, stocks, replacement pools and withdrawal records. [Scoring](../../src/victory.ts) then determines the winner, level, rule number and any points. Players make no scoring choices. Automatic victories under §§64.71–72 take precedence during a campaign. See the [map and supply decisions](victory-map.md) for how the engine establishes each fact.

## Sources and precedence

The attached EPUB’s addenda (pages 044–045), [SPI’s September 1979 corrections](https://www.spigames.net/db_pages/ERR_CampaignforNorthAfrica.pdf) and the [errata index](../../data/errata/INDEX.md) contain no replacement victory table. E-034 changes the §60.45 starting fleet. E-035 fixes the reinforcement and compulsory withdrawal schedule. These affect the game state, with no direct victory points for compulsory withdrawals.

The R numbers below identify [community interpretations](https://github.com/memoriesadrift/cna/tree/7806771d14d85d92ab0642af46b005781e5dd864/rulings). We adopted them to resolve gaps in the printed rules. When SPI leaves a winning level unnamed, use tactical. Preserve named SPI levels such as marginal, substantive and smashing, even where the [scenario data](../../data/scenarios) maps those names to generic ranks. Equal point totals draw unless a scenario explicitly awards the Commonwealth a win at zero.

## Scenario decisions

| Rule | Decision |
| --- | --- |
| §60.81 · Graziani’s Offensive | Any Alexandria or Cairo hex can give the Axis a strategic win with a convoy route to map D. Other Axis objectives trace to Tobruk. Commonwealth objectives trace to Alexandria or Cairo. Halfaya here means C3922. Compare each side’s highest qualifying level. Equal levels, including no qualification, draw because the rules give no tie-break. |
| §60.82 · Italian Campaign | At the end, absence of an Italian combat unit with a route to Nofilia, the map connection to Tripoli, gives the Commonwealth a strategic win regardless of points (R-185). Otherwise the higher geographic score wins tactically. A holder needs a non-parenthesized close assault rating. In logistics play, allow one game-turn to a dump or city linked to Cairo or Tripoli. |
| §61.8 · Race for Tobruk | The first sentence and the decisive band require a win with Tobruk alone. Apply the [printed fallback](https://www.spigames.net/PDFv10/CNA_AirGameRules.pdf#page=35) when the Axis lacks Tobruk, including a vacant city (R-101). Tobruk alone wins tactically. Axis control of Bardia too wins decisively. Add Benghazi and two Egyptian towns for a strategic win. Commonwealth control of all three Libyan cities wins smashingly without the Egypt requirement. Supply plays no part. |
| §61.8 · Egyptian towns | Count complete villages and major cities in Egypt (R-187). Exclude oases, wells and features. All five Cairo hexes are required. Alexandria counts once if either of its two hexes is held. |
| §62.8 · Operation Crusader | In logistics play, a combat unit needs a month of supplies and a week of ammunition. Award Halfaya once for both C3922 and C3821. The [location index](https://www.spigames.net/PDFv10/CNA_AirGameRules.pdf#page=26) resolves the missing second hex in the data. Compare point differences. The suggested subjective loss adjustment is optional and excluded. |
| §63.91 · Last Chance | A brigade-equivalent or larger in either Alexandria hex gives the Axis a strategic victory regardless of supply. Otherwise compare Axis land TOE points on E with Commonwealth land TOE points on D, excluding Layforce and the SAS. Include HQ and gun strength. Loose broken-down points have no unit strength (R-183). A lead wins tactically. |
| §63.92 · Long Retreat | In logistics play, every occupying combat unit needs a week of stores, ammunition for two firings of all weapons and fuel for 20 capability points. Only Axis locations score. At zero the Commonwealth wins tactically (R-184). Axis bands are marginal at 1–3, substantive at 4–9 and strategic at 10 or more. |
| §§64.71–72 · Both campaigns | The Desert Fox campaign uses §64.7 (R-104). The Axis must keep all Alexandria and Cairo hexes for a complete calendar game-turn, stages 1 through 3, with qualifying supply lines of at most 90 truck movement points. The Commonwealth test starts in 35.1 and uses a separate 60-point limit (R-109). Both lines require a dump linked to Tobruk or Tripoli. Air and coastal vessels cannot prevent a Commonwealth automatic win. |
| §§64.73–76 · Campaign scoring | In logistics play, one combat unit of at least one TOE point needs a week of water and stores, fuel for 20 capability points and ammunition for three firings. Score each eligible unused replacement point, excluding trucks, aircraft and Commonwealth infantry. The Desert Fox start applies §§64.53–54 first. A positive score against zero or less wins smashingly. Two nonpositive scores draw, with return penalties retained in the totals (R-109). |

### Abstract supply

- R-110 and R-119 use a medium-truck route of any length for the §60.81 convoy test. Enemy combat units block it. A friendly combat unit can open a hex in an enemy zone of control. Supply counters and dummies do neither. A supply unit need not be nearby.
- Under §32, use the same route for Italian Campaign scoring, to Nofilia for Italy and any Cairo hex for the Commonwealth (R-185 and R-186). The one-turn limit and intermediate dump belong to the detailed logistics rules.
- In Crusader and Long Retreat, replace the stocks test with the ability to draw from a friendly supply unit within half the unit’s capability allowance under §32.16 (R-186). The campaigns likewise use accessible abstract supply for geographic points when the full logistics ledger is absent.

### Voluntary withdrawals

Under §§20.9 and 64.75, each voluntary absence belongs to a Commonwealth combat battalion or equivalent. The unit must begin the stage in Alexandria or Cairo at 75% strength or better. Infantry, armor, artillery and anti-tank units qualify. Companies, anti-aircraft units and scheduled absences are excluded.

Count each complete three-stage week away within one absence. Discard incomplete weeks. Every week earns ½ point. Cap the gross total for one unit at three points across the campaign (R-109), then subtract two per return. The first stage back ends the absence. Six game months, or 72 stages, must pass before another withdrawal of that unit.

## OCR corrections

- §§60.22–23 point to the construction case. The [matching headings and point columns](https://www.spigames.net/PDFv10/CNA_AirGameRules.pdf#page=32) are §§60.81–82 on EPUB page 078. Agadabia in the printed table is Agedabia on the map.
- The [Crusader table](https://www.spigames.net/PDFv10/CNA_AirGameRules.pdf#page=37) confirms three points for Commonwealth control of Bardia (EPUB 083). The [Long Retreat and campaign tables](https://www.spigames.net/PDFv10/CNA_AirGameRules.pdf#page=41) restore all seven missing Axis weights (EPUB 087). The isolated dash by Sollum is read as punctuation, giving the Commonwealth ten points, consistent with the [transcription](https://www.rulespal.com/campaign-for-north-africa/rulebook) and the scenario data.
- The [printed fractions](https://www.spigames.net/PDFv10/CNA_AirGameRules.pdf#page=42) in §§64.75–76 resolve EPUB 088. Use ½ point per week and inclusive upper ratios of 1½ and 2½ for marginal and decisive wins.

## Testing the scorer in isolation

The facts API is for verification. `exampleFacts(scenario)` creates a fresh fixture, and `factsSchema(scenario)` validates it. A missing or null location means no qualifying holder. The following examples bypass the board to exercise only the scoring arithmetic.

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
