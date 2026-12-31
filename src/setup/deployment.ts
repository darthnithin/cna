import { editAttachments } from '../rosters.ts'
import { catalog, opening } from '../calendar.ts'
import { sides, type Game, type Side, type Unit } from '../model.ts'
import { check } from '../rules.ts'
import { formationRoot, markOversized, receiveRepaired } from '../rules/forces.ts'
import { cell, cells, country, distance, isLand, place } from '../world/map.ts'
import { stackLimit, stackLoad } from '../world/board.ts'
import { addCounter, counterAvailable, oaCounter, oaCounters, oaFormations } from './oa.ts'
import { scenarioData, table } from './scenario.ts'

type Placement = {
  hexes?: string[], place?: string | string[], box?: 'tripoli' | 'tripolitania',
  within?: { of: string, hexes: number }, region?: 'libya', sheets?: string[],
  stacked_with?: 'german-unit', apart?: number, constraint?: string,
}
type Listing = {
  unit?: string, formation?: string, alone?: boolean, under?: string, status?: string,
  assigned?: string[], attached?: string[], less?: string[], detached?: string[], consists_of?: string[],
}
type Row = { placement: Placement, units: Listing[] }
type Group = { unitIds: string[], hexes: string[] }
declare module '../model.ts' {
  interface World {
    /** Original §59.42 first-line truck groups, indexed by the scenario's placement rows. */
    deployment?: Record<Side, Group[]>
  }
}

const cw = (name: string) => 'unit:cw:' + name
const it = (name: string) => 'unit:it:' + name
const de = (name: string) => 'unit:de:' + name
const leader = de('rommel')
const sabratha = it('60th-sabratha-div-hq')
const trieste = it('101st-trieste-div-hq')
const armoured = cw('7th-armored-div-hq')
const pz21 = de('21-pz-div-hq')
const start = (s: Game) => catalog[s.scenario].start.turn

// Preserve the source rows and indices. Correct transcription gaps on a
// private copy, before resolving the parent and child references in §59.2.
function roster(s: Game, side: Side): Row[] {
  const rows: Row[] = structuredClone(scenarioData(s).sides[side].deployments)
  function listing(key: string) {
    const entry = rows.flatMap(row => row.units).find(l => l.unit === key)
    check(entry, 'Missing scenario listing for ' + key)
    return entry
  }
  function group(key: string) {
    const row = rows.find(r => r.units.some(l => l.unit === key))
    check(row, 'Missing scenario group for ' + key)
    return row
  }
  if (start(s) === 26 && side === 'cw') {
    // September 1979 §61.38 corrects ARTR to 4 RTR. R-103 retains 5 RTR at A2022.
    group(armoured).units.push({ unit: cw('a') }) // §27.71 Layforce
    listing(armoured).assigned = [cw('4-rtr')]
  }
  if (start(s) === 57 && side === 'cw') {
    const division = listing(cw('70th-infantry-div-hq'))
    division.assigned!.push(cw('1-rnf'))
    division.attached!.push(cw('2-15-aus'))
  }
  if (start(s) === 57 && side === 'axis') {
    // §62.41 specifies both levels. R-096 places the 708th before its O/A arrival.
    listing(pz21).consists_of = [de('5-pz-regt-hq'), de('39-pzjg-bn'), de('155-arty-regt-hq'), de('200-pi-bn')]
    group(pz21).units.push({
      unit: de('104-schutzen-regt-hq'), under: pz21,
      consists_of: [de('ii-104-schutzen-bn'), de('8-mg-bn'), de('708-schwinf-koy')],
    })
    group(de('2-oasis-koy')).units.push({ unit: it('iv-genoa-machinegun-bn') })
    listing(de('90-le-div-hq')).less!.push(de('900-pi-bn')) // Only HQ and 613 Flak here.
  }
  if (start(s) === 102 && side === 'axis') {
    listing(it('littorio-133rd-div-hq')).assigned!.push(it('21st-artillery-bn'))
    group(it('xxvi-corps-artillery-regt')).units.push({ unit: it('xxv-corps-artillery-regt') })
    const free = group(de('778-naval-eng-koy'))
    for (let n = 1; n <= 4; n++) free.units.push({ unit: de(n + '-oasis-koy') })
    for (const u of oaCounters.values()) {
      if (!u.parent && ['de:non-divisional-artillery', 'de:unassigned-anti-air'].includes(u.formation))
        free.units.push({ unit: u.id })
    }
  }
  return rows
}

// §61.41 uses distance from El Agheila AND the east-west component of
// displacement. An odd row is half a column west of the even row above it.
function east(hex: string) {
  const c = cell(hex)
  return 2 * c.q + c.row
}

// §62.41 says any Italian infantry division. Both motorised and semi-
// motorised infantry count, including Savona on either side of the border.
function italianHost(s: Game, id: string) {
  const u = s.units[id]
  const type = oaCounters.get(id)?.organisation
  return u?.status === 'active' && u.italian && isLand(u.hex) &&
    (type === 'semi-motorised-infantry-division' || type === 'motorised-infantry-division')
}
const tankHosts = (p: Placement) => !!p.constraint?.includes('Italian infantry division')
const hasRommel = (r: Row) => r.units.some(u => u.unit === leader)
const splitTrieste = (s: Game, r: Row) => start(s) === 57 && r.units.some(u => u.unit === trieste)

function area(s: Game, p: Placement): string[] {
  if (p.box) return [p.box === 'tripoli' ? 'Tripoli' : 'Tripolitania']
  if (p.place) return [p.place].flat().flatMap(place)
  if (start(s) === 102 && p.hexes?.length === 1 && p.hexes[0] === 'E3133') return ['D3133']
  if (p.hexes) return [...p.hexes]
  if (p.stacked_with) return [...new Set(Object.values(s.units)
    .filter(u => u.id.startsWith('unit:de:') && u.status === 'active' && isLand(u.hex)).map(u => u.hex))]
  if (tankHosts(p)) return [...new Set(Object.values(s.units).filter(u => italianHost(s, u.id)).map(u => u.hex))]
  const land = [...cells.keys()].filter(isLand)
  if (p.within) {
    const { of, hexes } = p.within
    const origins = of === 'E3613' ? place('alexandria') : [of]
    const range = (h: string) => Math.min(...origins.map(origin => distance(h, origin)))
    return land.filter(h => range(h) <= hexes && (of !== 'A1816' || east(h) <= east(of)))
      .sort((a, b) => range(a) - range(b))
  }
  if (p.region) return land.filter(h => country(h) === p.region)
  if (p.sheets) return land.filter(h => p.sheets!.includes(cell(h).sheet))
  throw new Error('Unrecognized deployment area')
}

/** Resolve the printed placement without serializing regional hex lists into every game. */
export function deploymentHexes(s: Game, side: Side, index: number): string[] {
  const row: Row = scenarioData(s).sides[side].deployments[index]
  check(row, 'Unknown deployment group')
  return area(s, row.placement)
}

/** Owner-only printed choices. Do not filter areas by enemy units, supplies
 * or works. Exact legality depends on the entire proposed placement. */
export function openingAreas(s: Game, side: Side) {
  if (s.phase !== 'setup' || !s.world?.deployment) return []
  const rows: Row[] = scenarioData(s).sides[side].deployments
  const records = s.world.deployment[side]
  const printed = new Set(records.flatMap(g => g.unitIds))
  return records.flatMap(({ unitIds }, group) => {
    const row = rows[group], p = row.placement
    if (!unitIds.length && !hasRommel(row)) return []
    const hexes = area(s, p)
    if (hexes.length <= 1 && !hasRommel(row) && !tankHosts(p)) return []
    // A battle group formed during setup has its own HQ, off the original roster.
    const extra = unitIds.map(id => formationRoot(s, s.units[id]).id).filter(id => !printed.has(id))
    return [{
      group, unitIds: [...new Set([...unitIds, ...extra])], hexes,
      ...(p.apart ? { apart: p.apart } : {}),
      ...(splitTrieste(s, row) ? { splitEvenly: true } : {}),
      ...(hasRommel(row) ? { rommel: true } : {}),
      ...(tankHosts(p) ? { hosts: [...printed].filter(id => italianHost(s, id)) } : {}),
    }]
  })
}

/** Validate and synchronize the printed rows after a simultaneous deployment
 * order. The command layer has already moved the counters on a private draft. */
export function refreshDeployment(s: Game, side: Side, moved: Set<string>) {
  const rows: Row[] = scenarioData(s).sides[side].deployments
  for (const [i, record] of s.world!.deployment![side].entries()) {
    const row = rows[i], p = row.placement
    const ids = record.unitIds
    if (!ids.some(k => moved.has(k)) && !hasRommel(row) && !tankHosts(p)) continue
    const eligible = area(s, p)
    const positions = ids.map(k => s.units[k].hex)
    if (hasRommel(row)) {
      const at = s.registers.command.hex
      check(at && area(s, { stacked_with: 'german-unit' }).includes(at),
        '§31 Rommel requires a German escort')
      positions.push(at)
    }
    const hexes = [...new Set(positions)]
    check(hexes.every(h => eligible.includes(h)), '§59.2 Outside the printed deployment area')
    if (tankHosts(p)) for (const id of ids) {
      const host = s.registers.forces.attached[id]
      check(italianHost(s, host) && s.units[host].hex === s.units[id].hex,
        '§62.41 Attach each tank battalion to an Italian infantry division')
    }
    if (p.apart) {
      // `plans` places each division before its contiguous subordinate tree.
      // Use the printed division, even if a battalion was detached in setup.
      const starts = row.units.map(l => ids.indexOf(l.unit!))
      const divisions = starts.map((a, n) => new Set(positions.slice(a, starts[n + 1])))
      for (const [n, division] of divisions.entries()) for (const h of division)
        for (const other of divisions.slice(0, n)) for (const at of other)
          check(distance(h, at) >= p.apart, '§61.41 Divisions too close together')
    }
    if (splitTrieste(s, row)) {
      const sizes = eligible.map(h => positions.filter(at => at === h).length)
      check(Math.max(...sizes) - Math.min(...sizes) <= 1, '§62.41 Divide Trieste evenly between its three hexes')
    }
    record.hexes = hexes
  }
}

// R-100. Only subordinate counters implied by a parent use their arrival
// date. R-096 gives priority to a scenario's own named placements.
type Arrival = { game_turn: number, opstage: number, kind: string, units: string[], notes?: string[] }
const scheduled = new Map<string, Arrival>()
for (const entry of table('reinforcement-schedule').rows as Arrival[]) {
  if (entry.kind !== 'arrives' || entry.notes?.includes('returns after withdrawal')) continue
  for (const id of entry.units) if (!scheduled.has(id)) scheduled.set(id, entry)
}
function arrived(s: Game, id: string) {
  const when = scheduled.get(id) ?? oaCounter(id).arrives
  return !when || when === 'deployed' || when.game_turn < s.turn ||
    (when.game_turn === s.turn && when.opstage < s.stage)
}

type Planned = { id: string, assigned: string | null, attached: string | null, status?: string }
type Plan = { side: Side, index: number, row: Row, members: Planned[], eligible: string[] }

// A battalion deliberately listed apart owns its own position. Exclude it
// from implicit expansions even if the parent is encountered first.
function plans(s: Game, side: Side): Plan[] {
  const rows = roster(s, side)
  const named = new Set<string>()
  const detached = new Set<string>()
  const assignments = new Map<string, string | null>()
  const children = new Map<string, string[]>()
  const result: Plan[] = []
  function addChild(parent: string, id: string) {
    const list = children.get(parent) ?? []
    list.push(id)
    children.set(parent, list)
  }
  for (const u of oaCounters.values()) {
    if ((u.nation === 'cw') !== (side === 'cw') || !u.parent) continue
    // The 21st inherits the old headquarters' subordinates. The replacement
    // II/155 is printed under the 155th and takes over I/75's equipment.
    if (start(s) >= 57 && u.id === de('i-75-arty-bn')) continue
    const parent = start(s) >= 57 && u.parent === de('5le-div-hq') ? pz21 : u.parent
    assignments.set(u.id, parent)
    addChild(parent, u.id)
  }
  for (const row of rows) {
    row.units = row.units.flatMap(l => {
      if (!l.formation) return [l]
      const f = oaFormations.get(l.formation)
      check(f, 'Unknown formation ' + l.formation)
      return f.units.filter(u => !u.parent && !l.less?.includes(u.id)).map(u => ({ ...l, unit: u.id }))
    })
    for (const l of row.units) {
      const key = l.unit!
      named.add(key)
      if (l.under) assignments.set(key, l.under)
      for (const id of [...l.assigned ?? [], ...l.consists_of ?? []]) {
        named.add(id)
        assignments.set(id, key)
      }
      for (const id of l.attached ?? []) named.add(id)
      for (const id of l.detached ?? []) detached.add(id)
    }
  }
  // Correct the immediate superior when a division lists a replacement
  // for a component of one of its regiments (§§59.2, 61.38, 62.31, 63.41).
  if (start(s) === 26) assignments.set(cw('4-rtr'), cw('4th-armored-bde-hq'))
  if (start(s) === 57) {
    assignments.set(cw('4th-armored-bde-hq'), null)
    assignments.set(cw('22-armd-bde-hq'), armoured)
    assignments.set(cw('2-kor'), cw('16th-infantry-bde-hq'))
  }
  if (start(s) === 102) {
    assignments.set(de('104-schutzen-regt-hq'), pz21)
    assignments.set(it('liim-tank-bn'), it('132-regt-corazzata-hq'))
    for (const id of ['ivm-tank-bn', 'lim-tank-bn']) assignments.set(it(id), it('133rd-regt-corazzata-hq'))
    detached.add(de('200-schutzen-regt-hq'))
  }
  const seen = new Set<string>()
  for (const [index, row] of rows.entries()) {
    const members: Planned[] = []
    for (const l of row.units) {
      const excluded = new Set([...l.less ?? [], ...l.detached ?? []])
      function visit(id: string, attached: string | null, top = false) {
        if (!counterAvailable(s, id)) return
        check(!seen.has(id), 'Duplicate deployment of ' + id)
        seen.add(id)
        members.push({ id, assigned: assignments.get(id) ?? null, attached, status: l.status })
        if (top && (l.alone || l.consists_of)) return
        for (const child of children.get(id) ?? []) {
          if (!named.has(child) && !excluded.has(child) && arrived(s, child)) visit(child, id)
        }
      }
      const root = l.unit!
      visit(root, l.under ?? null, true)
      for (const id of [...l.assigned ?? [], ...l.consists_of ?? []]) visit(id, assignments.get(id)!)
      for (const id of l.attached ?? []) visit(id, root)
      // §61.41 explicitly takes the Italian formations as shown on their
      // O/A sheets, including the attached, independently numbered units.
      if (start(s) === 26 && side === 'axis' && root.startsWith('unit:it:')) {
        const f = oaFormations.get(oaCounter(root).formation)!
        for (const a of f.attached ?? []) {
          if (a.to === root && !named.has(a.unit) && arrived(s, a.unit)) visit(a.unit, root)
        }
      }
    }
    const here = new Set(members.map(m => m.id))
    for (const m of members) {
      // A scenario can put two components on the same line and leave the
      // organization to the owner. Keep them together unless marked Det.
      if (!m.attached && m.assigned && here.has(m.assigned) && !detached.has(m.id)) m.attached = m.assigned
      // §59.2 permits same-hex reorganization. At E2701 rejoin the 5th
      // Brigade and 1st Field to the 4th Indian HQ and use its two extra
      // attachments for the other field artillery. This avoids an overstack.
      if (start(s) === 102 && (m.id === cw('11-fld') || m.id === cw('32-fld'))) m.attached = cw('4-in-hq')
      if (m.id === de('200-schutzen-regt-hq') && start(s) === 102) m.attached = null
      if (start(s) === 57 && side === 'axis' && m.assigned === trieste) m.attached = null
    }
    const dynamic = row.placement.stacked_with || tankHosts(row.placement)
    result.push({ side, index, row, members, eligible: dynamic ? [] : area(s, row.placement) })
  }
  for (const { members } of result) for (const m of members) {
    if (m.assigned && !seen.has(m.assigned)) m.assigned = null
    check(!m.attached || seen.has(m.attached), 'Missing parent for ' + m.id)
  }
  return result
}

function garrison(s: Game, u: Unit) {
  const row = oaCounter(u.id)
  if (!row.formation.includes('garrison')) return
  const profile = s.registers.forces.profiles[u.id]
  profile.garrison = u.hex
  const movement = s.registers.movement.profiles[u.id]
  if (movement) movement.garrison = u.hex
}

function form(s: Game, plan: Plan) {
  const f = s.registers.forces
  const local = new Set(plan.members.map(m => m.id))
  const groups = new Map<string, Unit[]>()
  for (const m of plan.members) {
    check(!Object.hasOwn(s.units, m.id), 'Duplicate deployment of ' + m.id)
    const u = addCounter(s, m.id, plan.eligible[0], { status: m.status })
    check(u.side === plan.side, 'Counter on wrong side ' + u.id)
    garrison(s, u)
    if (m.assigned) f.assigned[u.id] = m.assigned
    if (m.attached) editAttachments(f)[u.id] = m.attached
  }
  for (const { id } of plan.members) {
    let root = id
    const visited = new Set<string>()
    while (local.has(f.attached[root])) {
      check(!visited.has(root), 'Cyclic attachment at ' + root)
      visited.add(root)
      root = f.attached[root]
    }
    const group = groups.get(root) ?? []
    group.push(s.units[id])
    groups.set(root, group)
  }
  // Fit intact formations first. In particular, §62.41 divides Trieste
  // into three regimental groups, each taking part of the support troops.
  return [...groups.values()].sort((a, b) => b.length - a.length)
}

function preferences(s: Game, plan: Plan) {
  const { side, row, eligible } = plan
  if (!row.placement.sheets && !row.placement.region) return eligible
  // Keep free placements near a friendly port, base or the Axis Alamein line.
  const base = start(s) === 102 ? 'D3029' : side === 'cw' ? 'D3714' :
    row.placement.region ? 'C4807' : 'A4827'
  return eligible.sort((a, b) => distance(a, base) - distance(b, base))
}

function placeGroup(s: Game, plan: Plan, stacks: Map<string, Unit[]>) {
  const { side, row, members, index } = plan
  const areaRule = row.placement
  const record = s.world!.deployment![side][index]
  if (!plan.eligible.length) plan.eligible = area(s, areaRule)
  check(plan.eligible.length && plan.eligible.every(h => isLand(h) || !!areaRule.box),
    'Missing or non-land setup area for ' + side + ' group ' + index)
  const choices = preferences(s, plan)
  const units = form(s, plan)
  const split = splitTrieste(s, row)
  for (const group of units) {
    const first = group[0]
    // §62.41 III(M) and LII(M) require Italian infantry hosts, not just a
    // Libyan location. Give each its own division and its own truck group.
    if (tankHosts(areaRule)) {
      const parent = first.id === it('iiim-tank-bn') ? it('17th-pavia-div-hq') : it('25th-bologna-div-hq')
      editAttachments(s.registers.forces)[first.id] = parent
    }
    const host = s.units[s.registers.forces.attached[first.id]]
    if (split) choices.sort((a, b) => (stacks.get(a)?.length ?? 0) - (stacks.get(b)?.length ?? 0))
    const chosen = choices.find(hex => {
      if (host && !group.includes(host) && host.hex !== hex) return false
      const current = stacks.get(hex) ?? []
      if (current.some(u => u.side !== side)) return false
      if (areaRule.apart && record.hexes.some(h => distance(h, hex) < areaRule.apart!)) return false
      if (areaRule.box || choices.length === 1) return true // §59.65 / R-189 forced placement
      const load = stackLoad(s, hex, [...current, ...group])
      return load.points <= stackLimit(hex) && (cell(hex).terrain === 'city' || load.companies <= 5)
    })
    check(chosen, 'No legal deployment for ' + first.id + ' in ' + s.scenario)
    for (const u of group) u.hex = chosen
    stacks.set(chosen, [...stacks.get(chosen) ?? [], ...group])
    if (!record.hexes.includes(chosen)) record.hexes.push(chosen)
    if (!areaRule.box && group.some(u => u.kind !== 'raider')) s.world!.control[chosen] = side
  }
  record.unitIds = members.map(m => m.id)
  if (hasRommel(row)) {
    const escort = [de('dak-hq'), pz21].map(id => s.units[id]).find(u => u && choices.includes(u.hex))
    check(escort, '§31 Rommel requires a German escort within the deployment area')
    s.registers.command.hex = escort.hex
    s.rommel = 'present'
    if (!record.hexes.includes(escort.hex)) record.hexes.push(escort.hex)
  }
}

function special(s: Game, all: Plan[]) {
  const f = s.registers.forces
  if (start(s) === 1) {
    // §60.31 chooses the two trained Autoblinda points in Tobruk.
    receiveRepaired(s, 'axis', 'C4807', 'recce', 'autoblinda-40', 2, true)
    const instructor = s.units[cw('1-wlch')]
    for (const m of all.flatMap(p => p.members)) if (m.status === 'in-training') {
      const trainee = s.units[m.id]
      check(instructor.hex === trainee.hex, '§17.35 Instructor required for 6th Australian Division')
      f.training[m.id] = { stages: 0, trainer: instructor.id, hex: trainee.hex }
      instructor.work = trainee.work = 'training'
    }
  }
  if (start(s) === 26) {
    // §61.41 The missing battalions can be rebuilt with replacements.
    const at = s.units[sabratha].hex
    const missing = all.flatMap(p => p.row.units).find(l => l.unit === sabratha)!.less!
    for (const key of missing) {
      const u = addCounter(s, key, at)
      u.status = 'eliminated'
      u.toe = 0
      f.former[u.id] = oaCounter(key).parent!
      f.sabratha.push(key)
    }
    for (const p of all) if (p.side === 'cw' && (p.row.placement.within?.of === 'E3613' ||
        p.row.placement.place === 'cairo')) {
      for (const { id } of p.members) {
        const u = s.units[id]
        if (u.kind !== 'hq') f.held[id] = f.profiles[id]?.seventhArmored ? u.kind === 'armor' ? 'tank' : 'other' : 'regular'
      }
    }
  }
}

/** §59.2. Fixed placements precede choices so an optional stack cannot
 * force an overfill. Discretionary choices are stable across seeds. */
export function deploy(s: Game): void {
  check(s.phase === 'setup' && opening(s) && s.world && !s.world.deployment, 'Land deployment requires an undeployed opening game')
  const all = sides.flatMap(side => plans(s, side))
  const empty = (side: Side) => all.filter(p => p.side === side).map(() => ({ unitIds: [], hexes: [] }))
  s.world.deployment = { axis: empty('axis'), cw: empty('cw') }
  const stacks = new Map<string, Unit[]>()
  for (const u of Object.values(s.units)) if (u.status === 'active') stacks.set(u.hex, [...stacks.get(u.hex) ?? [], u])
  // Allocate the in-training 6th Australian before the other Cairo choices
  // so there is room for its instructor in the same training-center hex.
  const count = (p: Plan) => p.members.some(m => m.status === 'in-training') ? 1.5 : p.eligible.length || Infinity
  for (const plan of all.sort((a, b) => count(a) - count(b))) placeGroup(s, plan, stacks)
  special(s, all)
  markOversized(s)
}
