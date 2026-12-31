import { rosterValues } from '../rosters.ts'
import { z } from 'zod'
import type { Game, Unit } from '../model.ts'
import { check, hex, id, order, unit, type RulePack } from '../rules.ts'
import { changeCohesion } from '../units.ts'
import { boardIndex, isCombat, occupied, recordOccupation } from '../world/board.ts'
import { approaching, captureAlone, escapeRoute, marker, vehicle } from '../world/command.ts'
import { mineEngineer } from './engineering.ts'
import { cost, distance, fighters, routePrice, routeStepSchema, type Step } from './movement.ts'
import { attachedTrucks } from './transport.ts'

type Command = {
  hex: string | null, cp: number, follow: string | null, eligible: boolean,
  reacted: boolean, retreated: boolean, retreating: boolean,
  escorts: string[],
  defending: { units: string[], distance: number } | null,
}
declare module '../model.ts' {
  interface Registers { command: Command }
}

const initial = (): Command => ({
  hex: null, cp: 0, follow: null, eligible: false,
  reacted: false, retreated: false, retreating: false, escorts: [], defending: null,
})
const present = (s: Game) => s.rommel === 'present' && s.registers.command.hex !== null
const transit = ['Tunis', 'Gabes', 'Tripoli', 'Tripolitania', 'A2802'] as const
export const commandEndpoint = z.enum(transit)
const inBox = (at: string | null) => transit.slice(0, -1).some(p => p === at)
export const mayTransfer = (s: Game) => s.phasing === 'axis' && !s.repeat && !s.registers.command.cp &&
  ((s.rommel === 'off-map' && inBox(s.registers.command.hex)) ||
   (s.rommel === 'present' && s.registers.command.hex === 'A2802'))

function grant(s: Game) {
  if (!present(s)) return
  for (const u of rosterValues(s.units)) {
    if (u.side === 'axis' && u.status === 'active' && u.hex === s.registers.command.hex &&
      !s.registers.movement.transit[u.id]) {
      u.commandBonus = true
      u.commandSaved = 0
      s.registers.command.escorts.push(u.id)
    }
  }
}

export function separate(u: Unit) {
  if (!u.commandBonus) return
  changeCohesion(u, -(u.commandSaved ?? 0))
  u.commandBonus = false
  u.commandSaved = 0
}

// Also runs after casualties, a raid, rail transport or a compulsory retreat.
function reconcile(s: Game) {
  const c = s.registers.command
  if (c.hex === null || c.retreating) return
  const together = (u: Unit) => present(s) && u.status === 'active' && u.hex === c.hex &&
    !s.registers.movement.transit[u.id]
  if (c.escorts.length) c.escorts = c.escorts.filter(key => {
    const u = s.units[key]
    if (!u?.commandBonus) return false
    if (together(u)) return true
    separate(u)
    return false
  })
  if (c.follow && (!s.units[c.follow] || !together(s.units[c.follow]))) c.follow = null
  if (s.rommel === 'lost' || (s.rommel === 'off-map' && !inBox(c.hex))) {
    delete s.registers.movement.markers[marker]
    s.registers.command = initial()
  }
}

export function canMove(s: Game) {
  if (!present(s)) return false
  if (s.phase === 'reaction') return s.phasing === 'cw' && !s.registers.command.reacted
  if (s.phase === 'retreat') return s.phasing === 'cw' && !s.registers.command.retreated
  return s.phasing === 'axis'
}

function checkApproach(s: Game) {
  if (s.phase !== 'reaction' && s.phase !== 'retreat') return
  const key = approaching(s)
  check(key, '§31 Requires a non-LRDG approach')
  const v = unit(s, key, 'cw')
  check(v.kind !== 'raider' && s.registers.recon.escort?.sas !== v.id, '§31 No reaction or retreat before an LRDG')
  check((distance(s.registers.command.hex!, v.hex) ?? 1) === 1, '§31 Approach must be adjacent')
}

const solo = z.strictObject({ path: z.array(z.lazy(() => routeStepSchema())).min(1).max(2000) })
const enemyAt = (s: Game, at: string) => rosterValues(s.units).some(u =>
  u.hex === at && u.status === 'active' && u.side === 'cw' && u.kind !== 'raider' && u.id !== s.registers.recon.escort?.sas)

function travel(s: Game, path: Step[], engineer: boolean, group: Set<string>) {
  const c = s.registers.command
  if (s.phase === 'movement') check(!s.repeat || c.eligible, '§8.23 Rommel did not finish near an enemy')
  // Price the leader's vehicle separately even when accompanying infantry.
  // It has neither a combat TOE nor a place in the unit or convoy roster.
  const truck = vehicle(c.hex!)
  const board = boardIndex(s)
  if ((s.phase === 'movement' || s.phase === 'trucks') && board.zocs(c.hex!, 'cw').length) c.cp += 2
  for (const leg of path) {
    check(!board.occupied(leg.to, 'cw').length, '§8.13 Enemy-occupied hex')
    if (board.zocs(leg.to, 'cw').length && s.phase !== 'retreat' && s.phase !== 'assault') {
      check(s.phase !== 'reaction', '§8.55 Cannot react into enemy control')
      check(board.occupied(leg.to, 'axis').some(u => isCombat(s, u)), '§10.29 Rommel needs combat support in an enemy ZOC')
    }
    c.cp += cost(s, truck, c.hex!, leg, 'standard', engineer).cp
    check(c.cp <= 60, '§31 Rommel exceeds 60 CP this stage')
    c.hex = leg.to
    s.registers.movement.markers[marker] = { hex: leg.to, terrain: leg.terrain, via: leg.via }
    recordOccupation(s, leg.to, 'axis', false)
  }
  c.follow = null
  if (s.phase === 'reaction') c.reacted = true
  if (s.phase === 'retreat') c.retreated = true
  // A round trip also separates every counter left behind.
  for (const key of c.escorts) if (!group.has(key)) separate(s.units[key])
}

const assault = z.object({ target: hex })

// R-140. Remember the defending combat counters between the assault roll
// and allocation. Morale surrender can finish the assault in the first order.
function defend(s: Game, name: string, data: unknown) {
  const c = s.registers.command
  if (!present(s) || s.phasing !== 'cw') return
  const at = c.hex!
  if (name === 'combat.assault') {
    if (assault.parse(data).target !== at) return
    const pending = s.registers.combat.pending
    const units = occupied(s, at, 'axis').filter(u => isCombat(s, u)).map(u => u.id)
    if (pending) {
      c.defending = { units, distance: pending.retreat }
      return
    }
    if (units.length) return
  } else if (name !== 'combat.resolve' || !c.defending) return
  const fight = c.defending
  c.defending = null
  const survivor = fight?.units.map(id => s.units[id]).find(u => isCombat(s, u))
  if (survivor?.hex === at) return
  if (survivor) {
    const path = fallback.parse(data).fallback.route
    check(path, '§31 A retreating stack needs a route for its commander')
    const truck = vehicle(at)
    let cp = c.cp, from = at
    for (const leg of path) {
      cp += routePrice(s, truck, from, leg, 'standard')?.cp ?? Infinity
      from = leg.to
    }
    if (cp <= 60) {
      const group = new Set(occupied(s, survivor.hex, 'axis').map(u => u.id))
      travel(s, path, false, group)
      return
    }
  }
  const escape = escapeRoute(s, fight?.distance ?? 1)
  if (escape) travel(s, escape, false, new Set())
  else s.rommel = 'lost'
}

// Read only the route fields from orders already validated by their own pack.
const route = z.array(z.lazy(() => routeStepSchema().strip())).min(1).max(2000)
const march = z.object({
  unit: id.optional(), truck: id.optional(), stack: z.array(id).max(2000).default([]),
  path: route.optional(), engineer: z.boolean().default(false),
})
const retreat = z.object({ route: route.optional() })
const fallback = z.object({ fallback: retreat })
const marches = new Set(['movement.move', 'movement.react', 'movement.withdraw', 'movement.relocate', 'transport.move'])

function convoy(s: Game, units: Unit[]) {
  return new Set(units.flatMap(u => [u.id, ...attachedTrucks(s, u).map(t => t.id)]))
}

// §13 retreats are chosen for a stack but issue one order per counter, each
// with distinct CP and breakdown costs. Settle §31 once for the whole group.
export function retreatTogether(s: Game, moving: Unit[], path: Step[], move: () => void) {
  const c = s.registers.command
  if (!c.follow || !canMove(s) || moving[0]?.side !== 'axis') return move()
  const group = convoy(s, moving)
  if (!group.has(c.follow)) return move()
  check(moving.every(u => u.hex === c.hex), '§31 Rommel and escort must start together')
  travel(s, path, false, group)
  c.retreating = true
  try {
    move()
  } finally {
    c.retreating = false
    reconcile(s)
  }
}

// Clear the bonus before testing the CP limit on a separating unit. This
// also catches a single order that travels out and back to the opening hex.
function departure(s: Game, name: string, data: unknown) {
  const c = s.registers.command
  if (!canMove(s) || c.retreating || (!c.follow && !c.escorts.length)) return
  if (!marches.has(name) && name !== 'combat.retreat') return
  const d = march.parse(data)
  if (!d.path && name !== 'combat.retreat') return // Surrender in lieu of withdrawal.
  const lead = d.unit ?? d.truck
  check(lead, '§31 A movement order needs a unit')
  const moving = [lead, ...d.stack].map(key => unit(s, key, 'axis'))
  const group = convoy(s, moving)
  if (!c.follow || !group.has(c.follow)) {
    for (const key of group) separate(s.units[key])
    return
  }
  check(moving.every(u => u.hex === c.hex), '§31 Rommel and escort must start together')
  const path = d.path ?? retreat.parse(data).route
  check(path, '§31 Include the retreat route for Rommel to follow')
  const engineer = d.engineer || moving.some(u => mineEngineer(s, u) === 'battalion')
  travel(s, path, engineer, group)
}

export const command: RulePack = {
  initial: () => ({ command: initial() }),
  orders: [
    order('command.transit', 'movement', 'axis', '8.83–89, 31', z.strictObject({ to: commandEndpoint }),
      (s, _, { to }) => {
        const c = s.registers.command
        const from = commandEndpoint.parse(c.hex)
        check(Math.abs(transit.indexOf(to) - transit.indexOf(from)) === 1, '§8.89 Move one western leg per stage')
        check(!enemyAt(s, to), '§8.13 Enemy occupies the map entry')
        c.cp = 60
        c.hex = to
        c.follow = null
        s.rommel = inBox(to) ? 'off-map' : 'present'
        if (inBox(to)) delete s.registers.movement.markers[marker]
        else {
          s.registers.movement.markers[marker] = { hex: to, terrain: 'clear', via: 'road' }
          recordOccupation(s, to, 'axis', false)
        }
      }, mayTransfer),
    order('command.accompany', ['movement', 'reaction', 'retreat', 'assault', 'trucks'], 'axis', '31',
      z.strictObject({ unit: id.nullable() }), (s, _, d) => {
        const c = s.registers.command
        if (d.unit) {
          const u = unit(s, d.unit, 'axis')
          check(u.hex === c.hex && !s.registers.movement.transit[u.id], '§31 Rommel and escort must start together')
          checkApproach(s)
        }
        c.follow = d.unit
      }, canMove),
    order('command.move', ['movement', 'reaction', 'retreat'], 'axis', '8.37, 8.55, 31', solo, (s, _, d) => {
      checkApproach(s)
      travel(s, d.path, false, new Set())
    }, canMove),
  ],
  beforeOrder: departure,
  afterOrder(s, name, data) {
    if (s.registers.command.hex === null) return
    if (name === 'transport.split') {
      // A split inherits both the original truck points and their CP history.
      const child = z.object({ id }).parse(data).id
      if (s.units[child]?.commandBonus) s.registers.command.escorts.push(child)
    }
    if (s.world && s.phase === 'assault') defend(s, name, data)
    reconcile(s)
  },
  enter(s) {
    if (s.world && s.phase === 'movement' && s.phasing === 'cw') {
      captureAlone(s)
      reconcile(s)
    }
    if (s.phase === 'reaction') s.registers.command.reacted = false
    if (s.phase === 'retreat') s.registers.command.retreated = false
    if (s.phase === 'declaration') grant(s)
    else if (s.phase === 'breakdown' && s.phasing === 'axis' && present(s)) {
      const c = s.registers.command
      c.eligible = rosterValues(s.units).some(u => u.status === 'active' && u.side === 'cw' &&
        (s.world ? isCombat(s, u) : fighters(u)) && (distance(c.hex!, u.hex) ?? Infinity) <= 2)
    }
  },
  leave(s) {
    if (s.world && ['reaction', 'movement', 'retreat', 'assault'].includes(s.phase)) captureAlone(s)
    reconcile(s)
    const c = s.registers.command
    c.follow = null
    if (s.phase === 'stageEnd') s.registers.command = { ...initial(), hex: c.hex }
  },
}
