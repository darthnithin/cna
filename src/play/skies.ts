/** §§59.31–35. The scenario is playable as dealt. During setup a commander
 * may redistribute that same inventory, including swaps between full fields. */
import { editSquadrons, rosterValues } from '../rosters.ts'
import { z } from 'zod'
import { other, sides, type Game, type Side } from '../model.ts'
import { issue } from '../registry.ts'
import { check, hex, id, unit } from '../rules.ts'
import { acceptsPlane, capacity, fighter, planeList, squadronLimit, type AirBase, type Plane } from '../rules/air.ts'
import { setAirSite } from '../rules/engineering.ts'
import { assertOpeningWorks, restoreOpeningControl } from '../setup/ground.ts'
import { amiriya, openingFacilities } from '../setup/skies.ts'
import { checkConvoySites, moveFacilityStores } from '../setup/stock.ts'
import { controlled, occupied, updateControl } from '../world/board.ts'
import { cell, isLand } from '../world/map.ts'
import { checkSite } from './deployment.ts'
import { play, type PlayPack } from './types.ts'

type Squadron = Game['registers']['air']['squadrons'][string]
const enabled = (s: Game) => !!s.world && s.air
const air = (s: Game) => s.registers.air
const planes = (s: Game) => rosterValues(air(s).planes)
const groups = (s: Game) => rosterValues(air(s).squadrons)
const members = (s: Game, q: Squadron) => planes(s).filter(p => p.squadron === q.id)
const island = (b: AirBase) => b.region === 'malta'
const italy = (b: AirBase) => b.region === 'italy' || b.region === 'sicily'
const europe = (b: AirBase) => italy(b) || b.region === 'crete'

function squad(s: Game, side: Side, key: string) {
  const q = air(s).squadrons[key]
  check(q?.side === side && q.lostOn === null, '§59.33 Choose a friendly squadron')
  return q
}
function base(s: Game, side: Side, key: string) {
  const b = air(s).bases[key]
  check(b?.side === side, '§59.35 Choose a friendly air facility')
  return b
}

// The named §61.33 and §63.33 rows fix the forces at those locations.
// All six Amiriya fields together form one location on the roster.
function area(s: Game, b: AirBase) {
  if (island(b)) return 'malta'
  if (b.side === 'cw') {
    if (s.turn === 102 && amiriya().includes(b.hex)) return 'amiriya'
    if (s.turn === 26 || s.turn === 102) return b.id
  } else {
    if (s.turn === 1) check(!europe(b), '§60.32 No Mediterranean deployment')
    if (s.turn === 102 && b.region === 'crete') return 'crete'
  }
  return 'free'
}

function checkDeployment(s: Game, side: Side) {
  const a = air(s)
  const fleet = planes(s).filter(p => p.side === side)
  const mapped = (id: string) => a.bases[id].region === 'map'
  const active = groups(s).filter(q => q.side === side && mapped(q.base))
  for (const nation of side === 'cw' ? ['cw'] : ['italian', 'german']) {
    const count = fleet.filter(p => mapped(p.base) && p.nation === nation).length
    const allowed = nation === 'cw' ? Math.ceil(count / 12) + 2 : Math.ceil(count / 10)
    check(active.filter(q => q.nation === nation).length <= allowed, '§34.82 Too many SGSUs for on-map strength')
  }
  if (side === 'cw') return
  const bombers = fleet.filter(p => /^aircraft:de:(he-111|ju-88d|fw-200-c)$/.test(p.model))
  const inRegion = (list: Plane[], test: (b: AirBase) => boolean) => list.filter(p => test(a.bases[p.base])).length
  check(4 * inRegion(bombers, s.turn < 35 ? italy : europe) >= 3 * bombers.length &&
    (s.turn < 35 || 2 * inRegion(bombers, b => b.region === 'crete') >= bombers.length),
    '§43.1 Insufficient German bombers at Mediterranean bases')
  if (s.turn === 102) {
    check(10 * inRegion(fleet, italy) <= fleet.length, '§63.46 Italy and Sicily limited to 10%')
    check(!fleet.some(p => p.nation === 'german' && italy(a.bases[p.base])),
      '§63.43 Opening German forces belong in Africa or Crete')
  }
}

function checkGroup(s: Game, q: Squadron, roster: Plane[]) {
  const b = air(s).bases[q.base]
  const checked: Plane[] = []
  for (const p of roster) {
    acceptsPlane(s, q, p, checked)
    checked.push(p)
  }
  if (europe(b) && roster.some(p => p.nation === 'german') && q.kind === 'bomber') {
    check(roster.length >= 6 && roster.length <= 12, '§43.22 Use groups of 6–12 Mediterranean bombers')
  }
}

const pilot = z.strictObject({ id, squadron: id, model: id })
function train(s: Game, side: Side, d: z.output<typeof pilot>) {
  const p = air(s).pilots[d.id]
  check(p?.side === side, '§59.34 Choose a friendly rated pilot')
  const from = squad(s, side, p.squadron)
  const to = squad(s, side, d.squadron)
  check(from.nation === to.nation && island(air(s).bases[from.base]) === island(air(s).bases[to.base]),
    '§59.31 Preserve national and Malta pilot rosters')
  check(members(s, to).some(x => fighter(x) && x.model === d.model), '§35.24 Pilot needs a fighter of that model')
  // This is the initial training decision. In-play reassignment incurs the
  // separate §40.13–14 wait via air.pilot, which does not run here.
  p.squadron = to.id
  p.model = d.model
}

const ready = play('setup.air.ready', 'setup', 'both', '35.23,35.26,59.32',
  z.strictObject({ squadron: id, planes: planeList }), (s, side, d) => {
    const q = squad(s, side, d.squadron)
    const roster = members(s, q)
    const chosen = new Set(d.planes)
    check(chosen.size === Math.min(roster.length, squadronLimit(s, q).ready) &&
      roster.filter(p => chosen.has(p.id)).length === chosen.size, '§35.23 Fill the ready slots from this squadron')
    for (const p of roster) p.reserve = !chosen.has(p.id)
  }, enabled)

const placement = z.strictObject({ squadron: id, base: id })
const placements = z.array(placement).min(1).max(512)
function relocate(s: Game, side: Side, list: z.output<typeof placements>, maltaOnly = false) {
  const changed = new Set<string>()
  const vacated = new Set<string>()
  for (const d of list) {
    const q = squad(s, side, d.squadron)
    check(!changed.has(q.id), '§59.35 Only one destination per squadron')
    changed.add(q.id)
    const before = base(s, side, q.base)
    const b = base(s, side, d.base)
    check((!maltaOnly || island(b)) && area(s, before) === area(s, b),
      '§59.31 Preserve scenario placement and Malta rosters')
    if (b.region === 'map') {
      check(!controlled(s, b.hex, other(side)) && !occupied(s, b.hex, other(side)).length,
        '§59.35 Enemy holds that field')
    }
    if (s.units[q.id]) {
      const u = unit(s, q.id, side)
      check(u.kind === 'sgsu' && u.hex === before.hex && (b.region === 'map' || b.region === 'tripoli'),
        '§35.11 Mobile SGSUs use African map facilities or the western boxes')
      // The vehicle's own full fuel tank stays with its counter. A truck
      // allocation or another ground counter is a separate placement.
      check(!s.registers.transport.byHost[q.id]?.length && !s.registers.forces.attached[q.id] &&
        !Object.values(s.registers.forces.attached).includes(q.id), '§35.15 Detach trucks before placing an SGSU')
      if (before.hex !== b.hex) vacated.add(before.hex)
      u.hex = b.hex
    } else check(b.region !== 'map', '§35.11 No ground counter for this off-map group')
    q.base = b.id
    const roster = members(s, q)
    checkGroup(s, q, roster)
    for (const p of roster) p.base = b.id
  }
  // Check final occupancy, so a pair of full strips can exchange squadrons.
  const slots = new Map<string, number>()
  for (const q of groups(s)) if (q.side === side) {
    const count = (slots.get(q.base) ?? 0) + 1
    check(count <= capacity(s, air(s).bases[q.base]), '§59.35 Facility capacity exceeded')
    slots.set(q.base, count)
  }
  checkDeployment(s, side)
  for (const at of vacated) restoreOpeningControl(s, at)
}

const kind = z.enum(['fighter', 'bomber', 'transport'])
const destination = z.union([
  z.strictObject({ squadron: id, planes: planeList, kind: kind.optional() }),
  z.strictObject({ offmap: id, planes: planeList, kind }),
])
// A new administrative group draws service from an existing off-map
// installation. No counter, aircraft, pilot, supplies or levels are issued.
function boxGroup(s: Game, side: Side, key: string, source: Squadron, type: Squadron['kind']) {
  const b = base(s, side, key)
  check(b.region !== 'map' && !island(b) && (s.turn !== 102 || (side === 'axis' && b.region !== 'crete')),
    '§36.5 Choose a discretionary off-map service facility')
  const prefix = 'group:opening:' + source.nation + ':'
  let n = 1
  while (air(s).squadrons[prefix + n]) n++
  const id = prefix + n
  issue(s, 'air.squadron', side, { id, base: b.id, nation: source.nation, kind: type })
  return squad(s, side, id)
}

const roster = play('setup.air.roster', 'setup', 'both', '35.2,43.1,59.33',
  z.strictObject({ assignments: z.array(destination).min(1).max(512), pilots: z.array(pilot).max(512).default([]) }),
  (s, side, d) => {
    const a = air(s)
    const affected = new Set<Squadron>()
    const targets = new Set<Squadron>()
    const moved = new Set<Plane>()
    // Consult the starting split even when the other half of a simultaneous
    // Hurricane exchange has temporarily emptied its source group.
    const maltese = new Map<string, string>()
    if (side === 'cw' && s.turn === 1) {
      for (const p of planes(s)) if (island(a.bases[p.base])) maltese.set(p.squadron, p.model)
    }
    for (const row of d.assignments) {
      const batch = row.planes.map(key => {
        const p = a.planes[key]
        check(p?.side === side && !moved.has(p), '§59.33 Each friendly plane may be listed once')
        moved.add(p)
        return p
      })
      const to = 'squadron' in row ? squad(s, side, row.squadron)
        : boxGroup(s, side, row.offmap, squad(s, side, batch[0].squadron), row.kind)
      check(!targets.has(to), '§59.33 Combine the aircraft for each destination')
      targets.add(to)
      const b = a.bases[to.base]
      if (s.turn === 1 && island(b)) {
        const model = maltese.get(to.id)
        check(batch.every(p => p.model === model), '§60.46 Preserve the printed Maltese groups')
      }
      if (row.kind && row.kind !== to.kind) {
        check(!island(b), '§44.14 Malta uses administrative groups')
        to.kind = row.kind
      }
      affected.add(to)
      for (const p of batch) {
        check(area(s, a.bases[p.base]) === area(s, b), '§59.31 Preserve scenario placement and Malta rosters')
        affected.add(squad(s, side, p.squadron))
        p.squadron = to.id
        p.base = b.id
      }
    }
    const retired: Squadron[] = []
    for (const q of affected) {
      const list = members(s, q)
      if (!list.length && !s.units[q.id]) {
        check(!island(a.bases[q.base]), '§44.14 Preserve the Maltese service groups')
        retired.push(q)
        continue
      }
      checkGroup(s, q, list)
      // Preserve the opening refit flags. Fill the active slots first with
      // refitted planes, keeping prior choices on ties.
      list.sort((x, y) => Number(y.refitted) - Number(x.refitted) || Number(x.reserve) - Number(y.reserve))
      const active = squadronLimit(s, q).ready
      list.forEach((p, i) => { p.reserve = i >= active })
    }
    check(new Set(d.pilots.map(p => p.id)).size === d.pilots.length, '§59.34 Duplicate pilot')
    for (const p of d.pilots) train(s, side, p)
    for (const p of Object.values(a.pilots)) if (p.side === side) {
      const q = a.squadrons[p.squadron]
      check(!affected.has(q) || members(s, q).some(x => x.model === p.model && fighter(x)),
        '§35.24 Reassign pilots whose last fighter of that model moved')
    }
    // Disband empty administrative records only after all pilot assignments
    // have been checked. Physical crews remain in play when emptied.
    for (const q of retired) delete editSquadrons(s)[q.id]
    checkDeployment(s, side)
  }, enabled)

const malta = play('setup.air.malta', 'setup', 'cw', '44.12–18,60.46,61.34,62.36,63.37',
  z.strictObject({
    levels: z.array(z.strictObject({ base: id, level: z.int().min(0).max(6) })).min(1).max(6).optional(),
    aa: z.array(z.strictObject({ base: id, light: z.int().min(0).max(48) })).min(1).max(6).optional(),
    assignments: placements.optional(),
  }), (s, side, d) => {
    check(side === 'cw' && (d.levels || d.aa || d.assignments), '§44.1 Choose a Maltese deployment')
    if (d.levels) {
      const fields = Object.values(air(s).bases).filter(island)
      const total = () => fields.reduce((n, b) => n + b.level, 0)
      const allowance = total()
      const assigned = new Set<string>()
      for (const item of d.levels) {
        const b = base(s, side, item.base)
        check(island(b) && !assigned.has(b.id) && item.level <= b.maximum, '§44.13 Invalid Maltese level')
        assigned.add(b.id)
        b.level = item.level
      }
      check(total() === allowance, '§44.13 Redistribute existing levels only')
    }
    relocate(s, side, d.assignments ?? [], true)
    if (d.aa) {
      const issued = Object.values(s.registers.aircombat.malta.batteries).reduce((n, b) => n + b.light, 0)
      check(d.aa.reduce((n, b) => n + b.light, 0) === issued, '§44.18 Redistribute existing AA only')
      issue(s, 'aircombat.maltaAA', side, { allocations: d.aa })
    }
  }, enabled)

const facilities = play('setup.air.facilities', 'setup', 'both', '24.73, 24.79, 59.3, 61–63',
  z.strictObject({ changes: z.array(z.strictObject({ base: id, hex })).min(1).max(64) }),
  (s, side, d) => {
    const areas = new Set(openingFacilities(s, side).map(a => a.base))
    const ids = new Set(d.changes.map(c => c.base))
    check(ids.size === d.changes.length, '§59.3 One site per facility')
    const plan = d.changes.map(c => {
      check(areas.has(c.base) && isLand(c.hex), '§59.3 Choose an owner-placed facility and a map hex')
      const b = base(s, side, c.base)
      checkSite(s, side, c.hex)
      check(!controlled(s, c.hex, other(side)), '§24.73 Enemy holds the destination')
      return { base: b.id, from: b.hex, to: c.hex }
    })
    // Vacate all slots first. This allows exchanges and preserves the other
    // kind of facility, fort, rail or road at a combined site.
    for (const move of plan) {
      const b = base(s, side, move.base)
      const slot = b.kind === 'basin' || b.kind === 'alighting' ? 'boat' : 'air'
      s.registers.engineering.sites[b.hex][slot] = null
    }
    for (const move of plan) {
      const b = base(s, side, move.base)
      const x = cell(move.to)
      setAirSite(s, move.to, b.kind, b.level)
      b.hex = move.to
      b.majorCity = x.terrain === 'city'
      b.delta = x.terrain === 'delta'
      for (const q of groups(s)) if (q.base === b.id) {
        const u = unit(s, q.id, side)
        check(u.kind === 'sgsu' && u.hex === move.from, '§35.11 Missing ground crew at the original facility')
        u.hex = b.hex
      }
    }
    moveFacilityStores(s, side, plan)
    for (const at of new Set(plan.map(move => move.from))) restoreOpeningControl(s, at)
    updateControl(s)
    assertOpeningWorks(s)
    for (const who of sides) checkConvoySites(s, who)
  }, (s, side) => openingFacilities(s, side).length > 0)

export const openingSkies: PlayPack = {
  plays: [ready, facilities, play('setup.air.pilot', 'setup', 'both', '35.24,40.1,59.34', pilot, train, enabled),
    play('setup.air.base', 'setup', 'both', '36,43.1,59.35', z.strictObject({ assignments: placements }),
      (s, side, d) => relocate(s, side, d.assignments), enabled), roster, malta],
}
