// Commander choices only. Stock, map facts, charges, and rolls come from the match.
import { rosterValues } from '../rosters.ts'
import { z } from 'zod'
import { other, supplies, type Game, type Side } from '../model.ts'
import { roll } from '../random.ts'
import { issue, ready } from '../registry.ts'
import { check, hex, id, positive, unit } from '../rules.ts'
import { isLoose, siteAt, supply as rules } from '../rules/supply.ts'
import { controlled, occupied, zocs } from '../world/board.ts'
import { isLand } from '../world/map.ts'
import { pathfinder } from '../world/paths.ts'
import { retreat } from './combat.ts'
import { play, type Play, type PlayPack } from './types.ts'

/** Mirror phase and side restrictions of the underlying transition. */
function choice<T extends z.ZodType>(
  name: string, schema: T, run?: (s: Game, actor: Side, data: z.output<T>) => void,
): Play {
  const op = rules.orders.find(o => o.name === name)
  check(op && op.role !== 'referee', 'Missing supply operation ' + name)
  return play(name, op.phases, op.role, op.rule, schema, (s, actor, data) => {
    check(s.world && ready(s, op, actor), 'Supply operation unavailable')
    if (run) run(s, actor, data)
    else issue(s, name, actor, data)
  }, (s, actor) => !!s.world && ready(s, op, actor))
}

function nextId(s: Game, side: Side, location: string) {
  const prefix = 'supply:' + side + ':' + location + ':'
  let suffix = 1
  while (s.depots[prefix + suffix] || s.registers.fleet.aboard[prefix + suffix]) ++suffix
  return prefix + suffix
}

const dummy = play('supply.dummy', 'arrivals', 'both', '32.18', z.strictObject({ hex }), (s, side, d) => {
  const enemy = other(side)
  check(isLand(d.hex) && !d.hex.startsWith('M') && !controlled(s, d.hex, enemy) && !occupied(s, d.hex, enemy).length,
    '§32.18 — place dummy on uncontested land')
  issue(s, 'supply.add', side, { id: nextId(s, side, d.hex), hex: d.hex, kind: 'dummy' })
}, (s, actor) => !s.logistics && 3 * (s.registers.supply.dummies[actor] + 1) <= s.registers.supply.received[actor])

const cache = choice('supply.cache', z.strictObject({ unit: id }), (s, side, d) => {
  const u = unit(s, d.unit, side)
  check(isLand(u.hex) || siteAt(s, u.hex) === 'box', '§54.13 — no storage here')
  issue(s, 'supply.cache', side, { id: nextId(s, side, u.hex), unit: u.id })
})

const build = choice('supply.build', z.strictObject({ unit: id, dummy: z.boolean().default(false) }), (s, side, d) => {
  const u = unit(s, d.unit, side)
  check(isLand(u.hex) && !zocs(s, u.hex, other(side)).length && !occupied(s, u.hex, other(side)).length,
    '§24.9 — cannot construct under enemy control')
  const old = Object.values(s.depots).find(x => x.hex === u.hex && isLoose(s, x))
  issue(s, 'supply.build', side, {
    ...d, id: old?.id ?? nextId(s, side, u.hex), clearOfEnemyZoc: true,
    site: siteAt(s, u.hex) === 'village' ? 'village' : 'other',
  })
})

const emergency = choice('supply.emergency', z.strictObject({ depot: id }), (s, actor, d) => {
  const depot = s.depots[d.depot]
  check(depot?.side === actor && occupied(s, depot.hex, actor).some(u => u.kind !== 'sgsu'),
    '§36.17 — no friendly land unit present')
  issue(s, 'supply.emergency', actor, { ...d, emergency: true })
})

const transfer = choice('supply.transfer', z.strictObject({
  from: id, to: id, resource: z.enum(supplies), amount: positive,
}))

const refill = choice('supply.refill', z.strictObject({
  unit: id, source: id.optional(), resource: z.enum(['fuel', 'ammo']), amount: positive,
}))

const siphon = choice('supply.siphon', z.strictObject({
  from: z.union([z.strictObject({ unit: id }), z.strictObject({ marker: id })]), to: id, amount: positive,
}), (s, actor, d) => {
  issue(s, 'supply.siphon', actor, {
    ...d, from: 'unit' in d.from ? d.from.unit : d.from.marker, marker: 'marker' in d.from, emergency: true,
  })
})

const scuttle = choice('supply.scuttle', z.strictObject({ hex }), (s, actor, d) => {
  const targets = Object.values(s.depots).filter(x => x.side === actor && x.hex === d.hex).map(x => x.id).sort()
  issue(s, 'supply.scuttle', actor, { hex: d.hex, rolls: Object.fromEntries(targets.map(key => [key, roll(s)])) })
})

const demolish = choice('supply.demolish', z.strictObject({
  unit: id, depot: id, thirds: z.int().min(1).max(3).default(1),
  retreat: z.strictObject({ path: z.array(hex).min(1).max(100), stack: z.array(id).optional() }).optional(),
}), (s, actor, d) => {
  const u = unit(s, d.unit, actor)
  check((actor !== (s.phasing ?? s.first)) === !!d.retreat, '§54.14 — defender must specify a retreat')
  const foes = rosterValues(s.units).filter(x => x.status === 'active' && x.side !== actor)
  const nearest = pathfinder(s, actor, { ignoreUnits: true }).nearest(u.hex, foes.map(x => x.hex), 20, 'truck')
  issue(s, 'supply.demolish', actor, {
    unit: d.unit, depot: d.depot, thirds: d.thirds, die: roll(s), distantEnemy: !nearest || nearest.cost >= 20,
  })
  // Resolve both steps in a single draft so a failed retreat never strands the match.
  if (d.retreat) {
    retreat.run(s, actor, { unit: u.id, ...d.retreat })
    check(u.hex !== s.registers.supply.mustRetreat[u.id], '§54.14 — demolition requires vacating the hex')
  }
})

export const supply: PlayPack = {
  plays: [dummy, cache, build, emergency, transfer, refill, siphon, scuttle, demolish],
}
