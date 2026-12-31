import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import {
  actionSchema, choices, configSchema, interrupt, nextPlayer, runAction, startGame,
  type Action, type Config, type ParsedAction, type ResolvedConfig,
} from './gameplay.ts'
import { phases, type Game, type Side } from './model.ts'
import { observe } from './observation.ts'
import { movementProbe } from './play/movement.ts'
import { commands, plays } from './play/registry.ts'
import { diceSince } from './random.ts'
import { check, RuleError, side } from './rules.ts'
import { describeError } from './session.ts'

const dice = z.array(z.int().min(1).max(6))
const entrySchema = actionSchema.extend({
  dice,
  turn: z.int().min(1).max(111), stage: z.literal([1, 2, 3]), phase: z.enum(phases),
})
const logSchema = z.strictObject({
  version: z.literal(2), options: configSchema, setupDice: dice, actions: z.array(entrySchema),
  stateHash: z.string().regex(/^[0-9a-f]{64}$/),
})
export type GameLog = z.output<typeof logSchema>
export type LogEntry = GameLog['actions'][number]
export type Decision = Omit<Action, 'actor'>
// Insertion order can affect a rule iterating a record, while JSON alone
// cannot distinguish -0 from 0 in a detached in-process snapshot.
function sameOrder(a: ParsedAction, b: ParsedAction) {
  return a.actor === b.actor && a.name === b.name &&
    isDeepStrictEqual(a.data, b.data) && JSON.stringify(a.data) === JSON.stringify(b.data)
}
function checkDice(actual: number[], expected: number[]) {
  check(actual.length === expected.length && actual.every((d, i) => d === expected[i]), 'Recorded dice differ from generated rolls')
}

function stamp(s: Game) {
  return { turn: s.turn, stage: s.stage, phase: s.phase }
}
export function stateHash(s: Game) {
  return createHash('sha256').update(JSON.stringify(s)).digest('hex')
}

export function orderSchema(name: string) {
  const play = commands.get(name)
  check(play, 'Unknown commander order ' + name)
  return { name, phases: play.phases.filter(p => p !== 'convoyAttack'), role: play.role, rule: play.rule,
    data: z.toJSONSchema(play.schema, { io: 'input', unrepresentable: 'any', target: 'draft-7' }) }
}
export function orderCatalog() {
  return [...commands.keys()].sort().map(orderSchema)
}
/** Reparse only the player's input. A private rule failure can include a
 * hidden target, its strength or another commander's sealed order. */
export function publicRejection(name: string, payload: unknown, phase: Game['phase']) {
  const order = commands.get(name)
  if (order) {
    const syntax = order.schema.safeParse(payload ?? {})
    if (!syntax.success) return { ok: false as const, error: describeError(syntax.error) }
  }
  const rule = order ? ' (§' + order.rule + ')' : ''
  return { ok: false as const, error: 'Illegal ' + name + ' during ' + phase + rule }
}
function input(s: Game, actor: Side) {
  return {
    ...stamp(s), actor, current: nextPlayer(s), interrupt: interrupt(s)?.kind ?? null, result: structuredClone(s.result),
    choices: choices(s, actor),
    orders: actor === nextPlayer(s) ? plays(s, actor).map(p => p.name) : [],
  }
}

/** Trusted host. Give a player only port(side), never this object or its log. */
export class Match {
  readonly #options: ResolvedConfig
  readonly #setupDice: number[]
  readonly #history: LogEntry[] = []
  #state: Game
  // Bound rollback work to the last 31 receipts. A validated order already
  // owns a detached board and leaves the former one as a free checkpoint.
  #checkpoint?: { revision: number, state: Game }
  #prepared?: { action: ParsedAction, state: Game }

  constructor(config: Config = {}) {
    this.#options = configSchema.parse(config)
    this.#state = startGame(this.#options)
    this.#setupDice = diceSince(this.#state, 0)
  }
  get actor() { return nextPlayer(this.#state) }
  get phase() { return this.#state.phase }
  get length() { return this.#history.length }
  get result() { return structuredClone(this.#state.result) }
  get hash() { return stateHash(this.#state) }
  /** Detached current referee-free game state. Never used as a replay input. */
  snapshot(): Game { return structuredClone(this.#state) }
  log(): GameLog {
    return { version: 2, options: { ...this.#options }, setupDice: [...this.#setupDice],
      actions: structuredClone(this.#history), stateHash: this.hash }
  }

  validate(action: unknown): { ok: true } | { ok: false, error: string } {
    try {
      const a = actionSchema.parse(action)
      if (!this.#prepared || !sameOrder(this.#prepared.action, a)) {
        const state = structuredClone(this.#state)
        runAction(state, a)
        this.#prepared = { action: a, state }
      }
      return { ok: true }
    } catch (e) {
      if (!(e instanceof RuleError || e instanceof z.ZodError || e instanceof RangeError)) throw e
      return { ok: false, error: describeError(e) }
    }
  }
  #commit(a: ParsedAction) {
    const prepared = this.#prepared
    this.#prepared = undefined
    if (prepared && sameOrder(prepared.action, a)) {
      this.#checkpoint = { revision: this.length, state: this.#state }
      this.#state = prepared.state
      return
    }
    if (!this.#checkpoint || this.length - this.#checkpoint.revision >= 32)
      this.#checkpoint = { revision: this.length, state: structuredClone(this.#state) }
    // This transition is synchronous. Nothing observes the private board
    // until success, even if rejection follows a move, debit or roll.
    try {
      runAction(this.#state, a)
    } catch (error) {
      const { revision, state } = this.#checkpoint
      this.#checkpoint = undefined
      for (let i = revision; i < this.length; i++) {
        const { actor, name, data } = this.#history[i]
        runAction(state, { actor, name, data })
      }
      this.#state = state
      throw error
    }
  }
  submit(action: Action) {
    const a = actionSchema.parse(action)
    const entry = { ...stamp(this.#state), ...a }
    const draws = this.#state.world!.draws
    this.#commit(a)
    this.#history.push({ ...entry, dice: diceSince(this.#state, draws) })
  }

  // Capability for an individual player. Every exposed object is a copy.
  port(who: Side) {
    const actor = side.parse(who)
    let revision = -1
    let position: Game | undefined
    let moves: ReturnType<typeof movementProbe>
    const legal = (d: Decision) => {
      const outcome = this.validate({ ...d, actor })
      return outcome.ok ? outcome : publicRejection(d.name, d.data, this.phase)
    }
    return Object.freeze({
      side: actor,
      status: () => input(this.#state, actor),
      view: () => observe(this.#state, actor),
      moves: (id: string) => {
        if (this.actor !== actor || interrupt(this.#state) || !['movement','reaction','trucks'].includes(this.phase)) return []
        if (revision !== this.length || position !== this.#state) {
          revision = this.length
          position = this.#state
          moves = movementProbe(this.#state, actor)
        }
        return moves(id)
      },
      validate: legal,
    })
  }

  static replay(raw: unknown): Match {
    const log = logSchema.parse(raw)
    const match = new Match(log.options)
    checkDice(match.#setupDice, log.setupDice)
    // Replay into a new, unobservable instance. There is no need to clone it
    // between orders. A failed replay discards the instance in its entirety.
    for (const [index, e] of log.actions.entries()) {
      const s = match.#state
      try {
        check(e.turn === s.turn && e.stage === s.stage && e.phase === s.phase, 'Out-of-sequence action')
        const draws = s.world!.draws
        runAction(s, { actor: e.actor, name: e.name, data: e.data })
        checkDice(diceSince(s, draws), e.dice)
        match.#history.push(e)
      } catch (error) {
        throw new RuleError('Action ' + (index + 1) + ' at ' + e.turn + '.' + e.stage + ' ' + e.phase +
          ' (' + e.actor + ' ' + e.name + ') — ' + describeError(error))
      }
    }
    check(match.hash === log.stateHash, 'Replay ended with a different state hash')
    return match
  }
}
export type PlayerPort = ReturnType<Match['port']>
export const createMatch = (config: Config = {}) => new Match(config)
export const replay = (raw: unknown) => Match.replay(raw)
