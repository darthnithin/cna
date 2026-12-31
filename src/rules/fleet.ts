import { rosterValues } from '../rosters.ts'
import { z } from 'zod'
import boats from '../../data/tables/axis-coastal-ships.json' with { type: 'json' }
import chariot from '../../data/tables/chariot-raid.json' with { type: 'json' }
import schedule from '../../data/tables/cw-fleet-schedule.json' with { type: 'json' }
import { catalog, index, isCampaign } from '../calendar.ts'
import { supplies, type Depot, type Game, type Supply, type Unit } from '../model.ts'
import { check, count, die, hex, id, order, positive, unit, type RulePack } from '../rules.ts'
import { counterBlocks } from '../setup/oa.ts'
import { lose, spend } from '../units.ts'
import { isCombat, occupied, recordOccupation, stackLimit, stackLoad } from '../world/board.ts'
import { adjacent, cell, cells, edge, isLand, neighbors } from '../world/map.ts'
import { bombardment } from './aircombat.ts'
import { barrageGuns, fireBarrage, firingAtLand } from './combat.ts'
import { canDepart, formation, isCommando, stacking } from './forces.ts'
import { distance } from './movement.ts'
import { recordLanding } from './recon.ts'
import { portId, portInfo, usePort, type PortId } from './shipping.ts'
import { checkStack, deposit, drawAt } from './supply.ts'
import { attachedTrucks, carryBySea, shipSupply } from './transport.ts'

// Cross-checked against the printed counters on sheets 3, 5 and 6.
const roster = Object.fromEntries(schedule.rows.map(row => [
  row.ship.split('-').map(word => word[0].toUpperCase() + word.slice(1)).join(' '), row,
]))
const names = Object.keys(roster)
const arriving = (turn: number, stage: number) => names.filter(n =>
  roster[n].arrival.turn === turn && roster[n].arrival.stage === stage)
export const chariotDice = (n: number) =>
  chariot.rows.find(row => n >= row.die.from && n <= row.die.to)!.damage_dice

const alex = 'E3613'
const malta = (s: Game) => s.world ? 'M0805' : 'Valletta'
const boatIds = ['A', 'B', 'C', 'D'] as const
const boatId = z.enum(boatIds)
type BoatId = typeof boatIds[number]
const port = z.lazy(() => portId)
export const shoreBatteries = z.array(z.lazy(() => barrageGuns.extend({ source: id.optional() }))).max(200).default([])
type Battery = z.output<typeof shoreBatteries>[number]
const d66 = z.int().min(11).max(66).refine(n => n % 10 > 0 && n % 10 <= 6, 'Two d6 read sequentially')
const weight: Record<Supply, number> = { ammo: 4, stores: 1, fuel: 1 / 8, water: 1 / 6 }
const offMap = ['Tripolitania', 'Tripoli', 'Gabes', 'Tunis']

// The northern edge at B6114 clips the seaward side of the headland.
// Count the two missing water cells but never allow an order to stop there.
function coastalLanes() {
  const links = new Map<string, string[]>()
  for (const c of cells.values()) {
    if (c.sheet !== 'M' && (c.coastal || c.terrain === 'sea')) links.set(c.id, [])
  }
  for (const [h, arcs] of links) for (const n of neighbors(h)) if (links.has(n)) arcs.push(n)
  const passage = ['B6113', 'outer-west', 'outer-east', 'B6115']
  for (let i = 1; i < passage.length; i++) {
    const a = passage[i - 1], b = passage[i]
    if (!links.has(b)) links.set(b, [])
    links.get(a)!.push(b)
    links.get(b)!.push(a)
  }
  return links
}
const lanes = coastalLanes()
function seaCosts(origins: string[]) {
  const queue = [...origins]
  const cost = new Map(origins.map(h => [h, 0]))
  for (const h of queue) {
    for (const n of lanes.get(h) ?? []) {
      if (cost.has(n)) continue
      cost.set(n, cost.get(h)! + 1)
      // A route never sails through another harbor as an intermediate step.
      if (!cells.get(n)?.port) queue.push(n)
    }
  }
  return cost
}
const fromAlexandria = seaCosts([alex, 'E3714'])

export function fleetRange(h: string): number {
  return cells.has(h) ? (fromAlexandria.get(h) ?? Infinity) : Infinity
}

export function seaRoute(from: string, to: string) {
  const a = offMap.indexOf(from) + 1, b = offMap.indexOf(to) + 1
  const boxes = Math.abs(a - b)
  if (a && b) return { boxes, seaHexes: 0 }
  const start = a ? 'A2802' : from, end = b ? 'A2802' : to
  if (!Number.isFinite(fleetRange(start)) || !Number.isFinite(fleetRange(end))) return { boxes, seaHexes: Infinity }
  const path = seaCosts([start]).get(end) ?? Infinity
  return { boxes, seaHexes: path + Number(!!(a || b)) }
}

/** §56.31 Movement cost alone. Each load or unload costs an additional five. */
export function seaDistance(from: string, to: string): number {
  const leg = seaRoute(from, to)
  return leg.boxes * 12.5 + leg.seaHexes
}

interface Ship {
  name: string
  hex: string
  station: 'alexandria' | 'valletta' | 'coast' | 'sea'
  guns: number
  aa: number
  grounded: boolean
  repair: number
  consecutive: number
  rest: number
  alexDue: number
  assigned: boolean
  fired: boolean
  deployed: boolean
  crossing: boolean
  passenger: string | null
  landingParty: string | null
}
interface Boat {
  id: BoatId
  port: PortId | null
  hex: string
  cp: number
  cargo: { type: Supply, amount: number } | null
  shipment: string | null
}
interface FleetState {
  ships: Record<string, Ship>
  boats: Partial<Record<BoatId, Boat>>
  aboard: Record<string, Depot>
  origins: Record<string, string>
  ready: Record<string, number>
  barrageCp: Record<string, number>
  transports: PortId[]
  supplyRun: { from: PortId, to: PortId } | null
  received: Partial<Record<PortId, number>>
  chariot: number | 'spent' | null
  attempts: number | null
  plotted: boolean
  damage: number
  shore: Record<string, { points: number, roll: number | null, guns: Battery[] }>
  salvo: Record<string, number>
  sanGiorgioFired: boolean
  sanGiorgioTarget: 'land' | 'ship' | null
  shoreGuns: string[]
  landGuns: string[]
}

declare module '../model.ts' {
  interface Registers { fleet: FleetState }
}

function commission(s: Game, list: string[], valletta: string[] = []) {
  const f = s.registers.fleet
  for (const name of list) {
    const { gun_rating: guns, aa_rating: aa } = roster[name]
    const inMalta = valletta.includes(name)
    f.ships[name] = {
      name, guns, aa, station: inMalta ? 'valletta' : 'alexandria', hex: inMalta ? malta(s) : alex,
      grounded: false, repair: 0, consecutive: 0, rest: 0, alexDue: 0,
      assigned: false, fired: false, deployed: false, crossing: false, passenger: null, landingParty: null,
    }
  }
}

function afloat(s: Game, key: string): Ship {
  const v = s.registers.fleet.ships[key]
  check(Object.hasOwn(s.registers.fleet.ships, key) && v.guns > 0, '§30.36 Warship missing or sunk')
  return v
}

function rate(v: Ship, value: number) {
  const { gun_rating: guns, aa_rating: aa } = roster[v.name]
  v.guns = Math.max(0, value)
  v.aa = v.guns * aa / guns
  // A vessel already below half has to get *above* half before sailing again.
  if (2 * v.guns !== guns) v.grounded = 2 * v.guns < guns
}

export function sanGiorgioReady(s: Game) {
  const t = portInfo(s, 'tobruk')
  return t.side === 'axis' && t.sanGiorgio && (!s.world || !!occupied(s, t.hex, 'axis').length)
}

function sanGiorgio(s: Game) {
  check(sanGiorgioReady(s), '§§30.17, 55.25 San Giorgio needs an Axis garrison at Tobruk')
  return portInfo(s, 'tobruk').hex
}

function seaFace(from: string, to: string) {
  return adjacent(from, to) && (cell(to).terrain === 'sea' ||
    edge(from, to).features.some(x => x === 'coast' || x === 'sea'))
}

// §30.35 is applied to each weapon. A mixed 75/105 mm battery's average
// vulnerability can be below six even though the 105s may attack ships.
function remainingGuns(s: Game, u: Unit) {
  const lots = counterBlocks(s, u).filter(g => g.barrage > 0 && (u.cpa === 0 || g.vulnerability >= 6))
  for (const attack of Object.values(s.registers.fleet.shore)) {
    const fired = attack.guns.find(g => g.unit === u.id)
    for (const spent of fired?.models ?? []) {
      const lot = lots.find(g => g.model === spent.model)
      if (lot) lot.points -= spent.toe
    }
  }
  return lots.filter(g => g.points > 0).sort((a, b) => b.barrage - a.barrage)
}

function shoreRaw(s: Game, u: Unit, gun: Battery) {
  if (!s.registers.oa?.[u.id]) {
    const p = s.registers.combat.profiles[u.id]
    check(!gun.models && p?.barrage > 0 && (u.cpa === 0 || p.vulnerability >= 6),
      '§30.35 No eligible guns in this battery')
    return p.barrage * gun.toe
  }
  const lots = remainingGuns(s, u)
  if (!gun.models) {
    let left = gun.toe
    gun.models = []
    for (const g of lots) {
      const toe = Math.min(left, g.points)
      if (toe) gun.models.push({ model: g.model, toe })
      left -= toe
    }
  }
  check(gun.models.reduce((sum, part) => sum + part.toe, 0) === gun.toe,
    '§30.35 Insufficient eligible shore guns for this salvo')
  let raw = 0
  for (const part of gun.models) {
    const g = lots.find(g => g.model === part.model)
    check(g && g.points >= part.toe, '§30.35 Ineligible or committed gun model')
    raw += g.barrage * part.toe
    g.points -= part.toe
  }
  return raw
}

/** A positioned battery must have a target before the Axis needs a decision. */
export function hasShoreTarget(s: Game) {
  const f = s.registers.fleet, c = s.registers.combat
  const targets = Object.values(f.ships).filter(v => v.guns && !v.crossing && !f.shore[v.name])
  if (!targets.length) return false
  if (!f.sanGiorgioFired && f.sanGiorgioTarget !== 'land' && sanGiorgioReady(s)) {
    const port = portInfo(s, 'tobruk').hex
    if (targets.some(v => v.hex === port || seaFace(port, v.hex))) return true
  }
  for (const id of Object.keys(c.positions)) {
    const u = s.units[id], p = c.profiles[id]
    if (u?.side !== 'axis' || u.status !== 'active' || u.pinned || u.airPinned || u.reserve || u.cohesion <= -26 ||
      !p?.barrage || !targets.some(v => v.hex === u.hex) || f.landGuns.includes(id) || firingAtLand(s, id) ||
      (f.salvo[id] ?? 0) >= u.toe || (f.salvo[id] && c.positions[id] === 'back')) continue
    if (s.registers.oa?.[id] ? remainingGuns(s, u).length : u.cpa === 0 || p.vulnerability >= 6) return true
  }
  return false
}

function fireSanGiorgio(s: Game, target: 'land' | 'ship', location: string, adjacent: boolean) {
  const from = sanGiorgio(s)
  const f = s.registers.fleet
  check(!f.sanGiorgioFired && (!f.sanGiorgioTarget || target === f.sanGiorgioTarget),
    '§§30.17, 30.35 San Giorgio already committed')
  check(adjacent ? (distance(from, location) ?? 1) === 1 : target === 'ship' && location === from,
    '§30.17 San Giorgio requires an adjacent land target or a ship in Tobruk or across a sea hexside')
  if (s.world && target === 'ship' && adjacent)
    check(seaFace(from, location),
      '§30.17 San Giorgio cannot shoot through a land hexside at a ship')
  f.sanGiorgioFired = true
  f.sanGiorgioTarget = target
  return 2
}

export function shipAA(s: Game, shipId: string): number {
  if (shipId === 'San Giorgio') {
    sanGiorgio(s)
    return 6
  }
  return afloat(s, shipId).aa
}

export function damageShip(s: Game, shipId: string, damage: number, atHex?: string): void {
  const v = afloat(s, shipId)
  check(!v.crossing && (atHex === undefined || v.hex === atHex), '§30.32 Ship not at the target')
  check(Number.isSafeInteger(damage) && damage >= 0, '§30.34 Invalid damage')
  rate(v, v.guns - damage)
  if (!v.guns) {
    if (v.passenger) {
      const u = s.units[v.passenger]
      if (u.status === 'active') lose(u, u.toe) // §30.36 addendum
    }
    v.passenger = v.landingParty = null
    v.assigned = v.deployed = v.fired = false
    v.rest = v.consecutive = v.alexDue = v.repair = 0
  }
  const f = s.registers.fleet
  if (f.damage) f.damage = Math.min(f.damage, inHarbor(f))
}

function inHarbor(f: FleetState): number {
  return Object.values(f.ships).reduce((n, v) => n + (v.station === 'alexandria' && !v.crossing ? v.guns : 0), 0)
}

/** Pure query shared with the combat target list. */
export function canBombard(s: Game, shipId: string, targetHex: string): boolean {
  if (!isLand(targetHex)) return false
  const f = s.registers.fleet
  if (shipId === 'San Giorgio') return !f.sanGiorgioFired && f.sanGiorgioTarget !== 'ship' &&
    adjacent(portInfo(s, 'tobruk').hex, targetHex) && sanGiorgioReady(s)
  const v = f.ships[shipId]
  return Object.hasOwn(f.ships, shipId) && v.guns > 0 && !v.fired && !v.crossing &&
    (v.station === 'coast' || v.station === 'alexandria') &&
    (v.hex === targetHex || (adjacent(v.hex, targetHex) && roster[v.name].gun_rating >= 4))
}

export function navalBarrage(s: Game, shipId: string, targetHex: string, adjacent: boolean): number {
  if (s.world) check(canBombard(s, shipId, targetHex), '§30.2 Warship cannot reach that land target')
  if (shipId === 'San Giorgio') return fireSanGiorgio(s, 'land', targetHex, adjacent)
  const v = afloat(s, shipId)
  check(!v.fired && !v.crossing && (v.station === 'coast' || v.station === 'alexandria'),
    '§§30.21–25 Ship must be on the coast and may fire only once per stage')
  const extended = v.hex !== targetHex
  check(!extended || (adjacent && (distance(v.hex, targetHex) ?? 1) === 1 && roster[v.name].gun_rating >= 4),
    '§30.21 Only a battleship or heavy cruiser can bombard an adjacent hex')
  v.fired = true
  return extended ? v.guns / 2 : v.guns
}

export function firingAtShips(s: Game, unitId: string): boolean {
  return s.registers.fleet.shoreGuns.includes(unitId)
}

export function noteBarrage(s: Game, u: Unit, cp: number): void {
  if (u.side !== 'cw') return
  const charges = s.registers.fleet.barrageCp
  charges[u.id] = (charges[u.id] ?? 0) + cp
}

function atAlexandria(location: string) {
  return location === alex || location === 'E3714' || location === 'Alexandria'
}

function mayLand(s: Game, h: string, passengers: Unit[]) {
  if (!s.world) return true
  if (!isLand(h)) return false
  const local = occupied(s, h)
  if (local.some(u => u.side === 'axis')) return false
  const load = stackLoad(s, h, [...local, ...passengers])
  // R-189 permits a forced setup excess to shrink, never to refill.
  return load.points <= Math.max(stackLimit(h), stackLoad(s, h, local, 'cw').points) &&
    (cell(h).terrain === 'city' || load.companies <= 5)
}

function returnToPort(v: Ship) {
  v.hex = alex
  v.station = 'alexandria'
  v.landingParty = null
}

export function layforcePassage(s: Game, u: Unit) {
  const v = Object.values(s.registers.fleet.ships).find(v =>
    v.guns && v.hex === u.hex && v.landingParty === u.id && v.station === 'coast')
  check(v && isCommando(s, u) === 'layforce', '§27.77 The landing ship must still be present')
  const destination = [alex, 'E3714'].find(h => mayLand(s, h, [u]))
  check(destination, '§9.31 No landing space at Alexandria')
  return { v, destination }
}

export function recoverLayforce(s: Game, u: Unit): void {
  const { v, destination } = layforcePassage(s, u)
  returnToPort(v)
  u.hex = destination
  s.registers.fleet.ready[u.id] = 0
}

const assignment = z.discriminatedUnion('to', [
  z.strictObject({ ship: id, to: z.enum(['alexandria', 'valletta']) }),
  z.strictObject({
    ship: id, to: z.enum(['sea', 'coast']), hex, range: positive.max(100),
    passenger: id.optional(), terrainCp: z.number().min(0).max(100).optional(), liftRange: positive.max(100).optional(),
  }),
])

function assign(s: Game, d: z.output<typeof assignment>) {
  const f = s.registers.fleet
  const v = afloat(s, d.ship)
  check(!v.assigned && !v.passenger, '§30.15 Ship already assigned or still disembarking')
  v.assigned = true
  const abroad = v.station === 'coast' || v.station === 'sea'
  if (d.to === v.station && !abroad) return
  check(s.turn > 1 && (!(s.scenario === 'tobruk' || s.scenario === 'fox') || s.turn >= 27),
    '§§60.45, 61.37 Opening fleet movement lock')
  if (!abroad) {
    check(!v.alexDue && !v.grounded, '§§30.25, 30.36 Alexandria service or repair due')
    check(!v.rest || !('hex' in d), '§§30.16, 30.18 Recover in port before sailing on another mission')
  } else if (d.to === 'alexandria') {
    returnToPort(v)
    return
  }
  if (!('hex' in d)) {
    check(!abroad && d.to !== v.station, '§30.18 Transfer only between Alexandria and Valletta')
    if (d.to === 'valletta')
      check(Object.values(f.ships).filter(x => x.guns && x.station === 'valletta').length < 5,
        '§30.18 Move outgoing ships before exceeding the five-ship limit at Valletta')
    v.station = d.to
    v.crossing = true
    v.hex = 'Passage'
    v.repair = 0
    return
  }
  check(v.station !== 'valletta' && !v.grounded && !v.alexDue && v.consecutive < 3,
    '§§30.16–18, 30.25, 30.36 Return to Alexandria before this sortie')
  check(/^(B\d\d(29|3[0-3])|[CDE]\d\d(0[1-9]|[12]\d|3[0-4]))$/.test(d.hex) && !atAlexandria(d.hex)
    && d.range >= Math.min(distance(alex, d.hex)!, distance('E3714', d.hex)!),
    '§30.15 Use a sea or coastal map hex within 100 sea hexes of Alexandria, no farther west than Bxx29')
  if (s.world) check(d.range === fleetRange(d.hex) && (d.to === 'coast') === cell(d.hex).coastal,
    '§30.15 Invalid Mediterranean deployment or range')
  check(d.passenger || (d.terrainCp === undefined && d.liftRange === undefined),
    '§27.7 Embark a commando before supplying a landing cost')
  if (d.passenger) {
    const u = unit(s, d.passenger, 'cw')
    const kind = isCommando(s, u)
    const home = v.station === 'alexandria' && atAlexandria(u.hex) && atAlexandria(f.origins[u.id])
    const away = kind === 'sas' && v.station === 'coast' && u.hex === v.hex && u.hex === f.origins[u.id]
    check(kind && (home || away) && d.to === 'coast' && !u.work && canDepart(s, u) &&
      !u.motorized && !attachedTrucks(s, u).length && s.registers.recon.escort?.sas !== u.id,
    '§§27.72–75, 27.83 Need a dismounted commando and ship together, in Alexandria for Layforce')
    check(!formation(s, u).length, 'Detach the commando before embarking')
    check(kind === 'layforce' ? f.ready[u.id] >= 3 && d.terrainCp !== undefined : d.terrainCp === undefined,
      '§27.73 Only Layforce needs a full turn of preparation and a terrain cost')
    check(home ? d.liftRange === undefined : d.liftRange && u.hex !== d.hex && d.liftRange >= distance(u.hex, d.hex)!,
      '§27.83 Supply the actual lift distance only for a coastal SAS pickup')
    const others = Object.values(f.ships).flatMap(x => x.passenger && x.hex === d.hex ? [s.units[x.passenger]] : [])
    check(mayLand(s, d.hex, [...others, u]), '§§9.31, 27.72 Landing hex occupied or overstacked')
    spend(u, Math.ceil((d.liftRange ?? d.range) / 50) * 5 + (d.terrainCp ?? 0))
    v.passenger = u.id
    u.hex = 'Aboard ' + v.name
    if (kind === 'layforce') f.ready[u.id] = 0
    delete f.origins[u.id] // An immediate pickup cannot count as a full stage of preparation.
  }
  if (v.hex !== d.hex || d.to !== 'coast') v.landingParty = null
  v.station = d.to
  v.hex = d.hex
  v.repair = 0
  v.deployed = true
}

function endOfStage(s: Game) {
  const f = s.registers.fleet
  for (const v of Object.values(f.ships)) {
    if (!v.guns) continue
    if (v.deployed) {
      v.rest += 2
      v.consecutive++
    } else {
      v.consecutive = 0
      if (!v.crossing) v.rest = Math.max(0, v.rest - 1)
    }
    if (v.fired) v.alexDue = 2
    else if (v.station === 'alexandria' && !v.crossing && !v.deployed) v.alexDue = Math.max(0, v.alexDue - 1)
    if (v.crossing) v.hex = v.station === 'valletta' ? malta(s) : alex
    v.crossing = v.fired = v.assigned = v.deployed = false
  }
  for (const b of Object.values(f.boats)) b.cp = 0
  for (const u of rosterValues(s.units)) {
    if (u.side !== 'cw' || isCommando(s, u) !== 'layforce') continue
    if (atAlexandria(f.origins[u.id]) && atAlexandria(u.hex) && u.status === 'active') {
      f.ready[u.id] = Math.min(3, (f.ready[u.id] ?? 0) + 1)
    } else delete f.ready[u.id]
  }
  f.origins = {}
  f.transports = []
  f.supplyRun = null
  f.received = {}
  f.barrageCp = {}
  f.shoreGuns = []
  f.landGuns = []
  f.sanGiorgioTarget = null
}

const fleetOrders = [
  order('fleet.muster', 'setup', 'cw', '30.6, 60.45, 61.37, 62.37, 63.36',
    z.strictObject({ valletta: z.array(id).max(3).default([]), ships: z.array(id).length(9).optional() }),
    (s, _, d) => {
      const f = s.registers.fleet
      check(!Object.keys(f.ships).length, 'Fleet already deployed')
      const start = catalog[s.scenario].start.turn
      check(!d.ships || start === 102, '§63.36 Select ships only for the Alamein group')
      check(!d.valletta.length || start === 1, '§30.6 Malta setup applies only at GT 1')
      if (start === 1) {
        const opening = arriving(1, 1)
        check(new Set(d.valletta).size === d.valletta.length && d.valletta.every(n => opening.includes(n)) &&
          d.valletta.every(n => roster[n].malta_option) &&
          d.valletta.filter(n => roster[n].malta_option === 'one-of-cruisers').length <= schedule.malta_options['one-of-cruisers'] &&
          d.valletta.filter(n => roster[n].malta_option === 'two-of-destroyers').length <= schedule.malta_options['two-of-destroyers'],
        '§30.6 Malta can receive one cruiser and two destroyers from the initial force')
        commission(s, opening, d.valletta)
      } else if (start === 102) {
        const chosen = d.ships ?? ['York', 'Fiji', 'Arethusa', 'Ajax', 'Dido', 'Bedouin', 'Lance', 'Nubian', 'Jervis']
        check(new Set(chosen).size === 9 && chosen.every(n => Object.hasOwn(roster, n)), '§63.36 Invalid ship selection')
        const number = (kind: string) => chosen.filter(n => roster[n].type.startsWith(kind)).length
        check(number('CA') === 2 && number('CL') === 3 && number('DD') === 4,
          '§63.36 Two heavy cruisers, three light cruisers and four destroyers')
        commission(s, chosen)
      } else commission(s, names)
    }),
  order('fleet.assign', 'fleetAssignment', 'cw', '30.1, 27.7–8', assignment, (s, _, d) => assign(s, d)),
  order('fleet.recover', ['movement', 'retreat', 'assault'], 'cw', '27.77',
    z.strictObject({ unit: id }), (s, _, d) => recoverLayforce(s, unit(s, d.unit, 'cw'))),
  order('fleet.shore', 'barragePlan', 'axis', '12.23, 30.35, 30.39', z.strictObject({
    ship: id,
    guns: shoreBatteries,
    sanGiorgio: z.enum(['same', 'adjacent-sea']).optional(),
  }), (s, _, d) => {
    const f = s.registers.fleet
    const v = afloat(s, d.ship)
    check(!v.crossing && !f.shore[d.ship], '§30.35 One combined attack per target in a barrage')
    let points = 0
    check(new Set(d.guns.map(g => g.unit)).size === d.guns.length, '§12.15 Use one entry per battery')
    for (const gun of d.guns) {
      const u = unit(s, gun.unit, 'axis')
      const prior = f.salvo[u.id] ?? 0
      check(u.hex === v.hex, '§30.35 Use eligible artillery in the ship’s hex')
      check(!firingAtLand(s, u.id) && !f.landGuns.includes(u.id), '§30.35 Guns already assigned a land target')
      check(prior + gun.toe <= u.toe, '§12.15 Battery strength already committed')
      if (prior || d.guns.length > 1 || d.sanGiorgio)
        check(s.registers.combat.positions[u.id] === 'front', '§12.16 Only forward guns may split or combine')
      points += shoreRaw(s, u, gun) / (u.cpa === 0 ? 1 : 2)
      fireBarrage(s, u, gun.toe, gun.source, prior > 0)
      f.salvo[u.id] = prior + gun.toe
      if (!f.shoreGuns.includes(u.id)) f.shoreGuns.push(u.id)
    }
    if (d.sanGiorgio) points += fireSanGiorgio(s, 'ship', v.hex, d.sanGiorgio === 'adjacent-sea')
    check(points > 0, '§30.35 Select guns to fire')
    f.shore[d.ship] = { points: Math.ceil(points), roll: null, guns: d.guns }
  }),
  order('fleet.shoreRoll', 'barrage', 'axis', '30.35, 41.5',
    z.strictObject({ ship: id, roll: d66 }), (s, _, d) => {
      const attack = s.registers.fleet.shore[d.ship]
      check(attack?.roll === null, '§30.35 No unresolved shore fire against that ship')
      attack.roll = d.roll
    }),
]

function chariotWindow(s: Game) {
  const due = index(s) + 7
  return (isCampaign(s) || s.scenario === 'crusader') && s.registers.fleet.chariot === null &&
    due >= index({ turn: s.scenario === 'crusader' ? 59 : 39, stage: 1 }) && due <= index(catalog[s.scenario].end)
}
function raidPhase(s: Game) {
  return s.phase === (s.air ? 'airMission' : 'fleetRepair')
}
function raidDue(s: Game) {
  return raidPhase(s) && s.registers.fleet.chariot === index(s)
}
function addDamage(s: Game, points: number) {
  const f = s.registers.fleet
  f.damage = Math.min(f.damage + points, inHarbor(f))
}

const attacks = [
  order('fleet.planChariot', 'fleetAssignment', 'axis', '30.41–45, 62.37', z.strictObject({}),
    s => { s.registers.fleet.chariot = index(s) + 7 }, chariotWindow),
  order('fleet.chariot', ['fleetRepair', 'airMission'], 'axis', '30.46', z.strictObject({
    roll: die, damageDice: z.array(die).max(3),
  }), (s, _, d) => {
    const n = chariotDice(d.roll)
    check(d.damageDice.length === n, '§30.46 Expected ' + n + ' damage dice')
    s.registers.fleet.chariot = 'spent'
    addDamage(s, d.damageDice.reduce((a, b) => a + b, 0))
  }, raidDue),
  order('fleet.strikeAllowance', ['setup', 'fleetAssignment'], 'axis', '32.72, 58.2', z.strictObject({ roll: die }),
    (s, _, d) => { s.registers.fleet.attempts = d.roll + (isCampaign(s) ? 2 : 0) },
    s => !s.air && s.registers.fleet.attempts === null),
  order('fleet.plotStrike', 'fleetAssignment', 'axis', '32.73–75', z.strictObject({}), s => {
    const f = s.registers.fleet
    check(s.weather.E !== 'rain' && s.weather.E !== 'sand', '§32.75 Storm over Alexandria')
    check(f.attempts && f.attempts > 0 && !f.plotted, '§32.7 Need a remaining strike and no prior plot this stage')
    f.attempts--
    f.plotted = true
  }, s => !s.air),
  order('fleet.strike', 'fleetRepair', 'axis', '32.74, 58.2', z.strictObject({ strength: die, roll: d66 }),
    (s, _, d) => {
      addDamage(s, bombardment('ship', d.strength + (isCampaign(s) ? 2 : 0), d.roll, 'column'))
      s.registers.fleet.plotted = false
    }, s => !s.air && s.registers.fleet.plotted),
  order('fleet.allocate', ['fleetRepair', 'airMission'], 'axis', '30.46, 32.74',
    z.strictObject({ ship: id, points: positive }), (s, _, d) => {
      const v = afloat(s, d.ship)
      const f = s.registers.fleet
      check(v.station === 'alexandria' && !v.crossing && d.points <= Math.min(f.damage, v.guns),
        '§30.46 Allocate remaining damage to ships in Alexandria only, up to their gun strength')
      f.damage -= d.points
      damageShip(s, d.ship, d.points)
    }, s => raidPhase(s) && !!s.registers.fleet.damage),
]

function atPort(s: Game, p: PortId, h: string) {
  return p === 'alexandria' ? atAlexandria(h) : h === portInfo(s, p).hex
}
function depot(s: Game, key: string, p: PortId, side: 'cw' | 'axis') {
  const d = s.depots[key]
  check(d?.side === side && atPort(s, p, d.hex), '§§55–56 Require a friendly supply counter at this port')
  return d
}
function openPort(s: Game, p: PortId, side: 'cw' | 'axis') {
  const t = portInfo(s, p)
  check(side === 'axis' || !boxed(p), '§8.82 The Commonwealth cannot enter the Tripoli–Tunis boxes')
  check(t.efficiency > 0 && t.side === side, '§§30.51, 56.33 Require an operational friendly port')
  if (s.world) check((s.world.control[t.hex] ?? side) === side &&
    !occupied(s, t.hex, side === 'cw' ? 'axis' : 'cw').length, '§§30.56, 56.33 Port held by the enemy')
  return t
}

function troopTransfer(s: Game, from: PortId, to: PortId, ids: string[]) {
  const f = s.registers.fleet
  check(from !== to && !f.transports.includes(from) && !f.transports.includes(to),
    '§30.52 One transfer per port per stage')
  check(f.supplyRun?.from !== from && f.supplyRun?.to !== to,
    '§32.36 This route already shipped a supply unit in that direction')
  const a = openPort(s, from, 'cw'), b = openPort(s, to, 'cw')
  check(a.efficiency * 3 >= a.max * 2 && b.efficiency * 3 >= b.max * 2,
    '§30.58 Both ports require at least two-thirds efficiency')
  check(a.outgoing !== null && b.incoming !== null, '§55.3 This port cannot handle personnel in that direction')
  const units = ids.map(key => unit(s, key, 'cw'))
  const unique = new Set(ids)
  check(unique.size === ids.length && units.every(u => formation(s, u).every(m => unique.has(m.id))),
    '§19 Move an attached formation together and list each unit once')
  const berth = to === 'alexandria' && !mayLand(s, b.hex, units) ? 'E3714' : b.hex
  check(mayLand(s, berth, units), '§9.31 Insufficient stacking room at destination')
  const sp = units.reduce((sum, u) => sum + stacking(s, u), 0)
  // September errata §30.57. SP shipped out never reduces the origin's supply throughput.
  const receipts = f.received[to] ?? 0
  const inLimit = b.incoming > 1 && 2 * receipts + 1e-9 >= b.tons ? Math.floor(2 * b.incoming / 3) : b.incoming
  check(sp <= a.outgoing && sp <= inLimit && (b.incoming > 0 || units.length === 1),
    '§§30.54, 30.57, 55.3 Transfer exceeds remaining stacking capacity')
  check(b.used <= Math.ceil(b.tons * (10 - sp) / 10) + 1e-9, '§30.57 Troops would displace supplies already handled')
  for (const u of units) {
    check(u.kind !== 'raider' && u.id !== s.registers.recon.escort?.sas && !s.registers.prisoners.guards[u.id],
      '§§27–28 Raiders, escorted commandos and prisoner guards use their own movement rules')
    check(atPort(s, from, u.hex) && atPort(s, from, f.origins[u.id]) && canDepart(s, u) &&
      u.cpa > 0 && !u.work && !u.reserve && !u.railUsed && !u.airLift && u.kind !== 'truck' &&
      u.cp === (f.barrageCp[u.id] ?? 0), '§30.55 Units must start in port with no CP spent except receiving bombardment')
    spend(u, u.cpa)
    carryBySea(s, u, berth)
    u.hex = berth
  }
  f.transports.push(from, to)
}

const transfers = [
  order('fleet.troops', 'trucks', 'cw', '30.5, 55.3',
    z.strictObject({ from: port, to: port, units: z.array(id).min(1).max(2000) }),
    (s, _, d) => troopTransfer(s, d.from, d.to, d.units), s => s.phasing === 'cw'),
  order('fleet.supplies', 'shipping', 'cw', '48.V.C.7, 54.5, 55.3', z.strictObject({
    from: port, to: port, source: id.optional(), destination: id, type: z.enum(supplies), amount: positive,
  }), (s, _, d) => {
    check(d.from !== d.to, '§55.3 Transfer between two ports')
    const a = openPort(s, d.from, 'cw')
    openPort(s, d.to, 'cw')
    const dest = depot(s, d.destination, d.to, 'cw')
    const origin = d.source ? depot(s, d.source, d.from, 'cw').hex : a.hex
    const tons = weight[d.type] * d.amount
    usePort(s, d.from, tons)
    usePort(s, d.to, tons)
    const receipts = s.registers.fleet.received
    receipts[d.to] = (receipts[d.to] ?? 0) + tons
    drawAt(s, 'cw', origin, d.type, d.amount, d.source)
    deposit(s, dest, d.type, d.amount)
  }, s => s.logistics),
  order('fleet.supplyUnit', 'arrivals', 'cw', '32.36, 47.33', z.strictObject({
    from: z.enum(['alexandria', 'benghazi', 'tobruk']), to: z.enum(['alexandria', 'benghazi', 'tobruk']), depot: id,
  }), (s, _, d) => {
    const f = s.registers.fleet
    check(d.from !== d.to && !f.supplyRun, '§32.36 One interport supply transfer per stage')
    openPort(s, d.from, 'cw')
    const b = openPort(s, d.to, 'cw')
    const counter = depot(s, d.depot, d.from, 'cw')
    check(b.efficiency * 2 >= b.max && counter.kind !== 'depot',
      '§§32.36, 47.33 Need 50% efficiency and a regular or dummy supply unit')
    shipSupply(s, counter)
    counter.hex = b.hex
    checkStack(s, b.hex)
    f.supplyRun = { from: d.from, to: d.to }
  }, s => !s.logistics),
]

function boat(s: Game, key: BoatId): Boat {
  const b = s.registers.fleet.boats[key]
  check(b, '§56.3 Set up the coastal fleet first')
  return b
}

function debitBoat(b: Boat, points: number) {
  check(b.cp + points <= 50, '§56.31 Coastal ship exceeds 50 CP')
  b.cp += points
}

function flotilla(s: Game, b: Boat) {
  return b.shipment ? Object.values(s.registers.fleet.boats).filter(x => x.shipment === b.shipment) : [b]
}
const capacity = (key: BoatId) => boats.rows.find(row => row.counter === key)!.capacity_tons
const axisPhase = (s: Game) => s.phasing === 'axis'
const boxed = (p: PortId | null) => p === 'tripoli' || p === 'bizerta'
const seaPoint = z.union([z.string().regex(/^[A-E]\d\d(0[1-9]|[12]\d|3[0-4])$/), z.enum(['Tripolitania', 'Gabes'])])

// §§8.81, 56.31. A secondary check on both map and box portions of a leg.
function seaLeg(from: string, to: string, seaHexes: number, boxes: number) {
  const a = offMap.indexOf(from) + 1, b = offMap.indexOf(to) + 1
  check(from !== to && boxes === Math.abs(a - b), '§56.31 Check the Tripoli–Tunis boxes on this leg')
  const map = a ? to : from
  const edge = 33 * (map.charCodeAt(0) - 65) + Number(map.slice(-2)) - 1
  const minimum = a && b ? 0 : a || b ? edge : distance(from, to)!
  check(seaHexes >= minimum && (!a || !b || !seaHexes), '§56.31 Check the sea hexes on this leg')
}

const coastal = [
  order('fleet.coastalSetup', 'setup', 'axis', '59.54, 60.35, 62.46, 63.45',
    z.strictObject({ A: port, B: port, C: port, D: port }).partial(), (s, _, d) => {
      const f = s.registers.fleet
      check(!f.boats.A, 'Coastal shipping already deployed')
      for (const key of boatIds) {
        const p = d[key] ?? 'tripoli'
        const t = openPort(s, p, 'axis')
        const start = catalog[s.scenario].start.turn
        if (start === 1) check(p === 'tripoli', '§60.35 Open the Italian game in Tripoli')
        if (start === 57) check(p === 'tripoli' || /^[ABC]/.test(t.hex), '§62.46 Coastal fleet starts on A, B or C')
        if (start === 102) check(['tripoli', 'nofilia', 'rasElAli', 'zuetina', 'benghazi', 'derna', 'tobruk'].includes(p),
          '§63.45 Choose a port between Tripoli and Tobruk')
        f.boats[key] = { id: key, port: p, hex: t.hex, cp: 0, cargo: null, shipment: null }
      }
    }),
  order('fleet.load', 'trucks', 'axis', '54.5, 56.34', z.strictObject({
    boat: boatId, source: id, type: z.enum(supplies), amount: positive,
  }), (s, _, d) => {
    const b = boat(s, d.boat)
    check(b.port && !b.cp && !b.cargo, '§56.34 Only an empty coastal ship may load at the start')
    openPort(s, b.port, 'axis')
    const tons = weight[d.type] * d.amount
    check(tons <= capacity(b.id), '§56.31 Over ship tonnage')
    usePort(s, b.port, tons)
    drawAt(s, 'axis', b.hex, d.type, d.amount, d.source)
    debitBoat(b, 5)
    b.cargo = { type: d.type, amount: d.amount }
  }, s => axisPhase(s) && s.logistics),
  order('fleet.loadUnit', 'trucks', 'axis', '32.35, 47.34, 56.34', z.strictObject({
    boats: z.array(boatId).min(1).max(2), depot: id,
  }), (s, _, d) => {
    const group = d.boats.map(key => boat(s, key))
    const start = group[0].port
    check(start && new Set(d.boats).size === group.length && group.every(b => !b.cp && b.port === start && !b.shipment),
      '§32.35 Choose available ships in one port before moving')
    openPort(s, start, 'axis')
    const counter = depot(s, d.depot, start, 'axis')
    check(d.boats.reduce((sum, k) => sum + capacity(k), 0) >= (counter.kind === 'depot' ? 3000 : 2000),
      '§§32.35, 47.34 Insufficient coastal shipping')
    shipSupply(s, counter)
    s.registers.fleet.aboard[counter.id] = counter
    delete s.depots[counter.id]
    for (const b of group) {
      b.shipment = counter.id
      debitBoat(b, 5)
    }
  }, s => axisPhase(s) && !s.logistics),
  order('fleet.sail', 'trucks', 'axis', '56.31–35', z.strictObject({
    boat: boatId, seaHexes: count.max(50), boxes: count.max(4).default(0),
    to: z.union([z.strictObject({ port }), z.strictObject({ sea: seaPoint })]),
  }), (s, _, d) => {
    const b = boat(s, d.boat)
    const p = 'port' in d.to ? d.to.port : null
    const h = 'port' in d.to ? openPort(s, d.to.port, 'axis').hex : d.to.sea
    if (s.world) {
      check(p || offMap.includes(h) || cells.get(h)?.terrain === 'sea', '§56.31 Select an open port or sea hex')
      const leg = seaRoute(b.hex, h)
      check(d.boxes === leg.boxes && d.seaHexes === leg.seaHexes, '§56.31 No legal route of this length')
    }
    seaLeg(b.hex, h, d.seaHexes, d.boxes)
    if (p) check(!rosterValues(s.units).some(u => u.status === 'active' && u.side === 'cw' && u.hex === h),
      '§56.33 No entry to an enemy-occupied port')
    for (const member of flotilla(s, b)) {
      debitBoat(member, d.seaHexes + d.boxes * 12.5)
      member.port = p
      member.hex = h
    }
  }, axisPhase),
  order('fleet.unload', 'trucks', 'axis', '56.34–35, 58.3',
    z.strictObject({ boat: boatId, destination: id.optional(), amount: positive.optional() }), (s, _, d) => {
      const b = boat(s, d.boat)
      check(b.port, '§56.33 Unload in port')
      openPort(s, b.port, 'axis')
      if (b.shipment) {
        check(!d.destination && !d.amount, '§32.35 Unload the entire supply counter')
        const counter = s.registers.fleet.aboard[b.shipment]
        check(counter && !s.depots[counter.id], 'Missing or duplicate supply counter')
        if (!s.registers.transport.carried[counter.id]) shipSupply(s, counter)
        delete s.registers.fleet.aboard[b.shipment]
        counter.hex = b.hex
        s.depots[counter.id] = counter
        checkStack(s, b.hex)
        for (const member of flotilla(s, b)) {
          debitBoat(member, 5)
          member.shipment = null
        }
      } else {
        check(b.cargo && d.destination, '§56.34 Require a cargo and a destination dump')
        const { type, amount } = b.cargo
        const n = d.amount ?? amount
        check(n <= amount, '§56.35 Not enough cargo')
        debitBoat(b, 5)
        usePort(s, b.port, weight[type] * n)
        // R-090 charges §58.3 once on arrival from Europe.
        deposit(s, depot(s, d.destination, b.port, 'axis'), type, n)
        b.cargo.amount -= n
        if (!b.cargo.amount) b.cargo = null
      }
    }, axisPhase),
]

export const fleet: RulePack = {
  initial: () => ({ fleet: {
    ships: {}, boats: {}, aboard: {}, origins: {}, ready: {}, barrageCp: {}, transports: [], supplyRun: null, received: {},
    chariot: null, attempts: null, plotted: false, damage: 0, shore: {}, salvo: {}, sanGiorgioFired: false,
    sanGiorgioTarget: null, shoreGuns: [], landGuns: [],
  } }),
  orders: [...fleetOrders, ...attacks, ...transfers, ...coastal],
  enter(s) {
    const f = s.registers.fleet
    if (s.phase === 'declaration') {
      for (const u of rosterValues(s.units)) if (u.side === 'cw' && u.status === 'active') f.origins[u.id] = u.hex
    }
    if (s.phase === 'arrivals' && catalog[s.scenario].start.turn === 1 && Object.keys(f.ships).length) {
      commission(s, arriving(s.turn, s.stage).filter(n => !f.ships[n]))
    }
    if (s.phase === 'reserve') {
      for (const v of Object.values(f.ships)) {
        if (!v.passenger) continue
        const u = unit(s, v.passenger, 'cw')
        // An intervening airlift can close the landing site after assignment.
        if (v.station === 'alexandria' || !mayLand(s, v.hex, [u])) {
          const berth = [alex, 'E3714'].find(h => mayLand(s, h, [u]))
          if (berth) {
            u.hex = berth
            v.passenger = null
          }
          returnToPort(v)
          continue
        }
        u.hex = v.hex
        recordLanding(s, u)
        if (s.world) recordOccupation(s, u.hex, u.side, isCombat(s, u))
        v.landingParty = v.passenger
        v.passenger = null
      }
    }
  },
  leave(s) {
    const f = s.registers.fleet
    if (s.phase === 'fleetAssignment') {
      for (const v of Object.values(f.ships)) {
        if (!v.guns) continue
        if (!v.assigned && (v.station === 'sea' || v.station === 'coast')) returnToPort(v)
      }
    }
    if (raidPhase(s)) {
      check(!raidDue(s) && !f.plotted, '§§30.43, 32.73 Resolve the planned Alexandria raid')
      check(!f.damage, '§30.46 Distribute the outstanding damage in Alexandria')
    }
    if (s.phase === 'fleetRepair') {
      for (const v of Object.values(f.ships)) {
        if (!v.guns || v.crossing || v.station !== 'alexandria' || v.guns === roster[v.name].gun_rating) continue
        if (++v.repair === 6) {
          rate(v, v.guns + 1)
          v.repair = 0
        }
      }
    }
    if (s.phase === 'barragePlan') {
      for (const plan of s.registers.combat.barrages)
        for (const gun of plan.guns) if (!f.landGuns.includes(gun.unit)) f.landGuns.push(gun.unit)
    }
    if (s.phase === 'barrage') {
      for (const [name, fire] of Object.entries(f.shore)) {
        check(fire.roll !== null, '§30.35 Roll for shore fire against ' + name)
        damageShip(s, name, bombardment('ship', fire.points, fire.roll))
      }
      f.shore = {}
      f.salvo = {}
      f.sanGiorgioFired = false
    }
    if (s.phase === 'stageEnd') endOfStage(s)
  },
}
