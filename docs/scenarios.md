# Setting up a scenario

Use `node src/cli.ts scenarios` to list the eight starts. Choose a scenario ID, mode and seed. The engine reads the map, corrected charts, organization at arrival (O/A) sheets and scenario lists. It builds both armies with equipment, stocks, initial plans, airfields, ships and works. Both commanders get a playable starting position. Each may change permitted allocations and then lock setup with `pass`.

Read [the player protocol](playing.md) to drive a game and [the decision index](../DECISIONS.md) for source conflicts. The [scenario audit](audit/scenarios.md) explains why ten downloaded files represent eight printed games plus supporting material.

## Clock and initiative

Each entry is **game-turn.stage**, inclusive. For example, 26.3 starts with the last of that week’s three operations stages. The initiative holder chooses the first player separately each stage. A normal initiative roll is once a week, with ties rerolled.

| Scenario | ID | Start → end | Stages | Initiative | Scoring |
| --- | --- | --- | ---: | --- | --- |
| Graziani’s Offensive | `graziani` | 1.1 → 6.3 | 18 | Axis GT 1 | §60.81 |
| The Italian Campaign | `italian` | 1.1 → 20.3 | 60 | Axis GT 1 | §60.82 |
| The Race for Tobruk | `tobruk` | 26.3 → 38.3 | 37 | Axis through GT 27 | §61.8 |
| Operation Crusader | `crusader` | 57.3 → 65.1 | 23 | Commonwealth opening, then roll **each stage** | §62.8 |
| The Last Chance | `last-chance` | 102.1 → 102.3 | 3 | Axis opening week | §63.91 |
| The Long Retreat | `long-retreat` | 102.1 → 111.1 | 28 | Axis opening week | §63.92 |
| The Campaign for North Africa | `campaign` | 1.1 → 111.3 | 333 | Axis GT 1 | §64.7 |
| The Desert Fox Campaign | `fox` | 26.3 → 111.3 | 256 | Axis through GT 27 | §64.7 |

Set `openingRoll: true` to contest the historical opening in Crusader or either §63 scenario. §62.7 specifically grants a new roll each subsequent stage. §63.6 mentions the first week and gives no such recurring exception, so the opening choice lasts through GT 102. For the damaged dates in §63.2, both [printed turn tracks, maps D and E](https://www.spigames.net/PDFv10/CNA_Maps.pdf#page=4) agree on 102.3 and 111.1. See the [errata checks](errata.md).

## Before confirming setup

1. **Land forces.** Inspect your own `view().deployment`, `units` and `registers.forces`. The [opening groups](decisions/deployment.md) already include assignments, attachments, exceptions and strength changes. Use `setup.deploy` for permitted placement choices. Check the current order list for any eligible formation changes.
2. **Supply.** Inspect [stock and motorization](decisions/stock.md). The engine assigns first-line trucks to formations and combines coincident dumps and airfield stocks. `setup.load` replaces a free starting load under [September §59.45](https://grognard.com/scans/CNA%20Addenda%20Sep%2079.pdf#page=4). `setup.convoy` places eligible trucks. In simplified logistics, `setup.bonusSupply` and `setup.returnSupply` govern optional loaded counters.
3. **Facilities and forces.** Inspect [ground works](decisions/ground.md), [air rosters](decisions/skies.md) and the [fleet](decisions/fleet.md). Where the scenario allows, choose fortifications, real and dummy mines, a workshop, readiness, pilots, bases and ship stations through the corresponding orders. The first stage skips aircraft maintenance (§59.36).
4. **Plans.** Inspect [production](decisions/forces.md) and [shipping](decisions/shipping.md). Enter any desired commitments before closing setup. The engine processes the [land](decisions/arrivals.md) and [air](decisions/air-arrivals.md) schedules, tracks later withdrawals, and recalculates initiative from the board.

### Which setup lists apply?

| Mode | Use | Scenario adjustments in group order §§60, 61, 62, 63 |
| --- | --- | --- |
| `full` | Land, air and logistics with the original stock and truck lists | §§60.3–7, 61.3–6, 62.3–5, 63.3–7 |
| `logistics` | Omit air-facility trucks and supplies. Apply abstract air effects under §58 | §§60.91, 61.71, 62.61, 63.81 |
| `air` | Fly missions using §47 supplies, depots and motorization points | §§60.93, 61.73, 62.63, 63.83 |
| `land` | Use §32 supply units, motorization points and abstract air | §§60.92, 61.72, 62.62, 63.82 |

For initial motorization, §59.63 counts medium and heavy trucks unless the scenario specifies a starting allocation. For later arrivals, the land-only lists use medium trucks, and the air lists count both medium and heavy. Apply §59.66 for extra starting loads. In §§60.93, 61.73 and 63.83, stale references to the previous supply lists mean §§60.92, 61.72 and 63.82 respectively. Those cases contain the matching supply groups. Campaigns use their opening group’s lists plus §64.5.

## Setup exceptions by group

The following exceptions are applied to the opening state or checked as play progresses. Conflicting coordinates are resolved against the printed maps and location index. Benghazi is A4827 (§§60.31 and 60.92 misprint the sheet letter). Tobruk is C4807, including the §61.33 squadron at its listed landing strip.

### Italy, §60

- Use the corrected Italian division sheets and Matruh garrison in the [September addenda](https://grognard.com/scans/CNA%20Addenda%20Sep%2079.pdf#page=3). Count XXI Corps Artillery once. Start coastal shipping at Tripoli and preplan both September weeks using lanes 2, 3 and 6.
- Rail ends at Mersa Matruh. Start without mines or additional pipeline. San Giorgio obstructs Tobruk. For §60.45 use only the corrected first fleet roster. Its ships may fire but cannot move until 2.1.
- Italy starts with no aircraft in Italy or Sicily. Crete is unavailable. In the short scenarios use only level I for Malta. Malta expansion starts in October, GT 3. Commonwealth replacements first become eligible in November, GT 7.
- For §60.82 assess Italian supply at final scoring. The [printed rule](https://www.spigames.net/PDFv10/CNA_AirGameRules.pdf#page=32) gives the Commonwealth a strategic win if no Italian combat unit can trace supply. It gives no early check date.

### Tobruk and the Desert Fox start, §61

- Deploy pre-26.3 German forces under §61.41 and put the German recovery squadron in Tripolitania. No Axis convoy arrives in GT 26. Plan GT 27 and 28 before starting. Benghazi begins closed and Tobruk obstructed. The Commonwealth may place four level-one forts within two hexes of Tobruk.
- Account for the Jalo raiders, the Benghazi camp, guard and ten Italian prisoner points in the prisoner ledger, and the 7th Armoured’s broken-down tanks. Delay fleet departure and work on Malta until GT 27. Commonwealth replacements cannot arrive in March.
- Hold Cairo and Alexandria forces during 26.3. From 27.1 observe the battalion release limits in §61.38, including the separate 7th Armoured limits and 75% repair test. The 18th Australian Brigade arrives at Alexandria in 27.1 and may move from 27.2.

### Crusader, §62

- Preplan Axis November replacements. Put three Commonwealth tank delivery squadrons in Cairo and the German recovery squadron in Benghazi. Apply the errata to the Blenheim type.
- Use the restricted truck allocation near Tobruk and decide which discretionary dumps are real. Start with full ports, no mines, level-one defenses around Bardia and level-two defenses around Tobruk. Rail ends at C3430 and pipeline continues to C3029.
- Italian flotilla raids on Alexandria first become available in December, GT 59 (§62.37).

### El Alamein, §63

- Use the same delivery and recovery squadron corrections as Crusader. Read the §63.3 correction as two discretionary Commonwealth airfields, preserving the named bases. Degheila gets one support unit. Apply §63.48 equipment adjustments. Allocate the hidden real and dummy minefields. The three rail hexes west of El Alamein start destroyed. For Commonwealth rear dumps §63.35 means **map E**, confirmed on the [printed page](https://www.spigames.net/PDFv10/CNA_AirGameRules.pdf#page=38). Neither scenario permits the Italian flotilla or a raid on Rommel.
- **Last Chance** excludes reinforcements, replacements and Malta (§§63.38, 63.46–47, 44.41).
- **Long Retreat** limits Commonwealth replacements to 10% rounded up, exempting infantry and truck production. Preplanning may cover GT 105–106, with no arrivals before 105.1. Axis availability is 5% rounded down. Send replacements to Tripoli. Record control of Tobruk, Bardia or Mersa Matruh at 105.3 for the conditional 106.1 quarter-release. Check the further release at 108.1 (§63.47).

### Campaigns, §64

Use §60 for `campaign` and §61 for `fox`. Use the campaign Malta commitment row. For `fox` first reduce the Axis truck and Italian pools under §64.53, then apply the replacement ceilings in §64.54 to Commonwealth production.

**German presence.** The [Axis reinforcement schedule, §4.43b](https://www.spigames.net/PDFv10/CNA_ChartsAxisPlayer.pdf#page=2) places Rommel at 20.2 and the first German combat battalions at 21.1. Use that named schedule under §4.42 over map D’s summary marker at 20.1. The 26.3 date in §64.2 describes the later opening position. The command register and actual German counters on the board determine presence. Under §§7.2 and 20.15, arriving at Tripoli alone does not qualify a counter for the on-map rating. The §8.86 correction allows movement during the arrival stage.

**Early victories.** The Axis wins if it holds every Alexandria and Cairo hex continuously for a full game-turn with a truck supply trace of at most 90 movement points. From 35.1 the Commonwealth wins if no Axis combat unit can trace at most 60 points. Exclude aircraft and coastal shipping. Both tests require a dump linked to Tobruk or Tripoli. See [scoring facts and rulings](decisions/victory.md) for how the engine scores unused replacements and voluntary withdrawals.
