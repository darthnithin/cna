# Errata and source checks

Use a case number to look up the rule. **GT** means game-turn. **26.3** means GT 26, third operations stage. Page numbers for the supplied EPUB below refer to its internal page files, starting at zero.

## Sources and precedence

1. The supplied EPUB contains the press-time addenda on pages 044–045 (printed Land Game pp. 45–46). The rules corrections begin partway through page 044. Counter corrections follow, across both pages.
2. The [September 1979 addenda, original four-page scan](https://grognard.com/scans/CNA%20Addenda%20Sep%2079.pdf) update the rulebooks. Read pp. 1–2 and the top of p. 4 for corrections. Pages 3–4 restore the Sirte, Marmarica and Cirene division rosters. The [SPI archive copy](https://www.spigames.net/db_pages/ERR_CampaignforNorthAfrica.pdf) and [searchable transcription](https://www.wargameacademy.org/CNA/CNA_errata.html) help locate cases but omit the rosters.
3. For damaged OCR, check the printed [Land Game](https://www.spigames.net/PDFv10/CNA_LandGameRules.pdf), [Air and Logistics Game](https://www.spigames.net/PDFv10/CNA_AirGameRules.pdf), [common charts](https://www.spigames.net/PDFv10/CNA_ChartsBothPlayers.pdf) and [turn tracks](https://www.spigames.net/PDFv10/CNA_Maps.pdf#page=4). An explicit later correction takes priority unless it creates a new contradiction. The following rulings explain those exceptions.

The [source audit](audit/errata.md) compares the separate September corrections with all 56 entries of the [downloaded index](../data/errata/INDEX.md). The [implementation audit](audit/errata-coverage.md) identifies the corresponding code, tests and remaining judgment calls. The [decision index](../DECISIONS.md) records conflicts with [community rulings at the pinned revision](https://github.com/memoriesadrift/cna/tree/7806771d14d85d92ab0642af46b005781e5dd864/rulings). Where a paraphrase differs from an identifiable printed correction, the printed correction takes priority unless it contradicts the chart and worked example.

## Where the corrections still leave a choice

| Cases | Decision and reason |
| --- | --- |
| §§7.12–16, 7.2 | The addenda leave the initiative procedure intact. The [ratings chart, p. 2](https://www.spigames.net/PDFv10/CNA_ChartsBothPlayers.pdf#page=2) resolves a damaged digit. Rommel on the map gives the Axis 6. The Tripoli and Tunisia holding boxes do not count for presence. Resolve ties by rerolling. The winner chooses play order separately for each stage, subject to scenario exceptions. |
| §§11.3, 11.32–35, 11.37 | The printed formula shows a plus before 10 and the [September correction, p. 1](https://grognard.com/scans/CNA%20Addenda%20Sep%2079.pdf#page=1) suggests multiplication. Both fail the worked example. Sum rating × participating strength, divide by 10 and round half up. The example converts 108 to 11. Preserve raw points for flak and the §11.33 small-assault exception. The [summary chart, p. 2](https://www.spigames.net/PDFv10/CNA_ChartsBothPlayers.pdf#page=2) agrees. |
| §§20.63, 20.72, 33, 48, 56.21 | Keep three schedules. The press-time addition commits Axis replacements at least two turns ahead. Axis convoy tonnage and routes follow one turn ahead. The [September correction, p. 2](https://grognard.com/scans/CNA%20Addenda%20Sep%2079.pdf#page=2) gives the Commonwealth one month of lead time and reverses the date used for production. Read the table when planning. This also explains the July planning example for August arrivals. |
| §§29.1, 29.61, 29.7 | The September correction points to §29.1 but then describes a season starting one week later. Use [printed §29.1, p. 41](https://www.spigames.net/PDFv10/CNA_LandGameRules.pdf#page=41), which also agrees with the correction to §29.1 itself. Spring starts March III, summer June III, autumn September III and winter December III. Each ends the week before the next begins. Use the named rows of the [weather chart, p. 6](https://www.spigames.net/PDFv10/CNA_ChartsBothPlayers.pdf#page=6), discarding its turn ranges. Its location reference points to [§29.7, p. 8](https://www.spigames.net/PDFv10/CNA_ChartsBothPlayers.pdf#page=8). |
| §§30.6, 60.45 | The [Commonwealth fleet schedule, p. 31](https://www.spigames.net/PDFv10/CNA_ChartsCWPlayer.pdf#page=31) survives as a heading alone in the Land Game. The chart uses stage/turn order. Its two reinforcement dates are 8.3 and 33.1 in this document's notation. Its opening roster agrees with the corrected §60.45. |
| §§41.65G, 56.25, 56.28 | Treat completion of convoy combat as the end of exposure to attack at sea. Release surviving cargo for use at its scheduled stage of arrival. Otherwise the [September additions](https://grognard.com/scans/CNA%20Addenda%20Sep%2079.pdf#page=2) would let all cargo bypass the expressly allowed choice of arrival stage and the port checks. |
| §§63.2, 64.2 | The [printed scenario, p. 33](https://www.spigames.net/PDFv10/CNA_Scenarios_DupFromAirRules.pdf#page=9) interleaves two endings. The [Axis track on D](https://www.spigames.net/PDFv10/CNA_Maps.pdf#page=4) and [Commonwealth track on E](https://www.spigames.net/PDFv10/CNA_Maps.pdf#page=5) independently place both openings at 102.1. Last Chance ends after 102.3, Long Retreat after 111.1, and both campaigns after 111.3. The last turn is January I, 1943. |

## Press-time corrections by operation

These are the gameplay consequences of the EPUB's [printed addenda](https://www.spigames.net/PDFv10/CNA_LandGameRules.pdf#page=45).

| Cases | Check |
| --- | --- |
| §§3.1, 19.62 | Track attachment and assignment separately. The incomplete sentence about eliminated units makes sense as a rebuilding exception for a printed maximum of one or two points. The recreated unit becomes independent if its old slot is taken. |
| §§3.4, 3.6, 16.51 | Distinguish movable, transport-dependent and emplaced coastal guns. Counter inspection reveals no hidden contents. A patrol may learn approximate strength without a weapon-by-weapon inventory. |
| §§12.0, 12.23, 12.46, 14.0, 14.15, 14.27 | Barrage eligibility follows the rating. Commonwealth warships are identified and trucks lack terrain protection. Resolve anti-armor combat in the non-phasing side's hex. Allow split fire by strength point. Check ordinary ratings before parenthesized ones. |
| §§21.11, 21.63, 21.67 | Exempt headquarters strength from breakdown. When towing part of a group, leave the remaining vehicles in place. |
| §§23.15, 24.79 | Scorpion engineering requires six points and only covers mines. A hex can have one flying-boat site and one other air site. Upgrades consume full construction time and suspend use. |
| §§27.52, 30.36 | A raid can damage a rail hex's pipeline separately. A commando aboard a lost ship is lost with it. |

For roster entry, also check the [counter corrections, pp. 45–46](https://www.spigames.net/PDFv10/CNA_LandGameRules.pdf#page=46) by sheet. In particular the 13th DCL is attached to the 18th Indian Brigade, the 9th Australian HQ lacks engineering ability, and the Tobruk artillery labels affect both counters and organization sheets.

## September corrections by operation

The links point to the relevant printed pages. Use the case numbers for table details and exceptions.

| Cases | Effect on play |
| --- | --- |
| [§4.43a](https://www.wargameacademy.org/CNA/CNA_errata.html) | Add the 42nd RTR arrival at 28.2 and the 32nd Army Tank Brigade withdrawal at 64.2. The 76.2 entry refers back to that withdrawal. |
| [Map D, §§3–4, 8–10](https://grognard.com/scans/CNA%20Addenda%20Sep%2079.pdf#page=1) | Add the D2228–D2328 escarpment. Apply air pins under §41.9. Foot movement has a voluntary 150% cap. Tracks halve terrain cost. Axis rail requires §54.4. Rail travel prevents stage reorganization gains. Tunis and Tripoli arrivals can move immediately. |
| [§§12.44, 14.47–48, 15.56, 15.79, 15.88](https://www.spigames.net/db_pages/ERR_CampaignforNorthAfrica.pdf) | Pin the targeted battalion. Rearward barraging self-propelled guns avoid anti-armor fire. Limit halftrack losses to two points. Fully pinned defenders give zero strength and two shifts right. Check the corrected +4 loss band. Distinguish surrender on assault at −17 from adjacency at −26. |
| [§§16.11, 17, 19.5, 20.3, 21–28](https://www.wargameacademy.org/CNA/CNA_errata.html) | Expand patrol eligibility to L/6s, Stuarts and mechanized infantry. Axis training centers train replacements. Ground support units cost no replacement points. Use §22.34 repair modifiers. Raiders may react after spotting attempts. One guard covers five moving prisoner points. |
| [§§30.55–59, 55–56](https://grognard.com/errata1/cna.html) | Bombardment alone does not bar troop transfer. Inbound troops reduce supply capacity by 10% per stacking point. Check the reciprocal personnel limit at half the port's tonnage. Use §55.3 for permissions. Level G excess may use Tripoli. Coastal shipping can move four Tripoli–Tunis boxes per stage. |
| [§§35.23, 37.31, 39.11, 40.27, 41–46](https://grognard.com/scans/CNA%20Addenda%20Sep%2079.pdf#page=2) | Initial British squadron capacity is 12 ready and four reserve. Major-city bases retain flight rights under enemy adjacency. Repeat interception needs a different hex. Apply convoy losses per cargo type. Airdrops exclude fuel and cost landed units five CP. Use §46.3 flak modifiers. |
| [§§49–54](https://www.spigames.net/db_pages/ERR_CampaignforNorthAfrica.pdf) | Trucks and armored reconnaissance use fuel rate one. Local fuel can extend range. Check §49.4 before assault without fuel. Empty ammunition triggers surrender on assault, including anti-armor. Infantry spends one ammo per participating strength point. A depletion roll of one empties a well. Dump demolition runs from 0% at −1 to 100% at +7. |
| [§§59–63](https://grognard.com/scans/CNA%20Addenda%20Sep%2079.pdf#page=4) | Initial truck loads supplement listed supplies. Count XXI Corps artillery once. Keep only §60.45's first paragraph. Its one battleship, three cruisers and seven destroyers can fire but cannot move until GT 2. Check the recovery and delivery squadron placements, Blenheim type and El Alamein air facilities. |
