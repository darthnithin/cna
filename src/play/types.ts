import type { z } from 'zod'
import type { Game, Phase, Side } from '../model.ts'
import type { Role } from '../rules.ts'

export type Play = {
  name: string
  phases: readonly Phase[]
  role: Exclude<Role, 'referee'>
  rule: string
  schema: z.ZodType
  run: (s: Game, actor: Side, data: unknown) => void
  /** Optional read-only rejection before allocating a whole trial board.
   * Success still requires the complete transition, including all hooks. */
  preflight?: (s: Game, actor: Side, data: unknown) => void
  available?: (s: Game, actor: Side) => boolean
}

export function play<T extends z.ZodType>(
  name: string, phases: Phase | readonly Phase[], role: Play['role'], rule: string,
  schema: T, run: (s: Game, actor: Side, data: z.output<T>) => void,
  available?: (s: Game, actor: Side) => boolean,
): Play {
  return { name, phases: typeof phases === 'string' ? [phases] : phases, role, rule, schema, available,
    run: (s, actor, data) => run(s, actor, schema.parse(data)) }
}
export interface PlayPack {
  plays: Play[]
  /** Before the final confirmation of a phase. Complete any compulsory effects. */
  auto?: (s: Game) => void
  /** On arrival in a new phase (after all ordinary rule-pack hooks). */
  enter?: (s: Game) => void
}
