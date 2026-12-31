# Land roster and ratings audit

The [three downloaded organization and arrival files](../../data/oa/) contain **1,024 distinct records**. All 41 counters from the three missing Italian rosters are present. The most important corrections to the downloaded values are the French Motor Marine Company's arrival, two incorrect unit types, the Marder III's movement allowance and four missing engineering marks. The physical counters also resolve six exceptions to the usual stacking values. One extra German battle group marker has no row in the download.

Run `node tools/audit-oa.mjs` with the project dependencies installed. The [checker](../../tools/audit-oa.mjs) and [second transcription](../../tools/audit-oa.txt) work offline. The audit passes against the source data and the [engine's counter constructor](../../src/setup/oa.ts). It checks each known discrepancy twice where applicable, once against the original value and again against the value used for play. See the [land counter decisions](../decisions/oa.md) for the implementation choices.

## Coverage and method

I read the supplied EPUB alongside the printed chart images because the EPUB text recognition loses columns, superscripts and some entire rows. I re-entered abbreviations, ID codes, strengths and weapon quantities, dates, parents, engineering marks and morale. I read stacking values from counter sections 1–8 and the unit and weapon ratings from the two player booklets. I checked the [September 1979 corrections](https://grognard.com/scans/CNA%20Addenda%20Sep%2079.pdf), [errata index](../../data/errata/INDEX.md), [press-time addenda](https://www.spigames.net/PDFv10/CNA_LandGameRules.pdf#page=45) and [rulings at the downloaded revision](https://github.com/memoriesadrift/cna/tree/7806771d14d85d92ab0642af46b005781e5dd864/rulings). Several September corrections have no E number. Their original SPI case numbers appear below.

| Source | Roster records | Extra pieces under §§27 and 31 | Total | Unit rows | Weapon rows |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Commonwealth pp. 5–21](https://www.spigames.net/PDFv10/CNA_ChartsCWPlayer.pdf#page=5) | 436 | 2 | 438 | 43 | 32 |
| [Italy, Axis pp. 4–18](https://www.spigames.net/PDFv10/CNA_ChartsAxisPlayer.pdf#page=4) and [September pp. 3–4](https://grognard.com/scans/CNA%20Addenda%20Sep%2079.pdf#page=3) | 436 | 0 | 436 | 50 | 21 |
| [Germany, Axis pp. 19–23](https://www.spigames.net/PDFv10/CNA_ChartsAxisPlayer.pdf#page=19) | 148 | 1 + 1 | 150 | 31 | 28 |
| **Total** | **1,020** | **4** | **1,024** | **124** | **81** |

- The 1,020 include text-only entries such as Selby Force, both Guards HQs, six named German battle groups and the San Giorgio. The other four are the two LRDG counters, Sonderkommando Almasy and General Rommel. R-135 distinguishes Rommel from the DAK HQ. R-147 and R-150 cover the raider pieces, formation and morale requirements. E-026–028 address their use during play.
- The fixture uses the downloaded formation and weapon IDs as lookup keys. The observations are a second reading of the printed material. Abbreviations are case- and punctuation-insensitive. Weapon aliases resolve to a model before comparison. An exclamation mark identifies an engineering HQ. Dates in the fixture use the chart's operation stage/game turn order. In this report 10.3 means turn 10, stage 3. A dash indicates a blank. A printed D means deployed.
- All 88 groups have their basic and alternate morale checked, including 86 groups from the rosters and two raider groups. There are 48 individual morale entries, 504 explicit equipment lots, 579 normal-strength marks, 17 understrength marks and five overstrength marks. Five of the normal-strength German parachute units also carry a light gun. The reader checks each of the 18 repeated attachment lines separately from parent assignment under press §3.1 and E-011.
- The [characteristics](../../data/tables/unit-characteristics.json) comparison covers nine fields per unit row, **1,116 cells**. The [weapons](../../data/tables/weapon-systems.json) comparison covers ten fields per weapon row, **810 cells**. It preserves zeroes, blanks, parentheses and timing marks. The unmodified weapons file has **one** cell differing from the September-corrected readings. The [table loader](../../src/setup/scenario.ts) resolves it. All 1,926 effective cells agree after the interpretations below.
- A full-rules construction probe checks base stacking and engineering HQ flags on 1,022 land counters. It checks effective unit codes, initial strength and weapon holdings on 1,019 ordinary pieces and separate ratings on three raiders, General Rommel and the blockship. These are individual construction tests with campaign defaults. The [scenario audit](scenarios.md) addresses which units actually deploy. An in-memory negative test changed 6 RTR's arrival and stacking and the Marder's CPA in the expectations. The audit identified both counters and returned a failure status.

## Roster findings

| Source | Finding and disposition |
| --- | --- |
| September §4.44b(1), [p. 3](https://grognard.com/scans/CNA%20Addenda%20Sep%2079.pdf#page=3) and [p. 4](https://grognard.com/scans/CNA%20Addenda%20Sep%2079.pdf#page=4) | Sirte has 14 counters at 10.3. Marmarica has 13 and Cirene has 14, all deployed. Each division has morale −1. LXII(L) and LXIII(L) belong to the Libyan Tank Command and begin attached to Marmarica and Cirene respectively. Adding them again would duplicate two tank battalions. |
| September [§4.44b(2–3)](https://grognard.com/scans/CNA%20Addenda%20Sep%2079.pdf#page=1), R-096, R-100 | The 1st Buffs and 1st Hampshires begin assigned to the Matruh Garrison in the Italian and campaign openings, overriding the unassigned list and Selby's general restriction. The French Motor Marine Company prints 65.3 on Commonwealth p. 21. The correction changes it to D. Suppress the later arrival. |
| [Axis pp. 12–13](https://www.spigames.net/PDFv10/CNA_ChartsAxisPlayer.pdf#page=12), [counter section 2](https://www.spigames.net/PDFv10/CNA_AirGameRules.pdf#page=44), press 2A and 2D | Benghazi's VIII/II has code `bb` in print. Its name and engineer symbol identify `bbb`, the engineer row. Bardia has 30 GaF, resolving the duplicate 32 GaF at Tobruk. V, VI and VII at Tobruk become V/31, VI/31 and VII/31. The artillery heading supplies no extra HQ. Note b limits the five emplaced groups to 2, 4, 4, 2 and 2 points of land barrage. Parentheses here do not reduce the inventory of guns. |
| September §4.44b(6), [Axis p. 22](https://www.spigames.net/PDFv10/CNA_ChartsAxisPlayer.pdf#page=22) and [§4.46c](https://www.spigames.net/PDFv10/CNA_ChartsAxisPlayer.pdf#page=28) | The 362nd Artillery Battery and the errata both print `x`. The correction describes the codes in reverse. The two characteristics charts identify `x` as an eight-point anti-tank battalion and `w` as a one-point artillery company. Use `w` for the single 17 cm gun, matching 364 Battery. Retain `x` in the raw record. The same roster explicitly corrects the counter I/772 to I/722. |
| [Axis pp. 5, 8](https://www.spigames.net/PDFv10/CNA_ChartsAxisPlayer.pdf#page=5) and [p. 14](https://www.spigames.net/PDFv10/CNA_ChartsAxisPlayer.pdf#page=14), R-142 | No HQ counter exists for the 3rd Articelere grouping. The raw parent is therefore empty on 21/3, V/3 and VI/3. Assign 21/3 to Littorio and respect the transfer of V/3 and VI/3 to Ariete. The nine unassigned Italian tank battalions have blank ID codes. Resolve the two light battalions to `k` and the seven medium ones to `l`. |
| [Commonwealth pp. 12–15](https://www.spigames.net/PDFv10/CNA_ChartsCWPlayer.pdf#page=12), press 8A–B, R-181 | The two 11 RHA depictions support an equipment change on one logical regiment. 13 DCL is attached to 18 Indian. The 9 Australian HQ loses its E. The 18 Australian Brigade's lower entries belong with the brigade despite irregular indentation. The 4 Indian note c gives Central India Horse code `l` while training and `kk` after training despite the row's `ll`. |
| [Commonwealth pp. 9, 13, 15, 18 and 20](https://www.spigames.net/PDFv10/CNA_ChartsCWPlayer.pdf#page=9), [counter sections 7–8](https://www.spigames.net/PDFv10/CNA_AirGameRules.pdf#page=47), E-021 | The raw notes omit E on 70th Infantry, 6th Australian, 4th Indian and 2nd New Zealand HQs. Their constructed profiles have it. The second South African Police battalion repeats the first's abbreviation on the roster. Section 8 confirms `2 SA Plc`. |
| [September §61.38](https://grognard.com/scans/CNA%20Addenda%20Sep%2079.pdf#page=4), E-035, R-103 | ARTR means 4 RTR. This supersedes the part of R-103 that discards ARTR. Keep the ruling's placement of 5 RTR with the 3rd Armoured Brigade. E-035 separately supplies the 42nd RTR arrival at 28.2 and the 32nd Army Tank Brigade withdrawal at 64.2. See the [arrival decisions](../decisions/arrivals.md). |

## Counter sheets and judgments

[Sections 1–2](https://www.spigames.net/PDFv10/CNA_AirGameRules.pdf#page=44), [3–4](https://www.spigames.net/PDFv10/CNA_AirGameRules.pdf#page=45), [5–6](https://www.spigames.net/PDFv10/CNA_AirGameRules.pdf#page=46) and [7–8](https://www.spigames.net/PDFv10/CNA_AirGameRules.pdf#page=47) reproduce the counter faces. The six differences below were found by comparing the face values to the generic construction rules. The engine now supplies these base values. §§9.11–25 still govern empty HQs, attachments, batteries, garrisons and AA exemptions. R-141 and R-142 concern formation slots and shells.

| Section | Counter | Generic SP | Printed SP |
| --- | --- | ---: | ---: |
| 1 | 136 GGFF Division HQ | 5 | 3 |
| 1 | Littorio 21/3 Artillery Battalion | 1 | 0 |
| 2 | Giariabub Oasis Artillery Battery | 1 | 0 |
| 4 | 30 Flak | 1 | 0 |
| 4 | 114 Flak | 1 | 0 |
| 7 | Matruh/Selby Force HQ | 2 | 3 |

- The specific 21/3 zero prevails over the general §9.24 artillery value. The 57 Bersaglieri company prints one point. The German 8 MG value is blank in this scan. Use one, matching 2 MG and the §4.46c `n` battalion row. Press 7C explicitly adds the missing one on 61 Heavy AA.
- [R-179](https://github.com/memoriesadrift/cna/blob/7806771d14d85d92ab0642af46b005781e5dd864/rulings/R-179.md) asks for confirmation of 40/9 Bersaglieri against print. Section 1, right block, row 5, column 5 shows the shaded motorized heavy-weapons symbol also printed on III/65 and 101. This resolves the conflict with the module artwork. IV/66 on that row carries an anti-tank symbol, although the roster calls it a support company and code `ff` already supplies anti-tank strength under infantry. Retain R-179's heavy-weapons classification with its intrinsic ratings. The regression test covers the 37 machine-gun and 17 heavy-weapons records under that interpretation.
- **Extra marker.** Section 4, right block, row 6, column 4 has Voss (2 SP). The downloaded sheet derives only six German battle group IDs from italic abbreviations. [Axis p. 22, note a](https://www.spigames.net/PDFv10/CNA_ChartsAxisPlayer.pdf#page=22) also names Voss and allows more groups than supplied counters. Treat Voss as an available historical label with no independent arrival, troops or scheduled strength. The audit covers the six imported IDs. A six-group ceiling would conflict with note a and §§19.71–72. R-124 distinguishes battle groups from ordinary brigade HQs.

## Rating readings and limits

[Commonwealth pp. 22–29](https://www.spigames.net/PDFv10/CNA_ChartsCWPlayer.pdf#page=22) and [Axis pp. 24–30](https://www.spigames.net/PDFv10/CNA_ChartsAxisPlayer.pdf#page=24) provide overlapping copies of the charts. [September §§4.47 and 4.49](https://grognard.com/scans/CNA%20Addenda%20Sep%2079.pdf#page=1) establish A9 armor 1, 7.62 cm Pak(R) CPA 15, Marder III CPA 25 and the corrected Pz III E row. E-023 confirms the M13/40 breakdown shift of 1R. All eight German tank rows carry 1R before turn 31. The Italian 75/27 gun and German light 7.5 cm infantry gun have zero anti-armor strength before turn 63.

The German HQ rows `c` and `d` use the Axis dagger for the fixed CPA footnote that the other copy marks with two stars. For German `v`, keep the single assault asterisk as a marker with the other field blank. Both copies print a malformed separator in the 5 cm Pak 38 assault cell. Read it as 1/1, matching the neighboring towed anti-tank guns. These are interpretations of unclear type.

The comparison leaves historical prose, full-name spelling, equipment substitutions in individual scenarios, every optional reassignment and live combat behavior to separate reviews. The scans and the EPUB reproduce the same edition and can share a printing error. The checker detects changes against the documented readings without asserting that all of SPI's underlying values are correct.

## Scan fingerprints

| Download | SHA-256 |
| --- | --- |
| [Commonwealth charts](https://www.spigames.net/PDFv10/CNA_ChartsCWPlayer.pdf) | `f75d074727071025f3145b273921ec03882b8b57cb4a429485995d4cf5255981` |
| [Axis charts](https://www.spigames.net/PDFv10/CNA_ChartsAxisPlayer.pdf) | `9bbd997f5a50bc38b2c745d4cd951b14fcd7cf4467c7cf2d599f59695a6085ca` |
| [Air and Logistics, counter sheets](https://www.spigames.net/PDFv10/CNA_AirGameRules.pdf) | `9e11678e26269525c25fd276a760e827a7cc738b987b39e89fe14295a7164cf4` |
| [September 1979 corrections](https://grognard.com/scans/CNA%20Addenda%20Sep%2079.pdf) | `293537c9442d5b76d50f03c7b33ffd0f00bd624e6ac84d1307cb26f76d9ff60e` |
