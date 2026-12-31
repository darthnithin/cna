import { units } from './units.ts'
import { command } from './rules/command.ts'
import { forces } from './rules/forces.ts'
import { rations } from './rules/rations.ts'
import { supply } from './rules/supply.ts'
import { movement } from './rules/movement.ts'
import { transport } from './rules/transport.ts'
import { prisoners } from './rules/prisoners.ts'
import { breakdown } from './rules/breakdown.ts'
import { engineering } from './rules/engineering.ts'
import { combat } from './rules/combat.ts'
import { shipping } from './rules/shipping.ts'
import { fleet } from './rules/fleet.ts'
import { air } from './rules/air.ts'
import { aircombat } from './rules/aircombat.ts'
import { recon } from './rules/recon.ts'
import { actors, check, type Order, type RulePack } from './rules.ts'
import { phases, type Actor, type Game, type Phase, type Registers } from './model.ts'

// Stable lifecycle order. Finish simultaneous combat before checking movement
// obligations. Feed prisoners and units before taking end-of-phase spillage.
const packs: RulePack[] = [
  units, prisoners, rations, forces, combat, movement, breakdown, engineering, transport,
  shipping, fleet, aircombat, air, recon, command, supply,
]
export const orders = new Map<string, Order>()
const byPhase = new Map<Phase, Order[]>(phases.map(key => [key, []]))
for (const pack of packs) for (const action of pack.orders) {
  check(!orders.has(action.name), 'Duplicate order ' + action.name)
  orders.set(action.name, action)
  for (const key of new Set(action.phases)) {
    check(byPhase.has(key), 'Unknown phase for ' + action.name)
    byPhase.get(key)!.push(action)
  }
}

export function registers(): Registers {
  return Object.assign({}, ...packs.map(p => p.initial?.()))
}

export function ready(s: Game, action: Order, actor: Actor) {
  return s.phase !== 'finished' && action.phases.includes(s.phase) && actors(s, action.role).includes(actor)
    && !(actor !== 'referee' && s.confirmed.includes(actor)) && (action.available?.(s, actor) ?? true)
}

/** Orders currently admitted by phase, actor and mode. Payload guards run on dispatch. */
export function availableOrders(s: Game, actor: Actor): Order[] {
  return byPhase.get(s.phase)!.filter(o => ready(s, o, actor))
}

export function issue(s: Game, name: string, actor: Actor, data: unknown) {
  const action = orders.get(name)
  check(action, 'Unknown order ' + name)
  check(ready(s, action, actor), name + ' unavailable to ' + actor + ' at ' + s.phase + ' (§' + action.rule + ')')
  for (const pack of packs) pack.beforeOrder?.(s, name, data)
  action.run(s, actor, data)
  for (const pack of packs) pack.afterOrder?.(s, name, data)
}

export function entering(s: Game) { for (const pack of packs) pack.enter?.(s) }
export function leaving(s: Game) { for (const pack of packs) pack.leave?.(s) }
