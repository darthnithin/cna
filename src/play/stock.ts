import { z } from 'zod'
import { emptyStock, other, type Game, type Side, type Unit } from '../model.ts'
import { check, count, hex, id, positive, unit } from '../rules.ts'
import { addDepot } from '../rules/supply.ts'
import { assignTrucks, checkCapacity, configure } from '../rules/transport.ts'
import { checkConvoySites, takeOpeningTrucks } from '../setup/stock.ts'
import { play, type PlayPack } from './types.ts'

const manifest = z.strictObject({ ammo: count, fuel: count, water: count, stores: count }).partial()

// §59.45 is a choice of opening load, never a transfer. Reissuing it replaces
// the old manifest and cannot generate stock in a dump or the vehicle's tank.
const load = play('setup.load', 'setup', 'both', '59.45, 59.66B', z.strictObject({
  truck: id, cargo: manifest,
}), (s, actor, data) => {
  const u = unit(s, data.truck, actor)
  const t = s.registers.transport.trucks[u.id]
  check(t && (t.duty === 'cargo' || (s.logistics && t.duty === 'convoy')),
    '§59.45 Select a truck group available for supplies')
  const cargo = { ...emptyStock(), ...data.cargo }
  if (!s.logistics) {
    check(t.host && !cargo.water && !cargo.stores && cargo.fuel % 3 === 0 && cargo.ammo + cargo.fuel / 3 <= u.toe,
      '§59.66B Each free attached point carries one ammunition or three fuel')
  }
  checkCapacity({ ...t, cargo }, u.toe)
  t.cargo = cargo
})

function free(s: Game, actor: Side, key: string) {
  const u = unit(s, key, actor)
  const t = s.registers.transport.trucks[key]
  check(t?.duty === 'convoy' && !t.host, '§59.43–44 Requires an unassigned second- or third-line group')
  return u
}

const convoy = play('setup.convoy', 'setup', 'both', '59.43–44, 59.63', z.strictObject({
  truck: id, to: hex, points: positive.optional(),
}), (s, actor, data) => {
  const u = free(s, actor, data.truck)
  const enemy = other(actor)
  // Check before placing the truck, as an occupying marker itself confers control.
  check(s.world!.control[data.to] !== enemy && !Object.values(s.depots).some(d => d.side === enemy && d.hex === data.to) &&
    !Object.values(s.registers.air.bases).some(b => b.side === enemy && b.hex === data.to),
    '§59.44 Enemy site')
  const v = takeOpeningTrucks(s, u, data.points ?? u.toe)
  v.hex = data.to
  checkConvoySites(s, actor)
})

// Only the dedicated air-facility allocation gets depot privileges. A general
// convoy parked at the same airfield remains part of the ordinary allocation.
function airPool(u: Unit) { return u.id.startsWith('truck:' + u.side + ':air:') }
function prefix(side: Side) { return 'bonus:' + side + ':' }

const bonus = play('setup.bonusSupply', 'setup', 'both', '59.66C', z.strictObject({
  truck: id, kind: z.enum(['regular', 'depot']),
}), (s, actor, data) => {
  const u = free(s, actor, data.truck)
  const depot = data.kind === 'depot'
  check(!s.logistics && (!depot || (s.air && airPool(u))), '§59.66C Ineligible pool for this counter')
  const reg = s.registers.transport.trucks
  // Consume the nominated group first. Fill any shortfall from unused groups
  // of the same §59.66C category already in this hex (including Tripoli).
  const candidates = [u, ...Object.values(s.units).filter(v => v !== u && v.side === actor && v.hex === u.hex &&
    v.status === 'active' && reg[v.id]?.duty === 'convoy' && airPool(v) === airPool(u))]
  let needed = depot ? 50 : 30
  const trucks: string[] = []
  for (const v of candidates) {
    const n = Math.min(v.toe, needed)
    trucks.push(takeOpeningTrucks(s, v, n).id)
    needed -= n
    if (!needed) break
  }
  check(!needed, '§59.66C Insufficient free motorization points of the same category in this hex')
  let i = 1
  while (s.depots[prefix(actor) + i]) ++i
  const target = prefix(actor) + i
  addDepot(s, { id: target, side: actor, hex: u.hex, kind: data.kind,
    stock: { ...emptyStock(), ammo: 40, fuel: depot ? 180 : 60 } })
  assignTrucks(s, actor, { trucks, duty: 'supply', target })
}, s => !s.logistics)

// A commander can revise an optional load up to confirmation. Printed supply
// counters and their entitlement to dummy markers cannot be returned.
const release = play('setup.returnSupply', 'setup', 'both', '59.66C', z.strictObject({
  depot: id,
}), (s, actor, data) => {
  const d = s.depots[data.depot]
  check(!s.logistics && d?.side === actor && d.id.startsWith(prefix(actor)), '§59.66C Select an optional supply counter')
  for (const [key, t] of Object.entries(s.registers.transport.trucks)) {
    if (t.duty === 'supply' && t.host === d.id) configure(s, unit(s, key, actor), 'convoy', null)
  }
  delete s.depots[d.id]
  --s.registers.supply.received[actor]
}, (s, side) => !s.logistics && Object.keys(s.depots).some(key => key.startsWith(prefix(side))))

export const openingStock: PlayPack = { plays: [load, convoy, bonus, release] }
