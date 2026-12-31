import { z } from 'zod'
import { other, sides, type Actor, type Game, type Phase, type Registers, type Side, type Unit, type Weather } from './model.ts'

export class RuleError extends Error {
  override name = 'RuleError'
}
export function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new RuleError(message)
}
export const id = z.string().trim().min(1).max(80).regex(/^[\p{L}\p{N}_][\p{L}\p{N}._ +/'()#-]*$/u)
  .refine(k => !(k in Object.prototype), 'Reserved ID')
export const hex = z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9][A-Za-z0-9 ._-]*$/)
  .refine(k => !(k in Object.prototype), 'Reserved location')
export const die = z.int().min(1).max(6)
export const count = z.int().min(0).max(1_000_000)
export const positive = z.int().min(1).max(1_000_000)
export const side = z.enum(sides)
export const unit = (s: Game, key: string, owner?: Side): Unit => {
  const u = s.units[key]
  check(Object.hasOwn(s.units, key) && u.status === 'active' && (!owner || u.side === owner), 'Requires an active unit' + (owner ? ' belonging to ' + owner : '') + ': ' + key)
  return u
}
export const weatherAt = (s: Game, location: string): Weather => {
  const map = /^([A-E])\s?\d{4}$/.exec(location)?.[1]
  return map ? s.weather[map as keyof Game['weather']] : 'normal'
}

export type Role = 'both' | 'active' | 'opponent' | 'initiative' | Actor
export function actors(s: Game, who: Role): Actor[] {
  switch (who) {
    case 'both': return [...sides]
    case 'active': return s.phasing ? [s.phasing] : []
    case 'opponent': return s.phasing ? [other(s.phasing)] : []
    case 'initiative': return s.initiative ? [s.initiative] : []
    default: return [who]
  }
}
export type Order = {
  name: string, phases: readonly Phase[], role: Role, rule: string, schema: z.ZodType,
  run: (s: Game, actor: Actor, payload: unknown) => void,
  available?: (s: Game, actor: Actor) => boolean,
}
export function order<T extends z.ZodType, R extends Role>(
  name: string, phases: Phase | readonly Phase[], role: R, rule: string,
  schema: T, run: (s: Game, actor: R extends 'referee' ? 'referee' : Side, data: z.output<T>) => void,
  available?: (s: Game, actor: Actor) => boolean,
): Order {
  return {
    name, phases: typeof phases === 'string' ? [phases] : phases, role, rule, schema, available,
    run: (s, actor, data) => run(s, actor as R extends 'referee' ? 'referee' : Side, schema.parse(data)),
  }
}
export interface RulePack {
  orders: Order[]
  initial?: () => Partial<Registers>
  afterOrder?: (s: Game, name: string) => void
  enter?: (s: Game) => void
  leave?: (s: Game) => void
}
