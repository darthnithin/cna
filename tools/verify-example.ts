import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { replay, orderCatalog, statechart, dot } from '../src/index.ts'

// Run the portable CLI outside the checkout. A replay must reconstruct
// everything from options and decisions, including non-public registers.
const file = (path: string) => fileURLToPath(new URL('../' + path, import.meta.url))
const read = (path: string) => JSON.parse(readFileSync(file(path), 'utf8'))
const record = read('examples/last-chance.json')
const source = replay(record)
assert.equal(source.phase, 'finished')
assert.equal(source.actor, null)
assert.deepEqual(source.log(), record)
assert.deepEqual(read('dist/statechart.json'), statechart())
assert.equal(readFileSync(file('dist/statechart.dot'), 'utf8'), dot() + '\n')
assert.deepEqual(read('dist/orders.json'), JSON.parse(JSON.stringify(orderCatalog())))

const dir = mkdtempSync(join(tmpdir(), 'cna-'))
try {
  const output = join(dir, 'state.json')
  const cli = JSON.parse(execFileSync(process.execPath, [
    file('dist/cna.mjs'), 'replay', file('examples/last-chance.json'), '--state', output,
  ], { cwd: dir, encoding: 'utf8' }))
  assert.deepEqual(cli.result, source.result)
  assert.equal(cli.stateHash, source.hash)
  assert.equal(cli.actions, source.length)
  assert.equal(readFileSync(output, 'utf8'), JSON.stringify(source.snapshot(), null, 2) + '\n')
  console.log('Source and built CLI reproduce the same complete state after', source.length, 'actions.', source.hash)
} finally {
  rmSync(dir, { recursive: true, force: true })
}
