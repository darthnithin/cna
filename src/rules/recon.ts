import { editUnits, rosterValues } from '../rosters.ts'
import { z } from 'zod'
import { other, supplies, type Game, type Side, type Unit } from '../model.ts'
import { index as stageNo, isCampaign } from '../calendar.ts'
import { check, count, die, hex, id, order, positive, unit, weatherAt, type RulePack } from '../rules.ts'
import { lose, makeUnit, spend } from '../units.ts'
import { addCounter, removeCounterPoints } from '../setup/oa.ts'
import { grounded, destroyPlane } from './air.ts'
import { airSite, damageAirSite } from './engineering.ts'
import { formation, isCommando, isReplacement, isVeteran } from './forces.ts'
import { cost as movementCost, distance, recordNear, routePrice, routeStepSchema } from './movement.ts'
import { patrolCapture } from './prisoners.ts'
import { destroyPipeline, pipelineAt, raiderWater } from './rations.ts'
import { draw, drawAt, normalize, siteAt } from './supply.ts'
import { attachedTrucks, chargeConvoy, firstLine, truckLoss } from './transport.ts'

type Contact = Pick<Unit, 'kind' | 'motorized' | 'toe'> & { designation: string }
type Fate = 'captured' | 'killed'
export type Observation = {
  target: string, patrolPoints: number, survivors: number, contacts: Contact[],
  objectiveLoss: Fate | null,
}
type Patrol = {
  step: 'contact' | 'observe' | 'report' | 'objective' | 'loss',
  scouts: string[], scoutModels: (string | null)[], ignore: string[], combat: boolean, candidates: string[],
  dummy: boolean, required: number, objectives: string[], returnHex: string,
  result: Observation,
}
type Raider = {
  hidden: boolean, supplied: boolean, water: boolean, raids: string[],
  reaction: boolean, replaceAt: number,
}
type Recon = {
  patrol: Patrol | null, lastPatrol: Observation | null,
  sent: Record<string, number>, origins: Record<string, number>, targets: Record<string, number>,
  committed: Record<string, Record<string, number>>,
  known: Record<Side, Record<string, string>>,
  dummies: Record<string, { side: Side, claim?: { designation: string, estimate: number }, identified?: boolean }>,
  raiders: Record<string, Raider>,
  spotters: string[], entered: string[], airfields: string[], rommelRaids: number, wounded: { from: number, through: number } | null,
  landed: Record<string, number>, lastSas: { month: number, stage: number } | null,
  escort: { sas: string, raider: string, cpa: number } | null,
}

declare module '../model.ts' {
  interface Registers { recon: Recon }
}

function initial(): { recon: Recon } {
  return { recon: {
    patrol: null, lastPatrol: null, sent: {}, origins: {}, targets: {}, dummies: {}, raiders: {},
    committed: {}, known: { axis: {}, cw: {} },
    spotters: [], entered: [], airfields: [], rommelRaids: 0, wounded: null, landed: {}, lastSas: null, escort: null,
  } }
}

const at = (s: Game, side: Side, h: string) => rosterValues(s.units).filter(u =>
  u.status === 'active' && u.hex === h && u.side === side &&
  u.kind !== 'raider' && u.id !== s.registers.recon.escort?.sas)
const fighter = (u: Unit) => u.toe > 0 && ['armor', 'gun', 'infantry', 'recce'].includes(u.kind)
function flak(s: Game, u: Unit) {
  return u.kind === 'gun' && (s.registers.forces.profiles[u.id]?.specialty === 'antiAir' ||
    s.registers.movement.profiles[u.id]?.flak || s.registers.combat.profiles[u.id]?.flak)
}
const ids = z.array(id).max(2000).refine(a => new Set(a).size === a.length, 'Repeated unit ID')
const dice = z.tuple([die, die])

/** §§3.62, 12.23. Knowledge from an encounter is tied to the observed hex. */
function designation(s: Game, u: Unit) {
  if (u.kind === 'truck') return 'Motor transport'
  return isReplacement(s, u) ? 'Replacements' : u.id
}

export function identify(s: Game, actor: Side, key: string) {
  const u = s.units[key]
  if (u && u.status === 'active' && u.side !== actor && designation(s, u) === key)
    s.registers.recon.known[actor][key] = u.hex
}
export function knownUnit(s: Game, actor: Side, key: string): boolean {
  const u = s.units[key]
  return !!u && u.status === 'active' && u.side !== actor && s.registers.recon.escort?.sas !== key &&
    s.registers.recon.known[actor][key] === u.hex
}

export function exposeDummy(s: Game, h: string, assault: boolean): void {
  const { dummies } = s.registers.recon
  const dummy = dummies[h]
  if (dummy && (assault || !at(s, dummy.side, h).some(u => u.kind === 'armor'))) delete dummies[h]
}

// §§16.32–34. The opponent identifies the target class, then selects which units to
// disclose. The final die is compulsory even when nobody returned from the patrol.
const detachment = z.strictObject({
  unit: id, points: positive.max(2), distance: positive.max(5), clearPath: z.literal(true),
  equipment: z.enum(['CV33', 'L6', 'MkVI', 'Stuart', 'PzI', 'mechanized']).optional(),
  ammoSource: id.optional(), fuelSource: id.optional(),
})

function eligible(u: Unit, equipment: z.infer<typeof detachment>['equipment']) {
  if (u.kind === 'recce') return true
  if (u.kind === 'infantry') return u.motorized || equipment === 'mechanized'
  if (u.kind !== 'armor' && u.kind !== 'hq') return false
  if (u.side === 'cw') return equipment === 'MkVI' || equipment === 'Stuart'
  return u.italian ? equipment === 'CV33' || equipment === 'L6' : equipment === 'PzI'
}

function clearWeather(s: Game, h: string) {
  const w = weatherAt(s, h)
  if (w === 'sand' && s.registers.engineering.sites[h]?.terrain === 'delta') return
  check(w !== 'rain' && w !== 'sand', '§16.17 No patrol to or from a storm hex')
}

export function patrolActor(s: Game): Side | null {
  const p = s.registers.recon.patrol
  if (!p || !s.phasing || s.phase !== 'patrol') return null
  return p.step === 'observe' || p.step === 'objective' ? s.phasing : other(s.phasing)
}

function finishPatrol(r: Recon) {
  r.lastPatrol = r.patrol!.result
  r.patrol = null
}

function objectiveLoss(s: Game, victim: Unit) {
  const p = s.registers.recon.patrol!
  check(p.objectives.includes(victim.id), '§16.34 Objective loss out of priority')
  if (p.result.objectiveLoss === 'captured') patrolCapture(s, victim, 1, other(victim.side), p.returnHex)
  if (victim.kind === 'truck') truckLoss(s, victim, 1, victim.hex, true)
  lose(victim, 1)
  finishPatrol(s.registers.recon)
}

const patrolOrders = [
  order('recon.dummy', 'construction', 'both', '16.41–46', z.strictObject({
    formation: id, source: id.optional(), includesItalians: z.literal(false),
  }), (s, actor, d) => {
    const u = unit(s, d.formation, actor)
    const { dummies } = s.registers.recon
    const members = [u, ...formation(s, u)]
    check(!members.some(m => m.italian) && members.some(fighter), '§16.43 Requires a non-Italian combat formation')
    check(!dummies[u.hex] && Object.values(dummies).filter(x => x.side === actor).length < 3,
      '§16.43 At most one dummy here and three per side')
    if (s.logistics) draw(s, u, 'stores', 10, d.source)
    dummies[u.hex] = { side: actor }
  }),

  order('recon.patrol', 'patrol', 'active', '16.1–2, 32.25', z.strictObject({
    target: hex, parties: z.array(detachment).min(1).max(3), ignore: ids.default([]),
  }), (s, actor, d) => {
    const r = s.registers.recon
    check(!s.fought[actor] && !s.bombarded.includes(d.target), '§16.21 Combat or bombarded target')
    check(at(s, other(actor), d.target).length, '§16.22 Expected an occupied enemy hex')
    clearWeather(s, d.target)
    const scouts: string[] = []
    for (const a of d.parties) {
      const u = unit(s, a.unit, actor)
      check(eligible(u, a.equipment) && u.cohesion > -8 && !u.reserve, '§16.1 Unit ineligible for patrol')
      check(u.hex !== d.target && u.id !== r.escort?.sas, '§16.22 Invalid patrol origin')
      if (!s.world) check((distance(u.hex, d.target) ?? 1) <= a.distance, '§16.22 Route shorter than map distance')
      clearWeather(s, u.hex)
      r.sent[u.id] = (r.sent[u.id] ?? 0) + a.points
      r.origins[u.hex] = (r.origins[u.hex] ?? 0) + a.points
      r.targets[d.target] = (r.targets[d.target] ?? 0) + a.points
      check(r.sent[u.id] <= u.toe, '§16.12 Insufficient unassigned TOE')
      check(r.origins[u.hex] <= 2 && r.targets[d.target] <= 3, '§16.13–14 Patrol point limit')
      if (s.logistics) {
        draw(s, u, 'ammo', a.points, a.ammoSource)
        draw(s, u, 'fuel', a.points * 2, a.fuelSource)
      }
      for (let i = 0; i < a.points; i++) scouts.push(u.id)
    }
    r.patrol = {
      step: 'contact', scouts, scoutModels: scouts.map(() => null), ignore: d.ignore,
      combat: false, candidates: [], dummy: false,
      required: 0, objectives: [], returnHex: '',
      result: { target: d.target, patrolPoints: scouts.length, survivors: scouts.length, contacts: [], objectiveLoss: null },
    }
  }, s => !s.registers.recon.patrol),

  order('recon.contact', 'patrol', 'opponent', '16.32, 16.34, 16.52–55', z.strictObject({
    flak: ids.default([]), battalions: ids.optional(),
  }), (s, actor, d) => {
    const r = s.registers.recon
    const p = r.patrol!
    const h = p.result.target
    const present = at(s, actor, h).filter(u => u.toe > 0)
    check(d.flak.every(k => present.some(u => u.kind === 'gun' && u.id === k)), '§16.32 Expected AA units here')
    check(d.battalions?.every(k => present.some(u => u.id === k)) ?? true, '§16.53 Unit absent')
    for (const u of present) {
      if (flak(s, u) && !d.flak.includes(u.id)) d.flak.push(u.id)
    }
    const combat = present.filter(u => fighter(u) && !d.flak.includes(u.id))
    p.combat = !!combat.length
    const byKind = (kind: Unit['kind']) => present.filter(u => u.kind === kind).map(u => u.id)
    p.objectives = [combat.map(u => u.id), byKind('truck'), d.flak, byKind('engineer'), byKind('hq')]
      .find(group => group.length) ?? []
    const dummy = r.dummies[h]
    p.dummy = dummy?.side === actor && !(dummy.claim && p.ignore.includes(dummy.claim.designation))
    const candidates = present.filter(u => !p.ignore.includes(designation(s, u)) &&
      !(p.combat && (u.kind === 'hq' || d.flak.includes(u.id))))
    const battalions = candidates.filter(u => {
      const level = s.registers.forces.profiles[u.id]?.level
      return level ? level === 'battalion' : (d.battalions ? d.battalions.includes(u.id) : u.stacking === 1)
    })
    p.candidates = (battalions.length || p.dummy ? battalions : candidates).map(u => u.id)
    p.step = 'observe'
  }, s => s.registers.recon.patrol?.step === 'contact'),

  order('recon.observe', 'patrol', 'active', '16.33, 16.6–7', z.strictObject({
    survival: die.optional(), killed: id.optional(), captured: id.optional(), intel: die.optional(),
  }), (s, _, d) => {
    const r = s.registers.recon
    const p = r.patrol!
    check(p.combat === (d.survival !== undefined), '§16.32 Survival die only against combat units')
    const adjusted = (d.survival ?? 0) - Number(p.scouts.every(k => s.units[k].kind === 'recce'))
    for (const fate of ['killed', 'captured'] as const) {
      const loss = p.scouts.length > 0 && (adjusted === 6 || adjusted === (fate === 'killed' ? 5 : 4))
      check(loss || d[fate] === undefined, '§16.6 Unexpected patrol loss')
      if (!loss) continue
      const index = p.scouts.indexOf(d[fate] ?? p.scouts[0])
      check(index >= 0, '§16.33 Casualty must come from this patrol')
      const u = unit(s, p.scouts.splice(index, 1)[0])
      const [model] = p.scoutModels.splice(index, 1)
      if (fate === 'captured') patrolCapture(s, u, 1, other(u.side), p.result.target)
      const mount = u.kind === 'infantry' && s.logistics &&
        attachedTrucks(s, u).find(t => s.registers.transport.trucks[t.id].duty === 'infantry')
      lose(u, 1)
      if (model) {
        r.committed[u.id][model]--
        removeCounterPoints(s, u, model, 1)
      }
      if (mount) {
        truckLoss(s, mount, 1, mount.hex, true)
        lose(mount, 1)
      }
      r.sent[u.id]--
    }
    const n = p.result.survivors = p.scouts.length
    check((n > 0) === (d.intel !== undefined), '§16.33 Roll intelligence only for survivors')
    if (n && d.intel) {
      const quota = [[0, 0, 1, 1, 2, 3], [0, 1, 1, 2, 3, 4], [1, 1, 2, 3, 4, Infinity]][n - 1][d.intel - 1]
      p.required = Math.min(quota, p.candidates.length + Number(p.dummy))
    }
    p.step = p.required ? 'report' : 'objective'
  }, s => s.registers.recon.patrol?.step === 'observe'),

  order('recon.report', 'patrol', 'opponent', '3.6, 16.45, 16.51–55', z.strictObject({
    units: z.array(z.strictObject({ unit: id, estimate: count })).max(2000),
    dummy: z.strictObject({ designation: id, estimate: count }).optional(),
  }), (s, actor, d) => {
    const p = s.registers.recon.patrol!
    check(d.units.length + Number(!!d.dummy) === p.required, '§16.5 Wrong number of disclosures')
    const shown = new Set<string>()
    for (const { unit: k, estimate } of d.units) {
      const u = unit(s, k, actor)
      check(p.candidates.includes(k) && !shown.has(k) && Math.abs(estimate - u.toe) <= 2,
        '§16.51–55 Invalid disclosure or estimate')
      shown.add(k)
      identify(s, other(actor), k)
      p.result.contacts.push({ designation: designation(s, u), kind: u.kind, motorized: u.motorized, toe: estimate })
    }
    if (d.dummy) {
      check(p.dummy && !p.ignore.includes(d.dummy.designation), '§16.45 No eligible dummy')
      s.registers.recon.dummies[p.result.target].identified = true
      p.result.contacts.push({ designation: d.dummy.designation, kind: 'armor', motorized: true, toe: d.dummy.estimate })
    }
    p.result.contacts.sort((a, b) => a.designation < b.designation ? -1 : a.designation > b.designation ? 1 : 0)
    p.step = 'objective'
  }, s => s.registers.recon.patrol?.step === 'report'),

  order('recon.objective', 'patrol', 'active', '16.34, 16.8', z.strictObject({
    roll: die, returnWith: id.optional(),
  }), (s, actor, d) => {
    const r = s.registers.recon
    const p = r.patrol!
    if (d.roll < 5 || !p.objectives.length) return finishPatrol(r)
    p.result.objectiveLoss = d.roll === 5 && p.scouts.length ? 'captured' : 'killed'
    if (p.result.objectiveLoss === 'captured') {
      const k = d.returnWith ?? p.scouts[0]
      check(p.scouts.includes(k), '§16.34 Captives return with surviving patrol points')
      p.returnHex = unit(s, k, actor).hex
    }
    if (p.objectives.length === 1) return objectiveLoss(s, unit(s, p.objectives[0], other(actor)))
    p.step = 'loss'
  }, s => s.registers.recon.patrol?.step === 'objective'),

  order('recon.loss', 'patrol', 'opponent', '16.34', z.strictObject({ unit: id }),
    (s, actor, d) => objectiveLoss(s, unit(s, d.unit, actor)), s => s.registers.recon.patrol?.step === 'loss'),
]

// §§27.1–4. The three counters have stable identities across losses. Every
// re-formation consumes a fresh TOE point, even after the cooldown expires.
export function raiderKey(s: Game, side: Side, slot: number) {
  if (s.world) return side === 'cw' ? 'unit:cw:lrdg-' + slot : 'unit:de:dsa'
  return side === 'cw' ? 'LRDG-' + slot : 'DSA'
}

function raider(s: Game, key: string, owner: Side): [Unit, Raider] {
  const u = unit(s, key, owner)
  const r = s.registers.recon.raiders[key]
  check(u.kind === 'raider' && r, '§27 Expected a formed desert raider')
  return [u, r]
}

function endEscort(s: Game) {
  const r = s.registers.recon
  if (r.escort) {
    s.units[r.escort.sas].cpa = r.escort.cpa
    r.escort = null
  }
}

function eliminate(s: Game, u: Unit) {
  const r = s.registers.recon
  if (u.status === 'active') lose(u, u.toe)
  r.raiders[u.id].replaceAt = stageNo(s) + 13 // §27.16, four turns and the next stage
  r.raiders[u.id].hidden = false
  if (r.escort?.raider === u.id) endEscort(s)
}

function pay(s: Game, u: Unit, cp: number) {
  check(!s.logistics || s.registers.recon.raiders[u.id].supplied, '§27.35 Draw weekly ammo and fuel first')
  check(u.cp + cp <= 50, '§27.37 A raider cannot exceed 50 CP')
  spend(u, cp)
}

const leg = z.lazy(() => routeStepSchema().extend({
  enemyControl: z.boolean().default(false), spotting: die.optional(),
}))

function travel(s: Game, u: Unit, path: z.output<typeof leg>[], raiding = false, limit = 50) {
  const r = s.registers.recon
  let total = 0
  for (const [i, { enemyControl, spotting, ...step }] of path.entries()) {
    check(!enemyControl || s.phase !== 'reaction', '§8.55 Cannot react into an enemy ZOC')
    check(enemyControl === (spotting !== undefined), '§27.41 Roll for each enemy ZOC entered')
    check((raiding && i === path.length - 1) || !at(s, other(u.side), step.to).length,
      '§27.42 A raider may only enter an occupied hex to raid')
    const scout = { ...u, kind: 'recce' as const }
    const { cp } = s.world ? routePrice(s, scout, u.hex, step, 'standard', false, true)! :
      movementCost(s, scout, u.hex, step)
    total += cp
    check(total <= limit, '§27.59 Interception range or escape limit exceeded')
    pay(s, u, cp)
    u.hex = step.to
    s.registers.movement.markers[u.id] = { hex: step.to, terrain: step.terrain, via: step.via }
    if (r.escort?.raider === u.id) {
      const sas = unit(s, r.escort.sas, 'cw')
      check(sas.cp + cp <= 30, '§27.88 Escorted SAS cannot exceed 30 CP')
      spend(sas, cp)
      sas.hex = u.hex
    }
    if (spotting === 6) return eliminate(s, u)
    r.raiders[u.id].hidden = true
  }
}

const formationOrders = [
  order('recon.form', ['setup', 'reorganization'], 'both', '27.1–2, 61.31', z.strictObject({
    slot: positive.max(2).default(1), from: id.optional(), veteran: z.literal(true).optional(),
    armored: z.literal(true).optional(),
  }), (s, actor, d) => {
    const key = raiderKey(s, actor, d.slot)
    const old = s.registers.recon.raiders[key]
    check(actor === 'cw' || d.slot === 1, '§27.2 Only one DSA counter')
    check(!s.units[key] || (s.units[key].status !== 'active' && old?.replaceAt && old.replaceAt <= stageNo(s)),
      '§27.16 Counter in use or awaiting replacement')
    let location = 'B0513'
    if (s.phase === 'setup') {
      check(actor === 'cw' && d.slot === 1 && !d.from, '§61.31 Only the Jalo LRDG starts formed')
    } else {
      check(d.from, '§27.13 Select a source counter')
      const parent = unit(s, d.from, actor)
      const p = s.registers.forces.profiles[parent.id]
      const trained = p?.basic !== undefined ? parent.morale >= p.basic : (isVeteran(s, parent) ?? d.veteran)
      check(parent.kind === 'recce' && !parent.work && trained,
        '§27.12–13 Requires a fully trained recce or armored car point')
      check(actor === 'cw' || (!parent.italian && (p?.specialty === 'armoredCar' || p?.armor || d.armored)),
        '§27.2 DSA requires German armored recce')
      location = parent.hex
      lose(parent, 1)
    }
    if (s.world) {
      addCounter(s, key, location, { returning: true })
      return
    }
    editUnits(s)[key] = makeUnit(actor, { id: key, kind: 'raider', hex: location, toe: 1, cpa: 50, stacking: 0 })
    s.registers.recon.raiders[key] = {
      hidden: false, water: s.phase === 'setup', supplied: s.phase === 'setup',
      raids: [], reaction: false, replaceAt: 0,
    }
  }, (s, actor) => s.phase !== 'setup' || (actor === 'cw' && ['tobruk', 'fox'].includes(s.scenario))),

  order('recon.resupply', ['water', 'reorganization', 'distribution', 'movement', 'reaction'], 'both', '27.35',
    z.strictObject({
      unit: id, source: id.optional(), provisions: z.boolean().default(false),
      water: z.enum(['dump', 'bir', 'oasis']).optional(),
    }), (s, actor, d) => {
      const [u, r] = raider(s, d.unit, actor)
      if (s.phase === 'movement' || s.phase === 'reaction')
        check((s.phase === 'movement') === (actor === s.phasing), '§27.35 Wrong movement window')
      check(d.provisions || d.water, '§27.35 Specify the weekly issue')
      if (d.provisions) {
        check(!r.supplied, '§27.35 Provisions already drawn this week')
        drawAt(s, actor, u.hex, 'ammo', 1, d.source)
        drawAt(s, actor, u.hex, 'fuel', 2, d.source)
        r.supplied = true
      }
      if (d.water) {
        check(!r.water, '§27.35 Water already drawn this week')
        if (d.water === 'dump') {
          drawAt(s, actor, u.hex, 'water', 1, d.source)
          r.water = true
        } else r.water = raiderWater(s, u, d.water)
      }
    }, s => s.logistics),

  order('recon.spot', 'movement', 'active', '27.36, 27.41–44', z.strictObject({
    unit: id, raider: id, roll: die, entered: z.literal(true),
  }), (s, actor, d) => {
    const spotter = unit(s, d.unit, actor)
    const [u, r] = raider(s, d.raider, other(actor))
    const { spotters } = s.registers.recon
    check(fighter(spotter) && spotter.hex === u.hex && !spotters.includes(d.unit),
      '§27.44 One spot attempt per entering combat unit per stage')
    spend(spotter, 1)
    spotters.push(d.unit)
    if (d.roll === 6) eliminate(s, u)
    else r.reaction = true
  }),

  order('recon.react', 'reaction', 'opponent', '8.55, 27.36', z.strictObject({
    unit: id, path: z.array(leg).min(1).max(100), approached: z.literal(true).optional(),
  }), (s, actor, d) => {
    const [u, r] = raider(s, d.unit, actor)
    check(r.reaction || d.approached, '§27.36 No legal reaction')
    r.reaction = false
    travel(s, u, d.path)
  }),
]

export function rommelPenalty(s: Game) {
  const window = s.registers.recon.wounded
  return s.rommel === 'lost' || (window !== null && s.turn >= window.from && s.turn <= window.through)
}

function attackRommel(s: Game, u: Unit, roll: number, guards: Unit[]) {
  const r = s.registers.recon
  check(u.side === 'cw' && s.rommel === 'present' && !['last-chance', 'long-retreat'].includes(s.scenario),
    '§§27.61–62, 63.5 Rommel raid unavailable')
  const location = s.registers.command?.hex
  check(!location || location === u.hex, '§27.62 The LRDG must reach Rommel’s hex')
  check(r.rommelRaids < (isCampaign(s) ? 4 : 1), '§27.64 Raid limit reached')
  r.rommelRaids++
  if (roll === 2) r.wounded = {
    from: r.wounded && r.wounded.through >= s.turn ? r.wounded.from : s.turn + 1,
    through: s.turn + 2,
  }
  if (roll >= 12) s.rommel = 'lost'
  if (u.cp >= 50 || ([3, 9, 11].includes(roll) && guards.some(g => fighter(g) || g.kind === 'hq'))) eliminate(s, u)
}

function attackPlanes(s: Game, side: Side, h: string, percent: number, victims: string[], sas = false) {
  const { bases, planes } = s.registers.air
  const targets = Object.values(planes).filter(p => p.side !== side && (sas || p.kind !== 'boat') &&
    grounded(p) && bases[p.base]?.hex === h)
  check(targets.length, '§27.54 No eligible grounded aircraft')
  const groups = new Map<string, string[]>()
  for (const plane of targets) {
    const key = sas ? plane.kind + '/' + plane.model : 'all'
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(plane.id)
  }
  const selected = new Set(victims)
  for (const group of groups.values()) {
    const qty = Math.ceil(group.length * percent / 100)
    check(group.filter(k => selected.delete(k)).length === qty, '§27.54/86 Incorrect aircraft losses')
  }
  check(!selected.size, '§27.54 Not a valid target')
  for (const k of victims) destroyPlane(s, planes[k])
}

const convoy = z.strictObject({
  kind: z.literal('convoy'), truck: id, replacements: z.enum(['none', 'some', 'all']),
  roll: die.optional(), counterfire: die.optional(), cargo: z.enum(supplies).optional(),
})
const raid = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('pipeline'), roll: die, pipePresent: z.literal(true) }),
  z.strictObject({ kind: z.literal('air'), field: die.optional(), planes: die.optional(), victims: ids.default([]) }),
  z.strictObject({
    kind: z.literal('dump'), depot: id, roll: die.optional(),
    guards: z.strictObject({ strength: count, dice }).optional(),
  }),
  convoy,
  z.strictObject({ kind: z.literal('rommel'), dice, rommelHere: z.literal(true), related: z.boolean().default(false) }),
])

export function convoyMembers(s: Game, lead: string): string[] {
  const moving = s.registers.transport.lastConvoy
  return moving?.truck === lead && moving.group ? [...new Set([lead, ...moving.group])] : [lead]
}

function attackConvoy(s: Game, u: Unit, target: z.infer<typeof convoy>, intercept: boolean) {
  const t = unit(s, target.truck, other(u.side))
  check(t.hex === u.hex && t.kind === 'truck' && !firstLine(s, t), '§27.57 Select a truck convoy in the raided hex')
  if (intercept) {
    for (const key of convoyMembers(s, t.id)) {
      const member = unit(s, key, t.side)
      check(member.hex === t.hex && !firstLine(s, member), '§27.59 Inconsistent convoy group')
      chargeConvoy(s, member, Math.min(5, Math.max(0, member.cpa - member.cp)), true)
    }
  }
  if (target.replacements === 'all') return eliminate(s, u)
  check(target.roll, '§27.58 Roll for a convoy raid')
  if (target.roll <= 2) {
    truckLoss(s, t, 1, t.hex, true, target.cargo)
    lose(t, 1)
  }
  if (target.roll === 6 && target.replacements === 'some') {
    check(target.counterfire, '§27.91 Infantry replacements require a second die')
    if (target.counterfire >= 5) eliminate(s, u)
  }
}

function resolveRaid(s: Game, u: Unit, target: z.infer<typeof raid>, intercept = false) {
  const r = s.registers.recon
  const party = r.raiders[u.id]
  const h = u.hex
  const guard = at(s, other(u.side), h)
  // §16.32 excludes AA only when resolving a patrol. Flak can guard a raid
  // objective under the general definition of combat units (§3).
  const defended = guard.some(fighter)
  check(!s.registers.engineering.sites[h]?.city && siteAt(s, h) !== 'city'
    && !Object.values(s.registers.air.bases).some(b => b.hex === h && b.majorCity), '§27.91 Major cities are immune')
  check(!defended || target.kind === 'dump' || target.kind === 'rommel', '§27.5 Guards block this raid')
  const keys = target.kind === 'air'
    ? [target.field && 'field-' + h, target.planes && 'planes-' + h].filter((k): k is string => !!k)
    : target.kind === 'convoy' ? [...convoyMembers(s, target.truck).map(k => 'truck-' + k), 'convoy-' + h]
      : [target.kind === 'pipeline' ? 'pipe' : target.kind + '-' + h]
  check(keys.length && keys.every(k => !party.raids.includes(k)), '§27.91 Missing or repeated raid objective')
  party.raids.push(...keys)
  party.hidden = false
  pay(s, u, target.kind === 'rommel' || (target.kind === 'air' && keys.length === 2) ? 10 : 5)
  switch (target.kind) {
    case 'rommel':
      return attackRommel(s, u, target.dice[0] + target.dice[1] + Number(target.related), guard)
    case 'pipeline':
      check(s.logistics && (s.world ? pipelineAt(s, h) : !s.registers.rations.broken[h]), '§27.52 No intact pipeline')
      if (target.roll <= 4) destroyPipeline(s, h)
      break
    case 'air': {
      const field = airSite(s, h)
      check(s.air && field && Object.values(s.registers.air.bases).some(b =>
        b.hex === h && b.side !== u.side && ['strip', 'airfield'].includes(b.kind)), '§27.53 Enemy air facility required')
      if (target.field) {
        check(field.kind === 'airfield' && !r.airfields.includes(h), '§27.53 One attempt per airfield per turn')
        r.airfields.push(h)
        if (target.field <= 2) damageAirSite(s, h, 1)
      }
      if (target.planes) {
        attackPlanes(s, u.side, h, target.planes <= 2 ? 10 : 0, target.victims)
        if (target.planes === 6) eliminate(s, u)
      } else check(!target.victims.length, '§27.54 No plane raid declared')
      break
    }
    case 'convoy':
      check(s.logistics, '§32.56 No truck counter in abstract logistics')
      return attackConvoy(s, u, target, intercept)
    case 'dump': {
      const depot = s.depots[target.depot]
      check(depot && depot.side !== u.side && depot.hex === h, '§27.55 Enemy supply dump required')
      check(!!target.guards === defended, '§27.55 Check defenses before attacking')
      if (target.guards && target.guards.dice[0] + target.guards.dice[1] < target.guards.strength) {
        eliminate(s, u)
        break
      }
      if (depot.kind === 'dummy') {
        check(!defended || target.roll, '§27.56 Guarded dummy still risks the raider')
        delete s.depots[depot.id]
      } else {
        check(target.roll, '§27.55 Roll for supply losses')
        if (target.roll <= 2) {
          for (const k of supplies) depot.stock[k] -= Math.ceil(depot.stock[k] / 10)
          normalize(s, depot)
        }
      }
      if (target.roll === 6 && defended) eliminate(s, u)
    }
  }
}

const raidOrders = [
  order('recon.move', 'movement', 'active', '27.32–5, 27.91–92', z.strictObject({
    unit: id, path: z.array(leg).max(100), near: z.boolean().default(false),
    raid: raid.optional(), outsideMajorCity: z.literal(true).optional(),
  }), (s, actor, d) => {
    const [u] = raider(s, d.unit, actor)
    check(d.path.length || d.raid, '§27.32 Provide a path or raid')
    check(!s.repeat || !d.path.length || s.registers.movement.eligible.includes(d.unit),
      '§8.23 Previous movement did not finish near an enemy')
    check(!d.raid || d.outsideMajorCity, '§27.91 Confirm target is outside a major city')
    s.registers.movement.started = true
    travel(s, u, d.path, !!d.raid || (!!s.world && d.path.at(-1)?.spotting === 6))
    if (d.path.length) recordNear(s, u, d.near || d.path.at(-1)!.enemyControl)
    if (d.raid && u.status === 'active') resolveRaid(s, u, d.raid)
  }),

  order('recon.intercept', 'trucks', 'opponent', '27.57–59', z.strictObject({
    unit: id, path: z.array(leg).max(8), raid: convoy.optional(), outsideMajorCity: z.literal(true),
    escape: z.array(leg).max(10).default([]),
  }), (s, actor, d) => {
    const [u] = raider(s, d.unit, actor)
    check(d.raid || (s.world && d.path.at(-1)?.spotting === 6), '§27.59 No convoy target')
    travel(s, u, d.path, true, 4)
    if (u.status === 'active' && d.raid) resolveRaid(s, u, d.raid, true)
    if (u.status === 'active') travel(s, u, d.escape, false, 5)
  }, s => s.logistics),
]

// §§27.74, 27.84 Landing starts a three-stage supply exemption, including this stage.
export function recordLanding(s: Game, u: Unit) {
  check(u.side === 'cw' && isCommando(s, u), '§27.7–8 Requires a Commonwealth commando unit')
  s.registers.recon.landed[u.id] = stageNo(s)
}
export function freeSupply(s: Game, u: Unit) {
  const landed = s.registers.recon.landed[u.id]
  return landed !== undefined && stageNo(s) >= landed && stageNo(s) - landed < 3
}

const commandoOrders = [
  order('recon.sas', ['movement', 'breakdown', 'position', 'barragePlan', 'barrage', 'retreat', 'forcePlan', 'antiArmor', 'assault', 'release'],
    'active', '27.82–87, 27.93', z.strictObject({ unit: id, roll: die, victims: ids.default([]) }), (s, actor, d) => {
      const r = s.registers.recon
      const u = unit(s, d.unit, actor)
      check(isCommando(s, u) === 'sas' && !u.reserve && !u.work && !u.pinned && !r.escort,
        '§27.85 SAS unavailable for raid')
      check(!at(s, 'axis', u.hex).some(fighter), '§27.82 Clear the defending combat units first')
      const month = Math.floor((s.turn + 1) / 4)
      check(!r.lastSas || (r.lastSas.month !== month && stageNo(s) - r.lastSas.stage > 6),
        '§27.87 A new month and six intervening stages required')
      spend(u, 3)
      attackPlanes(s, actor, u.hex, [0, 10, 25, 25, 33, 50][d.roll - 1], d.victims, true)
      r.lastSas = { month, stage: stageNo(s) }
    }, s => s.air && s.phasing === 'cw'),

  order('recon.escort', 'movement', 'active', '27.88', z.strictObject({
    sas: id, raider: id,
  }), (s, actor, d) => {
    const r = s.registers.recon
    const u = unit(s, d.sas, actor)
    const [escort, status] = raider(s, d.raider, actor)
    check(!r.escort && u.hex === escort.hex && isCommando(s, u) === 'sas' && !u.reserve && !u.work,
      '§27.88 SAS and LRDG must be together and available')
    r.escort = { sas: u.id, raider: escort.id, cpa: u.cpa }
    u.cpa = 30
    status.hidden = true
  }, s => s.phasing === 'cw' && !s.registers.recon.escort),

  order('recon.home', 'movement', 'active', '27.88', z.strictObject({ friendlyHome: z.literal(true) }),
    s => endEscort(s), s => s.phasing === 'cw' && !!s.registers.recon.escort),
]

export const recon: RulePack = {
  initial,
  orders: [...patrolOrders, ...formationOrders, ...raidOrders, ...commandoOrders],
  afterOrder(s, name) {
    const r = s.registers.recon
    // If a separate unit can react first, the entering stack still gets its
    // §27.44 opportunity on resumption of the suspended movement phase.
    if (s.world && s.phase === 'movement') {
      if (name === 'movement.move') {
        const t = s.registers.movement.trigger
        r.entered = t ? [...new Set([t.mover, ...t.stack])] : []
      }
      if (name === 'movement.withdraw' || name === 'recon.move') r.entered = []
    }
    for (const side of ['cw', 'axis'] as const) {
      for (const key of Object.keys(r.known[side])) if (!knownUnit(s, side, key)) delete r.known[side][key]
    }
    for (const [key, party] of Object.entries(r.raiders)) {
      const u = s.units[key]
      if (!party.replaceAt && (u.status !== 'active' || u.cp > 50)) eliminate(s, u)
    }
    if (r.escort) {
      const sas = s.units[r.escort.sas]
      if (sas.status !== 'active') endEscort(s)
      else check(sas.hex === s.units[r.escort.raider].hex, '§27.88 The escort cannot split before returning home')
    }
  },
  leave(s) {
    const r = s.registers.recon
    if (s.phase === 'movement') r.entered = []
    if (s.phase === 'patrol') {
      check(!r.patrol, '§16.3 Resolve the patrol before leaving')
      r.sent = {}
      r.committed = {}
      r.origins = {}
      r.targets = {}
    }
    if (s.phase === 'reaction') {
      for (const party of Object.values(r.raiders)) party.reaction = false
    }
    if (s.phase === 'stageEnd') {
      for (const [key, party] of Object.entries(r.raiders)) {
        party.raids = []
        party.reaction = false
        if (s.stage === 3) {
          if (s.logistics && !party.water && s.units[key].status === 'active') eliminate(s, s.units[key])
          party.supplied = party.water = false
        }
      }
      r.spotters = []
      if (s.stage === 3) r.airfields = []
    }
  },
}
