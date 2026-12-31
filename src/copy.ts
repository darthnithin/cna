import type { Game } from './model.ts'

/** Internal game state is plain records, arrays and primitives. Copy this
 * graph directly for transactional drafts. Keep shared rows shared (e.g.
 * aircraft capabilities), preserve missing keys, undefined and signed zero.
 * No cache or reference to the source board escapes the copy. */
export function copyGame(s: Game): Game {
  const seen = new Map<object, object>()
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
