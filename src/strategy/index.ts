import type { ScenarioId } from '../model.ts'
import { scriptedBot, type Bot } from '../bots.ts'
import { marchPlanner } from './march.ts'
import { distributionPlanner, quartermaster } from './supply.ts'
import { combatPlanner } from './combat.ts'
import { crossingPlanner } from './crossing.ts'
import { withdrawalPlanner } from './withdrawal.ts'
import { expeditionPlanner } from './expedition.ts'

const policies = {
  scripted: scriptedBot, maneuver: maneuverBot, supply: supplyBot, field: fieldBot, commander: commanderBot,
}
export type BotName = keyof typeof policies
export const botNames: readonly BotName[] = Object.freeze(Object.keys(policies) as BotName[])

/** Construct a new player for each side of each game. Replays need only
 * the resulting orders, never a particular bot or its private memory. */
export function botFactory(name: string = 'scripted'): () => Bot {
  if (!Object.hasOwn(policies, name)) throw new Error('Unknown commander. Choose ' + botNames.join(', '))
  return policies[name as BotName]
}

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
  return army(false)
}

export function commanderBot(): Bot {
  return army(true)
}

function army(focus: boolean): Bot {
  const base = supplyBot(), tactics = combatPlanner(), cross = crossingPlanner()
  const screen = marchPlanner(undefined, 'screen'), concentrate = marchPlanner(undefined, 'concentrate')
  const distribute = distributionPlanner(), release = withdrawalPlanner()
  let scenario: ScenarioId | undefined
  let expedition: ReturnType<typeof expeditionPlanner> | undefined
  return p => {
    if (!scenario) {
      const start = p.view([])
      scenario = start.scenario
      if (focus && start.mode === 'full' && (scenario === 'tobruk' && p.side === 'axis' ||
          scenario === 'italian' && p.side === 'cw')) expedition = expeditionPlanner(p.side === 'axis')
    }
    if (scenario === 'brevity') return base(p)
    const s = p.status()
    const planned = expedition?.(p, s)
    if (planned) return planned
    if (focus && (scenario === 'campaign' || scenario === 'fox')) {
      const order = distribute(p, s) ?? release(p, s)
      if (order) return order
    }
    const action = (scenario === 'last-chance' ? cross(p, s) : undefined) ?? tactics(p, s)
    if (action) return action
    if (s.phase === 'movement' && s.orders.includes('movement.move')) {
      if (scenario === 'last-chance') return screen(p)
      if (focus && scenario === 'graziani') return concentrate(p)
    }
    return base(p)
  }
}
