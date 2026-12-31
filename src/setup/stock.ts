import { emptyStock, other, sides, supplies, type Depot, type Game, type Side, type Stock, type Unit } from '../model.ts'
import { check } from '../rules.ts'
import { addDepot, ammoCapacity, siteAt, tankCapacity, unlimitedBase } from '../rules/supply.ts'
import { addTrucks, assignTrucks, checkCapacity, configure } from '../rules/transport.ts'
import { boardIndex, isCombat } from '../world/board.ts'
import { cell, country, distance, isLand, neighbors, place } from '../world/map.ts'
import { historicalMotorization } from './oa.ts'
import { scenarioData, table } from './scenario.ts'

const truckTypes = ['light', 'medium', 'heavy'] as const
type Class = typeof truckTypes[number]
type Trucks = Partial<Record<Class, number>>
type Placement = {
  box?: string, place?: string | string[], hexes?: string[], region?: string, sheets?: string[],
  air_facility?: boolean, together?: boolean, west_of?: string, not_within?: { hexes: number }
}
type SupplyRow = Partial<Stock> & {
  placement: Placement, kind: 'dump' | 'dummy-dump' | 'air-facilities' | 'supply-unit' | 'dummy-supply-unit',
  count?: number, pooled?: boolean,
}
type TruckRow = { trucks: Trucks, placement: Placement, use: 'any' | 'air-facility' }
type Lists = { trucks: TruckRow[], supply: SupplyRow[], deployments: { trucks?: Trucks }[] }
type Changes = {
  replaces?: Partial<Record<Side, Partial<Lists>>>, adds?: Partial<Record<Side, Partial<Lists>>>,
  motorisation?: { unattached?: { count: number, placement: Placement, side: Side }[] },
}
type Start = {
  group: number, sides: Record<Side, Lists>, start: { game_turn: number, opstage: number },
  abstractions: { air: Changes, logistics: Changes, air_and_logistics: Changes }
}
// A printed allocation is distinct from its physical dump. Several air and
// land allocations may contribute to one dump under §59.52.
export type OpeningSupply = {
  id: string, row: number, kind: Depot['kind'], hex: string, stock: Stock, movable: boolean, pooled: boolean,
  /** A fixed, per-facility allowance follows its own base, even at a
   * combined land and flying-boat site with a single physical dump. */
  base?: string,
}
declare module '../model.ts' {
  interface World { openingSupplies?: Record<Side, OpeningSupply[]> }
}
const unique = (values: string[]) => [...new Set(values)]
const positions = (p: Placement): string[] => p.box ? [p.box === 'tripoli' ? 'Tripoli' : p.box]
  : p.place ? [p.place].flat().flatMap(name => place(name)) : p.hexes ?? []
const points = (counts: Trucks) => truckTypes.reduce((n, t) => n + (counts[t] ?? 0), 0)
const loads = Object.fromEntries(table('truck-characteristics').rows.map(
  (r: { truck: string, supply_points: Stock }) => [r.truck, r.supply_points])) as Record<Class, Stock>

// Largest remainders, ties in the original list order. All shares are integral and sum exactly.
function divide(total: number, weights: number[]) {
  const sum = weights.reduce((n, w) => n + w, 0)
  if (!sum) {
    check(!total, 'No eligible recipients for starting supplies')
    return weights.map(() => 0)
  }
  const result = weights.map(w => Math.floor(total * w / sum))
  const order = weights.map((w, i) => ({ i, rest: total * w % sum })).sort((a, b) => b.rest - a.rest)
  const extra = total - result.reduce((n, v) => n + v, 0)
  for (let i = 0; i < extra; ++i) result[order[i].i]++
  return result
}

/** R-194, E-037 and E-048. Own ready ammunition and tank fuel are independent of the manifest. */
export function provision(s: Game, u: Unit): void {
  if (!s.logistics || u.status !== 'active') return
  u.stock.fuel = tankCapacity(s, u)
  u.stock.ammo = ammoCapacity(s, u)
}

function origin(side: Side, italian: boolean) {
  return side === 'cw' ? 'cw' : italian ? 'italian' : 'german'
}

function load(s: Game, u: Unit, first: boolean) {
  if (s.phase !== 'setup') return // §59.45 is not a free load on reinforcements.
  const t = s.registers.transport.trucks[u.id]
  const stock = t.cargo
  if (!s.logistics) {
    if (!first) return
    stock.ammo = Math.ceil(u.toe / 2)
    stock.fuel = (u.toe - stock.ammo) * 3
  } else {
    // Reserve water before other cargo. A half-empty convoy can pick up the owner's next shipment.
    const slots = first ? u.toe : Math.floor(u.toe / 2)
    if (!slots) return
    const [water, stores, fuel, ammo] = divide(slots - 1, first ? [1, 4, 2, 2] : [1, 2, 3, 3])
    const rate = loads[t.type]
    stock.water = (1 + water) * rate.water
    stock.stores = stores * rate.stores
    stock.fuel = fuel * rate.fuel
    stock.ammo = ammo * rate.ammo
  }
  checkCapacity(t, u.toe)
}

/** Split only an uncommitted opening allotment. No movement or handling has
 * happened yet. Keep the pool ID, truck origin, intrinsic fuel and all cargo. */
export function takeOpeningTrucks(s: Game, u: Unit, n: number): Unit {
  const reg = s.registers.transport.trucks
  const t = reg[u.id]
  check(s.phase === 'setup' && t && (t.duty === 'convoy' || t.duty === 'cargo') &&
    Number.isInteger(n) && n > 0 && n <= u.toe, '§59.4 Insufficient uncommitted trucks')
  if (u.toe === n) return u
  const key = u.id.slice(0, u.id.lastIndexOf(':')) + ':split'
  let suffix = 1
  while (s.units[key + suffix]) ++suffix
  addTrucks(s, u.side, key + suffix, u.hex, t.type, n, t.origin)
  const v = s.units[key + suffix]
  u.toe -= n
  u.maxToe -= n
  configure(s, u, t.duty, t.host)
  configure(s, v, t.duty, t.host)
  provision(s, u)
  provision(s, v)
  // Pack the retained points first, carrying the overflow in the detached group.
  let space = u.toe
  for (const r of supplies) {
    const rate = s.logistics ? loads[t.type][r] : r === 'fuel' ? 3 : 1
    const keep = Math.min(t.cargo[r], space * rate)
    reg[v.id].cargo[r] = t.cargo[r] - keep
    t.cargo[r] = keep
    space -= Math.ceil(keep / rate)
  }
  checkCapacity(t, u.toe)
  checkCapacity(reg[v.id], n)
  return v
}

// §59.42. Different starting locations in one deployment may share its truck allotment.
// A formation draws on its own first-line trucks, so keep at least one water carrier per
// independent formation if possible before allocating the remaining lift.
export function assignFirstLine(s: Game, side: Side, units: Unit[], counts: Trucks, prefix: string): string[] {
  if (!points(counts)) return []
  check(s.logistics || (!counts.light && !counts.heavy), '§32.51 Only medium-profile motorization points')
  const members = new Set(units.filter(u => u?.status === 'active' && u.side === side &&
    !['truck', 'sgsu', 'raider'].includes(u.kind) && u.id !== 'unit:de:rommel'))
  check(members.size, '§59.42 No active formation for ' + prefix)
  const hosts = new Map<Unit, number>()
  for (const u of members) {
    let host = u
    while (true) {
      const parent = s.units[s.registers.forces.attached[host.id]]
      if (!parent || !members.has(parent) || parent.hex !== host.hex) break
      host = parent
    }
    hosts.set(host, (hosts.get(host) ?? 0) + Math.max(1, u.toe))
  }
  const ids: string[] = []
  const left = { light: counts.light ?? 0, medium: counts.medium ?? 0, heavy: counts.heavy ?? 0 }
  const make = (host: Unit, type: Class, qty: number) => {
    const id = prefix + ':' + (ids.length + 1)
    addTrucks(s, side, id, host.hex, type, qty, origin(side, host.italian))
    ids.push(id)
    left[type] -= qty
    provision(s, s.units[id])
    return id
  }
  const reserved = s.logistics && s.phase === 'setup' ? hosts.size : 0
  // §32.54, R-123. Motorize whole historical battalions first. Leave optional foot
  // battalions and sited AA on foot. Two light points carry one infantry point.
  for (const u of members) {
    if (u.motorized || !u.toe || !historicalMotorization(s, u)) continue
    const strength = u.toe + (s.registers.forces.guns[u.id]?.quantity ?? 0)
    const heavy = Math.min(left.heavy, Math.floor(strength / 2))
    const medium = Math.min(left.medium, strength - heavy * 2)
    const need = strength - heavy * 2 - medium
    const extra = Number(need === 1 && left.heavy > heavy)
    const light = (need - extra) * 2
    if (light > left.light || points(left) - heavy - extra - medium - light < reserved) continue
    const batch: string[] = []
    if (heavy + extra) batch.push(make(u, 'heavy', heavy + extra))
    if (medium) batch.push(make(u, 'medium', medium))
    if (light) batch.push(make(u, 'light', light))
    assignTrucks(s, side, { trucks: batch, duty: 'infantry', target: u.id, historicalPriority: true })
  }
  const recipients = [...hosts.keys()]
  const weights = [...hosts.values()]
  const allocation = recipients.map(() => ({ light: 0, medium: 0, heavy: 0 }))
  const free = { ...left }
  if (reserved) for (const slot of allocation) {
    const type = truckTypes.find(t => free[t] > 0)
    if (type) { slot[type]++; free[type]-- }
  }
  for (const type of truckTypes) {
    const shares = divide(free[type], weights)
    for (const [i, host] of recipients.entries()) {
      const n = shares[i] + allocation[i][type]
      if (!n) continue
      const u = s.units[make(host, type, n)]
      configure(s, u, 'cargo', host.id)
      load(s, u, true)
    }
  }
  check(!points(left), 'Incomplete first-line truck allocation')
  return ids
}

type Line = { trucks: Trucks, units: Unit[] }
type Pool = { trucks: Trucks, placement: Placement }

// §58.41 / R-091. Allocate the one side-wide loss among classes and lines, then
// among the affected geographical allotments. Never round up each small group.
function abstractAir(lines: Line[], convoys: Pool[]) {
  const bands = [lines, convoys].flatMap(group => truckTypes.map(type => {
    const sizes = group.map(r => r.trucks[type] ?? 0)
    return { group, type, sizes, size: sizes.reduce((n, v) => n + v, 0) }
  }))
  const total = bands.reduce((n, b) => n + b.size, 0)
  const reductions = divide(Math.ceil(total / 10), bands.map(b => b.size))
  for (const [i, { group, type, sizes }] of bands.entries()) {
    const remove = divide(reductions[i], sizes)
    group.forEach((r, j) => { r.trucks[type] = sizes[j] - remove[j] })
  }
}

function firstLines(s: Game, start: Start, side: Side) {
  const placements = s.world!.deployment![side]
  const lines: Line[] = []
  for (const [i, row] of start.sides[side].deployments.entries()) {
    if (!row.trucks) continue
    const units = placements[i].unitIds.map(id => s.units[id])
    if (start.group === 3 && side === 'cw' && i === 3) {
      // §62.31 prints two separate lots at C3814. Keep the 4 SA armoured cars' trucks with them.
      const cars = units.filter(u => u.id === 'unit:cw:4-sa')
      lines.push({ trucks: { light: 2, medium: 3, heavy: 1 }, units: cars })
      lines.push({ trucks: { medium: 45, heavy: 15 }, units: units.filter(u => !cars.includes(u)) })
    } else if (start.group === 3 && side === 'axis' && i === 18) {
      // §62.41 gives each Italian medium tank battalion an equal allotment.
      for (const u of units) lines.push({ trucks: { light: 2, medium: 6 }, units: [u] })
    } else if (start.group === 4 && side === 'cw' && i === 16 && !units.length && !s.air) {
      // §32.8 strips the AA counters. The following deployment shares their entire placement area.
      lines.push({ trucks: { ...row.trucks }, units: placements[17].unitIds.map(id => s.units[id]) })
    } else lines.push({ trucks: { ...row.trucks }, units })
  }
  if (start.group === 2 && side === 'axis') {
    // §61.43. The first entry in the Axis truck list is the free Italian
    // first-line allotment. The German figure is on the reinforcement chart.
    const deployed = placements.flatMap(row => row.unitIds.map(id => s.units[id]))
    lines.push({ trucks: { ...start.sides.axis.trucks[0].trucks }, units: deployed.filter(u => u.italian) })
    const totals: Trucks = {}
    const before = start.start.game_turn * 3 + start.start.opstage
    for (const row of table('reinforcement-schedule').rows) {
      if (row.side !== side || row.kind !== 'arrives' || !row.trucks ||
        row.game_turn * 3 + row.opstage >= before || !row.units?.some((id: string) => id.startsWith('unit:de:'))) continue
      for (const t of truckTypes) totals[t] = (totals[t] ?? 0) + (row.trucks[t] ?? 0)
    }
    lines.push({ trucks: totals, units: deployed.filter(u => u.id.startsWith('unit:de:')) })
  }
  return lines
}

/** §59.42. Preserve the deployment allotment, including the two named
 * sub-allotments in Crusader, even if other forces share the same hex. */
export function checkOpeningHost(s: Game, host: Unit, trucks: Unit[]): void {
  const lines = firstLines(s, scenarioData(s) as Start, host.side)
  check(host.id !== 'unit:de:rommel' && !['sgsu', 'truck', 'raider'].includes(host.kind),
    '§59.42 Select a deployed land unit')
  for (const u of trucks) {
    const i = Number(u.id.split(':')[3])
    check(u.id.startsWith('truck:' + host.side + ':line:') && lines[i]?.units.includes(host),
      '§59.42 Truck group is outside the target’s deployment allotment')
  }
}

function convoyPools(s: Game, start: Start, side: Side): Pool[] {
  const { air, air_and_logistics } = start.abstractions
  if (s.mode === 'land' && air_and_logistics.motorisation?.unattached) {
    return air_and_logistics.motorisation.unattached.filter(r => r.side === side)
      .map(r => ({ placement: r.placement, trucks: { medium: r.count } }))
  }
  const standard = start.sides[side].trucks.slice(Number(start.group === 2 && side === 'axis'))
  const rows = s.air ? standard : air.replaces?.[side]?.trucks ?? standard
  return rows.filter(r => s.air || !r.placement.air_facility)
    .map(r => ({ placement: r.placement, trucks: { ...r.trucks } }))
}

function fleet(s: Game, start: Start, side: Side) {
  const lines = firstLines(s, start, side)
  const pools = convoyPools(s, start, side)
  if (s.mode === 'logistics' && !start.abstractions.air.replaces?.[side]?.trucks) abstractAir(lines, pools)
  // §59.63 counts medium AND heavy at setup. The medium-only rates in the
  // Land Game abstraction tables govern bringing in more points during play.
  const initial = (t: Trucks) => s.logistics ? t : { medium: (t.medium ?? 0) + (t.heavy ?? 0) }
  lines.forEach((r, i) => assignFirstLine(s, side, r.units, initial(r.trucks), 'truck:' + side + ':line:' + i))

  const occupied = Object.values(s.units).filter(u => u.status === 'active' && !['truck', 'sgsu'].includes(u.kind))
  const enemy = new Set(occupied.filter(u => u.side !== side).map(u => u.hex))
  const bases = Object.values(s.registers.air.bases).filter(b => b.side === side && b.region === 'map')
  const friendly = unique([
    ...Object.values(s.depots).filter(d => d.side === side && d.kind !== 'dummy').map(d => d.hex),
    ...occupied.filter(u => u.side === side && isCombat(s, u)).map(u => u.hex),
    ...(side === 'cw' ? [...place('alexandria'), ...place('cairo')] : []),
  ])
  for (const [i, r] of pools.entries()) {
    const p = r.placement, counts = initial(r.trucks)
    let sites = positions(p)
    if (p.air_facility) {
      sites = unique(bases.map(b => b.hex))
      if (start.group === 3 && side === 'cw') sites = sites.filter(h => h !== 'C4807')
    } else if (!sites.length) {
      sites = friendly.filter(h => isLand(h) && (!p.region || country(h) === p.region) &&
        (!p.sheets || p.sheets.includes(cell(h).sheet)))
      // §62.34. No discretionary convoy is assigned to the Tobruk garrison.
      if (start.group === 3 && side === 'cw') sites = sites.filter(h => distance(h, 'C4807') > 5)
    } else if (s.mode === 'land' && start.group === 2) {
      // R-160. Prefer a supply counter on the listed routes.
      sites = sites.filter(h => friendly.includes(h))
    }
    sites = sites.filter(h => !enemy.has(h))
    check(sites.length, '§59.44 No legal convoy location for ' + side + ' group ' + i)
    for (const type of truckTypes) {
      const n = counts[type] ?? 0
      if (!n) continue
      // Keep convoys together in useful lots, with one or more lots per type.
      const chunks = s.logistics ? Math.ceil(n / 30) : Math.max(1, Math.floor(n / 30))
      const shares = divide(n, sites.slice(0, chunks).map(() => 1))
      for (const [j, qty] of shares.entries()) {
        const id = ['truck', side, p.air_facility ? 'air' : 'convoy', i, type, j].join(':')
        addTrucks(s, side, id, sites[j], type, qty, origin(side, start.group === 1 || !s.german))
        const truck = s.units[id]
        provision(s, truck)
        load(s, truck, false)
      }
    }
  }
}

function east(h: string) {
  const c = cell(h)
  return 2 * c.q + c.row
}
const compulsory = ['E3002', 'E2805', 'E2403']

/** The §63.35 line follows the actual Axis deployment, including across the D/E join.
 * §63.82 expands that line to include the three compulsory sites for abstract supply. */
function frontLine(s: Game): string[] {
  const occupied = new Set(Object.values(s.units).filter(u => u.side === 'axis' && u.status === 'active' &&
    u.kind !== 'truck' && u.kind !== 'sgsu' && isLand(u.hex)).map(u => u.hex))
  const line = new Set(s.logistics ? [] : compulsory)
  for (const h of occupied) for (const to of neighbors(h)) {
    if (isLand(to) && !occupied.has(to) && east(to) > east(h)) line.add(to)
  }
  return [...line]
}

/** §§59.43–44. Check all opening allotments after either army changes its deployment.
 * The first four parts of a convoy ID identify its scenario pool even after a split. */
export function checkConvoySites(s: Game, side: Side): void {
  const start = scenarioData(s) as Start
  if (s.world?.openingSupplies) checkSupplyPlan(s, start, side)
  const pools = convoyPools(s, start, side)
  const board = boardIndex(s)
  const bases = new Set(Object.values(s.registers.air.bases).filter(b => b.side === side && b.region === 'map').map(b => b.hex))
  // A §59.66C counter cannot itself qualify a location for its own carriers.
  const dumps = new Set(Object.values(s.depots).filter(d =>
    d.side === side && d.kind !== 'dummy' && d.id.startsWith('depot:')).map(d => d.hex))
  const tobruk = start.group === 3 && side === 'cw'
  const near = { light: 0, medium: 0, heavy: 0 }
  for (const [id, t] of Object.entries(s.registers.transport.trucks)) {
    const u = s.units[id]
    if (u.side !== side || (t.duty !== 'convoy' && t.duty !== 'supply')) continue
    const h = u.hex
    const p = pools[Number(id.split(':')[3])]?.placement
    check(p, '§59.41 Unknown opening truck allotment')
    const listed = positions(p)
    check(!listed.length || listed.includes(h), '§59.44 Outside the listed truck locations')
    if (p.box) continue
    check(isLand(h) && !h.startsWith('M') && !board.occupied(h, other(side)).length && !board.hostileZone(h, side),
      '§59.44 Illegal convoy location')
    if (p.air_facility) {
      check(bases.has(h) && !(tobruk && h === 'C4807'), '§§59.43, 62.34 Ineligible air facility')
      continue
    }
    check((!p.region || country(h) === p.region) && (!p.sheets || p.sheets.includes(cell(h).sheet)),
      '§59.44 Outside the allotted territory')
    // R-160 gives an explicit road and dump-site list even where a site is unused.
    if (!listed.length) {
      const site = cell(h).settlement
      check(dumps.has(h) || board.occupied(h, side).some(v => isCombat(s, v)) ||
        site === 'major-city' || site === 'village' || site === 'oasis', '§59.44 Unsupported convoy site')
    }
    if (tobruk && distance(h, 'C4807') <= 5) near[t.type] += u.toe
  }
  check(s.logistics ? near.light <= 10 && near.medium <= 20 && near.heavy <= 10 : near.medium <= 30,
    '§62.34 Too many convoy points within five hexes of Tobruk')
}

function suppliesFor(s: Game, start: Start, side: Side) {
  const { air, logistics, air_and_logistics } = start.abstractions
  if (s.logistics) return (s.air ? undefined : air.replaces?.[side]?.supply) ?? start.sides[side].supply
  const changes = s.air ? logistics : air_and_logistics
  const rows = changes.replaces?.[side]?.supply ?? air_and_logistics.replaces?.[side]?.supply
  check(rows, '§59.65 No supply unit setup')
  return [...rows, ...changes.adds?.[side]?.supply ?? []]
}

function checkSupplyPlan(s: Game, start: Start, side: Side) {
  const plan = s.world!.openingSupplies![side]
  const rows = suppliesFor(s, start, side)
  const group = start.group === 5 ? 1 : start.group
  const fields = Object.values(s.registers.air.bases).filter(b => b.side === side && b.region === 'map')
  const line = group === 4 && side === 'cw' ? frontLine(s) : []
  const range = (h: string) => Math.min(...line.map(a => distance(a, h)))
  const board = boardIndex(s)
  const enemy = new Set(Object.values(s.units).filter(u => u.side !== side && u.status === 'active').map(u => u.hex))
  const foreign = new Set([...Object.values(s.depots), ...Object.values(s.registers.air.bases)]
    .filter(d => d.side !== side).map(d => d.hex))
  const land = new Set<string>()
  const crusader: OpeningSupply[] = []
  for (const d of plan) {
    const h = d.hex
    const p = rows[d.row].placement
    check(h === 'Tripoli' || (isLand(h) && !h.startsWith('M') && !enemy.has(h) && !foreign.has(h)),
      '§59.51 Illegal supply site')
    if (s.logistics && !p.air_facility) {
      check(!land.has(h), '§59.52 Select distinct land dump sites')
      land.add(h)
    }
    if (p.not_within) check([...enemy].every(e => distance(h, e) > p.not_within!.hexes), '§60.34 Too near a Commonwealth unit')
    const base = fields.filter(b => b.hex === h)
    if (d.kind === 'dummy') check(!base.length, '§59.53 No dummy on an air facility')
    if (d.base) check(base.some(b => b.id === d.base), '§59.52 Facility stock must follow its base')
    if (!d.movable) continue
    check(!board.controlled(h, other(side)) && !board.hostileZone(h, side), '§59.51 Enemy-controlled supply site')
    check((!p.sheets || p.sheets.includes(cell(h).sheet)) && (!p.region || country(h) === p.region) &&
      (!p.west_of || east(h) < east(p.west_of)), '§59.51 Supply site is outside the allotted area')
    if (p.air_facility) {
      check(base.some(b => b.id !== 'kabrit' && (group !== 1 || side !== 'axis' || b.kind === 'airfield')) &&
        !(group === 4 && side === 'axis' && (h === 'C4807' || h === 'D3714')), '§59.52 Ineligible air facility')
    } else if (group === 3 && p.hexes && ['B4933', 'C3532'].includes(p.hexes[0])) {
      crusader.push(d)
      check(side === 'axis' ? h[0] === 'B' : (h[0] === 'D' && (s.logistics || h !== 'D3714')) ||
        (s.logistics ? h[0] === 'C' : p.hexes.includes(h)), '§62.35 Ineligible forward supply site')
    } else {
      const listed = positions(p)
      check(!listed.length || listed.includes(h), '§59.51 Supply site is outside the listed locations')
    }
    if (line.length) {
      const r = range(h)
      const legal = s.logistics ? (d.row === 0 ? r <= 1 : d.row === 2 || r > 1)
        : d.row === 0 ? r === 0 : r > (d.row === 1 ? 2 : 3)
      check(legal, '§§63.35, 63.82–83 Deployment would invalidate Commonwealth supply sites')
    }
  }
  for (const [i, row] of rows.entries()) {
    const entries = plan.filter(d => d.row === i)
    const sites = unique(entries.map(d => d.hex))
    if (row.placement.together) check(sites.length === 1, '§60.92 Place the entire group in one hex')
    if (group === 2 && side === 'cw' && !s.logistics && i === 2) {
      check(sites.every(h => entries.filter(d => d.hex === h).length <= 2), '§61.72 At most two regulars per dump site')
    }
    if (!entries.some(d => d.pooled) && !(group === 4 && s.logistics && i <= 1)) continue
    // A row is one conserved allowance. Apply percentage limits to each
    // commodity, not the aggregate load or the combined land/air dump.
    for (const r of supplies) {
      const total = row[r] ?? 0
      check(entries.reduce((n, d) => n + d.stock[r], 0) === total, '§59.51 Supply pool must balance')
      if (row.placement.air_facility || !total) continue
      for (const d of entries) {
        const n = d.stock[r]
        if (group === 2) check(side === 'axis' ? n * 2 <= total : n >= 50 && n * 4 <= total,
          '§§61.36, 61.44 Outside the supply pool limits')
        if (group === 3) check(n * 5 >= total, '§§62.35, 62.45 Each active dump requires at least 20%')
        if (group === 4 && side === 'axis') check(n <= (entries.length === 3 ? Math.ceil(total / 3) : Math.floor(total * 33 / 100)),
          '§63.45 One Axis dump holds more than one third of the pool')
      }
    }
  }
  if (crusader.length) {
    const onD = unique(crusader.filter(d => d.hex[0] === 'D').map(d => d.hex))
    if (s.logistics) {
      const fixed = rows[crusader[0].row].placement.hexes!
      check(fixed.every(h => crusader.some(d => d.hex === h)) && (side === 'axis' || onD.length === 2),
        '§§62.35, 62.45 Preserve named sites and the C/D split')
    } else if (side === 'cw') {
      const regular = crusader.filter(d => d.kind === 'regular')
      check(onD.length <= 2 && unique(regular.map(d => d.hex)).length === regular.length,
        '§62.62 At most two D sites and one regular per forward site')
    }
  }
  if (group === 4 && side === 'axis') {
    if (s.logistics) check(plan.filter(d => d.row <= 2 && d.hex[0] !== 'D').length >= 5,
      '§63.45 At least five dumps must be on A–C')
    else check(plan.filter(d => d.row <= 1 && d.hex[0] !== 'D').length <= 4,
      '§63.82 At most four discretionary counters on A–C')
  }
  if (group === 4 && side === 'cw') {
    check(compulsory.every(h => plan.some(d => d.hex === h && d.kind !== 'dummy')),
      '§§63.35, 63.82 Cover all three compulsory Commonwealth sites')
    if (s.logistics) check(plan.filter(d => range(d.hex) <= 1).length <= 5,
      '§63.35 At most five dumps near the front')
    if (s.air && !s.logistics) check(unique(plan.filter(d => d.kind === 'depot').map(d => d.hex)).length === 2,
      '§63.83 Use two different rear air facilities')
  }
}

/** Coalesce land and air stocks only when placing the actual map markers. */
function issueOpeningSupplies(s: Game, start: Start, side: Side) {
  const rows = suppliesFor(s, start, side)
  const plan = s.world!.openingSupplies![side]
  const physical: Depot[] = []
  const at = (h: string) => physical.filter(d => d.hex === h)
  const put = (hex: string, kind: Depot['kind'], stock: Stock) => {
    const existing = s.logistics && at(hex)[0]
    if (existing) {
      check(existing.kind === 'dump' && kind === 'dump', '§59.52 Cannot merge a dummy')
      for (const r of supplies) existing.stock[r] += stock[r]
    } else {
      const id = 'depot:' + side + ':' + (physical.length + 1)
      physical.push({ hex, id, side, kind, stock: { ...stock } })
    }
  }
  for (const d of plan) {
    if (d.pooled && rows[d.row].placement.air_facility && !supplies.some(r => d.stock[r])) continue
    put(d.hex, d.kind, d.stock)
  }
  if (s.logistics && s.air) for (const b of Object.values(s.registers.air.bases)) {
    if (b.side === side && b.region === 'map' && !at(b.hex).length) put(b.hex, 'dump', emptyStock())
  }
  // A loaded §59.66C counter remains separate and counts against the site limit.
  const prefix = 'depot:' + side + ':'
  for (const d of Object.values(s.depots)) if (d.id.startsWith(prefix)) {
    delete s.depots[d.id]
    delete s.registers.supply.excess[d.id]
    if (!s.logistics) --s.registers.supply[d.kind === 'dummy' ? 'dummies' : 'received'][side]
  }
  for (const d of physical) {
    const stack = at(d.hex)
    const site = siteAt(s, d.hex)
    const limit = site === 'city' ? 5 : site === 'box' ? Infinity : 3
    const overflow = stack.length > limit + Number(stack.some(row => row.kind === 'depot'))
    const exception = s.logistics ? (start.group === 1 || start.group === 5) && side === 'cw' && d.hex === 'D3714'
      : overflow && !plan.some(a => a.hex === d.hex && a.movable)
    if (exception && s.logistics) check(d.stock.stores <= 4000, '§60.44 The printed stores excess cannot grow')
    addDepot(s, d, undefined, exception)
  }
}

/** Apply swaps and redistributions atomically, then generate physical markers
 * again. The owner selects locations and quantities, never a scenario row,
 * an exception, a marker type, a count or a new supply allowance. */
export function changeOpeningSupplies(s: Game, side: Side,
  changes: { id: string, hex?: string, stock?: Partial<Stock> }[]): void {
  const plan = s.world?.openingSupplies?.[side]
  check(s.phase === 'setup' && plan && unique(changes.map(c => c.id)).length === changes.length,
    '§59.51 Choose each opening allocation at most once')
  const start = scenarioData(s) as Start
  const front = start.group === 4 && side === 'cw' ? frontLine(s) : []
  for (const change of changes) {
    const d = plan.find(entry => entry.id === change.id)
    check(d && (change.hex || (change.stock && Object.keys(change.stock).length)),
      '§59.51 Select a friendly allocation and its new site or quantities')
    if (change.hex) {
      check(d.movable && isLand(change.hex), '§59.51 Supply allocation has no choice of such a site')
      d.hex = change.hex
      if (s.logistics && start.group === 4 && d.row <= 1) {
        const forward = side === 'axis' ? d.hex[0] === 'D' : front.some(h => distance(h, d.hex) <= 1)
        d.row = forward ? 0 : 1
      }
    }
    if (change.stock) {
      check(d.pooled, '§59.51 Only pooled starting amounts can change')
      Object.assign(d.stock, change.stock)
    }
  }
  checkSupplyPlan(s, start, side)
  issueOpeningSupplies(s, start, side)
  checkConvoySites(s, side)
}

/** Reconstitute dumps from the same printed allowances after an airfield
 * changes site. A pool or air transport group serving two bases can stay
 * if the other base is still there. Land allocations never follow a plane. */
export function moveFacilityStores(s: Game, side: Side, moved: { base: string, from: string, to: string }[]) {
  const start = scenarioData(s) as Start
  const rows = suppliesFor(s, start, side)
  const a = s.registers.air.bases
  const remaining = new Set(Object.values(a).filter(b => b.side === side && b.region === 'map').map(b => b.hex))
  const destinations = new Map<string, string>()
  for (const { from, to } of moved) if (!remaining.has(from) && !destinations.has(from)) destinations.set(from, to)
  for (const row of s.world!.openingSupplies![side]) {
    if (row.base) row.hex = a[row.base].hex
    else if (rows[row.row].placement.air_facility) row.hex = destinations.get(row.hex) ?? row.hex
  }
  // A general group can be placed at an air dump. In the western starts
  // that dump can be the only §59.44 reason it could be there in the first
  // place. Follow the dump only when nothing else supports the old site.
  const orphaned = new Set([...destinations.keys()].filter(h => s.logistics &&
    !['major-city', 'village', 'oasis'].includes(cell(h).settlement ?? '') &&
    !s.world!.openingSupplies![side].some(d => d.hex === h && d.kind === 'dump') &&
    !Object.values(s.units).some(u => u.side === side && u.hex === h && u.status === 'active' && isCombat(s, u))))
  for (const [id, t] of Object.entries(s.registers.transport.trucks)) {
    const u = s.units[id], to = destinations.get(u.hex)
    if (!to || !(id.startsWith('truck:' + side + ':air:') ||
        id.startsWith('truck:' + side + ':convoy:') && orphaned.has(u.hex))) continue
    u.hex = to
    if (t.duty === 'supply' && t.host) s.depots[t.host].hex = to
  }
  checkSupplyPlan(s, start, side)
  issueOpeningSupplies(s, start, side)
}

function depots(s: Game, start: Start, side: Side) {
  const group = start.group === 5 ? 1 : start.group
  const rows = suppliesFor(s, start, side)
  const bases = Object.values(s.registers.air.bases).filter(b => b.side === side && b.region === 'map')
  const air = new Set(bases.map(b => b.hex))
  const enemy = new Set(Object.values(s.units).filter(u => u.side !== side && u.status === 'active').map(u => u.hex))
  const line = group === 4 && side === 'cw' ? frontLine(s) : []
  const near = (h: string, range: number) => line.some(f => distance(h, f) <= range)
  const planned = s.world!.openingSupplies![side]
  const at = (h: string) => planned.filter(d => d.hex === h)
  const dummy = (row: SupplyRow) => row.kind.startsWith('dummy-')
  const available = (h: string) => isLand(h) && !enemy.has(h) && !air.has(h) && !at(h).length
  const fresh = (sites: string[], count: number) => {
    const selected = unique(sites).filter(available).slice(0, count)
    check(selected.length === count, 'Insufficient legal dump sites for ' + s.scenario + '/' + side)
    return selected
  }

  function put(source: SupplyRow, hex: string, kind: Depot['kind'], stock: Stock, required: boolean, pool: boolean) {
    check(hex === 'Tripoli' || (isLand(hex) && !enemy.has(hex)), 'Illegal supply location ' + hex)
    check(!Object.values(s.depots).some(d => d.hex === hex && d.side !== side), 'Enemy supply at ' + hex)
    check(kind !== 'dummy' || !air.has(hex), '§59.53 No dummy dump on an air base')
    const id = 'allocation:' + side + ':' + (planned.length + 1)
    const movable = !required && !(s.logistics && source.placement.air_facility)
    planned.push({ hex, id, row: rows.indexOf(source), kind, stock, movable, pooled: pool && kind === 'dump' })
  }

  function distribute(row: SupplyRow, sites: string[], pool = false, required = false,
    rates: Partial<Stock> = row, attached?: { id: string }[]) {
    const kind = dummy(row) ? 'dummy' : s.logistics ? 'dump' : (row.fuel ?? 0) > 60 ? 'depot' : 'regular'
    check(sites.length, 'No sites for ' + s.scenario + '/' + side + '/' + kind)
    for (const [i, h] of sites.entries()) {
      const stock = emptyStock()
      for (const r of supplies) {
        const n = rates[r] ?? 0
        stock[r] = pool ? Math.floor(n / sites.length) + Number(i < n % sites.length) : n
      }
      put(row, h, kind, stock, required, pool)
      if (attached) planned.at(-1)!.base = attached[i].id
    }
  }

  function italian(row: SupplyRow) {
    const p = row.placement
    const choices = side === 'axis'
      ? ['C4717', 'C4716', 'C4409', 'C4704', 'C4102', 'C1715', 'C4303', 'C3111']
      : ['D3612', 'D2903', 'D2909', 'D2814']
    const candidates = choices.filter(h => (!p.region || country(h) === p.region) &&
      (!p.sheets || p.sheets.includes(cell(h).sheet)) && (!p.west_of || east(h) < east(p.west_of)) &&
      (!p.not_within || [...enemy].every(u => distance(h, u) > p.not_within!.hexes)))
    const n = row.count ?? 1
    const sites = fresh(candidates, p.together ? 1 : n)
    return p.together ? Array<string>(n).fill(sites[0]) : sites
  }

  function desertFox(row: SupplyRow, options: string[]) {
    const n = row.count!
    if (s.logistics && side === 'axis') {
      // R-136. Prefer the coast road, within the eligible band of shortest paths.
      const priority = ['A1816', 'A2109', 'A2703', 'A1911', 'A2406']
      return fresh([...priority.filter(h => options.includes(h)), ...options], n)
    }
    if (s.logistics && side === 'cw') {
      // Use historical sites first, but a field within the twelve sites must have a real dump.
      if (dummy(row)) return fresh(options, n)
      return options.slice().sort((a, b) => Number(air.has(b)) - Number(air.has(a))).slice(0, n)
    }
    // Nine CW regulars may share the twelve historic locations with four dummies.
    // Use a different site for each regular. Air facilities may never get a dummy.
    const eligible = options.filter(h => !dummy(row) || !air.has(h))
    const sites = eligible.sort((a, b) => at(a).length - at(b).length).slice(0, n)
    check(sites.length === n, '§61.72 Missing regular or dummy location')
    return sites
  }

  function crusader(row: SupplyRow, named: string[]) {
    // R-107. The first three (Axis) or four (CW) of the five/six sites are active.
    if (side === 'axis') {
      const more = ['B4920', 'B5228', 'B4833', 'B4932', 'B4433', 'B4332']
      return dummy(row) ? fresh(more, 2) : [...named, ...fresh(more, 1)]
    }
    const options = ['D3612', 'D2903', 'D2909', 'D3015', 'D3115']
    if (!dummy(row)) return [...named, ...fresh(options, 1)]
    // In §62.62 there are five sites for six counters. The one-per-site limit is for regulars.
    return [...fresh(options, 1), s.logistics ? fresh(['C3427', 'C3630', 'C3125'], 1)[0] : named[0]]
  }

  function alamein(row: SupplyRow, index: number) {
    if (side === 'axis') {
      const forward = ['D3132', 'D3032', 'D2831', 'D2532', 'D2932', 'D2732', 'D2632', 'D2432',
        'D3327', 'D3326', 'D3325', 'D3232', 'D2931', 'D2630', 'D2531', 'D2431', 'D2731', 'D3115',
        'D3015', 'D2909', 'D2814', 'D2903', 'D3612', 'D1008']
      const rear = ['B4933', 'C4704', 'A1816', 'B4921', 'A2703', 'C4716', 'C4717', 'B4004', 'C4409']
      if (s.logistics) return fresh(index === 0 ? forward : rear, index === 0 ? 4 : 3)
      return fresh(index < 2 ? forward : rear, row.count!)
    }
    const back = ['E3007', 'E2906', 'E2706', 'E2607', 'E2307', 'E2407', 'E3006', 'E2907', 'E2807',
      'E3108', 'E3008', 'E2908', 'E2808', 'E2708', 'E2608']
    const direct = line.filter(h => cell(h).sheet === 'E' && available(h) && !compulsory.includes(h))
    if (!s.logistics) {
      if (index === 1) return fresh(back.filter(h => !near(h, 2)), row.count!)
      const sites = [...compulsory, ...direct]
      check(sites.length * 3 >= row.count!, '§63.82 Front too short for all supply counters')
      return Array.from({ length: row.count! }, (_, i) => sites[i % sites.length])
    }
    if (index === 0) {
      const adjacent = line.flatMap(h => neighbors(h)).filter(h => h.startsWith('E'))
      return fresh([...compulsory.filter(h => near(h, 1)), ...direct, ...adjacent], 5)
    }
    // §63.35 gives no separate CW air allocation. Use two free rear sites
    // to provision the operational centres at Burg el Arab and Amiriya.
    if (index === 1) {
      const fields = ['E3109', 'E3212'].filter(h => air.has(h) && !near(h, 1))
      return [...fresh([...compulsory, ...back].filter(h => !near(h, 1)), 5 - fields.length), ...fields]
    }
    return fresh(back.filter(h => !near(h, 1)), 3)
  }

  function airStores(row: SupplyRow, i: number) {
    const eligible = bases.filter(b => b.id !== 'kabrit')
    if (group === 3 || (group === 4 && s.logistics)) {
      // §§62.35, 62.45, 62.63, 63.45 give a per-facility rate, including
      // separate land and boating facilities sharing one physical dump.
      const fields = eligible.filter(b => (b.kind === 'airfield') === (i === 0))
      distribute(row, fields.map(b => b.hex), false, true, row, fields)
      if (group === 4) {
        const minor = eligible.filter(b => b.kind !== 'airfield')
        distribute(row, minor.map(b => b.hex), false, true, { ammo: 20, fuel: 25, stores: 10, water: 10 }, minor)
      }
      return
    }
    let sites = unique(eligible.filter(b => group !== 1 || side !== 'axis' || b.kind === 'airfield').map(b => b.hex))
    if (group === 4) {
      sites = sites.filter(h => side === 'axis' ? h !== 'C4807' && h !== 'D3714' : !near(h, 3))
    }
    if (s.logistics) {
      // Keep discretionary air stocks out of unlimited bases and the overfull §60.44 village.
      const needy = sites.filter(h => !unlimitedBase(s, side, h) && !(group === 1 && h === 'D3714'))
      distribute(row, needy.length ? needy : sites, true)
      // The owner can redirect this part of the pool during setup.
      if (needy.length) for (const h of sites) {
        if (!needy.includes(h)) put(row, h, 'dump', emptyStock(), true, true)
      }
      return
    }
    sites = sites.filter(h => at(h).length < (siteAt(s, h) === 'city' ? 5 : 3))
    check(sites.length >= row.count!, '§59.65 Not enough distinct air facility sites')
    distribute(row, sites.slice(0, row.count))
  }

  for (const [i, row] of rows.entries()) {
    const p = row.placement
    if (p.air_facility) continue
    const named = positions(p)
    if (group === 1 && !named.length) distribute(row, italian(row))
    else if (group === 2 && named.length > 7) distribute(row, desertFox(row, named), !!row.pooled)
    else if (group === 3 && p.hexes && ['B4933', 'C3532'].includes(p.hexes[0])) {
      distribute(row, crusader(row, named), !!row.pooled)
    } else if (group === 4 && p.sheets) distribute(row, alamein(row, i), s.logistics)
    else {
      check(named.length, 'Missing printed supply location')
      const sites = Array.from({ length: row.count ?? 1 }, (_, n) => named[n % named.length])
      distribute(row, sites, false, named.length === 1)
    }
  }
  if (s.air) rows.filter(r => r.placement.air_facility).forEach(airStores)
  issueOpeningSupplies(s, start, side)
}

/** §§59.4–6. Called once after deployment and the creation of all on-map air facilities. */
export function stock(s: Game): void {
  check(s.world?.deployment && s.phase === 'setup', 'Starting stock requires a deployed scenario in setup')
  check(!Object.keys(s.depots).length && !Object.keys(s.registers.transport.trucks).length, 'Starting stock already issued')
  const start = scenarioData(s) as Start
  s.world.openingSupplies = { axis: [], cw: [] }
  for (const side of sides) depots(s, start, side)
  for (const side of sides) fleet(s, start, side)
  for (const u of Object.values(s.units)) if (u.kind !== 'truck') provision(s, u)
}
