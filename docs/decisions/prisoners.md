# Prisoners, guards and surrendered matériel

I checked the supplied EPUB's addenda, the [September 1979 errata](https://www.spigames.net/db_pages/ERR_CampaignforNorthAfrica.pdf#page=2), the [corrections index](../../data/errata/INDEX.md) and the [pinned CC0 rulings](https://github.com/memoriesadrift/cna/tree/7806771d14d85d92ab0642af46b005781e5dd864/rulings). I used the [RulesPal transcription](https://www.rulespal.com/campaign-for-north-africa/rulebook) to check the poorly scanned §8.89 table and city names.

## Commander actions

| Order | Choice |
| --- | --- |
| `prisoners.surrender` | Own `hex`, adjacent enemy hex `to`, optionally a visible `recipient` and ordered `weapons` or `trucks` lists. Each row identifies a `unit` and `points`. Set `augmentation` for attached anti-tank guns. |
| `prisoners.detail` | Select an infantry `unit` to detach one guard. |
| `prisoners.return` | Select an unused `guard` to rejoin its original unit. |
| `prisoners.secure` | Select an incoming `party`, optionally a number of `points`, a `path` of up to three hexes and whether to form a `camp`. |
| `prisoners.camp` | Mark a guarded `hex` with more than five stationary prisoners. |
| `prisoners.escort` | Select `guards` and a `path`, optionally a `truck`, `camp` and `parties` list of `party` IDs with optional `points`. |
| `prisoners.transit` | Select the same column and a destination `to` of A2802 or Tripolitania in place of the path and camp. |
| `prisoners.escapeMove` | Select an escaped `party` and a `path` toward safety. |

A party's side is its original army. The captor handles intake and detention. The original army handles escapees. The engine supplies terrain, ZOCs, costs, dice and mandatory consequences. Internal events used in isolated rules tests are outside the commander API.

## Capture

- Under §§3.36 and 10.29, an isolated counter with no combat ratings falls to a real enemy ZOC. A parenthesized defense, added anti-tank guns or combat escort can prevent this. A bare HQ falls even to a ZOC created by reaction. Its staff yields one prisoner even at zero TOE. A depleted combat counter yields none (R-164). An isolated §22.63 delivery squadron is eliminated and scheduled to return. Ground-crew and command rules separately govern evasion under §§35.12 and 31 (R-138, R-140). An SGSU makes no replacement or prisoner points under E-012. The air rules handle its grounded aircraft.
- Movement and assault apply E-009's different cohesion thresholds of −26 on approach and −17 on assault. E-038 and R-191 supersede R-050 on ammunition surrender. The assault itself is required. Patrols also use the same prisoner ledger under §16.33.
- §§17.51–56 surrender the entire location including landed replacements and attached trucks. Combat steps b–f, from barrage planning through close assault, and unresolved patrols block voluntary surrender. Each unit must be able to cross the side. This excludes emplaced guns. The receiving combat unit must spend two CP. Without a named recipient the first eligible counter receives the surrender. For an involuntary capture with several possible receiving hexes, use a captor on site, then a participating neighbor, then another adjacent combat unit, in stable game order. This settles simultaneous effects without pausing for R-152's choice of location.
- The surrendering commander may attempt to destroy mobile tanks and guns, and separately first-line trucks. One seeded die per selected class gives 10% or 20% per pip above one respectively. Round down once per class and apply losses in selection order. Pool surviving carried stock before converting one third of ammunition and half of stores, rounding both up (R-051). Respect the capacity of the receiving dump or a new legal cache. Excess is lost. Dumps at the surrender site change hands there.
- §§15.86, 17.51, 22.5 and 28.3 follow R-152. Intact equipment becomes ready replacements immediately. Mixed weapons retain their models. For §§3.34–35 an HQ's organic guns and tanks are separate from its staff. Only wrecks and breakdown markers go through repair. Each infantry-type point, including unarmored reconnaissance, yields one prisoner. An armored car gives two reconnaissance points. The §19.86 restriction on captured guns and §32.81 removal of captured Axis anti-aircraft guns still apply.

## Detention and movement

- §§28.12–17 allow one free transfer along passable, unoccupied steps outside enemy ZOCs. The limit is forty per hex. At phase close, use guards on site or look up to three hexes away for a guarded location or departure point. Form a camp for more than five. Any excess escapes. The default never consumes an infantry point to form a guard.
- E-029 corrects the moving ratio to one guard per five prisoners or fraction. Apply the same ratio to stationary groups without a camp. A camp needs one guard. Guards have one TOE, ten CP, 0/1 assault ratings and company stacking. They inherit expended CP, cohesion, morale and up to one ammunition point. An unused guard can restore its original counter without restoring spent CP. Tobruk and Fox start with ten Italian prisoners and one armed Commonwealth guard at Benghazi (§§61.36, 64.3, R-194).
- Convoy movement allows eight CP on foot cumulatively per stage. Apply E-031 track costs. Truck seating includes guards, who pay two CP each to load and unload. These guards provide combat escort under §27.59. The column stops at the first hostile minefield to reveal it and resolve §26.25 before another leg. A march cannot deliberately leave prisoners unguarded. Guards can react or retreat without them. Recheck coverage immediately after movement or losses.
- §28.16 names Sirte, absent from the §8.8 boxes. R-132 uses Tripolitania via the A2802 road, three full stages on foot or one by truck. The free transfer cannot skip this journey. Commonwealth departures use every Alexandria and Cairo hex. At departure remove prisoners permanently.

## Supply and escape

- §§28.15 and 51.12 with R-053 charge one store per started group of five in each hex at the first supply opportunity each stage, before other stores. Later arrivals first eat next stage. Guards cost two per week (§51.17). Use the local oasis or nearest stocked friendly dump by hex distance, ignoring enemy lines. Western locations measure from the road gate plus their slow transit stages. Controlled Commonwealth bases under R-190 win equal distances, with dump ties by ID. Where all sources are exhausted, release only the uncovered excess. The rules forbid killing prisoners and give no alternative shortfall procedure.
- §§28.23–26 and R-145 reveal counts to both armies on escape and recapture. Between transfers only the controlling player knows strength. Each controller has a separate ID sequence so gaps cannot disclose the opposing roster. A stationary former captor cannot recapture automatically, even by detaching or returning a guard. Entry by another enemy unit can. Escapees are never combat targets.
- At escape, search eight foot CP for friendly units ignoring enemy occupation and ZOCs. Otherwise each chosen step must reduce the minimum terrain cost to a friendly unit or controlled major city. Rescue returns untrained infantry to Cairo or Tripoli after four game turns at the same stage. This interprets one month as four weeks.
- §28.24 gives no water quantity. Use one point per escaped party each stage, doubled in heat. Check local supplies, including intermediate movement hexes, connected pipelines and finite well draws (R-020, R-061, R-062). A dry party loses 10% rounded up at stage end. Games without logistics omit physical food and water charges.
