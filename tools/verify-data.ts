import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { scenarios } from '../src/model.ts'
import { scenarioData, table } from '../src/setup/scenario.ts'

const base = fileURLToPath(new URL('../data/', import.meta.url))
const manifest: Record<string, string> = JSON.parse(readFileSync(resolve(base, 'checksums.json'), 'utf8'))
const files = ['LICENSE-DATA', ...['map','oa','scenarios','tables','errata'].flatMap(folder =>
  readdirSync(resolve(base, folder)).filter(f => !f.startsWith('.')).map(f => folder + '/' + f))]
assert.deepEqual(files.sort(), Object.keys(manifest).sort(), 'Data file list changed')
for (const file of files) {
  const raw = readFileSync(resolve(base, file))
  assert.equal(createHash('sha256').update(raw).digest('hex'), manifest[file], file)
  if (file.endsWith('.json')) JSON.parse(raw.toString())
  if (file.startsWith('tables/')) table(file.slice(7, -5))
}
for (const id of scenarios) scenarioData(id)
console.log('Verified ' + files.length + ' pinned CC0 files, loaded all tables and resolved ' + scenarios.length + ' scenario starts.')
