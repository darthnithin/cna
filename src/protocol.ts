import { z } from 'zod'
import type { Match } from './match.ts'
import { orderSchema, publicRejection } from './match.ts'
import { actionSchema } from './gameplay.ts'
import { viewRegisters } from './observation.ts'
import { check, hex, id } from './rules.ts'
import { describeError } from './session.ts'
import { cell, distance, edge, neighbors, place } from './world/map.ts'

/** One trusted host multiplexes the two players. No caller can load a
 * snapshot, choose a die, request an opponent view or bypass turn ownership. */
const request = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('status') }),
  z.strictObject({ op: z.literal('view'), registers: z.array(z.enum(viewRegisters)).max(viewRegisters.length).optional() }),
  z.strictObject({ op: z.literal('moves'), unit: id }),
  z.strictObject({ op: z.literal('hex'), hex }),
  z.strictObject({ op: z.literal('distance'), from: hex, to: hex }),
  z.strictObject({ op: z.literal('place'), id }),
  z.strictObject({ op: z.literal('schema'), name: z.string() }),
  z.strictObject({ op: z.literal('validate'), action: actionSchema }),
  z.strictObject({ op: z.literal('submit'), revision: z.int().nonnegative(), action: actionSchema }),
])
export function status(m: Match) {
  return { revision: m.length, ...(m.actor ? m.port(m.actor).status() :
    { phase: m.phase, current: null, result: m.result, orders: [], choices: [] }) }
}
export function respond(m: Match, value: unknown) {
  try {
    const q = request.parse(value)
    if (q.op === 'status') return { ok: true, status: status(m) }
    if (q.op === 'schema') return { ok: true, schema: orderSchema(q.name) }
    if (q.op === 'hex') return {
      ok: true, cell: cell(q.hex),
      neighbors: neighbors(q.hex).map(to => ({ to, ...edge(q.hex, to) })),
    }
    if (q.op === 'place') return { ok: true, hexes: place(q.id) }
    if (q.op === 'distance') {
      const range = distance(cell(q.from).id, cell(q.to).id)
      return { ok: true, distance: Number.isFinite(range) ? range : null }
    }
    check(m.actor, 'Game is over')
    const p = m.port(m.actor)
    if (q.op === 'view') return { ok: true, view: p.view(q.registers) }
    if (q.op === 'moves') return { ok: true, moves: p.moves(q.unit) }
    check(q.action.actor === m.actor, 'Wrong commander')
    if (q.op === 'validate') return p.validate(q.action)
    check(q.revision === m.length, 'Stale command revision')
    try {
      m.submit(q.action)
    } catch {
      return { ...publicRejection(q.action.name, q.action.data, m.phase), revision: m.length }
    }
    return { ok: true, status: status(m) }
  } catch (error) {
    return { ok: false, error: describeError(error), revision: m.length }
  }
}
