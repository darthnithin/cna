# Rommel and the Axis initiative

The EPUB's press addenda, the September 1979 SPI corrections and the
[indexed errata](../../data/errata/INDEX.md) give no replacement for §31.
E-031 governs track costs and E-040 reverses the arrival-stage restriction
in §8.86. The R numbers below refer to the community rulings in the
[pinned source](https://github.com/memoriesadrift/cna/tree/7806771d14d85d92ab0642af46b005781e5dd864/rulings).
They resolve gaps in the printed game.

## Counter, deployment and travel

- **§§7.2, 27.92, 31, R-135.** The DAK HQ bears the commander's name,
  but the raid table contemplates finding him without an HQ. The
  [German roster](../../data/oa/de.json) supplies a separate commander.
  His position is in `registers.command.hex`. He contributes zero stacking
  points (R-189), zero combat or prisoner points, and no ZOC. Losing him
  leaves the HQ intact. Later starting scenarios place him with a German
  counter in the prescribed area. During a recall his location is remembered
  for his return. While away he cannot move, improve morale or confer CP.
  If the Commonwealth occupies his old location while he is away, §31
  supplies no alternate landing point. Apply the R-135 placement principle
  on return. Prefer the nearest German combat unit, then the nearest other
  Axis combat unit, then Tripoli if no forces remain on the map.
- **§§8.83–89, E-040, R-132.** In the long campaign he arrives with DAK
  HQ in Tripoli at 20.2 and can start moving immediately. The 60-CPA band
  covers one leg per stage. `command.transit` chooses an adjacent stop on
  the Tunis–Gabes–Tripoli–Tripolitania–A2802 route, in either direction.
  The chart's Nofilia label denotes the road to the map. The corrected
  [map](map.md) restores the coastal ground and road at the printed A2802
  exit. Neither the commander nor German combat troops in holding boxes
  count toward the [initiative rating](../../data/tables/initiative-ratings.json).
- **§§8.23, 8.37, 21.11, 31, 49.12–13, E-031, E-048.** A
  `command.move` path contains destination hexes. Each can instead be an
  object with `to` and a choice of `via`. The engine resolves connected
  routes, terrain, weather, mines, occupation and control. It prices each
  step as a medium vehicle and uses one 60 CP budget for the entire stage,
  including reactions and retreats. R-140 treats exhaustion as a hard stop.
  The roster assigns no truck or vehicle TOE points to the counter. The
  movement type therefore supplies terrain costs only. There is no extra
  fuel debit per TOE, truck breakdown or cargo capacity. Accompanying units
  and attached transport pay their own costs normally.

## Which units benefit

- **§§6.21, 8.17, 31, [R-137](https://basmith.net/cna/rulings/R-137).**
  At the start of the stage, every active Axis unit sharing his map hex
  receives five additional CP of allowance. Units arriving later must
  wait until the next stage. The printed CPA, motorization and 150% limit
  for non-motorized troops stay unchanged. Ordinary spending records the
  disorganization spared by the extra allowance, up to five. Separation
  charges exactly that amount immediately, once. This accounts for
  subsequent changes of transport or CPA. A unit going away and returning
  in a single order has still separated. A unit that stays through stage
  end keeps its savings.
- **§§8, 13, 31.** Choose `command.accompany` with a co-located Axis
  counter's `unit` ID before moving its stack, or use `null` to cancel.
  This choice lasts through the next move of that counter or until its
  phase ends. The commander uses the same route as the moving group,
  with his own vehicle costs. The bonus stays only with original escorts
  that travel together. A group retreat counts as one move even when each
  component pays separately. When the commander stays behind, departing
  troops lose the bonus before testing any spending restrictions. A convoy
  split preserves eligibility for the original truck points until they
  separate, just as they keep the parent convoy's CP and breakdown history.
- **§§17.28, 27.6, 31.** The combat module checks the actual occupied
  hex for the morale bonus at the instant of combat. It applies even to a
  stack that joined him during the stage. A successful raid removes him
  and immediately settles every provisional CP benefit.

## Escape and capture

- **§§8.51–55, 10.29, 13, 31, R-008, R-138, R-139.** A unit's approach
  can open a reaction window even when Rommel is alone. The approacher's
  newly projected control does not count as prior contact. An LRDG cannot
  trigger the escape. Ordinary movement requires combat support to enter
  enemy control and costs two CP to break contact. A reaction cannot enter
  enemy control. A retreat may pass through it without a break-off fee.
  Capture applies if he is alone under enemy control at the start of enemy
  movement or after his chance to escape. Capture removes him permanently
  and creates no prisoners.
- **§§15.82, 31, R-140.** A surviving defending stack carries him on its
  forced retreat. If the defenders are destroyed, or his vehicle cannot
  follow them, he immediately attempts an independent retreat. He must
  reach the prescribed distance from his former hex, at least one hex,
  and end outside enemy control or with friendly combat troops. The engine
  takes a least-CP path toward the nearest friendly city or dump and stops
  at the first safe qualifying hex. If that route is impossible, it searches
  every affordable exit and chooses the cheapest safe one. Hex IDs break
  ties. Enemy-occupied hexes remain impassable. Failure results in capture
  before the next assault.
