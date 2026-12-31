import { scriptedBot, type Bot } from '../bots.ts'
import { marchPlanner } from './march.ts'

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
