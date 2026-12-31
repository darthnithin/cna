import assert from 'node:assert/strict'
import test from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { createMatch, other, replay, scriptedBot, type Decision, type GameLog, type Match } from '../src/index.ts'
import { readJson } from '../src/files.ts'
import { respond } from '../src/protocol.ts'
import { fieldBot, maneuverBot, supplyBot } from '../src/strategy/index.ts'

// Fork real histories. The branches contain the same number of legally
// committed orders, with different values known only to their issuer.
const game = readJson('examples/last-chance.json') as GameLog
type Change = { at: number, until: number, inspect: number[], hidden: NonNullable<Decision['data']> }
const changes: Change[] = [
  { at: 1, until: 100, inspect: [2, 100], hidden: {
    cargo: { fuel: 608, ammo: 20, water: 200, stores: 45 },
  } },
  { at: 3, until: 67, inspect: [20, 67], hidden: {
    cargo: { fuel: 1258, ammo: 40, water: 400, stores: 90 },
  } },
  { at: 51, until: 52, inspect: [52], hidden: { target: 'E3102' } },
  { at: 75, until: 76, inspect: [76], hidden: { guns: [{ unit: 'unit:de:i-220-arty-bn', toe: 4 }] } },
  { at: 95, until: 100, inspect: [99, 100], hidden: { amount: 6 } },
  { at: 126, until: 130, inspect: [130], hidden: { amount: 6 } },
]

function indistinguishable(left: Match, right: Match, at: number) {
  const { actor, name, data } = game.actions[left.length]
  const a = left.port(actor), b = right.port(actor)
  const context = 'changed ' + at + ', viewing ' + left.length + ' as ' + actor
  assert.equal(left.actor, actor)
  assert.equal(right.actor, actor)
  assert.deepEqual(a.status(), b.status(), context)
  const board = a.view()
  assert.ok(isDeepStrictEqual(board, b.view()), 'full port view, ' + context)
  for (const q of [
    { op: 'status' }, { op: 'view' },
    { op: 'view', registers: ['transport', 'supply', 'combat', 'movement'] },
  ]) {
    // Order of keys matters when bots iterate records as received.
    assert.ok(JSON.stringify(respond(left, q)) === JSON.stringify(respond(right, q)), 'wire output, ' + context)
  }
  if (left.phase === 'movement') {
    let options = 0
    for (const id of Object.keys(board.units)) {
      const moves = a.moves(id)
      options += moves.length
      assert.deepEqual(moves, b.moves(id), id + ', ' + context)
    }
    assert.ok(options > 0, 'test at least one reachable hex')
  }
  const invalid = { name: 'movement.move', data: { unit: 'absent', path: ['A0101'] } }
  assert.deepEqual(a.validate(invalid), b.validate(invalid))
  assert.equal(a.validate(invalid).ok, false)
  assert.deepEqual(a.validate({ name, data }), { ok: true })
  assert.deepEqual(b.validate({ name, data }), { ok: true })
  for (const create of [scriptedBot, maneuverBot, supplyBot, fieldBot]) assert.deepEqual(create()(a), create()(b), context)
}

test('§3.61 | private convoy loads, flight targets and sealed guns leave matching opponent ports', () => {
  const recorded = createMatch(game.options)
  const forks = new Map<Change, Match>()
  let checks = 0
  for (let i = 1; i <= Math.max(...changes.map(c => c.until)); i++) {
    const { actor, name, data } = game.actions[i - 1]
    const change = changes.find(c => c.at === i)
    if (change) forks.set(change, replay(recorded.log()))
    recorded.submit({ actor, name, data })
    for (const [c, variant] of forks) {
      variant.submit({ actor, name, data: c.at === i ? { ...data, ...c.hidden } : data })
      if (i === c.at) {
        assert.notEqual(variant.hash, recorded.hash)
        assert.ok(!isDeepStrictEqual(recorded.port(actor).view(), variant.port(actor).view()),
          'the issuer must be able to see the change at ' + i)
      }
      if (c.inspect.includes(i)) {
        assert.equal(recorded.actor, other(game.actions[c.at - 1].actor))
        indistinguishable(recorded, variant, c.at)
        checks++
      }
      if (c.until === i) forks.delete(c)
    }
  }
  assert.equal(checks, 9)
  assert.equal(forks.size, 0)
})
