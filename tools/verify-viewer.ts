/** Read back a built viewer independently of the projection cache.
 * The engine proof happens during the build. Here the goal is to detect
 * stale artifacts, missing orders, broken seeking and missing assets. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { readJson } from '../src/files.ts'
import type { GameLog } from '../src/match.ts'
import { Archive, sides, type Recording } from '../ui/archive.ts'
import { controlledHexes, onBoard, orderPath, pieces, stacks } from '../ui/board.ts'

const {
  values: { log, html },
} = parseArgs({
  options: {
    log: { type: 'string', default: 'examples/campaign.json.gz' },
    html: { type: 'string', default: 'dist/campaign.html' },
  },
})
const expected = readJson(log) as GameLog
const document = readFileSync(html, 'utf8')
// Keep the multi-megabyte bundle out of assertion messages. The first
// scan covers HTML tags and style sheets, leaving the script text alone.
const shell = document.replace(/(<script\b[^>]*>)[\s\S]*?<\/script>/gi, '$1</script>')
assert.ok(shell.includes("default-src 'none'"), 'Missing default content policy')
assert.ok(shell.includes("connect-src 'none'"), 'Missing network restriction')
assert.equal(shell.match(/data:font\/woff2;base64,/g)?.length, 5, 'Missing embedded typefaces')
assert.ok(!/<(?:link|script|iframe|img)\b[^>]*\s(?:src|href)=/i.test(shell), 'External resource in the HTML shell')
assert.ok(!/url\(\s*["']?(?:https?:)?\/\//i.test(shell), 'External style resource')
assert.ok(document.includes('<script>') && !document.includes('/* application */'), 'Missing application bundle')
const payload = document.match(/<script type="application\/octet-stream" id="recording">([a-zA-Z0-9+\/=]+)<\/script>/)
assert.ok(payload, 'No embedded recording')
const packed = JSON.parse(gunzipSync(Buffer.from(payload[1], 'base64')).toString('utf8')) as Recording
const archive = new Archive(packed),
  { reel } = archive
assert.equal(expected.version, 2)
assert.equal(reel.hash, expected.stateHash)
assert.deepEqual(reel.options, expected.options)
assert.deepEqual(reel.setupDice, expected.setupDice)
assert.equal(reel.actions.length, expected.actions.length)
let rolls = reel.setupDice.length
for (const [i, action] of reel.actions.entries()) {
  const { revision, summary, unit, airframe, from, to, target, changed, ...entry } = action
  assert.equal(revision, i + 1)
  assert.deepEqual(entry, expected.actions[i], 'Action ' + revision)
  assert.ok(summary)
  assert.ok(orderPath(action).every(onBoard))
  assert.equal(changed, reel.affected(revision).length)
  rolls += entry.dice.length
}

// Seek backwards across checkpoints, visiting every stage and highlight.
const visits = new Set([0, archive.last, ...archive.sequence('stages'), ...archive.sequence('highlights')])
for (const n of [...visits].sort((a, b) => b - a)) {
  const frame = reel.frame(n)
  const clock = archive.clock(n)
  assert.deepEqual([frame.revision, frame.turn, frame.stage], [n, clock.turn, clock.stage])
  assert.equal(frame.result?.winner, n === archive.last ? reel.result?.winner : undefined)
  assert.ok(archive.date(frame))
  for (const [id] of controlledHexes(frame.control)) assert.ok(onBoard(id))
  const groups = stacks(frame)
  for (const lens of ['all', 'air', 'supply', 'ground', 'fleet'] as const) {
    const seen = new Set<string>()
    for (const m of pieces(groups, lens)) {
      assert.ok(onBoard(m.hex) && Number.isFinite(m.x) && Number.isFinite(m.z))
      const id = m.side + m.hex
      assert.ok(!seen.has(id), 'Duplicated piece ' + id)
      seen.add(id)
    }
  }
  for (const s of sides) {
    const view = reel.frame(n, s)
    assert.equal(view.victory, null)
    assert.ok(view.air.every(a => a.side === s))
    assert.ok(view.units.every(u => u.side === s || (u.masked && !u.equipment.length && !u.toe)))
    assert.ok(view.depots.every(d => d.side === s || d.masked))
  }
}
console.log(html + ' · ' + reel.stages.length + ' stages · ' + archive.last + ' decisions · ' + rolls + ' rolls')
console.log(visits.size + ' positions checked · ' + reel.hash)
if (reel.result) console.log(reel.result)
