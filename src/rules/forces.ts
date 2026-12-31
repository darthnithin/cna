/** Formation links, training and replacements. The authoritative play pack
 * derives counter data, production, supplies and itineraries before dispatch. */
import { editUnits, openingAir, rosterValues } from '../rosters.ts'
import { z } from 'zod'
import type { AuxiliaryGuns } from '../auxiliary.ts'
import { emptyStock, other, type Game, type Moment, type Side, type Stage, type Unit } from '../model.ts'
import { check, count, hex, id, order, positive, RuleError, unit, type RulePack } from '../rules.ts'
import { effectiveCPA, lose, makeUnit, spend, unitSchema } from '../units.ts'
import { catalog, index, isCampaign } from '../calendar.ts'
import { portInfo, useReplacementSP } from './shipping.ts'
import { drawAt } from './supply.ts'
import { addTrucks, attachedTrucks, carryPeople, takeTrucks } from './transport.ts'
import { travelLot } from './breakdown.ts'
import { isScorpion, isConstructionBattalion } from './engineering.ts'
import { table } from '../setup/scenario.ts'

const turn = positive.max(111)
const stage = z.union([z.literal(1), z.literal(2), z.literal(3)])
const date = (s: Moment): Moment => ({ turn: s.turn, stage: s.stage })
const month = (gt: number) => Math.floor((gt + 1) / 4) // GT 1 = September III
const code = (h: string) => h.toUpperCase().replace(/\s/g, '')
const alexandria = (h: string) => ['ALEXANDRIA', 'E3613', 'E3714'].includes(code(h))
const cairo = (h: string) => ['CAIRO', 'E1730', 'E1829', 'E1830', 'E1930', 'E1931'].includes(code(h))
const tripoli = (h: string) => ['TRIPOLI', 'TRIPOLIBOX'].includes(code(h))
function trainingArea(side: Side, h: string) {
  if (cairo(h) || alexandria(h)) return true
  return side === 'cw'
    ? ['HELWAN', 'E1430', 'AMIRIYA', 'E3212', 'ABOUKIR', 'ABOUQIR', 'ABOUGIR', 'E3815', 'DEGHELIA', 'DEKHEILA', 'E3512'].includes(code(h))
    : tripoli(h) || ['TUNIS', 'TOBRUK', 'C4807', 'BENGHAZI', 'A4827', 'BARDIA', 'C4321', 'HELWAN', 'E1430'].includes(code(h))
}

const profile = z.strictObject({
  unit: id,
  level: z.enum(['company','battalion','brigade','division','group']).optional(),
  specialty: z.enum(['standard','layforce','sas','paratroop','bersaglieri','machineGun','heavyWeapons',
    'armoredCar','motorcycle','camel','unarmoredRecce','antiTank','antiAir','airborneGun','construction']).default('standard'),
  table: z.enum(['matruh','selby','artilleryHQ','tankGroup']).optional().describe('Special §19.5 attachment row'),
  oversized: z.boolean().default(false).describe('Scenario marks this starting organization as exceeding limits, §59.2'),
  veteran: z.boolean().optional(),
  armor: z.boolean().default(false).describe('An armored formation or a mixed unit with tanks'),
  basic: z.int().min(-3).max(3).optional().describe('Full basic morale on the OA sheet'),
  slots: z.record(id, count).default({}).describe('Assignment limits by type from §19.3 or the OA sheet'),
  slot: id.optional().describe('Type on the parent’s chart, defaults to unit kind'),
  organisation: id.optional(),
  fills: z.array(id).default([]),
  fillsPart: z.array(id).default([]),
  required: positive.optional().describe('Maximum subordinate brigade or combat battalion count for §9.26'),
  absentParent: z.boolean().default(false).describe('Asterisk on the counter, §19.27'),
  garrison: hex.optional(),
  seventhArmored: z.boolean().default(false),
  recceEligible: z.boolean().default(false).describe('Armored recce with initial AT 0, excluding §20.51 exceptions'),
  infantryEligible: z.boolean().default(false).describe('Infantry initially rated 1/2, §20.77'),
  atLimit: z.int().min(0).max(6).default(0).describe('Extra AT allowance from §§19.81 or 19.94'),
})
type Profile = z.output<typeof profile>
export const forcesProfile = profile
const kind = z.enum(['infantry','gun','tank','recce','truck'])
type Kind = z.output<typeof kind>
const offer = z.strictObject({
  id, kind, model: id, italian: z.boolean().default(false),
  aa: z.enum(['light','heavy']).optional().describe('AA gun pool eligible for diversion to Malta, §44.18'),
  total: positive.describe('Unadjusted production pool for this scenario'),
  limit: positive.describe('Per-period maximum, or confirmed chart output for a dated production row'),
  period: z.enum(['turn','fortnight','month']).default('turn'),
  from: turn.default(1), through: turn.default(111),
  tons: count.default(0).describe('Shipping tonnage per point, §20.66'),
})
type Pool = z.output<typeof offer> & { side: Side, remaining: number, used: Record<number,number> }
type Lot = {
  id: string, side: Side, kind: Kind, model: string, quantity: number, italian: boolean,
  pool: string | null, due: Moment, state: 'planned' | 'aboard' | 'landed',
  hex: string, target: string | null, progress: number, trainer: string | null,
  ready: boolean, cp: number, cohesion: number, locked: number, upgrade: boolean, planned: Moment, storesPaid: boolean, captured: boolean,
}
type Withdrawal = {
  unit: string, kind: 'infantry' | 'armor' | 'artillery' | 'anti-tank', city: 'cairo' | 'alexandria',
  toe: number, maxToe: number, out: Moment, returned: Moment | null,
}
type Forces = {
  newcomers: string[]
  diverted: { companies: number, trucks: number }
  arrivingTrucks: Record<Side,number>
  changed: Record<string,number>
  profiles: Record<string, Profile>
  assigned: Record<string, string>
  attached: Record<string, string>
  substitutes: string[]
  displaced: string[]
  former: Record<string,string>
  absorbed: Record<string,number>
  cadre: Record<string, string[]>
  training: Record<string, { stages: number, trainer: string | null, hex: string }>
  held: Record<string, 'regular' | 'tank' | 'other' | 'guards' | 'australian'>
  released: string[]
  withdrawn: Record<string, Moment>
  forfeited: string[]
  sabratha: string[]
  splits: { first: string, second: string, at: string }[]
  stopped: string[]
  withdrawals: Withdrawal[]
  rebuild: Record<string, number>
  upgraded: string[]
  guns: Record<string,AuxiliaryGuns>
  pools: Record<string, Pool>
  lots: Record<string, Lot>
  releaseTripoli: boolean
  releaseQuota: Record<string, number>
}
declare module '../model.ts' { interface Registers { forces: Forces } }

const book = (s: Game) => s.registers.forces
const info = (s: Game, u: Unit): Profile | undefined => book(s).profiles[u.id]
const spec = (s: Game, u: Unit) => info(s,u)?.specialty ?? 'standard'
function level(s: Game, u: Unit) {
  return info(s,u)?.level ?? (u.stacking >= 5 ? 'division' : u.stacking >= 2 ? 'brigade' :
    u.stacking === 0 && u.kind !== 'hq' ? 'company' : 'battalion')
}
const rank = { company: 0, battalion: 1, brigade: 2, group: 2, division: 3 }
const slot = (s: Game, u: Unit) => info(s,u)?.slot ?? u.kind
const live = (s: Game, key: string) => s.units[key]?.status === 'active'
const atBase = (u: Unit) => alexandria(u.hex) || cairo(u.hex)
const desertFox = (s: Game) => s.scenario === 'tobruk' || s.scenario === 'fox'

type Component = { count: number, unit?: string, any_of?: string[], counts_for_shell: boolean }
type ChartRow = { nation: string, parent: string, turns?: { from: number, to: number | null }, components: Component[] }
const formationTable = table('formation-organisation')
const rows: ChartRow[] = formationTable.rows
const partial: Record<string, { parts: number, min: number }> = formationTable.part_slots
function chart(s: Game, p: Unit, gt = s.turn) {
  const name = info(s,p)?.organisation
  if (!name) return
  const nation = p.side === 'cw' ? 'cw' : p.italian ? 'it' : 'de'
  return rows.find(e => e.nation === nation && e.parent === name &&
    (!e.turns || (e.turns.from <= gt && (e.turns.to ?? 111) >= gt)))
}

// R-141/142. A component is a single slot even where the chart offers
// alternatives. Multiple counters can jointly occupy one of the three
// special part-slots, in place of a single full-size counter.
function fit(s: Game, row: ChartRow, candidates: Unit[], forShell = false) {
  const slots = row.components.filter(c => !forShell || c.counts_for_shell)
    .flatMap(c => Array.from({ length: c.count }, () => c.any_of ?? [c.unit!]))
  // The unfigured Italian semi-motorised AT choice takes one company or
  // one battalion. Only an actual battalion slot can take three companies.
  const choices = slots.map(names => names.length === 1 && names.find(name => partial[name])).filter(Boolean) as string[]
  let best = -1
  let accepted = new Set<string>()
  for (let mask = 0; mask < 2 ** choices.length; mask++) {
    const split = new Set(choices.filter((_,i) => mask & (1 << i)))
    const expanded = slots.flatMap((names,pos) => {
      const part = names.find(k => split.has(k))
      return Array.from({ length: part ? partial[part].parts : 1 }, () => ({ names,pos,part }))
    })
    const assigned = new Map<number,Unit>()
    function place(u: Unit, tried: Set<number>): boolean {
      const v = info(s,u)
      if (!v) return false
      for (const [i,slot] of expanded.entries()) {
        if (tried.has(i)) continue
        if (slot.part ? !v.fillsPart.includes(slot.part) : !slot.names.some(key => v.fills.includes(key))) continue
        tried.add(i)
        const old = assigned.get(i)
        if (!old || place(old,tried)) {
          assigned.set(i,u)
          return true
        }
      }
      return false
    }
    for (const u of candidates) place(u,new Set())
    const filled = new Map<number,number>()
    for (const i of assigned.keys()) {
      const { pos,part } = expanded[i]
      filled.set(pos,(filled.get(pos) ?? 0) + (part ? 1/partial[part].min : 1))
    }
    const count = forShell ? [...filled.values()].filter(n => n >= 1).length : assigned.size
    if (count > best) {
      best = count
      accepted = new Set([...assigned.values()].map(u => u.id))
    }
  }
  return { count: best, max: slots.length, accepted }
}

export function isCommando(s: Game, u: Unit) {
  const type = spec(s,u)
  return type === 'layforce' || type === 'sas' ? type : null
}
export function isVeteran(s: Game, u: Unit) { return info(s,u)?.veteran }
export function canDepart(s: Game, u: Unit) {
  if (isReplacement(s,u)) return false
  if (s.phase === 'movement' && book(s).stopped.includes(u.id)) return false
  if (info(s,u)?.table === 'matruh' && (s.turn < 12 || (s.turn === 12 && s.stage === 1))) return false
  if (!desertFox(s) || u.side !== 'cw') return true
  if (s.turn === 26 && atBase(u)) return false
  return !book(s).held[u.id]
}

// Assignment survives distance. Only physical attachment joins counters into a stack.
function children(s: Game, p: Unit) {
  const links = book(s).attached, result: Unit[] = []
  for (const key in links) if (links[key] === p.id && live(s,key)) result.push(s.units[key])
  return result
}
function root(s: Game, u: Unit): Unit {
  const p = book(s).attached[u.id]
  return p && live(s,p) ? root(s,s.units[p]) : u
}
export const formationRoot = root
export function formation(s: Game, u: Unit): Unit[] {
  const key = root(s,u).id, links = book(s).attached
  const members = key === u.id ? [] : [s.units[key]]
  // Rebuild once per traversal. Drafts and scenario deployment may replace
  // or edit the link record in place, so nothing is cached across queries.
  const byParent = new Map<string, Unit[]>()
  for (const k in links) {
    if (!live(s,k)) continue
    const group = byParent.get(links[k])
    if (group) group.push(s.units[k])
    else byParent.set(links[k],[s.units[k]])
  }
  function visit(parent: string) {
    for (const c of byParent.get(parent) ?? []) {
      if (c.id !== u.id) members.push(c)
      visit(c.id)
    }
  }
  visit(key)
  return members
}

function shell(s: Game, u: Unit, contributions?: Record<string,number>): boolean {
  const own = level(s,u)
  if (own === 'company') return false
  const strength = contributions ? Math.min(u.toe,contributions[u.id] ?? 0) : u.toe
  if (own === 'battalion') return strength * (u.kind === 'gun' && spec(s,u) === 'standard' ? 4 : 2) < u.maxToe
  const roster = children(s,u)
  const row = chart(s,u)
  if (row) {
    const complete = roster.filter(c => !shell(s,c,contributions))
    const { count, max } = fit(s,row,complete,true)
    if (own === 'division') return count * 2 <= max
    if (max === 2 && count === 1) {
      return fit(s,row,roster.filter(c => !contributions || contributions[c.id] > 0),true).count < 2
    }
    return count * 3 < max * 2
  }
  const elements = roster.filter(c => rank[level(s,c)] === rank[own] - 1)
  const max = info(s,u)?.required ?? elements.length
  // §15.55 directly attached battalions cannot stand in for brigade HQs.
  if (max === 0) return roster.length > 0 || (!!contributions && strength * 2 < u.maxToe)
  const whole = elements.filter(c => !shell(s,c,contributions)).length
  if (own === 'division') return whole * 2 <= max
  const present = elements.filter(c => !contributions || contributions[c.id] > 0).length
  return !(max === 2 && present >= 2 && whole >= 1) && whole * 3 < max * 2
}
export function effectiveLevel(s: Game, u: Unit): 'division'|'brigade'|'battalion'|'company' {
  const base = rank[level(s,u)]
  return (['company','battalion','brigade','division'] as const)[Math.max(0,base - Number(shell(s,u)))]
}

/** §§15.52–55. Assess each participating formation once using only its
 * committed TOE. Detached counters compete on their own organization. */
export function combatSize(s: Game, contributions: Record<string,number>): number {
  const formations = new Set<Unit>()
  for (const [key,points] of Object.entries(contributions)) {
    if (points > 0 && live(s,key)) formations.add(root(s,s.units[key]))
  }
  let best = 0
  for (const u of formations) {
    if (u.kind === 'hq' && !children(s,u).length) continue
    const sp = [5,3,2,1,0].find(n => n <= u.stacking) ?? 0
    best = Math.max(best, !shell(s,u,contributions) ? sp : sp === 5 ? 3 : sp >= 2 ? 1 : 0)
  }
  return best
}

/** §9.4 value for a tracked counter. Truck road-space is handled by movement. */
export function stacking(s: Game, u: Unit): number {
  if (u.status !== 'active' || u.kind === 'sgsu' || u.kind === 'truck' || live(s,book(s).attached[u.id]) || isReplacement(s,u)) return 0
  if (info(s,u)?.garrison === u.hex) return 0
  if (u.work === 'training' && (Object.values(book(s).training).some(t => t.trainer === u.id) ||
    Object.values(book(s).lots).some(l => l.trainer === u.id))) return 0
  if (u.kind === 'hq' && !children(s,u).length) return 0
  if (!shell(s,u)) return u.stacking
  return level(s,u) === 'division' ? 3 : rank[level(s,u)] === 2 ? 1 : 0
}

function vacant(s: Game, u: Unit, p: Unit, reclaim = false) {
  const f = book(s), name = slot(s,u), limit = info(s,p)?.slots[name] ?? 0
  const fills = Object.keys(f.assigned).filter(k => f.assigned[k] === p.id)
    .concat(reclaim ? [] : f.substitutes.filter(k => f.attached[k] === p.id))
    .filter(k => k !== u.id && live(s,k)).map(k => s.units[k])
  const row = chart(s,p)
  if (row) return fit(s,row,[...fills,u]).count > fit(s,row,fills).count
  return fills.filter(c => slot(s,c) === name).length < limit
}

// §19.46. A substitute's internal organization is not another extra attachment.
function extras(s: Game, p: Unit): Unit[] {
  const f = book(s)
  return children(s,p).flatMap(c => f.substitutes.includes(c.id) ? [] :
    [...(f.assigned[c.id] === p.id ? [] : [c]), ...extras(s,c)])
}

function checkAttachments(s: Game, p: Unit, recursive = true) {
  const type = level(s,p), force = type === 'group' ? children(s,p) : extras(s,p)
  if (s.phase === 'setup' && !s.world && info(s,p)?.oversized) return
  const companies = force.filter(u => level(s,u) === 'company').length
  const battalions = force.length - companies
  const counted = type === 'group' ? force.filter(u=>level(s,u)!=='company') : force
  const armor = counted.filter(u => u.kind === 'armor').length
  const infantry = counted.filter(u => u.kind === 'infantry' && !['heavyWeapons','machineGun'].includes(spec(s,u))).length
  const brigades = force.filter(u => rank[level(s,u)] === 2).length
  const armored = info(s,p)?.armor
  const row = info(s,p)?.table
  let allowed: boolean
  if (type === 'group') {
    allowed = brigades === 0 && armor <= 1 && infantry <= 2 &&
      battalions <= (p.italian ? 3 : 4) && companies <= (p.italian ? 1 : 2)
    if (p.italian) allowed = allowed && force.every(u=>u.italian)
    else {
      // German O/A note 4 limits Italians across all Kampfgruppen together.
      const attached = Object.entries(book(s).attached)
      const italians = attached.filter(([key,parent])=>s.units[key]?.italian && live(s,key) &&
        !s.units[parent]?.italian && book(s).profiles[parent]?.level === 'group')
      allowed = allowed && italians.length <= 3 && force.filter(u=>u.kind === 'gun').length <= 2
    }
  } else if (type === 'battalion') {
    allowed = battalions === 0 && companies <= (p.italian ? 0 : 1)
  } else {
    // Two company-equivalents are free, then three use a battalion slot.
    const size = battalions + Math.ceil(Math.max(0, companies - 2) / 3)
    if (row === 'matruh' && s.turn <= 12) {
      allowed = !brigades && size <= 6 && !armor && force.filter(u => u.kind === 'gun').length <= 1
    } else if (row === 'selby') {
      allowed = !brigades && size <= 5 && !armor && !force.some(u => u.kind === 'recce') && infantry <= 3
    } else if (row === 'artilleryHQ') {
      allowed = !brigades && size <= 1 && force.every(u => u.kind === 'gun' && spec(s,u) === 'standard')
    } else if (row === 'tankGroup') {
      allowed = !brigades && size <= 2
    } else if (p.side === 'cw') {
      const late = s.turn >= 68
      if (type === 'division') allowed = !brigades && size <= (late && armored ? 3 : 2) && infantry <= 1 && armor <= (late && armored ? 1 : 0)
      else allowed = armored ? size <= (late ? 1 : 2) && !armor && (late || infantry <= 1) : size <= 1
    } else if (p.italian) {
      allowed = type === 'division' ? !brigades && size <= 2 && (!!armored || armor + infantry <= 1) : size <= 1
    } else {
      allowed = type === 'division' ? !armor && brigades <= 1 && size <= (brigades ? (armored ? 2 : 1) : (armored ? 4 : 3)) : size <= 1
    }
  }
  check(allowed, '§§19.46, 19.5, 19.7 Attachment limit exceeded at ' + p.id)
  const superior = book(s).attached[p.id]
  if (recursive && superior && live(s,superior)) checkAttachments(s,s.units[superior])
}

/** §59.2 preserves printed deployments without granting extra future slots. */
export function markOversized(s: Game) {
  const f = book(s)
  for (const key of new Set(Object.values(f.attached))) {
    const p = s.units[key], v = f.profiles[key]
    if (!v || !p) continue
    try {
      checkAttachments(s,p,false)
    } catch (e) {
      if (!(e instanceof RuleError)) throw e
      v.oversized = true
    }
  }
}

function eligibleParent(s: Game, u: Unit, p: Unit) {
  check(!isReplacement(s,u) && !isReplacement(s,p), '§20.41 Unabsorbed replacements cannot join a formation')
  check(rank[level(s,p)] > rank[level(s,u)] ||
    (info(s,p)?.organisation === '15-infantry-brigade' && info(s,u)?.organisation === 'infantry-regiment'),
    '§19.14 Parent must be a higher formation')
  check(!['truck','sgsu','recovery'].includes(u.kind), '§19 Use transport orders for service counters')
  check(!['truck','sgsu','recovery','raider'].includes(p.kind), '§19 Ineligible parent')
}

function attach(s: Game, u: Unit, p: Unit, substitute: boolean, free: boolean) {
  const f = book(s)
  eligibleParent(s,u,p)
  check(!f.attached[u.id] && u.hex === p.hex, '§19.13 Already attached or in another hex')
  const own = f.assigned[u.id] === p.id
  if (!free) {
    check(own || s.phase === 'reorganization', '§19.42 Outside reorganization only assigned units may attach')
    spend(u, own ? 1 : 2)
    spend(p, own ? 1 : 2)
  }
  if (substitute) {
    check(!own && vacant(s,u,p), '§19.45 No vacant assignment for this substitute')
    const row=chart(s,u)
    if (row) {
      const ownRoster=Object.keys(f.assigned).filter(k=>f.assigned[k]===u.id && live(s,k)).map(k=>s.units[k])
      check(fit(s,row,ownRoster).count===ownRoster.length, '§19.45 A substitute cannot exceed its chart organization')
    }
    f.substitutes.push(u.id)
  }
  f.attached[u.id] = p.id
  checkAttachments(s,p)
}
function unlink(f: Forces, key: string) {
  delete f.attached[key]
  f.substitutes = f.substitutes.filter(k => k !== key)
  f.displaced = f.displaced.filter(k => k !== key)
}

// Axis O/A, Kampfgruppen HQ notes 1–4. Detaching the last national
// contingent dissolves the HQ. A combat loss alone does not do this.
function dissolve(s: Game, p: Unit, leaving: Unit[]) {
  if (level(s,p) !== 'group' || !leaving.some(v=>v.italian === p.italian)) return
  const f = book(s), rest = children(s,p)
  if (rest.some(v=>v.italian === p.italian)) return
  check(!attachedTrucks(s,p).length && !s.registers.prisoners.guards[p.id] && !Object.values(p.stock).some(Boolean),
    '§19.7 Clear HQ supplies, guards and transport before disbandment')
  for (const v of rest) unlink(f,v.id)
  if (f.attached[p.id]) unlink(f,p.id)
  const guns = f.guns[p.id]
  if (guns) {
    receiveRepaired(s,'axis',p.hex,'gun',guns.model,guns.quantity,guns.model.startsWith('weapon:it:'))
    loseGuns(s,p,guns.quantity)
  }
  p.status = 'withdrawn'
  f.splits = f.splits.filter(q=>q.first !== p.id && q.second !== p.id)
}

/** R-180. Returning assignments take precedence. A displaced substitute
 * stays attached at the normal limit, or detaches free next reorganization. */
export function settleAssignments(s: Game) {
  const f = book(s)
  for (const key of [...f.substitutes]) {
    const parent = f.attached[key], u = s.units[key]
    if (parent && live(s,parent) && live(s,key) && !vacant(s,u,s.units[parent])) {
      f.substitutes = f.substitutes.filter(k => k !== key)
      if (f.assigned[key] !== parent) f.displaced.push(key)
    }
  }
  if (s.phase !== 'reorganization') return
  if (s.stage === 1 && [19,71,92].includes(s.turn)) {
    for (const p of rosterValues(s.units)) {
      if (p.side !== 'cw' || p.status !== 'active') continue
      const row = chart(s,p)
      if (!row || row.turns?.from !== s.turn) continue
      const roster = Object.keys(f.assigned).filter(k => f.assigned[k] === p.id).map(k => s.units[k])
      const previous = chart(s,p,s.turn-1)
      const retained = fit(s,row,roster).accepted
      for (const key of previous ? fit(s,previous,roster).accepted : []) {
        if (retained.has(key)) continue
        delete f.assigned[key]
        if (f.attached[key] === p.id) f.displaced.push(key)
      }
      const v = info(s,p)!
      v.required = fit(s,row,[],true).max
      f.changed[p.id] = s.turn
    }
  }
  for (const key of [...f.displaced]) {
    const p = f.attached[key]
    if (!p || !live(s,p)) continue
    try {
      checkAttachments(s,s.units[p])
    } catch (e) {
      if (!(e instanceof RuleError)) throw e
      unlink(f,key)
    }
  }
  f.displaced = []
}

/** §§19.86, 19.98. Separate weapons never increase the host's TOE. */
export function loseGuns(s: Game, u: Unit, n: number, model?: string) {
  const guns = book(s).guns[u.id]
  check(guns && Number.isSafeInteger(n) && n >= 0 && n <= guns.quantity, '§19.86 Invalid auxiliary gun loss')
  check(!model || (model === guns.model || model === guns.secondModel) && (!guns.secondModel || n <= 1),
    '§19.94 Invalid auxiliary gun model')
  if (n && guns.secondModel) {
    if (model !== guns.secondModel) guns.model = guns.secondModel
    delete guns.secondModel
  }
  guns.quantity -= n
  if (guns.quantity > 0) return
  if (u.kind === 'hq') u.cpa = guns.baseCpa
  delete book(s).guns[u.id]
}

function reconcile(s: Game) {
  const f = book(s)
  for (const key of Object.keys(f.training)) if (!live(s,key)) delete f.training[key]
  // §19.44 A detached pair can continue together. On separation the counter
  // left behind has completed its movement for this segment.
  if (s.phase === 'movement') f.splits = f.splits.filter(pair => {
    const a = s.units[pair.first], b = s.units[pair.second]
    if (!live(s,a.id) || !live(s,b.id)) return false
    if (a.hex === b.hex) {
      pair.at = a.hex
      return true
    }
    const stopped = a.hex === pair.at ? a.id : b.id
    if (!f.stopped.includes(stopped)) f.stopped.push(stopped)
    return false
  })
  // Keep the last roster of a destroyed HQ for the §19.63 revival test.
  // Capture the complete roster before removing the first link to that HQ.
  for (const key in f.assigned) {
    const p = f.assigned[key], u = s.units[key], active = live(s,p)
    if (!active && !f.cadre[p]) f.cadre[p] = Object.keys(f.assigned).filter(k => f.assigned[k] === p)
    if (!active || u?.status !== 'active') {
      if (u?.status === 'eliminated' && u.maxToe <= 2) f.former[key] = p
      delete f.assigned[key]
    }
  }
  for (const key in f.attached) {
    const u = s.units[key], parent = s.units[f.attached[key]]
    if (u?.status !== 'active' || parent?.status !== 'active' || u.hex !== parent.hex) unlink(f,key)
  }
  for (const u of rosterValues(s.units)) {
    if (u.status !== 'eliminated' && u.status !== 'captured') continue
    if (f.guns[u.id]) loseGuns(s,u,f.guns[u.id].quantity)
    if (u.status === 'eliminated' && s.scenario !== 'last-chance' && !f.forfeited.includes(u.id) &&
      (spec(s,u) === 'construction' || isConstructionBattalion(s,u))) f.rebuild[u.id] ??= index(s) + 6
  }
}

const organizationOrders = [
  order('forces.exchange', 'reorganization', 'cw', '19.26', z.strictObject({ first: id, second: id }), (s, actor, d) => {
    const f = book(s), a = unit(s,d.first,actor), b = unit(s,d.second,actor)
    const x = f.assigned[a.id], y = f.assigned[b.id]
    check(x && y && x !== y && level(s,s.units[x]) === 'brigade' && level(s,s.units[y]) === 'brigade' &&
      level(s,a) === 'battalion' && level(s,b) === 'battalion', '§19.26 Exchange battalions of separate brigades')
    check(f.attached[a.id] === y && f.attached[b.id] === x, '§19.21 Attach to each receiving brigade first')
    delete f.assigned[a.id]
    delete f.assigned[b.id]
    check(vacant(s,a,s.units[y]) && vacant(s,b,s.units[x]), '§19.26 Incompatible slots')
    f.assigned[a.id] = y
    f.assigned[b.id] = x
    f.substitutes = f.substitutes.filter(k => k !== a.id && k !== b.id)
  }),
  order('forces.restructure', 'reorganization', 'cw', '19.25, 19.31',
    z.strictObject({ parent: id, slots: z.record(id,count), required: positive, excess: z.array(id).max(200) }),
    (s, actor, d) => {
      const f = book(s), p = unit(s,d.parent,actor), v = info(s,p)
      check(v?.armor && ['brigade','division'].includes(level(s,p)) && [19,71,92].includes(s.turn) &&
        f.changed[p.id] !== s.turn, '§19.25 No change in authorized organization now')
      const current = Object.keys(f.assigned).filter(k => f.assigned[k] === p.id)
      const remaining = (name: string) => current.filter(k => f.assigned[k] && slot(s,s.units[k]) === name).length
      for (const key of d.excess) {
        check(f.assigned[key] === p.id, '§19.25 Only unassign excess own elements')
        const name = slot(s,s.units[key])
        check(remaining(name) > (d.slots[name] ?? 0), '§19.25 Cannot unassign a retained place')
        delete f.assigned[key]
      }
      for (const k of current) {
        const name = slot(s,s.units[k])
        check(remaining(name) <= (d.slots[name] ?? 0), '§19.25 Remove all assignments above the new limit')
      }
      v.slots = d.slots
      v.required = d.required
      f.changed[p.id] = s.turn
      checkAttachments(s,p)
    }),
  order('forces.profile', ['setup','arrivals','reorganization'], 'both', '9.2, 17.31, 19.3', profile, (s, actor, d) => {
    const u = unit(s,d.unit,actor), f = book(s)
    check(!f.profiles[u.id] && !f.attached[u.id] && !f.assigned[u.id] && !children(s,u).length, 'Register OA details once before organizing a counter')
    check(!d.oversized || s.phase === 'setup', '§59.2 Oversized formations are a starting deployment exception')
    if (d.table) {
      const allied = d.table === 'matruh' || d.table === 'selby'
      check((allied && actor === 'cw') || (!allied && actor === 'axis' && (d.table === 'tankGroup') === u.italian),
        '§19.5 Wrong nationality for this attachment table')
    }
    if (['layforce','sas','paratroop','bersaglieri','machineGun','heavyWeapons'].includes(d.specialty)) {
      check(u.kind === 'infantry', '§20.3 Requires an infantry unit')
    }
    if (['antiTank','antiAir','airborneGun'].includes(d.specialty)) check(u.kind === 'gun', '§20.3 Requires a gun unit')
    if (['armoredCar','unarmoredRecce'].includes(d.specialty) || d.recceEligible) check(u.kind === 'recce', '§20.5 Requires a recce unit')
    if (d.infantryEligible) check(actor === 'cw' && u.kind === 'infantry', '§20.77 Commonwealth infantry only')
    check(d.basic === undefined || (actor === 'cw' && d.basic >= u.morale), '§17.3 Only Commonwealth units train toward basic morale')
    if (d.level === 'group') {
      check(actor === 'axis' && u.kind === 'hq' && s.phase !== 'arrivals', '§19.71 Battle groups use an Axis HQ')
      const groups = Object.keys(f.profiles).filter(k => live(s,k) && s.units[k].italian && f.profiles[k].level === 'group')
      check(!u.italian || groups.length < 2, '§19.73 Maximum of two Italian battle groups')
    }
    if (['layforce','sas'].includes(d.specialty)) check(actor === 'cw', '§27.7 Commonwealth commandos only')
    if (d.specialty === 'construction') check(actor === 'cw' && u.kind === 'engineer', '§20.3 CW construction battalion only')
    if (d.atLimit) check(actor === 'cw' ? u.kind === 'infantry' && d.atLimit <= 2 : u.kind === 'hq', '§19.8–9 Incorrect AT allowance')
    f.profiles[u.id] = d
  }),
  order('forces.assign', ['setup','reorganization','arrivals'], 'both', '19.1–3', z.strictObject({
    unit: id, parent: id, historicalMonth: turn.optional().describe('A GT in the authorized OA reassignment month'),
    shuffle: z.boolean().default(false),
  }), (s, actor, d) => {
    const f = book(s), u = unit(s,d.unit,actor), p = unit(s,d.parent,actor)
    eligibleParent(s,u,p)
    const old = f.assigned[u.id]
    check(old !== p.id, '§19.13 Already assigned')
    if (s.phase === 'arrivals') check(f.newcomers.includes(u.id), '§20.1 Only new reinforcements may receive historical assignments here')
    if (s.phase === 'reorganization') check(f.attached[u.id] === p.id, '§19.21 Attach before assigning')
    if (old || info(s,u)?.absentParent) {
      const swap = d.shuffle && actor === 'cw' && level(s,u) === 'battalion' && level(s,p) === 'brigade' &&
        (!old || level(s,s.units[old]) === 'brigade')
      const historical = !info(s,u)?.absentParent && d.historicalMonth !== undefined && month(d.historicalMonth) === month(s.turn)
      check(s.phase === 'reorganization' && (swap || historical), '§19.24–28 Assignment is permanent except for an applicable shift')
    }
    check(vacant(s,u,p), '§19.28 No vacant slot. Detached units still occupy their places')
    f.assigned[u.id] = p.id
    f.substitutes = f.substitutes.filter(k => k !== u.id)
    if (old && f.attached[u.id] === old) checkAttachments(s,s.units[old])
  }),
  order('forces.attach', ['setup','arrivals','reorganization','movement','reaction','retreat'], 'both', '19.41–46',
    z.strictObject({ unit: id, parent: id, substitute: z.boolean().default(false) }), (s, actor, d) => {
      const u = unit(s,d.unit,actor), p = unit(s,d.parent,actor)
      if (s.phase === 'arrivals') check(book(s).newcomers.includes(u.id), '§20.1 Only arriving units may attach during arrivals')
      attach(s,u,p,d.substitute,s.phase === 'setup' || s.phase === 'arrivals')
    }),
  order('forces.detach', ['setup','reorganization','movement','reaction','retreat'], 'both', '19.43–47',
    z.strictObject({ unit: id, with: id.optional(), trucks: z.array(id).max(2000).default([]) }), (s, actor, d) => {
      const f = book(s), u = unit(s,d.unit,actor)
      check(f.attached[u.id], '§19.43 Not attached')
      const p = unit(s,f.attached[u.id],actor)
      const trigger = s.phase === 'reaction' ? s.registers.movement.trigger : null
      const formation = root(s,p)
      const sizeBefore = trigger ? stacking(s,formation) : 0
      const detach = (c: Unit) => {
        check(f.attached[c.id] === p.id, '§19.47 Both units must be attached to the same parent')
        if (s.phase === 'reaction') {
          check(trigger?.adjacent.includes(c.id) && actor !== s.phasing && !c.engaged && !c.airPinned && !c.railUsed,
            '§8.56 Detach only in response to the current approach')
          check(level(s,c)!=='brigade' || level(s,p)!=='division' || !children(s,c).length,
            '§8.56 Detach all subordinate units before a brigade HQ reacts')
        }
        if (s.phase !== 'setup') {
          check(f.assigned[c.id] === p.id || s.phase === 'reorganization' || s.phase === 'reaction' ||
            (s.phase === 'movement' && actor === s.phasing), '§19.44 Cannot detach an extra unit now')
          spend(c,1)
          spend(p,1)
        }
        if (c === u && d.trucks.length) takeTrucks(s,p,u,d.trucks)
        if (trigger) check(c.motorized, '§8.56 A reacting unit must be motorized')
        if (s.phase === 'movement' && s.phasing === actor) f.splits.push({ first: p.id, second: c.id, at: c.hex })
        unlink(f,c.id)
      }
      detach(u)
      if (d.with) {
        const target = unit(s,d.with,actor)
        detach(target)
        attach(s,u,target,false,true)
      }
      if (trigger && trigger.declared === p.hex) {
        const attacker=unit(s,trigger.mover,s.phasing!)
        const size=stacking(s,attacker)
        const immune=(n:number)=>(size<=1 && n>=5) || (size===0 && n>=2)
        check(effectiveCPA(attacker)<effectiveCPA(formation)+6 || !immune(sizeBefore) || immune(stacking(s,formation)),
          '§8.56 Detachment cannot newly pin the parent formation')
      }
      dissolve(s,p,d.with ? [u,s.units[d.with]] : [u])
    }),
]

// Each planned row carries a game-turn and stage. Shipping binds the row one
// turn before arrival; its tonnage must not shorten the §20.63 lead time.
function lot(s: Game, key: string, owner?: Side) {
  const lots = book(s).lots, l = lots[key]
  check(Object.hasOwn(lots,key) && (!owner || l.side === owner), '§20 Unknown replacement lot ' + key)
  return l
}
function newLot(s: Game, key: string, owner: Side, kind: Kind, model: string, qty: number, at: string): Lot {
  check(!Object.hasOwn(book(s).lots,key), '§20 Duplicate replacement lot')
  delete s.registers.breakdown.wear['#R:' + key]
  const l: Lot = {
    id: key, side: owner, kind, model, quantity: qty, pool: null,
    due: date(s), state: 'landed', hex: at, target: null, italian: false, progress: 0,
    trainer: null, ready: false, cp: 0, cohesion: 0, locked: 0, upgrade: false, planned: date(s), storesPaid: false, captured: false,
  }
  book(s).lots[key] = l
  return l
}
function reference(s: Game, prefix: string, owner: Side) {
  if (s.world) prefix += owner + '-'
  let i = 1
  while (Object.hasOwn(book(s).lots,prefix + i) || Object.hasOwn(s.units,prefix + i)) ++i
  return prefix + i
}

function dispatchTrucks(s: Game, l: Lot) {
  check(l.kind === 'truck', '§20 Truck replacement type required')
  const model = z.enum(['light','medium','heavy']).parse(l.model.toLowerCase())
  const key = s.units[l.id] ? reference(s,'trucks-',l.side) : l.id
  const origin = l.italian ? 'italian' : (l.captured ? other(l.side) : l.side) === 'cw' ? 'cw' : 'german'
  addTrucks(s,l.side,key,l.hex,s.logistics ? model : 'medium',l.quantity,origin)
  delete book(s).lots[l.id]
}

/** §22.5 repair returns already-trained materiel. */
export function receiveRepaired(s: Game, owner: Side, h: string, kind: Exclude<Kind,'infantry'>, model: string, qty: number, italian = false, captured = false) {
  const l = newLot(s,reference(s,captured ? 'captured-' : 'repaired-',owner),owner,kind,model,positive.parse(qty),h)
  l.ready = true
  l.italian = italian
  l.captured = captured
  if (kind === 'truck') dispatchTrucks(s,l)
  return l.id
}
export function repatriate(s: Game, owner: Side, qty: number, h: string, italian = false) {
  const l = newLot(s,reference(s,'returned-',owner),owner,'infantry','repatriated',positive.parse(qty),h)
  l.italian = italian
  l.state = 'planned'
  l.due.turn += 4
}
/** §20.42. Combat can address each lot while defending against assault. */
export function isReplacement(_s: Game, u: Unit) {
  return u.id.startsWith('rp-defense:')
}
export function forfeit(s: Game, victim: Side, h: string): Lot[] {
  const lost: Lot[] = []
  for (const l of Object.values(book(s).lots)) {
    if (l.side === victim && l.state === 'landed' && l.hex === h && !s.units['rp-defense:' + l.id]) {
      lost.push(l)
      delete book(s).lots[l.id]
    }
  }
  return lost
}

export function axisAwaiting(s: Game, turn: number) {
  return Object.values(book(s).lots)
    .filter(l => l.side === 'axis' && l.pool && l.state === 'planned' && l.due.turn === turn).map(l => l.id)
}
export function replacementInfo(s: Game, key: string) {
  const l = lot(s,key,'axis')
  check(l.pool && l.state !== 'landed', '§56.24 Only production lots awaiting delivery use shipping')
  const nation = l.italian ? 'italian' : 'german'
  const group = l.kind === 'tank' || l.kind === 'gun' ? nation + ':' + l.kind : l.kind
  return { quantity: l.quantity, tons: book(s).pools[l.pool].tons * l.quantity, kind: l.kind, group }
}
export function shipReplacements(s: Game, ids: string[], turn: number, stage: Stage) {
  let tons = 0
  for (const key of ids) {
    const l = lot(s,key,'axis')
    check(l.state === 'planned' && l.due.turn === turn && l.due.stage === stage, '§20.63 Replacement already allocated or scheduled for another stage')
    tons += replacementInfo(s,key).tons
    l.state = 'aboard'
  }
  return tons
}
function refund(s: Game, l: Lot) {
  check(l.pool, '§56.15 Only pool shipments may be canceled')
  const pool = book(s).pools[l.pool]
  pool.remaining += l.quantity
  pool.used[l.due.turn] -= l.quantity
  delete book(s).lots[l.id]
}
export function cancelReplacements(s: Game, ids: string[]) {
  for (const key of ids) {
    const l = lot(s,key,'axis')
    check(l.state === 'aboard', '§56.15 Replacement lot was not booked')
    refund(s,l)
  }
}
function land(s: Game, l: Lot) {
  l.state = 'landed'
  l.due = date(s)
  // §58.43 rounds one total at arrival even when production is split over
  // multiple lots or held in Tripoli pending a later §63.47 release.
  if (s.mode === 'logistics' && l.kind === 'truck' && l.pool) {
    const total = book(s).arrivingTrucks, before = total[l.side]
    total[l.side] += l.quantity
    l.quantity -= Math.ceil(total[l.side] / 10) - Math.ceil(before / 10)
    if (!l.quantity) {
      delete book(s).lots[l.id]
      return
    }
  }
  if (s.scenario === 'long-retreat' && l.side === 'axis' && l.pool) {
    check(tripoli(l.hex), '§63.47 Long Retreat replacements may only land at Tripoli')
    l.locked = l.quantity
  }
  if (l.kind === 'truck' && !l.locked) dispatchTrucks(s,l)
}
export function landHomeLot(s: Game, key: string, location: string) {
  const l = lot(s,key,'cw')
  check(s.phase === 'arrivals' && l.pool && l.state === 'planned' && index(l.due) <= index(s) &&
    (cairo(location) || alexandria(location)), '§20.76 Invalid arrival at a home base')
  l.hex = location
  land(s,l)
}
export function landReplacements(s: Game, ids: string[], port: string, losses: Record<string,number>) {
  for (const key of ids) {
    const l = lot(s,key,'axis'), loss = count.parse(losses[key] ?? 0)
    check(l.state === 'aboard' && index(l.due) <= index(s), '§20.21 Wrong replacement arrival stage')
    check(loss <= l.quantity, '§41.67 Loss exceeds shipped quantity')
    l.quantity -= loss
    if (!l.quantity) delete book(s).lots[key]
    else {
      l.hex = port
      land(s,l)
    }
  }
}

function availability(s: Game, side: Side, gt: number) {
  if (s.scenario === 'last-chance') return false
  if (side !== 'cw') return true
  switch (s.scenario) {
    case 'campaign': case 'italian': case 'graziani': return gt >= 7
    case 'fox': case 'tobruk': return gt >= 27
    case 'long-retreat': return gt >= 105
    default: return true
  }
}
function preplanned(s: Game, owner: Side, gt: number) {
  if (owner === 'cw') return s.scenario === 'long-retreat' && (gt === 105 || gt === 106)
  if (desertFox(s)) return gt === 27 || gt === 28
  if (s.scenario === 'crusader') return gt === 57 || gt === 58
  return s.turn === 1 && gt <= 2
}
function periodIndex(gt: number, pool: Pool) {
  return pool.period === 'month' ? month(gt) : pool.period === 'fortnight' ? Math.floor((gt+1)/2) : gt
}
function reserve(pool: Pool, gt: number, quantity: number) {
  const planned = Object.entries(pool.used).reduce((total,[turn,n]) =>
    total + (periodIndex(+turn,pool) === periodIndex(gt,pool) ? n : 0),0)
  check(quantity <= pool.remaining && planned + quantity <= pool.limit, '§20.61 Replacement pool or period limit exceeded')
  pool.remaining -= quantity
  pool.used[gt] = (pool.used[gt] ?? 0) + quantity
}
/** §44.18. The air module handles date and installation limits at Malta. */
export function divertAA(s: Game, key: string, weight: 'light' | 'heavy') {
  const p = book(s).pools[key]
  check(p?.side === 'cw' && p.kind === 'gun' && p.aa === weight && s.turn >= p.from && s.turn <= p.through,
    '§44.18 Requires a current Commonwealth AA replacement pool of this weight')
  reserve(p,s.turn,1)
}
function planDate(s: Game, pool: Pool, due: Moment) {
  check(index(due) >= index(s) && index(due) <= index(catalog[s.scenario].end) && availability(s,pool.side,due.turn),
    '§§60–63 Replacements prohibited on that date')
  if (s.phase === 'setup') {
    check(preplanned(s,pool.side,due.turn), '§§60–63 No preplanning exception for that date')
    return
  }
  check(s.turn >= pool.from && s.turn <= pool.through, '§20.72 Use the planning date, not the arrival date')
  if (pool.side === 'axis') {
    check(due.turn >= s.turn + 2, '§20.63 Axis replacements need two game-turns of notice')
  } else if (pool.kind === 'infantry' || pool.kind === 'truck') {
    check(due.turn === s.turn + 4, '§20.78 Infantry and truck production arrives four turns later')
  } else {
    check((s.turn+1) % 4 === 0 && month(due.turn) === month(s.turn)+1, '§20.72 Plan next month in its preceding first week')
  }
}
const production = (s: Game) => s.scenario !== 'last-chance'
const planning = [
  order('forces.reinforce', 'arrivals', 'both', '20.11–15, 61.38', z.strictObject({
    counter: unitSchema, schedule: id, arrival: z.enum(['normal','layforce','australian18']).default('normal'),
    clearToBenghazi: z.literal(true).optional().describe('No Commonwealth combat units at or west of Mersa Matruh, stacking legal'),
  }), (s, actor, d) => {
    const f = book(s), u = makeUnit(actor,d.counter)
    check(!s.units[u.id] && !f.lots[u.id] && u.kind !== 'sgsu', '§20.11 Duplicate counter or SGSU, use air.squadron for §34.82')
    if (actor === 'axis') {
      check(d.arrival === 'normal', '§20.15 Only Commonwealth reinforcements have these exceptions')
      if (!tripoli(u.hex)) {
        const port = portInfo(s,'benghazi')
        check((u.hex === port.hex || code(u.hex) === 'BENGHAZI') && d.clearToBenghazi &&
          port.side === actor && port.efficiency >= 3, '§20.15 Axis must enter Tripoli unless Benghazi qualifies')
        check(u.stacking <= 1 || u.kind === 'truck', '§20.15 Only a battalion or companies may divert')
        const trucks = u.kind === 'truck' ? u.toe : 0
        const companies = trucks ? 0 : u.stacking === 0 ? 1 : 2
        check(f.diverted.companies + companies <= 2 && f.diverted.trucks + trucks <= 10 &&
          (!trucks || f.diverted.companies > 0), '§20.15 Diversion or attached truck limit')
        useReplacementSP(s,'benghazi',companies/2 + trucks/10)
        f.diverted.companies += companies
        f.diverted.trucks += trucks
      }
    } else if (d.arrival === 'layforce') {
      check(s.turn === 19 && alexandria(u.hex), '§20.14 Layforce arrives at Alexandria in GT 19')
      f.profiles[u.id] = profile.parse({ unit: u.id, specialty: 'layforce' })
    } else if (d.arrival === 'australian18') {
      check(desertFox(s) && s.turn === 27 && s.stage === 1 && alexandria(u.hex), '§61.38 18th Australian arrival is GT 27.1 in Alexandria')
      f.held[u.id] = 'australian'
    } else check(cairo(u.hex), '§20.14 Commonwealth reinforcements arrive at Cairo')
    f.newcomers.push(u.id)
    editUnits(s)[u.id] = u
  }, production),
  order('forces.unplan', ['setup','convoySchedule'], 'both', '20.6–7', z.strictObject({ lot: id }), (s, actor, d) => {
    const l = lot(s,d.lot,actor)
    check(l.state === 'planned' && index(l.planned) === index(s), '§20 Cannot edit a closed or shipped plan')
    refund(s,l)
  }, production),
  order('forces.pool', ['setup','convoySchedule'], 'both', '20.6–7, 63.38, 63.47', offer, (s, actor, d) => {
    const f = book(s)
    check(!f.pools[d.id] && d.from <= d.through, '§20 Invalid or duplicate production row')
    check(!d.italian || actor === 'axis', '§20.6 Italian replacement points belong to Axis')
    check(!d.aa || (d.kind === 'gun' && actor === 'cw'), '§44.18 Only Commonwealth gun pools can supply Malta')
    check(actor !== 'axis' || !s.logistics || d.tons > 0, '§20.62 Missing shipping tonnage')
    if (d.kind === 'truck') {
      const type = d.model.toLowerCase()
      check(['light','medium','heavy'].includes(type), '§20.66 Truck model must be light, medium or heavy')
      check(s.logistics || type === 'medium' || (s.air && type === 'heavy'), '§32.52, 47.53 Ineligible motorization source')
    }
    let remaining = d.total
    if (s.scenario === 'long-retreat') {
      if (actor === 'axis') remaining = Math.floor(d.total / 20)
      else if (d.kind !== 'truck' && d.kind !== 'infantry') remaining = Math.ceil(d.total / 10)
    }
    f.pools[d.id] = { ...d, side: actor, remaining, used: {} }
  }, production),
  order('forces.plan', ['setup','convoySchedule'], 'both', '20.21, 20.61–76', z.strictObject({
    pool: id, id, quantity: positive, turn, stage, hex: hex.optional(), target: id.optional(),
    upgrade: z.boolean().default(false),
  }), (s, actor, d) => {
    const pool = book(s).pools[d.pool]
    check(pool?.side === actor, '§20 Unknown production row for this side')
    planDate(s,pool,d)
    reserve(pool,d.turn,d.quantity)
    check(!d.upgrade || (actor === 'cw' && pool.kind === 'infantry' && d.turn >= 87), '§20.77 Invalid infantry upgrade allocation')
    const l = newLot(s,d.id,actor,pool.kind,pool.model,d.quantity,d.hex ?? (actor === 'cw' ? 'Cairo' : 'Tripoli'))
    if (actor === 'cw') check(cairo(l.hex) || alexandria(l.hex), '§20.76 Use Cairo or Alexandria')
    l.state = 'planned'
    l.pool = pool.id
    l.italian = pool.italian
    l.target = d.target ?? null
    l.upgrade = d.upgrade
    l.due = date(d)
  }, production),
  order('forces.receive', ['setup','arrivals'], 'both', '20.21–22, 20.75', z.strictObject({
    id, kind, model: id, quantity: positive, hex, target: id.optional(), ready: z.boolean().default(false),
    italian: z.boolean().default(false),
    schedule: id.describe('Initial scenario provision or dated reinforcement-track entry, excluding production'),
  }), (s, actor, d) => {
    check(s.phase === 'setup' || availability(s,actor,s.turn), '§§60–63 Replacement arrival prohibited')
    check(!d.ready || s.phase === 'setup', '§20.43 New replacements require training')
    const l = newLot(s,d.id,actor,d.kind,d.model,d.quantity,d.hex)
    l.italian = d.italian && actor === 'axis'
    l.target = d.target ?? null
    l.ready = d.ready
    land(s,l)
  }, production),
]

export function validatePlans(s: Game) {
  const counts: Record<number,{ quantities: number[], trucks: number, alexandria: number }> = {}
  for (const l of Object.values(book(s).lots)) {
    if (l.side !== 'cw' || l.state !== 'planned' || !l.pool || index(l.due) < index(s)) continue
    const v = counts[l.due.turn] ??= { quantities: [0,0,0], trucks: 0, alexandria: 0 }
    v.quantities[l.due.stage-1] += l.quantity
    if (l.kind === 'truck') {
      v.trucks += l.quantity
      if (alexandria(l.hex)) v.alexandria += l.quantity
    }
  }
  for (const [gt,v] of Object.entries(counts)) {
    check(v.alexandria * 4 <= v.trucks, '§20.78 At most one quarter of truck production may enter Alexandria')
    const end = catalog[s.scenario].end
    const relevant = Number(gt) === end.turn ? v.quantities.slice(0,end.stage) : v.quantities
    check(Math.max(...relevant) - Math.min(...relevant) <= 1,
      '§20.74 Spread Commonwealth replacements evenly over the three stages of turn ' + gt)
  }
}

function assignTarget(s: Game, key: string, actor: Side) {
  const target = s.units[key]
  check(target?.side === actor && (target.status === 'active' || target.status === 'eliminated'), '§20.41 Invalid destination unit')
  return target
}
function trainable(s: Game, u: Unit) {
  return u.status === 'active' && u.cp === 0 && !u.railUsed && !u.work && u.cohesion > -26 && trainingArea(u.side,u.hex)
}
function instruct(s: Game, teacher: Unit, at: string, needsTank: boolean) {
  if (teacher.id === 'unit:cw:1-armd-bde-hq' && s.turn >= 31 && s.turn < 72 && level(s,teacher) === 'battalion') {
    check(teacher.hex === at && !teacher.cp && !teacher.railUsed && teacher.work !== 'construction',
      '§4.43 Tankless training battalion must be present and idle')
    teacher.work = 'training'
    return
  }
  check(teacher.hex === at && teacher.cp === 0 && !teacher.railUsed && teacher.work !== 'construction' &&
    teacher.toe * 3 >= teacher.maxToe && teacher.cohesion > -26, '§17.35 Instructor must be idle, co-located and at least one-third strength')
  check(level(s,teacher) === 'battalion' && ['armor','infantry','gun','recce'].includes(teacher.kind) &&
    teacher.morale >= (info(s,teacher)?.basic ?? teacher.morale), '§17.35 Requires a trained combat battalion')
  check(!needsTank || teacher.kind === 'armor', '§17.35 Tank instructor required')
  teacher.work = 'training'
}
function course(s: Game, l: Lot) {
  if (l.target && s.units[l.target] && isCommando(s,s.units[l.target])) return 12
  return { gun: 1, infantry: 3, tank: 6, recce: 6, truck: 0 }[l.kind]
}
function finishTraining(s: Game) {
  const f = book(s)
  for (const [key,t] of Object.entries(f.training)) {
    if (t.stages < 6) continue
    const u = s.units[key]
    if (live(s,key)) u.morale = Math.min(u.morale + 1, info(s,u)?.basic ?? u.morale)
    delete f.training[key]
  }
  for (const l of Object.values(f.lots)) if (l.state === 'landed' && l.progress >= course(s,l)) l.ready = true
}
function creditTraining(s: Game) {
  const f = book(s)
  const present = (key: string, h: string, trainer = false) => live(s,key) && s.units[key].hex === h &&
    s.units[key].cp === 0 && !s.units[key].railUsed && s.units[key].work === 'training' &&
    (!trainer || s.units[key].toe * 3 >= s.units[key].maxToe || !!isCommando(s,s.units[key]) ||
      (key === 'unit:cw:1-armd-bde-hq' && s.turn >= 31 && s.turn < 72))
  for (const [key,t] of Object.entries(f.training)) {
    if (!live(s,key)) delete f.training[key]
    else if (t.trainer && present(t.trainer,t.hex,true) && present(key,t.hex)) t.stages++
    t.trainer = null
  }
  for (const l of Object.values(f.lots)) {
    if (l.trainer && present(l.trainer,l.hex,true) && !l.cp) l.progress++
    if (!l.trainer && !l.cp && l.cohesion < 0) l.cohesion = Math.min(0,l.cohesion + 5)
    l.trainer = null
    l.cp = 0
  }
}

const training = [
  order('forces.train', 'training', 'cw', '17.31–36',
    z.strictObject({ unit: id, trainer: id }), (s, actor, d) => {
      const u = unit(s,d.unit,actor), teacher = unit(s,d.trainer,actor)
      check(trainable(s,u) && u.id !== teacher.id && u.morale < (info(s,u)?.basic ?? u.morale), '§17.3 No further training here')
      instruct(s,teacher,u.hex,u.kind === 'armor' || !!info(s,u)?.armor || formation(s,u).some(m => m.kind === 'armor'))
      u.work = 'training'
      const records = book(s).training
      records[u.id] = { stages: records[u.id]?.stages ?? 0, trainer: teacher.id, hex: u.hex }
    }),
  order('forces.designate', ['setup','arrivals','reorganization','repair','trucks','training','stageEnd'], 'both', '20.41',
    z.strictObject({ lot: id, unit: id }), (s, actor, d) => {
      const l = lot(s,d.lot,actor)
      check(l.state === 'landed' && (!l.target || !live(s,l.target)), '§20.41 Lot still assigned to a surviving recipient or not landed')
      assignTarget(s,d.unit,actor)
      l.target = d.unit
      if (isCommando(s,s.units[d.unit]) && l.progress < 12) {
        l.ready = false
        l.progress = 0
      }
      l.trainer = null
    }),
  order('forces.trainLot', ['training','arrivals'], 'both', '17.6, 20.43, 27.76, 27.89',
    z.strictObject({ lot: id, trainer: id }), (s, actor, d) => {
      const l = lot(s,d.lot,actor), teacher = unit(s,d.trainer,actor)
      check(l.state === 'landed' && !l.locked && !l.ready && !l.trainer && !l.upgrade && !l.cp && l.target && trainingArea(actor,l.hex),
        '§20.43 Requires an idle designated lot at a training center')
      check(s.phase === 'training' || index(l.due) === index(s), '§20.43 Only new arrivals may start now')
      const recipient = assignTarget(s,l.target,actor)
      if (isCommando(s,recipient)) {
        check(teacher.id === recipient.id && (isCommando(s,recipient) === 'sas' || alexandria(teacher.hex)) &&
          teacher.hex === l.hex && !teacher.cp && !teacher.railUsed && teacher.work !== 'construction',
          '§§17.6, 27.76, 27.89 Train with the assigned commandos, Layforce in Alexandria')
        teacher.work = 'training'
      } else instruct(s,teacher,l.hex,l.kind === 'tank')
      l.trainer = teacher.id
    }),
]

// R-179. Ramcke's heavy weapons battalions pay the paratroop rate.
export function ramcke(s: Game,u: Unit) {
  return u.side === 'axis' && !u.italian && s.registers.oa?.[u.id]?.code === 'h'
}
// §§19.6, 20.3. Quantity is the number of TOE added, not the input cost.
function recipe(s: Game, u: Unit): [Kind, number] {
  switch (spec(s,u)) {
    case 'layforce': case 'sas': return ['infantry',3]
    case 'paratroop': case 'bersaglieri': case 'machineGun': case 'motorcycle': case 'camel': case 'unarmoredRecce': return ['infantry',2]
    case 'armoredCar': return ['recce',2]
    case 'heavyWeapons': return ['infantry',ramcke(s,u) ? 2 : 1] // plus a gun outside Ramcke
  }
  switch (u.kind) {
    case 'armor': return ['tank',1]
    case 'gun': return ['gun',1]
    case 'recce': return ['recce',1]
    case 'infantry': return ['infantry',1]
    case 'hq': return ['infantry',2]
    case 'engineer': return ['infantry',level(s,u) === 'company' ? 1 : 2]
    default: throw new RuleError('§20.3 This counter does not take land replacements')
  }
}
function consume(s: Game, l: Lot, u: Unit, kind: Kind, amount: number, upgrade = false) {
  check(l.state === 'landed' && l.target === u.id && l.side === u.side && l.hex === u.hex,
    '§20.41 Replacements must be assigned and co-located')
  check(l.kind === kind && l.quantity - l.locked >= amount, '§20.3 Insufficient released points of the required type')
  check(!l.trainer && (upgrade || (l.ready && !l.upgrade)), '§20.43 Requires trained replacements')
  l.quantity -= amount
  if (!l.quantity) delete book(s).lots[l.id]
}
function rebuild(s: Game, u: Unit, at: string) {
  const f = book(s)
  const disabled = s.registers.breakdown.depleted
  check(!isCommando(s,u) && !f.forfeited.includes(u.id) && (disabled.includes(u.id) ||
    f.sabratha.includes(u.id) || u.kind === 'engineer' || u.kind === 'hq' || u.maxToe <= 2),
    '§19.62 Cannot restore this eliminated unit')
  if (u.kind === 'hq') {
    const roster = f.cadre[u.id] ?? []
    const available = roster.filter(k => live(s,k) && !f.attached[k])
    check(roster.length > 0 && available.length * 2 >= roster.length, '§19.63 At least half the assigned units must survive unattached')
    delete f.cadre[u.id]
  }
  s.registers.breakdown.depleted = disabled.filter(key => key !== u.id)
  f.sabratha = f.sabratha.filter(key => key !== u.id)
  u.status = 'active'
  u.hex = at
  u.stock = emptyStock()
  u.cohesion = u.cp = u.reserve = u.released = 0
  u.work = null
  const p = f.former[u.id]
  if (p && live(s,p) && vacant(s,u,s.units[p],true)) f.assigned[u.id] = p
  delete f.former[u.id]
}
function chargeAbsorption(s: Game, u: Unit, amount: number) {
  const f = book(s), before = f.absorbed[u.id] ?? 0
  const cp = Math.ceil((before + amount) / 2) - Math.ceil(before / 2)
  spend(u,cp)
  const parent = f.attached[u.id] ?? f.assigned[u.id]
  if (parent) spend(unit(s,parent,u.side),cp)
  f.absorbed[u.id] = before + amount
}
function recceUpgrade(s: Game, u: Unit, l: Lot) {
  const yes = info(s,u)?.recceEligible && u.kind === 'recce'
  const tank = l.kind === 'tank' && (u.side === 'cw' ? ['STUART','M3STUART','WEAPON:CW:STUART-M3'] :
    u.italian ? ['M11','M/11','M11/39','L6/40','WEAPON:IT:M-11-39','WEAPON:IT:L-6-40'] :
      ['PZII','PZ2','WEAPON:DE:PZ-II']).includes(code(l.model))
  check(yes && s.turn >= 39 && (tank || (u.italian && l.kind === 'recce')), '§20.51–55 Ineligible recce upgrade or model')
  consume(s,l,u,l.kind,1)
  u.toe = Math.min(u.maxToe,u.toe + 1)
}
const replacements = [
  order('forces.deliver', 'trucks', 'active', '20.42–46', z.strictObject({
    lot: id, to: hex, cp: z.number().positive().max(1000), truck: id.optional(), offmap: z.boolean().default(false),
    bp: z.number().min(0).max(1000).default(0), sandCp: z.number().min(0).max(1000).default(0), bar: z.int().min(-1).max(2).optional(),
    fuelRate: count.optional(), source: id.optional(), origin: hex.optional(),
    enemyZoc: z.boolean().default(false),
  }), (s, actor, d) => {
    const l = lot(s,d.lot,actor)
    check(l.target && l.state === 'landed' && !l.locked && !l.trainer && l.cohesion > -26 && (l.ready || l.upgrade), '§20.44 Lot not released or trained')
    const dest = assignTarget(s,l.target,actor)
    check(d.to !== l.hex && l.cp + d.cp <= effectiveCPA(dest) && d.sandCp <= d.cp, '§20.42 Invalid delivery or movement over CPA')
    const sourceHex = d.offmap && d.origin ? d.origin : l.hex
    if (d.enemyZoc) check(rosterValues(s.units).some(u => u.side === actor && u.status === 'active' && u.hex === d.to),
      '§20.42 Cannot enter an unsupported enemy ZOC')
    if (s.logistics && !l.storesPaid) {
      drawAt(s,actor,sourceHex,'stores',4 * l.quantity,d.source)
      l.storesPaid = true
    }
    if (d.truck) {
      const truck = unit(s,d.truck,actor)
      check(l.kind === 'infantry' && truck.hex === l.hex, '§20.44 Only infantry at the truck’s hex can embark')
      carryPeople(s,truck,l.quantity,d.to,d.cp,d.bp,d.sandCp)
    } else if (l.kind !== 'infantry') {
      if (!d.offmap) travelLot(s,l.id,d.bp,d.cp,d.sandCp,d.bar)
      if (s.logistics) {
        check(d.fuelRate, '§20.45 Provide the vehicle fuel rate')
        drawAt(s,actor,sourceHex,'fuel',l.quantity*d.fuelRate*(Math.ceil((l.cp+d.cp)/5)-Math.ceil(l.cp/5)),d.source)
      } else if (!l.cp) drawAt(s,actor,sourceHex,'fuel',Math.ceil(l.quantity/5)*(l.kind === 'tank' ? 2 : 1),d.source)
    }
    l.hex = d.to
    l.cp += d.cp
  }),
  order('forces.absorb', 'reorganization', 'both', '19.61–68, 20.3–4', z.strictObject({
    unit: id, lot: id, quantity: positive, guns: id.optional(),
  }), (s, actor, d) => {
    const l = lot(s,d.lot,actor), u = assignTarget(s,d.unit,actor)
    check(!isScorpion(s,u) && !isConstructionBattalion(s,u) && spec(s,u) !== 'construction', '§§20.3, 23.15 Special unit cannot accept ordinary replacements')
    const cadre = u.kind === 'hq' && u.status === 'eliminated' && u.maxToe === 0 && d.quantity === 1
    check(cadre || u.toe + d.quantity <= u.maxToe, '§19.61 Exceeds authorized TOE')
    if (u.status === 'eliminated') rebuild(s,u,l.hex)
    const [kind,rate] = recipe(s,u)
    consume(s,l,u,kind,d.quantity * rate)
    if (spec(s,u) === 'heavyWeapons' && !ramcke(s,u)) {
      check(d.guns, '§20.3 Heavy weapons require a second gun lot')
      consume(s,lot(s,d.guns,actor),u,'gun',d.quantity)
    }
    chargeAbsorption(s,u,d.quantity)
    if (!cadre) u.toe += d.quantity
    s.registers.breakdown.depleted = s.registers.breakdown.depleted.filter(k => k !== u.id)
  }),
  order('forces.upgrade', 'reorganization', 'both', '20.5, 20.77', z.strictObject({
    unit: id, lot: id,
  }), (s, actor, d) => {
    const u = unit(s,d.unit,actor), l = lot(s,d.lot,actor), f = book(s)
    check(!f.upgraded.includes(u.id), '§20 Unit already upgraded')
    if (u.kind === 'infantry') {
      check(s.turn >= 87 && actor === 'cw' && info(s,u)?.infantryEligible, '§20.77 Requires eligible Commonwealth 1/2 infantry from July I 1942')
      consume(s,l,u,'infantry',u.toe,true)
    } else recceUpgrade(s,u,l)
    chargeAbsorption(s,u,u.kind === 'infantry' ? u.toe : 1)
    f.upgraded.push(u.id)
  }),
  order('forces.augment', 'reorganization', 'both', '19.8–9', z.strictObject({
    unit: id, lot: id, quantity: positive.max(6), cpa: count.optional(),
    eligibleAT: z.literal(true).describe('Eligible AT guns and all other applicable anti-tank units at the required strength'),
  }), (s, actor, d) => {
    const u = unit(s,d.unit,actor), l = lot(s,d.lot,actor)
    const guns = book(s).guns, held = guns[u.id]?.quantity ?? 0
    const baseCpa = guns[u.id]?.baseCpa ?? u.cpa
    check(held + d.quantity <= (info(s,u)?.atLimit ?? 0), '§19.8–9 Counter has no space for these AT guns')
    if (actor === 'axis') {
      check(s.turn >= 75, '§4.46 Axis AT augmentation starts at GT 75')
      check(!l.captured, '§19.86 Captured guns cannot form an ad hoc AT battalion')
      check(rank[level(s,u)] === 2 && (held ? guns[u.id].model === l.model : d.quantity >= 3) && d.cpa,
        '§19.81–86 Requires brigade HQ, first issue of 3+ identical guns and gun CPA')
      u.cpa = d.cpa
    } else check(s.turn >= 75 && level(s,u) === 'battalion', '§19.91 Commonwealth AT augmentation starts on turn 75')
    consume(s,l,u,'gun',d.quantity)
    chargeAbsorption(s,u,d.quantity)
    if (held && guns[u.id].model !== l.model) {
      check(actor === 'cw' && held === 1 && d.quantity === 1, '§19.94 Two points in a mixed battalion')
      guns[u.id].quantity++
      guns[u.id].secondModel = l.model
    } else guns[u.id] = { quantity: held + d.quantity, model: l.model, baseCpa }
  }),
]

function checkWithdrawal(s: Game, u: Unit): Withdrawal['kind'] {
  check(level(s,u) === 'battalion' && ['infantry','gun','armor'].includes(u.kind) && spec(s,u) !== 'antiAir',
    '§64.75 Ineligible for voluntary withdrawal')
  if (u.kind === 'gun') return spec(s,u) === 'antiTank' ? 'anti-tank' : 'artillery'
  return u.kind === 'armor' ? 'armor' : 'infantry'
}
const withdrawals = [
  order('forces.withdraw', ['reorganization','arrivals'], 'cw', '20.8–9, 64.75', z.strictObject({
    unit: id, reason: z.enum(['voluntary','scheduled','byType']),
  }), (s, actor, d) => {
    const f = book(s), u = unit(s,d.unit,actor), enough = 4 * u.toe >= 3 * u.maxToe
    check(!f.attached[u.id] && !children(s,u).length && !u.work, 'Detach counters and finish work before withdrawal')
    if (d.reason === 'voluntary') {
      const previous = f.withdrawals.findLast(w => w.unit === u.id)
      check(isCampaign(s), '§64.75 Voluntary withdrawal is a campaign option')
      check(!previous || (previous.returned && index(s)-index(previous.returned) >= 72), '§64.75 Six-month wait after return')
      const starts = s.registers.transport.starts
      check(enough && atBase(u) && (!starts || starts[u.id] === u.hex), '§64.75 Start at Cairo or Alexandria with 75% TOE')
      f.withdrawals.push({ unit: u.id, kind: checkWithdrawal(s,u), city: cairo(u.hex) ? 'cairo' : 'alexandria',
        toe: u.toe, maxToe: u.maxToe, out: date(s), returned: null })
    } else {
      if (d.reason === 'byType' && !enough) {
        check(!rosterValues(s.units).some(c => c.side === 'cw' && c.status === 'active' && c.kind === u.kind &&
          level(s,c) === level(s,u) && c.toe * u.maxToe > u.toe * c.maxToe), '§20.82 Choose the strongest remaining unit of this type')
      }
      if (!atBase(u) || !enough) {
        f.forfeited.push(u.id)
        lose(u,u.toe)
        return
      }
    }
    f.withdrawn[u.id] = date(s)
    u.status = 'withdrawn'
  }, production),
  order('forces.return', 'arrivals', 'cw', '20.14, 20.83, 64.75', z.strictObject({unit: id, hex}), (s, actor, d) => {
    const f = book(s), u = s.units[d.unit]
    check(f.withdrawn[d.unit] && u?.side === actor && u.status === 'withdrawn' && index(f.withdrawn[d.unit]) < index(s),
      '§20.83 Not eligible to return')
    check(cairo(d.hex) || alexandria(d.hex), '§20.14 Return to Alexandria or Cairo')
    const voluntary = f.withdrawals.find(x => x.unit === u.id && !x.returned)
    if (voluntary) voluntary.returned = date(s)
    u.status = 'active'
    u.hex = d.hex
    delete f.withdrawn[d.unit]
  }, production),
]

function holdRefits(s: Game) {
  const f = book(s)
  for (const u of rosterValues(s.units)) {
    if (u.side !== 'cw' || !atBase(u) || ['hq','truck','sgsu','recovery'].includes(u.kind)) continue
    f.held[u.id] = info(s,u)?.seventhArmored ? u.kind === 'armor' ? 'tank' : 'other' : 'regular'
  }
  if (live(s,guards)) {
    // Freeze the opening party so a subsequent detachment cannot change
    // the number released under the one-battalion exception.
    f.held[guards] = 'guards'
    for (const k of Object.keys(f.held)) if (f.assigned[k] === guards || f.attached[k] === guards) f.held[k] = 'guards'
  }
}
const guards = 'unit:cw:22-gds'
export function tripoliQuota(s: Game) {
  const f = book(s)
  const byType: Record<string,number> = {}
  for (const l of Object.values(f.lots)) {
    if (l.side !== 'axis' || !tripoli(l.hex) || !l.locked || !l.pool) continue
    if (s.turn === 106 && index(l.due) >= index(s)) continue
    const key = s.turn === 106 ? 'total' : l.pool
    byType[key] = (byType[key] ?? 0) + l.locked
  }
  f.releaseQuota = Object.fromEntries(Object.entries(byType).map(([type,n]) => [type,Math.ceil(n/4)]))
}
const special = [
  order('forces.release', ['reorganization','arrivals','reserve'], 'cw', '61.38', z.strictObject({ unit: id }),
    (s, actor, d) => {
      const f = book(s), u = unit(s,d.unit,actor), held = f.held[u.id]
      const group = held === 'guards' ? 'regular' : held
      check(s.turn >= 27 && group && group !== 'australian' && !f.released.includes(group), '§61.38 No release of this kind available')
      check(group !== 'tank' || u.toe * 4 >= u.maxToe * 3, '§61.38 Tank battalion requires 75% repaired')
      f.released.push(group)
      delete f.held[u.id]
      if (held === 'guards') for (const k of Object.keys(f.held)) if (f.held[k] === 'guards') delete f.held[k]
    }, s => desertFox(s) && s.turn >= 27 && (s.phase !== 'reserve' || s.phasing === 'cw')),
  order('forces.hold', 'stageEnd', 'axis', '63.47',
    z.strictObject({ town: z.enum(['tobruk','bardia','mersaMatruh']) }), s => { book(s).releaseTripoli = true },
    s => s.scenario === 'long-retreat' && s.turn === 105 && s.stage === 3),
  order('forces.releaseLot', 'arrivals', 'axis', '63.47', z.strictObject({ lot: id, quantity: positive, as: id }),
    (s, actor, d) => {
      const f = book(s), l = lot(s,d.lot,actor)
      const key = s.turn === 106 ? 'total' : l.pool
      check(l.pool && key && tripoli(l.hex) && l.locked >= d.quantity && (f.releaseQuota[key] ?? 0) >= d.quantity &&
        (s.turn === 108 || index(l.due)<index(s)), '§63.47 Exceeds available Tripoli release')
      check(!f.lots[d.as] && !s.units[d.as], 'Duplicate delivery ID')
      f.releaseQuota[key] -= d.quantity
      const out = f.lots[d.as] = { ...l, id: d.as, quantity: d.quantity, locked: 0, due:date(s) }
      l.quantity -= d.quantity
      l.locked -= d.quantity
      if (!l.quantity) delete f.lots[l.id]
      if (out.kind === 'truck') dispatchTrucks(s,out)
    }, s => s.scenario === 'long-retreat' && s.stage === 1 && [106,108].includes(s.turn)),
]

export const forces: RulePack = {
  initial: () => ({ forces: {
    newcomers: [], diverted: { companies: 0, trucks: 0 }, arrivingTrucks: {axis:0,cw:0}, changed: {},
    forfeited: [], sabratha: [], stopped: [], splits: [],
    profiles: {}, assigned: {}, attached: {}, former: {}, absorbed: {}, substitutes: [], displaced: [], cadre: {},
    training: {}, held: {}, released: [], withdrawn: {}, withdrawals: [], rebuild: {}, upgraded: [],
    guns: {}, pools: {}, lots: {}, releaseTripoli: false, releaseQuota: {},
  }}),
  orders: [...organizationOrders, ...planning, ...training, ...replacements, ...withdrawals, ...special],
  afterOrder(s,name) {
    if (name === 'forces.pool' || name === 'forces.plan' || name === 'forces.unplan') return
    // Airfield setup already reconciled every formation. Opening aircraft
    // and pilots cannot move a unit, and each new SGSU is active and unattached.
    if (openingAir(s) && (name === 'air.add' || name === 'air.pilot' || name === 'air.squadron')) return
    if (name === 'combat.assault' && s.phasing === 'axis' && s.turn <= 12) {
      const matruh = 'unit:cw:selby-force-the-matruh-garrison'
      const host = s.units[matruh], v = book(s).profiles[matruh]
      if (v?.table === 'matruh' && host?.hex === s.registers.combat.pending?.target) {
        v.table = 'selby'
        delete v.garrison
        const marker = s.registers.movement.profiles[matruh]
        if (marker) delete marker.garrison
      }
    }
    reconcile(s)
  },
  enter(s) {
    const f = book(s)
    if (s.phase === 'trainingComplete') finishTraining(s)
    if (s.phase !== 'arrivals') return
    if (s.scenario === 'long-retreat' && s.stage === 1 && (s.turn === 108 || (s.turn === 106 && f.releaseTripoli))) tripoliQuota(s)
    for (const l of Object.values(f.lots)) {
      if (l.state === 'planned' && index(l.due) === index(s) && (!l.pool || (l.side === 'cw' && !s.world))) land(s,l)
    }
    for (const [key,due] of Object.entries(f.rebuild)) {
      if (due > index(s)) continue
      const u = s.units[key]
      if (u.status === 'eliminated') {
        u.status = 'active'
        u.toe = u.maxToe
        u.hex = s.world ? 'E1829' : 'Cairo'
        u.stock = emptyStock()
        u.cohesion = 0
      }
      delete f.rebuild[key]
    }
  },
  leave(s) {
    const f = book(s)
    if (s.phase === 'movement') {
      f.stopped = []
      f.splits = []
    }
    if (s.phase === 'convoySchedule' || s.phase === 'setup') validatePlans(s)
    if (s.phase === 'setup' && desertFox(s)) holdRefits(s)
    if (s.phase === 'arrivals') {
      f.diverted = { companies: 0, trucks: 0 }
      f.newcomers = []
      for (const key of axisAwaiting(s,s.turn)) {
        const l = f.lots[key]
        if (l.due.stage === s.stage) refund(s,l)
      }
      f.releaseQuota = {}
    }
    if (s.phase === 'turnEnd') {
      for (const l of Object.values(f.lots)) l.storesPaid = false
    }
    if (s.phase === 'stageEnd') {
      creditTraining(s)
      f.arrivingTrucks = { axis:0, cw:0 }
      for (const [key,type] of Object.entries(f.held)) if (type === 'australian') delete f.held[key]
      f.released = []
      f.absorbed = {}
    }
    reconcile(s)
  },
}
