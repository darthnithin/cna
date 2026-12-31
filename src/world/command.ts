import { rosterValues } from '../rosters.ts'
import type { Game } from '../model.ts'
import { routePrice, type Step } from '../rules/movement.ts'
import { makeUnit } from '../units.ts'
import { boardIndex, controlled, isCombat, routeSteps } from './board.ts'
import { cells, distance, isLand, neighbors } from './map.ts'
import { search } from './paths.ts'

// No ordinary unit shares this key. The movement marker remembers the road
// used to enter the delta, without adding a truck point to the Axis roster.
export const marker = '@Rommel'
export function vehicle(at: string) {
  const truck = makeUnit('axis', { id: 'Rommel', kind: 'truck', hex: at, cpa: 60, toe: 1, stacking: 0 })
  truck.id = marker
  return truck
}

/** §31.2 The approach must be current. An LRDG and its escorted SAS party
 * cannot furnish an escape opportunity. */
export function approaching(s: Game): string | undefined {
  const at = s.registers.command.hex
  if (!at || s.rommel !== 'present') return
  if (s.phase === 'reaction') {
    const trigger = s.registers.movement.trigger
    if (trigger?.rommel) return trigger.mover
  } else if (s.phase === 'retreat') {
    const around = neighbors(at)
    return rosterValues(s.units).find(u => u.side === 'cw' && u.status === 'active' &&
      u.kind !== 'raider' && u.id !== s.registers.recon.escort?.sas && around.includes(u.hex))?.id
  }
}

/** R-138. Capture has no prisoner value. Resolve the outstanding response
 * window before calling this. A surviving combat escort protects him. */
export function captureAlone(s: Game) {
  const at = s.registers.command.hex
  if (s.phasing !== 'cw' || !at || s.rommel !== 'present') return
  const board = boardIndex(s)
  if (board.zocs(at, 'cw').length && !board.occupied(at, 'axis').some(u => isCombat(s, u))) s.rommel = 'lost'
}

const cities = [...cells.values()].filter(cell => cell.terrain === 'city' && cell.sheet !== 'M').map(cell => cell.id)

/** §§15.82, 31 and R-140. A leader whose defenders were destroyed must
 * retreat immediately, even when their result did not require a retreat. */
export function escapeRoute(s: Game, minimum: number): Step[] | null {
  const c = s.registers.command, from = c.hex!, budget = 60 - c.cp
  if (budget <= 0) return null
  const board = boardIndex(s), truck = vehicle(from)
  const allowed = (at: string) => isLand(at) && !board.occupied(at, 'cw').length
  const safe = (at: string) => distance(from, at) >= Math.max(1, minimum) &&
    (!board.zocs(at, 'cw').length || board.occupied(at, 'axis').some(u => isCombat(s, u)))
  const legs = new Map<string, { step: Step, cp: number }>()
  function price(a: string, b: string) {
    const key = a + '>' + b
    const old = legs.get(key)
    if (old) return old.cp
    let best = Infinity
    for (const step of routeSteps(s, a, b)) {
      const charge = routePrice(s, truck, a, step, 'standard')
      if (charge && charge.cp < best) {
        best = charge.cp
        legs.set(key, { step, cp: best })
      }
    }
    return best
  }
  const objectives = new Set(cities.filter(hex => controlled(s, hex, 'axis')))
  for (const d of Object.values(s.depots)) if (d.side === 'axis' && d.kind === 'dump') objectives.add(d.hex)
  objectives.delete(from)
  const home = [...objectives].filter(allowed)
    .sort((a, b) => distance(from, a) - distance(from, b) || (a < b ? -1 : 1))[0]
  // Favor a CP-minimal route to the nearest friendly objective. Stop at
  // its first legal safe hex, never continuing beyond a successful escape.
  let path = home && search([from], Infinity, allowed, price, new Set([home])).hit?.path
  const stop = path ? path.findIndex(safe) : -1
  if (path && stop >= 0) {
    const prefix = path.slice(0, stop + 1)
    if (prefix.reduce((n, at, i) => n + price(prefix[i - 1] ?? from, at), 0) <= budget)
      return prefix.map((at, i) => legs.get((prefix[i - 1] ?? from) + '>' + at)!.step)
  }
  // An isolated or exhausted commander may be unable to follow that route.
  // Search *all* affordable exits before declaring a capture.
  const exits = new Set<string>()
  for (const [at] of search([from], budget, allowed, price).costs) if (safe(at)) exits.add(at)
  path = search([from], budget, allowed, price, exits).hit?.path
  if (!path) return null
  const way = path
  return way.map((at, i) => legs.get((way[i - 1] ?? from) + '>' + at)!.step)
}
