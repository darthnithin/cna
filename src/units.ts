import { z } from 'zod'
import { emptyStock, unitKinds, type Game, type Side, type Unit } from './model.ts'
import { check, count, hex, id, order, positive, unit, type RulePack } from './rules.ts'

const quantity = z.number().min(0).max(1_000_000)
export const unitSchema = z.strictObject({
  id, kind: z.enum(unitKinds), hex, cpa: count.max(1000), toe: positive, maxToe: positive.optional(),
  cohesion: z.number().min(-1000).max(10).default(0), morale: z.int().min(-10).max(10).default(0),
  stacking: quantity.default(1), motorized: z.boolean().optional(), fuelRate: quantity.optional(),
  italian: z.boolean().default(false),
  stock: z.strictObject({ fuel: quantity, ammo: quantity, water: quantity, stores: quantity }).partial().default({}),
})

export function makeUnit(side: Side, data: unknown): Unit {
  const spec = unitSchema.parse(data)
  const maxToe = spec.maxToe ?? spec.toe
  check(maxToe >= spec.toe, 'Strength exceeds the authorized TOE')
  check(!spec.italian || side === 'axis', 'Italian units belong to the Axis')
  return {
    ...spec, side, maxToe, fuelRate: spec.fuelRate ?? (['truck', 'armor', 'gun', 'recce', 'recovery'].includes(spec.kind) || spec.motorized ? 1 : 0), stock: { ...emptyStock(), ...spec.stock },
    motorized: spec.motorized ?? (spec.cpa > 10 || ['truck', 'recovery', 'armor'].includes(spec.kind)),
    status: 'active', cp: 0, reserve: 0, released: 0, freshRelease: false, offensiveAssaults: 0,
    railUsed: false, work: null, pinned: false, engaged: false, airPinned: false, airLift: null,
  }
}

export function changeCohesion(u: Unit, amount: number) {
  check(Number.isFinite(amount), 'Invalid cohesion adjustment')
  if (amount > 0 && u.railUsed) return // September errata 8.73
  u.cohesion = Math.min(10, u.cohesion + amount)
}

export function lose(u: Unit, toe: number) {
  check(Number.isSafeInteger(toe) && toe >= 0 && toe <= u.toe, 'Invalid TOE loss for ' + u.id)
  u.toe -= toe
  if (!u.toe) u.status = 'eliminated'
}

/** §§6.11–26. Charge only the newly incurred excess, even between player turns. */
export function spend(u: Unit, cp: number, forced = false, nonPhasing = false) {
  check(u.status === 'active' && cp >= 0 && Number.isFinite(cp), 'Invalid CP expenditure for ' + u.id)
  if (cp === 0) return
  const allowance = u.cpa === 0 && u.kind === 'gun' ? 10 : u.cpa
  const total = u.cp + cp
  if (!forced) {
    check(u.cohesion > -26, '§6.26 Disorganization prevents action by ' + u.id)
    check(u.airLift !== 'landed', '§42.34 Personnel already transported by air')
    if (u.rationLimited || u.airLift === 'dropped') check(total <= allowance, '§§42, 51–52 May not exceed CPA')
    if (u.released) check(total <= Math.floor(allowance / u.released), '§18 Released reserve exceeded its allowance')
    if (u.airPinned) check(total <= Math.floor(allowance / 2), '§41.91 Air pin limits CPs')
    if (!nonPhasing && !u.motorized && allowance <= 10) check(total <= 1.5 * allowance, '§8.17 Voluntary expenditure exceeds 150% CPA')
  }
  changeCohesion(u, -Math.max(0, total - Math.max(allowance, u.cp)))
  u.cp = total
}

const selection = z.strictObject({ units: z.array(id).min(1).max(2_000) })
export const units: RulePack = {
  orders: [
    order('unit.add', 'setup', 'both', '3, 4, 8.86, 59', unitSchema, (s, actor, spec) => {
      check(spec.kind !== 'raider', '§27 Use recon.form to create a raiding party')
      check(!Object.hasOwn(s.units, spec.id), 'Unit already registered')
      s.units[spec.id] = makeUnit(actor, spec)
    }),
    order('reserve.designate', 'reserve', 'active', '18.1', selection, (s, actor, data) => {
      for (const key of data.units) {
        const u = unit(s, key, actor)
        check(u.kind !== 'raider' && !u.reserve && !u.released, '§18.1 Unit already designated')
        u.reserve = 1
      }
    }),
    order('reserve.release', 'release', 'active', '18.2', selection, (s, actor, data) => {
      for (const key of data.units) {
        const u = unit(s, key, actor)
        check(u.reserve === (s.repeat ? 2 : 1), '§18.2 Unit unavailable for this release')
        u.released = u.reserve
        u.reserve = 0
        u.freshRelease = true
      }
    }),
    // A table may be using physical counters for part or all of the force.
    order('table.combat', ['antiArmor', 'assault'], 'both', '16.21', z.strictObject({}), (s, actor) => {
      s.fought[actor] = true
    }),
    order('table.bombard', ['airMission', 'barrage'], 'both', '16.21', z.strictObject({ hex }), (s, _, data) => {
      if (!s.bombarded.includes(data.hex)) s.bombarded.push(data.hex)
    }),
    order('table.axisPresence', ['setup', 'arrivals', 'stageEnd'], 'referee', '7.2, 31',
      z.strictObject({ german: z.boolean(), rommel: z.enum(['off-map', 'present', 'lost']) }),
      (s, _, d) => {
        check(!d.german || s.turn >= 21, '§4.43b German combat troops have not arrived')
        check(d.rommel === 'off-map' || s.turn > 20 || (s.turn === 20 && s.stage >= 2), '§4.43b Rommel has not arrived')
        check(s.rommel !== 'lost' || d.rommel === 'lost', '§27.6 Rommel is out of play')
        check(s.rommel !== 'away', '§31 Rommel away for this turn')
        s.german = d.german
        s.rommel = d.rommel
      }),
  ],
  leave(s) {
    if (s.phase === 'release' && !s.repeat) {
      for (const u of Object.values(s.units)) if (u.side === s.phasing && u.reserve === 1) u.reserve = 2
    }
    if (s.phase === 'movement') {
      for (const u of Object.values(s.units)) if (u.side === s.phasing) u.freshRelease = false
    }
  },
}

export function endStage(s: Game) {
  for (const u of Object.values(s.units)) {
    if (u.status === 'active' && u.cp === 0 && !u.noRest && u.work !== 'training' && u.cohesion < 0)
      changeCohesion(u, Math.min(5, -u.cohesion))
    u.cp = u.reserve = u.released = u.offensiveAssaults = 0
    u.freshRelease = u.railUsed = u.engaged = u.pinned = u.airPinned = false
    u.work = u.airLift = null
  }
  s.phasing = s.first = null
  s.repeat = false
  s.fought = { axis: false, cw: false }
  s.bombarded = []
}
