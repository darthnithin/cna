import type { Game } from './model.ts'

/** Internal game state is plain records, arrays and primitives. Copy this
 * graph directly for transactional drafts. Keep shared rows shared (e.g.
 * aircraft capabilities), preserve missing keys, undefined and signed zero.
 * A caller can explicitly retain a read-only subtree for a narrow trial.
 * Transaction checkpoints always detach the entire graph. */
export function copyGame(s: Game, options?: { readOnly: readonly object[] }): Game {
  const seen = new Map<object, object>()
  if (options) for (const row of options.readOnly) seen.set(row, row)
  function copy(value: object): object {
    const found = seen.get(value)
    if (found) return found
    const result = (Array.isArray(value) ? new Array(value.length) : {}) as Record<string, unknown>
    seen.set(value, result)
    for (const key of Object.keys(value)) {
      const item = (value as Record<string, unknown>)[key]
      const child = item !== null && typeof item === 'object' ? copy(item) : item
      if (key === '__proto__')
        Object.defineProperty(result, key, { value: child, writable: true, enumerable: true, configurable: true })
      else result[key] = child
    }
    return result
  }
  return copy(s) as Game
}

/** Detach an explicitly granted view of plain game data. Match a JSON wire
 * round trip: repeated rows are independent, absent object fields disappear,
 * array holes become null and negative zero becomes zero. */
export function copyView<T>(data: T): T {
  function copy(value: unknown): unknown {
    if (typeof value === 'number') return Number.isFinite(value) ? value || 0 : null
    if (value === null || typeof value !== 'object') return value
    if (Array.isArray(value)) {
      const a = new Array(value.length)
      for (let i = 0; i < value.length; i++) a[i] = copy(value[i]) ?? null
      return a
    }
    const result: Record<string, unknown> = {}
    for (const key of Object.keys(value)) {
      const item = (value as Record<string, unknown>)[key]
      if (item === undefined) continue
      const child = copy(item)
      if (key === '__proto__')
        Object.defineProperty(result, key, { value: child, writable: true, enumerable: true, configurable: true })
      else result[key] = child
    }
    return result
  }
  return copy(data) as T
}
