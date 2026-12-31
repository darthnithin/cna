# Starting supplies, trucks and motorization

The engine prepares each side’s default allocations after ground deployment
and airfield placement. Each commander can revise them before confirming
setup. Passing preserves the current plan. These choices use no dice. The
scenario, mode, seed and logged orders reproduce the inventories. The four
printed starting orders
also cover the Italian Campaign and Campaign Game, the Desert Fox campaign
and the Long Retreat. The [scenario lists](../../data/scenarios) provide the
quantities. The [September 1979 errata index and 2021 corrections](../../data/errata/INDEX.md)
and [rulings at the imported revision](https://github.com/memoriesadrift/cna/tree/7806771d14d85d92ab0642af46b005781e5dd864/rulings)
were checked before resolving conflicts.

## Commander orders during setup

Each commander can inspect their own truck records and `openingSupplies`.
Every entry in that list represents a printed allocation. Its `row` is the
zero-based index in the applicable scenario supply list, with any mode
additions appended. Its ID stays fixed even when multiple entries share a
map dump. The engine discards the planning list after both commanders
confirm. Only the units, manifests and actual depot ledgers govern play.

| Order | Commander’s choice | Engine checks |
| --- | --- | --- |
| `setup.load` | Select a `truck` and replacement `cargo`. Omitted commodities become zero. | Applies class capacity or the attached point allowance. |
| `setup.firstLine` | Select a `target`, a `duty` of cargo, infantry, guns or aa, and `trucks` containing a truck ID and optional point count per lot. | Preserves the printed allotment. Troops and guns replace the selected points’ free cargo. |
| `setup.dismount` | Choose a truck-mounted `unit`. | Restores its original movement and leaves the first-line trucks attached and empty. Organic motorization stays in place. |
| `setup.convoy` | Place a free `truck` group at `to`, optionally splitting off a number of `points`. | Preserves origin, placement area, air allocation, cargo and tank fuel. |
| `setup.bonusSupply` | Nominate a free `truck` and a `kind` of regular or depot. | Reserves carriers from the same category and hex. |
| `setup.returnSupply` | Choose a bonus counter by `depot`. | Releases its carriers and cancels its contribution to the dummy entitlement. Printed counters stay in place. |
| `setup.supplies` | Submit `changes` naming each allocation `id` once. Movable allocations accept a new `hex`. Pooled allocations accept new `stock` quantities for specified commodities. | Checks site swaps and redistribution together. Quantities omitted from a stock edit keep their current values. |

For example, in the full opening of Rommel’s Arrival, the Commonwealth
can shift ten ammunition points between two of its real dumps. The
recipient must stay within its per-commodity ceiling. Airfield supplies
sharing either physical dump keep their own allocation.

```json
{
  "actor": "cw",
  "name": "setup.supplies",
  "data": {
    "changes": [
      { "id": "allocation:cw:3", "stock": { "ammo": 179 } },
      { "id": "allocation:cw:4", "stock": { "ammo": 199 } }
    ]
  }
}
```

## Unit holdings and transport

- **R-194 supersedes R-163.** In logistics and full modes each active unit
  starts with one fire per eligible TOE point and full vehicle tanks. E-037
  gives ordinary infantry one ammunition point. The largest applicable cost
  wins for a point with several weapons. E-048 gives reconnaissance, armoured
  cars and trucks fuel rate one. R-043 rounds the CPA up in blocks of five.
  The [truck chart](../../data/tables/truck-characteristics.json) gives eight
  fuel points per light and six per medium or heavy truck point. This fuel
  occupies no cargo space. Units have no personal water or stores allowance.
- **September 1979 §59.45.** The published clarification, which has no
  separate E number in the index, permits additional free truck loads at
  setup. No dump is debited. By default each first-line cargo group
  reserves one truck point for water and divides remaining capacity in a 1/4/2/2 ratio among
  water, stores, fuel and ammunition. Convoys start with half their points
  loaded, rounded down, leaving room to collect a shipment. Their cargo
  follows the same water priority and a 1/2/3/3 ratio. Each point carries
  only one commodity. Later arrivals receive no free cargo through this rule.
- **§§8.91–96, 32.54, 59.42, R-123, R-177.** Attach the printed allotment
  within each deployment. When possible, keep one water carrier per
  independent formation in a logistics setup. Use available lift for whole
  historically motorized infantry units in deployment order, counting
  absorbed anti-tank points. Heavy, medium and paired light points carry
  two, one and one infantry points respectively. Abstract motorization
  requires one point per strength point. Leave optional foot infantry and
  sited guns unmounted. Spare first-line cargo is apportioned by formation
  strength. A unit lacking enough lift stays on foot. During setup the owner
  may redirect points among eligible units of the same printed deployment,
  including when it spans several hexes. Two separately listed allotments
  keep their own recipient groups even if their units happen to share a hex.
  A sited gun getting transport is checked against the terrain stacking
  limit since it loses its stationary exemption.
- **§§59.43–44, R-160, R-162.** Keep dedicated air trucks on on-map facilities and choose
  other convoys’ sites among the permitted bases, dumps and troops. Split
  large optional pools across sites, generally in lots of about 30.
  First-line truck nationality follows its host. The undifferentiated Axis
  convoy pools use Italian manufacture in the opening Italian campaign and
  German thereafter, following the engine’s normal Axis truck default once
  German forces arrive. This affects the repair tables. No breakdown by
  manufacturer appears in the scenario list.
  Commanders may split and reposition free groups. The engine checks
  the printed location list, regional limits, enemy occupation,
  unsupported enemy zones of control and conflicts with opening works.
  Deployment and convoy orders also check whether removing a unit
  strands support trucks. A bonus counter cannot qualify its own
  carriers’ position. For §62.34, the Commonwealth’s 20 medium and 10
  heavy points become a combined limit of 30 in abstract play.
- **§§58.41, 59.61 and R-091.** With logistics and no air game remove all
  dedicated air trucks. Treat R-091’s 10% reduction as covering other
  trucks that would serve air units. Round the loss up once per side and
  apportion it by class and line, then among allotments of that class and
  line. The explicit replacement totals in §61.71 take precedence for
  Rommel’s Arrival and Desert Fox. There is no further percentage cut there.
- **§§59.63–66.** At setup one medium or heavy truck becomes one
  motorization point. The medium-only rates in §§60.92, 61.72, 62.62 and
  63.82 govern subsequent imports. Free attached points carry one
  ammunition point apiece on half the points rounded up, and three fuel
  points apiece on the rest. Unattached points start available for orders.
  The automatic setup declines the optional extra loaded supply counters
  under §59.66C, preserving the printed starting counter totals and
  flexibility for transport assignments.
- **§§32.14–15, 32.18, 47.14, 47.31, 47.82, 59.66, R-128, R-189.**
  Read the initial load as whole lots of one ammunition or three fuel
  per attached point. Empty points are allowed. A bonus regular counter
  uses 30 unused points and carries 40 ammunition and 60 fuel. A depot
  uses 50 from the dedicated air allocation and carries 40 ammunition
  and 180 fuel. Parking a general convoy at an airfield does not confer
  air status. The two categories cannot pool points. Each bonus starts
  with reserved carriers, including in the Tripoli box. Trucks have no
  ordinary terrain stacking cost. Supply markers count against their
  own limits, so optional counters cannot enlarge a forced overstack.
  Starting real counters count toward the running dummy allowance.

## Location and quantity decisions

- **§§59.52–53, R-073, R-107, R-190.** Each on-map air facility has a real
  dump in logistics play. Combine all land and air allocations in a hex.
  A base with no allocation still has an empty dump. Keep dummies clear
  of facilities. Divide aggregate air stocks across eligible on-map bases,
  omitting unlimited Commonwealth bases and Mersa Matruh’s overfull dump.
  Tripoli uses the box warehouse ledger. Unlimited Commonwealth draws at
  Cairo and Alexandria are evaluated on use.
  Pooled air stocks can be redistributed among all eligible on-map
  facilities, including eligible bases allocated zero by default.
  Per-facility quantities stay fixed. Check each printed pool before
  testing the combined physical capacity. Distinct land dumps require
  distinct sites. A real land allocation may share the facility’s dump.
  Moving that allocation away may leave an empty airfield dump behind.
- **§§59.65, 60.34, 60.44 and R-189.** Reserve the first two inland
  Italian dumps for eligible Libyan villages on C outside the four-hex
  exclusion. The first needs space for 1,500 stores. Commonwealth sites
  default to D west of Mersa Matruh. This is mandatory in abstract play.
  With logistics the area expands to Egyptian land on C and D. Under
  §60.92, each three-counter group moves together. The printed D3714 dump has 4,000
  stores, exceeding a village’s usual 3,000. Apply R-189’s forced-overfill
  principle to this opening stock. It can be spent down and cannot be
  replenished above the usual ceiling. The same principle admits explicitly
  forced counter stacks such as five regular supply units at D3714.
- **§§61.35–36, 61.43–44, 61.71–73, R-102, R-136 and R-160.** Count
  German first-line trucks from the [reinforcement schedule](../../data/tables/reinforcement-schedule.json)
  with E-035 applied through GT 26, stage 2. This gives 20 light, 90 medium
  and 15 heavy in addition to the free Italian first-line pool. The latter
  is recorded within the Axis truck list and is counted only once. The
  general 59.63 conversion applies in air-only play. In land-only play
  place the printed 290 free Axis points on the listed coast road and the
  Commonwealth 150 at its major bases and 90 at outside supply sites.
  For full dumps use real sites for air facilities among the twelve
  Commonwealth choices, then prefer historical sites. Share pooled
  inventories as evenly as whole points permit, meeting the 25% maximum
  and 50-point minimum for each allocated commodity. Place three real
  Axis dumps within the El Agheila–Nofilia band, each at or below 50%.
  The percentages apply independently to every commodity. In abstract
  play up to two of the nine Commonwealth regulars may share a dump site.
- **§§62.31, 62.34–35, 62.41, 62.45 and R-107.** The 4th South African
  armoured cars retain their own 2 light, 3 medium and 1 heavy truck points
  at C3814. Each of the two Italian medium battalions retains 2 light and
  6 medium. Keep discretionary Commonwealth convoys beyond five hexes of
  Tobruk. Select four real Commonwealth and three real Axis forward dumps,
  apportioning the pools evenly. The other two sites per side are dummies.
  Commanders can swap real and dummy sites, retaining every named site,
  both Commonwealth D sites and the third discretionary site on C. Each
  active dump must receive at least 20% of every commodity in its pool.
  In abstract play a dummy can share a site with a Commonwealth regular
  since §62.62 limits only real counters to one per site.
- **§§63.31, 63.35, 63.81–83.** When §32.8 removes all anti-air units
  from the deployment within two hexes of El Alamein, transfer its five
  medium trucks to the following group in the identical area. Treat the
  ambiguous map letter in §63.35 as E, consistent with §63.82 and the
  scenario data. Derive the front from adjacent hexes east of the actual
  Axis deployments across the D/E join. Place five active Commonwealth
  dumps near the front, five behind it and three rear dummies. Include
  all three compulsory sites. Choose two free rear dumps at the Burg el
  Arab and Amiriya airfields when playing the Air Game. In abstract play
  add the compulsory sites to the front when checking all rear distances.
  Moving a real dump between the front and rear pools in logistics play
  requires a balanced redistribution in the same order. Count dummy and
  real positions together against the five-site forward limit.
- **§§63.43, 63.45, R-167.** Count the eight landing strips as minor
  facilities with their own per-site allocations. Seven active Axis
  dumps cannot give both pools the four sites needed by a literal
  33% cap. Give four sites to the larger D pool. Divide each 500-point
  rear commodity 167, 167, 166 over the other three sites. This is the
  smallest possible excess, consistent with reading 33% as one third
  rounded to whole supply points. A pool with four sites still uses the
  literal 33% ceiling. The default puts all three dummies on A–C.
  An alternative must retain at least five sites on those sheets.
  In §63.82 follow the printed sheet eligibility even where a row title
  suggests a different location.

[Setup tests](../../tests/stock.test.ts) check all 32 combinations against
per-side inventory totals, intrinsic fuel and ammunition, cargo capacities,
deployment locations, required exceptions and rejected illegal setup attempts.
They also exercise pooled allocations, a merged airfield dump, optional
carriers, dismounting, locked orders and deterministic commander log replay.

### Moving an airfield convoy after play begins

The supply bot in Operation Crusader exposed a distinction between placement and later use. The September errata and the rulings do not add a permanent restriction. R-091 and R-102 concern the number of trucks kept when abstracting a game. The full game still has the §59.43 opening requirement. Trucks allocated to air facilities must start at eligible air facilities, including the special Tobruk restriction in §62.34. After setup a convoy at the same hex as a garrison may attach under §§8.96–97 and 53.1. I found no text tying that convoy to air duty for the rest of the scenario. A load already on the vehicle is separate from the airfield dump. Direct land draws from that dump still need §36.17 authorization.
