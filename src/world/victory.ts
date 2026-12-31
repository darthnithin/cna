/** Objective evidence is computed from a single board snapshot. No die rolls,
 * debits to the live game or input from either commander are involved. */
import { rosterValues } from '../rosters.ts'
import { copyGame } from '../copy.ts'
import coastalShips from '../../data/tables/axis-coastal-ships.json' with { type: 'json' }
import truckChart from '../../data/tables/truck-characteristics.json' with { type: 'json' }
import { index, isCampaign } from '../calendar.ts'
import brevity from '../../data/scenarios/operation-brevity.json' with { type: 'json' }
import { supplies, type Depot, type Game, type Side, type Stock, type Unit } from '../model.ts'
import { air, airDistance } from '../play/air.ts'
import { transport } from '../play/transport.ts'
import { check, RuleError } from '../rules.ts'
import { air as airRules, canLand, capacity, transferRange } from '../rules/air.ts'
import { seaDistance } from '../rules/fleet.ts'
import { effectiveLevel, isCommando } from '../rules/forces.ts'
import { weeklyRations } from '../rules/rations.ts'
import { portId, portInfo } from '../rules/shipping.ts'
import { accessibleDepots, ammoCapacity, availableStock, draw, fuelCost, isLoose } from '../rules/supply.ts'
import { attachedTrucks } from '../rules/transport.ts'
import { counterProfile } from '../setup/oa.ts'
import { factsSchema, type VictoryFacts } from '../victory.ts'
import { boardIndex, isCombat } from './board.ts'
import { cells, distance, isLand, place } from './map.ts'
import { pathfinder } from './paths.ts'

const alexandria = place('alexandria')
const cairo = place('cairo')
const deltaCities = [...alexandria, ...cairo]
const tobruk = place('tobruk')
const nofilia = place('nofilia')
const mapD = [...cells.values()].filter(c => c.sheet === 'D' && isLand(c.id)).map(c => c.id)
const majorCities = [...cells.values()].filter(c => c.settlement === 'major-city').map(c => c.id)
// R-187. The printed gazetteer omits many villages. All eligible single-hex
// settlements count, with separate occupation tests for the two Delta cities.
const egyptianSingleHexTowns = [...cells.values()].filter(c =>
  c.country === 'egypt' && (c.settlement === 'village' || c.settlement === 'major-city') &&
  !deltaCities.includes(c.id)).map(c => c.id)
const oneTurn = 3 * truckChart.rows.find(r => r.truck === 'medium')!.cpa.supplies

type Board = ReturnType<typeof boardIndex>
type Holding = (hex: string, side: Side, units: Unit[]) => boolean

function strength(s: Game, u: Unit) {
  return u.toe + (s.registers.forces.guns[u.id]?.quantity ?? 0)
}

/** Ignore markers, empty counters and the concealed supply counters of R-119.
 * Attached troops are counted in their own right, never a second time via HQ. */
function holders(s: Game, board: Board, hex: string) {
  return board.occupied(hex).filter(u => isCombat(s, u) && strength(s, u) > 0)
}

function objectives(s: Game, board: Board, qualifies: Holding) {
  const shape = factsSchema(s.scenario).shape
  if (!('control' in shape)) throw new Error('This scenario has no geographic control table')
  const control: Record<string, Side | null> = {}
  for (const name of Object.keys(shape.control.shape)) {
    const id = name === 'agadabia' ? 'agedabia' : name.replace(/[A-Z]/g, c => '-' + c.toLowerCase())
    const hexes = name === 'halfayaPass' && s.scenario === 'graziani' ? ['C3922'] : place(id)
    if (!hexes.length) throw new Error('Missing victory objective on the map: ' + name)
    const held = hexes.map(hex => {
      const group = holders(s, board, hex)
      const side = group[0]?.side
      return side && group.every(u => u.side === side) && qualifies(hex, side, group) ? side : null
    })
    // §60.81 names any hex. §62.8 requires the entire pass.
    control[name] = s.scenario === 'graziani' && (name === 'alexandria' || name === 'cairo')
      ? held.includes('axis') ? 'axis' : null
      : held.every(x => x === held[0]) ? held[0] : null
  }
  return control
}

function graziani(s: Game, board: Board) {
  const axis = pathfinder(s, 'axis'), cw = pathfinder(s, 'cw')
  let toD: Map<string, number> | undefined
  let toTobruk: Map<string, number> | undefined
  let toDelta: Map<string, number> | undefined
  const control = objectives(s, board, (hex, side) => {
    if (side === 'cw') return (toDelta ??= cw.toAny(deltaCities, Infinity)).has(hex)
    if (deltaCities.includes(hex)) return (toD ??= axis.toAny(mapD, Infinity)).has(hex)
    return (toTobruk ??= axis.toAny(tobruk, Infinity)).has(hex)
  })
  return { control }
}

// A major city is a natural dump under §54.11. A box, bluff or loose cache
// cannot shorten a trace. Under §32 only ordinary supply counters serve.
function dumps(s: Game, board: Board, side: Side) {
  const result = new Set<string>()
  for (const d of Object.values(s.depots)) {
    if (d.side !== side || !isLand(d.hex)) continue
    if (s.logistics ? d.kind === 'dump' && !isLoose(s, d) :
      d.kind === 'regular' && d.stock.ammo + d.stock.fuel > 0) result.add(d.hex)
  }
  if (s.logistics) for (const hex of majorCities) {
    if (board.controlled(hex, side)) result.add(hex)
  }
  return result
}

function italian(s: Game, board: Board) {
  // R-185 and R-186 use Nofilia for the off-map connection to Tripoli.
  const axis = pathfinder(s, 'axis'), cw = pathfinder(s, 'cw')
  const home = { axis: axis.toAny(nofilia, Infinity), cw: cw.toAny(cairo, Infinity) }
  const viaDump = (side: Side) => [...dumps(s, board, side)].filter(hex => home[side].has(hex))
  const reach = s.logistics ? {
    axis: axis.toAny(viaDump('axis'), oneTurn), cw: cw.toAny(viaDump('cw'), oneTurn),
  } : home
  function eligible(u: Unit) {
    const p = counterProfile(s, u)
    return (u.side === 'cw' || u.italian) && (!p || !p.parenthesized && (p.attack > 0 || p.defense > 0))
  }
  const control = objectives(s, board, (hex, side, units) => reach[side].has(hex) && units.some(eligible))
  const axisHasSupply = rosterValues(s.units).some(u => u.side === 'axis' && home.axis.has(u.hex) &&
    eligible(u) && holders(s, board, u.hex).includes(u))
  return { control, axisHasSupply }
}

function race(s: Game, board: Board) {
  const control = objectives(s, board, () => true)
  const egyptianTowns = { axis: 0, cw: 0 }
  for (const side of ['axis', 'cw'] as const) {
    const held = (hex: string) => {
      const units = holders(s, board, hex)
      return units.length > 0 && units.every(u => u.side === side)
    }
    egyptianTowns[side] = egyptianSingleHexTowns.filter(held).length
      + Number(alexandria.some(held)) + Number(cairo.every(held))
  }
  return { control, egyptianTowns }
}

function lastChance(s: Game, board: Board): VictoryFacts<'last-chance'> {
  const axisBrigadeInAlexandria = alexandria.some(hex => board.occupied(hex, 'axis').some(u =>
    isCombat(s, u) && ['brigade', 'division'].includes(effectiveLevel(s, u))))
  let axisToeOnE = 0, cwToeOnD = 0, cwSpecialToeOnD = 0
  for (const u of rosterValues(s.units)) {
    // §22.63–64 recovery crews have no TOE of their own. Tank points in
    // their custody are replacement lots, not assigned unit strength.
    if (u.status !== 'active' || ['truck', 'sgsu', 'raider', 'recovery'].includes(u.kind) || !isLand(u.hex)) continue
    const sheet = cells.get(u.hex)!.sheet
    if (u.side === 'axis' && sheet === 'E') axisToeOnE += strength(s, u)
    if (u.side === 'cw' && sheet === 'D') {
      cwToeOnD += strength(s, u)
      if (isCommando(s, u) || u.id === 'unit:cw:a' || u.id === 'unit:cw:sas') cwSpecialToeOnD += strength(s, u)
    }
  }
  return { axisBrigadeInAlexandria, axisToeOnE, cwToeOnD, cwSpecialToeOnD }
}

// §§62.8, 63.92, 64.73. Long Retreat tests the whole occupying force.
// A shared depot or first-line load may cover several claims only once.
function stocked(s: Game, group: Unit[]) {
  if (!s.logistics) return group.every(u => accessibleDepots(s, u).some(d =>
    d.kind === 'regular' && d.stock.ammo + d.stock.fuel > 0))
  const tasks: { unit: Unit, need: Stock }[] = []
  const month = s.scenario === 'crusader', retreat = s.scenario === 'long-retreat'
  for (const u of group) {
    const ration = weeklyRations(s, u)
    tasks.push({ unit: u, need: {
      stores: ration.stores * (month ? 4 : 1), water: retreat ? 0 : ration.water * (month ? 4 : 1),
      ammo: ammoCapacity(s, u) * (retreat ? 2 : 3), fuel: month ? 0 : fuelCost(s, u, 20),
    } })
    if (!month) for (const truck of attachedTrucks(s, u)) {
      const water = retreat ? 0 : weeklyRations(s, truck).water
      tasks.push({ unit: truck, need: { stores: 0, ammo: 0, water, fuel: fuelCost(s, truck, 20) } })
    }
  }
  const ledger = tasks.length > 1 ? copyGame(s) : s
  for (const { unit, need } of tasks) for (const resource of supplies) {
    const u = ledger.units[unit.id]
    if (need[resource] > availableStock(ledger, u, resource)) return false
    if (ledger !== s) draw(ledger, u, resource, need[resource])
  }
  return true
}

function points(s: Game, board: Board) {
  const control = objectives(s, board, (_, side, group) => {
    if (s.scenario === 'long-retreat') return side === 'axis' && stocked(s, group)
    if (s.scenario === 'crusader' && !s.logistics) return stocked(s, group)
    return group.some(u => stocked(s, [u]))
  })
  if (!isCampaign(s)) return { control }
  const unusedReplacements = { axis: 0, cw: 0 }
  for (const pool of Object.values(s.registers.forces.pools)) {
    if (pool.kind === 'truck' || pool.side === 'cw' && pool.kind === 'infantry') continue
    unusedReplacements[pool.side] += pool.remaining
  }
  return { control, unusedReplacements, withdrawals: structuredClone(s.registers.forces.withdrawals) }
}

export function finalFacts(s: Game): unknown {
  const board = boardIndex(s)
  switch (s.scenario) {
    case 'brevity': return { objectives: brevity.victory.control.hexes.filter(h => s.world!.control[h] === 'cw').length }
    case 'graziani': return graziani(s, board)
    case 'italian': return italian(s, board)
    case 'tobruk': return race(s, board)
    case 'last-chance': return lastChance(s, board)
    default: return points(s, board)
  }
}

declare module '../model.ts' {
  interface World { cityOccupationBroken?: number }
}

function occupyBoth(s: Game, board: Board) {
  return deltaCities.every(hex => {
    const units = holders(s, board, hex)
    return units.length > 0 && units.every(u => u.side === 'axis')
  })
}

/** Observe after setup, each action and any automatic movement. Losing one
 * hex and recapturing it during the same turn breaks the §64.71 condition. */
export function noteCampaignOccupation(s: Game): void {
  if (!s.world || !isCampaign(s) || s.world.cityOccupationBroken === s.turn) return
  if (!occupyBoth(s, boardIndex(s))) s.world.cityOccupationBroken = s.turn
}

// §§32.35, 56.3. The second leg has no time limit. A coastal ship may
// reposition before loading and take several stages to reach the port.
function seaHeads(s: Game, board: Board) {
  const boats = Object.values(s.registers.fleet.boats)
  if (!boats.length) return []
  const ports = portId.options.map(key => portInfo(s, key))
    .filter(p => p.side === 'axis' && p.efficiency > 0 && !board.controlled(p.hex, 'cw') &&
      !board.occupied(p.hex, 'cw').length)
  const bases = ports.filter(p => {
    if (p.hex !== 'Tripoli' && !tobruk.includes(p.hex)) return false
    const lift = boats.filter(b => Number.isFinite(seaDistance(b.hex, p.hex)))
      .reduce((n, b) => n + coastalShips.rows.find(r => r.counter === b.id)!.capacity_tons, 0)
    return lift >= (s.logistics ? 1 : 2000)
  })
  return ports.filter(p => isLand(p.hex) && bases.some(b => Number.isFinite(seaDistance(b.hex, p.hex))))
    .map(p => p.hex)
}

// A trial uses exactly the same landing, ranges, weather, cargo and HQ
// checks as the corresponding command. Never commit a shipment or dice.
function possible(s: Game, attempt: (draft: Game) => void) {
  const trial = copyGame(s)
  trial.confirmed = []
  try {
    attempt(trial)
    return true
  } catch (e) {
    if (e instanceof RuleError) return false
    throw e
  }
}

function lift(s: Game, from: Depot, to: string) {
  const move = transport.plays.find(p => p.name === 'transport.airlift')!
  if (!s.air) return !s.logistics && possible(s, draft => {
    draft.phase = 'reorganization'
    move.run(draft, 'axis', { depot: from.id, to })
  })
  const assign = air.plays.find(p => p.name === 'air.assign')!
  const fields = s.registers.air.bases
  const destinations = Object.values(fields).filter(b => b.side === 'axis' && b.hex === to)
  const length = airDistance(s, from.hex, to)
  const all = rosterValues(s.registers.air.planes)
  const carriers = all.filter(p => p.side === 'axis' && fields[p.base]?.hex === from.hex &&
    p.damage === null && p.fueled && p.refitted && !p.flight && !p.flown && !p.temporary &&
    p.available <= index(s) + 1 && s.registers.air.squadrons[p.squadron]?.role === 'support' &&
    ((p.capabilities.includes('transport') && transferRange(p) >= length) ||
      (s.logistics && p.capabilities.includes('drop') && p.range >= length)))
  let id = 'campaign-lift'
  while (all.some(p => p.flight?.id === id)) id += '-'
  if (!s.logistics) {
    const needed = from.stock.ammo <= 8 && from.stock.fuel <= 20 ? 30 : 60
    if (carriers.length < needed) return false
    return destinations.some(dest => {
      // A landing slot is per squadron, not per aircraft. Prefer squadrons
      // already allocated a slot, then the largest ready contingents.
      const groups = new Map<string, string[]>()
      for (const p of carriers) {
        if ((p.kind === 'boat') !== ['basin', 'alighting'].includes(dest.kind)) continue
        const q = s.registers.air.squadrons[p.squadron]
        if (q.lostOn !== null) continue
        const ids = groups.get(q.id) ?? []
        if (ids.length < (q.nation === 'italian' ? 9 : 12)) ids.push(p.id)
        groups.set(q.id, ids)
      }
      const planes = [...groups].sort(([a, x], [b, y]) =>
        Number(dest.landings.includes(b)) - Number(dest.landings.includes(a)) || y.length - x.length
      ).flatMap(([, ids]) => ids).slice(0, needed)
      if (new Set([...dest.landings, ...planes.map(id => s.registers.air.planes[id].squadron)]).size > capacity(s, dest)) return false
      return planes.length === needed && possible(s, draft => {
        draft.phase = 'airAssignment'
        assign.run(draft, 'axis', { id, planes, mission: 'transport', destination: dest.id, oneWay: true })
        draft.phase = 'airDeployment'
        airRules.enter!(draft)
        draft.phase = 'airMission'
        move.run(draft, 'axis', { depot: from.id, to, flight: id })
      })
    })
  }
  const dump = Object.values(s.depots).find(d => d.hex === to && d.side === 'axis' && d.kind === 'dump')
  if (!dump) return false
  for (const p of carriers) for (const resource of supplies) {
    const weight = { fuel: 1 / 8, ammo: 4, stores: 1, water: 1 / 6 }[resource]
    if (p.transportTons < weight || !from.stock[resource]) continue
    const cargo = { source: from.id, destination: dump.id, resource, amount: 1 }
    const tryFlight = (orders: object) => possible(s, draft => {
      draft.phase = 'airAssignment'
      draft.registers.air.freight = structuredClone(draft.depots)
      assign.run(draft, 'axis', { id, planes: [p.id], cargo, ...orders })
      const carrier = draft.registers.air.planes[p.id]
      const landing = carrier.flight!.destination
      if (landing) check(canLand(draft, carrier, draft.registers.air.bases[landing]), '§42.33 No free landing capacity')
    })
    if (destinations.some(b => tryFlight({ mission: 'transport', destination: b.id, oneWay: true }))) return true
    if ((resource === 'stores' || resource === 'ammo') && p.capabilities.includes('drop') &&
      tryFlight({ mission: 'drop', target: to })) return true
  }
  return false
}

export function campaignFacts(s: Game): { heldCities: boolean, axisTrace?: boolean } {
  const board = boardIndex(s)
  const contest = s.world?.cityOccupationBroken !== s.turn && occupyBoth(s, board)
  if (!contest && s.turn < 35) return { heldCities: false }
  const finder = pathfinder(s, 'axis')
  const depots = dumps(s, board, 'axis')
  const sources = [...nofilia, ...tobruk.filter(hex => board.controlled(hex, 'axis'))]
  if (!depots.size) return s.turn < 35 ? { heldCities: false } : { heldCities: false, axisTrace: false }
  // Usually the nearest garrison sits on an open route to its own base.
  // A successful short search proves §64.72. A miss falls through to the
  // full search, including depots much farther than 60 CP from their base.
  if (!contest) {
    const range = (hex: string) => Math.min(...sources.map(h => distance(h, hex)))
    const garrison = [...depots].filter(h => holders(s, board, h).some(u => u.side === 'axis'))
      .sort((a, b) => range(a) - range(b))[0]
    if (garrison && finder.nearest(garrison, sources, 60)) return { heldCities: false, axisTrace: true }
  }
  const origins = [...sources, ...seaHeads(s, board)]
  const home = finder.toAny(origins, Infinity)
  const linked = [...depots].filter(hex => home.has(hex))
  if (linked.length < depots.size && (!s.logistics || s.air)) {
    const bases = Object.values(s.depots).filter(d => d.side === 'axis' &&
      (d.hex === 'Tripoli' || tobruk.includes(d.hex)) && d.kind === (s.logistics ? 'dump' : 'regular'))
    for (const hex of depots) {
      if (!home.has(hex) && bases.some(base => lift(s, base, hex))) linked.push(hex)
    }
  }
  const nearest = finder.toAny(linked, contest ? 90 : 60)
  const heldCities = contest && deltaCities.every(hex => nearest.has(hex))
  if (s.turn < 35) return { heldCities }
  const axisTrace = rosterValues(s.units).some(u => u.side === 'axis' && (nearest.get(u.hex) ?? Infinity) <= 60 &&
    holders(s, board, u.hex).includes(u))
  return { heldCities, axisTrace }
}
