import { z } from 'zod'
import { die, side } from './rules.ts'
import { modes, organization, phases, playableScenarios } from './model.ts'
import { optionalInitiative } from './calendar.ts'

export const optionsSchema = z.strictObject({
  scenario: z.enum(playableScenarios).default('campaign'),
  mode: z.enum(modes).default('full'),
  openingRoll: z.boolean().default(false),
}).refine(o => o.scenario !== 'brevity' || o.mode === 'land', {
  message: 'Operation Brevity uses the Land Game only',
}).refine(o => !o.openingRoll || optionalInitiative(o.scenario), {
  message: 'Optional opening rolls apply only to Crusader, Last Chance and Long Retreat',
})
export type Options = z.input<typeof optionsSchema>
const actor = z.enum(['referee', 'axis', 'cw'])
const phase = z.enum(phases)
const ref = z.literal('referee')
const pair = z.tuple([die, die])

/** JSON wire format. There is no event for setting the current phase. */
export const eventSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('order'), actor, name: z.string().min(1).max(120), data: z.unknown().nonoptional() }),
  z.strictObject({ type: z.literal('done'), actor, phase }),
  z.strictObject({ type: z.literal('revise'), actor: side, phase }),
  z.strictObject({ type: z.literal('railPlan'), actor: z.literal('cw'), turn: z.int().positive(), stage: z.union([z.literal(1), z.literal(2), z.literal(3)]) }),
  z.strictObject({ type: z.literal('railOutside'), actor: z.literal('cw') }),
  z.strictObject({ type: z.literal('rommel'), actor: z.literal('axis'), dice: pair }),
  z.strictObject({ type: z.literal('initiative'), actor: ref, axis: die, cw: die }),
  z.strictObject({ type: z.literal('declare'), actor: side, first: side }),
  z.strictObject({ type: z.literal('weather'), actor: side, dice: pair }),
  z.strictObject({ type: z.literal('locate'), actor: side, die }),
  z.strictObject({ type: z.literal('select'), actor: ref, segment: z.enum(organization) }),
  z.strictObject({ type: z.literal('react'), actor: side }),
  z.strictObject({ type: z.literal('release'), actor: side, repeat: z.boolean() }),
  z.strictObject({ type: z.literal('endStage'), actor: ref, heldCities: z.boolean().optional(), axisTrace: z.boolean().optional() }),
  z.strictObject({ type: z.literal('score'), actor: ref, facts: z.unknown().nonoptional() }),
])
export type Event = z.output<typeof eventSchema>
export type Control = Exclude<Event, { type: 'order' }>
