import { rosterValues } from '../rosters.ts'
import { z } from 'zod'
import { catalog } from '../calendar.ts'
import type { Game, Side } from '../model.ts'
import { pair, roll } from '../random.ts'
import { issue, ready } from '../registry.ts'
import { check, hex, id } from '../rules.ts'
import { chariotDice, fleet as rules, fleetRange, hasShoreTarget, seaRoute, shoreBatteries } from '../rules/fleet.ts'
import { isCommando } from '../rules/forces.ts'
import { routePrice } from '../rules/movement.ts'
import { portId, portInfo, type PortId } from '../rules/shipping.ts'
import { cells } from '../world/map.ts'
import { play, type Play, type PlayPack } from './types.ts'

// Suppress empty decision windows. These queries inspect only the commander's
// own choices and public facts. In particular a hidden sortie cannot change
// whether the Axis may plot a strike.
function eligible(s: Game, name: string): boolean {
  const f = s.registers.fleet
  switch (name) {
    case 'fleet.muster': return s.turn === 1 || s.turn === 102
    case 'fleet.coastalSetup': return s.turn !== 1
    case 'fleet.assign':
      return s.turn > 1 && (s.turn >= 27 || (s.scenario !== 'tobruk' && s.scenario !== 'fox')) &&
        Object.values(f.ships).some(v => v.guns && !v.assigned && !v.passenger)
    case 'fleet.plotStrike':
      return !f.plotted && (f.attempts ?? 0) > 0 && s.weather.E !== 'rain' && s.weather.E !== 'sand'
    case 'fleet.recover':
      return Object.values(f.ships).some(v => {
        const u = v.landingParty && s.units[v.landingParty]
        return v.guns && v.station === 'coast' && u && u.status === 'active' && u.hex === v.hex &&
          isCommando(s, u) === 'layforce'
      })
    case 'fleet.shore': return hasShoreTarget(s)
    case 'fleet.supplyUnit': {
      if (f.supplyRun) return false
      const ports = new Set(['E3613', 'E3714', portInfo(s, 'benghazi').hex, portInfo(s, 'tobruk').hex])
      return Object.values(s.depots).some(d => d.side === 'cw' && d.kind !== 'depot' && ports.has(d.hex))
    }
    case 'fleet.load': case 'fleet.loadUnit':
      return Object.values(f.boats).some(b => b.port && !b.cp && !b.shipment && !b.cargo)
    case 'fleet.unload': return Object.values(f.boats).some(b => b.port && b.cp <= 45 && (b.cargo || b.shipment))
    case 'fleet.sail': return Object.values(f.boats).some(b => b.cp <= 49)
    default: return true
  }
}

/** Only enumerated commander choices cross this boundary. Reuse each rule's
 * timing and role. Supply movement facts and dice on the match draft. */
function choice<T extends z.ZodType>(
  name: string, schema?: T, run?: (s: Game, actor: Side, data: z.output<T>) => void,
): Play {
  const op = rules.orders.find(o => o.name === name)
  check(op && op.role !== 'referee', 'Missing naval operation ' + name)
  const available = (s: Game, actor: Side) => !!s.world && ready(s, op, actor) && eligible(s, name)
  return play(name, op.phases, op.role, op.rule, schema ?? op.schema, (s, actor, data) => {
    check(available(s, actor), 'Naval operation unavailable')
    if (run) run(s, actor, data as z.output<T>)
    else issue(s, name, actor, data)
  }, available)
}

const assign = choice('fleet.assign', z.strictObject({ ship: id, to: hex, passenger: id.optional() }), (s, actor, d) => {
  const to = d.to === 'M0805' ? 'valletta' : d.to === 'E3613' || d.to === 'E3714' ? 'alexandria' : d.to
  if (to === 'valletta' || to === 'alexandria') {
    check(!d.passenger, '§27.7 Transport to a landing hex')
    issue(s, 'fleet.assign', actor, { ship: d.ship, to })
    return
  }
  const c = cells.get(to), range = fleetRange(to)
  check(c && range > 0 && range <= 100, '§30.15 Destination outside the Mediterranean Fleet range')
  const order: {
    ship: string, to: 'coast' | 'sea', hex: string, range: number,
    passenger?: string, terrainCp?: number, liftRange?: number,
  } = { ship: d.ship, to: c.coastal ? 'coast' : 'sea', hex: to, range }
  if (d.passenger) {
    const u = s.units[d.passenger]
    check(c.coastal && c.terrain !== 'sea' && u?.status === 'active' && u.side === 'cw',
      '§§27.72, 27.83 Require a Commonwealth passenger and coastal landing')
    const cost = routePrice(s, u, u.hex, { to, terrain: c.terrain, via: 'open', edge: 'none' })
    check(cost, '§§8.37, 27.73 Landing site impassable')
    order.passenger = u.id
    if (isCommando(s, u) === 'layforce') order.terrainCp = cost.cp
    else if (u.hex !== 'E3613' && u.hex !== 'E3714') order.liftRange = seaRoute(u.hex, to).seaHexes
  }
  issue(s, 'fleet.assign', actor, order)
})

const sail = choice('fleet.sail', z.strictObject({ boat: z.enum(['A', 'B', 'C', 'D']), to: hex }), (s, actor, d) => {
  const boat = s.registers.fleet.boats[d.boat]
  check(boat, '§56.3 No such coastal ship')
  const port = portId.options.find(key => key === d.to || portInfo(s, key).hex === d.to)
  const h = port ? portInfo(s, port).hex : d.to
  const leg = seaRoute(boat.hex, h)
  check(Number.isFinite(leg.seaHexes), '§56.31 No Mediterranean route')
  issue(s, 'fleet.sail', actor, { boat: d.boat, to: port ? { port } : { sea: h }, ...leg })
})

const shore = choice('fleet.shore', z.strictObject({
  ship: id,
  guns: shoreBatteries,
  sanGiorgio: z.boolean().default(false),
}), (s, actor, d) => {
  const v = s.registers.fleet.ships[d.ship]
  check(v?.guns, '§30.35 Select an afloat target')
  const aim = portInfo(s, 'tobruk').hex === v.hex ? 'same' : 'adjacent-sea'
  issue(s, 'fleet.shore', actor, { ship: d.ship, guns: d.guns, ...(d.sanGiorgio ? { sanGiorgio: aim } : {}) })
})

// A complete, legal deployment exists even if the players pass setup.
// Replacements here are confined to the two setup orders and their own side.
const muster = choice('fleet.muster', z.strictObject({
  valletta: z.array(id).max(3).optional(), ships: z.array(id).length(9).optional(),
}), (s, actor, d) => {
  s.registers.fleet.ships = {}
  issue(s, 'fleet.muster', actor, d)
})
const coastal = choice('fleet.coastalSetup', z.strictObject({ A: portId, B: portId, C: portId, D: portId }).partial(),
  (s, actor, d) => {
    s.registers.fleet.boats = {}
    issue(s, 'fleet.coastalSetup', actor, d)
  })

function setup(s: Game) {
  const f = s.registers.fleet
  if (!Object.keys(f.ships).length) issue(s, 'fleet.muster', 'cw', {})
  if (!Object.keys(f.boats).length) {
    const start = catalog[s.scenario].start.turn
    const pick = (p: PortId): PortId => {
      const t = portInfo(s, p)
      return t.side === 'axis' && t.efficiency && s.world!.control[t.hex] !== 'cw' &&
        !rosterValues(s.units).some(u => u.hex === t.hex && u.side === 'cw' && u.status === 'active') ? p : 'tripoli'
    }
    const positions = start === 57 || start === 102 ? {
      A: pick('benghazi'), B: pick('derna'), C: pick(start === 57 ? 'bardia' : 'tobruk'), D: 'tripoli',
    } : {}
    issue(s, 'fleet.coastalSetup', 'axis', positions)
  }
  if (!s.air && f.attempts === null) issue(s, 'fleet.strikeAllowance', 'axis', { roll: roll(s) })
}

function sequential(s: Game) {
  const [a, b] = pair(s)
  return 10 * a + b
}

function raids(s: Game) {
  const chariot = rules.orders.find(o => o.name === 'fleet.chariot')!
  if (ready(s, chariot, 'axis')) {
    const die = roll(s), n = chariotDice(die)
    issue(s, chariot.name, 'axis', { roll: die, damageDice: Array.from({ length: n }, () => roll(s)) })
  }
  if (!s.air && s.phase === 'fleetRepair' && s.registers.fleet.plotted)
    issue(s, 'fleet.strike', 'axis', { strength: roll(s), roll: sequential(s) })
}

function remainingDamage(s: Game) {
  const f = s.registers.fleet
  if (!f.damage) return
  // The Axis can allocate explicitly during the phase. Passing applies the
  // strongest ships first, with ties in counter order.
  const targets = Object.values(f.ships).filter(v => v.station === 'alexandria' && v.guns && !v.crossing)
    .sort((a, b) => b.guns - a.guns)
  for (const v of targets) {
    if (!f.damage) break
    issue(s, 'fleet.allocate', 'axis', { ship: v.name, points: Math.min(v.guns, f.damage) })
  }
}

export const fleet: PlayPack = {
  plays: [
    muster, coastal, assign, shore, sail,
    choice('fleet.recover'), choice('fleet.planChariot'), choice('fleet.plotStrike'), choice('fleet.allocate'),
    choice('fleet.troops'), choice('fleet.supplies'), choice('fleet.supplyUnit'),
    choice('fleet.load'), choice('fleet.loadUnit'), choice('fleet.unload'),
  ],
  enter(s) {
    if (!s.world) return
    if (s.phase === 'setup') setup(s)
    if (s.phase === 'fleetRepair' || s.phase === 'airMission') raids(s)
  },
  auto(s) {
    if (!s.world) return
    if (s.phase === 'fleetRepair' || s.phase === 'airMission') remainingDamage(s)
    if (s.phase === 'barrage') {
      for (const [ship, a] of Object.entries(s.registers.fleet.shore))
        if (a.roll === null) issue(s, 'fleet.shoreRoll', 'axis', { ship, roll: sequential(s) })
    }
  },
}
