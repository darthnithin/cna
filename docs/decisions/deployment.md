# Opening land deployments

[Deployment code](../../src/setup/deployment.ts) expands the four printed opening positions for all eight scenarios. The Italian Campaign and full Campaign use the Graziani opening. The Desert Fox campaign uses the Tobruk opening (R-104). The Long Retreat uses The Last Chance's opening. The engine keeps the [scenario transcriptions](../../data/scenarios) and [organization at arrival sheets](../../data/oa) unchanged.

I checked the [September 1979 SPI errata](https://grognard.com/scans/CNA%20Addenda%20Sep%2079.pdf), the [errata index](../../data/errata/INDEX.md), the EPUB's Addenda and the [rulings at the pinned data revision](https://github.com/memoriesadrift/cna/tree/7806771d14d85d92ab0642af46b005781e5dd864/rulings). Some SPI roster corrections have no E-number in that index. Their case numbers below identify the source. The direct SPI correction takes precedence where a ruling conflicts.

## Shared rules and default choices

- **§§4.42–44, 59.2, E-035, R-096, R-100.** Explicit placements take precedence over later arrival dates. A parent brings its eligible subordinate tree from the corrected reinforcement schedule, with the O/A dates filling gaps. Reserve each named counter before expanding a parent so a detached or reassigned battalion cannot appear twice. The engine distinguishes assignment, which can span hexes, from attachment, which requires the same hex (E-011). A revised roster replaces the original component list. Initial exceptions to formation limits are marked under §59.2.
- **§§9.14–16, 9.25–28, 59.2, R-136, R-141, R-142, R-189.** Place the fixed groups first. For choices, keep physical formations together where possible, use the scenario's enumerated triangle and shortest-path areas, check land, nationality constraints, opposing occupants, company counts and effective stacking. Choose nearby operational bases for unrestricted artillery and rear units. A named city includes every hex on its map entry. Training and instructor placement share a training center. The only forced land overfill in the tested openings is seven independent Italian artillery counters at C4507 in Crusader. It has no legal same-hex parent. The [movement rules](movement.md) restrict increases and retire the exception as the stack shrinks.
- **§§32.8, 47, R-114.** Keep AA in both air modes. Suppress counters and weapon points as directed by §32.8 in the modes without aircraft. The truck ledger retains each original group index, including rows emptied by this rule.
- **§§27, 30, 31, R-135, R-147, R-151.** A deployed raider is an independent, already formed counter. Rommel occupies the DAK headquarters' hex at the Tobruk start and the 21st Panzer headquarters' hex in later starts. His command register avoids counting him as a combat unit. The San Giorgio's fixed gun and port blockage use the fleet and port registers. The September additions in §§61.41, 62.31, 62.41, 63.31 and 63.41 for delivery and recovery squadrons use the breakdown setup.

## Commander choices

During setup, each commander sees their own `view().deployment` rows. The row's `unitIds` identify the counters and its `hexes` give the printed area. Rows may also show a minimum distance (`apart`), an even split (`splitEvenly`), eligible headquarters (`hosts`), or permission to place `rommel`. The areas are independent of hidden enemy information. The engine checks a proposed arrangement on the actual board. Passing keeps the current positions and locks that commander's choices.

For example, the following [setup order](../../src/play/deployment.ts) swaps two of the four Italian divisions in Race for Tobruk. Each keeps its subordinate units, trucks and loads. The simultaneous swap leaves the four division locations equally far apart.

```json
{
  "actor": "axis",
  "name": "setup.deploy",
  "data": {
    "placements": [
      { "unit": "unit:it:17th-pavia-div-hq", "hex": "A2205" },
      { "unit": "unit:it:25th-bologna-div-hq", "hex": "A2006" }
    ],
    "rommel": "A1716"
  }
}
```

- **§§3.6, 19.4–5, 59.2, E-011, R-135, R-189.** Listing any member moves its whole physical formation. To detach a subordinate, include `"attachTo": null` on that subordinate's placement. To change its parent, supply the new parent's ID instead. Detachment leaves its historical assignment intact. The engine detaches first, places all groups, then checks the new attachments and both ends of each move. Every member retains its own printed area. An order cannot create a new stacking exception. Rommel's optional separate `rommel` hex must contain a German counter after the changes.
- **§§8.37, 8.44–45, 59.2, 59.42–45, 63.35, 63.82–83, R-162, local judgment.** A setup order costs no movement points. For a discretionary placement in a swamp, salt marsh or desert, require a legal approach for each counter and its vehicles using the map's actual roads, tracks, railroads and hexsides. Fixed sites, opposing occupants, supply counters and air installations stay protected. Moving away restores underlying control, including separate railway ownership. The engine checks both sides' chosen works, the supply front and convoy sites after the order. For a convoy that would lose its only supporting combat unit, move the convoy with `setup.convoy` first or keep another supporting unit there. The engine leaves sealed enemy choices intact.
- **§§17.35, 60.41, R-150, local judgment.** Keep a trained instructor with the opening trainees. If a different center is chosen without the original instructor, use the first qualified battalion there in roster order. Reject a placement leaving any trainee without such a battalion. A refitting tank counter in §61.32 keeps its broken-down vehicles and their fuel at the counter's chosen starting hex.
- **§§61.41, 62.41, R-136, local judgment.** Measure the required separation between all occupied hexes of different printed divisions, including detached elements. For Trieste, count the O/A counters in each of the three named hexes and permit a spread of one counter. Its trucks follow the formations they serve. For III(M) and LII(M), the printed permission to use any Italian infantry division covers motorized and semi-motorized divisions, including Savona on either side of the frontier inside its triangle. The general Libya label in the transcription supplies no further printed limit. Each tank battalion must remain attached to an eligible division under §19.5.

## Graziani, Italian Campaign and Campaign

- **SPI §4.44b, §§60.31, 60.41, R-094, R-096.** Include Cirene and Marmarica now and leave Sirte for its scheduled arrival. Assign the 1st Buffs and 1st Hampshires to the Matruh Garrison. The French Motor Marines begin at C3926. Count 4/1AR and XXI Corps artillery once each. For the two Autoblinda 40 points choose trained replacements at Tobruk. The 6th Australian Division begins at its lower morale in Cairo with the trained 1st Welch as instructor. It receives no advance training credit.
- **§§9.16, 60.31.** The minor garrison O/A notes identify EGUG with el Grein and both Soluch counters with A4130. X Corps artillery is separate. The Benghazi map entry gives A4827. The “HQ” designation at Tobruk places the Libyan Tank Command headquarters alone. Its component regiments and attached tank battalions keep their separate listed locations.

## Race for Tobruk and Desert Fox

- **SPI §61.38, R-096, R-103, R-159.** The September correction identifies “ARTR” as 4 RTR, superseding R-103's treatment of that abbreviation. Assign 4 RTR to the 4th Armoured Brigade for the opening refit. Place 5 RTR with 6 RTR and the 3rd Hussars at A2022 as in R-103. The 7th Armoured Division's release limits apply to 4 RTR. Section 27.71 and R-183 identify Layforce as A Battalion of the Special Service Brigade, placed at Alexandria.
- **§§61.31, 61.41, R-136, R-147.** Compare hex-center eastings with El Agheila, accounting for the half-column offset on odd rows. Use four mutually separated division positions between Ras el Ali and Nofilia. The Italian O/A attachments accompany their formations under §61.41. The six missing Sabratha infantry battalions remain eliminated and eligible for rebuilding, with their parent headquarters in Tripoli. Use the first two numbered German oasis companies at A1318 and A0817 and the third with the German main body. LRDG 1 begins visible at Jalo without a donor loss.

## Operation Crusader

- **§§62.31–32, R-105.** The O/A abbreviation 1 RNF supplies the named Northumberland Fusiliers. Read “12/15” as 2/15 Australian, the matching battalion of the 20th Brigade alongside 2/13, at the specified four TOE. The King's Own takes the Argylls' place in the 16th Brigade. The 4th Armoured Brigade is independent, the 22nd assigned to 7th Armoured. The 7th South African reconnaissance counter is detached at Giarabub.
- **§§62.41–42, R-096, R-106, R-136.** The 104th Rifle Regiment at C4216 includes its headquarters, II/104, 8 MG and 708 Heavy Weapons even though 708 is dated later on its sheet. The printed composition of 90th Light leaves just its HQ and 613 Flak together, excluding the 900th Pioneer. IV Genova is the O/A's IV Genoa machine-gun battalion. I(L) and II(L) begin attached to Ariete. Choose Pavia and Bologna for III(M) and LII(M). Distribute Trieste's regiments and support across B4432, C4303 and C4102 as evenly as possible.

## The Last Chance and The Long Retreat

- **§63.41, German O/A 300th Oasis Battalion, note a.** The Axis can choose any four of the thirteen independent companies with `setup.oasis`. Use four distinct company numbers in deployment order. The default is 1, 2, 3, 4. The battalion has no operational HQ. All thirteen companies share the same r profile and arrived before the opening. Changing numbers preserves each existing slot’s location, attached trucks, stock, assignments and other setup choices. The September sheet and indexed rulings supply no further constraint.

- **§§59.2, 63.31, R-146, R-189.** Rejoin co-located components for the named armoured divisions. At E2701 use §59.2's permission to reorganize in place. Reattach the 5th Indian Brigade and 1st Field to 4th Indian headquarters and use its two additional attachment slots for 11th and 32nd Field. The resulting stack is legal without an exception.
- **§§63.41–42, 63.77, local judgments.** Place the detached 12th Bersaglieri and its trucks at D3133. The printed E3133 would put the regiment deep in the Nile Delta. D3133 adjoins its parent Littorio division at D3232 and carries an Axis minefield. The named XXIV Corps artillery has no O/A entry or counter. Use XXV, paired with XXVI on the counter sheet. The 21st Artillery Battalion is the remaining member of Littorio's 3rd Articelere grouping with no separate HQ. Place its two substitute tank battalions under the 133rd Tank Regiment, and Ariete's LII(M) under the 132nd.
- **§63.41, R-176.** The 21st Panzer inherits the 5th Light's remaining units, with II/155 replacing I/75. The 104th is assigned but separately deployed. The 200th starts detached without a separate listed hex, so keep it at D2831 as a separate stack. Place the 155th Artillery HQ independently as the scenario directs, along with its subordinates, Arko 104, both African artillery HQs, all other independent German artillery and AA allowed by mode, the first four oasis companies and the naval engineers. Use D3029 behind the Axis front as the center for the discretionary rear placements.

The [deployment tests](../../tests/deployment.test.ts) check all 32 opening rosters, corrected identities, placement areas, physical parent links and stacking. They replay changed openings in every scenario and exercise rejected orders, instructor changes, tank markers, convoy dependencies and simultaneous exchanges.
