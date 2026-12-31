# Errata audit

**Use the planning turn for Commonwealth production.** E-015 preserves the part of the original rule that SPI reversed. The largest other issues in the index are the incomplete combat conversion in E-001, the missing reciprocal port limit in E-030 and the scope of E-046, E-047 and E-052. All 11 table patches apply to their intended cells.

## Evidence and method

I checked the supplied EPUB's press-time addenda first (Land pp. 45–46, EPUB 044–045), then read the [September 1979 SPI scan](https://grognard.com/scans/CNA%20Addenda%20Sep%2079.pdf) against the [Wargame Academy transcription](https://www.wargameacademy.org/CNA/CNA_errata.html) and the [SPI archive transcription](https://www.spigames.net/db_pages/ERR_CampaignforNorthAfrica.pdf). The page numbers in the tables below refer to the **September scan**. It preserves the complete §4.43a transport correction and the three missing Italian rosters on pp. 3–4. The transcriptions omit those rosters.

The [vendored index](../../data/errata/INDEX.md) credits E-036 through E-056 to a 2021 integrated edition. **All 21 have antecedents in the September 1979 scan.** Some later wording includes interpretation. The [supplementary rulings](https://github.com/memoriesadrift/cna/tree/7806771d14d85d92ab0642af46b005781e5dd864/rulings) at the pinned revision are useful for those choices. The original scan takes precedence where it gives a clear answer.

Two omissions are specific to the index. Its companion [port transfer rules](https://github.com/memoriesadrift/cna/blob/7806771d14d85d92ab0642af46b005781e5dd864/rules/90-special.md#L588-L592) preserve E-030's reciprocal limit, and the [convoy rules](https://github.com/memoriesadrift/cna/blob/7806771d14d85d92ab0642af46b005781e5dd864/rules/logistics/50-ports-and-shipping.md#L288-L294) preserve E-052's exception. The E-015 timing error also appears in the [companion production rules](https://github.com/memoriesadrift/cna/blob/7806771d14d85d92ab0642af46b005781e5dd864/rules/70-organisation.md#L445-L454).

I replayed the JSON patches in order against fresh copies of the [base tables](../../data/tables/) using an independent Python reader. I checked pointer targets, list insertion and removal, and the resulting records before comparing complete objects to [the engine's table loader](../../src/setup/scenario.ts). The 30 operations comprise 22 replacements, six additions and two removals. Four separate loader changes explain the remaining differences across those 11 tables and the weapon table. They cover Gladiator fuel, Marder movement, the salt marsh note and the French Marine Battalion at GT 65.3.

**Patch** marks a checked JSON file. Other rows record source findings and adjudications. See the [implementation audit](errata-coverage.md) for checks of the rules, commander orders and scenario starts.

## Land combat and organization

| ID | SPI page and case | Independent finding |
| --- | --- | --- |
| E-001 | 1 · §11.32 | **Incomplete.** The plus sign in [Land p. 19](https://www.spigames.net/PDFv10/CNA_LandGameRules.pdf#page=19) precedes 10. Rating already multiplies participating TOE strength. A literal second multiplication would turn 108 into 1,080. §§11.3, 11.34–35 and the [summary chart](https://www.spigames.net/PDFv10/CNA_ChartsBothPlayers.pdf#page=2) give 11. Total raw products first, divide by ten and round halves up. Retain raw values for flak and for a close assault or probe with both sides below ten raw points. |
| E-002 | 1 · §12.44 | Pin only the battalion equivalent selected as the target. The division marker can represent several such targets. Press §12.46 separately denies terrain benefits to trucks. |
| E-003 | 1 · §14.47 | Use the gun's armor protection. A self-propelled gun barraging from the back position can neither take hits nor absorb damage for other units. |
| E-004 | 1 · §14.48 | Cap halftrack infantry losses at two TOE points for the anti-armor segment, across its attacks. R-177 distinguishes the mounted protection and the accompanying transport loss. |
| E-005 | 1 · §15.4 | Four unsupported tank points rated seven give 28 raw, then three actual, less two for the two started groups of three. The resulting strength is one. The general reduction cap stays four. |
| E-006 | 1 · §15.53 | Already encoded. The first two rows of `assault-size-shifts` put the three- and two-point brigades on the smaller side against a division, with shifts one and two respectively. |
| E-007 | 1 · §15.56 | A wholly pinned defense contributes zero strength and two rightward shifts. That already accounts for §15.51. Do not apply the shift twice. R-013 limits ammunition to committed points. |
| E-008 | 1 · §15.79 | **Patch.** On defender +4, 10% occupies 34–45 between 15% ending at 33 and 5% starting at 46. All 36 ordered dice pairs now give exactly one result. R-023 addresses a separate gap at +2. |
| E-009 | 1 · §§15.88, 6.26 | Cohesion of −17 or worse triggers surrender on assault. Adjacency requires an enemy combat unit moving next to a unit at −26 or worse. R-001 uses cohesion for both tests. |
| E-010 | 1 · §16.11 | Add Italian L/6, Commonwealth Stuart and both sides' mechanized infantry, including Panzergrenadiers, to the existing patrol types. |
| E-011 | 1 · §19.14 | The example keeps the 7th Armoured assignment while attaching the unit to the New Zealand formation. Press §3.1 and September §19.5 keep the two relationships distinct. |
| E-012 | 1 · §20.3 | **Patch.** Removed only the squadron ground support unit (SGSU) conversion row. Its replacement cost is zero. §34.82 still governs entry locations, eligibility and the full-turn delay after enemy destruction. |
| E-013 | 2 · §20.62 | The worked Axis shipment weighs 300 tons. The correction concerns the example and creates no general 50-ton discount. |
| E-014 | 2 · §20.66 | **Patch.** The Italian exclusion now names M 11/39. The M 13/40 remains a separate vehicle with its own breakdown rating. |
| E-015 | 2 · §20.72 | **Disagree on the lookup date.** One month of notice is correct. Read the production band at planning. The independent cross-check and a boundary example follow below. |
| E-016 | 2 · §20.83 | Delete the cross-reference to §20.75. Scheduled reinforcements continue to arrive separately from production under §20.75 itself. |

### Why the production date matters

[Land p. 32](https://www.spigames.net/PDFv10/CNA_LandGameRules.pdf#page=32) §§20.72–73 originally use the arrival date. [September p. 2](https://grognard.com/scans/CNA%20Addenda%20Sep%2079.pdf#page=2) explicitly reverses §20.72. Its verb appears misprinted, so the wording alone is awkward. The [Commonwealth production chart, p. 30](https://www.spigames.net/PDFv10/CNA_ChartsCWPlayer.pdf#page=30) resolves the issue. §20.78B dates infantry by planning and delivers four turns later. §20.78C gives the first and last planning turns. Both A and B end at turn 107, which supplies turn 111 after the four-turn delay. I apply that same date convention to the conflicting phrase in §20.73.

For a truck plan at GT 30 with a roll of one for each class, GT 34 receives **zero light, ten medium and zero heavy**. Looking up GT 34 would give three light, thirty medium and three heavy. This is a useful regression case because the plan crosses the production change at GT 31. The separate Axis schedule in press §20.63 requires at least two turns of notice for replacements.

## Engineering, weather, transport and reinforcements

| ID | SPI page and case | Independent finding |
| --- | --- | --- |
| E-017 | 2 · §22.8 | The note in `vehicle-repair` correctly leaves modifiers to §22.34. One major-city fortification level lost adds one, two or three lost add two. Sufficient damage outside a major city instead disables that facility for the stage. |
| E-018 | 2 · §22.34 | Remove the stray reference to §22.35 when computing damage modifiers. The requirement to spend supplies before attempting repairs in §22.35 still applies. |
| E-019 | 2 · §23.11 | Engineers lose access to parenthesized strengths when stacked with friendly combat troops. They can still enter a friendly-occupied hex under enemy control. |
| E-020 | 2 · §24.15 | §24.12 exempts construction units from both road and track stacking. Normal hex limits remain. |
| E-021 | 2 · §24.72 | Commonwealth SGSUs and engineer-capable HQs can build airfields and flying-boat basins. Press §24.79 limits each hex to one facility of each family and closes a facility during upgrading. |
| E-022 | 2 · §25.15 | Use §22.34 to resolve damage to repair facilities. |
| E-023 | 2 · §21.12 | Verified `weapon:it:m-13-40` has a one-column right shift in `weapon-systems`. The cited `breakdown-adjustments` table explains the notation. |
| E-024 | 2 · §29.1 | Roman numerals denote weeks. The `seasons` rows start in week III of March, June, September and December, as in [Land p. 41](https://www.spigames.net/PDFv10/CNA_LandGameRules.pdf#page=41). |
| E-025 | 2 · §29.61 | **Patch.** §29.61 refers back to §29.1 but its parenthesis starts spring one week later. Prefer the explicit §29.1 correction and printed dates. Keep the probabilities on the [named rows](https://www.spigames.net/PDFv10/CNA_ChartsBothPlayers.pdf#page=6). GT 1–12 are autumn, 13–24 winter, 25–36 spring and 37–48 summer. Repeat through GT 111. Each of the 111 turns and 36 ordered dice pairs per turn has exactly one result. |
| E-026 | 2 · §27.16 | Re-form under §27.13 after the four-turn interval. The corrected example runs from GT 55 to GT 59. Its old month labels came from an abandoned calendar. |
| E-027 | 2 · §27.36 | A spotting attempt opens the raider reaction opportunity even on failure. |
| E-028 | 2 · §27.88 | Use §27.32 for the hidden-movement reference. |
| E-029 | 2 · §28.17 | Moving prisoners need one guard point per five prisoner points. A stationary detention camp still needs one guard point. |
| E-030 | 2 · §§30.5, 30.55–59 | **Incomplete.** Inbound personnel reduce stage supply capacity by 10% per stacking point (SP). Outbound personnel have no such effect. At half or more of supply capacity, a port accepting more than one SP must also cut inbound personnel capacity by at least a third. One-SP ports are exempt from this second cut. Barrage alone permits transfer. Use §§56.0, 55.2 and 55.3 for the corrected references. R-080 supports the stage period. |
| E-031 | 1 · §8.37 | **Patch.** Footnote 4 moves from swamp to major city. Track cost halves the hex's terrain cost. The existing breakdown halving and footnotes 7–8 survive. See the independent salt marsh correction below. |
| E-032 | 2 · §54.17 | **Patch.** Checked both demolition endpoints against their die labels. The −1 row gives zero destruction and +7 gives 100%. |
| E-033 | 1 · §8.71 | §54.4 provides the Axis exception. Require at least five contiguous controlled rail hexes and active rolling stock. The exception does not authorize new Axis construction. R-071 distinguishes full logistics from R-005's Land Game load rule. |
| E-034 | 4 · §60.45 | R-095 gets the fleet and timing right. One battleship, three cruisers and seven destroyers can fire immediately and first move at GT 2.1. Its schedule citation is wrong. Use [§30.6, Commonwealth p. 31](https://www.spigames.net/PDFv10/CNA_ChartsCWPlayer.pdf#page=31). The old §30.59 points to port capacity. |
| E-035 | 1 · §4.43a | **Patch.** Checked the final schedule after both insertions. The 42nd RTR arrives at 28.2 with four medium trucks. The 32nd Army Tank Brigade withdraws at 64.2 with transport 20/15. Its return at 76.2 refers back to 64.2. These are zero-based rows 67, 177 and 208. The complete schedule stays chronological. |

## Air, supply and shipping

| ID | SPI page and case | Independent finding |
| --- | --- | --- |
| E-036 | 2 · §46.4 | **Patch.** The [§46.3 notes, common charts p. 13](https://www.spigames.net/PDFv10/CNA_ChartsBothPlayers.pdf#page=13) govern other missions. Count each full dozen bombers and transports beyond the first. Counts 23, 24, 35 and 36 give shifts 0, 1, 1 and 2. The ten-column chart saturates at nine shifts. Tested 1–240 aircraft. R-192 supersedes R-113. |
| E-037 | 2 · §50.2 | **Patch.** Ordinary infantry now spends one ammunition point per TOE point used in close assault. The adjacent two-point line for machine-gun infantry, heavy weapons, armor and guns remains. R-179 identifies infantry subtypes. R-194 carries these rates into initial loads. |
| E-038 | 2 · §50.12 | Anti-armor or close assault triggers ammunition surrender. Barrage and enemy control alone do not. R-191 supersedes R-050. Apply the usable same-hex ammunition test with §50.15, which excludes cargo still on second- or third-line trucks. |
| E-039 | 2 · §35.23 | The correction settles the initial Commonwealth capacity at 12 ready and four reserve. The chart's broad year bands conflict with the explicit July 1941 transition in [Air p. 6](https://www.spigames.net/PDFv10/CNA_AirGameRules.pdf#page=6). Use 18 and six from July. R-193 supersedes R-116. |
| E-040 | 1 · §8.86 | Reinforcements and replacements can leave the Tunis or Tripoli box during the stage they arrive. |
| E-041 | 1 · §8.73 | Rail travel prevents reorganization credit for that stage, even when the train moves only one hex. |
| E-042 | 2 · §§37.31, 39.11 | The exception removes the adjacent-enemy restriction at major-city facilities. Other flight requirements, including weather and aircraft readiness, still apply. |
| E-043 | 2 · §42.47 | An airdropped unit starts on the ground with five capability points already spent. The neighboring §42.46 clarification prohibits dropping fuel. |
| E-044 | 2 · §40.27 | A surviving mission can be intercepted repeatedly along its route. Each interception must be in a different hex. |
| E-045 | 2 · §41.31 | Level-two field fortifications outside a major city permit personnel bombing with one column left. A major city must first fall to fortification level one or lower. |
| E-046 | 2 · §41.35 | **Too narrow.** Round each type of lost supply upward as well as the losses of unattached trucks. Rounding only the total can leave small stocks untouched. |
| E-047 | 2 · §41.65G | **Timing judgment.** Finishing the convoy attack sequence settles sea exposure for all shipments. Preserve each shipment's assigned landing stage under §56.25. §56.28 releases cargo when it actually arrives and can unload. Immediate release of all future stages would defeat E-052. |
| E-048 | 2 · §49.1 | **Citation correction.** The rate of one for trucks, reconnaissance units and armored cars comes from §49.1. §49.13 limits its movement note to land units. §49.18 separately allows fuel trucks to consume cargo. |
| E-049 | 2 · §49.14 | Tank capacity limits onboard storage. A legal local source can fund a longer move when the required fuel is spent for that segment. R-043 rounds capacity to whole five-point movement blocks. |
| E-050 | 2 · §49.4 | Out of fuel, truck infantry must dismount to close assault and uses foot movement. Mechanized troops, tanks, armored cars and reconnaissance units cannot initiate either type of assault. Defense retains normal strength, with two shifts favoring the attacker against unfueled tank types. |
| E-051 | 2 · §55.3 | Convoy level G permits otherwise unhandled excess at Tripoli. Other ports retain their normal limits. §55.11 also directs shipping permissions to the chart. |
| E-052 | 2 · §56.25 | **Missing exception.** Allocate tonnage among that turn's stages only where no other rule already fixes the stage. The original lane and port commitments remain binding. |
| E-053 | 4 · §56.31 | Four Tripoli–Tunis boxes per stage is the Axis coastal shipping rate. R-025 distinguishes §56.32 ship movement in the truck convoy phase from Commonwealth tactical transfers. |
| E-054 | 4 · §56.29 | Optional. Keep the historical total of each letter. A given letter above B cannot occur twice in succession. The suggested early Italian choices are advisory. |
| E-055 | 1 · §§4.4b, 4.44c | **Patch.** Verified Z.506B range 110, Bf 109E without D, and Bf 110 fighter maneuver 32 at night and 30 by day. Under R-197, apply no further daytime penalty to this fighter row. The fighter-bomber variant is separate. The patch omits the Gladiator correction in §4.44a. |
| E-056 | 2 · §41.5 | **Patch.** Checked [common charts p. 12](https://www.spigames.net/PDFv10/CNA_ChartsBothPlayers.pdf#page=12). Barrage bands are consecutive pairs from 1–2 through 19–20, then 21+. Tested 1–240 points and compared every bomb and torpedo heading to the original table. The renamed target is flak destruction. |

## Corrections outside the patch set

These checks matter when loading the vendored data directly or evaluating the supplementary rulings.

| Evidence | Finding and decision |
| --- | --- |
| [September p. 1](https://grognard.com/scans/CNA%20Addenda%20Sep%2079.pdf#page=1) §§4.44a, 4.47, 4.49 | After the JSON patches alone, Gladiator Mk II fuel and Marder III movement are still null. The loader supplies one and 25 respectively. The base weapons already include the 7.62 cm Pak(R) movement of 15, A9 protection of one and the corrected Pz IIIE ratings. |
| §8.44, EPUB 014 | The vendored salt marsh footnote reverses the exception. The loader's separate footnote permits light trucks, reconnaissance and motorcycle infantry off-road, requires a road or track for other vehicles, and bars motorized or armored assault into a defended salt marsh. |
| §4.44b(3), [Commonwealth p. 4](https://www.spigames.net/PDFv10/CNA_ChartsCWPlayer.pdf#page=4) | The French Motor Marine Company starts deployed. The printed GT 65.3 reinforcement is a different unit, the Marine Battalion with five medium trucks. The loader changes the unit identity while keeping its transport. |
| §4.44b(6), [Axis p. 22](https://www.spigames.net/PDFv10/CNA_ChartsAxisPlayer.pdf#page=22) and [p. 28](https://www.spigames.net/PDFv10/CNA_ChartsAxisPlayer.pdf#page=28) | **SPI's own code descriptions are reversed.** Both roster and correction print `x` for 362 Artillery Battery. The characteristics chart makes `x` an eight-point anti-tank battalion and `w` a one-point artillery company. The single 17 cm gun, sister battery 364 and stated purpose of the correction support using the artillery profile for 362. Keep the original code for provenance. |
| Press §§3.61–62, 21.11, 21.63, 23.15, 24.79 | The index does not inventory every press-time rule. Preserve intelligence limits, HQ breakdown exemption, partial towing, the six-Scorpion threshold for mine work and separate facility limits. |
| [September p. 2](https://grognard.com/scans/CNA%20Addenda%20Sep%2079.pdf#page=2) §§41.65B, 41.67, 52.13 | Convoy reconnaissance aircraft alone get the special immunity. Apply convoy losses to each cargo type. A well depletes on one, and a major city or oasis can supply the amount carried. |
| [September p. 4](https://grognard.com/scans/CNA%20Addenda%20Sep%2079.pdf#page=4) §§59.45, 60–63 | Truck loads can supplement scenario stocks. R-194's starting fuel and ammunition for individual units are a separate judgment. Count XXI Corps artillery once (R-094). The German recovery squadron starts in Tripolitania in §61 and Benghazi in §§62–63. Place three Commonwealth delivery squadrons in Cairo in §§62–63. Crusader's 142 aircraft are Blenheim IV (R-170). §63 gives the Allies two additional airfields and Degheila one SGSU. |
| §63.2, [map D](https://www.spigames.net/PDFv10/CNA_Maps.pdf#page=4) and [map E](https://www.spigames.net/PDFv10/CNA_Maps.pdf#page=5) | Both turn tracks resolve the garbled scenario text. Start both scenarios at 102.1. Last Chance ends at 102.3. Long Retreat ends after 111.1, one stage later than R-108's 110.3. |
