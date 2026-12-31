import { rosterValues } from '../rosters.ts'
import { z } from 'zod'
import { emptyStock, other, type Game, type Side, type Unit } from '../model.ts'
import { check, count, hex, id, positive, unit } from '../rules.ts'
import { addDepot } from '../rules/supply.ts'
import { assignTrucks, attachedTrucks, checkCapacity, configure } from '../rules/transport.ts'
import { assertOpeningWorks, restoreOpeningControl } from '../setup/ground.ts'
import { historicalMotorization } from '../setup/oa.ts'
import { changeOpeningSupplies, checkConvoySites, checkOpeningHost, provision, takeOpeningTrucks } from '../setup/stock.ts'
import { occupied, stackLimit, stackLoad, updateControl } from '../world/board.ts'
import { cell, isLand } from '../world/map.ts'
import { assigned } from './transport.ts'
import { play, type PlayPack } from './types.ts'

const manifest = z.strictObject({ ammo: count, fuel: count, water: count, stores: count }).partial()

const allocations = play('setup.supplies', 'setup', 'both', '59.5, 59.65, 60–63', z.strictObject({
  changes: z.array(z.strictObject({
    id: id.describe('An allocation in your openingSupplies, separate from a physical dump.'),
    hex: hex.optional().describe('A new site for a movable allocation.'),
    stock: manifest.optional().describe('Replace quantities in a pooled allocation, preserving each pool total.'),
  })).min(1).max(500),
}), (s, actor, d) => changeOpeningSupplies(s, actor, d.changes))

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

const lot = z.strictObject({ truck: id, points: positive.optional() })
const firstLine = play('setup.firstLine', 'setup', 'both', '59.42, 59.45, 32.54', z.strictObject({
  trucks: z.array(lot).min(1).max(2000), target: id, duty: z.enum(['cargo', 'infantry', 'guns', 'aa']),
}), (s, actor, data) => {
  const host = unit(s, data.target, actor)
  const groups = data.trucks.map(l => unit(s, l.truck, actor))
  check(new Set(groups).size === groups.length, '§59.42 Repeated truck group')
  checkOpeningHost(s, host, groups)
  const reg = s.registers.transport.trucks
  const chosen = groups.map((u, i) => {
    check(reg[u.id]?.duty === 'cargo', '§59.42 Dismount the current load before reallocating')
    const v = takeOpeningTrucks(s, u, data.trucks[i].points ?? u.toe)
    // The printed allotment can cover a deployment spread among several hexes.
    v.hex = host.hex
    if (data.duty === 'cargo') configure(s, v, 'cargo', host.id)
    else reg[v.id].cargo = emptyStock()
    return v.id
  })
  if (data.duty === 'cargo') return
  check(!host.motorized, '§8.91 Unit is already motorized')
  const stack = () => stackLoad(s, host.hex, occupied(s, host.hex, actor), actor)
  const old = stack()
  assigned(s, actor, { trucks: chosen, target: host.id, duty: data.duty })
  provision(s, host)
  if (isLand(host.hex)) {
    const now = stack()
    check(now.points <= Math.max(stackLimit(host.hex), old.points) &&
      (cell(host.hex).terrain === 'city' || now.companies <= Math.max(5, old.companies)),
    '§§9.16, 59.2 Motorized guns would overstack this hex')
  }
})

const dismount = play('setup.dismount', 'setup', 'both', '8.92, 32.54, 59.45', z.strictObject({
  unit: id,
}), (s, actor, data) => {
  const host = unit(s, data.unit, actor)
  const reg = s.registers.transport
  check(reg.mounts[host.id], '§8.91 Requires removable transport')
  const group = attachedTrucks(s, host).filter(u => reg.trucks[u.id].duty !== 'cargo')
  // Detach all carriers in one operation so the existing movement rules restore
  // the printed CPA and fuel rate. Keep them in the same first-line allotment.
  assignTrucks(s, actor, { trucks: group.map(u => u.id), duty: 'convoy' })
  for (const v of group) configure(s, v, 'cargo', host.id)
  provision(s, host)
  if (!s.logistics && historicalMotorization(s, host)) {
    check(!Object.keys(reg.mounts).some(key => {
      const u = s.units[key]
      return u.side === actor && u.kind === 'infantry' && !historicalMotorization(s, u)
    }), '§32.54 Dismount non-priority infantry first')
  }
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
  const from = u.hex
  const v = takeOpeningTrucks(s, u, data.points ?? u.toe)
  v.hex = data.to
  restoreOpeningControl(s, from)
  updateControl(s)
  assertOpeningWorks(s)
  checkConvoySites(s, actor)
  checkConvoySites(s, enemy)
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
  const candidates = [u, ...rosterValues(s.units).filter(v => v !== u && v.side === actor && v.hex === u.hex &&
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

export const openingStock: PlayPack = {
  plays: [load, firstLine, dismount, convoy, bonus, release, allocations],
  auto(s) {
    if (s.world && s.phase === 'setup') delete s.world.openingSupplies
  },
}
