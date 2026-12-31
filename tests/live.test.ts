import assert from 'node:assert/strict'
import test from 'node:test'
import { readJson } from '../src/files.ts'
import { createMatch, type GameLog } from '../src/match.ts'
import { Archive, categories, modes, sides, type Category, type Mode } from '../ui/archive.ts'
import { compileReel, dates, ReelCompiler } from '../ui/reel-source.ts'
import { position, updateSince } from '../ui/reel.ts'

const log = readJson('examples/last-chance.json') as GameLog
const wire = <T>(value: T): T => JSON.parse(JSON.stringify(value))

test('live | receipts expose only committed orders and have no references into the match', () => {
  const match = createMatch(log.options)
  const { actor, name, data } = log.actions[0]
  assert.equal(match.validate({ actor, name, data }).ok, true)
  assert.throws(() => match.receipt(1))
  assert.equal('receipt' in match.port(actor), false)
  match.submit({ actor, name, data })
  const copy = match.receipt(1)
  assert.deepEqual(copy, log.actions[0])
  copy.dice.push(6)
  copy.data.test = ['invalid']
  assert.deepEqual(match.receipt(1), log.actions[0])
  assert.deepEqual(match.log().actions[0], log.actions[0])
  for (const n of [0, -1, 1.5, NaN, 2]) assert.throws(() => match.receipt(n))
})

test('live | growing a reel in uneven batches agrees with one checked export, including all earlier seeks', () => {
  const host = new ReelCompiler(createMatch(log.options).log())
  const raw = wire(host.reel)
  const live = new Archive({ reel: raw, dates })
  const exported = wire(compileReel(log))
  const offline = new Archive({ reel: exported, dates })
  const truck = offline.reel.actions.find(a => a.name === 'transport.unload')!.unit!
  const modesAndKinds = Object.keys({ ...modes, ...categories }) as (Mode | Category)[]
  const opening = live.reel.frame(0)
  const perspectives = [undefined, ...sides]
  for (const until of [1, 8, 78, 127, 128, 129, 213, 311, log.actions.length]) {
    const at = position(host.reel)
    for (const entry of log.actions.slice(at.actions, until)) host.append(entry)
    if (until === log.actions.length) host.verify(log.stateHash)
    const delta = wire(updateSince(host.reel, at))
    assert.equal(delta.ticks.length, until - at.actions)
    assert.throws(() => live.append({ ...delta, from: at.actions + 1 }), /Non-contiguous/)
    live.append(delta)
    assert.throws(() => live.append(delta), /Non-contiguous/)
    assert.equal(live.last, until)
    assert.equal(live.reel.hash, until === log.actions.length ? log.stateHash : '')
    assert.deepEqual(live.reel.frame(0), opening)
    assert.deepEqual(live.turns, offline.turns.filter(n => n <= until))
    assert.deepEqual(live.reel.stages, offline.reel.stages.filter(s => s.revision <= until))
    for (const side of perspectives) {
      assert.deepEqual(live.reel.frame(until, side), offline.reel.frame(until, side))
      assert.deepEqual(live.track(truck, side), offline.track(truck, side).filter(c => c.revision <= until))
      for (const mode of modesAndKinds) {
        const seq = live.sequence(mode, side)
        if (mode !== 'highlights' || until === log.actions.length)
          assert.deepEqual(seq, offline.sequence(mode, side).filter(n => n <= until))
      }
    }
  }
  assert.deepEqual(raw, exported)
  assert.deepEqual(live.names, offline.names)
  for (let n = live.last; n >= 0; n--) assert.deepEqual(live.reel.frame(n), offline.reel.frame(n))
  for (const id of live.names.keys()) assert.deepEqual(live.track(id), offline.track(id))
  assert.throws(() => host.verify('0'.repeat(64)), /different state hash/)
})
