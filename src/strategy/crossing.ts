import type { Decision, PlayerPort } from '../match.ts'
import { cell, edge, isLand, neighbors } from '../world/map.ts'
import { objectives } from './goals.ts'
import { manifest } from './supply.ts'

type Placement = { unit: string, hex: string }
type Crossing = { from: string, to: string, points: number, companies: number, units: string[] }
type Escort = { truck: string, target: string }

// §§63.41, 63.91. A three-stage scenario rewards strength across the sheet
// boundary. Assemble independent forces at open crossings. Do not tie up the
// road or run the northern minefields merely to be near the objective.
function* stage(p: PlayerPort, marches: Crossing[], escorts: Escort[]): Generator<Decision> {
  const v = p.view(['forces', 'engineering', 'transport'])
  const danger = new Set(v.enemy.units.flatMap(t => [t.hex, ...neighbors(t.hex)]))
  const occupied = new Set(Object.values(v.units).map(u => u.hex))
  const open = (h: string) => isLand(h) && !danger.has(h) && !occupied.has(h) &&
    !v.registers.engineering.sites[h]?.mine && ['clear', 'gravel', 'rough'].includes(cell(h).terrain)
  const areas = (v.deployment ?? []).map(g => ({ ids: g.unitIds, allowed: new Set(g.hexes) }))
  const goals = objectives(v.scenario, p.side).filter(g => open(g.hex))
  // Vehicles must be able to draw water when they depart. Bring a movable
  // Map D allocation to the busiest crossings. Keep a dump in place for
  // the coastal defenders. Use mobile columns elsewhere.
  const dumps = (v.openingSupplies ?? []).filter(d => d.movable && d.kind === 'dump' &&
    d.hex[0] === 'D' && d.stock.water).reverse()
  if (dumps.length) dumps.pop()
  const used = new Set<string>()
  for (const { hex } of goals.reverse()) {
    const from = neighbors(hex).find(h => h[0] === 'D' && open(h) && !used.has(h) &&
      !edge(h, hex).features.some(f => ['sea','escarpment','lake'].includes(f)))
    if (!from) continue
    used.add(from)
    marches.push({ from, to: hex, points: 0, companies: 0, units: [] })
  }
  const f = v.registers.forces
  const candidates = areas.flatMap(({ ids, allowed }) => ids.filter(id => !f.attached[id]).map(id => {
    const u = v.units[id]
    return { u, allowed, value: u.toe / Math.max(.5, u.stacking) }
  })).sort((a,b) => b.value - a.value)
  for (const { u, allowed } of candidates) {
    if (!u.cpa || !u.toe || u.status !== 'active' || u.reserve || u.work) continue
    const crossing = marches.find(c => allowed.has(c.from) && (u.stacking ? c.points + u.stacking <= 6 : c.companies < 5))
    if (!crossing) continue
    if (!u.stacking) crossing.companies++
    crossing.points += u.stacking
    crossing.units.push(u.id)
  }
  for (const c of marches) {
    const placements: Placement[] = c.units.map(unit => ({ unit, hex: c.from }))
    const action = { name: 'setup.deploy', data: { placements } }
    while (placements.length && !p.validate(action).ok) placements.pop()
    c.units = placements.map(x => x.unit)
    if (c.units.length) yield action
  }
  const columns = marches.filter(c => c.units.length)
  const changes = columns.slice(0, dumps.length)
    .map((c, i) => ({ id: dumps[i].id, hex: c.from }))
  const bring = { name: 'setup.supplies', data: { changes } }
  if (changes.length && p.validate(bring).ok) yield bring
  if (!v.logistics) return
  const pool = Object.entries(v.registers.transport.trucks).filter(([id,t]) =>
    t.duty === 'convoy' && !id.includes(':air:') && v.units[id].status === 'active')
  for (const c of columns.slice(changes.length)) {
    for (const target of c.units) {
      if (!v.units[target].motorized) continue
      const entry = pool.pop()
      if (!entry) return
      const [truck, t] = entry
      const deploy = { name: 'setup.convoy', data: { truck, to: c.from } }
      if (!p.validate(deploy).ok) continue
      yield deploy
      const load = { name: 'setup.load', data: { truck, cargo: manifest(t, v.units[truck].toe, false) } }
      if (!p.validate(load).ok) continue
      yield load
      escorts.push({ truck, target })
    }
  }
}

function* cross(p: PlayerPort, marches: Crossing[]): Generator<Decision> {
  const v = p.view([])
  for (const c of marches) {
    const group = c.units.filter(id => v.units[id]?.status === 'active' && v.units[id].hex === c.from)
    if (!group.length) continue
    const order = (ids: string[]) => ({ name: 'movement.move',
      data: { unit: ids[0], stack: ids.slice(1), path: [c.to] } })
    const action = order(group)
    if (p.validate(action).ok) yield action
    else if (group.length > 1) for (const id of group) {
      const single = order([id])
      if (p.validate(single).ok) yield single
    }
  }
}

export function crossingPlanner() {
  const marches: Crossing[] = []
  const escorts: Escort[] = []
  let opening: Iterator<Decision> | undefined
  let key = '', move: Iterator<Decision>
  return (p: PlayerPort, s: ReturnType<PlayerPort['status']>) => {
    if (s.interrupt || p.side !== 'axis') return
    if (s.phase === 'setup' && s.orders.includes('setup.deploy')) {
      opening ??= stage(p, marches, escorts)
      const action = opening.next()
      if (!action.done) return action.value
      if (marches.length) return { name: 'pass' }
    }
    if (s.phase === 'organization' && escorts.length) {
      const reorg = s.choices.find(c => c.name === 'select' && c.data.segment === 'reorganization')
      if (reorg) return { name: reorg.name, data: reorg.data }
    }
    if (s.phase === 'reorganization' && s.orders.includes('transport.assign')) {
      while (escorts.length) {
        const { truck, target } = escorts.shift()!
        const order = { name: 'transport.assign', data: { trucks: [truck], duty: 'cargo', target } }
        if (p.validate(order).ok) return order
      }
    }
    if (s.phase !== 'movement' || !s.orders.includes('movement.move')) return
    const next = s.turn + '.' + s.stage
    if (key !== next) {
      key = next
      move = cross(p, marches)
    }
    const action = move.next()
    if (!action.done) return action.value
  }
}
