/** §§51–52. Player choices never include a die result, a water source on
 * the map, a rail status, or an assertion of clearance for construction. */
import { z } from 'zod'
import { other, type Game, type Side } from '../model.ts'
import { roll } from '../random.ts'
import { issue, ready } from '../registry.ts'
import { check, hex, id, positive, unit } from '../rules.ts'
import { autoRations, pipelineAt, rations as rules } from '../rules/rations.ts'
import { dumpRoom, isLoose } from '../rules/supply.ts'
import { truckRoom } from '../rules/transport.ts'
import { occupied } from '../world/board.ts'
import { adjacent, edge, isLand } from '../world/map.ts'
import { constructionConditions } from './engineering.ts'
import { nearestRations } from './prisoners.ts'
import { play, type Play, type PlayPack } from './types.ts'

function choice<T extends z.ZodType>(name: string, schema: T,
  resolve: (s: Game, side: Side, d: z.output<T>) => unknown, movementOnly = false): Play {
  const op = rules.orders.find(o => o.name === name)
  check(op && op.role !== 'referee', 'Missing ration order ' + name)
  const allowed = (s: Game, side: Side) => !!s.world && ready(s, op, side) &&
    (!movementOnly || s.phase === 'movement')
  return play(name, movementOnly ? ['movement'] : op.phases, movementOnly ? 'active' : op.role, op.rule,
    schema, (s, side, d) => {
      check(allowed(s, side), '§§51–52 Ration action unavailable')
      issue(s, name, side, resolve(s, side, d))
    }, allowed)
}

function localDump(s: Game, side: Side, at: string, key: string) {
  const d = s.depots[key]
  check(d?.side === side && d.hex === at && d.kind === 'dump', '§§51–52 Use a local friendly dump')
  return d
}

const stores = choice('rations.stores', z.strictObject({
  unit: id, ration: z.enum(['full', 'half', 'short']).default('full'),
  source: id.optional(), pastaSource: id.optional(),
}), (s, side, d) => {
  const u = unit(s, d.unit, side)
  if (d.source && s.depots[d.source]?.hex !== u.hex) {
    check(s.registers.prisoners.guards[u.id] && nearestRations(s, side, u.hex).dumps[0] === d.source,
      '§51.17 Only a guard can use the nearest remote dump')
  } else if (d.source) localDump(s, side, u.hex, d.source)
  if (d.pastaSource) localDump(s, side, u.hex, d.pastaSource)
  return d
})

const issueToUnit = z.strictObject({ unit: id, source: id.optional() })
function localIssue(s: Game, side: Side, d: z.output<typeof issueToUnit>) {
  if (d.source) localDump(s, side, unit(s, d.unit, side).hex, d.source)
  return d
}
const water = choice('rations.water', issueToUnit, localIssue)
const pasta = choice('rations.pasta', issueToUnit, localIssue)

const draw = choice('rations.draw', z.strictObject({
  unit: id, depot: id.optional(), truck: id.optional(), amount: positive.optional(),
  drink: z.array(id).min(1).max(2000).optional(),
}), (s, side, d) => {
  const u = unit(s, d.unit, side)
  check(!(d.depot && d.truck) && (d.depot || d.truck || d.drink), '§52.13 Choose recipients or one storage destination')
  check(!d.amount || d.depot || d.truck, '§52.13 Specify a storage destination')
  if (d.drink) {
    check(s.phase === 'water', '§48 Issue drinking water in the water segment')
    check(new Set(d.drink).size === d.drink.length, '§52.4 Duplicate drinking water recipient')
    for (const key of d.drink) {
      const v = unit(s, key, side)
      check(v.hex === u.hex && v.kind !== 'raider' && !s.registers.rations.units[key]?.water,
        '§52.13 Requires a local unit still due for water')
    }
  }
  // The amount is an upper bound. A small roll never makes a legal draw
  // fail, and full capacity is checked before the stream is advanced.
  let room = 0
  if (d.depot) {
    const dest = localDump(s, side, u.hex, d.depot)
    check(!isLoose(s, dest), '§52.13 Requires an actual friendly local dump')
    room = dumpRoom(s, dest, 'water')
  } else if (d.truck) {
    const t = unit(s, d.truck, side)
    check(t.kind === 'truck' && t.hex === u.hex, '§52.45 Requires a local truck')
    room = truckRoom(s, t, 'water')
  } else return d
  const amount = d.amount ?? room
  check(Number.isSafeInteger(amount) && amount > 0 && amount <= room && amount <= 1_000_000,
    '§52.45 Specify a positive amount within the available capacity')
  return { ...d, amount }
})

const single = z.strictObject({ unit: id })
const build = choice('rations.build', z.strictObject({ unit: id, from: hex, source: id.optional() }), (s, side, d) => {
  const at = unit(s, d.unit, side).hex
  check(isLand(at) && isLand(d.from) && adjacent(at, d.from) &&
    !edge(at, d.from).features.some(f => f === 'sea' || f === 'lake'),
    '§52.24 Extend through an adjacent land hex')
  const { enemyZoc } = constructionConditions(s, side, [at], d.source)
  check(!enemyZoc && !occupied(s, d.from, other(side)).length, '§24.17 Enemy forces prevent pipeline work')
  return { ...d, enemyZoc: false }
})

const cut = choice('rations.cut', single, (s, side, d) => {
  const u = unit(s, d.unit, side)
  const r = s.registers.rations
  check(u.kind !== 'raider' && r.owners[u.hex] === other(side) && pipelineAt(s, u.hex),
    '§52.25 A regular unit must occupy a working enemy pipeline')
  return { hex: u.hex }
}, true)

const poison = choice('rations.poison', single, (s, _side, d) => ({ ...d, roll: roll(s) }))
const sweeten = choice('rations.sweeten', single, (s, _side, d) => ({ ...d, roll: roll(s) }))

export const rations: PlayPack = {
  plays: [stores, water, pasta, draw, poison, sweeten, build, cut],
  auto: s => autoRations(s, nearestRations),
}
