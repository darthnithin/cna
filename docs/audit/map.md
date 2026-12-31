# Board data cross-check

The downloaded map reproduces all **936 upstream map corrections**. Comparing the board with SPI's maps and the supplied rules also exposed **11 mixed land and water hexes, 19 clear interiors labeled as gravel, three misplaced named markers and 47 crossings** where this engine now differs from the download. The [map decisions](../decisions/map.md) list the adjustments. The original [six JSON files](../../data/map/) remain available for comparison.

The topology checks cover every cell and side record. The comparison accounts for every local change to terrain (30), coastal access (24), settlement type (22) and crossing data (47). A cell can have more than one change. The scan checks cover 535 distinct terrain cells, 74 crossings and seven uphill endpoints, including all 47 changed crossings. These are targeted readings of likely trouble spots. They cannot establish the error rate in the rest of the printed terrain.

## Printed gravel review

The figure of 535 includes **all 463 imported gravel entries**. The first review of 75 examples had accepted C4507 as gravel. Inspecting its surroundings at higher magnification showed a ridge on four sides and a clear interior. A second review compared all gravel entries with the Rock/Gravel and Slope symbols on the sheet A terrain key. Sheet A has 231 of 232 confirmed, B 178 of 178, C 3 of 14, D 31 of 37 and E 1 of 2. The [map decisions](../decisions/map.md#rock-and-gravel) name the 19 changes, including C4507.

For repeatable inspection, the table gives cell centers in upright PDF points on the scan identified below. Set `i = column - 1` and add 0.5 to i on even rows. Set `j = row - 1`. Start at 0101 and add i east steps and j north steps. A 58-point square centered on that position shows the hex and its edges. I fitted these coordinates to the printed grid lines. A color screen at all 7,010 mainland centers helped identify candidates. Mixed colors near roads, water or relief are insufficient evidence for changing a classification. The screen cannot establish a complete visual match.

| Sheet | Center of 0101 | East step | North step |
| --- | --- | --- | --- |
| A | 49.38, 2438.78 | 45.247, 0.015 | −0.012, −38.840 |
| B | 35.20, 2436.68 | 45.305, 0.016 | 0.014, −38.821 |
| C | 25.00, 2432.52 | 45.241, 0.056 | 0.034, −38.814 |
| D | 26.07, 2437.11 | 45.239, 0.017 | −0.011, −38.852 |
| E | 36.55, 2433.75 | 45.289, −0.017 | 0.006, −38.827 |

## Sources and repeatability

1. I checked the [errata index](../../data/errata/INDEX.md), the separate press addenda on EPUB 044–045, the [September 1979 Map D correction](https://www.spigames.net/db_pages/ERR_CampaignforNorthAfrica.pdf#page=1) and the [rulings at revision 7806771](https://github.com/memoriesadrift/cna/tree/7806771d14d85d92ab0642af46b005781e5dd864/rulings). The September correction has no E number. E-031 concerns movement costs, separate from the location of the escarpment.
2. I compared the supplied EPUB, especially map images 188 and 189, with [SPI's printed maps](https://www.spigames.net/PDFv10/CNA_Maps.pdf). Some EPUB images show just part of a sheet or a record track. I used the complete scans for those areas. PDF pages 1–5 are sheets A–E. Page 1 also has the Terrain Key, the Summary of Important Locations and the unnumbered Malta inset. The PDF I checked has SHA-256 `8830ec78df489607a2cc7e2cbc8ddcc9457ecbad3b11df071a60d825dadfd030`.
3. I transcribed the frontier, named locations, sample readings and road chart into [the independent check](../../tools/audit-map.mjs). Its expected readings are fixed. It reads the current [engine board](../../src/world/map.ts) for comparison. Run from the repository root with Node 24 or later.

```sh
node tools/audit-map.mjs
```

An optional second check takes the [upstream map directory](https://github.com/memoriesadrift/cna/tree/7806771d14d85d92ab0642af46b005781e5dd864/data/map) at that revision. This needs the six raw files and the corrections directory, which are outside this repository.

```sh
node tools/audit-map.mjs /path/to/upstream/data/map
```

The second check replayed M-001 through M-936. All 966 patch operations applied to 918 distinct targets, 29 hexes and 889 side records. Every before-image matches the original sheet, including repeated targets. The result matches every field in the downloaded 7,073 hexes and 4,365 side records. This establishes provenance. A correction can reproduce perfectly and still put a symbol in the wrong place, as happened with M-138 and M-139.

## Geometry and placement

| Check | Result |
| --- | --- |
| Bounds, unique coordinates and orientation | A 994, B 1,959, C 1,520, D 1,240, E 1,297 and Malta 63. Separate the two grids. Count east in half-widths, subtracting one on odd rows and adding 66 for each previous mainland sheet. This reconstructs all 20,724 neighbor pairs independently of the engine's coordinate conversion. |
| Joins and side data, §§4.1, 8.33, 37.42, R-002 | All 359 cross-sheet pairs match in both directions. A/B contributes 112, B/C 99, C/D 83 and D/E 65. Of 4,365 side records, 4,226 are internal and 139 at the rim. Of the rim records, 130 face a neighboring sheet and nine face no cell. The joins have 68 marked crossings, eight features drawn on one side only and 25 specified heights. M-883–M-932 cover the seam heights. |
| National border, Map C | The blue border gives the first Egyptian column in rows 1–41. Rows 42–51 have no Egyptian land. The resulting board has 3,701 Libyan and 3,007 Egyptian cells. Water and Malta account for the other 365. |
| Gazetteer, §§60–63, R-181, R-186, R-187 | All 51 imported names resolve. Three required moving the marker, described below. The Map A summary also locates Mechili at B4921 and gives both C3922 and C3821 for Halfaya Pass. Cairo occupies five hexes. Alexandria has two port hexes in one city. |
| Scenario coordinates | Across [ten scenarios](../../data/scenarios/), 756 exact coordinate values resolve to 244 cells. The only sea hit is the §61.33 Hurricane assignment to C4907. The strip, the map and the [setup code](../../src/setup/skies.ts) agree on Tobruk C4807. This check excludes coordinates inside prose and does not decide whether a specific unit can deploy there. |
| Range examples, EPUB 050 and 070 | C3101 to C3133 is 32. Tobruk C4807 to Ben Gania B3715 is 31. The §37.42 chart on EPUB 071 also confirms Bir el Qatrani D2903 and Wadi Natrun E2418. |

## Findings from the scans

| Sheet and case | Reading and effect |
| --- | --- |
| [A and Malta](https://www.spigames.net/PDFv10/CNA_Maps.pdf#page=1), §§8.84–85, 44.11–14, R-132, R-165, M-233–M-237 | A2802 has a narrow strip of beach that carries the road. A2803 and A2804 in the example are water. Consecutive arrivals can use A2802, A2703 and A2704. The Hal Far airfield symbol falls in M0505, one cell from its label M0504. All six Malta facilities agree with the symbol-based reading. Kalafrana is a flying-boat basin and Valletta is the island's port. |
| [B](https://www.spigames.net/PDFv10/CNA_Maps.pdf#page=2), §§8.41, 15.35, R-002, M-366, M-747–M-749 | The two missing uphill ends at B1705–B1706 and B1706–B1805 face B1706. The track continues across the slope from B1605 to B1706. The §15.35 example gives both a wadi and slope at B5809–B5810. The shared edge visibly carries a wadi, with the slope band farther north. The engine uses the wadi alone. |
| A–E, §§52.11–14, R-020, R-187 | The Terrain Key uses one dot for birs and villages. Following M-036–M-038, the map maintainer classified 14 additional places whose names begin with Bir as wells. I checked the printed Bir el Qatrani D2903 and Bir Victoria E2520 and tested all 14 classifications against the recorded decisions. |
| [C](https://www.spigames.net/PDFv10/CNA_Maps.pdf#page=3), §§52.1, 62.33, R-020, M-136–M-139 | The Giarabub Oasis palms lie at C0919 and C0718. Moving the markers there leaves C0918 and C0817 as salt marsh, and keeps the village at C1014 distinct. Two more palms at C0130 and C0233 share salt-marsh terrain. C4419 has an indistinct settlement dot. M-038 and the Menastir entry on EPUB 078 support retaining the bir. |
| [D](https://www.spigames.net/PDFv10/CNA_Maps.pdf#page=4), September 1979, Maps | The downloaded data already has the required D2228–D2328 escarpment. The adjoining band puts D2328 high. Qara's printed dot is D1109 and the track crosses the wadi to D1008, continuing M-474. The coastal strip in D3616 carries both road and railway under M-769 and M-770. |
| [E](https://www.spigames.net/PDFv10/CNA_Maps.pdf#page=5), §§8.41, 60.5, 62.33, 63.33, R-117 | The eight salt-marsh cells around Wadi Natrun are distinct from the clear E2418 settlement and landing strip. Amiriya is E3212 despite E2212 in §60.5. R-117's example E3211 is clear on the map. The swamp rail crossing at E3413–E3414 is a usable example. |
| A–E, §§8.31–33, 10.21, R-002 | The eleven transport cells classified entirely as sea were A1913, A2802, A5230, B5601, B5703, B5804, D3616, E3102, E3106, E3410 and E3717. Dry strips carry the routes and keep coastal access. At C4905–C4906 the apparent track ends at water. No road, track or rail edge in the corrected graph leads into a pure sea cell. |
| B–E, §§8.33, 24.51–52, R-002 | Six solid road segments near Derna had been marked unfinished. The dashed bypass remains unfinished. M-933 connects Marble Arch to A2208, giving 19 steps from Nofilia to El Agheila. The B4933–C4901 road crosses the sheet boundary. M-934–M-936 preserve the unfinished rail at C3633–D3601 and C4411–C4511. In Cairo the railway follows M-571 through E1929 to E1930. The direct E2029–E1930 line would create a shortcut. At Idku the road crosses E3717 between E3716 and E3817. The other three landward edges meet the lagoon. |

## Distances with conflicting evidence

**Roads.** I checked all 45 cells in the [Road Distance Table, EPUB 070](https://www.spigames.net/PDFv10/CNA_AirGameRules.pdf#page=24). It carries the number §56.26, also used for a convoy rule. I counted one step per edge and allowed every unfinished road to be built for this comparison. All pairs connect. Ten distances match exactly. The other 35 printed distances are longer by one to six hexes. §§24.51–52 still require unfinished sections to use track costs during play until built.

| Road leg | Printed | Shortest after construction |
| --- | ---: | ---: |
| Nofilia to Marble Arch | 9 | 9 |
| Marble Arch to El Agheila | 10 | 10 |
| El Agheila to Benghazi | 42 | 42 |
| Benghazi to Derna | 37 | 36 |
| Derna to Tobruk | 23 | 23 |
| Tobruk to Bardia | 17 | 16 |
| Bardia to Mersa Matruh | 36 | 36 |
| Mersa Matruh to Alexandria | 39 | 39 |
| Mersa Matruh to Cairo | 65 | 63 |
| Alexandria to Cairo | 31 | 29 |

All 45 printed values are recoverable by adding these **printed** legs in order, taking the direct Mersa Matruh to Cairo leg when approaching Cairo from the west. A shortest path can skip the two steps into Bardia C4321 and back to the C4320 junction. City endpoints also matter. E3613 to E1830 is exactly 31, while the closest Alexandria and Cairo hexes are 29 apart. These choices explain part of the difference. The one-step differences around Derna and Tobruk and the two-step Matruh to Cairo difference remain unresolved. The table gives no mandatory itinerary. No extra hexes or shortcuts were inferred to force agreement.

**Sea.** The [R-019 rationale](https://github.com/memoriesadrift/cna/blob/7806771d14d85d92ab0642af46b005781e5dd864/rulings/R-019.md) counts only cells marked sea in the downloaded data, starting one step from either Alexandria hex. That method gives 102, 102 and 103 to B5730, B5830 and B5829, two more than reported. It gives 107, 108 and 109 to B5926, B6025 and B6024 beside Derna. E3102 is critical. Removing this mixed shore cell from a sea-only trace severs the route.

The [fleet decision](../decisions/fleet.md) allows coastal cells and excludes intermediate ports under §§30.14–15. I independently get **100 steps to B5829, 84 to Tobruk and 105 to Derna** under that interpretation. This supports R-019's operational Bxx29 limit and leaves Derna beyond reach despite the §30.23 example.
