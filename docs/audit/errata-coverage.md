# Errata implementation coverage

The [source audit](errata.md) explains the adjudications. This companion check follows the [56 entries](../../data/errata/INDEX.md) into the [commander registry](../../src/play/registry.ts), rules, setup and tests. A successful table lookup alone cannot show whether a player reaches that behavior. In particular the calendar and several combat calculations use their own formulas.

**Test** means a regression or an independent probe exercised the key behavior. **Code** means I traced the implementation and found only adjacent or partial test evidence. A test of one branch does not certify the entire rule. The names in the last column identify files under [tests](../../tests/) and a test title fragment or case number. *Probe* identifies a separate in-memory check described below. The gaps found in E-019 and E-050 were corrected and retested during this audit.

## Land combat, production and engineering

| ID | Status | What the engine does | Evidence |
| --- | --- | --- | --- |
| E-001 | Test | [Charts](../../src/charts.ts) `actual` rounds after summing. [Combat](../../src/rules/combat.ts) `engage` preserves the small-force exception. | charts §11.3 and combat §11.35 mixed guns |
| E-002 | Test | `applyBarrages` sets the target counter's pin and records it for removal at segment end. | combat §§12.44, 15.56 and barrage probe |
| E-003 | Test | `validate` excludes back positions. `armorTargets` and `armorProtection` use the committed model's protection. | combat §12.1 and 408 Battalion probe |
| E-004 | Test | `assignDamage` subtracts prior halftrack losses for that side in the segment. [Automatic allocation](../../src/play/combat.ts) `absorbArmor` uses the same limit. | I/104 probe, oa R-177 |
| E-005 | Test | `combinedArms` charges each started group of three unsupported points, up to four. | charts §§15.4–5 checks the exact four-tank example |
| E-006 | Test | `sizeShift` reads the two brigade sizes as the smaller formation against a division. | charts §§15.4–5 checks every row in both directions |
| E-007 | Test | Pinned defenders cannot commit strength. `engage` gives their attacker the two-column shift once. | combat §§12.44, 15.56 and barrage probe |
| E-008 | Test | `assault` uses 34–45 for defender 10% at +4. | charts E-008 and all 23,328 paired outcomes |
| E-009 | Test | `reveal` checks the −17 assault threshold. [Movement](../../src/rules/movement.ts) checks −26 on an adjacent combat move. | movement E-009 and assault threshold probe |
| E-010 | Test | [Patrol preparation](../../src/play/recon.ts) counts the selected model, including L/6 and Stuart. Mechanized infantry are eligible through the halftrack profile. | recon §§16.11–22 and E-010 |
| E-011 | Test | [Organization](../../src/rules/forces.ts) `attach` and `settleAssignments` maintain separate assignment and attachment relationships. | forces §19.14 and detached assignments |
| E-012 | Test | [Air arrivals](../../src/setup/air-arrivals.ts) `receiving` and [air.commission](../../src/play/air.ts) create ground crews through `air.squadron` without a replacement debit. [Air rules](../../src/rules/air.ts) `canCommission` and the lost-counter timer constrain additions. | scenario-data E-012, air E-012 on-demand crews and air-arrivals §§34.81, 35.23 |
| E-013 | Test | `replacementInfo` multiplies the Axis pool weight by the actual quantity. | forces §20.6 and Italian tonnage probe |
| E-014 | Test | The Italian plan menu is built from producing rows. The M 11/39 has no production pool. A reference to it in upgrade eligibility does not issue replacements. | forces §§20.66, 20.78 checks the missing model. scenario-data E-014 checks the note. |
| E-015 | Test | [Production](../../src/play/forces.ts) `draft` looks up the planning week. `planDate` uses the planning window for other production. This follows the printed correction over the imported summary. | forces E-015 and GT 30 probe |
| E-016 | Code | [Withdrawal processing](../../src/setup/arrivals.ts) is independent of the §20.75 scheduled replacement allowance. This edit removes a reference. | arrivals E-016 tests the withdrawal consequence |
| E-017 | Test | [Breakdown](../../src/rules/breakdown.ts) `prepare` uses the facility's level loss capped at two. [Engineering](../../src/rules/engineering.ts) `repairSite` handles temporary neutralization. | breakdown §§22.34, 22.8 |
| E-018 | Test | The repair modifier is separate from the prepaid fuel and stores check. | breakdown §§22.34, 22.42 |
| E-019 | Test | Combat `validate` excludes an engineer's parenthesized strength alongside an armed HQ. Movement `crossesZoc` permits entry into a friendly-occupied controlled hex. | combat E-019 and engineer probe. Entry exception checked in code. |
| E-020 | Test | `roadPoints` exempts active construction crews from road and track space. `checkStack` still counts the hex limit. | engineering E-020 |
| E-021 | Test | Engineering `qualified` includes a single Commonwealth SGSU or engineer HQ for airfield and basin tasks. Terrain requirements remain. | engineering §§24.72, 29.42 and E-021 |
| E-022 | Test | Fortification damage reaches `repairSite` and then `prepare` under §22.34. | engineering §§22.34, 24.84 and breakdown §22.34 |
| E-023 | Test | [Equipment](../../src/setup/oa.ts) supplies BAR +1 to `components` for the M 13/40. `chartBar` also handles the printed name. | Full opening snapshots at GT 26, 57 and 102 |

## Calendar, raiders and shipping

| ID | Status | What the engine does | Evidence |
| --- | --- | --- | --- |
| E-024 | Test | [Calendar](../../src/calendar.ts) starts at September III and advances in four-week months. Seasons start in week III. | calendar §29.1, all 111 turns |
| E-025 | Test | `weatherResult` uses the corrected named season. | calendar all legal d66 cells and exhaustive probe |
| E-026 | Test | [Raider losses](../../src/rules/recon.ts) in `eliminate` set the next eligible stage to current stage plus 13. Returning counters go through `recon.form` again. | recon §27.1–4 cooldown and §§27.1–2 formation |
| E-027 | Test | `recon.spot` can open raider reaction even after an unsuccessful search. [Commander recon](../../src/play/recon.ts) validates the actual moving counter. | recon §§27.36, 27.44 and E-027 |
| E-028 | Test | `recon.escort` and [observation](../../src/observation.ts) preserve hidden movement while the SAS travels with its escort. | recon §27.88 and observation E-028 |
| E-029 | Test | [Prisoners](../../src/rules/prisoners.ts) checks five moving prisoners per guard and requires a camp guard separately. | prisoners §§28.14, 28.17 |
| E-030 | Test | [Fleet](../../src/rules/fleet.ts) `troopTransfer` allows bombardment expenditure and applies both inbound limits. The personnel reduction uses two thirds rounded down when supplies reach half capacity. | fleet §§30.51–58 and both §30.57 tests |
| E-031 | Test | `routePrice` uses half terrain cost on a track. The corrected major-city footnote is in the loaded table. | paths and movement E-031, scenario-data E-031 |
| E-032 | Test | [Supply](../../src/rules/supply.ts) `blow` and [commander demolition](../../src/play/supply.ts) implement the two extreme outcomes. | supply §54.17 and §54.14 agent retreat |
| E-033 | Test | [Rail orders](../../src/play/transport.ts) derive control and connected route. [Transport](../../src/rules/transport.ts) requires imported rolling stock and destroys it on loss of control. | transport §§54.41–46 and E-033 |
| E-034 | Test | `commission` and the [fleet setup](../../src/play/fleet.ts) use the corrected 1/3/7 opening fleet and first-turn sailing restriction. | fleet §§30.6, 60.45 and E-034 |
| E-035 | Test | [Schedule loading](../../src/setup/scenario.ts), `arrivals` and `withdrawals` keep the 42nd RTR trucks and the 32nd Brigade's withdrawal and return linked. | scenario-data E-035 and both arrivals E-035 tests |

## Air and logistics

| ID | Status | What the engine does | Evidence |
| --- | --- | --- | --- |
| E-036 | Test | [Air combat](../../src/rules/aircombat.ts) `flakResult` applies density to non-fighter missions using the repaired §46.3 bands. | aircombat §46.3 checks 23 versus 24 |
| E-037 | Test | `ammoCost` charges ordinary infantry one per committed point and heavy infantry two. `payAmmo` passes the profile and quantity. | supply §50.2 and combat §50.12 checks the last three rounds |
| E-038 | Test | `reveal` checks usable ammunition before deducting defensive fire. `outOfAmmo` and [board control](../../src/world/board.ts) use accessible stocks. | combat §§15.88, 50.12, board E-038 and supply §50.15 |
| E-039 | Test | `limit` switches from 12 ready plus four reserve to 18 plus six at GT 39. Arrival capacity uses the same boundary. | air §35.23 July expansion |
| E-040 | Test | [Western transit](../../src/play/movement.ts) accepts movement from an arrival box during the same stage. | movement E-040 and command E-040 |
| E-041 | Test | Rail passengers acquire `railUsed`. [Unit accounting](../../src/units.ts) blocks positive reorganization credit until stage reset. | transport §§8.73–78 |
| E-042 | Test | Adjacent enemies neither close a major-city base nor force emergency flight there. Ordinary mission checks still apply. | air §37.31 |
| E-043 | Test | `air.assign` checks cargo and the landing handler spends five CP for dropped troops. | air §§42.46–47 and §42.43 map checks |
| E-044 | Test | [Interception](../../src/play/aircombat.ts) `crossings` follows recorded routes. `aircombat.encounter` keys contact by aircraft and hex, while each intercepting fighter is used once. | aircombat §40.27 and double-watch probe |
| E-045 | Test | Personnel strikes at level two outside a city receive one left shift. Major cities require level one or below. | aircombat §§25.23, 41.31–35 and fortification probe |
| E-046 | Test | `aircombat.strike` rounds up each lost commodity and each started 10% of damage for unattached trucks. | aircombat §41.35 checks fractional commodity loss. Truck rounding checked in code. |
| E-047 | Test | [Convoys](../../src/rules/shipping.ts) finish their sea crossing before `discharge` makes stocks available in the assigned stage. Capture after crossing follows the ashore rule. | shipping §§41.65G, 56.25 and E-047 |
| E-048 | Test | `fuelCost` charges each started five-CP block by equipment. Trucks can consume cargo under §49.18. | transport §49.18 and fuel probe |
| E-049 | Test | `fuelMove` can pay directly from stock at the origin, separately from the onboard refill cap. | supply §§49.14, 50.17 |
| E-050 | Test | `attackingFuel` rejects dry mounted mechanized anti-armor and close assaults. `defenseCPA` handles dismounted rates. `engage` shifts two columns against unfueled tanks. | combat E-050 and mounted infantry probe. Tank shift checked in code. |
| E-051 | Test | `book` and `discharge` allow level G overflow only at Tripoli. | shipping §§55.3, 55.17 and E-051 |
| E-052 | Test | [Convoy orders](../../src/play/shipping.ts) distribute shipments among stages. `shipReplacements` rejects moving an already designated lot to another stage. | shipping §§20.63–64, 56.24–25 |
| E-053 | Test | `seaLeg` and `debitBoat` charge 12.5 of the 50 movement points per western box. | fleet E-053 and §§56.31–35 |
| E-054 | Test | The optional `shipping.propose` and `shipping.accept` orders call `validateSequence` to preserve letter counts, prior rolls and the no-repeat rule above B. | shipping §56.29 and E-054 |
| E-055 | Test | [Aircraft cards](../../src/setup/skies.ts) use Z.506B range 110 and remove Bf 109E dual capability. `effectiveManeuver` applies the Bf 110 fighter's 30/32 distinction once. | skies E-055 and aircombat R-197 |
| E-056 | Test | `bombardment` reads the realigned barrage headings through 21+. Suppression and flak destruction are distinct resolutions. | aircombat §§41.5, 46.11 and scenario-data E-056 |

## Additional corrections

| Case | Status | Implementation and check |
| --- | --- | --- |
| Map D and §§8.17, 8.44 | Test | [Map edges](../../src/world/map.ts) include D2228–D2328. Movement checks 150% for foot units, road access to salt marshes and attack restrictions. See map D2228, movement §8.17 and §§8.32–45, combat §15.34. |
| Press §§3.61–62 | Test | `observe` filters attached counters, concealed parties, aircraft and pilots. Observation tests exercise player views before deployment and after movement. These cases do not prove complete secrecy. |
| September §§4.44a, 4.47, 4.49 | Test | `table` supplies Gladiator fuel one and Marder CPA 25. The weapon data also carry A9 protection one, Pak(R) CPA 15 and the Pz IIIE row. See scenario-data scan-only ratings, skies §4.44a and oa §§4.46–49. |
| §4.44b and §§60.31–32 | Test | [Deployment](../../src/setup/deployment.ts) and oa tests check the omitted Italian divisions, Matruh assignments, French company and duplicate artillery. Arrivals GT 65.3 distinguishes the separate French battalion. The 362 Battery's original code is retained while the working code is artillery. Skies §60.32 checks the Z.501. |
| Press §§20.63, 21.11, 21.63 | Test | `planDate` enforces two turns of Axis notice. Breakdown `components` exempts HQs and `tow` splits disabled vehicles. See forces §20.6 and breakdown §§21.11, 21.63. |
| Press §§23.15, 24.79 | Test | `mineEngineer` requires six Scorpions. [Organization](../../src/rules/forces.ts) restricts transfers. `airSite` closes a facility during upgrades and construction checks both slots. See arrivals and engineering §23.15 and engineering §24.79. |
| §§41.65B, 41.67 | Test | The strategic search occurs separately from the attack. `strikeConvoy` applies losses by cargo class. See shipping §§41.64–67 and aircombat §§41.65–73. |
| §52.13 | Test | [Rations](../../src/rules/rations.ts) `takeWell` checks for depletion on one. `unlimited` and `connected` include oases and major cities. See rations §§52.13–15, 52.7 and recon §52.13. |
| §59.45 and R-194 | Test | [Opening stock](../../src/setup/stock.ts) `provision` and `load` supply ready ammunition, fuel and additional truck cargo without draining listed dumps. [setup.load](../../src/play/stock.ts) lets the owner replace the default manifest before confirmation. See stock §59.45, transport §59.45 and the opening cargo probe. |
| §§61.38, 61.41, 62.31–33, 62.41, 63.3–41 | Test | Deployment assigns 4 RTR. [Recovery setup](../../src/play/breakdown.ts) `seedBreakdowns` places the German squadron in Tripolitania for §61 and Benghazi for §§62–63, with three Commonwealth delivery squadrons in Cairo for §§62–63. See opening probes, oa §61.38 and skies §§62.33, 63.3 for the Blenheims, additional airfields and single Degheila crew. |
| §63.2 | Test | `catalog` ends Last Chance at 102.3 and Long Retreat at 111.1. The [sequence oracle](../../tests/sequence-oracle.test.ts) and forces §63.47 exercise the longer calendar. |

## Independent checks

I used a full-mode match with seed 1979 for each scenario opening. The four distinct deployment dates gave the expected recovery units and locations, nine Z.501s at the first opening, 142 Blenheim IV bombers in Crusader, and a one-point artillery company for 362 Battery at the final opening. The Italian M 13/40 blocks at the three later openings carried a right shift of one.

I also ran [both scripted players](../../src/bots.ts) through The Last Chance in full mode with seed 1979. The run included 12 movement, six barrage, six assault and four air assignment orders. Replaying the log from its setup produced the same final state hash. This checks the path taken by those players.

For focused checks I used the same fixtures as the named tests and invoked the registered order handlers or rule functions directly. These probes were run in memory. They are distinct from full matches and are not additional checked-in tests.

| Probe | Inputs and observations |
| --- | --- |
| Barrage | A 56 pinned the targeted battalion and left a second battalion in the same hex unpinned. With only the pinned defender present, a basic differential of three plus the size adjustment and two pin columns produced nine. One or three pin columns would have produced seven or eleven. |
| 408 Battalion and I/104 | At C3308 against C3309, front-position 408 SP Artillery used protection two. The back-position order was rejected. With four mounted I/104 points facing 3 Hussars and nine anti-armor damage, the commander could allocate two losses. One left damage unabsorbed and three violated §14.48. |
| Assault threshold | Armed 3 Hussars stayed active before combat at −16, −17 and −18 cohesion. After the I/104 order to attack with two points, the latter two cases surrendered at force reveal. |
| Engineer and mounted infantry | A defending 200 Pioneer Battalion was accepted alone. The initial check incorrectly allowed it beside armed 125 Panzergrenadier HQ. Dry mounted I/104 and Italian 5th Bersaglieri initially passed a pure anti-armor order. After the combat fixes I repeated these probes. The HQ stack and both unfueled attack types were rejected, and the lone engineer was still legal. |
| Italian tonnage and GT 30 | Ten Italian infantry replacements planned for GT 32 weighed 300 tons. Starting the GT 30 draft with seed 146 gave three ones. The GT 34 delivery had four, three and three medium trucks across its stages, with no light or heavy trucks. |
| Weather | Compared `weatherResult` with the amended weather rows for every turn and ordered two-die result. All 3,996 matched. |
| Double watch | A surviving bomber crossed C2525 and C2424. Separate patrols generated two distinct contact records for the bomber. Two patrols watching C2424 generated one bomber contact there. |
| Fortifications | A personnel strike with 121 bomb points and roll 66 pinned three unprotected infantry counters. A level-two field position reduced that to two. A level-two major city refused the strike. |
| Fuel | Across campaign, Tobruk, Crusader and Last Chance starts, a five-CP cost check covered 804 truck and 49 reconnaissance counters. The eight camel or motorcycle entries paid zero. The mixed 2 NZ Cavalry paid 29 for five recce points and six Stuarts. Other entries paid one per point. |
| Opening cargo | Through the public Last Chance match, an overloaded Axis manifest was rejected without changing the state hash. I then replaced one ammunition point with one water point. Depot stock and the truck's onboard stock stayed unchanged. The two accepted orders replayed to the same hash. |
