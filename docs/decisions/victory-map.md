# How the board establishes victory

[Board evaluation](../../src/world/victory.ts) runs inside the game transition. The two players give orders. The engine reads the resulting position, derives the evidence and applies the [victory table](victory.md). It records temporary losses of Alexandria or Cairo in the game state to make them reproducible on replay. A scoring query spends no supply, commits no mission and changes no random state.

I checked the [errata index](../../data/errata/INDEX.md) and the EPUB addenda before consulting the [rulings at the imported revision](https://github.com/memoriesadrift/cna/tree/7806771d14d85d92ab0642af46b005781e5dd864/rulings). The September 1979 corrections E-001 through E-035 leave the victory tests intact. E-031 changes terrain costs during a trace. E-034 and E-035 affect initial forces and scheduled departures. Later entries cited below are 2021 additions or clarifications.

## Occupation and communication

- §§3.23, 3.31–35 and R-164 require live combat units. A remembered flag on a vacant hex, a supply counter and a formation with no fighting strength cannot claim an objective. Attached components contribute their own strength once. The [board](../../src/world/board.ts) determines which headquarters can fight.
- R-110 and R-119 use a medium truck for a convoy route. The [pathfinder](../../src/world/paths.ts) checks each directed hexside, terrain, road or track, current weather and obstacles, including the endpoints. An opposing combat unit blocks passage. A friendly combat unit can neutralize an enemy zone of control. Neither side can use a real or dummy supply counter to block or reopen the line.
- In §60.81 any occupied Alexandria or Cairo hex can trace to any reachable land hex on map D. Other Axis objectives trace to Tobruk. Commonwealth objectives trace to any hex of Alexandria or Cairo. The printed objective here is C3922 alone. In §62.8 the two-hex Halfaya Pass requires both C3922 and C3821, as identified by the [printed location index](https://www.spigames.net/PDFv10/CNA_AirGameRules.pdf#page=26).
- For §60.82 use the current close assault rating, excluding parenthesized ratings. At the final assessment check the Italian cutoff separately from geographic control (R-185). Nofilia A2703 is the map end of the Tripoli line under §8.89. The Commonwealth traces to any Cairo hex. Under §32 the line has no length limit (R-186). In detailed logistics, I read a game-turn to the first dump or city as three stages at a loaded medium truck's supply allowance, or 90 capability points. The second leg to the home source is unrestricted in length.
- For §61.8, R-101 and R-187 use the settlement symbol and country on the [corrected board](map.md). The place index omits villages including Qara and El Alamein. All 41 Egyptian village hexes and Helwan count individually. Alexandria counts once for a side holding either hex. Cairo requires all five. No bir, oasis or non-settlement feature counts. A qualifying combat unit must occupy the hex. An ownership marker, truck or mixed occupation earns no credit. No supply trace is required for this scenario.
- For §63.91 a brigade-equivalent requires an actual brigade or larger formation under §§9.22, 9.26–28 and R-141. Several unrelated battalions stacked together cannot substitute. R-183 counts assigned land TOE, including organic HQ weapons and additional guns under §§19.8–9. The engine ignores strength placeholders for trucks, air support, raiders and tank recovery crews. Under §§22.63–64 a delivery squadron's reserve tank points are replacements. Neither they nor loose wrecks are assigned TOE. Deduct Layforce and SAS from the Commonwealth count on D.

## Supplies at the objective

R-186 substitutes access under §32.16 for an inventory when logistics is abstract. In Crusader and Long Retreat every occupying combat unit must be able to draw from an actual, nonempty friendly supply unit. The rule uses half the unit's allowance rounded up, with a foot route for unmotorized infantry and a truck route otherwise. I apply the same substitution to the single qualifying campaign holder under §64.73.

With detailed logistics, the engine uses the unit's own stocks, available first-line loads, eligible local stocks and applicable unlimited sources. For a group it draws against a private copy of the ledger, so two units cannot claim the same last round. The estimates use normal weather, the active rate for vehicles, Italian water requirements and the unit's current weapons. These follow R-060, R-062 and R-194, including the later ammunition and fuel rates E-037 and E-048.

| Test | Whose supplies must suffice | Requirement |
| --- | --- | --- |
| §62.8 | At least one combat unit per required hex | I take a month of subsistence to be four weeks of stores and water. One firing per stage means three full firings. The occupying unit need not travel. |
| §63.92 | Every occupying Axis combat unit | One week of stores, two firings of all weapons and fuel for 20 capability points including attached trucks. The text specifies stores alone for subsistence. |
| §64.73 | At least one combat unit of one or more TOE | A week of stores and water, three full firings and 20 capability points of fuel, including the accompanying trucks' needs. |

## Campaign checks

R-104 applies §64.7 to the Desert Fox start too. R-109 requires a whole calendar turn for the Axis. Losing any of the seven city hexes after setup, a player order or an automatic transition breaks that turn's claim even if recaptured before the next stage ends. Each stage-end check requires all seven to have a truck route of at most 90 points to a connected dump. The Commonwealth test begins at 35.1 and asks whether any Axis land combat unit still has a route of at most 60 points.

The following interpretations resolve details left open by §§64.71–72 and R-109.

- A real dump or a controlled major city under §54.11 qualifies as a waypoint. Neither a loose stockpile nor an off-map box does (R-073). There are no constructed dumps under §32 (R-131), so I use real, nonempty regular supply counters as waypoints in that mode.
- The distance limit applies from the unit to its dump. The dump must also connect to Tripoli or friendly Tobruk. I read the exclusion of air and coastal shipping units in §64.72 to mean that those counters alone cannot prevent a Commonwealth win. They may still supply a land unit's dump under the preceding case's permission to use any means.
- A land route can continue from a working Axis port served by coastal shipping. A boat can reposition over multiple stages. The engine checks actual lift capacity, the ports and sea connectivity under §§32.35 and 56.3, including E-053. Abstract play requires the 2,000 tons needed to carry a regular counter. Detailed logistics allows a partial load.
- For air supply I require a legal direct delivery from Tripoli or Tobruk to the dump with current assets. The engine tries the same orders on a private copy, using the abstract HQ and fuel test (R-124), a transport flight for a whole supply counter under §47.35, or detailed cargo transport or a drop under §§42.3–4. The checks include available landing slots, weather, off-map routes (R-168) and facility rules (E-042). A drop can carry stores or ammunition without a runway. This tests the present ability to dispatch, without assuming successful combat, future repairs or a sequence of hypothetical air relays.
- Under §§64.74–75 count remaining eligible production balances after the scenario's adjustments. Aircraft, trucks and Commonwealth infantry earn no replacement points. Only the voluntary withdrawal ledger contributes absences and returns. The scheduled departures corrected by E-035 do not score.

[Regression tests](../../tests/victory-map.test.ts) cover control, cutoff, transport, supply thresholds and repeated assessments without changing the position.
