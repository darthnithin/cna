import { z } from 'zod'
import { controls, createGame, transition } from './engine.ts'
import { eventSchema, optionsSchema, type Event, type Options } from './events.ts'
import { graph } from './graph.ts'
import type { Game } from './model.ts'
import { check, RuleError } from './rules.ts'

/** A save contains *only* the options and witnessed inputs, never a trusted snapshot. */
export type RecordFile = { version: 1, options: Required<Options>, events: Event[] }
const envelope = z.strictObject({ version: z.literal(1), options: optionsSchema, events: z.array(z.unknown()) })

export function blank(options: Options = {}): RecordFile {
  return { version: 1, options: optionsSchema.parse(options), events: [] }
}
export function describeError(error: unknown): string {
  if (error instanceof z.ZodError) return error.issues.map(issue =>
    (issue.path.length ? issue.path.join('.') + ' — ' : '') + issue.message).join('\n')
  return error instanceof Error ? error.message : String(error)
}

export function replay(input: unknown, visit?: (s: Game, e: Event, index: number) => void) {
  const { options, events } = envelope.parse(input)
  const record = blank(options)
  let state = createGame(options)
  for (const [i, raw] of events.entries()) {
    try {
      const e = eventSchema.parse(raw)
      state = transition(state, e)
      record.events.push(e)
      visit?.(state, e, i)
    } catch (error) {
      throw new RuleError('Event ' + (i + 1) + ' at ' + state.turn + '.' + state.stage + ' ' + state.phase + ' — ' + describeError(error))
    }
  }
  return { state, record }
}

/** A deterministic empty-table walkthrough for audits and demonstrations. */
export function walkthrough(options: Options, until?: (s: Game) => boolean) {
  const record = blank(options)
  let state = createGame(options)
  while (state.phase !== 'finished' && !until?.(state)) {
    check(record.events.length < 100_000, 'Walkthrough stopped at ' + state.phase)
    const event = controls(state)[0]
    check(event, 'No default event at ' + graph[state.phase].title)
    state = transition(state, event)
    record.events.push(event)
  }
  return { state, record }
}

export function eventLabel(e: Event): string {
  switch (e.type) {
    case 'order': return e.name
    case 'done': return graph[e.phase].title
    case 'revise': return 'Reopened ' + graph[e.phase].title
    case 'declare': return (e.first === 'cw' ? 'Commonwealth' : 'Axis') + ' first'
    case 'initiative': return 'Initiative · ' + e.axis + ' / ' + e.cw
    case 'rommel': return 'Availability · ' + e.dice.join(' + ')
    case 'weather': return 'Weather · ' + e.dice.join('')
    case 'locate': return 'Storm location · ' + e.die
    case 'react': return 'Offered reaction'
    case 'select': return 'Selected ' + graph[e.segment].title
    case 'railOutside': return 'Water run outside the scenario'
    case 'railPlan': return 'Railway water run · ' + e.turn + '.' + e.stage
    case 'release': return e.repeat ? 'Continue movement' : 'Conclude movement'
    case 'endStage': return 'Closed operations stage'
    case 'score': return 'Recorded outcome'
  }
}
