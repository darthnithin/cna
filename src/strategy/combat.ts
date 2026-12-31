import type { Decision, PlayerPort } from '../match.ts'
import type { Unit } from '../model.ts'
import type { Observation } from '../observation.ts'
import { adjacent, distance, isLand } from '../world/map.ts'
import { objectives } from './goals.ts'

const pass = { name: 'pass' }
const free = (u: Unit) => u.status === 'active' && u.toe > 0 && isLand(u.hex) &&
  !u.pinned && !u.airPinned && !u.reserve && u.cohesion > -17
type Front = Pick<Observation, 'scenario' | 'actor' | 'units' | 'enemy' | 'phasing'>

// Reserve the ammunition we can actually see in the formation. A dump can
// serve several formations. Check the chosen plan with the host for airfield
// restrictions, exact weapon lots, compulsory attacks and other obligations.
function reserves(v: Pick<Observation, 'units' | 'depots' | 'logistics' | 'air'> & {
  registers: Pick<Observation['registers'], 'forces' | 'transport' | 'supply' | 'engineering'>
}) {
  const totals = new Map<string, number>()
  const parent = v.registers.forces.attached
  const root = (id: string) => {
    while (parent[id]) id = parent[id]
    return id
  }
  function add(key: string, amount: number) {
    if (amount) totals.set(key, (totals.get(key) ?? 0) + amount)
  }
  for (const d of Object.values(v.depots)) {
    const site = v.registers.engineering.sites[d.hex]
    if (v.air && (site?.air || site?.boat) && !v.registers.supply.emergencies[d.hex]) continue
    if (d.kind === 'dump') add(d.hex, d.stock.ammo)
  }
  for (const [id, t] of Object.entries(v.registers.transport.trucks)) {
    const truck = v.units[id]
    if (t.duty === 'cargo' && t.host && truck.status === 'active' && truck.hex === v.units[t.host]?.hex)
      add(root(t.host), t.cargo.ammo)
  }
  return () => {
    const remaining = new Map(totals)
    return (u: Unit, rate: number) => {
      if (!v.logistics) return u.toe
      const id = root(u.id)
      const carried = remaining.get(id) ?? 0, local = remaining.get(u.hex) ?? 0
      const amount = Math.min(u.toe, Math.floor((u.stock.ammo + carried + local) / rate))
      const need = Math.max(0, amount * rate - u.stock.ammo)
      remaining.set(id, Math.max(0, carried - need))
      remaining.set(u.hex, local - Math.max(0, need - carried))
      return amount
    }
  }
}

function priorities(v: Front) {
  const goals = objectives(v.scenario, v.actor)
  return (hex: string) => {
    if (v.scenario === 'last-chance') return hex[0] === (v.actor === 'cw' ? 'D' : 'E') ? 14 : 6
    let weight = 0
    for (const goal of goals) {
      const d = distance(hex, goal.hex)
      if (d <= 3) weight = Math.max(weight, goal.weight / (1 + 3 * d))
    }
    return weight
  }
}

function bombard(p: PlayerPort) {
  const v = p.view(['combat','movement','transport','forces','supply','engineering']), c = v.registers.combat
  const used = new Set(c.barrages.flatMap(b => b.guns.map(g => g.unit)))
  if (c.barrages.length >= 3) return pass
  const guns = Object.values(v.units).filter(u => free(u) && c.profiles[u.id]?.barrage && !used.has(u.id))
  if (!guns.length) return pass
  const importance = priorities(v), provision = reserves(v)
  const score = (t: typeof c.barrageTargets[number]) =>
    importance(t.hex) + (v.registers.movement.hold[t.hex] ? 6 : 0) + (t.kind === 'infantry' ? 2 : 0)
  let trials = 0
  for (const { hex, kind } of c.barrageTargets.sort((a,b) => score(b) - score(a))) {
    const nearby = guns.filter(u => adjacent(u.hex, hex))
      .sort((a,b) => b.toe * c.profiles[b.id].barrage - a.toe * c.profiles[a.id].barrage)
    const battery: { unit: string, toe: number }[] = []
    const reserve = provision()
    for (const u of nearby) {
      if (battery.length && (c.positions[u.id] === 'back' ||
        battery.some(g => (u.italian || v.units[g.unit].italian) && v.units[g.unit].hex !== u.hex))) continue
      const toe = reserve(u, 4)
      if (toe) battery.push({ unit: u.id, toe })
      if (battery.length === 4 || (toe && c.positions[u.id] === 'back')) break
    }
    while (battery.length && trials++ < 5) {
      const order = { name: 'combat.barragePlan', data: { target: { hex, kind, number: 1 }, guns: battery } }
      if (p.validate(order).ok) return order
      battery.pop()
    }
    if (trials >= 5) break
  }
  return pass
}

type Role = { unit: string, target: string, close: number, anti: number }
function concentrate(p: PlayerPort) {
  const v = p.view(['combat','movement','rations','transport','forces','supply','engineering'])
  const c = v.registers.combat
  if (v.phasing !== p.side || c.submitted) return pass
  const ready = Object.values(v.units).filter(u => {
    const r = c.profiles[u.id]
    if (!free(u) || !r || c.positions[u.id] === 'back' || v.registers.rations.units[u.id]?.water === 'short') return false
    if (!u.motorized && u.cpa <= 10 && u.cp - (c.charged[u.id] ?? 0) + 5 > u.cpa * 1.5) return false
    return r.attack > 0 && !r.parenthesized || r.antiArmor > 0 && !r.parenthesizedAnti
  })
  if (!ready.length) return pass
  const importance = priorities(v), provision = reserves(v)
  const targets = new Map<string, { armor: boolean, size: number }>()
  for (const t of v.enemy.units) {
    if (t.kind === 'sgsu' || t.kind === 'recovery') continue
    const group = targets.get(t.hex) ?? { armor: false, size: 0 }
    group.size += Math.max(.5, t.stacking)
    group.armor ||= t.kind === 'armor'
    targets.set(t.hex, group)
  }

  // A face and stacking value give an estimate only. No strength, quality
  // or weapon inventory from the opposing ledger enters this calculation.
  const attacks: { score: number, orders: Role[] }[] = []
  for (const [target, estimate] of targets) {
    const value = importance(target), held = !!v.registers.movement.hold[target]
    if (!held && value < 1) continue
    const orders: Role[] = [], reserve = provision()
    let impact = 0
    for (const u of ready) {
      if (!adjacent(u.hex, target)) continue
      const r = c.profiles[u.id]
      const anti = estimate.armor && !r.parenthesizedAnti && r.antiArmor > 0 && r.antiArmor > 2 * r.attack
      if (!anti && (!r.attack || r.parenthesized)) continue
      const heavy = u.kind === 'gun' || u.kind === 'armor' || r.heavyInfantry || r.protection && !r.halftrack
      const amount = reserve(u, anti ? 3 : heavy ? 2 : 1)
      if (!amount) continue
      orders.push({ unit: u.id, target, anti: anti ? amount : 0, close: anti ? 0 : amount })
      impact += (anti ? r.antiArmor : r.attack) * amount
    }
    const odds = impact / (10 * estimate.size)
    if (!orders.length || !held && value < 6 && odds < 1) continue
    const power = (r: Role) => r.close * c.profiles[r.unit].attack + r.anti * c.profiles[r.unit].antiArmor
    orders.sort((a,b) => power(b) - power(a))
    attacks.push({ score: value + Math.min(10, odds * 3) + (held ? 3 : 0), orders })
  }
  let probes = 0
  for (const { orders } of attacks.sort((a,b) => b.score - a.score)) {
    const take = orders.slice(0, 10)
    // Try the combined force before smaller detachments. Avoid committing
    // to a series of separate piecemeal attacks on the same defended hex.
    while (take.length && probes++ < 6) {
      const action = { name: 'combat.force', data: { assignments: take } }
      if (p.validate(action).ok) return action
      take.pop()
    }
    if (probes >= 6) break
  }
  return pass
}

function occupy(p: PlayerPort) {
  const v = p.view(['movement'])
  const ranks = priorities(v)
  const m = v.registers.movement
  for (const to of m.advances.sort((a,b) => ranks(b) - ranks(a))) {
    if (v.enemy.units.some(u => u.hex === to) || Object.values(v.units).some(u => u.hex === to && free(u))) continue
    for (const id of m.eligible) {
      const u = v.units[id]
      if (!u || !free(u) || !adjacent(u.hex, to) || !p.moves(id).includes(to)) continue
      const action = { name: 'movement.move', data: { unit: id, path: [to] } }
      if (p.validate(action).ok) return action
    }
  }
  return pass
}

export function combatPlanner() {
  let lastStage = '', repeated = false, occupying = false
  return (p: PlayerPort, s: ReturnType<PlayerPort['status']>): Decision | undefined => {
    const stage = s.turn + '/' + s.stage
    if (lastStage !== stage) {
      lastStage = stage
      repeated = occupying = false
    }
    if (s.interrupt === 'fallback') {
      const v = p.view(['combat'])
      const fallback = v.registers.combat.fallback
      if (fallback && priorities(v)(fallback.target) >= 6 && fallback.hexes <= 2) {
        const stand = { name: 'combat.fallback', data: { path: [] } }
        if (p.validate(stand).ok) return stand
      }
      return pass
    }
    if (s.interrupt) return pass
    if (s.phase === 'barragePlan' && s.orders.includes('combat.barragePlan')) return bombard(p)
    if (s.phase === 'forcePlan' && s.orders.includes('combat.force')) return concentrate(p)
    if (s.phase === 'release' && !repeated && s.choices.some(c => c.name === 'repeat')) {
      const v = p.view(['movement'])
      if (v.registers.movement.advances.some(h => priorities(v)(h) >= 5)) {
        repeated = occupying = true
        return { name: 'repeat' }
      }
    }
    if (s.phase === 'movement' && occupying) return occupy(p)
  }
}
