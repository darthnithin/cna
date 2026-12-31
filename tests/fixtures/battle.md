> Internal transition fixture. The public game API deploys a full scenario and generates all board facts and rolls.

# A fight for C3922

[Load the replay](battle.json) to take over at the Commonwealth reserve designation in the first operations stage of Graziani’s Offensive. The Axis has just taken C3922. The Guards can still act, but they have already spent five capability points defending and retreating.

This is a small Land Game exercise. The opening hexes come from §§60.31 and 60.41. The two Axis names each represent **one battalion** drawn from the named division. Strengths, morale, ammunition loads and clear terrain are exercise inputs. The other counters, batteries, supply network and wider campaign remain off the exercise board. The file contains private orders from both players, so treat it as a referee’s record (§3.6).

## Follow the decision points

Numbers count events from one. Each event occupies one line in the JSON array.

| Events | What happens | Rule |
| --- | --- | --- |
| 1–16 | Six motorization points raise the 1st King’s Royal Rifle Corps (KRRC) allowance from 10 to 20. The Axis chooses to move first. Weather roll 25 means normal weather. | §§8.9, 29, 32.5, 59.66, 60.6 |
| 35–41 | The Axis holds 62 Marmarica in Reserve I. The 2 Libyan battalion enters C3921 and stops in the two-battalion enemy zone of control. KRRC reacts to C3925 with its carriers, spending six capability points and one fuel point. The Commonwealth reports that the Guards alone no longer exert that zone. | §§8.5, 10.11–16, 18, 32.23 |
| 45–59 | Both sides have assault ratings of 2. The Axis commits eight strength points against C3922 and confirms first. The Guards commit six. Neither side fires anti-armor weapons. | §§11, 14–15 |
| 60 | Raw strengths of 16 and 12 become 2 and 1. Axis morale shifts the differential from +1 to 0. The two combat rolls, 34 and 23, yield 10% and 15% losses. The defender's dice sum to five and require a one-hex retreat. | §§11.3, 15.27, 15.79, 17.2 |
| 61–64 | Both units lose one strength point. The Guards fall back to C3923. Vacating the objective gives the attacker three cohesion points. The Axis releases 62 Marmarica and elects to repeat movement and combat. | §§6.24, 15.8, 18.23 |
| 65–87 | The attacker pays two points to enter C3922, reaching nine spent against an allowance of eight and losing one cohesion point. The released reserve can now move three hexes to C3921 despite its distance from the enemy. After the second cycle and repairs, play passes to the Commonwealth. The assault rules out an Axis patrol. | §§6.21, 8.23, 10.24, 16.21, 18.25 |

## Change the outcome

Run this from the project root with dependencies installed. Stop after event 60, keep the same dice, then compare the recorded retreat with a stand under §15.82.

```sh
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs'
import { replay, transition } from './src/internal.ts'

const file = JSON.parse(readFileSync('tests/fixtures/battle.json', 'utf8'))
const { state } = replay({ ...file, events: file.events.slice(0, 60) })
const retreat = transition(state, file.events[60])
const stand = transition(state, {
  type: 'order', actor: 'referee', name: 'combat.resolve', data: { fallback: 'stand' }
})
for (const outcome of [retreat, stand]) {
  const u = outcome.units['3 Coldstream']
  console.log(u.hex, u.toe, u.cohesion)
}
JS
```

Retreat leaves five Guard strength points in C3923 at zero cohesion. Standing adds ten percentage points of losses, leaving four in C3922 at −3 cohesion. In the second branch the Guards still occupy the objective, so the engine rejects the Axis advance at event 65. Choose a new move from that branch.

[Four regression tests](../tests/battle-example.test.ts) check both outcomes, the reaction interrupt, reserve release and the handover. Run them with `node --test tests/battle-example.test.ts`.
