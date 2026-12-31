# Scenario data audit

The [ten downloaded records](../../data/scenarios/) describe eight SPI scenarios and a separate training card. Two files describe the same later campaign. The most consequential disagreement is the end of **The Long Retreat**. Both printed turn tracks give its last stage as **111.1**, one stage later than the downloaded file and R-108. Several counters are also missing from the structured setup even though the rules name them.

## Sources and method

I read the attached EPUB's §§59–64 and §34.85 against the [SPI Air and Logistics scan](https://www.spigames.net/PDFv10/CNA_AirGameRules.pdf#page=29), especially the scenario tables on PDF pages 31–42. The [location index](https://www.spigames.net/PDFv10/CNA_AirGameRules.pdf#page=26), [second counter sheet](https://www.spigames.net/PDFv10/CNA_AirGameRules.pdf#page=44) and [map scans](https://www.spigames.net/PDFv10/CNA_Maps.pdf) provide independent spellings, coordinates, units and dates.

For discrepancies I checked the [September 1979 SPI scan](https://grognard.com/scans/CNA%20Addenda%20Sep%2079.pdf#page=4), the [errata index](../../data/errata/INDEX.md) and [rulings at the imported revision](https://github.com/memoriesadrift/cna/tree/7806771d14d85d92ab0642af46b005781e5dd864/rulings). The EPUB's press-time Addenda are a separate source. Unindexed September corrections below use SPI's own case numbers. See also the [errata audit](errata.md).

Run `node tools/audit-scenarios.mjs` from the repository root after installing the project dependencies. The [checker](../../tools/audit-scenarios.mjs) uses manually transcribed expectations and requires no downloads. It reads the original records, checks the resolved scenarios, then creates fresh full-rules matches with seed 1979 for the four distinct openings. The original files retain upstream mistakes. For known conflicts the checker distinguishes the original value from the correction expected in play.

## Coverage

All **3,066 checks** passed against the four base openings and their scenario records. The table separates direct comparisons with the printed quantities from consistency checks within the imported data and the engine.

| Checks | What they establish |
| ---: | --- |
| 31 | Printed start and end stages, inclusive durations, inheritance of the late setup and reinforcements, and preservation of the later campaign's replacement notes. |
| 12 | The separate [Operation Brevity card](https://obj.vassalengine.org/images/5/55/CNA_Operation_Brevity.pdf), including starting groups, objectives and reinforcement instructions. |
| 1,654 | Cross-file references in structured fields. These include 756 hex, 207 place, 566 unit, 7 formation and 118 aircraft references. Repeats count. |
| 39 | Map landmarks, known sea references, both Halfaya hexes and five comparisons of four distinct geometric areas. |
| 170 | Locations and light, medium and heavy truck allowances for 144 land deployment groups, 23 separate truck rows and three §61.71 overrides. Locations without trucks are included. |
| 60 + 109 | Stock allocations for the regular and abstract rules, including repeated variants. The checker distinguishes real and dummy dumps and pool totals from per-site quantities. |
| 118 + 24 | Aircraft rows by type, total and refitted quantity, plus pilot, Malta, squadron ground support unit (SGSU) and airfield checks. |
| 45 + 16 + 88 | Location scores, thresholds and victory conditions. The 44 point rows include ten recurring campaign rows, with a separate check for the duplicate short campaign. Each row is exercised for both sides in the scorer. |
| 116 | Actual deployed aircraft by model, operating nation and specified theater, fuel and armament, and the Tobruk Hurricanes' base. |
| 440 | The 308 explicitly named top-level ground listings in the four base setups match the active side and permitted area. Another 132 named relationship references are active on the right side. Rommel uses the command register. Exclusions and generically named formations are outside this check. |
| 4 + 8 + 4 | Fleet counts by ship class, starting tank recovery and delivery squadrons, and the 13 broken-down lots in workshops across the four openings. |
| 25 + 67 + 10 + 26 | Selected counter locations, TOE totals including the dedicated tank tables, ten specific equipment mixes, and both §63.76–77 minefield lists with ownership and concealment at all 24 sites. |

The total counts assertions. Cross-file references can agree with one another and still disagree with print. A successful run does not certify every discretionary arrangement, weapon mix, attachment, reinforcement paragraph or end-to-end legality and scoring rule. The scorer checks use isolated control inputs. The map calculations use the engine's corrected coordinates with an independent distance and triangle test.

## Calendar and scenario identity

| SPI case | Scenario | First stage | Last stage | Stages |
| --- | --- | ---: | ---: | ---: |
| §60 | Graziani's Offensive | 1.1 | 6.3 | 18 |
| §60 | Italian Campaign | 1.1 | 20.3 | 60 |
| §61 | Race for Tobruk | 26.3 | 38.3 | 37 |
| §62 | Operation Crusader | 57.3 | 65.1 | 23 |
| §63 | The Last Chance | 102.1 | 102.3 | 3 |
| §63 | The Long Retreat | 102.1 | 111.1 | 28 |
| §64 | Campaign | 1.1 | 111.3 | 333 |
| §§61, 64 | The Desert Fox | 26.3 | 111.3 | 256 |

- **§§61.1, 64.2, 64.53–54, R-104.** The [later campaign](../../data/scenarios/desert-fox-campaign.json) and [short campaign](../../data/scenarios/short-campaign-game.json) have the same opening, end and scoring. The second file supplies replacement limits omitted from the first, including Axis truck ceilings of 800 light, 2,400 medium and 500 heavy. The checker confirms retention of the notes. Enforcement of production limits belongs to the replacement rules.
- **§63.2, R-108.** The printed text conflates the two end dates. R-108 correctly gives The Last Chance one week. Its date of 110.3 for The Long Retreat conflicts with the explicit end symbol on [sheet D](https://www.spigames.net/PDFv10/CNA_Maps.pdf#page=4) and [sheet E](https://www.spigames.net/PDFv10/CNA_Maps.pdf#page=5). Use 111.1 and keep the campaign end at 111.3.
- **Operation Brevity.** The training card gives two stages on sheet C, nine Axis units initially, fourteen Commonwealth units and two German arrivals at 32.2. The printed map confirms Gabr Saleh at C3714, resolving an uncertainty in the downloaded note. The file applies −11 cohesion to both reinforcements. Only the tank unit carries the annotation in the list, but the card's special rule describes German reinforcements collectively. This comparison of a separate source does not establish a playable ninth SPI scenario.

## Conflicts and resolutions

### Italian openings

- **§§60.31, 60.41, September §§4.44b and 60.31, R-094.** Count XXI Corps artillery and 4/1 AR once apiece. Use the Buffs and Hampshires with the Matruh garrison at D3714. The location index places Benghazi at A4827 despite B4827 in the scenario. Amiriya in §60.5 is E3212, as in §§61.33 and 62.33. Both coordinates were already normalized in the imported data.
- **September §§60.32, 60.45, E-034, R-095.** Read the Italian flying boat as Cant Z.501. Follow the first paragraph of §60.45 and the fleet schedule for one battleship, three cruisers and seven destroyers. Disregard the contradictory port lists.
- **§§55.25, 60.7, 61.6, R-027.** Tobruk has five levels, of which the San Giorgio blocks three. Two are usable at the first two openings. The later openings have all five. See [ground facilities](../decisions/ground.md) and [fleet setup](../decisions/fleet.md).

### Race for Tobruk

- **§§27.71, 61.31, 61.38, September §61.38, R-103 and R-183.** The downloaded record omits Layforce as a structured counter. The order of appearance and R-183 identify A Battalion of the Special Service Brigade. The September correction resolves ARTR as 4 RTR, superseding that portion of R-103. The opening places it near Alexandria and retains 5 and 6 RTR at A2022.
- **§§61.33, 61.44, R-136.** The raw records contain six sea references. Five are A1913, where the coastal road crosses land on the printed map. Restoring this cell also expands both real and dummy Axis dump areas between A1816 and A2703 from 44 to 45 cells. The sixth is C4907, the printed Hurricane squadron location. All 16 Hurricanes use the actual Tobruk strip at C4807. Recomputing the Italian division band gives 29 cells and the two deployment triangles give 17 and 14. See [map decisions](../decisions/map.md).
- **§§34.85, 61.42.** The German air total comes from the February and March schedule. Its seven delivery rows give 170 planes. The initially listed Italian and Commonwealth groups alone cannot reproduce this opening.
- **September §§61.41, 62.31, 62.41, 63.31 and 63.41.** The German Mobile Tank Recovery Squadron starts in Tripolitania here and in Benghazi at both later openings. The three Commonwealth Tank Delivery Squadrons start in Cairo in the two later openings. These additions require explicit handling because the order of appearance alone omits the counters.

### Operation Crusader

- **§§62.31–32, R-105.** The missing 1 RNF is the Northumberland Fusiliers. The ambiguous 12/15 Australian is read as 2/15, alongside 2/13 in the 20th Brigade. Check four TOE at Tobruk and 7th South African reconnaissance at Giarabub.
- **§§62.41–42, R-096 and R-106.** The printed composition of 104th Rifle Regiment at C4216 includes 708 Heavy Weapons despite its later arrival date. The IV Genova machine guns at Bardia match the Genoa entry and the printed IV Gen counter. I(L) and II(L) start with Ariete. See [deployment choices](../decisions/deployment.md).
- **§§62.33, 62.43, September §62.33, R-169 and R-170.** Retain the 24 Blenheim IVF fighters with 16 refitted and correct the second listing to 142 Blenheim IV bombers with 100 refitted. The nine Ju 87Ds listed for Italy have five refitted. Count them with their Italian squadron under §35.28 even though the model is German.
- **§§62.35, 62.45, 62.8, R-107.** Treat inactive dumps as dummies. The raw VP row names C3922 alone. The printed location index identifies Halfaya Pass as both C3922 and C3821. Check both for the named pass in Crusader. The earlier §60.81 specifically names C3922.

### El Alamein openings

- **§§63.31, 63.41, 63.76–77, local judgments.** Retain D3033 and restore the omitted sheet letter in E2501, both corroborated by the Commonwealth mine list. Place the 12th Bersaglieri and its 6 light and 20 medium trucks at D3133. Printed E3133 lies deep in the Nile Delta. D3133 is mined by the Axis and adjoins Littorio at D3232. The printed XXIV artillery has no matching counter or roster entry. XXV and XXVI appear together on counter sheet two.
- **§§63.32, 63.42, 63.48F, local judgments.** The 9th Australian Cavalry line includes six points with the reconnaissance code `ll` following three Crusader II and one Stuart. Its roster code and the nearby mixed New Zealand cavalry listing support ten TOE. The two unclear II/8 Panzer suffixes are interpreted as E variants by analogy with II/5. The twice-listed III/220 is read as III and IV/220 against the 164th Division roster. The checker verifies these equipment choices separately from each battalion's total.
- **September §63.3, §§63.33, 63.43, R-167.** Use the two extra Commonwealth airfields and one SGSU at Degheila. The Axis setup allows eight landing strips. [Air setup](../decisions/skies.md) records the support shortfalls and off-map choices.
- **§63.45, local judgment.** Seven active Axis dumps cannot satisfy a strict 33% maximum in each of two pools. The [stock decision](../decisions/stock.md) gives four sites to the larger pool on D and uses 167, 167 and 166 for each 500-point rear allocation. The checker verifies the pool quantities. That split remains a judgment.
- **§63.91, R-183.** Include the TOE of headquarters and guns. Exclude loose broken-down points, Layforce and SAS. The [victory decisions](../decisions/victory.md) distinguish this tactical count from strategic control of Alexandria.
