import type { Decision, PlayerPort } from '../match.ts'
import type { Unit } from '../model.ts'
import type { Observation } from '../observation.ts'
import { cell, distance, edge, isLand, neighbors } from '../world/map.ts'
import { search } from '../world/paths.ts'
import { objectives, type Goal } from './goals.ts'

type Position = Pick<Observation, 'scenario' | 'actor' | 'units' | 'enemy' | 'control' | 'weather'> & {
  registers: Pick<Observation['registers'], 'forces' | 'movement' | 'engineering'>
}
const useful = new Set(['armor', 'infantry', 'recce', 'engineer', 'gun'])
type Group = { unit: Unit, root: string, strength: number, budget: number, motor: boolean }
type Assignment = { group: Group, goal: Goal, score: number }

// Only the printed map and visible markers inform the estimate. The engine
// checks each actual stack, crossing, expense, stop and reaction on its port.
function estimate(v: Position, motor: boolean, from: string, to: string) {
  const { features: f, up } = edge(from, to)
  if (f.includes('sea') || f.includes('lake')) return Infinity
  const { terrain, sheet } = cell(to)
  const works = v.registers.engineering.sites
  const road = f.includes('road') && works[from]?.road !== 'destroyed' && works[to]?.road !== 'destroyed'
  const track = f.includes('track') || f.includes('unfinished-road')
  const rain = sheet !== 'M' && v.weather[sheet as keyof Position['weather']] === 'rain'
  const rail = f.includes('railroad')
  if (terrain === 'swamp' && !road && !rail) return Infinity
  if (motor && f.includes('escarpment') && (up === to || !track)) return Infinity
  if (motor && terrain === 'marsh' && !track && !road) return Infinity
  if ((motor && f.includes('major-river') || rain && f.includes('wadi')) && !road && !rail) return Infinity
  let cp = terrain === 'mountain' ? motor ? 6 : 4
    : terrain === 'rough' || terrain === 'desert' ? motor ? 4 : 3
    : terrain === 'vegetation' ? 3 : terrain === 'city' ? motor ? .5 : 1 : 2
  if (f.includes('escarpment')) cp += motor ? 8 : up === to ? 6 : 4
  if (f.includes('slope') || f.includes('ridge')) cp += motor ? 4 : 2
  if (f.includes('wadi')) cp += motor ? 4 : 1
  if (track || road && rain) cp /= 2
  if (road && !rain) cp = motor ? .5 : 1
  const mine = works[to]?.mine
  if (mine) cp += mine.side === v.actor ? 2 : 10
  return cp
}

function groups(v: Position) {
  const seen = new Map<string, Group>()
  const parent = v.registers.forces.attached
  for (const u of Object.values(v.units)) {
    if (u.status !== 'active' || !isLand(u.hex) || !useful.has(u.kind) || !u.toe) continue
    let root = u.id
    while (parent[root]) root = parent[root]
    const group = seen.get(root) ?? { unit: u, root, strength: 0, budget: Infinity, motor: true }
    group.strength += u.toe
    group.budget = Math.min(group.budget, u.cpa - u.cp)
    group.motor &&= u.motorized
    if (group.unit.kind === 'gun' && u.kind !== 'gun') group.unit = u
    seen.set(root, group)
  }
  return [...seen.values()]
}

function rank(v: Position, goals: Goal[], tried: Set<string>, sent: Map<string, number>, enemy: Set<string>, rangeLimit: number) {
  const forces = groups(v), defenders = new Map<string, number>(), assignments: Assignment[] = []
  const crossing = v.scenario === 'last-chance', occupied = new Set(goals.map(g => g.hex))
  for (const { unit } of forces) defenders.set(unit.hex, 1 + (defenders.get(unit.hex) ?? 0))
  for (const group of forces) {
    const { unit: u, root, budget, strength } = group
    if (tried.has(root) || u.reserve || u.pinned || u.work || u.railUsed || budget < 1 ||
        v.registers.movement.progress[u.id]?.stopped || u.cohesion <= -20) continue
    if (crossing && u.hex[0] === goals[0].hex[0]) continue
    if (occupied.has(u.hex) && defenders.get(u.hex) === 1) continue
    let best: Assignment | undefined
    for (const goal of goals) {
      const h = goal.hex, range = distance(u.hex, h)
      if (!range || range > (crossing ? 32 : rangeLimit)) continue
      if (!crossing && (defenders.has(h) || v.scenario === 'brevity' && v.control[h] === v.actor && !enemy.has(h))) continue
      const attack = enemy.has(h)
      if (attack && (range === 1 || u.kind === 'gun')) continue
      const committed = sent.get(h) ?? 0
      if (!crossing && committed >= (attack ? 3 : 1)) continue
      const value = crossing ? strength : Math.sqrt(Math.min(10, strength))
      const reach = Math.min(1, budget / (2 * range))
      const score = goal.weight * value * (.5 + reach) / (2 + range + 3 * committed) * (attack ? .45 : 1)
      if (!best || score > best.score) best = { group, goal, score }
    }
    if (best) assignments.push(best)
  }
  return assignments.sort((a, b) => b.score - a.score)
}

function route(v: Position, a: Assignment, first: string[], enemy: Set<string>, exposed: Set<string>, flank = false) {
  const { group: { unit: u, budget, motor }, goal: { hex } } = a
  const attacks = enemy.has(hex)
  const destinations = new Set(attacks ? neighbors(hex) : [hex])
  const crowded = new Set<string>()
  if (attacks && flank) {
    for (const g of groups(v)) crowded.add(g.unit.hex)
    for (const h of destinations) {
      const crossing = edge(h, hex)
      if (crossing.features.includes('escarpment') && crossing.up === hex) destinations.delete(h)
    }
  }
  const allowed = (h: string) => isLand(h) && !enemy.has(h) && (v.scenario !== 'brevity' || h[0] === 'C')
  const cost = (from: string, to: string) => {
    if (from === u.hex && !first.includes(to)) return Infinity
    const threatened = exposed.has(to) && !destinations.has(to)
    return estimate(v, motor, from, to) + (threatened ? 8 : 0) + (crowded.has(to) ? 8 : 0)
  }
  // search is the generic Dijkstra routine. It receives no host state.
  const found = search([u.hex], 160, allowed, cost, destinations).hit
  if (!found) return []
  const path: string[] = []
  let from = u.hex, room = budget
  for (const to of found.path) {
    const cp = estimate(v, motor, from, to)
    if (cp > room && path.length) break
    room -= cp
    path.push(to)
    if (exposed.has(to) || v.registers.engineering.sites[to]?.mine) break
    from = to
  }
  return path
}

export function marchPlanner(posts?: ReadonlySet<string>, plan: 'standard' | 'screen' | 'concentrate' | 'race' = 'standard') {
  let key = '', goals: Goal[] = [], limit = 0
  const tried = new Set<string>(), sent = new Map<string, number>()
  return (p: PlayerPort): Decision => {
    const s = p.status()
    const next = [s.turn, s.stage, s.actor].join('/')
    if (key !== next) {
      key = next
      tried.clear()
      sent.clear()
      const { scenario } = p.view([])
      goals = objectives(scenario, p.side)
      if (plan === 'concentrate' || plan === 'race') goals = goals.filter(g => g.weight >= 14)
      limit = scenario === 'last-chance' ? 36 : scenario === 'brevity' ? 12 : 6
    }
    if (limit-- <= 0) return { name: 'pass' }
    const v = p.view(['forces', 'movement', 'engineering'])
    if (plan === 'screen' && v.scenario === 'last-chance' && v.actor === 'axis') {
      // Do not give an enemy formation already over the border a clear
      // path inland. Keep the defenders between it and the coastal road.
      const threats = new Set(v.enemy.units.flatMap(u => neighbors(u.hex)))
      for (const g of groups(v)) if (threats.has(g.unit.hex)) tried.add(g.root)
    }
    // Preserve supplies sent to garrisons, even with a larger force sharing
    // the hex. Release the duty if the counter leaves the objective.
    if (posts) for (let id of posts) {
      if (!goals.some(g => g.hex === v.units[id]?.hex)) continue
      while (v.registers.forces.attached[id]) id = v.registers.forces.attached[id]
      tried.add(id)
    }
    const enemy = new Set(v.enemy.units.filter(u => u.kind !== 'sgsu').map(u => u.hex))
    if (plan === 'concentrate' || plan === 'race') {
      const line = new Set(goals.filter(g => enemy.has(g.hex)).flatMap(g => neighbors(g.hex)))
      for (const g of groups(v)) if (line.has(g.unit.hex)) tried.add(g.root)
    }
    const exposed = new Set([...enemy].flatMap(h => neighbors(h)))
    let searches = 0
    for (const choice of rank(v, goals, tried, sent, enemy, plan === 'race' ? 120 : 60)) {
      const { group: { unit: u, root }, goal } = choice
      tried.add(root)
      const options = p.moves(u.id)
      if (!options.length) continue
      if (++searches > 6) break
      const path = route(v, choice, options, enemy, exposed, plan === 'concentrate')
      if (!path.length) continue
      for (let n = path.length; n; n = Math.floor(n / 2)) {
        const order = { name: 'movement.move', data: { unit: u.id, path: path.slice(0, n) } }
        if (p.validate(order).ok) {
          sent.set(goal.hex, 1 + (sent.get(goal.hex) ?? 0))
          return order
        }
      }
    }
    return { name: 'pass' }
  }
}
