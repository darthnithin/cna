import { indexRosters } from './rosters.ts'
import { copyGame } from './copy.ts'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import {
  actionSchema, choices, configSchema, interrupt, nextPlayer, prepareAction, runAction, startGame,
  type Action, type Config, type ParsedAction, type ResolvedConfig,
} from './gameplay.ts'
import { phases, type Game, type Side } from './model.ts'
import { playerView } from './observation.ts'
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
export const logSchema = z.strictObject({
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
  // A committed position is represented by the board, or by its private
  // checkpoint plus at most 127 receipts while a validated order is pending.
  #state?: Game
  #checkpoint?: { revision: number, state: Game }
  // Amortize whole-board copies during sustained play. After any restore
  // (including a read of the committed position during a preview), return
  // to short intervals for callers exploring several alternatives.
  #interval = 32
  #prepared?: { action: ParsedAction, state: Game, before: ReturnType<typeof stamp>, draws: number }

  constructor(config: Config = {}) {
    this.#options = configSchema.parse(config)
    this.#state = startGame(this.#options)
    this.#setupDice = diceSince(this.#state, 0)
  }
  #restore() {
    const { revision, state } = this.#checkpoint!
    this.#checkpoint = undefined
    this.#interval = 8
    for (let i = revision; i < this.length; i++) {
      const { actor, name, data } = this.#history[i]
      indexRosters(state)
      runAction(state, { actor, name, data })
    }
    return state
  }
  // Every reader gets the last committed position, even between validate
  // and submit. A read can materialize it without discarding the candidate.
  get #current(): Game {
    const s = this.#state ??= this.#restore()
    indexRosters(s)
    return s
  }
  get actor() { return this.#prepared?.action.actor ?? nextPlayer(this.#current) }
  get phase() { return this.#prepared?.before.phase ?? this.#current.phase }
  get length() { return this.#history.length }
  get result() { return structuredClone(this.#current.result) }
  get hash() { return stateHash(this.#current) }
  /** Detached current referee-free game state. Never used as a replay input. */
  snapshot(): Game { return structuredClone(this.#current) }
  /** One accepted decision for a trusted host, without copying the whole log.
   * Revision zero is setup and has no corresponding order. */
  receipt(revision: number): LogEntry {
    check(Number.isSafeInteger(revision) && revision > 0 && revision <= this.length, 'Unknown order revision')
    return entrySchema.parse(this.#history[revision - 1])
  }
  log(): GameLog {
    return { version: 2, options: { ...this.#options }, setupDice: [...this.#setupDice],
      actions: structuredClone(this.#history), stateHash: this.hash }
  }

  // No caller can observe a synchronous transition before success. On
  // failure discard the entire draft, including any debits and die rolls.
  #apply(run: () => void) {
    const s = this.#current
    if (!this.#checkpoint || this.length - this.#checkpoint.revision >= this.#interval) {
      if (this.#checkpoint) this.#interval = Math.min(128, 2 * this.#interval)
      this.#checkpoint = { revision: this.length, state: copyGame(s) }
    }
    try { run() } catch (error) {
      this.#state = this.#restore()
      throw error
    }
  }
  validate(action: unknown): { ok: true } | { ok: false, error: string } {
    try {
      const a = actionSchema.parse(action)
      if (!this.#prepared || !sameOrder(this.#prepared.action, a)) {
        const state = this.#current
        const before = stamp(state), draws = state.world!.draws
        this.#apply(prepareAction(state, a))
        // Keep the result private until exactly this order is submitted.
        this.#prepared = { action: a, state, before, draws }
        this.#state = undefined
      }
      return { ok: true }
    } catch (e) {
      if (!(e instanceof RuleError || e instanceof z.ZodError || e instanceof RangeError)) throw e
      return { ok: false, error: describeError(e) }
    }
  }
  submit(action: Action) {
    const a = actionSchema.parse(action)
    const prepared = this.#prepared
    this.#prepared = undefined
    if (prepared && sameOrder(prepared.action, a)) {
      if (this.#state) this.#checkpoint = { revision: this.length, state: this.#state }
      this.#state = prepared.state
      this.#history.push({ ...prepared.before, ...a, dice: diceSince(prepared.state, prepared.draws) })
      return
    }
    const s = this.#current
    const entry = { ...stamp(s), ...a }
    const draws = s.world!.draws
    this.#apply(prepareAction(s, a, false))
    this.#history.push({ ...entry, dice: diceSince(s, draws) })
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
      status: () => input(this.#current, actor),
      /** The clock and map plus all ledgers, or just the named ledgers. */
      view: playerView(() => this.#current, actor),
      moves: (id: string) => {
        if (this.actor !== actor || interrupt(this.#current) || !['movement','reaction','trucks'].includes(this.phase)) return []
        if (revision !== this.length || position !== this.#current) {
          revision = this.length
          position = this.#current
          moves = movementProbe(this.#current, actor)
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
      const s = match.#current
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
