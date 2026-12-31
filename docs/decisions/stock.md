# Starting supplies, trucks and motorization

The engine resolves the owners’ setup choices once, after ground deployment and
airfield placement. These choices use no dice. Recreating a scenario from its
mode and seed recreates the same inventories. The four printed starting orders
also cover the Italian Campaign and Campaign Game, the Desert Fox campaign
and the Long Retreat. The [scenario lists](../../data/scenarios) provide the
quantities. The [September 1979 errata index and 2021 corrections](../../data/errata/INDEX.md)
and [rulings at the imported revision](https://github.com/memoriesadrift/cna/tree/7806771d14d85d92ab0642af46b005781e5dd864/rulings)
were checked before resolving conflicts.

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
  setup. No dump is debited. Each first-line cargo group reserves one truck
  point for water and divides remaining capacity in a 1/4/2/2 ratio among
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
  strength. A unit lacking enough lift stays on foot.
- **§§59.43–44.** Keep dedicated air trucks on on-map facilities and choose
  other convoys’ sites among the permitted bases, dumps and troops. Split
  large optional pools across sites, generally in lots of about 30.
  First-line truck nationality follows its host. The undifferentiated Axis
  convoy pools use Italian manufacture in the opening Italian campaign and
  German thereafter, following the engine’s normal Axis truck default once
  German forces arrive. This affects the repair tables. No breakdown by
  manufacturer appears in the scenario list.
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

## Location and quantity decisions

- **§§59.52–53, R-073, R-107, R-190.** Each on-map air facility has a real
  dump in logistics play. Combine all land and air allocations in a hex.
  A base with no allocation still has an empty dump. Keep dummies clear
  of facilities. Divide aggregate air stocks across eligible on-map bases,
  omitting unlimited Commonwealth bases and Mersa Matruh’s overfull dump.
  Tripoli uses the box warehouse ledger. Unlimited Commonwealth draws at
  Cairo and Alexandria are evaluated on use.
- **§§59.65, 60.34, 60.44 and R-189.** Reserve the first two inland
  Italian dumps for eligible Libyan villages on C outside the four-hex
  exclusion. The first needs space for 1,500 stores. Commonwealth owner
  choices are west of Mersa Matruh on D. The printed D3714 dump has 4,000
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
  Axis dumps within the El Agheila–Nofilia band, each below 50%.
- **§§62.31, 62.34–35, 62.41, 62.45 and R-107.** The 4th South African
  armoured cars retain their own 2 light, 3 medium and 1 heavy truck points
  at C3814. Each of the two Italian medium battalions retains 2 light and
  6 medium. Keep discretionary Commonwealth convoys beyond five hexes of
  Tobruk. Select four real Commonwealth and three real Axis forward dumps,
  apportioning the pools evenly. The other two sites per side are dummies.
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
- **§§63.43, 63.45, R-167.** Count the eight landing strips as minor
  facilities with their own per-site allocations. Seven active Axis
  dumps cannot give both pools the four sites needed by a literal
  33% cap. Give four sites to the larger D pool. Divide each 500-point
  rear commodity 167, 167, 166 over the other three sites. This is the
  smallest possible excess, consistent with reading 33% as one third
  rounded to whole supply points. Place all three dummies on A–C.
  In §63.82 follow the printed sheet eligibility even where a row title
  suggests a different location.

[Setup tests](../../tests/stock.test.ts) check all 32 combinations against
per-side inventory totals, intrinsic fuel and ammunition, cargo capacities,
deployment locations, required exceptions and rejected illegal setup attempts.
