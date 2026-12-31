// Port ownership, chart results and hidden cargo are match state. Commanders
// choose destinations, manifests, entitlements and engineers, never outcomes.
import { rosterValues } from '../rosters.ts'
import { z } from 'zod'
import { catalog } from '../calendar.ts'
import { other, type Game, type Side, type Stage } from '../model.ts'
import { pair, roll } from '../random.ts'
import { issue } from '../registry.ts'
import { check, count, die, id, unit } from '../rules.ts'
import { generalEngineer } from '../rules/engineering.ts'
import { axisAwaiting, replacementInfo, stacking } from '../rules/forces.ts'
import {
  abstractBombPoints, bookingWindow, capturePort, harborAvailable, harborChoice, laneAvailable,
  levelSequence, loadPort, originalSequence, portHex, portId, portInfo, removeBattery, replacementSP, shipmentPlan,
} from '../rules/shipping.ts'
import { occupied } from '../world/board.ts'
import { cells, isLand } from '../world/map.ts'
import { constructionConditions } from './engineering.ts'
import { play, type PlayPack } from './types.ts'

const planning = ['setup', 'convoySchedule'] as const
const modes = z.enum(['balanced', 'fuel', 'ammo', 'stores'])
type Mix = z.output<typeof modes>
type Cargo = z.output<typeof shipmentPlan>['loads'][number]
const lanes = [1, 2, 3, 4, 5, 6]

function windows(s: Game) {
  if (!s.world || (s.phase !== 'setup' && s.phase !== 'convoySchedule')) return []
  return [s.turn, s.turn + 1, s.turn + 2].filter(t => bookingWindow(s, t)
    && !s.registers.shipping.convoys.some(c => c.turn === t)
    && (s.logistics || s.registers.shipping.grants.some(g => g.side === 'axis' && g.turn === t && (g.regular || g.depots))
      || axisAwaiting(s, t).length > 0))
}
function grantedWeeks(s: Game, actor: Side) {
  if (s.logistics || s.scenario === 'last-chance') return []
  const lead = actor === 'cw' ? 4 : 2
  const count = s.phase === 'setup' ? lead - Number(s.stage !== 3) : 1
  const first = s.phase === 'setup' ? s.turn + 1 : s.turn + lead
  return Array.from({ length: count }, (_, i) => first + i).filter(t => t <= catalog[s.scenario].end.turn)
}

// The result is public to its owner before any lane decisions. Re-entering
// a phase or revising a confirmation never generates another capacity roll.
function prepare(s: Game) {
  const book = s.registers.shipping
  if (s.phase === 'convoySchedule' && s.turn >= 35 && !book.bizerta && book.attempt !== s.turn)
    issue(s, 'shipping.bizerta', 'axis', { dice: pair(s) })
  if (s.logistics) {
    for (const turn of windows(s)) {
      if (book.capacities.some(c => c.turn === turn)) continue
      issue(s, 'shipping.capacity', 'axis', { turn, roll: roll(s), ...(turn === 111 ? { january1943: 'C' } : {}) })
    }
  } else for (const side of ['axis', 'cw'] as const) {
    for (const turn of grantedWeeks(s, side)) {
      if (!book.grants.some(g => g.side === side && g.turn === turn))
        issue(s, 'shipping.grant', side, { turn, roll: roll(s) })
    }
  }
}

// §§20.63–64, 55.3. Book the prior production commitments first. Stacking
// capacity is shared by all routes to a port in the same operations stage.
function manifest(s: Game, turn: number, preferred?: number, mix: Mix = 'balanced') {
  const book = s.registers.shipping
  const pool = book.capacities.find(c => c.turn === turn)
  const grant = book.grants.find(g => g.turn === turn && g.side === 'axis')
  const priority = s.logistics ? [6, 3, 2, 5, 4, 1] : [2, 3, 6, 1, 4, 5]
  const open = priority.filter(lane => laneAvailable(s, turn, lane))
  if (preferred) {
    check(open.includes(preferred), '§§55–56 Shipping lane unavailable')
    open.splice(open.indexOf(preferred), 1)
    open.unshift(preferred)
  }
  const stages = ([1, 2, 3] as const).filter(stage =>
    (turn > s.turn || stage >= s.stage) &&
    (turn < catalog[s.scenario].end.turn || stage <= catalog[s.scenario].end.stage))
  let tons = pool?.tons ?? 0
  const loads: Cargo[] = []
  function load(lane: number, stage: Stage) {
    const found = loads.find(d => d.lane === lane && d.stage === stage)
    if (found) return found
    const fresh: Cargo = { lane, stage, fuel: 0, stores: 0, ammo: 0, regular: 0, depots: 0, replacements: [] }
    loads.push(fresh)
    return fresh
  }
  const space = new Map<string, number>()
  const vehicles = new Map<number, number>()
  for (const key of axisAwaiting(s, turn)) {
    const { kind, tons: weight, quantity } = replacementInfo(s, key)
    const stage = s.registers.forces.lots[key].due.stage
    if (!stages.includes(stage) || (s.logistics && weight > tons)) continue
    const sp = replacementSP(kind, quantity)
    for (const lane of open) {
      const dest = loadPort(lane)
      if (s.scenario === 'long-retreat' && dest !== 'tripoli') continue
      const port = portInfo(s, dest)
      const used = space.get(dest + stage) ?? 0
      if (s.logistics && used + sp > (port.incoming ?? 0) * port.efficiency / port.max + 1e-9) continue
      if (!s.logistics && kind === 'truck') {
        const motor = (vehicles.get(lane) ?? 0) + quantity
        if (motor > (s.air ? 25 : 20)) continue
        vehicles.set(lane, motor)
      }
      load(lane, stage).replacements.push(key)
      space.set(dest + stage, used + sp)
      if (s.logistics) tons -= weight
      break
    }
  }
  if (!s.logistics) {
    let regular = grant?.regular ?? 0
    let depots = grant?.depots ?? 0
    for (const lane of open) {
      if (!(regular || depots)) break
      const cargo = load(lane, stages[0])
      cargo.regular = Math.min(3, regular)
      cargo.depots = Math.min(3, depots)
      regular -= cargo.regular
      depots -= cargo.depots
    }
    return loads
  }
  // R-097 sends the opening supply sailing into the first stage. Normal
  // runs may apportion the rest of a week's lift to subsequent stages.
  const used = new Map<string, number>()
  for (const stage of stages) {
    if (turn === 1 && stage !== 1) continue
    for (const lane of open) {
      const dest = loadPort(lane)
      const port = portInfo(s, dest)
      const room = dest === 'tripoli' && pool?.level === 'G' ? tons : port.tons - (used.get(dest + stage) ?? 0)
      const amount = Math.floor(Math.min(tons, room))
      if (amount <= 0 || (amount < 4 && mix === 'ammo')) continue
      const cargo = load(lane, stage)
      const ammo = mix === 'ammo' ? Math.floor(amount / 4) : mix === 'balanced' ? Math.floor(amount / 12) : 0
      const fuel = mix === 'fuel' ? amount * 8 : mix === 'balanced' ? Math.floor(amount * 0.4) * 8 : 0
      const stores = mix === 'ammo' ? 0 : amount - ammo * 4 - fuel / 8
      const shipped = ammo * 4 + fuel / 8 + stores
      Object.assign(cargo, { ammo, fuel, stores })
      tons -= shipped
      used.set(dest + stage, (used.get(dest + stage) ?? 0) + shipped)
    }
  }
  return loads
}

function book(s: Game, turn: number, loads: Cargo[]) {
  check(windows(s).includes(turn), '§56.15 Shipping week is closed')
  check(turn !== 1 || loads.every(d => d.stage === 1 || !(d.ammo || d.fuel || d.stores || d.regular || d.depots)),
    '§60.37 Opening supplies land in the first stage')
  issue(s, 'shipping.plan', 'axis', { turn, loads })
}

// §32.66. A qualifying full division must be east of or level with
// another full division. Its westernmost eligible row is the second
// order statistic, including two divisions standing on the same row.
function qualifyingDivision(s: Game): string | undefined {
  const divisions = rosterValues(s.units).filter(u => u.side === 'cw' && u.status === 'active' &&
    (s.registers.forces.profiles[u.id]?.level === 'division' || u.stacking === 5) &&
    cells.has(u.hex) && u.hex[0] !== 'M' && stacking(s, u) === 5)
  const column = (hex: string) => hex[0] + hex.slice(-2)
  divisions.sort((a, b) => column(a.hex) < column(b.hex) ? -1 : column(a.hex) > column(b.hex) ? 1 : 0)
  return divisions[1]?.hex
}

function cross(s: Game) {
  const current = s.registers.shipping.convoys.filter(c => c.turn === s.turn && !c.sailed)
  if (!current.length) return
  if (s.phase === 'setup') {
    if (s.turn === 1 || s.stage === 3) for (const c of current) c.sailed = true
    return
  }
  if (s.air) return
  const division = qualifyingDivision(s)
  for (const c of current.sort((a, b) => a.lane - b.lane)) {
    if (division && c.strike === null && abstractBombPoints(c.lane, division))
      issue(s, 'shipping.bomb', 'cw', { lane: c.lane, division, dice: pair(s) })
    c.sailed = true
  }
}

// §30.56. Control remembers the last unit to pass through a port. The
// board updates it even during the intermediate steps of a land march.
export function syncPorts(s: Game) {
  if (!s.world) return
  const control = s.world.control
  for (const key of portId.options) {
    const side = control[portHex(key)]
    if (!side || side === (s.registers.shipping.ports[key]?.side ?? portInfo(s, key).side)) continue
    if (key === 'alexandria' && control.E3714 !== side) continue
    capturePort(s, key, side)
  }
}

// R-082 and R-151 separate the gun battery's fate from the blocked levels.
function sinkBattery(s: Game) {
  const port = portInfo(s, 'tobruk')
  if (!port.sanGiorgio) return
  const present = occupied(s, port.hex)
  if (!present.some(u => u.side === 'axis') && present.some(u => u.side === 'cw' && generalEngineer(s, u)))
    removeBattery(s)
}

const route = play('shipping.route', planning, 'axis', '20.64, 32.62, 47.62, 56.2', z.strictObject({
  turn: z.int().min(1).max(111), lane: die, cargo: modes.default('balanced'),
}), (s, _, d) => {
  check(s.logistics || d.cargo === 'balanced', '§32.61 Abstract cargo is supplied as counters')
  const loads = manifest(s, d.turn, d.lane, d.cargo)
  check(loads.length, '§56.2 No cargo available')
  book(s, d.turn, loads)
}, s => windows(s).length > 0)

const exact = play('shipping.plan', planning, 'axis', '20.64, 32.62, 47.62, 56.2', shipmentPlan,
  (s, _, d) => book(s, d.turn, d.loads), s => windows(s).length > 0)

const alexandria = play('shipping.alexandria', planning, 'cw', '32.42', z.strictObject({
  turn: z.int().min(1).max(111), units: count,
}), (s, _, d) => {
  const g = s.registers.shipping.grants.find(g => g.side === 'cw' && g.turn === d.turn)
  check(g && grantedWeeks(s, 'cw').includes(d.turn) && g.regular + g.depots > 3 &&
    d.units <= Math.floor((g.regular + g.depots) / 3), '§32.42 Exceeds Alexandria issue')
  g.toAlexandria = d.units
}, s => s.registers.shipping.grants.some(g =>
  g.side === 'cw' && g.regular + g.depots > 3 && grantedWeeks(s, 'cw').includes(g.turn)))

// E-054 is optional by joint agreement. Both players can always pass.
const propose = play('shipping.propose', 'setup', 'axis', '56.29', levelSequence,
  (s, actor, d) => issue(s, 'shipping.sequence', actor, d),
  s => !!s.world && !s.registers.shipping.schedule && new Set(originalSequence(s)).size > 1)
const accept = play('shipping.accept', 'setup', 'cw', '56.29', z.strictObject({}),
  (s, actor) => issue(s, 'shipping.sequence', actor, { levels: s.registers.shipping.proposed }),
  s => !!s.world && !!s.registers.shipping.proposed)

const harbor = play('shipping.harbor', 'construction', 'both', '55.21–27', harborChoice, (s, actor, d) => {
  const p = portInfo(s, d.port)
  check(p.side === actor && !occupied(s, p.hex, other(actor)).length, '§55.21 Enemy holds port')
  const site = unit(s, d.engineers[0], actor).hex
  if (isLand(site)) check(!constructionConditions(s, actor, [site]).enemyZoc,
    '§24.17 Enemy control prevents harbor work')
  const rolls = d.task === 'sweep' ? Array.from({ length: p.mines }, () => roll(s)) : []
  issue(s, 'shipping.harbor', actor, { ...d, rolls })
}, (s, actor) => !!s.world && rosterValues(s.units).some(u => {
  if (u.side !== actor || u.status !== 'active' || u.work || u.pinned || u.airPinned || u.cp || u.railUsed) return false
  const rank = generalEngineer(s, u)
  if (rank !== 'battalion' && !(rank === 'hq' && actor === 'cw')) return false
  return portId.options.some(key =>
    (portHex(key) === u.hex || (key === 'alexandria' && u.hex === 'E3714')) && harborAvailable(s, actor, key))
}))
const losses = play('shipping.loss', 'transportLoss', 'both', '32.57, 58.42',
  z.strictObject({ priority: z.array(id).max(5000) }), (s, actor, d) => issue(s, 'shipping.loss', actor, d),
  (s, actor) => !s.air && !s.registers.shipping.losses.includes(actor))

/** R-144. No opponent manifest, damaged cargo, stack usage or private roll. */
export function shippingView(s: Game, actor: Side) {
  const order = s.registers.shipping
  const ports = Object.fromEntries(portId.options.map(key => {
    const { used, replacementSP, worked, hit, ...publicFields } = portInfo(s, key)
    return [key, publicFields.side === actor ? { ...publicFields, used, replacementSP, worked } : publicFields]
  }))
  const convoys = actor === 'axis' ? structuredClone(order.convoys) : order.convoys
    .filter(c => c.turn === s.turn && (s.air ? c.report !== null : c.sailed && c.turn !== 1))
    .map(c => ({ lane: c.lane, turn: c.turn, report: c.report ? { ...c.report } : null, dice: c.dice, strike: c.strike }))
  return {
    ports, convoys, grants: structuredClone(order.grants.filter(g => g.side === actor)),
    monthlyLevels: order.schedule ?? originalSequence(s), proposedLevels: order.proposed,
    projects: structuredClone(order.projects.filter(job => job.side === actor)),
    capacities: actor === 'axis' ? structuredClone(order.capacities) : [],
    imported: actor === 'axis' ? { ...order.imported } : null,
    lanes: actor === 'axis' ? windows(s).map(turn => ({
      turn, open: lanes.filter(n => laneAvailable(s, turn, n)).map(lane => ({ lane, port: loadPort(lane) })),
    })) : [],
  }
}

export const shipping: PlayPack = {
  plays: [route, exact, alexandria, harbor, losses, propose, accept],
  enter(s) {
    if (!s.world) return
    if (['setup', 'convoySchedule', 'construction', 'shipping', 'arrivals', 'movement', 'reaction', 'retreat', 'assault'].includes(s.phase))
      syncPorts(s)
    if (s.phase === 'setup' || s.phase === 'convoySchedule') prepare(s)
  },
  auto(s) {
    if (!s.world) return
    if (['setup', 'convoySchedule', 'stageEnd', 'movement', 'reaction', 'retreat', 'assault', 'trucks', 'rail', 'airReturn'].includes(s.phase))
      syncPorts(s)
    if (s.phase === 'stageEnd') sinkBattery(s)
    if (s.phase !== 'setup' && s.phase !== 'convoySchedule') return
    if (s.phase === 'setup') s.registers.shipping.proposed = null
    prepare(s)
    for (const turn of windows(s)) {
      const loads = manifest(s, turn)
      if (loads.length) book(s, turn, loads)
    }
    cross(s)
  },
}
