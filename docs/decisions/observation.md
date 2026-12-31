# What each commander may see

A bot receives the result of `match.port(side).view()`. The host keeps the match, its random stream, complete state and replay log. Each observation is a detached JSON value. It includes the public clock, weather, map control and result, the commander's own records and a separate view of enemy counters. The map API supplies printed geography. The engine resolves adjacency, crossing, stacking, control, supply and eligibility using the complete position.

I checked the [September 1979 errata index](../../data/errata/INDEX.md) and the [accepted rulings at the data revision](https://github.com/memoriesadrift/cna/tree/7806771d14d85d92ab0642af46b005781e5dd864/rulings). The limited intelligence rules come from the supplied EPUB's Addenda, page 044, §§3.6–3.62. Those sections make information private unless a rule grants access. The separate September corrections include E-027 and E-028 on hidden movement.

## Counters and map information

- **§§3.62, 4.25, 19.12, 19.41 and R-188.** A commander can inspect a visible counter's designation, type and printed stacking points. A combined formation has one face. Attachment lists, equipment, actual strength, reserves, cohesion, supplies, projects and orders belong to the owner. An absent command marker has no visible hex. A warship on station is identifiable by name under the §12.23 Addenda.
- **§§10.16, 10.34 and E-001.** During movement the phasing side can see which adjacent hexes project control at its occupied hexes. The engine computes that answer from the map and current units. Raw defense, ammunition and battalion totals stay in the engine. It also checks the holding barrage requirement. A commander can choose a target using the information in the barrage list.
- **§§8.51–56 and R-139.** A reaction shows the approach hex, any assault declaration and the responder's own eligible counters. The engine checks control before the approach. The mover gets no list of eligible defenders.
- **§§54.34, 54.46, E-033 and R-072.** Both sides see the declared monthly rail closure. The Axis alone sees how much rolling stock it activated and which sections can draw on it. Each player sees the paths already traveled by their own trucks.
- **§§3.62, 20.42.** A landed replacement marker has a public hex. The temporary record used to resolve its defense would disclose its type and link it to the production ledger. Omit that record from opposing counter faces and show a single replacement location throughout the stage.
- **§§26.23, 27.32–44, 27.88, E-027 and E-028.** An unrevealed mine marker shows its owner. Sort sites by hex so setup insertion order cannot identify the dummy counters. Show hidden raiders and an escorted SAS unit to their owner. An entering enemy gets the permitted search opportunity. E-027 allows reaction after a search attempt and E-028 points the escorted SAS rule to hidden movement.
- **§§3.62, 21–22, 52.14–16, 53.11–13 and 54.12.** Show enemy convoy, wreck, abandoned truck, guard and camp locations without quantities or internal identifiers. First-line trucks are part of their formation. A dump and a dummy dump have the same public marker. Track each side's own well attempts separately from whether it knows about depletion or poison. Omit empty sites created by a private lookup.

## Orders and reports

- **R-143, R-182 and R-188.** Both sides see public dice and the combat table result. Only the owner sees applied losses and disorganization. A blind barrage uses a class, hex and ordinal. Its reported count includes dummy armor. Keep the ordinal-to-counter mapping private even from the firer. Identified patrol claims and genuine contacts use the same designation and hex format. A difference between the count and visible faces can suggest a dummy under R-188.
- **§§32.63–65, 42.53, 47.63 and R-144.** Commonwealth shipping intelligence is limited to announced lanes, detection reports and public attack results. Successful air searches give a size band in detailed logistics or aggregate categories in simplified air play. Exact manifests, tonnage, replacement lists, actual sinkings and future sailing choices remain with the Axis.
- **§28.14 and R-145.** Prisoner markers have a public hex. Both parties learn how many prisoners escape or are recaptured. Between transfers the controlling side alone sees the current count. The captor receives no unit record or list of other units present.
- **§§3.62, 34.71–74, 37.13, 40.27 and 40.33.** Air deployment shows one counter per class at a target, separated by day and night. An undefended land target sees the kind of bombing or strafing mission. A scramble remains secret until deployment closes. Retain the deployed counters after aircraft losses. Detailed encounters use the side's own combat reports. Do not infer current plane counts from the roster or disclose enemy routes, targets in planning, grounded planes or pilot records.

## Verification

The [observation tests](../../tests/observation.test.ts) compare positions with different private data, check that changing a returned view cannot change the game, and scan both players' complete Last Chance setup views for private enemy IDs in keys and values. The comparison includes serialized site order. During play the engine keeps both armies' artillery in one ledger and stores an opening snapshot for air transport. Filter the guns by owner and require a freight source to have the same owner now and at the start of the stage.

Run the extended scan to check all scenarios and modes at setup, then verify both views after every decision of a full Last Chance match. The audit replays the log and compares complete positions and final observations. The ID scan permits disclosed contacts, including spotted raiders, and captured aircraft. It complements the focused tests for hidden amounts and orders.

```sh
CNA_AUDIT_VIEWS=1 node --test tests/observation.test.ts
```
