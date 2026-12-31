import { rosterValues } from '../rosters.ts'
import { z } from 'zod'
import { type Game, type Phase, type Side } from '../model.ts'
import { actors, check, id } from '../rules.ts'
import { issue } from '../registry.ts'
import { play, type Play, type PlayPack } from './types.ts'
import { combat, fallbackWindow } from './combat.ts'
import { movement } from './movement.ts'
import { breakdown } from './breakdown.ts'
import { engineering } from './engineering.ts'
import { intakeOrder, intakeWindow, prisoners } from './prisoners.ts'
import { rations } from './rations.ts'
import { supply } from './supply.ts'
import { shipping } from './shipping.ts'
import { transport } from './transport.ts'
import { aircombat } from './aircombat.ts'
import { air } from './air.ts'
import { command } from './command.ts'
import { recon, interceptWindow } from './recon.ts'
import { fleet } from './fleet.ts'
import { forces } from './forces.ts'
import { openingStock } from './stock.ts'
import { openingGround } from './ground.ts'
import { openingSkies } from './skies.ts'
import { openingDeployment } from './deployment.ts'
import { brevity } from './brevity.ts'

const selection = z.strictObject({ units: z.array(id).min(1).max(2000) })
const reserve: PlayPack = {
  plays: [
    play('reserve.designate', 'reserve', 'active', '18.1', selection,
      (s, actor, d) => issue(s, 'reserve.designate', actor, d)),
    play('reserve.release', 'release', 'active', '18.2', selection,
      (s, actor, d) => issue(s, 'reserve.release', actor, d),
      (s, actor) => rosterValues(s.units).some(u => u.side === actor && u.status === 'active' && u.reserve === (s.repeat ? 2 : 1))),
  ]
}

// Orders are capabilities. The internal adjudication registry includes dice,
// resolved combat and setup operations, none of which are implicitly exported.
const packs: PlayPack[] = [
  reserve, combat, movement, engineering, transport, forces, shipping, fleet, aircombat, air, recon,
  command, breakdown, prisoners, rations, supply, openingStock, openingGround, openingSkies, openingDeployment, brevity,
]
const stepG = [movement, combat, prisoners, brevity]
const trainingOrders = new Set(stepG.flatMap(p => p.plays).map(p => p.name).filter(n => n !== 'movement.transit'))
export const commands = new Map<string, Play>()
const byPhase = new Map<Phase, Play[]>()
for (const pack of packs) for (const action of pack.plays) {
  check(!commands.has(action.name), 'Duplicate play ' + action.name)
  commands.set(action.name, action)
  for (const phase of new Set(action.phases)) {
    if (!byPhase.has(phase)) byPhase.set(phase, [])
    byPhase.get(phase)!.push(action)
  }
}
export function permitted(s: Game, actor: Side, a: Play): boolean {
  if (s.scenario === 'brevity') {
    if (!trainingOrders.has(a.name) || s.phase === 'reserve' || s.phase === 'breakdown') return false
    if ((s.phase === 'setup' || s.phase === 'arrivals') && a.name !== 'brevity.place') return false
  }
  const defender = fallbackWindow(s)
  if (defender) return actor === defender && a.name === 'combat.fallback'
  const captor = intakeWindow(s)
  if (captor) return actor === captor && intakeOrder(a.name) && a.phases.includes(s.phase) &&
    (a.available?.(s, actor) ?? true)
  if (s.phase === 'trucks' && a.name !== 'recon.intercept' && interceptWindow(s)) return false
  return a.phases.includes(s.phase) && !s.confirmed.includes(actor) &&
    actors(s, a.role).includes(actor) && (a.available?.(s, actor) ?? true)
}
export function plays(s: Game, actor: Side) {
  return (byPhase.get(s.phase) ?? []).filter(a => permitted(s, actor, a))
}
/** Resolving compulsory phases needs only the first available decision.
 * A player's status still enumerates the full set of orders. */
export function hasPlay(s: Game, actor: Side) {
  return byPhase.get(s.phase)?.some(a => permitted(s, actor, a)) ?? false
}
export function enterPlay(s: Game) {
  for (const pack of s.scenario === 'brevity' ? stepG : packs) pack.enter?.(s)
}
export function resolvePlay(s: Game) {
  // Locks restrict subsequent choices. Mandatory consequences can debit
  // either army even when its player has already locked orders.
  const locked = s.confirmed
  s.confirmed = []
  try {
    for (const pack of s.scenario === 'brevity' ? stepG : packs) pack.auto?.(s)
  } finally {
    s.confirmed = locked
  }
}
