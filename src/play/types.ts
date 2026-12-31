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
  /** Parse and check without writing. The returned operation still runs
   * the command and all normal rules on this same board. */
  prepare: (s: Game, actor: Side, data: unknown, preview: boolean) => () => void
  available?: (s: Game, actor: Side) => boolean
}

export function play<T extends z.ZodType>(
  name: string, phases: Phase | readonly Phase[], role: Play['role'], rule: string,
  schema: T, run: (s: Game, actor: Side, data: z.output<T>) => void,
  available?: (s: Game, actor: Side) => boolean,
  preflight?: (s: Game, actor: Side, data: z.output<T>) => void,
): Play {
  return { name, phases: typeof phases === 'string' ? [phases] : phases, role, rule, schema, available,
    prepare(s, actor, data, preview) {
      const parsed = schema.parse(data)
      if (preview) preflight?.(s, actor, parsed)
      return () => run(s, actor, parsed)
    },
    run: (s, actor, data) => run(s, actor, schema.parse(data)) }
}
export interface PlayPack {
  plays: Play[]
  /** Before the final confirmation of a phase. Complete any compulsory effects. */
  auto?: (s: Game) => void
  /** On arrival in a new phase (after all ordinary rule-pack hooks). */
  enter?: (s: Game) => void
}
