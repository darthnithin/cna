import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createMatch, replay, orderCatalog, statechart, dot } from '../src/index.ts'
import { readJson } from '../src/files.ts'

// Run the portable CLI outside the checkout. A replay must reconstruct
// everything from options and decisions, including non-public registers.
const file = (path: string) => fileURLToPath(new URL('../' + path, import.meta.url))
const read = (path: string) => readJson(file(path))
const { values } = parseArgs({ options: { log: { type: 'string' }, viewer: { type: 'boolean' } } })
const path = values.log ? resolve(values.log) : file('examples/last-chance.json')
const record = readJson(path)
const source = replay(record)
assert.equal(source.phase, 'finished')
assert.equal(source.actor, null)
assert.deepEqual(source.log(), record)
assert.deepEqual(read('dist/statechart.json'), statechart())
assert.equal(readFileSync(file('dist/statechart.dot'), 'utf8'), dot() + '\n')
assert.deepEqual(read('dist/orders.json'), JSON.parse(JSON.stringify(orderCatalog())))

const dir = mkdtempSync(join(tmpdir(), 'cna-'))
try {
  // A different cwd alone still lets Node resolve packages next to the
  // original bundle. Copy the public runtime away from the checkout.
  const root = join(dir, 'portable')
  for (const name of ['cna.mjs', 'index.mjs', 'node', 'data'])
    cpSync(file('dist/' + name), join(root, name), { recursive: true })
  const api: typeof import('../src/index.ts') = await import(pathToFileURL(join(root, 'index.mjs')).href)
  const options = source.log().options
  assert.deepEqual(api.createMatch(options).snapshot(), createMatch(options).snapshot())
  const output = join(dir, 'state.json')
  const cli = JSON.parse(execFileSync(process.execPath, [
    join(root, 'cna.mjs'), 'replay', path, '--state', output,
  ], { cwd: dir, encoding: 'utf8' }))
  assert.deepEqual(cli.result, source.result)
  assert.equal(cli.stateHash, source.hash)
  assert.equal(cli.actions, source.length)
  assert.equal(readFileSync(output, 'utf8'), JSON.stringify(source.snapshot(), null, 2) + '\n')
  console.log('Source and built CLI reproduce the same complete state after', source.length, 'actions.', source.hash)
  if (!values.log || values.viewer) {
    const html = join(dir, 'new recording.html')
    const named = join(dir, 'game recording.json.gz')
    cpSync(path, named)
    execFileSync(process.execPath, [join(root, 'cna.mjs'), 'viewer', '--log', named, '--out', html],
      { cwd: dir, stdio: 'inherit' })
    execFileSync(process.execPath, [file('tools/verify-viewer.ts'), '--log', named, '--html', html],
      { cwd: dir, stdio: 'inherit' })
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}
