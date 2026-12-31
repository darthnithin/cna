import brevity from '../../data/scenarios/operation-brevity.json' with { type: 'json' }
import type { ScenarioId, Side } from '../model.ts'
import { cells, isLand, neighbors, place } from '../world/map.ts'

// Planning priorities, not the score table. A hex has value for denying an
// opponent a victory condition even if it earns no points for the occupant.
export type Goal = { hex: string, weight: number }
function towns(weights: Record<string, number>) {
  return Object.entries(weights).flatMap(([name, weight]) => place(name).map(hex => ({ hex, weight })))
}
const frontier = (sheet: 'D' | 'E') => [...cells.values()]
  .filter(c => c.sheet === sheet && isLand(c.id) && neighbors(c.id)
    .some(h => isLand(h) && h[0] === (sheet === 'D' ? 'E' : 'D')))
  .map(c => ({ hex: c.id, weight: 10 }))

export function objectives(scenario: ScenarioId, side: Side): Goal[] {
  const axis = side === 'axis'
  switch (scenario) {
    case 'brevity':
      return brevity.victory.control.hexes.map(hex => ({ hex, weight: 10 }))
    case 'graziani':
      return axis ? towns({
        'sidi-barrani': 16, sollum: 14, 'fort-maddalena': 14, giarabub: 14,
        'mersa-matruh': 8, siwa: 7, alexandria: 4, cairo: 4, tobruk: 3,
      }) : [
        ...towns({ sollum: 15, siwa: 14, tobruk: 12, bardia: 6, 'fort-maddalena': 6, 'sidi-omar': 6 }),
        { hex: 'C3922', weight: 15 },
      ]
    case 'italian':
      return towns({
        'mersa-matruh': axis ? 18 : 5, tobruk: 13, derna: 9, giarabub: 8, siwa: 8,
        benghazi: 9, agedabia: 8, 'mersa-brega': axis ? 3 : 8,
      })
    case 'tobruk':
      return towns({ tobruk: 30, bardia: 8, benghazi: 8 })
    case 'crusader':
      return towns({
        tobruk: 18, bardia: 12, sollum: 10, 'halfaya-pass': 5, 'fort-maddalena': 8,
        'sidi-barrani': 10, giarabub: 7, siwa: 8, 'fort-capuzzo': 7,
      })
    case 'last-chance':
      // Every eligible strength point across the seam counts (§63.91).
      return frontier(axis ? 'E' : 'D')
    case 'long-retreat':
      return towns({
        'mersa-matruh': 6, bardia: 11, tobruk: 18, derna: 9, benghazi: 12, 'el-agheila': 6, 'marble-arch': 6,
      })
    case 'campaign':
    case 'fox':
      return towns({
        'mersa-matruh': 12, 'sidi-barrani': 8, siwa: 5, jalo: 4, giarabub: 4, bardia: 12,
        sollum: 6, tobruk: 20, derna: 7, benghazi: 12,
      })
  }
}
