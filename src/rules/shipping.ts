import { rosterValues } from '../rosters.ts'
import { z } from 'zod'
import capacity from '../../data/tables/axis-convoy-capacity.json' with { type: 'json' }
import bombing from '../../data/tables/axis-convoy-bombing.json' with { type: 'json' }
import monthlyLevels from '../../data/tables/axis-convoy-level.json' with { type: 'json' }
import laneChart from '../../data/tables/convoy-lanes.json' with { type: 'json' }
import vehicleLoss from '../../data/tables/motorisation-losses.json' with { type: 'json' }
import grants from '../../data/tables/simplified-supply.json' with { type: 'json' }
import { calendar, catalog } from '../calendar.ts'
import { emptyStock, sides, type Game, type Side } from '../model.ts'
import { check, count, die, hex, id, order, side, unit, weatherAt, type RulePack } from '../rules.ts'
import { lose } from '../units.ts'
import { bombardment } from './aircombat.ts'
import { fortBusy, generalEngineer } from './engineering.ts'
import { axisAwaiting, cancelReplacements, landReplacements, replacementInfo, shipReplacements } from './forces.ts'
import { addDepot, convertCaptured, deposit, drawAt, dumpRoom, siteAt } from './supply.ts'
import { firstLine, truckLoss, truckType } from './transport.ts'

// §55.3. An incoming limit of 0 admits one zero-SP counter. null prohibits all.
const port = (hex: string, max = 1, incoming: number | null = null, outgoing: number | null = null, tons = 100) =>
  ({ hex, max, incoming, outgoing, tons })
const ports = {
  tripoli: port('Tripoli', 10, 10, 15, 15000), bizerta: port('Tunis', 10, 10, 15, 3333),
  alexandria: port('E3613', 10, 5, 10, 15000), tobruk: port('C4807', 5, 1, 3, 1700),
  benghazi: port('A4827', 3, 2, 5, 2500), mersaMatruh: port('D3714', 1, 1, 2, 250),
  bardia: port('C4321', 1, 0, 1, 400), sollum: port('C4021', 1, 0, 1, 250),
  derna: port('B5925', 1, null, 1, 300), aboukir: port('E3815'), rosetta: port('E4019'),
  nofilia: port('A2703'), rasElAli: port('A2010'), zuetina: port('A2928'),
}
export type PortId = keyof typeof ports
export const portId = z.enum(Object.keys(ports) as PortId[])
export const portHex = (key: PortId) => ports[key].hex
const destinations = laneChart.lanes.map(row => portId.parse(row.destination.port))
const laneId = die
const turn = z.int().min(1).max(111)
const stage = z.union([z.literal(1), z.literal(2), z.literal(3)])
const level = z.enum(['A', 'B', 'C', 'D', 'E', 'F', 'G'])
type Level = z.infer<typeof level>
const size = z.enum(['small', 'medium', 'large'])

type PortState = {
  side: Side, blocked: number, mines: number, damage: number, sanGiorgio: boolean,
  hit: boolean, worked: boolean, used: number, replacementSP: number,
}
type HarborJob = {
  port: PortId, side: Side, crew: string[], origin: string,
  blocked: number, mines: number, ready: boolean,
}
type Abstract = { regular: number, depots: number }
type Grant = Abstract & { turn: number, side: Side, toAlexandria: number }
type Capacity = { turn: number, level: Level, tons: number }
const manifest = z.strictObject({
  lane: laneId, stage,
  ammo: count.default(0), fuel: count.default(0), stores: count.default(0),
  regular: count.default(0), depots: count.default(0), replacements: z.array(id).max(2000).default([]),
})
export const shipmentPlan = z.strictObject({ turn, loads: z.array(manifest).min(1).max(18) })
type Load = z.infer<typeof manifest> & { losses: Record<string, number> }
type Convoy = {
  lane: number, turn: number, tons: number, loads: Load[], sailed: boolean,
  report: Report | null, strike: number | null, dice: number | null,
}
interface ShippingState {
  ports: Partial<Record<PortId, PortState>>
  bizerta: boolean
  attempt: number
  schedule: string | null
  proposed: string | null
  capacities: Capacity[]
  grants: Grant[]
  convoys: Convoy[]
  losses: Side[]
  projects: HarborJob[]
  imported: { fuel: number, stores: number }
}
declare module '../model.ts' { interface Registers { shipping: ShippingState } }

const sea = (s: Game) => s.registers.shipping
const initial = (): ShippingState => ({
  ports: {}, bizerta: false, attempt: 0, schedule: null, proposed: null, capacities: [], grants: [], convoys: [], losses: [],
  projects: [], imported: { fuel: 0, stores: 0 },
})

// Late starts change control and damage. Create only the ports touched by play.
function openingPort(s: Game, key: PortId): PortState {
  const start = catalog[s.scenario].start.turn
  const sanGiorgio = key === 'tobruk' && start === 1
  const axis = ['tripoli', 'bizerta', 'nofilia'].includes(key)
    || (start !== 26 && ['benghazi', 'bardia', 'derna', 'sollum', 'zuetina'].includes(key))
    || key === 'rasElAli'
    || (key === 'tobruk' && (start === 1 || start === 102))
    || (key === 'mersaMatruh' && start === 102)
  const blocked = key === 'tobruk' && start <= 26 ? 3 : key !== 'benghazi' ? 0 : start === 26 ? 3 : start === 102 ? 2 : 0
  return {
    side: axis ? 'axis' : 'cw', blocked, mines: 0, damage: 0, sanGiorgio,
    hit: false, worked: false, used: 0, replacementSP: 0,
  }
}
const harbor = (s: Game, key: PortId) => sea(s).ports[key] ??= openingPort(s, key)
export function removeBattery(s: Game) { harbor(s, 'tobruk').sanGiorgio = false }
function dividedAlexandria(s: Game) {
  const control = s.world?.control
  return !!(control?.E3714 && control.E3613 && control.E3714 !== control.E3613)
}
export function portInfo(s: Game, key: PortId) {
  const p = sea(s).ports[key] ?? openingPort(s, key)
  const base = ports[key]
  const divided = key === 'alexandria' && dividedAlexandria(s)
  const efficiency = divided || (key === 'bizerta' && !sea(s).bizerta) ? 0
    : Math.max(0, base.max - p.blocked - p.mines - p.damage)
  return { ...base, ...p, efficiency, tons: Math.ceil(base.tons * efficiency / base.max) }
}

export function usePort(s: Game, key: PortId, tons: number) {
  const p = portInfo(s, key)
  check(tons >= 0 && Number.isFinite(tons) && p.used + tons <= p.tons + 1e-9, '§55.14 Port beyond capacity')
  harbor(s, key).used += tons
}

export function useReplacementSP(s: Game, key: PortId, sp: number) {
  const p = portInfo(s, key)
  check(sp >= 0 && Number.isFinite(sp) && (!s.logistics || p.replacementSP + sp <= (p.incoming ?? 0) * p.efficiency / p.max + 1e-9),
    '§55.3 Replacement capacity exceeded')
  harbor(s, key).replacementSP += sp
}

export function damagePort(s: Game, key: PortId, levels: number, mines = false) {
  const p = harbor(s, key)
  const hits = Math.min(count.parse(levels), portInfo(s, key).efficiency)
  // Each successful mining group places a marker, even in a damaged port.
  if (mines) p.mines += levels
  else if (hits) {
    p.hit = true
    p.damage += hits
  }
}

export const harborChoice = z.strictObject({
  port: portId, task: z.enum(['block', 'clear', 'sweep']), engineers: z.array(id).min(1).max(2),
})
const canBlock = (key: PortId) => !['bizerta', 'tripoli', 'alexandria', 'aboukir', 'rosetta'].includes(key)
export function harborAvailable(s: Game, side: Side, key: PortId) {
  const p = portInfo(s, key)
  return p.side === side && !p.worked && !(key === 'alexandria' && dividedAlexandria(s))
    && !sea(s).projects.some(job => job.port === key) && !fortBusy(s, p.hex)
    && !!(p.mines || p.blocked || (p.efficiency && canBlock(key)))
}
const harborOrder = harborChoice.extend({ rolls: z.array(die).default([]) })
function harborWork(s: Game, actor: Side, d: z.infer<typeof harborOrder>) {
  const p = portInfo(s, d.port)
  const dest = harbor(s, d.port)
  const clearing = d.task === 'clear'
  const benghazi = d.port === 'benghazi' && clearing
  const weather = weatherAt(s, p.hex)
  check(harborAvailable(s, actor, d.port), '§§24.46, 55.24 Port not available for work')
  check(weather !== 'rain' && weather !== 'sand', '§29 Storm prevents harbor work')
  check(d.engineers.length === (benghazi ? 2 : 1), '§55.26 Wrong number of engineers')
  for (const key of d.engineers) {
    const u = unit(s, key, actor)
    const rank = generalEngineer(s, u)
    check((u.hex === p.hex || (d.port === 'alexandria' && u.hex === 'E3714')) &&
      !u.work && !u.cp && u.cohesion > -26 && !u.pinned && !u.airPinned && !u.railUsed &&
      (rank === 'battalion' || (rank === 'hq' && actor === 'cw')),
      '§55.2 Requires an available engineer battalion or Commonwealth engineer HQ at this port')
    u.work = 'construction'
  }
  const job: HarborJob = {
    port: d.port, side: actor, crew: d.engineers, origin: s.units[d.engineers[0]].hex, ready: false, blocked: 0, mines: 0,
  }
  if (d.task === 'sweep') {
    check(p.mines && d.rolls.length === p.mines, '§55.27 Roll once for each mine')
    job.mines = d.rolls.filter(n => n <= 3).length
  } else {
    check(!d.rolls.length, '§55.2 Only mines require dice')
    if (clearing) check(p.blocked, '§55.26 No blockage to clear')
    else check(p.efficiency && canBlock(d.port),
      '§55.21 Cannot block this harbor')
    const large = (d.port === 'tobruk') !== clearing
    if (s.logistics) {
      drawAt(s, actor, p.hex, 'ammo', benghazi ? 100 : large ? 50 : 25)
      drawAt(s, actor, p.hex, 'stores', benghazi ? 50 : large ? 25 : 10)
      if (weather === 'hot') drawAt(s, actor, p.hex, 'water', 10)
    }
    job.blocked = clearing ? -1 : 1
  }
  dest.worked = true
  sea(s).projects.push(job)
}

function retainWork(s: Game, job: HarborJob): boolean {
  if (portInfo(s, job.port).side !== job.side) return false
  if (!job.ready) job.ready = job.crew.every(k => {
    const u = s.units[k]
    return u?.status === 'active' && u.side === job.side && u.work === 'construction' &&
      u.hex === job.origin && !u.cp && !u.pinned && !u.airPinned && !u.railUsed
  })
  return job.ready
}

function finishWork(s: Game) {
  sea(s).projects = sea(s).projects.filter(job => {
    if (!job.ready) return true
    const p = harbor(s, job.port)
    if (p.side === job.side) {
      p.blocked = Math.max(0, Math.min(ports[job.port].max, p.blocked + job.blocked))
      p.mines = Math.max(0, p.mines - job.mines)
    }
    return false
  })
}

// §§56.4–5. Use the month of arrival for tonnage. No row covers January 1943.
const letters = Object.values(monthlyLevels.levels).map(row => row.map(l => l ?? '-').join(''))
export function shippingLevel(target: number): Level | undefined {
  const date = calendar(target)
  return letters[date.year - 1940]?.[date.month - 1] as Level | undefined
}
const slot = (turn: number) => Math.floor((turn + 1) / 4)
export const levelSequence = z.strictObject({
  levels: z.string().regex(/^[A-G]{1,28}$/).describe('Optional monthly permutation in scenario order, excluding GT111'),
})
export function originalSequence(s: Game) {
  const { start, end } = catalog[s.scenario]
  return letters.join('').slice(8 + slot(start.turn), 9 + slot(end.turn))
}
export function validateSequence(s: Game, levels: string) {
  const record = sea(s)
  const initial = originalSequence(s)
  check(!record.schedule, '§56.29 Shipping sequence already agreed')
  if (!s.world) check(!record.capacities.length && !record.grants.length && !record.convoys.length,
    '§56.29 Agree on the sequence before any planning rolls')
  const offset = slot(catalog[s.scenario].start.turn)
  const fixed = [...record.capacities.map(c => c.turn),
    ...record.grants.filter(g => g.side === 'axis').map(g => Math.max(1, g.turn - 2))]
  check(fixed.every(t => levels[slot(t) - offset] === initial[slot(t) - offset]),
    '§56.29 A month already used for a planning roll cannot change')
  check([...levels].sort().join('') === [...initial].sort().join(''), '§56.29 Preserve the monthly letter counts')
  check(!/([C-G])\1/.test(levels), '§56.29 No consecutive repetitions above B')
}
function monthLevel(s: Game, target: number) {
  const offset = slot(target) - slot(catalog[s.scenario].start.turn)
  return (sea(s).schedule?.[offset] as Level | undefined) ?? shippingLevel(target)
}
export function capacityTons(code: Level, roll: number) {
  const row = capacity.rows[level.options.indexOf(level.parse(code))]
  const tons = row.fixed_tons + row.tons_per_pip * die.parse(roll)
  return Math.ceil(tons / capacity.round_up_to) * capacity.round_up_to
}
export function bookingWindow(s: Game, target: number) {
  if (target > catalog[s.scenario].end.turn) return false
  if (s.phase !== 'setup') return target === s.turn + 1
  // §§60.37, 61.44. GT57.3 already passed its planning phase.
  if (s.turn === 26) return target === 27 || target === 28
  if (s.turn === 57) return target === 57 || target === 58
  return target === s.turn || (s.turn === 1 && target === 2)
}

// §§32.43–47, 47.4. The two sides consult different months and plan different lead times.
export function abstractGrant(s: Game, actor: Side, target: number, roll: number): Abstract {
  const row = die.parse(roll) - 1
  if (actor === 'axis') {
    const code = monthLevel(s, Math.max(1, target - 2))
    check(code, '§32.44 Unknown planning month')
    const regular = grants.axis.rows[row].units[level.options.indexOf(code)]
    return { regular, depots: s.air ? regular : 0 }
  }
  const period = target <= 30 ? 0 : target <= 82 ? 1 : 2
  return { regular: grants.cw.rows[row].units[period], depots: s.air ? period + 1 : 0 }
}

function grant(s: Game, actor: Side, target: number, roll: number, toAlexandria: number) {
  const lead = actor === 'cw' ? 4 : 2
  const elapsed = catalog[s.scenario].start.stage === 3
  const ahead = target - s.turn
  check(target <= catalog[s.scenario].end.turn && (s.phase === 'setup'
    ? ahead > 0 && ahead <= lead - Number(!elapsed) : ahead === lead), '§32.43 Wrong supply planning date')
  check(!sea(s).grants.some(g => g.turn === target && g.side === actor), '§32.43 Supply already rolled')
  const available = abstractGrant(s, actor, target, roll)
  const total = available.regular + available.depots
  check(!toAlexandria || (actor === 'cw' && total > 3 && toAlexandria <= Math.floor(total / 3)),
    '§32.42 Invalid Alexandria allocation')
  sea(s).grants.push({ ...available, turn: target, side: actor, toAlexandria })
}

type Freight = 'ammo' | 'fuel' | 'stores'
const freight: Freight[] = ['ammo', 'fuel', 'stores']
const weight: Record<Freight, number> = { ammo: 4, fuel: 1 / 8, stores: 1 }
const tonsOf = (d: Load) => d.ammo * 4 + d.fuel / 8 + d.stores
const planned = (s: Game, target: number) => sea(s).capacities.find(c => c.turn === target)
const convoy = (s: Game, lane: number) => sea(s).convoys.find(c => c.lane === lane && c.turn === s.turn)
export const loadPort = (lane: number) => destinations[lane - 1]

export function laneAvailable(s: Game, target: number, lane: number): boolean {
  if (!Number.isInteger(lane) || lane < 1 || lane > 6) return false
  if ((lane === 4 || lane === 5) && target < 32) return false
  if (lane === 1 && (!sea(s).bizerta || target < 35)) return false
  const p = portInfo(s, loadPort(lane))
  return p.side === 'axis' && (!s.logistics || p.efficiency > 0)
}

// §§54.5, 55.3. Cargo handling uses the port equivalents. §9.4 instead
// rounds vehicles by groups of five for road-space calculations.
export const replacementSP = (kind: string, points: number) => points / (kind === 'truck' ? 10 : 5)
function offloadSP(s: Game, d: Load) {
  return d.replacements.reduce((n, key) => {
    const item = replacementInfo(s, key)
    return n + replacementSP(item.kind, item.quantity - (d.losses[key] ?? 0))
  }, 0)
}
function book(s: Game, target: number, loads: Load[]) {
  const pool = planned(s, target)
  check(bookingWindow(s, target), '§56.21 Plan lanes for the following game turn')
  check(!sea(s).convoys.some(c => c.turn === target), '§56.15 A confirmed plan cannot be rerouted')
  check(!s.logistics || pool, '§56.21 Determine tonnage before allocating cargo')
  const budget = sea(s).grants.find(g => g.turn === target && g.side === 'axis')
  const trips: Convoy[] = []
  let supplies = 0, replacements = 0
  const capacityUsed = new Map<string, { tons: number, sp: number }>()
  for (const load of loads) {
    const { lane, stage, regular, depots } = load
    check(target > s.turn || stage >= s.stage, 'Arrival before scenario start')
    check(target < catalog[s.scenario].end.turn || stage <= catalog[s.scenario].end.stage, 'Arrival after scenario end')
    check((lane !== 4 && lane !== 5) || target >= 32, '§56.14 Greek lanes open in May II 1941')
    const dest = loadPort(lane)
    const p = portInfo(s, dest)
    check(laneAvailable(s, target, lane), '§§55, 56.15 Convoy destination unavailable')
    check(load.replacements.length === 0 || (s.scenario !== 'long-retreat' || dest === 'tripoli'),
      '§63.47 Long Retreat replacements must go to Tripoli')
    const tons = tonsOf(load)
    check(tons + regular + depots + load.replacements.length > 0, 'Empty convoy')
    check(s.logistics ? !regular && !depots : !tons, '§§32.61, 47.61, 56.22 Cargo incompatible with mode')
    const rt = load.replacements.length ? shipReplacements(s, load.replacements, target, stage) : 0
    supplies += tons
    replacements += rt
    let trip = trips.find(c => c.lane === lane)
    if (!trip) {
      trip = { turn: target, lane, loads: [], tons: 0, report: null, sailed: false, strike: null, dice: null }
      trips.push(trip)
    }
    check(!trip.loads.some(d => d.stage === stage), '§56.12 Combine freight on the same lane and stage')
    trip.loads.push(load)
    trip.tons += tons + rt + 2000 * regular + 3000 * depots
    if (!s.logistics) {
      const mp = trip.loads.flatMap(d => d.replacements).map(key => replacementInfo(s, key))
        .reduce((n, r) => n + (r.kind === 'truck' ? r.quantity : 0), 0)
      check(trip.loads.reduce((n, d) => n + d.regular, 0) <= 3 && trip.loads.reduce((n, d) => n + d.depots, 0) <= (s.air ? 3 : 0)
        && mp <= (s.air ? 25 : 20), '§§32.62, 47.62 Exceeds simplified lane limit')
      if (regular || depots) {
        check(budget && budget.regular >= regular && budget.depots >= depots, '§32.44 Insufficient planned supply units')
        budget.regular -= regular
        budget.depots -= depots
      }
    } else {
      const key = dest + stage
      const use = capacityUsed.get(key) ?? { tons: 0, sp: 0 }
      use.tons += tons
      use.sp += offloadSP(s, load)
      capacityUsed.set(key, use)
      check(use.tons <= p.tons || (dest === 'tripoli' && pool?.level === 'G'), '§55.3 Port tonnage exceeded')
      check(use.sp <= (p.incoming ?? 0) * p.efficiency / p.max + 1e-9, '§55.3 Replacement capacity exceeded')
    }
  }
  if (pool) {
    check(supplies + replacements <= pool.tons, '§56.24 Exceeds total shipping tonnage')
    if (supplies > 0) check(!axisAwaiting(s, target).some(key => {
      const lot = replacementInfo(s, key)
      if (lot.tons > pool.tons - replacements) return false
      const stage = s.registers.forces.lots[key].due.stage
      return destinations.some((dest, i) => {
        if (!laneAvailable(s, target, i + 1) || (s.scenario === 'long-retreat' && dest !== 'tripoli')) return false
        const port = portInfo(s, dest)
        const used = capacityUsed.get(dest + stage)?.sp ?? 0
        return used + replacementSP(lot.kind, lot.quantity) <= (port.incoming ?? 0) * port.efficiency / port.max + 1e-9
      })
    }),
      '§20.64 Planned replacements have priority over supplies')
  }
  sea(s).convoys.push(...trips)
}

// §42.53 and §47.63. Save only the authorized report at the instant of discovery.
// No recomputation from the surviving (or already unloaded) quantities.
type Report = { size: z.infer<typeof size> } | {
  supplies: number, depots: number, motorized: number, tank: number, infantry: number, gun: number, recce: number,
}
const validSize = (tons: number, band: z.infer<typeof size>) => band === 'small' ? tons <= 5000
  : band === 'medium' ? tons >= 3000 && tons <= 10000 : tons >= 7000

export function locateConvoy(s: Game, lane: number) {
  check(s.air && s.phase === 'convoyRecon', '§42.56 Requires a naval search')
  const c = convoy(s, laneId.parse(lane))
  if (!c || c.sailed) return false
  if (s.logistics) c.report ??= { size: size.options.find(band => validSize(c.tons, band))! }
  else {
    const report = { supplies: 0, depots: 0, motorized: 0, tank: 0, infantry: 0, gun: 0, recce: 0 }
    for (const d of c.loads) {
      report.supplies += d.regular
      report.depots += d.depots
      for (const key of d.replacements) {
        const r = replacementInfo(s, key)
        report[r.kind === 'truck' ? 'motorized' : r.kind] += r.quantity
      }
    }
    c.report = report
  }
  return true
}
export function convoyReport(s: Game, lane: number): Report | null {
  const report = convoy(s, lane)?.report
  return report ? { ...report } : null
}
export const convoyLocated = (s: Game, lane: number) => convoyReport(s, lane) !== null
export const convoyAA = (s: Game, lane: number) => Math.floor((convoy(s, lane)?.tons ?? 0) / 1000)

// §32.66. A qualifying division must have another non-shell division
// at least as far west. Only the map letter and east-west row matter here.
const thresholds = bombing.routes.map((_, i) => bombing.rows.map(row => {
  const threshold = row.thresholds[i]
  return threshold ? threshold.map + String(threshold.column).padStart(2, '0') : ''
}))
const qualifying = hex.pipe(z.string().regex(/^[A-E]\d{2}(?:0[1-9]|[1-9]\d)$/))
  .describe('Hex of the westernmost full Commonwealth division with a second full division on its row or farther west')
export function abstractBombPoints(lane: number, at: string) {
  const place = qualifying.parse(at)
  const row = place[0] + place.slice(-2)
  const i = thresholds[laneId.parse(lane) - 1].findLastIndex(bound => row <= bound)
  return i < 0 ? 0 : bombing.rows[i].bomb_points.from
}

interface LossPool { count: number, take: (n: number) => void }
function allocate(entries: LossPool[], rate: number, rounding: 'up' | 'down' | 'atLeastOne') {
  const n = entries.reduce((total, e) => total + e.count, 0)
  if (!n || !rate) return
  const x = n * rate / 100
  let remaining = rounding === 'up' ? Math.ceil(x) : Math.max(rounding === 'atLeastOne' ? 1 : 0, Math.floor(x))
  // Manifest order is the Axis player's casualty preference within a class.
  for (const entry of entries) {
    const amount = Math.min(remaining, entry.count)
    entry.take(amount)
    remaining -= amount
  }
}

export function strikeConvoy(s: Game, lane: number, percent: number, dice?: number) {
  const c = convoy(s, laneId.parse(lane))
  check(c && !c.sailed && c.strike === null, '§56.12 No unengaged convoy on this lane')
  check(s.air ? s.phase === 'convoyBattle' && c.report : s.world
    ? s.phase === 'convoySchedule' : s.phase === 'convoyAttack' && c.loads.some(d => d.stage === s.stage),
    '§§32.63, 41.64 Convoy not located or not yet arriving')
  check([0, 5, 10, 20, 25, 30, 40, 50].includes(percent), '§41.5 Invalid convoy result')
  c.strike = percent
  c.dice = dice ?? null
  // Aggregate across all OpStage allocations on the lane before rounding.
  if (s.air || percent >= 20) for (const key of freight) {
    allocate(c.loads.map(d => ({ count: d[key], take: n => { d[key] -= n } })), percent, s.air ? 'up' : 'atLeastOne')
  }
  if (!s.logistics && percent >= 20) {
    const counters: LossPool[] = []
    for (const d of c.loads) {
      counters.push({ count: d.regular, take: n => { d.regular -= n } })
      if (percent >= 30) counters.push({ count: d.depots, take: n => { d.depots -= n } })
    }
    allocate(counters, percent, 'atLeastOne')
  }
  const groups = new Map<string, LossPool[]>()
  for (const d of c.loads) for (const key of d.replacements) {
    const { group, quantity } = replacementInfo(s, key)
    const items = groups.get(group) ?? []
    items.push({ count: quantity, take: n => { d.losses[key] = n } })
    groups.set(group, items)
  }
  for (const [group, items] of groups) {
    const motor = group === 'truck'
    const rounding = s.air && s.logistics ? 'up' : percent < 20 ? motor ? 'down' : 'up'
      : s.air && motor ? 'down' : 'atLeastOne'
    allocate(items, percent, rounding)
  }
}

export function capturePort(s: Game, key: PortId, owner: Side) {
  const p = harbor(s, key)
  check(p.side !== owner, '§30.56 Port already held')
  p.side = owner
  sea(s).projects = sea(s).projects.filter(job => job.port !== key)
  if (owner !== 'cw') return
  // §56.15. No rerouting. Unsailed lots return to the pool. A shipment
  // already ashore (§41.65G) can no longer be recalled to Europe.
  const spoils = emptyStock()
  sea(s).convoys = sea(s).convoys.filter(c => {
    if (loadPort(c.lane) !== key) return true
    if (!c.sailed) {
      cancelReplacements(s, c.loads.flatMap(d => d.replacements))
      return false
    }
    for (const d of c.loads) {
      // E-047. Cargo already put ashore cannot be returned to the pool.
      if (s.logistics) {
        spoils.ammo += d.ammo
        spoils.fuel += s.air ? d.fuel : Math.floor(d.fuel / 4)
        spoils.stores += d.stores
      } else {
        for (const k of ['regular', 'depots'] as const) {
          while (d[k] && placeSupply(s, 'cw', [ports[key].hex], k === 'regular' ? k : 'depot')) d[k]--
        }
      }
      d.ammo = d.stores = d.fuel = d.regular = d.depots = 0
      for (const k of d.replacements) d.losses[k] = replacementInfo(s, k).quantity
    }
    return true
  })
  if (spoils.ammo || spoils.fuel || spoils.stores) {
    const at = ports[key].hex
    let depot = Object.values(s.depots).find(d => d.hex === at)
    if (!depot) {
      depot = { id: freshId(s, at), side: owner, hex: at, kind: 'dump', stock: emptyStock() }
      addDepot(s, depot)
    }
    if (depot.side !== owner || depot.kind !== 'dump') return
    convertCaptured(s, spoils)
    for (const k of freight) deposit(s, depot, k, Math.min(spoils[k], dumpRoom(s, depot, k)))
  }
}

function freshId(s: Game, place: string) {
  let i = 1
  const prefix = 'Port-' + place + '-'
  while (s.depots[prefix + i] || s.registers.fleet.aboard[prefix + i]) i++
  return prefix + i
}

function placeSupply(s: Game, actor: Side, locations: string[], kind: 'regular' | 'depot') {
  for (const location of locations) {
    if (s.world?.control[location] && s.world.control[location] !== actor) continue
    const stack = Object.values(s.depots).filter(d => d.hex === location)
    const extra = kind === 'depot' || stack.some(d => d.kind === 'depot')
    const site = siteAt(s, location)
    if (site !== 'box' && stack.length >= (site === 'city' ? 5 : 3) + Number(extra)) continue
    addDepot(s, {
      hex: location, side: actor, id: freshId(s, location), kind,
      stock: { ammo: 40, fuel: kind === 'regular' ? 60 : 180, water: 0, stores: 0 },
    })
    return true
  }
  return false
}

function discharge(s: Game, c: Convoy, d: Load) {
  const key = loadPort(c.lane)
  const p = portInfo(s, key)
  const sp = offloadSP(s, d)
  const enough = sp + p.replacementSP <= (p.incoming ?? 0) * p.efficiency / p.max + 1e-9
  if (d.replacements.length && (sp === 0 || (p.side === 'axis' && (!s.logistics || (p.efficiency && enough))))) {
    landReplacements(s, d.replacements, p.hex, d.losses)
    useReplacementSP(s, key, sp)
    d.replacements = []
    d.losses = {}
  }
  if ((s.logistics && !p.efficiency) || p.side !== 'axis') return
  if (!s.logistics) {
    for (const kind of ['regular', 'depots'] as const) {
      while (d[kind] && placeSupply(s, 'axis', [p.hex], kind === 'regular' ? kind : 'depot')) d[kind]--
    }
    return
  }
  const overflow = key === 'tripoli' && planned(s, c.turn)?.level === 'G'
  let spare = overflow ? tonsOf(d) : Math.max(0, p.tons - p.used)
  if (!spare || !tonsOf(d)) return
  let depot = Object.values(s.depots).find(x => x.hex === p.hex)
  if (depot && (depot.side !== 'axis' || depot.kind !== 'dump')) return
  if (!depot) {
    depot = { id: freshId(s, p.hex), side: 'axis', hex: p.hex, kind: 'dump', stock: emptyStock() }
    addDepot(s, depot)
  }
  for (const resource of freight) {
    const room = dumpRoom(s, depot, resource)
    const n = Math.min(d[resource], Math.floor(spare / weight[resource]),
      resource === 'fuel' && !s.air ? room * 4 + 3 : room)
    if (!n) continue
    const tons = n * weight[resource]
    if (overflow) harbor(s, key).used += tons
    else usePort(s, key, tons)
    const delivered = resource === 'fuel' && !s.air ? Math.floor(n / 4) : n
    deposit(s, depot, resource, delivered)
    if (resource !== 'ammo') sea(s).imported[resource] += delivered
    spare -= tons
    d[resource] -= n
  }
}

function arrivals(s: Game) {
  for (const c of sea(s).convoys) {
    if (c.turn > s.turn) continue
    for (const d of c.loads) {
      if (c.turn === s.turn && d.stage > s.stage) continue
      c.sailed = true
      discharge(s, c, d)
    }
    c.loads = c.loads.filter(d => tonsOf(d) || d.replacements.length || d.regular || d.depots)
  }
  // Keep this week's lane report, not a growing history of emptied manifests.
  sea(s).convoys = sea(s).convoys.filter(c => c.turn >= s.turn || c.loads.length)
  if (s.logistics) return
  const alexandria = ['E3613', 'E3714']
  const cairo = ['E1730', 'E1829', 'E1830', 'E1930', 'E1931']
  for (const g of sea(s).grants) {
    if (g.turn > s.turn || g.side !== 'cw') continue
    for (const kind of ['regular', 'depots'] as const) {
      while (g[kind]) {
        const useAlex = g.toAlexandria > 0 && !dividedAlexandria(s) && portInfo(s, 'alexandria').side === 'cw'
        if (!placeSupply(s, 'cw', useAlex ? alexandria : cairo, kind === 'regular' ? kind : 'depot')) break
        if (useAlex) g.toAlexandria--
        g[kind]--
      }
    }
  }
}

// §58.5. Index by the month in which the assessment is made. The first
// printed percentages are in October 1940 and the last in January 1943.
export function truckRate(target: number, actor: Side) {
  const d = calendar(target)
  const row = vehicleLoss.rows[(d.year - 1940) * 12 + d.month - 10]
  return row?.[actor === 'axis' ? 'axis_percent' : 'cw_percent'] ?? 0
}

function monthly(s: Game, actor: Side, preference: string[]) {
  check(!sea(s).losses.includes(actor), '§32.57 Monthly losses already settled')
  const rate = truckRate(s.turn, actor)
  const trucks = rosterValues(s.units).filter(u => u.side === actor && u.kind === 'truck' && u.status === 'active'
    && (/^[A-E]\d{4}$/.test(u.hex) || ['Tripoli', 'Tripolitania', 'Gabes', 'Tunis'].includes(u.hex)))
  const eligible = trucks.filter(u => s.logistics || (actor === 'cw' ? /^E\d{4}$/.test(u.hex)
    : /^A\d{4}$/.test(u.hex) || ['Tripoli', 'Tripolitania', 'Gabes', 'Tunis'].includes(u.hex)))
  const priority = new Map(preference.map((key, n) => [key, n]))
  check(priority.size === preference.length && eligible.filter(u => priority.has(u.id)).length === preference.length,
    '§§32.57, 58.42 Ineligible vehicle priority')
  eligible.sort((a, b) => (priority.get(a.id) ?? priority.size) - (priority.get(b.id) ?? priority.size))
  const total = Math.ceil(trucks.reduce((n, u) => n + u.toe, 0) * rate / 100)
  // Largest remainders preserve the fleet-wide total even for tiny detachments.
  const classes: Record<string, typeof eligible> = {}
  for (const u of eligible) {
    const key = s.logistics ? truckType(s, u) + Number(firstLine(s, u)) : 'motorized'
    const group = classes[key] ??= []
    group.push(u)
  }
  const buckets = Object.values(classes).map(group => {
    const points = group.reduce((n, u) => n + u.toe, 0)
    const demand = s.logistics ? points * rate : Math.min(points, total) * 100
    return { group, due: Math.floor(demand / 100), fraction: demand % 100 }
  }).sort((a, b) => b.fraction - a.fraction)
  const additional = total - buckets.reduce((n, b) => n + b.due, 0)
  for (const [i, bucket] of buckets.entries()) {
    let left = bucket.due + Number(i < additional && s.logistics)
    for (const u of bucket.group) {
      if (!left) break
      const n = Math.min(u.toe, left)
      truckLoss(s, u, n, u.hex, true)
      lose(u, n)
      left -= n
    }
  }
  sea(s).losses.push(actor)
}

const planning = ['setup', 'convoySchedule'] as const
export const shipping: RulePack = {
  initial: () => ({ shipping: initial() }),
  orders: [
    order('shipping.sequence', 'setup', 'both', '56.29', levelSequence, (s, actor, d) => {
      validateSequence(s, d.levels)
      if (s.world && actor === 'axis') sea(s).proposed = d.levels
      else {
        check(!s.world || d.levels === sea(s).proposed, '§56.29 Approve only the pending permutation')
        sea(s).schedule = d.levels
        sea(s).proposed = null
      }
    }, (s, actor) => !sea(s).schedule && catalog[s.scenario].end.turn > s.turn &&
      (actor === 'axis' || !!(s.world && sea(s).proposed))),
    order('shipping.port', 'setup', 'referee', '55, 60.7, 61.6, 62.5, 63.74', z.strictObject({
      port: portId, side, blocked: count.default(0), damage: count.default(0), mines: count.default(0),
      sanGiorgio: z.boolean().default(false), activated: z.boolean().default(false),
    }), (s, _, d) => {
      check(d.blocked + d.mines + d.damage <= ports[d.port].max, '§55.3 Damage exceeds port maximum')
      check(!d.sanGiorgio || (d.port === 'tobruk' && d.blocked > 0), '§55.25 San Giorgio blocks Tobruk')
      check(!d.activated || (d.port === 'bizerta' && s.turn >= 35), '§55.17 Invalid Bizerta activation')
      check(!sea(s).convoys.some(c => loadPort(c.lane) === d.port), 'Set initial port conditions before scheduling')
      if (d.port === 'bizerta') sea(s).bizerta = d.activated
      sea(s).ports[d.port] = { ...openingPort(s, d.port), side: d.side, damage: d.damage,
        blocked: d.blocked, mines: d.mines, sanGiorgio: d.sanGiorgio }
    }),
    order('shipping.control', ['movement', 'reaction', 'assault', 'retreat', 'stageEnd'], 'referee', '30.56, 56.15',
      z.strictObject({ port: portId, side }), (s, _, d) => capturePort(s, d.port, d.side)),
    order('shipping.harbor', 'construction', 'both', '55.2', harborOrder, harborWork),
    order('shipping.bizerta', 'convoySchedule', 'axis', '55.17', z.strictObject({ dice: z.tuple([die, die]) }),
      (s, _, d) => {
        sea(s).attempt = s.turn
        sea(s).bizerta = d.dice[0] + d.dice[1] === 12
      }, s => s.turn >= 35 && sea(s).attempt !== s.turn && !sea(s).bizerta),
    order('shipping.capacity', planning, 'axis', '56.21, 56.4–5', z.strictObject({
      turn, roll: die, january1943: level.optional().describe('Agreed level only for GT111, absent from §56.4'),
    }), (s, _, d) => {
      check(bookingWindow(s, d.turn) && !planned(s, d.turn), '§56.21 Next shipping week only, no reroll')
      check((d.turn === 111) === (d.january1943 !== undefined), '§56.4 Supply the missing shipping letter only for GT111')
      const code = monthLevel(s, d.turn) ?? d.january1943!
      sea(s).capacities.push({ turn: d.turn, level: code, tons: capacityTons(code, d.roll) })
    }, s => s.logistics && (s.phase === 'setup' || s.turn < catalog[s.scenario].end.turn)),
    order('shipping.grant', planning, 'both', '32.4, 47.4', z.strictObject({
      turn, roll: die, toAlexandria: count.default(0),
    }), (s, actor, d) => grant(s, actor, d.turn, d.roll, d.toAlexandria), s => !s.logistics && s.scenario !== 'last-chance'),
    order('shipping.plan', planning, 'axis', '20.64, 32.6, 47.6, 56.1–2',
      shipmentPlan,
      (s, _, d) => book(s, d.turn, d.loads.map(item => ({ ...item, losses: {} }))),
      s => s.phase === 'setup' || s.turn < catalog[s.scenario].end.turn),
    order('shipping.report', 'convoyRecon', 'axis', '42.53', z.strictObject({ lane: laneId, size }),
      (s, _, d) => {
        const c = convoy(s, d.lane)
        check(c?.report && validSize(c.tons, d.size), '§42.53 Report inconsistent with the located convoy')
        c.report = { size: d.size }
      }, s => s.air && s.logistics && sea(s).convoys.some(c => c.turn === s.turn && c.report)),
    order('shipping.bomb', ['convoySchedule', 'convoyAttack'], 'cw', '32.63–66, 58.1',
      z.strictObject({ lane: laneId, division: qualifying, dice: z.tuple([die, die]) }),
      (s, _, d) => {
        const points = abstractBombPoints(d.lane, d.division)
        check(points, '§32.66 Division too far east to attack')
        const roll = d.dice[0] * 10 + d.dice[1]
        strikeConvoy(s, d.lane, bombardment('convoy', points, roll), roll)
      }, s => !s.air && s.phase === (s.world ? 'convoySchedule' : 'convoyAttack') &&
        sea(s).convoys.some(c => c.turn === s.turn && !c.sailed && c.strike === null && (s.world || c.loads.some(d => d.stage === s.stage)))),
    order('shipping.loss', 'transportLoss', 'both', '32.57, 58.42', z.strictObject({
      priority: z.array(id).max(5000).describe('Eligible truck IDs to lose first within each class'),
    }), (s, actor, d) => monthly(s, actor, d.priority),
    (s, actor) => !s.air && actor !== 'referee' && !sea(s).losses.includes(actor)),
  ],
  enter(s) {
    if (s.phase === 'arrivals') arrivals(s)
    if (s.phase === 'constructionComplete') finishWork(s)
  },
  afterOrder(s, name, data) {
    if (name !== 'forces.plan' || s.phase !== 'setup') return
    const key = (data as { id: string }).id
    const lot = s.registers.forces.lots[key]
    if (lot?.side === 'axis') check(!sea(s).convoys.some(c => c.turn === lot.due.turn),
      '§§20.63, 56.15 Request replacements before sealing the opening convoy')
  },
  leave(s) {
    const book = sea(s)
    if (s.phase === 'transportLoss') {
      for (const actor of sides) if (!book.losses.includes(actor)) monthly(s, actor, [])
      book.losses = []
    } else if (s.phase === 'convoyBattle') {
      for (const c of book.convoys) if (c.turn === s.turn) c.sailed = true
    } else if (s.phase === 'stageEnd') {
      book.projects = book.projects.filter(job => retainWork(s, job))
      for (const p of Object.values(book.ports)) {
        if (!p.hit && p.damage > 0) p.damage--
        p.worked = p.hit = false
        p.used = p.replacementSP = 0
      }
    } else if (s.phase === 'turnEnd') {
      book.convoys = book.convoys.filter(c => c.turn > s.turn || c.loads.length)
      book.capacities = book.capacities.filter(c => c.turn > s.turn)
      book.grants = book.grants.filter(g => g.turn > s.turn || (g.side === 'cw' && (g.regular || g.depots)))
    }
  },
}
