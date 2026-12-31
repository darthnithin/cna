import type { ScenarioId } from '../model.ts'
import { scriptedBot, type Bot } from '../bots.ts'
import { marchPlanner } from './march.ts'
import { quartermaster } from './supply.ts'
import { combatPlanner } from './combat.ts'
import { crossingPlanner } from './crossing.ts'

/** First challenger. Change only the marching policy to isolate the effect
 * of the objective ranking, route planner and garrison rule. */
export function maneuverBot(): Bot {
  const base = scriptedBot(), march = marchPlanner()
  return p => {
    const s = p.status()
    if (!s.interrupt && s.phase === 'movement' && s.orders.includes('movement.move')) return march(p)
    return base(p)
  }
}

/** Set up small garrisons and assign their supplies before marching. */
export function supplyBot(): Bot {
  const posts = new Set<string>()
  const base = scriptedBot(), supply = quartermaster(posts), march = marchPlanner(posts)
  return p => {
    const s = p.status()
    if (!s.interrupt && s.phase === 'movement' && s.orders.includes('movement.move')) return march(p)
    return supply(p, s) ?? base(p)
  }
}

export function fieldBot(): Bot {
  const base = supplyBot(), tactics = combatPlanner(), cross = crossingPlanner(), screen = marchPlanner(undefined, true)
  let scenario: ScenarioId | undefined
  return p => {
    scenario ??= p.view([]).scenario
    if (scenario === 'brevity') return base(p)
    const s = p.status()
    const action = (scenario === 'last-chance' ? cross(p, s) : undefined) ?? tactics(p, s)
    if (action) return action
    if (scenario === 'last-chance' && s.phase === 'movement' && s.orders.includes('movement.move')) return screen(p)
    return base(p)
  }
}
