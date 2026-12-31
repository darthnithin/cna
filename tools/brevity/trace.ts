import assert from 'node:assert/strict'
import type { Side } from '../../src/model.ts'
import { posts } from './orders.ts'

export type UnitReading = {
  side: Side, at: string, toe: number, cpa: number, cp: number, morale: number, cohesion: number,
  weapons: Record<string, number>,
}
export type Outcome = { winner: Side, level: string, points: Record<Side,number> } | null
export interface Position {
  units: Record<string, UnitReading>
  control: Record<string, Side>
  result: Outcome
}
export interface Entry {
  actor: Side, order: unknown, dice: number[], events?: unknown[], error?: string
}
export type Combat =
  | { type: 'assault', attack: number, defense: number, column: number, attackerLoss: number, defenderLoss: number, retreat: number, engaged: boolean }
  | { type: 'barrage', side: Side, reading: number, points: number }
  | { type: 'anti-armor', side: Side, reading: number, damage: number }
export interface Reading extends Position {
  key: string, rolls: number[], count: number, errors: string[]
}
export interface Trace {
  entries: Entry[], checkpoints: Reading[], replayed: boolean, faces: number[], combat: Combat[]
}
export function ownership(control: Record<string, Side>) {
  return Object.fromEntries(posts.map(at => [at, control[at]]))
}
export function recorder(read: () => Position) {
  const trace: Trace = { entries: [], checkpoints: [], replayed: false, faces: [], combat: [] }
  let from = 0
  function checkpoint(key: string) {
    assert.ok(!trace.checkpoints.some(r => r.key === key), 'Duplicate checkpoint ' + key)
    const updates = trace.entries.slice(from)
    from = trace.entries.length
    const rolls = updates.flatMap(x => x.dice)
    trace.faces.push(...rolls)
    const errors = updates.flatMap(e => e.error ? [e.error] : [])
    trace.checkpoints.push({ key, ...read(), rolls, count: trace.faces.length, errors })
  }
  return { trace, checkpoint }
}
