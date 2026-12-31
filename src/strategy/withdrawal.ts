import { catalog, index } from '../calendar.ts'
import type { Decision, PlayerPort } from '../match.ts'
import type { Unit } from '../model.ts'
import { distance, isLand, place } from '../world/map.ts'

const delta = new Set([...place('alexandria'), ...place('cairo')])

// §64.75. Only release rear battalions when six weeks or less remain.
// Keep a garrison in each occupied city hex and retain all attached,
// training or transport units. A nearby threat cancels the withdrawal.
function* releases(p: PlayerPort): Generator<Decision> {
  const v = p.view(['forces', 'transport'])
  if (v.enemy.units.some(u => isLand(u.hex) && [...delta].some(h => distance(h, u.hex) <= 12))) return
  const f = v.registers.forces
  const required = new Set(Object.values(f.attached))
  for (const t of Object.values(v.registers.transport.trucks)) if (t.host) required.add(t.host)
  const groups = new Map<string, Unit[]>()
  for (const u of Object.values(v.units)) {
    const profile = f.profiles[u.id]
    if (u.status !== 'active' || !delta.has(u.hex) || u.work || u.reserve || !u.toe || 4 * u.toe < 3 * u.maxToe ||
        !['armor','infantry','gun'].includes(u.kind) || f.attached[u.id] || required.has(u.id) ||
        profile?.level !== 'battalion' || profile.specialty === 'antiAir') continue
    const group = groups.get(u.hex) ?? []
    group.push(u)
    groups.set(u.hex, group)
  }
  const defense = (u: Unit) => u.toe * (u.kind === 'armor' ? 2 : 1)
  for (const units of groups.values()) {
    units.sort((a,b) => defense(b) - defense(a))
    for (const u of units.slice(1)) {
      const order = { name: 'forces.withdraw', data: { unit: u.id } }
      if (p.validate(order).ok) yield order
    }
  }
}

export function withdrawalPlanner() {
  let key = '', orders: Iterator<Decision>
  return (p: PlayerPort, s: ReturnType<PlayerPort['status']>): Decision | undefined => {
    if (p.side !== 'cw' || s.phase !== 'reorganization' || s.stage !== 1 || s.interrupt ||
        !s.orders.includes('forces.withdraw')) return
    const remaining = index(catalog.campaign.end) + 1 - index(s)
    if (remaining < 3 || remaining > 18) return
    if (key !== String(s.turn)) {
      key = String(s.turn)
      orders = releases(p)
    }
    const order = orders.next()
    if (!order.done) return order.value
  }
}
