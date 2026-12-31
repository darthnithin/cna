> Internal transition fixture. The public game API deploys a full scenario and generates all board facts and rolls.

# Eight fuel points to Wadi Natrun

A Commonwealth armored reconnaissance detachment is out of fuel. An A-28 Hudson brings eight fuel points to its strip. **Landing the cargo and releasing it for use are separate events.** The first move must wait for the next operations stage.

[Load the replay](airlift.json) or run `node --test tests/airlift-example.test.ts` from the project root after installing dependencies. The file starts at setup and pauses for a breakdown roll at game-turn 102, stage 2.

## Table setup

Use the full rules and **The Last Chance** clock. This is an illustrative detachment. It moves one of the scenario’s Hudsons to Burg el Arab for the exercise and uses invented counter IDs and starting stocks. Both sides pass on unrelated activity.

- The Commonwealth controls Burg el Arab (E3109), the landing strip at Wadi Natrun (E2418) and the intervening route. There is no hostile interception, flak, minefield or zone of control.
- The flight is 13 hexes each way. The aircraft carries one ton of fuel, well within its ten-ton capacity. The players treat the stranded unit’s need as an emergency, permitting access to airfield stock under §36.17.
- The Axis holds the historical opening initiative and chooses the Commonwealth to move first twice. The Commonwealth reserves stage 3 for the railway water run.

The locations come from §63.33. I checked the damaged aircraft entry in the EPUB against [§4.44A, Commonwealth chart booklet p. 2](https://www.spigames.net/PDFv10/CNA_ChartsCWPlayer.pdf#page=2) and the clear hex at E2519 against [map E](https://www.spigames.net/PDFv10/CNA_Maps.pdf#page=5). The [September 1979 errata](https://grognard.com/scans/CNA%20Addenda%20Sep%2079.pdf) give the reconnaissance vehicle its fuel rate and prohibit dropping fuel by parachute. This flight lands at a friendly strip.

## Follow the freight

| Event | Action | Result |
| --- | --- | --- |
| 25–29 | Emergency issue, weekly stores, then weather 35 | Normal weather. The home dump has 94 fuel points after weekly losses. |
| 59 | Assign the shuttle | Ground support used one fuel point. Loading eight more leaves 85 at the base. |
| 71–74 | Land the cargo and return home | Eight fuel points await distribution. The strip has zero available fuel, so the vehicle cannot move. The first-stage maintenance ban leaves the aircraft unready. |
| 119 | Weather 41 | Hot weather removes four more fuel points at the base and doubles water demand. |
| 139–141 | Distribute and refuel | The strip receives the eight points. The Commonwealth renews its emergency declaration for this stage. The vehicle takes all eight. |
| 165–166 | Service the aircraft | A refit roll of 2 succeeds. Allowing for ground support and two points for refueling, the home dump now holds 78 fuel and six stores. |
| 170–171 | Drive to E2519 and stop | The vehicle spends two capability points, one fuel point and two water points. Four breakdown points trigger a check. |

The timing follows §§35.14, 38, 42.32–35, 49, 52 and 59.36. Under R-125 this reconnaissance unit has a breakdown adjustment of zero. Hot weather shifts the check one column to the right (§§21.14, 21.32, 29.33).

## Try both outcomes

From the project root, run both rolls against the same saved position. The paired dice are read in order.

```sh
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs'
import { replay, transition } from './src/internal.ts'

const { state } = replay(JSON.parse(readFileSync('tests/fixtures/airlift.json', 'utf8')))
for (const dice of [[1, 1], [6, 6]]) {
  const next = transition(state, {
    type: 'order', actor: 'cw', name: 'breakdown.check', data: { unit: 'Scout', dice }
  })
  const scout = next.units.Scout
  const [marker] = Object.values(next.registers.breakdown.markers)
  console.log(dice.join(''), scout.toe, scout.stock.fuel, marker?.fuel ?? 0)
}
JS
```

The four columns show the roll, active strength, fuel on the vehicle and fuel on the breakdown marker. A roll of 11 keeps the vehicle in service. On 66 its one strength point becomes a broken-down vehicle at E2519. The marker retains the remaining seven fuel points. Each branch can continue through the scenario’s scoring phase.

For a third branch, change only the second weather roll in a copy of the replay, from `[4,1]` to `[3,5]`. With normal weather this reconnaissance detachment checks on the first column instead of the second. Only the armoured car class gets the left shift under R-125. Burg has four more fuel points, and Wadi Natrun has one more water point.
