import { rosterValues } from '../rosters.ts'
import { z } from 'zod'
import type { Game, Side, Unit } from '../model.ts'
import { roll } from '../random.ts'
import { check, die, hex, id, order, positive, unit, weatherAt, type RulePack } from '../rules.ts'
import { scenarioData } from '../setup/scenario.ts'
import { changeCohesion, effectiveCPA, lose, spend } from '../units.ts'
import { adjacent, cells, edge, neighbors } from '../world/map.ts'
import waterTable from '../../data/tables/water-availability.json' with { type: 'json' }
import { fortBusy, generalEngineer, railAt } from './engineering.ts'
import { distance, profileOf } from './movement.ts'
import { checkPrisonersFed } from './prisoners.ts'
import { freeSupply } from './recon.ts'
import { availableStock, deposit, draw, dumpRoom, hasStock, isLoose, siteAt, supplyIndex, unlimitedBase, type SupplyIndex } from './supply.ts'
import { chargeConvoy, collectWater, firstLine, firstLineStock } from './transport.ts'

type Account = {
  stores: 'full' | 'half' | 'short' | null
  weeksWithoutStores: number
  pastaMissing: boolean
  pastaCap: boolean
  originalCohesion: number | null
  water: 'full' | 'idle' | 'short' | null
  stagesWithoutWater: number
  sgsuFuel: boolean
}
type Well = {
  kind: 'bir' | 'village' | 'city' | 'oasis' | 'box'
  depleted: boolean
  poisoned: boolean
  failed: boolean
  secretTo: Side | null
  drawn?: boolean
  drawnBy?: Side
  failedBy?: Side
  sweetener?: string
}
type PipeProject = { unit: string, hex: string, from: string, railway: boolean }
type Rations = {
  units: Record<string, Account>
  wells: Record<string, Well>
  pipes: Record<string, string>
  owners: Record<string, Side>
  broken: Record<string, true>
  projects: Partial<Record<Side, PipeProject>>
  weatherApplied: boolean
  waterClosed: boolean
  attritionClosed: boolean
}

declare module '../model.ts' {
  interface Registers { rations: Rations }
}

function account(s: Game, u: Unit): Account {
  return s.registers.rations.units[u.id] ??= {
    stores: null, weeksWithoutStores: 0, pastaMissing: false, pastaCap: false, originalCohesion: null,
    water: null, stagesWithoutWater: 0, sgsuFuel: true,
  }
}

const enabled = (s: Game) => s.logistics
const regular = (u: Unit) => u.status === 'active' && u.kind !== 'raider'
const fed = (u: Unit) => regular(u) && u.kind !== 'truck'
const vehicle = (s: Game, u: Unit) => u.kind !== 'sgsu' && profileOf(s, u) !== 'camel' &&
  (u.motorized || ['armor', 'gun', 'truck', 'recovery'].includes(u.kind))
const oasis = (s: Game, u: Unit) => (s.registers.rations.wells[u.hex]?.kind ??
  (s.world && cells.get(u.hex)?.settlement)) === 'oasis'
const guard = (s: Game, u: Unit) => Boolean(s.registers.prisoners.guards[u.id])
const storesDue = (s: Game, u: Unit) =>
  guard(s, u) ? 2 : ['hq', 'engineer', 'sgsu'].includes(u.kind) ? 1 : 4 * u.toe
const basicWater = (s: Game, u: Unit) => vehicle(s, u) && u.kind !== 'infantry' ? u.toe : 1
const waterDue = (s: Game, u: Unit) => basicWater(s, u) * (weatherAt(s, u.hex) === 'hot' ? 2 : 1)
function pastaDue(s: Game, u: Unit) {
  const level = s.registers.forces.profiles[u.id]?.level
  return u.italian && fed(u) && !guard(s, u) && u.kind !== 'sgsu' &&
    (level ? level === 'battalion' : u.stacking === 1)
}

/** §64.73 projection for a normal week with vehicles operating in all three stages. */
export function weeklyRations(s: Game, u: Unit) {
  if (!s.logistics || !regular(u) || freeSupply(s, u) || unlimitedBase(s, u.side, u.hex))
    return { stores: 0, water: 0 }
  return {
    stores: !fed(u) || oasis(s, u) ? 0 : storesDue(s, u),
    water: unlimited(s, u) ? 0 : 3 * basicWater(s, u) + Number(pastaDue(s, u)),
  }
}

function mappedSource(s: Game, at: string) {
  if (s.world) {
    const map = cells.get(at)?.settlement
    if (map === 'major-city') return 'city'
    if (map === 'oasis' || map === 'village' || map === 'bir') return map
  }
  const site = siteAt(s, at)
  if (site === 'city' || site === 'box' || site === 'village') return site
  const building = s.registers.engineering.sites[at]
  return building?.city ? 'city' : building?.village ? 'village' : null
}

function getWell(s: Game, at: string): Well | undefined {
  const wells = s.registers.rations.wells
  if (wells[at]) return wells[at]
  const kind = mappedSource(s, at)
  if (kind) wells[at] = { kind, depleted: false, poisoned: false, failed: false, secretTo: null }
  return wells[at]
}

function limits(s: Game, u: Unit, a: Account) {
  u.rationLimited = a.stores === 'half' || a.pastaCap || (a.water === 'short' && !vehicle(s, u))
  if (a.pastaMissing && u.cohesion <= -10 && a.originalCohesion === null) {
    a.originalCohesion = u.cohesion
    u.cohesion = Math.min(-26, u.cohesion)
    u.noRest = true
  }
}

export function isHalfRationed(s: Game, u: Unit): boolean {
  return s.logistics && s.registers.rations.units[u.id]?.stores === 'half'
}

/** §35.14. A partial-turn start or arrival after distribution begins provisioned. */
export function supplied(s: Game, u: Unit): boolean {
  const a = s.registers.rations.units[u.id]
  return !s.logistics || !a || (a.stores !== 'short' && a.water !== 'short' && a.sgsuFuel)
}

// The rail and pipeline network, unlike a finite well or a truck load,
// is fixed throughout one distribution. Never cache a consumable amount.
function distribution(s: Game) {
  const sources = { axis: new Map<string, boolean>(), cw: new Map<string, boolean>() }
  return {
    stock: supplyIndex(s),
    unlimited(u: Unit) {
      const seen = sources[u.side]
      let free = seen.get(u.hex)
      if (free === undefined) {
        free = unlimited(s, u)
        seen.set(u.hex, free)
      }
      return free
    },
  }
}
type Distribution = ReturnType<typeof distribution>
type Sources<W = boolean> = { source?: string, fromWell?: W, batch?: Distribution }

function pasta(s: Game, u: Unit, a: Account, { source, fromWell, batch }: Sources) {
  if (!fromWell && !(batch?.unlimited(u) ?? unlimited(s, u)) && !freeSupply(s, u))
    draw(s, u, 'water', 1, source, batch?.stock)
  if (a.originalCohesion !== null) {
    u.cohesion = a.originalCohesion
    u.noRest = false
  }
  a.originalCohesion = null
  a.pastaMissing = false
  limits(s, u, a)
}

function shortage(s: Game, u: Unit) {
  if (oasis(s, u) || freeSupply(s, u) || unlimitedBase(s, u.side, u.hex)) return false
  // A truck may be shared within an attached formation. Count its stock once,
  // and do not let another formation's private excess mask an actual shortage.
  const carried = new Map<Unit['stock'], number>()
  let publicNeed = 0
  let common = 0
  for (const v of rosterValues(s.units)) {
    if (!fed(v) || v.side !== u.side || v.hex !== u.hex ||
      freeSupply(s, v) || s.registers.rations.units[v.id]?.stores) continue
    const trucks = firstLineStock(s, v, 'stores')
    let need = Math.max(0, storesDue(s, v) - v.stock.stores)
    for (const cargo of trucks) {
      const left = carried.get(cargo) ?? cargo.stores
      const take = Math.min(left, need)
      need -= take
      carried.set(cargo, left - take)
    }
    const accessible = availableStock(s, v, 'stores') - v.stock.stores - trucks.reduce((n, t) => n + t.stores, 0)
    if (need && !accessible) return true
    common = Math.max(common, accessible)
    publicNeed += need
  }
  return common < publicNeed
}

type StoresOrder = { ration: 'full' | 'half' | 'short', source?: string, pastaSource?: string }

function hungerPenalty(u: Unit, a: Account) {
  changeCohesion(u, -1)
  if (a.originalCohesion !== null) a.originalCohesion--
}

type Backups = { dumps: string[], base: boolean }
function issueStores(s: Game, u: Unit, request?: StoresOrder, backups?: Backups, batch?: Distribution) {
  const a = account(s, u)
  check(fed(u) && !a.stores, '§51 Not due for stores')
  checkPrisonersFed(s, u.side)
  const normal = storesDue(s, u)
  const free = oasis(s, u) || freeSupply(s, u)
  const source = request?.source
  const remote = source && guard(s, u) && s.depots[source]?.hex !== u.hex ? s.depots[source] : null
  if (remote) {
    check(remote.side === u.side && remote.kind === 'dump' && !availableStock(s, u, 'stores'),
      '§51.17 Use a local source first, otherwise name the nearest friendly dump')
  }
  const local = free ? normal : remote?.stock.stores ?? availableStock(s, u, 'stores', source, batch?.stock)
  const dumps = (backups?.dumps ?? []).map(k => s.depots[k])
    .filter(d => d?.side === u.side && d.kind === 'dump' && d.hex !== u.hex)
  const available = backups?.base ? normal : local + dumps.reduce((n, d) => n + d.stock.stores, 0)
  const canStretch = normal === 4 * u.toe && available >= normal / 2
  const ration = request?.ration ?? (available >= normal ? 'full' : canStretch ? 'half' : 'short')
  // For the automatic fallback, the unit's own accessible pool has already
  // proved insufficient. A player-selected half issue needs a stack check.
  if (ration === 'half' && request) check(normal === 4 * u.toe && shortage(s, u), '§51.23 Half rations require a shortage')
  if (ration === 'short' && request) check(shortage(s, u), '§51.21 Stores are available for the entire hex')
  const charge = ration === 'short' ? (request ? 0 : Math.floor(available)) : ration === 'half' ? normal / 2 : normal
  check(charge <= available, '§51 Insufficient stores for that ration')
  if (!free && charge > 0) {
    if (remote) remote.stock.stores -= charge
    else {
      draw(s, u, 'stores', Math.min(charge, local), source, batch?.stock)
      let left = charge - Math.min(charge, local)
      for (const dump of dumps) {
        const n = Math.min(left, dump.stock.stores)
        dump.stock.stores -= n
        left -= n
        if (!left) break
      }
    }
  }
  a.stores = ration
  a.weeksWithoutStores = ration === 'short' ? a.weeksWithoutStores + 1 : 0
  if (ration === 'short') hungerPenalty(u, a)
  if (pastaDue(s, u)) {
    if (free || (charge > 0 && ((batch?.unlimited(u) ?? unlimited(s, u)) ||
      hasStock(s, u, 'water', 1, request?.pastaSource, batch?.stock)))) {
      pasta(s, u, a, { source: request?.pastaSource, batch })
    } else a.pastaMissing = a.pastaCap = true
  }
  limits(s, u, a)
}

function distributeStores(s: Game) {
  const ledger = s.registers.rations.units
  for (const u of rosterValues(s.units)) if (fed(u) && !ledger[u.id]?.stores) issueStores(s, u)

  // §§19.12, 51.21. Attached subunits affect their physical parent only once.
  const charged = new Set<string>()
  const { attached } = s.registers.forces
  for (const [key, a] of Object.entries(ledger)) {
    if (a.stores !== 'short') continue
    for (let parent = attached[key]; parent && !charged.has(parent); parent = attached[parent]) {
      charged.add(parent)
      const u = s.units[parent]
      if (!u || !fed(u) || ledger[parent]?.stores === 'short') continue
      const accountForParent = account(s, u)
      hungerPenalty(u, accountForParent)
      limits(s, u, accountForParent)
    }
  }
}

/** Rail is a graph, including alternate Delta routes and sheet seams. §63.73
 * narrows the water sources for both §63 scenarios to the named ports. */
function railwayWater(s: Game, side: Side, at: string): boolean {
  const elAlamein = s.scenario === 'last-chance' || s.scenario === 'long-retreat'
  if (side === 'axis' && !elAlamein) return false
  if (railAt(s, at) !== 'built' || s.registers.rations.broken[at]) return false
  if (!s.world) return true
  const sources: readonly string[] = elAlamein ? scenarioData(s).construction.railroad_pipeline_sources[side] : []
  const seen = new Set([at])
  const open = [at]
  for (const h of open) {
    if (elAlamein ? sources.includes(h) : cells.get(h)?.terrain === 'city') return true
    for (const k of neighbors(h)) {
      if (seen.has(k) || railAt(s, k) !== 'built' || s.registers.rations.broken[k]) continue
      if (!edge(h, k).features.some(f => f === 'railroad' || f === 'unfinished-railroad')) continue
      seen.add(k)
      open.push(k)
    }
  }
  return false
}

export function pipelineAt(s: Game, at: string): boolean {
  return !s.registers.rations.broken[at] && !!(s.registers.rations.pipes[at] || railAt(s, at) === 'built')
}

// Ordinary pipes are directed. A cut leaves every upstream source working.
function connected(s: Game, side: Side, at: string): boolean {
  const r = s.registers.rations
  const seen = new Set<string>()
  for (;;) {
    if ((r.wells[at]?.kind ?? mappedSource(s, at)) === 'city') return true
    if (r.broken[at] || seen.has(at)) return false
    if (railwayWater(s, side, at)) return true
    if (!r.pipes[at] || (s.world && !adjacent(at, r.pipes[at]))) return false
    seen.add(at)
    at = r.pipes[at]
  }
}

export function unlimited(s: Game, u: Pick<Unit, 'hex' | 'side'>) {
  const kind = s.registers.rations.wells[u.hex]?.kind ?? mappedSource(s, u.hex)
  return kind === 'oasis' || kind === 'box' || connected(s, u.side, u.hex)
}

/** Water is distributed before movement. Uncommitted vehicles draw only at first use. */
type WellIssue = boolean | ((u: Unit, need: number) => boolean)
function issueWater(s: Game, u: Unit, automatic: boolean,
  { source, fromWell, batch }: Sources<WellIssue> = {}) {
  const a = account(s, u)
  const late = a.water === 'short' && s.phase === 'distribution'
  check(regular(u) && (a.water === null || a.water === 'idle' || late), '§52 Water already resolved')
  const need = waterDue(s, u)
  const free = fromWell === true || freeSupply(s, u) || (batch?.unlimited(u) ?? unlimited(s, u))
  const stored = !free && hasStock(s, u, 'water', need, source, batch?.stock)
  const enough = free || stored || (typeof fromWell === 'function' && fromWell(u, need))
  check(enough || automatic, '§52.4 Insufficient water')
  if (stored) draw(s, u, 'water', need, source, batch?.stock)
  a.water = enough ? 'full' : 'short'
  if (late && enough) a.stagesWithoutWater = 0
  if (u.kind === 'sgsu' && (!late || !a.sgsuFuel)) {
    a.sgsuFuel = hasStock(s, u, 'fuel', 1, undefined, batch?.stock)
    if (a.sgsuFuel) draw(s, u, 'fuel', 1, undefined, batch?.stock)
  }
  limits(s, u, a)
}

/** Returns the multiplier for raw close-assault defense, or checks a voluntary action. */
export function requireWater(s: Game, u: Unit, action: 'move' | 'attack' | 'defend'): number {
  if (!s.logistics || u.kind === 'raider' || freeSupply(s, u)) return 1
  const a = s.registers.rations.units[u.id]
  if (a?.water === 'idle') issueWater(s, u, true)
  if (a?.water !== 'short') return 1
  if (action === 'defend') return 0.5
  check(action === 'move' && !vehicle(s, u), '§52.5 Water shortage prevents movement by vehicles and offensive assault')
  return 1
}

/** The same test as requireWater('move'), without resolving an idle issue. */
export function canWaterMove(s: Game, u: Unit, stock?: SupplyIndex): boolean {
  if (!s.logistics || !vehicle(s, u) || u.kind === 'raider' || freeSupply(s, u)) return true
  const a = s.registers.rations.units[u.id]
  if (a?.water === 'idle') return unlimited(s, u) || hasStock(s, u, 'water', waterDue(s, u), undefined, stock)
  return a?.water !== 'short'
}

const vulnerable = (s: Game, u: Unit) =>
  (u.kind === 'infantry' || !vehicle(s, u)) && u.kind !== 'sgsu'

function distributeWater(s: Game) {
  for (const u of rosterValues(s.units)) {
    if (!regular(u)) continue
    const a = account(s, u)
    if (a.water === null) {
      if (vehicle(s, u) && u.kind !== 'infantry' && !u.cp) a.water = 'idle'
      else issueWater(s, u, true)
    }
    a.stagesWithoutWater = a.water === 'short' && vulnerable(s, u)
      ? a.stagesWithoutWater + 1 : 0
  }
}

function attrition(s: Game) {
  for (const u of rosterValues(s.units)) {
    const a = s.registers.rations.units[u.id]
    if (!regular(u) || !a) continue
    // R-030: only an actual issue can avert loss when attrition runs first.
    const pending = !s.registers.rations.waterClosed && a.water !== 'full' && vulnerable(s, u)
    if (a.stagesWithoutWater + Number(pending) >= 2) lose(u, 1)
    const weeks = a.weeksWithoutStores
    if (s.stage !== 3 || !weeks || weeks % 2 || !u.toe || u.kind !== 'infantry') continue
    // R-052: each counter keeps its own uninterrupted hunger streak and rounds separately.
    lose(u, Math.min(u.toe, Math.round(u.toe * weeks / 100)))
  }
}

export function pipelineBusy(s: Game, at: string) {
  return Object.values(s.registers.rations.projects).some(p => p.hex === at)
}

export function destroyPipeline(s: Game, at: string) {
  s.registers.rations.broken[at] = true
}

function buildPipe(s: Game, side: Side, u: Unit, from: string, source?: string) {
  const r = s.registers.rations
  const at = u.hex
  const builder = generalEngineer(s, u)
  check(builder === 'battalion' || (builder === 'hq' && side === 'cw'), '§52.24 Requires engineer battalion or qualified CW HQ')
  check(!u.work && !u.pinned && !u.airPinned && !u.cp && u.cohesion > -26, '§24 Builder unavailable')
  check(!r.projects[side] && !pipelineBusy(s, at) && !fortBusy(s, at), '§52.24 Only one pipeline project per side and stage, at an available site')
  check((s.world ? adjacent(at, from) : (distance(at, from) ?? 1) === 1) && connected(s, side, from),
    '§52.2 Extend a connected adjacent pipeline, major city or working rail source')
  const railway = railAt(s, at) === 'built' && !r.pipes[at]
  if (railway) check(r.broken[at] && railwayWater(s, side, from) &&
    (!s.world || edge(at, from).features.some(f => f === 'railroad' || f === 'unfinished-railroad')),
    '§52.25 Repair a damaged rail pipeline from a connected railway hex')
  check(r.broken[at] || !r.pipes[from] || !Object.values(r.pipes).includes(from),
    '§24.17 Extend the head of the pipeline')
  check(!r.pipes[at] || (r.broken[at] && r.pipes[at] === from), '§52.25 Repair the original broken connection')
  const weather = weatherAt(s, at)
  check(weather !== 'rain' && weather !== 'sand', '§24.22 Storm prevents construction')
  draw(s, u, 'stores', 10, source)
  if (weather === 'hot') draw(s, u, 'water', 10, source)
  u.work = 'construction'
  r.projects[side] = { unit: u.id, hex: at, from, railway }
}

function takeWell(s: Game, side: Side, w: Well, result?: number, depletion?: number) {
  check(w.kind === 'village' || w.kind === 'bir', '§52.7 Requires a village well or bir')
  if (w.depleted || w.poisoned) {
    check(w.secretTo && w.secretTo !== side, '§52.14 Source already known to be unusable')
    w.secretTo = null
    return 0
  }
  check(!w.drawn, '§52.13 R-020 Already drawn at this well this stage')
  const n = s.world ? roll(s) : result
  check(n, '§52.7 Roll for water')
  const row = waterTable.rows.find(row => row.source === (w.kind === 'bir' ? 'bir' : 'town'))!
  const cell = row.results[n - 1]
  if (s.world) depletion = cell.depletion_check ? roll(s) : undefined
  check(cell.depletion_check === Boolean(depletion), '§52.7 Only starred results require a second die')
  w.drawn = true
  w.drawnBy = side
  if (depletion === 1) {
    w.depleted = true
    w.secretTo = side
  }
  return cell.points
}

/** Commit at most one draw from a finite well for automatic issues. */
export function drawWell(s: Game, side: Side, at: string): number {
  const w = getWell(s, at)
  if (!s.world || !w || (w.kind !== 'village' && w.kind !== 'bir')) return 0
  if (w.depleted || w.poisoned) {
    if (!w.secretTo || w.secretTo === side) return 0
  } else if (w.drawn) return 0
  return takeWell(s, side, w)
}

/** Raiders follow their own weekly upkeep, but use the common well and dice. */
export function raiderWater(s: Game, u: Unit, kind: 'bir' | 'oasis'): boolean {
  const w = getWell(s, u.hex)
  if (!s.world && !w) return true
  check(w?.kind === kind, '§27.35 No usable water source')
  if (!s.world) {
    check(!w.poisoned && !w.depleted, '§27.35 No usable water source')
    return true
  }
  if (s.phase === 'movement' || s.phase === 'reaction') spend(u, 1)
  return kind === 'oasis' || takeWell(s, u.side, w) > 0
}

/** Resolve compulsory issues directly on the draft. Both players may have
 * sealed their choices by this point, so this is not an actor order. */
export function autoRations(s: Game, nearest: (s: Game, side: Side, at: string) => Backups) {
  if (!s.world || !s.logistics || !['stores', 'water', 'distribution'].includes(s.phase)) return
  const r = s.registers.rations, batch = distribution(s)
  const units = rosterValues(s.units).filter(regular)
  if (s.phase === 'stores') {
    const priority = (u: Unit) => guard(s, u) ? 0 : storesDue(s, u)
    for (const u of units.filter(fed).sort((a, b) => priority(a) - priority(b))) {
      if (r.units[u.id]?.stores) continue
      const backups = guard(s, u) ? nearest(s, u.side, u.hex) : undefined
      issueStores(s, u, undefined, backups, batch)
    }
    return
  }
  // A first-line delivery after the water segment can lift outstanding
  // restrictions, but cannot reverse an attrition loss already recorded.
  if (s.phase === 'distribution') {
    for (const u of units) {
      const a = r.units[u.id]
      if (a?.water === 'short') issueWater(s, u, true, { batch })
      if (a?.pastaMissing && (batch.unlimited(u) || availableStock(s, u, 'water', undefined, batch.stock)))
        pasta(s, u, a, { batch })
      if (u.kind === 'sgsu' && a && !a.sgsuFuel && hasStock(s, u, 'fuel', 1, undefined, batch.stock)) {
        draw(s, u, 'fuel', 1, undefined, batch.stock)
        a.sgsuFuel = true
      }
    }
    return
  }
  const wells = new Map<string, { side: Side, at: string, left: number }>()
  function fromWell(u: Unit, need: number) {
    const key = u.side + ':' + u.hex
    let pool = wells.get(key)
    if (!pool) {
      const w = getWell(s, u.hex)
      if (w?.kind !== 'bir' && w?.kind !== 'village') return false
      pool = { side: u.side, at: u.hex, left: drawWell(s, u.side, u.hex) }
      wells.set(key, pool)
    }
    if (pool.left < need) return false
    pool.left -= need
    return true
  }
  const idle = (u: Unit) => vehicle(s, u) && u.kind !== 'infantry' && !u.cp
  // Personnel and active vehicles draw before idle vehicles. Give priority
  // to the longest current drought without changing the match's unit order.
  const drought = (u: Unit) => r.units[u.id]?.stagesWithoutWater ?? 0
  units.sort((a, b) => drought(b) - drought(a))
  for (const u of units) {
    if (account(s, u).water !== null || idle(u)) continue
    issueWater(s, u, true, { fromWell, batch })
  }
  for (const u of units) {
    const a = account(s, u)
    if (!a.pastaMissing) continue
    if (batch.unlimited(u) || hasStock(s, u, 'water', 1, undefined, batch.stock)) pasta(s, u, a, { batch })
    else if (fromWell(u, 1)) pasta(s, u, a, { fromWell: true })
  }
  for (const u of units) {
    const a = account(s, u)
    if (a.water !== null) continue
    const kind = r.wells[u.hex]?.kind ?? (s.world && cells.get(u.hex)?.settlement)
    const need = waterDue(s, u)
    // A well issue can fill radiators. Leave finite carried stock unspent
    // until the vehicle actually uses CP, even if it has declared an intent.
    if ((kind === 'bir' || kind === 'village') && !batch.unlimited(u) &&
      !hasStock(s, u, 'water', need, undefined, batch.stock) && fromWell(u, need))
      issueWater(s, u, true, { fromWell: true, batch })
    else a.water = 'idle'
  }
  for (const { side, at, left } of wells.values()) {
    if (!left) continue
    const dump = Object.values(s.depots).find(d => d.side === side && d.hex === at && d.kind === 'dump' && !isLoose(s, d))
    if (dump) deposit(s, dump, 'water', Math.min(left, dumpRoom(s, dump, 'water')))
  }
}
const collection = z.strictObject({
  unit: id, roll: die.optional(), depletion: die.optional(),
  depot: id.optional(), truck: id.optional(), amount: positive.optional(),
  drink: z.array(id).max(2_000).optional(),
})

function wellAction(s: Game, u: Unit, cp: number) {
  check(regular(u) && !u.work && !u.reserve && !u.pinned, '§52.13 Unit unavailable')
  if (u.kind === 'truck') {
    check(firstLine(s, u) === (s.phase === 'movement'), '§53 Use the corresponding truck movement phase')
    chargeConvoy(s, u, cp)
  } else {
    check(s.phase === 'movement', '§53 Use land movement to draw with this unit')
    spend(u, cp)
  }
}

function collect(s: Game, side: Side, d: z.output<typeof collection>) {
  const u = unit(s, d.unit, side)
  const well = getWell(s, u.hex)
  const infinite = unlimited(s, u)
  check(well || infinite, '§52.1 No working water source at this hex')
  check(regular(u), '§27.35 Use recon.resupply for raiders')
  if (s.phase === 'movement' || s.phase === 'trucks') wellAction(s, u, 1)
  if (infinite) check(!d.roll && !d.depletion, '§52.13 Unlimited sources require no roll')
  let yieldAmount = infinite ? Infinity : takeWell(s, side, well!, d.roll, d.depletion)
  if (!yieldAmount) return
  const drink = d.drink ?? []
  check(!(d.depot && d.truck), '§52.13 Choose one storage destination per draw')
  check(d.depot || d.truck || drink.length, '§52.13 Specify a dump, truck or units to supply')
  check(!drink.length || s.phase === 'water', '§48 Distribute drinking water during the water segment')
  check(new Set(drink).size === drink.length, '§52.4 Duplicate drinking water recipient')
  for (const key of drink) {
    const v = unit(s, key, side)
    check(v.hex === u.hex, '§52.13 Unit must be at the source')
    const due = waterDue(s, v)
    if (s.world && yieldAmount < due) continue
    yieldAmount -= due
    check(yieldAmount >= 0, '§52.7 Draw exceeded')
    issueWater(s, v, false, { fromWell: true })
  }
  if (d.depot || d.truck) {
    const amount = s.world ? Math.min(yieldAmount, d.amount ?? Infinity) : d.amount ?? yieldAmount
    if (s.world && !amount) return
    check(Number.isFinite(amount) && amount > 0 && amount <= yieldAmount, '§52.7 Specify available water for storage')
    if (d.depot) {
      const dest = s.depots[d.depot]
      check(dest?.side === side && dest.kind === 'dump' && dest.hex === u.hex, '§52.13 Requires a friendly local dump')
      deposit(s, dest, 'water', amount)
    } else {
      const truck = unit(s, d.truck!, side)
      check(truck.kind === 'truck' && truck.hex === u.hex, '§52.45 Requires friendly trucks at the source')
      if (truck !== u && (s.phase === 'movement' || s.phase === 'trucks')) wellAction(s, truck, 2)
      collectWater(s, truck, amount)
    }
  } else check(!d.amount, '§52.13 An amount requires a storage destination')
}

const operate = z.strictObject({ unit: id, roll: die })
function alterWell(s: Game, u: Unit, roll: number, sweeten: boolean) {
  const w = getWell(s, u.hex)
  check(w?.kind === 'bir' || w?.kind === 'village', '§52.16 Only village wells and birs')
  if (sweeten) {
    check(!w.sweetener || w.sweetener === u.id, '§52.17 R-021 A different unit is sweetening this well')
    check(w.poisoned && (!w.secretTo || w.secretTo === u.side) && u.cp + 5 <= effectiveCPA(u),
      '§52.17 Requires a known poisoned source and five remaining CP')
    wellAction(s, u, 5)
    w.sweetener = u.id
    if (roll <= 3) {
      w.poisoned = false
      if (!w.depleted) w.secretTo = null
    }
  } else {
    const secret = w.poisoned && w.secretTo !== null && w.secretTo !== u.side
    // A rejected order must not disclose an enemy's secret poisoning.
    check((!w.poisoned || secret) && !w.failed, '§52.16 Well already poisoned or attempt failed this stage')
    wellAction(s, u, 1)
    if (roll === 1) {
      w.poisoned = true
      w.secretTo = secret ? null : u.side
    } else {
      w.failed = true
      w.failedBy = u.side
    }
  }
}

export const rations: RulePack = {
  initial: () => ({ rations: {
    units: {}, wells: {}, pipes: {}, owners: {}, broken: {}, projects: {},
    weatherApplied: false, waterClosed: false, attritionClosed: false,
  } }),
  orders: [
    order('rations.source', 'setup', 'both', '52.1, 52.3',
      z.strictObject({ hex, kind: z.enum(['bir', 'village', 'city', 'oasis', 'box']) }), (s, _, d) => {
        const wells = s.registers.rations.wells
        const mapped = mappedSource(s, d.hex)
        check(!wells[d.hex] && (!mapped || mapped === d.kind), '§52.1 Duplicate or conflicting water source')
        wells[d.hex] = { kind: d.kind, depleted: false, poisoned: false, failed: false, secretTo: null }
      }, enabled),
    order('rations.pipe', 'setup', 'both', '52.2', z.strictObject({ hex, from: hex }), (s, actor, d) => {
      const r = s.registers.rations
      check(!r.pipes[d.hex] && (distance(d.hex, d.from) ?? 1) === 1 && connected(s, actor, d.from), '§52.2 Register connected pipe hexes in order')
      r.pipes[d.hex] = d.from
      r.owners[d.hex] = actor
    }, enabled),
    order('rations.build', 'construction', 'both', '24.17, 52.24–25',
      z.strictObject({ unit: id, from: hex, source: id.optional(), enemyZoc: z.literal(false) }),
      (s, actor, d) => buildPipe(s, actor, unit(s, d.unit, actor), d.from, d.source), enabled),
    order('rations.cut', ['movement', 'airMission'], 'both', '52.25', z.strictObject({ hex }), (s, actor, d) => {
      check(s.registers.rations.pipes[d.hex] && !s.registers.rations.broken[d.hex], '§52.25 No intact pipeline')
      check(railAt(s, d.hex) !== 'built', '§52.25 Railroad water requires a rail hit or a raider')
      if (s.phase === 'movement') {
        check(rosterValues(s.units).some(u => u.side === actor && u.status === 'active' && u.hex === d.hex),
          '§52.25 Requires presence in the pipeline hex')
      }
      destroyPipeline(s, d.hex)
    }, (s, actor) => enabled(s) && (s.phase === 'airMission' || s.phasing === actor)),
    order('rations.stores', 'stores', 'both', '51.1, 51.2, 52.6',
      z.strictObject({ unit: id, ration: z.enum(['full', 'half', 'short']).default('full'), source: id.optional(), pastaSource: id.optional() }),
      (s, actor, d) => issueStores(s, unit(s, d.unit, actor), d), enabled),
    order('rations.pasta', ['stores', 'water', 'distribution'], 'both', '52.6',
      z.strictObject({ unit: id, source: id.optional() }), (s, actor, d) => {
        const u = unit(s, d.unit, actor)
        const a = account(s, u)
        check(a.pastaMissing && a.stores, '§52.6 No outstanding Pasta Point')
        pasta(s, u, a, { source: d.source })
      }, enabled),
    order('rations.water', 'water', 'both', '35.14, 52.4', z.strictObject({ unit: id, source: id.optional() }),
      (s, actor, d) => issueWater(s, unit(s, d.unit, actor), false, { source: d.source }), enabled),
    order('rations.draw', ['water', 'distribution', 'movement', 'trucks'], 'both', '6.3, 52.13–15, 52.7', collection,
      collect, (s, actor) => enabled(s) && (s.phase === 'water' || s.phase === 'distribution' || s.phasing === actor)),
    order('rations.poison', ['movement', 'trucks'], 'active', '52.16', operate,
      (s, actor, d) => alterWell(s, unit(s, d.unit, actor), d.roll, false), enabled),
    order('rations.sweeten', ['movement', 'trucks'], 'active', '52.17', operate,
      (s, actor, d) => alterWell(s, unit(s, d.unit, actor), d.roll, true), enabled),
  ],
  afterOrder(s) {
    if (!s.logistics) return
    // Settle CP uses outside movement and assault, including fire and well work.
    // A unit may also cross the Italian threshold or lose transport after issue.
    const accounts = s.registers.rations.units
    for (const key in accounts) {
      const a = accounts[key], u = s.units[key]
      if (!u || !regular(u)) continue
      if (a.water === 'idle' && u.cp > 0) issueWater(s, u, true)
      if (a.pastaMissing || a.water === 'short') limits(s, u, a)
    }
  },
  enter(s) {
    if (!s.logistics || s.phase !== 'organization') return
    const r = s.registers.rations
    if (r.weatherApplied) return
    r.weatherApplied = true
    for (const [at, well] of Object.entries(r.wells)) {
      if (weatherAt(s, at) === 'rain') {
        well.depleted = false
        if (!well.poisoned) well.secretTo = null
      }
    }
  },
  leave(s) {
    if (!s.logistics) return
    const r = s.registers.rations
    switch (s.phase) {
      case 'stores':
        distributeStores(s)
        break
      case 'water':
        distributeWater(s)
        r.waterClosed = true
        break
      case 'attrition':
        if (!r.attritionClosed) attrition(s)
        r.attritionClosed = true
        break
      case 'stageEnd':
        r.weatherApplied = r.waterClosed = r.attritionClosed = false
        for (const w of Object.values(r.wells)) {
          w.failed = false
          delete w.drawn
          delete w.drawnBy
          delete w.failedBy
          delete w.sweetener
        }
        for (const [key, a] of Object.entries(r.units)) {
          const u = s.units[key]
          if (!u || !regular(u)) {
            // Rebuilt counters do not inherit a former unit's ration penalty.
            if (u) u.rationLimited = u.noRest = false
            delete r.units[key]
            continue
          }
          if (a.water === 'idle' && u.cp > 0) issueWater(s, u, true)
          if (u.kind !== 'sgsu' || s.stage !== 3) a.water = null
          limits(s, u, a)
        }
        for (const side of ['cw', 'axis'] as const) {
          const p = r.projects[side]
          if (!p) continue
          const u = s.units[p.unit]
          if (!u || u.status !== 'active' || u.cp || u.pinned || u.airPinned || u.hex !== p.hex ||
              u.work !== 'construction') delete r.projects[side]
        }
        break
      case 'constructionComplete':
        for (const side of ['cw', 'axis'] as const) {
          const p = r.projects[side]
          if (!p) continue
          if (!p.railway) {
            r.pipes[p.hex] = p.from
            r.owners[p.hex] = side
          }
          delete r.broken[p.hex]
        }
        r.projects = {}
        break
      case 'turnEnd':
        for (const [key, a] of Object.entries(r.units)) {
          a.stores = a.water = null
          a.sgsuFuel = true
          a.pastaCap = false
          if (s.units[key]) limits(s, s.units[key], a)
        }
        break
    }
  },
}
