import type { Game } from './model.ts'
import { check } from './rules.ts'

declare module './model.ts' {
  interface World {
    /** For differential tests on private drafts only. Neither match options,
     * player orders nor game logs have a field for supplying rolls. */
    comparisonDice?: readonly number[]
  }
}

const increment = 0x6d2b79f5
function face(x: number) {
  x = Math.imul(x ^ (x >>> 15), x | 1)
  x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
  return 1 + Math.floor(((x ^ (x >>> 14)) >>> 0) * 6 / 4294967296)
}
/** Deterministic Mulberry32 stream, with all mutable state in the match. */
export function roll(s: Game): number {
  const w = s.world
  check(w, 'Dice require initialized world state')
  if (w.comparisonDice) {
    const value = w.comparisonDice[w.draws]
    check(Number.isInteger(value) && value >= 1 && value <= 6, 'Invalid or exhausted comparison dice')
    w.draws++
    return value
  }
  w.seed = (w.seed + increment) >>> 0
  w.draws++
  return face(w.seed)
}

/** Read back exactly the dice consumed by one accepted transition. Trial
 * drafts that a resolver discarded do not appear in the match log. */
export function diceSince(s: Game, before: number) {
  const { seed, draws, comparisonDice } = s.world!
  if (comparisonDice) return comparisonDice.slice(before, draws)
  return Array.from({length: draws - before}, (_, i) =>
    face((seed - Math.imul(increment, draws - before - i - 1)) >>> 0))
}
export const pair = (s: Game): [number, number] => [roll(s), roll(s)]
