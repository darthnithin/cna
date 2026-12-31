// Test seam only. A real session always begins at createGame() and uses events.
import { controls, createGame, transition } from './engine.ts'
import type { Actor, Game, Phase } from './model.ts'

export function fixture(phase: Phase, overrides: Partial<Game> = {}): Game {
  const game = createGame({ mode: overrides.mode, scenario: overrides.scenario })
  return { ...game, phase, turn: 2, stage: 1, initiative: 'axis', first: 'axis', phasing: 'axis', ...overrides }
}
export function act(s: Game, name: string, actor: Actor, data: unknown) {
  return transition(s, { type: 'order', actor, name, data })
}
export function advance(s: Game) {
  let next = transition(s, controls(s)[0])
  if (next.phase === s.phase && next.confirmed.length) next = transition(next, controls(next)[0])
  return next
}
