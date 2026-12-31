/** An intentionally untimed differential check. Exercise every committed
 * position, including what both sides see between validation and submission.
 * The benchmark driver supplies independent engines and a single log. */
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import type { GameLog } from '../src/index.ts'

type Engine = typeof import('../src/index.ts')

export function comparePorts(builds: { revision: string, engine: Engine }[], log: GameLog) {
  assert.ok(builds.length > 1, 'A port comparison requires at least two revisions')
  const players = builds.map(({ revision, engine }) => {
    const match = engine.createMatch(log.options)
    return { revision, match, ports: { axis: match.port('axis'), cw: match.port('cw') } }
  })
  const counts = { positions: 0, statuses: 0, views: 0, moves: 0, previews: 0, rejections: 0, alternatives: 0 }
  function compare<T>(label: string, read: (player: typeof players[number]) => T) {
    const first = read(players[0])
    for (let i = 1; i < players.length; i++) {
      const player = players[i]
      const value = read(player)
      if (!isDeepStrictEqual(value, first)) assert.deepStrictEqual(value, first,
        player.revision + ' differs at ' + player.match.length + ' (' + player.match.phase + ') in ' + label)
    }
    return first
  }

  for (const action of [...log.actions, null]) {
    const hash = compare('state hash', ({ match }) => match.hash)
    const state = compare('snapshot', ({ match }) => match.snapshot())
    compare('metadata', ({ match: m }) => [m.actor, m.phase, m.length, m.result])
    counts.positions++
    const before = builds[0].engine.sides.map(side => {
      const status = compare(side + ' status', ({ ports }) => ports[side].status())
      const view = compare(side + ' view', ({ ports }) => ports[side].view())
      counts.statuses++
      counts.views++
      if (status.current === side && ['reaction', 'movement', 'trucks'].includes(status.phase)) {
        for (const id of [...Object.keys(view.units), 'unknown']) {
          compare(side + ' moves for ' + id, ({ ports }) => ports[side].moves(id))
          counts.moves++
        }
      }
      if (action && side !== action.actor) {
        assert.equal(compare('inactive pass', ({ ports }) => ports[side].validate({ name: 'pass' })).ok, false)
        counts.rejections++
      }
      return { side, status, view }
    })
    if (!action) break
    const { actor, name, data } = action
    if (name !== 'pass') {
      const other = compare('alternative', ({ ports }) => ports[actor].validate({ name: 'pass' }))
      if (other.ok) counts.alternatives++
    }
    const result = compare('preview', ({ ports }) => ports[actor].validate({ name, data }))
    assert.ok(result.ok)
    counts.previews++
    for (const { match, ports } of players) {
      assert.equal(match.actor, actor)
      assert.equal(match.phase, state.phase)
      assert.equal(match.length, counts.positions - 1)
      for (const { side, status, view } of before) {
        assert.deepStrictEqual(ports[side].status(), status)
        assert.deepStrictEqual(ports[side].view(), view)
      }
      assert.equal(match.hash, hash)
      assert.deepStrictEqual(match.snapshot(), state)
      assert.deepStrictEqual(ports[actor].validate({ name, data }), result)
      match.submit({ actor, name, data })
    }
  }
  for (const { match } of players) assert.deepStrictEqual(match.log(), log)
  return { counts, hash: log.stateHash }
}
