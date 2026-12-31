// §§23–26. The commander assigns crews, jobs and stock. Site facts, job
// identifiers, control, positioning and the advancing railhead belong to the game.
import { rosterValues } from '../rosters.ts'
import { z } from 'zod'
import { other, type Game, type Side } from '../model.ts'
import { issue, ready } from '../registry.ts'
import { check, count, hex, id, unit } from '../rules.ts'
import { engineering as rules, ensureSite, tasks } from '../rules/engineering.ts'
import { boardIndex, stackLimit, stackLoad } from '../world/board.ts'
import { adjacent } from '../world/map.ts'
import { play, type Play, type PlayPack } from './types.ts'

function choice<T extends z.ZodType>(
  name: string, schema: T, run?: (s: Game, side: Side, data: z.output<T>) => void,
  available?: (s: Game, side: Side) => boolean,
): Play {
  const op = rules.orders.find(o => o.name === name)
  check(op && op.role !== 'referee', 'Unknown engineering choice')
  return play(name, op.phases, op.role, op.rule, schema, (s, side, data) => {
    check(s.world && ready(s, op, side), 'Engineering choice unavailable')
    if (run) run(s, side, data)
    else issue(s, name, side, data)
  }, (s, side) => !!s.world && ready(s, op, side) && (available?.(s, side) ?? true))
}

// §10. A friendly counter cancels a zone for movement only. Work checks
// every site for present occupation and projected ZOC. The last occupier
// of an empty route matters for rail traffic (§54.41), not repairs.
export function constructionConditions(s: Game, side: Side, sites: readonly string[], source?: string) {
  const home = sites[0]
  const enemy = other(side)
  const board = boardIndex(s)
  let enemyZoc = false
  for (const place of sites) {
    ensureSite(s, place)
    check(place === home || adjacent(home, place), '§24.53,63 Extra work must be adjacent')
    check(!board.occupied(place, enemy).length, '§24 Enemy holds worksite')
    if (board.zocs(place, enemy).length) enemyZoc = true
  }
  const load = stackLoad(s, home, board.occupied(home, side))
  check(load.points <= Math.max(stackLimit(home), s.world?.stackAllowance?.[home] ?? 0)
    && (load.companies <= 5 || s.registers.engineering.sites[home].city),
    '§§9.14, 24.15 Builders must respect ordinary stacking')
  if (source) {
    const depot = s.depots[source]
    check(s.logistics && depot?.side === side && depot.hex === home && depot.kind !== 'dummy',
      '§24.13 Construction supplies must be present with the crew')
  }
  return { enemyZoc, source }
}

const start = choice('engineering.start', z.strictObject({
  task: z.enum(tasks), crew: z.array(id).min(1).max(2), adjacent: z.array(hex).max(2).default([]),
  source: id.optional(),
}), (s, side, d) => {
  const home = unit(s, d.crew[0], side).hex
  const sites = [home, ...d.adjacent]
  const from = d.task === 'rail' ? s.registers.engineering.railhead ?? undefined : undefined
  issue(s, 'engineering.start', side, {
    ...d, id: `work:${side}:${d.task}:${home}`, from, ...constructionConditions(s, side, sites, d.source),
  })
})

const resume = choice('engineering.continue', z.strictObject({ id, source: id.optional() }), (s, side, d) => {
  const p = s.registers.engineering.projects[d.id]
  check(p?.side === side && p.state === 'paused', '§24.11 No pending project to continue')
  issue(s, 'engineering.continue', side, { id: p.id, ...constructionConditions(s, side, p.sites, d.source) })
})

const cancel = choice('engineering.cancel', z.strictObject({ id }))
const salvage = choice('engineering.salvage', z.strictObject({
  depot: id, fuel: count.max(25).default(0), stores: count.max(120).default(0),
}))

// §24.81 says enemy units. The stricter §36.15 combat-unit test applies
// to airfields, which are handled by the air system alongside the aircraft.
const overrun = choice('engineering.overrun', z.strictObject({ unit: id }), (s, side, d) => {
  const u = unit(s, d.unit, side)
  const board = boardIndex(s)
  check(board.occupied(u.hex, side).includes(u) && !board.occupied(u.hex, other(side)).length,
    '§24.81 Occupy the enemy repair facility')
  issue(s, 'engineering.overrun', side, { unit: u.id, target: 'repair' })
}, (s, side) => {
  const sites = s.registers.engineering.sites
  return rosterValues(s.units).some(u => u.status === 'active' && u.side === side &&
    u.kind !== 'raider' && sites[u.hex]?.repair?.owner === other(side))
})

export const engineering: PlayPack = { plays: [start, resume, cancel, salvage, overrun] }
