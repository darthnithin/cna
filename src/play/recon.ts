/** Command decisions for §§16 and 27. Routes, target eligibility, losses and
 * restricted disclosures are derived here from the active map and counters. */
import { rosterValues } from '../rosters.ts'
import { copyGame } from '../copy.ts'
import { z } from 'zod'
import { other, supplies, type Game, type Side, type Unit } from '../model.ts'
import { index } from '../calendar.ts'
import { roll } from '../random.ts'
import { issue, ready } from '../registry.ts'
import { check, count, hex, id, positive, unit } from '../rules.ts'
import { grounded } from '../rules/air.ts'
import { isCommando } from '../rules/forces.ts'
import { routePrice } from '../rules/movement.ts'
import { pipelineAt } from '../rules/rations.ts'
import { convoyMembers, raiderKey, recon as rules, type Observation } from '../rules/recon.ts'
import { unlimitedBase } from '../rules/supply.ts'
import { firstLine, truckType } from '../rules/transport.ts'
import { counterBlocks, counterProfile, oaCounters } from '../setup/oa.ts'
import { boardIndex, controlled, hostileZone, isCombat, occupied, routeStep, routeSteps } from '../world/board.ts'
import { adjacent, cell, distance, isLand, neighbors } from '../world/map.ts'
import { trace } from '../world/paths.ts'
import { play, type Play, type PlayPack } from './types.ts'

type Intel = Observation & { turn: number, stage: number }
type RaidReport = {
  turn: number, stage: number, unit: string, hex: string, kind: string,
  lost: boolean, result: string,
}
type Mission = { patrols: Record<string, Intel>, raid: RaidReport | null }
declare module '../model.ts' {
  interface World { reconnaissance?: Partial<Record<Side, Mission>> }
}

function log(s: Game, actor: Side) {
  const sides = s.world!.reconnaissance ??= {}
  return sides[actor] ??= { patrols: {}, raid: null }
}

const byId = (a: { id: string }, b: { id: string }) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0
const names = z.array(id).max(2_000).refine(list => new Set(list).size === list.length, 'Duplicate ID')
const combat = (u: Unit) => u.toe > 0 && ['recce', 'armor', 'infantry', 'gun'].includes(u.kind)

function choice<T extends z.ZodType>(name: string, schema: T,
  run: (s: Game, actor: Side, d: z.output<T>) => void,
  eligible: (s: Game, actor: Side) => boolean = () => true,
): Play {
  const rule = rules.orders.find(o => o.name === name)
  check(rule && rule.role !== 'referee', 'No matching reconnaissance operation')
  const available = (s: Game, actor: Side) => !!s.world && ready(s, rule, actor) && eligible(s, actor)
  return play(name, rule.phases, rule.role, rule.rule, schema, (s, actor, d) => {
    check(available(s, actor), '§' + rule.rule + ' ' + name + ' unavailable')
    run(s, actor, d)
  }, available)
}

// §16.11 and E-010. A mixed armored battalion may contribute only the
// eligible component of its current equipment, never its full nominal TOE.
const lightTanks = {
  L6: 'weapon:it:l-6-40', CV33: 'weapon:it:cv-33-l3-35',
  MkVI: 'weapon:cw:mark-vi-light', Stuart: 'weapon:cw:stuart-m3', PzI: 'weapon:de:pz-i',
} as const
const equipment = z.enum(['CV33', 'L6', 'MkVI', 'Stuart', 'PzI'])
const detach = z.strictObject({ unit: id, points: positive.max(2), equipment: equipment.optional() })

function prepare(s: Game, actor: Side, target: string, parties: z.output<typeof detach>[]) {
  const routes = new Map<string, Unit[]>()
  for (const party of parties) {
    const u = unit(s, party.unit, actor)
    check(!u.work && !s.registers.prisoners.guards[u.id], '§§16.11, 17, 28 Unavailable for patrol')
    const origin = routes.get(u.hex) ?? []
    origin.push(u)
    routes.set(u.hex, origin)
  }
  const paths = new Map<string, number>()
  for (const [from, units] of routes) {
    const path = trace(s, actor, from, target, 5, 'patrol', units)
    check(path, '§§16.17, 16.22 No clear patrol path within five hexes')
    paths.set(from, path.cost)
  }
  const commitments = s.registers.recon.committed
  const selected: { u: Unit, model: string | null }[] = []
  const orders = parties.map(p => {
    const u = s.units[p.unit]
    const base = { unit: u.id, points: p.points, clearPath: true, distance: paths.get(u.hex)! }
    if (u.kind === 'armor' || u.kind === 'hq') {
      const blocks = counterBlocks(s, u)
      const used = commitments[u.id] ??= {}
      const selectedType = (p.equipment ? [p.equipment] : equipment.options).find(e => {
        const model = lightTanks[e]
        const n = blocks.reduce((sum, b) => sum + (b.model === model ? b.points : 0), 0)
        return n >= p.points + (used[model] ?? 0)
      })
      check(selectedType, '§16.11 Not enough eligible light tanks of that type')
      const model = lightTanks[selectedType]
      used[model] = (used[model] ?? 0) + p.points
      for (let i = 0; i < p.points; i++) selected.push({ u, model })
      return { ...base, equipment: selectedType }
    }
    check(!p.equipment, '§16.11 Tank type is only for armored units')
    for (let i = 0; i < p.points; i++) selected.push({ u, model: null })
    return u.kind === 'infantry' && s.registers.combat.profiles[u.id]?.halftrack
      ? { ...base, equipment: 'mechanized' } : base
  })
  return { orders, selected }
}

const patrol = choice('recon.patrol', z.strictObject({
  target: hex, parties: z.array(detach).min(1).max(3), ignore: names.default([]),
}), (s, actor, d) => {
  const foe = other(actor)
  const { orders, selected } = prepare(s, actor, d.target, d.parties)
  issue(s, 'recon.patrol', actor, { target: d.target, parties: orders, ignore: d.ignore })
  issue(s, 'recon.contact', foe, {})
  const book = s.registers.recon
  const p = book.patrol!
  p.scoutModels = selected.map(x => x.model)
  const survival = p.combat ? roll(s) : undefined
  const adjusted = (survival ?? 0) - Number(selected.every(x => x.u.kind === 'recce'))
  const losses = Math.min(selected.length, adjusted === 6 ? 2 : adjusted >= 4 ? 1 : 0)
  issue(s, 'recon.observe', actor, {
    ...(survival ? { survival } : {}), ...(losses < selected.length ? { intel: roll(s) } : {}),
  })
  if (p.step === 'report') {
    const dummy = p.dummy ? book.dummies[d.target].claim : undefined
    const units = p.candidates.map(key => s.units[key]).sort((a, b) => a.toe - b.toe || byId(a, b))
      .slice(0, p.required - Number(!!dummy)).map(u => ({
        unit: u.id, estimate: Math.max(1, Math.round(u.toe / 5) * 5),
      }))
    issue(s, 'recon.report', foe, { units, ...(dummy ? { dummy } : {}) })
  }
  issue(s, 'recon.objective', actor, { roll: roll(s) })
  if (p.step === 'loss') {
    const [victim] = p.objectives.map(key => s.units[key]).sort((a, b) => b.toe - a.toe || byId(a, b))
    issue(s, 'recon.loss', foe, { unit: victim.id })
  }
  log(s, actor).patrols[d.target] = { turn: s.turn, stage: s.stage, ...book.lastPatrol! }
}, (s, actor) => !s.fought[actor])

const dummy = choice('recon.dummy', z.strictObject({
  formation: id, designation: id, strength: count, source: id.optional(),
}), (s, actor, { formation, source, designation, strength }) => {
  const u = unit(s, formation, actor)
  issue(s, 'recon.dummy', actor, { formation, source, includesItalians: false })
  s.registers.recon.dummies[u.hex].claim = { designation, estimate: strength }
})

function freeSlot(s: Game, actor: Side) {
  for (const slot of actor === 'axis' ? [1] : [1, 2]) {
    const key = raiderKey(s, actor, slot)
    const old = s.registers.recon.raiders[key]
    if (!s.units[key] || (old?.replaceAt && old.replaceAt <= index(s))) return slot
  }
}
const form = choice('recon.form', z.strictObject({ from: id, slot: positive.max(2).optional() }),
  (s, actor, d) => {
    const u = unit(s, d.from, actor)
    const oa = oaCounters.get(u.id)
    const armored = oa?.vehicle === 'armoured-car' || oa?.vehicle === 'armoured-recce'
    const basic = s.registers.forces.profiles[u.id]?.basic ?? oa?.basic_morale ?? u.morale
    check(actor === 'cw' || (!u.italian && armored), '§27.2 DSA requires an armored German parent')
    check(u.morale >= basic, '§27.12 Finish training before detaching a raider')
    issue(s, 'recon.form', actor, { ...d, slot: d.slot ?? freeSlot(s, actor), veteran: true, ...(armored ? { armored: true } : {}) })
  }, (s, actor) => s.phase === 'reorganization' && !!freeSlot(s, actor) &&
    Object.values(s.units).some(u => u.side === actor && !u.italian && u.kind === 'recce' && u.status === 'active'))

function ownRaiders(s: Game, actor: Side) {
  return Object.keys(s.registers.recon.raiders).map(key => s.units[key])
    .filter(u => u.side === actor && u.status === 'active').sort(byId)
}

function spotOpportunities(s: Game, actor: Side) {
  if (s.phase !== 'movement' || s.phasing !== actor) return []
  return s.registers.recon.entered.flatMap(k => {
    const v = s.units[k]
    if (v?.status !== 'active' || v.side !== actor || !combat(v) || s.registers.recon.spotters.includes(k)) return []
    return ownRaiders(s, other(actor)).filter(u => u.hex === v.hex).map(u => ({ unit: k, raider: u.id }))
  })
}

const spot = choice('recon.spot', z.strictObject({ unit: id, raider: id }), (s, actor, d) => {
  check(spotOpportunities(s, actor).some(x => x.unit === d.unit && x.raider === d.raider),
    '§27.44 Only a combat unit just entering the raider hex can search')
  issue(s, 'recon.spot', actor, { ...d, entered: true, roll: roll(s) })
}, (s, actor) => !!spotOpportunities(s, actor).length)

// §27.35. A weekly issue comes only from this hex. A mobile party can stop
// at a well during the movement phase and resume after drawing.
function service(s: Game, u: Unit, optional: boolean) {
  const party = s.registers.recon.raiders[u.id]
  const stocks = Object.values(s.depots).filter(d => d.side === u.side && d.hex === u.hex && d.kind === 'dump')
  const stock = (k: 'ammo' | 'water' | 'fuel') => unlimitedBase(s, u.side, u.hex) ? Infinity :
    stocks.reduce((sum, d) => sum + d.stock[k], 0)
  const provisions = !party.supplied && stock('ammo') >= 1 && stock('fuel') >= 2
  const w = s.registers.rations.wells[u.hex]
  const well = w?.kind === 'bir' || w?.kind === 'oasis' ? w : null
  const canStop = (s.phase !== 'movement' && s.phase !== 'reaction') || u.cp + 1 <= 50
  const usable = canStop && well && !well.drawn && !((well.depleted || well.poisoned) && well.secretTo !== other(u.side))
  const water = party.water ? null : stock('water') > 0 ? 'dump' : usable ? well.kind : null
  if (!water && !provisions) {
    check(optional, '§27.35 Nothing can be issued here')
    return
  }
  issue(s, 'recon.resupply', u.side, { unit: u.id, provisions, ...(water ? { water } : {}) })
}

const resupply = choice('recon.resupply', z.strictObject({ unit: id }), (s, actor, d) => {
  const u = unit(s, d.unit, actor)
  check(s.registers.recon.raiders[u.id], '§27.35 Select a raider')
  service(s, u, false)
}, (s, actor) => ownRaiders(s, actor).some(u => {
  const r = s.registers.recon.raiders[u.id]
  return !r.water || !r.supplied
}))

const path = z.array(z.union([hex, z.strictObject({
  to: hex, via: z.enum(['open', 'road', 'track', 'railroad', 'unfinished']).optional(),
})])).max(100)

function legs(s: Game, actor: Side, initial: string, steps: z.output<typeof path>) {
  let from = initial
  const result = []
  check(s.world && isLand(from), '§27.32 Start on a land hex')
  const board = boardIndex(s)
  for (const input of steps) {
    const step = typeof input === 'string' ? { to: input } : input
    const leg = routeStep(s, from, step.to, step.via)
    const enemyControl = board.hostileZone(step.to, actor)
    result.push({ ...leg, enemyControl })
    from = leg.to
  }
  return result
}

function encounters(s: Game, route: ReturnType<typeof legs>, trial = false) {
  const result = []
  for (const leg of route) {
    const spotting = leg.enemyControl ? (trial ? 3 : roll(s)) : undefined
    result.push({ ...leg, spotting })
    if (spotting === 6) break
  }
  return result
}

const react = choice('recon.react', z.strictObject({ unit: id, path: path.min(1) }), (s, actor, d) => {
  const u = unit(s, d.unit, actor)
  const trigger = s.registers.movement.trigger
  const approached = trigger && adjacent(s.units[trigger.mover].hex, u.hex)
  issue(s, 'recon.react', actor, {
    unit: u.id, path: legs(s, actor, u.hex, d.path), ...(approached ? { approached: true } : {}),
  })
}, (s, actor) => ownRaiders(s, actor).some(u => {
  const t = s.registers.movement.trigger
  return s.registers.recon.raiders[u.id].reaction || !!(t && adjacent(s.units[t.mover].hex, u.hex))
}))

const convoy = z.strictObject({ kind: z.literal('convoy'), cargo: z.enum(supplies).optional() })
const planeType = z.enum(['fighter', 'fighterBomber', 'bomber', 'dive', 'recon', 'transport'])
const objective = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('pipeline') }),
  z.strictObject({ kind: z.literal('rommel') }),
  z.strictObject({ kind: z.literal('dump') }),
  z.strictObject({
    kind: z.literal('air'), target: z.enum(['field', 'planes', 'both']), priority: z.array(planeType).max(6).default([]),
  }),
  convoy,
])

function casualties(s: Game, side: Side, h: string, percent: number, sas = false, priority: string[] = []) {
  const air = s.registers.air
  const planes = rosterValues(air.planes).filter(p => p.side !== side && grounded(p) &&
    air.bases[p.base]?.hex === h && (sas || p.kind !== 'boat'))
  check(planes.length, '§27.54 No eligible aircraft on the ground')
  const rank = new Map(priority.map((key, i) => [key, i]))
  planes.sort((a, b) => (rank.get(a.kind) ?? Infinity) - (rank.get(b.kind) ?? Infinity) || byId(a, b))
  const groups = new Map<string, typeof planes>()
  for (const p of planes) {
    const key = sas ? p.kind + '/' + p.model : 'all'
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(p)
  }
  return [...groups.values()].flatMap(group => group.slice(0, Math.ceil(group.length * percent / 100)).map(p => p.id))
}

function convoyRoll(s: Game, actor: Side, h: string, d: z.output<typeof convoy>, intercept: boolean, trial: boolean) {
  const t = s.registers.transport
  const current = t.lastConvoy
  const types = { light: 1, medium: 2, heavy: 3 }
  const [victim] = occupied(s, h, other(actor)).filter(u => u.kind === 'truck' &&
    !firstLine(s, u) && (!intercept || current?.truck === u.id))
    .sort((a, b) => types[truckType(s, a)] - types[truckType(s, b)] || byId(a, b))
  check(victim, '§27.57 No eligible convoy at destination')
  const truck = victim.id
  // Even certain counterfire must not allow an illegal escape route.
  if (trial) return { kind: d.kind, truck, replacements: 'none' as const, roll: 3 }
  const replacements = current?.truck === truck ? current.replacements : 'none'
  const cargo = d.cargo && t.trucks[truck]?.cargo[d.cargo] > 0 ? d.cargo : undefined
  if (replacements === 'all') return { kind: d.kind, truck, replacements }
  const die = roll(s)
  return {
    kind: d.kind, truck, replacements, roll: die, ...(cargo ? { cargo } : {}),
    ...(die === 6 && replacements === 'some' ? { counterfire: roll(s) } : {}),
  }
}

// The low-level operation atomically applies the movement, encounter, raid
// and any losses. No dice, strength, guards or city flags enter the play API.
function attack(s: Game, actor: Side, h: string, d: z.output<typeof objective>, intercept: boolean, trial = false) {
  check(cell(h).terrain !== 'city', '§27.91 A major city cannot be raided')
  const guards = occupied(s, h, other(actor)).filter(combat)
  const die = () => trial ? 3 : roll(s)
  const pair = (): [number, number] => [die(), die()]
  switch (d.kind) {
    case 'pipeline': {
      check(pipelineAt(s, h), '§27.52 No intact pipeline here')
      return { kind: d.kind, pipePresent: true, roll: die() }
    }
    case 'rommel':
      check(s.registers.command.hex === h, '§27.62 No Rommel counter here')
      return { kind: d.kind, rommelHere: true, dice: pair() }
    case 'air': {
      const field = d.target === 'planes' ? undefined : die()
      const planes = d.target === 'field' ? undefined : die()
      return {
        kind: d.kind, ...(field ? { field } : {}),
        ...(planes ? { planes, victims: casualties(s, actor, h, planes <= 2 ? 10 : 0, false, d.priority) } : {}),
      }
    }
    case 'convoy':
      return convoyRoll(s, actor, h, d, intercept, trial)
    case 'dump': {
      const dump = Object.values(s.depots).filter(x => x.side !== actor && x.hex === h).sort(byId)[0]
      check(dump, '§27.55 No enemy supply counter here')
      const strength = Math.round(guards.reduce((n, u) => n +
        (s.registers.prisoners.guards[u.id] ? 1 : (counterProfile(s, u)?.defense ?? 0) * u.toe), 0))
      const dice = guards.length ? pair() : null
      const proceed = dice ? dice[0] + dice[1] >= strength : dump.kind !== 'dummy'
      return {
        kind: d.kind, depot: dump.id, ...(dice ? { guards: { strength, dice } } : {}),
        ...(proceed ? { roll: die() } : {}),
      }
    }
  }
}

function record(s: Game, u: Unit, h: string, kind: string, result: string) {
  log(s, u.side).raid = {
    turn: s.turn, stage: s.stage, unit: u.id, hex: h, kind, lost: u.status !== 'active', result,
  }
}

function sortie(s: Game, actor: Side, key: string, route: z.output<typeof path>,
  target?: z.output<typeof objective>, leave?: z.output<typeof path>) {
  const u = unit(s, key, actor)
  const party = s.registers.recon.raiders[key]
  check(party, '§27 Requires a desert raider')
  const last = route.at(-1)
  const destination = typeof last === 'string' ? last : (last?.to ?? u.hex)
  if (leave) {
    const truck = s.registers.transport.lastConvoy?.truck
    check(truck && s.units[truck].hex === destination, '§27.59 Intercept the moving convoy')
  }
  if (s.logistics && !party.supplied && !leave) service(s, u, true)
  const planned = legs(s, actor, u.hex, route)
  const escape = leave && legs(s, actor, destination, leave)
  const order = leave ? 'recon.intercept' : 'recon.move'
  // §§27.41–43, 27.59. Legality cannot depend on whether a spotting die
  // or counterfire prevents reaching a later leg. Exercise the same CP,
  // occupation, escort and objective guards on a disposable game with
  // successful passage before exposing the order to any random event.
  if (planned.some(step => step.enemyControl) || escape?.length) {
    const raid = target && attack(s, actor, destination, target, !!leave, true)
    issue(copyGame(s), order, actor, {
      unit: key, path: encounters(s, planned, true), ...(raid ? { raid, outsideMajorCity: true } : {}),
      ...(escape ? { escape: encounters(s, escape, true) } : {}),
    })
  }
  const steps = encounters(s, planned)
  const h = steps.at(-1)?.to ?? u.hex
  // A spotted party never reaches its objective. Do not spend random
  // numbers on subsequent legs, on an attack, or on the return trip.
  if (steps.at(-1)?.spotting === 6) {
    issue(s, order, actor, {
      unit: key, path: steps, ...(leave ? { outsideMajorCity: true } : {}),
    })
    record(s, u, h, 'spotting', 'Spotted')
    return
  }
  const raid = target ? attack(s, actor, h, target, !!leave) : null
  const dummy = raid && 'depot' in raid && s.depots[raid.depot]?.kind === 'dummy'
  const counterfire = raid && 'replacements' in raid && (raid.replacements === 'all' ||
    ('counterfire' in raid && (raid.counterfire ?? 0) >= 5))
  const near = !leave && Object.values(s.units).some(v =>
    v.side !== actor && isCombat(s, v) && distance(h, v.hex) <= 2)
  issue(s, order, actor, {
    unit: key, path: steps, ...(near ? { near } : {}), ...(raid ? { raid, outsideMajorCity: true } : {}),
    ...(escape && !counterfire ? { escape: encounters(s, escape) } : {}),
  })
  if (!target || !raid) return
  let result = 'No damage'
  if (target.kind === 'pipeline' && !pipelineAt(s, h)) result = 'Pipeline cut'
  if (target.kind === 'rommel') {
    if (s.rommel === 'lost') result = 'Rommel removed'
    else if (s.registers.recon.wounded?.through === s.turn + 2) result = 'Rommel wounded'
  }
  if (target.kind === 'air' && 'victims' in raid && raid.victims?.length) result = 'Aircraft destroyed'
  if (target.kind === 'air' && 'field' in raid && raid.field && raid.field <= 2)
    result = 'Airfield damaged' + (result === 'Aircraft destroyed' ? ' and aircraft destroyed' : '')
  if (target.kind === 'dump' && 'depot' in raid && dummy && !s.depots[raid.depot]) result = 'Dummy revealed'
  else if ('roll' in raid && raid.roll && raid.roll <= 2)
    result = target.kind === 'convoy' ? 'Truck destroyed' : target.kind === 'dump' ? 'Supplies destroyed' : result
  record(s, u, h, target.kind, result)
}

const move = choice('recon.move', z.strictObject({ unit: id, path: path.default([]), raid: objective.optional() }),
  (s, actor, d) => sortie(s, actor, d.unit, d.path, d.raid),
  (s, actor) => !!ownRaiders(s, actor).length)

// §27.59. Check reachability in CP, including inexpensive roads. No ZOC die is
// consumed until the raider actually commits to one of the routes.
function interception(s: Game, moving?: Unit) {
  const current = s.registers.transport.lastConvoy
  if (!s.world || !s.logistics || s.phase !== 'trucks' || !s.phasing) return null
  const t = moving ?? (current && s.units[current.truck])
  if (!t || t.side !== s.phasing || t.status !== 'active' || t.kind !== 'truck' ||
      firstLine(s, t) || !isLand(t.hex) || cell(t.hex).terrain === 'city') return null
  const actor = other(t.side)
  const members = convoyMembers(s, t.id)
  const nearby = ownRaiders(s, actor).filter(u => {
    const r = s.registers.recon.raiders[u.id]
    return r.supplied && u.cp <= 45 && distance(u.hex, t.hex) <= 8 &&
      !members.some(k => r.raids.includes('truck-' + k)) && !r.raids.includes('convoy-' + t.hex)
  })
  if (!nearby.length) return null
  const board = boardIndex(s)
  if (board.occupied(t.hex, t.side).some(combat)) return null
  for (const u of nearby) {
    const scout = { ...u, kind: 'recce' as const }
    const queue = [{ at: u.hex, cost: 0, path: [] as string[] }]
    const best = new Map([[u.hex, 0]])
    for (const node of queue) {
      if (node.at === t.hex) return { actor, unit: u.id, hex: t.hex, path: node.path }
      if (node.cost > best.get(node.at)!) continue
      for (const to of neighbors(node.at)) {
        if (to !== t.hex && board.occupied(to, t.side).length) continue
        for (const step of routeSteps(s, node.at, to)) {
          const price = routePrice(s, scout, node.at, step)
          if (!price) continue
          const cost = node.cost + price.cp
          if (cost > 4 || u.cp + cost > 45 || cost >= (best.get(to) ?? Infinity)) continue
          best.set(to, cost)
          queue.push({ at: to, cost, path: [...node.path, to] })
        }
      }
    }
  }
  return null
}

export function interceptWindow(s: Game): Side | null {
  return interception(s)?.actor ?? null
}

/** Truncate the convoy before accounting for fuel, mines or wear beyond the
 * first reachable hex. A declined opportunity cannot charge either party. */
export function interceptionStop(s: Game, u: Unit, path: readonly string[]): number {
  if (!s.logistics || s.phase !== 'trucks' || !ownRaiders(s, other(u.side)).length) return path.length
  for (let i = 0; i + 1 < path.length; i++) {
    if (interception(s, { ...u, hex: path[i] })) return i + 1
  }
  return path.length
}

export function passIntercept(s: Game): void {
  s.registers.transport.lastConvoy = null
}

const intercept = choice('recon.intercept', z.strictObject({
  unit: id, path: path.max(8), raid: convoy, escape: path.max(10).default([]),
}), (s, actor, d) => {
  sortie(s, actor, d.unit, d.path, d.raid, d.escape)
  passIntercept(s)
}, (s, actor) => interceptWindow(s) === actor)

const sas = choice('recon.sas', z.strictObject({ unit: id }), (s, actor, d) => {
  const u = unit(s, d.unit, actor)
  const die = roll(s)
  const victims = casualties(s, actor, u.hex, [0, 10, 25, 25, 33, 50][die - 1], true)
  issue(s, 'recon.sas', actor, { unit: d.unit, roll: die, victims })
  record(s, u, u.hex, 'sas', victims.length + ' aircraft destroyed')
}, (s, actor) => Object.values(s.units).some(u => u.side === actor && u.status === 'active' && isCommando(s, u) === 'sas'))

const escort = choice('recon.escort', z.strictObject({ sas: id, raider: id }),
  (s, actor, d) => issue(s, 'recon.escort', actor, d),
  (s, actor) => ownRaiders(s, actor).some(u => occupied(s, u.hex, actor).some(v => isCommando(s, v) === 'sas')))
const home = choice('recon.home', z.strictObject({}), (s, actor) => {
  const sas = unit(s, s.registers.recon.escort!.sas, actor)
  check(controlled(s, sas.hex, actor) && !hostileZone(s, sas.hex, actor), '§27.88 Return to a friendly hex')
  issue(s, 'recon.home', actor, { friendlyHome: true })
})

/** Return only one side's own raiders, encounter reports and deception. */
export function reconView(s: Game, actor: Side) {
  const r = s.registers.recon
  const history = s.world?.reconnaissance?.[actor]
  const raiders = Object.entries(r.raiders).filter(([key]) => s.units[key].side === actor)
    .map(([key, party]) => ({
      unit: key, hex: s.units[key].hex, cp: s.units[key].cp, status: s.units[key].status,
      hidden: party.hidden, reaction: party.reaction, water: party.water, supplied: party.supplied,
      wait: Math.max(0, party.replaceAt - index(s)),
    }))
  const dummies = Object.entries(r.dummies).filter(([, d]) => d.side === actor)
    .map(([at, d]) => ({ hex: at, ...d.claim }))
  const known = Object.entries(r.known[actor]).map(([unit, hex]) => ({ unit, hex }))
  for (const [hex, d] of Object.entries(r.dummies)) {
    if (d.side !== actor && d.identified && d.claim) known.push({ unit: d.claim.designation, hex })
  }
  known.sort((a, b) => a.hex.localeCompare(b.hex) || a.unit.localeCompare(b.unit))
  const convoy = interception(s)
  return structuredClone({
    raiders, dummies, known, spotting: spotOpportunities(s, actor),
    intercept: convoy?.actor === actor ? convoy : null,
    patrols: history?.patrols ?? {}, lastRaid: history?.raid ?? null,
    ...(actor === 'cw' ? { escort: r.escort, lastSas: r.lastSas, rommelAttempts: r.rommelRaids } : {}),
  })
}

export const recon: PlayPack = {
  plays: [patrol, dummy, form, resupply, move, spot, react, intercept, sas, escort, home],
  auto(s) {
    if (!s.world || !s.logistics || (s.phase !== 'water' && s.phase !== 'reorganization')) return
    for (const side of ['axis', 'cw'] as const) {
      for (const u of ownRaiders(s, side)) service(s, u, true)
    }
  },
}
