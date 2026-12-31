/**
 * The board is owned by the engine. Only actions in the commander registry
 * cross the agent boundary. A Control is always compiled here, never supplied
 * by a player or loaded directly from a saved game.
 */
import { z } from 'zod'
import { isCampaign, monthSlots, partialMonth } from './calendar.ts'
import { completionRole, createGame, dispatchControl } from './engine.ts'
import { optionsSchema, type Control } from './events.ts'
import { other, sides, type Game, type Side } from './model.ts'
import { commands, enterPlay, hasPlay, permitted, resolvePlay } from './play/registry.ts'
import { closeAssault, fallbackWindow, resolveFallback } from './play/combat.ts'
import { needsReaction } from './play/movement.ts'
import { intakeWindow, passIntake } from './play/prisoners.ts'
import { finishBrevityPlacement, startBrevity } from './play/brevity.ts'
import { interceptWindow, passIntercept } from './play/recon.ts'
import { syncPorts } from './play/shipping.ts'
import { pair, roll } from './random.ts'
import { actors, check, side } from './rules.ts'
import { arrivals, organizationChanges, withdrawals } from './setup/arrivals.ts'
import { airArrivals, airWithdrawals } from './setup/air-arrivals.ts'
import { deploy } from './setup/deployment.ts'
import { ground } from './setup/ground.ts'
import { reconcileCounters } from './setup/oa.ts'
import { assertOpeningFacilities, skies } from './setup/skies.ts'
import { stock } from './setup/stock.ts'
import { updateControl } from './world/board.ts'
import { campaignFacts, finalFacts, noteCampaignOccupation } from './world/victory.ts'

const baseConfig = optionsSchema.safeExtend({
  seed: z.int().min(0).max(0xffffffff).default(1979), earnedAces: z.boolean().optional(),
}).refine(o => !o.earnedAces || o.scenario === 'campaign' && (o.mode === 'full' || o.mode === 'air'), {
  message: '§40.18 Earned aces require the full-length campaign with the air game',
})
export type Config = z.input<typeof baseConfig>
export const configSchema = z.preprocess((v: Config) =>
  v?.scenario === 'brevity' && v.mode === undefined ? { ...v, mode: 'land' } : v, baseConfig)
export type ResolvedConfig = z.output<typeof configSchema>
export const actionSchema = z.strictObject({
  actor: side, name: z.string().min(1).max(100), data: z.record(z.string(), z.json()).default({}),
})
export type Action = z.input<typeof actionSchema>
export type ParsedAction = z.output<typeof actionSchema>
declare module './model.ts' {
  interface World {
    /** Phase consequences are resolved. Resume after the captor's disposition. */
    pendingControl?: Control
  }
}

function occupy(s: Game) {
  reconcileCounters(s)
  updateControl(s)
  syncPorts(s)
  noteCampaignOccupation(s)
}

function arrive(s: Game) {
  if (s.phase === 'reorganization') organizationChanges(s)
  if (s.phase === 'arrivals' && s.scenario !== 'brevity') {
    arrivals(s)
    airArrivals(s)
  }
  if (s.phase === 'stageEnd' && s.scenario !== 'brevity') {
    withdrawals(s)
    airWithdrawals(s)
  }
  enterPlay(s)
  occupy(s)
}

export function startGame(config: ResolvedConfig): Game {
  const { seed, earnedAces, ...rules } = config
  const s = createGame(rules)
  s.world = { seed, draws: 0, control: {} }
  if (s.scenario === 'brevity') {
    startBrevity(s)
    arrive(s)
    return s
  }
  if (earnedAces) s.world.earnedAces = { sequence: { axis: 0, cw: 0 }, pending: {} }
  deploy(s)
  updateControl(s)
  ground(s)
  skies(s)
  stock(s)
  arrive(s)
  assertOpeningFacilities(s)
  return s
}

// Joint planning is sequential on the wire. Once locked, a commander cannot
// inspect and revise the first orders after the opponent has committed.
export function interrupt(s: Game) {
  const defender = fallbackWindow(s)
  if (defender) return { kind: 'fallback', actor: defender } as const
  const captor = intakeWindow(s)
  if (captor) return { kind: 'prisoners', actor: captor } as const
  const raider = s.phase === 'trucks' && interceptWindow(s)
  return raider ? { kind: 'intercept', actor: raider } as const : null
}
export function nextPlayer(s: Game): Side | null {
  if (s.phase === 'finished') return null
  const window = interrupt(s)
  if (window) return window.actor
  if (s.phase === 'organization') return s.initiative
  const role = completionRole(s)
  if (role === 'both') {
    const first = s.phasing ?? s.initiative ?? sides[0]
    return s.confirmed.includes(first) ? other(first) : first
  }
  const who = actors(s, role)[0]
  return who === 'referee' ? null : who
}

/** Exhaustive control choices. The first one is the deterministic default. */
export function choices(s: Game, actor: Side): ParsedAction[] {
  if (actor !== nextPlayer(s)) return []
  const out: ParsedAction[] = [{ actor, name: 'pass', data: {} }]
  if (interrupt(s)) return out
  switch (s.phase) {
    case 'railPlan':
      for (const slot of monthSlots(s)) out.push({ actor, name: 'railPlan', data: { ...slot } })
      if (partialMonth(s)) out.push({ actor, name: 'railOutside', data: {} })
      break
    case 'declaration':
      for (const first of sides) out.push({ actor, name: 'declare', data: { first } })
      break
    case 'organization':
      for (const segment of s.pending) out.push({ actor, name: 'select', data: { segment } })
      break
    case 'release':
      if (s.scenario !== 'brevity') out.push({ actor, name: 'repeat', data: {} })
      break
  }
  return out
}

function control(s: Game, input: ParsedAction): Control {
  const { actor, name, data } = input
  // Enumerating the small control domains here also rejects surplus fields.
  check(choices(s, actor).some(c => c.name === name && Object.keys(c.data).length === Object.keys(data).length &&
    Object.entries(c.data).every(([k, v]) => data[k] === v)), 'Illegal ' + name + ' at ' + s.phase)
  switch (s.phase) {
    case 'declaration': return { type: 'declare', actor, first: name === 'declare' ? data.first as Side : actor }
    case 'organization': return { type: 'select', actor: 'referee', segment: name === 'select' ?
      data.segment as Game['pending'][number] : s.pending[0] }
    case 'railPlan': {
      if (name === 'railOutside' || name === 'pass' && partialMonth(s)) return { type: 'railOutside', actor: 'cw' }
      const slots = monthSlots(s)
      const date = name === 'railPlan' ? slots.find(d => d.turn === data.turn && d.stage === data.stage)! : slots.at(-1)!
      return { type: 'railPlan', actor: 'cw', ...date }
    }
    case 'release': return { type: 'release', actor, repeat: name === 'repeat' }
    default: return { type: 'done', actor, phase: s.phase }
  }
}

function execute(s: Game, e: Control) {
  const joint = completionRole(s) === 'both'
  if (e.type === 'done' && joint && !s.confirmed.length) {
    dispatchControl(s, e)
    return
  }
  if (e.type !== 'react') {
    resolvePlay(s)
    noteCampaignOccupation(s)
    if (intakeWindow(s)) {
      s.world!.pendingControl = e
      occupy(s)
      return
    }
  }
  finish(s, e)
}

function finish(s: Game, e: Control) {
  const from = s.phase
  if (e.type === 'endStage' && isCampaign(s)) e = { type: 'endStage', actor: 'referee', ...campaignFacts(s) }
  dispatchControl(s, e)
  if (from === 'reaction' && s.phase === 'movement') occupy(s)
  else arrive(s)
}

function forced(s: Game): Control | null {
  if (fallbackWindow(s) || intakeWindow(s)) return null
  switch (s.phase) {
    case 'finished': return null
    case 'rommel': return { type: 'rommel', actor: 'axis', dice: pair(s) }
    case 'initiative': return s.initiative
      ? { type: 'done', actor: 'referee', phase: s.phase }
      : { type: 'initiative', actor: 'referee', axis: roll(s), cw: roll(s) }
    case 'weather': return { type: 'weather', actor: s.initiative!, dice: pair(s) }
    case 'stormLocation': return { type: 'locate', actor: s.initiative!, die: roll(s) }
    case 'stageEnd': return { type: 'endStage', actor: 'referee' }
    case 'victory': return { type: 'score', actor: 'referee', facts: finalFacts(s) }
    case 'setup': case 'railPlan': case 'declaration': case 'organization': case 'release': return null
  }
  if (needsReaction(s)) return { type: 'react', actor: s.phasing! }
  const actor = nextPlayer(s)
  if (actor && hasPlay(s, actor)) return null
  return { type: 'done', actor: actor ?? 'referee', phase: s.phase }
}

/** Authorization, wire syntax and control choices are read-only. Resolve
 * these before the rollback boundary, including for a direct submission.
 * A preview may also rule out a command with a cheaper local trial. */
export function prepareAction(s: Game, a: ParsedAction, preview = true): () => void {
  check(s.phase !== 'finished', 'The game is over')
  const actor = nextPlayer(s)
  check(a.actor === actor, 'Waiting for ' + actor + ' at ' + s.phase)
  const play = commands.get(a.name)
  let run: () => void
  if (play) {
    check(permitted(s, a.actor, play), a.name + ' unavailable to ' + a.actor + ' at ' + s.phase + ' (§' + play.rule + ')')
    const command = play.prepare(s, a.actor, a.data, preview)
    run = () => {
      command()
      occupy(s)
      if (s.phase === 'setup' && s.scenario !== 'brevity') assertOpeningFacilities(s)
    }
  } else if (fallbackWindow(s)) {
    check(a.name === 'pass' && !Object.keys(a.data).length, 'Only a retreat order or pass is available')
    run = () => { resolveFallback(s); occupy(s) }
  } else if (intakeWindow(s)) {
    check(a.name === 'pass' && !Object.keys(a.data).length, 'Only prisoner disposition or pass is available')
    run = () => { passIntake(s, a.actor); occupy(s) }
  } else if (s.phase === 'trucks' && interceptWindow(s) && a.name === 'pass') {
    check(!Object.keys(a.data).length, 'Intercept pass takes no parameters')
    run = () => passIntercept(s)
  } else if (s.phase === 'assault' && s.registers.combat.assaultTargets.length) {
    // Passing on target priority can never waive the other side's retreat.
    check(a.name === 'pass' && !Object.keys(a.data).length, 'Choose an assault or pass')
    run = () => { closeAssault(s, s.registers.combat.assaultTargets[0]); occupy(s) }
  } else {
    const choice = control(s, a)
    run = () => {
      if (s.scenario === 'brevity' && (s.phase === 'setup' || s.phase === 'arrivals')) {
        finishBrevityPlacement(s, a.actor)
        occupy(s)
      }
      execute(s, choice)
    }
  }
  return () => { run(); automatic(s) }
}

/** Mutates a private draft. A rejection discards the entire draft, including dice. */
export function runAction(s: Game, a: ParsedAction) {
  prepareAction(s, a, false)()
}

function automatic(s: Game) {
  // Any roll, mandatory cleanup, arrival or assessment that needs no decision
  // belongs to this transition. No replay record can supply a random outcome.
  for (let n = 0; ; n++) {
    if (s.world!.pendingControl && !intakeWindow(s)) {
      const next = s.world!.pendingControl
      delete s.world!.pendingControl
      finish(s, next)
    }
    const e = forced(s)
    if (!e) break
    check(n < 1024, 'Automatic transition loop at ' + s.phase)
    execute(s, e)
  }
}
