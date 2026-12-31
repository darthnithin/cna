import { editAttachments, editUnits, rosterValues } from '../rosters.ts'
import { z } from 'zod'
import { other, sides, type Game, type Side, type Unit } from '../model.ts'
import { issue } from '../registry.ts'
import { check, hex, id, unit } from '../rules.ts'
import { effectiveLevel, formation, formationRoot } from '../rules/forces.ts'
import { routePrice } from '../rules/movement.ts'
import { attachedTrucks } from '../rules/transport.ts'
import { refreshDeployment } from '../setup/deployment.ts'
import { assertOpeningWorks, restoreOpeningControl } from '../setup/ground.ts'
import { oaCounter } from '../setup/oa.ts'
import { checkConvoySites } from '../setup/stock.ts'
import { boardIndex, routeSteps, stackLimit, stackLoad, updateControl } from '../world/board.ts'
import { cell, isLand, neighbors } from '../world/map.ts'
import { play, type PlayPack } from './types.ts'

const proposal = z.strictObject({
  placements: z.array(z.strictObject({
    unit: id.describe('A friendly opening counter. Its physical formation and attached trucks follow.'),
    hex,
    attachTo: id.nullable().optional().describe('Omit to keep the formation, use null to detach, or specify a co-located parent.'),
  })).max(1000).default([]),
  rommel: hex.optional().describe('Axis commander with an eligible German escort.'),
})

// Setup is not a march, but a vehicle cannot be placed in terrain that
// excludes it. Use the printed approaches, including road and rail exceptions.
function terrain(s: Game, u: Unit, at: string) {
  if (!['desert', 'swamp', 'marsh'].includes(cell(at).terrain)) return
  check(neighbors(at).some(h => routeSteps(s, h, at).some(step => routePrice(s, u, h, step) !== null)),
    '§§8.37, 8.44–45 Ineligible deployment terrain')
}

// §17.35. The sixth Australian starts in training, including when its
// owner chooses a different training center or splits its brigades.
function training(s: Game) {
  const f = s.registers.forces
  const original = new Set(Object.values(f.training).map(t => t.trainer))
  const instructors = new Set<string>()
  for (const [id, course] of Object.entries(f.training)) {
    const at = s.units[id].hex
    if (!course.trainer || s.units[course.trainer].hex !== at) {
      const replacement = rosterValues(s.units).find(u => u.side === 'cw' && u.hex === at && u.status === 'active' &&
        !f.training[u.id] && (!u.work || u.work === 'training') && effectiveLevel(s, u) === 'battalion' &&
        ['armor', 'infantry', 'gun', 'recce'].includes(u.kind) && u.toe * 3 >= u.maxToe &&
        u.cohesion > -26 && u.morale >= (f.profiles[u.id]?.basic ?? u.morale))
      check(replacement, '§17.35 A trained instructor must be in each occupied training center')
      course.trainer = replacement.id
    }
    instructors.add(course.trainer)
    course.hex = at
    s.units[course.trainer].work = 'training'
  }
  for (const key of original) if (key && !instructors.has(key)) s.units[key].work = null
}

function placeCounter(s: Game, u: Unit, at: string) {
  if (u.hex === at) return
  terrain(s, u, at)
  // §61.32. Each of the four refitting battalions has a distinct tank
  // model. Move the corresponding broken-down points, including their fuel.
  if (s.turn === 26 && s.registers.forces.held[u.id] === 'tank' && !u.toe) {
    const model = s.registers.oa?.[u.id]?.emptyModel
    const marker = Object.values(s.registers.breakdown.markers)
      .find(m => m.side === u.side && m.hex === u.hex && m.model === model)
    check(marker, '§61.32 Missing refit vehicles')
    marker.hex = at
  }
  u.hex = at
}

export function checkSite(s: Game, actor: Side, at: string) {
  const enemy = other(actor), site = s.registers.engineering.sites[at]
  // Use visible presence only. Neither hidden raiders nor the real/dummy
  // status of a dump or minefield can change the outcome of this test.
  check(s.world!.openingOwners?.[at] !== enemy && site?.mine?.side !== enemy &&
    site?.repair?.owner !== enemy && !(site?.fort && s.world!.control[at] === enemy) &&
    !Object.values(s.depots).some(d => d.hex === at && d.side === enemy) &&
    !Object.values(s.registers.air.bases).some(b => b.hex === at && b.side === enemy) &&
    !Object.values(s.registers.breakdown.markers).some(m => m.hex === at && m.side === enemy) &&
    !Object.values(s.registers.forces.lots).some(l => l.hex === at && l.side === enemy && l.state === 'landed'),
  '§59.2 Conflicting opening site')
}

/** Apply a simultaneous proposal on the engine's private draft. A swap
 * need not fit into either stack until both groups are in their final places. */
function deploy(s: Game, actor: Side, { placements, rommel }: z.output<typeof proposal>) {
  const roster = s.world?.deployment?.[actor]
  check(roster && s.phase === 'setup', '§59.2 Opening placement only')
  const f = s.registers.forces
  const printed = new Set(roster.flatMap(g => g.unitIds))
  const eligible = new Set([...printed, ...[...printed].map(k => formationRoot(s, s.units[k]).id)])
  const counter = (key: string) => {
    check(eligible.has(key), '§59.2 Select a friendly opening counter')
    const u = unit(s, key, actor)
    check(u.kind !== 'raider' && isLand(u.hex), '§59.2 Select a land formation')
    return u
  }
  check(new Set(placements.map(p => p.unit)).size === placements.length, '§59.2 Repeated counter')
  const changed = new Set<string>(), sources = new Set<string>(), targets = new Set<string>()
  const attach: { unit: string, parent: string }[] = []
  for (const p of placements) {
    const u = counter(p.unit)
    check(isLand(p.hex), '§59.2 Requires a land hex')
    if (p.attachTo === undefined || p.attachTo === (f.attached[u.id] ?? null)) continue
    if (f.attached[u.id]) issue(s, 'forces.detach', actor, { unit: u.id })
    if (p.attachTo) attach.push({ unit: u.id, parent: counter(p.attachTo).id })
    changed.add(u.id)
  }
  const moves = new Map<string, string>()
  for (const p of placements) {
    const root = formationRoot(s, counter(p.unit))
    check(!moves.has(root.id) || moves.get(root.id) === p.hex, '§19.13 Conflicting positions for one formation')
    moves.set(root.id, p.hex)
  }
  for (const [key, to] of moves) {
    const root = counter(key)
    sources.add(root.hex)
    targets.add(to)
    if (root.hex === to) continue
    checkSite(s, actor, to)
    for (const u of [root, ...formation(s, root)]) {
      check(u.side === actor && eligible.has(u.id), '§59.2 Cannot move another deployment')
      changed.add(u.id)
      for (const truck of attachedTrucks(s, u)) placeCounter(s, truck, to)
      placeCounter(s, u, to)
    }
  }
  for (const link of attach) issue(s, 'forces.attach', actor, link)
  const commander = s.registers.command
  if (rommel !== undefined) {
    check(actor === 'axis' && s.rommel === 'present' && isLand(rommel), '§31 No eligible Axis commander')
    if (commander.hex !== rommel) changed.add('unit:de:rommel')
    commander.hex = rommel
  }
  check(changed.size, '§59.2 No change to opening deployment')
  refreshDeployment(s, actor, changed)
  if (actor === 'cw' && s.turn === 1) training(s)
  const board = boardIndex(s)
  for (const at of new Set([...sources, ...targets])) {
    check(!board.occupied(at, other(actor)).length, '§59.2 Opposing forces cannot share a hex')
    const load = stackLoad(s, at, board.occupied(at, actor), actor)
    check(load.points <= stackLimit(at) && (cell(at).terrain === 'city' || load.companies <= 5),
      '§§9.1–2, 59.2 Illegal opening stack')
  }
  for (const h of sources) restoreOpeningControl(s, h)
  updateControl(s)
  assertOpeningWorks(s)
  for (const side of sides) checkConvoySites(s, side)
}

/** §63.41. The German O/A gives the thirteen independent companies the
 * same r profile. Exchange the IDs in their existing four slots without
 * receiving fresh troops, vehicles or supply by changing a selection. */
const oasis = play('setup.oasis', 'setup', 'axis', '63.41', z.strictObject({
  companies: z.array(z.int().min(1).max(13)).length(4)
    .describe('Four different company numbers of the 300th Oasis Battalion, in deployment order.'),
}), (s, side, { companies }) => {
  check(side === 'axis' && s.turn === 102 && new Set(companies).size === 4,
    '§63.41 Choose four distinct Oasis companies')
  const rows = s.world!.deployment!.axis
  const old = rows.flatMap(r => r.unitIds).filter(id => id.endsWith('-oasis-koy'))
  const ids = companies.map(n => 'unit:de:' + n + '-oasis-koy')
  check(old.length === 4 && ids.every(k => oaCounter(k).code === 'r' && (!s.units[k] || old.includes(k))),
    '§63.41 Invalid company roster')
  // Save each entry before deleting its former key. A second order can
  // exchange two of the four companies, including their attachments.
  const keys = new Map(old.map((key, i) => [key, ids[i]]))
  function move<T>(record: Record<string, T>) {
    const entries = old.filter(k => Object.hasOwn(record, k)).map(k => [keys.get(k)!, record[k]] as const)
    for (const k of old) delete record[k]
    for (const [key, value] of entries) record[key] = value
  }
  const r = s.registers
  move(editUnits(s))
  move(r.oa!)
  move(r.movement.profiles)
  move(r.combat.profiles)
  move(r.forces.profiles)
  move(r.forces.assigned)
  move(editAttachments(r.forces))
  move(r.transport.byHost)
  for (const id of ids) {
    s.units[id].id = id
    r.forces.profiles[id].unit = id
    for (const truck of r.transport.byHost[id] ?? []) r.transport.trucks[truck].host = id
  }
  for (const row of rows) row.unitIds = row.unitIds.map(k => keys.get(k) ?? k)
}, s => s.turn === 102 && !!s.world?.deployment)

export const openingDeployment: PlayPack = {
  plays: [oasis, play('setup.deploy', 'setup', 'both', '59.2, 60–63', proposal, deploy,
    s => !!s.world?.deployment)],
}
