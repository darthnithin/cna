import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { ResolvedConfig } from '../src/gameplay.ts'

/** Comparing only a run with its own replay misses coordinated changes in
 * setup, play or scoring. Opt in to comparison with the published games. */
export function expectedReceipt(kind: 'active' | 'defaults', options: ResolvedConfig) {
  const { seed, scenario, mode, openingRoll, earnedAces } = options
  const file = new URL('../docs/verification.json', import.meta.url)
  const proof = JSON.parse(readFileSync(file, 'utf8'))
  if (kind === 'active' && (openingRoll || earnedAces)) {
    const variants = proof.variants.filter(({options:o}: {options:ResolvedConfig}) =>
      scenario === o.scenario && seed === o.seed && mode === o.mode &&
      openingRoll === o.openingRoll && !!earnedAces === !!o.earnedAces)
    assert.equal(variants.length, 1, 'Missing or duplicate optional-rule receipt for ' + JSON.stringify(options))
    return variants[0].receipt as Record<string, unknown>
  }
  assert.equal(seed, proof.seed, 'Expected the published seed for --check')
  assert.ok(!openingRoll && !earnedAces, 'Expected historical initiative and normal aces for --check')
  if (kind === 'active') assert.equal(mode, proof.mode, 'Expected full mode for the scripted games')
  const matches = proof[kind].filter((row: { scenario: string, mode?: string }) =>
    row.scenario === scenario && (kind === 'active' || row.mode === mode))
  assert.equal(matches.length, 1, 'Missing or duplicate ' + kind + ' receipt for ' + scenario + ' ' + mode)
  return matches[0] as Record<string, unknown>
}
