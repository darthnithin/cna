/** Two small public-protocol clients. They never read the host's snapshot,
 * the random stream, enemy allocations, or the adjudication registry. */
import type { Config } from './gameplay.ts'
import { createMatch, type Decision, type Match, type PlayerPort } from './match.ts'
import { type Side, type Unit } from './model.ts'
import { check } from './rules.ts'
import { adjacent, distance, isLand, place } from './world/map.ts'

export type Bot = (port: PlayerPort) => Decision
export type Bots = Record<Side, Bot>
const pass = (): Decision => ({ name: 'pass' })
const mobile = ['armor', 'recce', 'infantry', 'engineer']
const via = (side: Side, scenario: string) => {
  if (side === 'axis') return place(scenario === 'graziani' ? 'sidi-barrani' : 'alexandria')[0]
  return place(['last-chance','long-retreat'].includes(scenario) ? 'mersa-matruh' : 'tobruk')[0]
}

function advance(port: PlayerPort): Decision {
  const view = port.view(['movement', 'forces'])
  const goal = via(port.side, view.scenario)
  const enemies = [...new Set(view.enemy.units.filter(u => u.kind !== 'sgsu').map(u => u.hex))]
  const nearby = (u: Unit) => Math.min(100, ...enemies.map(h => distance(u.hex, h)))
  const candidates = Object.values(view.units).filter(u =>
    u.status === 'active' && isLand(u.hex) && u.toe && u.cpa && !u.cp && !u.reserve && !u.pinned &&
    mobile.includes(u.kind) && !view.registers.movement.progress[u.id]?.stopped)
    .map(u => ({ u, score: 5 * nearby(u) + distance(u.hex, goal) + mobile.indexOf(u.kind) }))
    .sort((a, b) => a.score - b.score)
  const tried = new Set<string>()
  for (const { u } of candidates) {
    // March the attached stack once, even when several counters can lead it.
    let parent = u.id
    while (view.registers.forces.attached[parent]) parent = view.registers.forces.attached[parent]
    if (tried.has(parent)) continue
    tried.add(parent)
    const moves = port.moves(u.id)
    const rank = (h: string) => distance(h, goal) - (enemies.some(t => adjacent(h, t)) ? 2 : 0)
    moves.sort((a,b) => rank(a) - rank(b))
    for (const to of moves) {
      if (distance(to, goal) > distance(u.hex, goal)) continue
      const action = { name: 'movement.move', data: { unit: u.id, path: [to] } }
      if (port.validate(action).ok) return action
    }
  }
  return pass()
}

function barrage(port: PlayerPort): Decision {
  const view = port.view(['combat']), c = view.registers.combat
  for (const { hex, kind } of c.barrageTargets) {
    const guns = Object.values(view.units).filter(u => u.status === 'active' && u.toe > 0 &&
      !u.reserve && !u.pinned && !u.airPinned && adjacent(u.hex, hex) && c.profiles[u.id]?.barrage)
    for (const u of guns) {
      const fire = { name: 'combat.barragePlan', data: { target: { hex, kind, number: 1 }, guns: [{ unit: u.id, toe: u.toe }] } }
      if (port.validate(fire).ok) return fire
    }
  }
  return pass()
}

function recon(port: PlayerPort): Decision {
  const v = port.view(['air']), a = v.registers.air
  const targets = [...new Set(v.enemy.units.map(u => u.hex).filter(isLand))]
  if (!targets.length) return pass()
  const bases = new Set<string>()
  for (const p of Object.values(a.planes)) {
    const base = a.bases[p.base]
    if (!base || !isLand(base.hex) || bases.has(base.id) || !p.capabilities.includes('recon') ||
        !p.refitted || !p.fueled || p.reserve || p.damage || p.flight || a.squadrons[p.squadron]?.role !== 'support') continue
    const target = targets.sort((x,y) => distance(base.hex, x) - distance(base.hex, y))[0]
    if (distance(base.hex, target) > p.range) continue
    bases.add(base.id)
    const action = { name: 'air.assign', data: {
      id: 'scout:' + port.side + ':' + v.turn + ':' + v.stage, planes: [p.id], mission: 'recon', target,
    } }
    if (port.validate(action).ok) return action
    if (bases.size === 4) break
  }
  return pass()
}

/** Make use of free opening cargo room in one of the independent convoys. */
function load(port: PlayerPort): Decision {
  const v = port.view(['transport'])
  if (!v.logistics) return pass()
  const options = Object.entries(v.registers.transport.trucks)
    .filter(([id,t]) => t.duty === 'convoy' && isLand(v.units[id].hex))
    .sort(([a],[b]) => v.units[b].toe - v.units[a].toe)
  for (const [truck, t] of options.slice(0, 3)) {
    const cargo = { ...t.cargo, fuel: t.cargo.fuel + 12 }
    const action = { name: 'setup.load', data: { truck, cargo } }
    if (port.validate(action).ok) return action
  }
  return pass()
}

/** Choose a forward dump reachable by a single convoy step. The second
 * order is conditional on what survived movement, wear and interception. */
function deliver(port: PlayerPort) {
  const v = port.view(['transport', 'supply'])
  if (!v.logistics) return
  const t = v.registers.transport.trucks
  const depots = Object.values(v.depots).filter(d => d.kind === 'dump' && isLand(d.hex) &&
    v.registers.supply.room[d.id].fuel >= 12)
  const loads = Object.values(v.units).filter(u => u.status === 'active' && t[u.id]?.duty === 'convoy' &&
    t[u.id].cargo.fuel > 0 && isLand(u.hex))
  const goal = via(port.side, v.scenario)
  depots.sort((a,b) => distance(a.hex, goal) - distance(b.hex, goal) || a.stock.fuel - b.stock.fuel)
  let attempts = 0
  for (const d of depots) for (const u of loads) {
    if (!adjacent(u.hex, d.hex) || !port.moves(u.id).includes(d.hex)) continue
    const move = { name: 'transport.move', data: { truck: u.id, path: [d.hex] } }
    if (port.validate(move).ok) return { move, truck: u.id, depot: d.id }
    if (++attempts >= 3) return
  }
}

/** Pick a starting load, deliver fuel, march toward scenario objectives,
 * fly reconnaissance, fire a barrage and choose an assault. Other decisions
 * use the rules engine's compulsory effects and documented pass defaults. */
export function scriptedBot(): Bot {
  const used = new Map<string, number>()
  let delivery: ReturnType<typeof deliver>
  return port => {
    const s = port.status()
    if (s.interrupt) return pass()
    const key = [s.turn, s.stage, s.phase, port.side].join('.')
    const attempts = used.get(key) ?? 0
    used.set(key, attempts + 1)
    if (s.phase === 'setup' && !attempts && s.orders.includes('setup.load')) return load(port)
    if (s.phase === 'trucks' && s.orders.includes('transport.move')) {
      if (!attempts) {
        delivery = deliver(port)
        if (delivery) return delivery.move
      } else if (attempts === 1 && delivery) {
        const { truck, depot } = delivery
        const remaining = port.view(['transport']).registers.transport.trucks[truck]?.cargo.fuel ?? 0
        const action = { name: 'transport.unload', data: { truck, depot, resource: 'fuel', amount: Math.min(12, remaining) } }
        if (remaining && port.validate(action).ok) return action
      }
    }
    if (s.phase === 'declaration') return { name: 'declare', data: { first: port.side } }
    if (s.phase === 'organization') {
      const first = s.choices.find(c => c.name === 'select' && c.data.segment === 'water') ??
        s.choices.find(c => c.name === 'select')
      if (first) return { name: first.name, data: first.data }
    }
    if (s.phase === 'railPlan') {
      const slots = s.choices.filter(c => c.name === 'railPlan')
      if (slots.length) return { name: 'railPlan', data: slots.at(-1)!.data }
    }
    if (s.phase === 'movement' && attempts < 2 && s.orders.includes('movement.move')) return advance(port)
    if (s.phase === 'airAssignment' && !attempts && s.orders.includes('air.assign')) return recon(port)
    if (s.phase === 'barragePlan' && !attempts && s.orders.includes('combat.barragePlan')) return barrage(port)
    if (s.phase === 'assault' && !attempts && s.orders.includes('combat.assault')) {
      const targets = port.view(['combat']).registers.combat.assaultTargets
      if (targets.length) return { name: 'combat.assault', data: { target: targets.at(-1)! } }
    }
    return pass()
  }
}

export function playBots(
  config: Config, bots: Bots = { axis: scriptedBot(), cw: scriptedBot() },
  onStep?: (game: Match, side: Side, decision: Decision) => void,
): Match {
  const m = createMatch(config)
  const ports = { axis: m.port('axis'), cw: m.port('cw') }
  while (m.actor) {
    check(m.length < 500_000, 'Bot decision limit exceeded at ' + m.phase)
    const actor = m.actor
    const decision = bots[actor](ports[actor])
    try { m.submit({ ...decision, actor }) }
    catch (error) {
      const status = ports[actor].status()
      throw new Error('Bot action ' + (m.length + 1) + ' (' + actor + ' ' + decision.name +
        ') at ' + status.turn + '.' + status.stage + ' ' + status.phase, { cause: error })
    }
    onStep?.(m, actor, decision)
  }
  check(m.phase === 'finished' && m.result, 'Stopped before scoring at ' + m.phase)
  return m
}
