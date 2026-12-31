// Counter identity, printed production and formation slots come from the
// scenario, never from an order. The only random inputs here are §20.78 A/B.
import { editUnits, rosterValues } from '../rosters.ts'
import { z } from 'zod'
import { calendar, catalog, index, isCampaign } from '../calendar.ts'
import { other, type Game, type Side, type Unit } from '../model.ts'
import { roll } from '../random.ts'
import { issue, ready } from '../registry.ts'
import { check, hex, id, positive, unit } from '../rules.ts'
import { effectiveCPA, makeUnit } from '../units.ts'
import {
  forces as rules, forcesProfile, isCommando, isReplacement, landHomeLot, ramcke,
  settleAssignments, tripoliQuota, validatePlans,
} from '../rules/forces.ts'
import { replacementLoad, replacementStack } from '../rules/breakdown.ts'
import { checkStack, cost, enterMap, offMapDistance } from '../rules/movement.ts'
import { mineAt, revealMine } from '../rules/engineering.ts'
import { attachedTrucks, truckLoss } from '../rules/transport.ts'
import { divert, startRefit } from '../setup/arrivals.ts'
import { addCounter, addEquipment, completeCounterTraining, oaCounters, replacementMaximum } from '../setup/oa.ts'
import { table } from '../setup/scenario.ts'
import { boardIndex, controlled, occupied, routeStep, stackLimit, stackLoad } from '../world/board.ts'
import { cells, place } from '../world/map.ts'
import { play, type Play, type PlayPack } from './types.ts'
import { resolveWear } from './breakdown.ts'
import { interceptionStop } from './recon.ts'

type Register = Game['registers']['forces']
type Lot = Register['lots'][string]
type Pool = Register['pools'][string]
type Rate = { from_turn: number, to_turn?: number, max?: number, max_per?: Pool['period'], total?: number }
type Row = { item: string, total?: number, tonnage?: number, periods: Rate[], tunis_box?: boolean }
type Country = 'cw' | 'it' | 'de' | 'trucks'
type Source = { nation: Country, row: Row }
type Rating = number | string | null
type Vehicle = { id: string, class: 'tank'|'artillery'|'anti-tank'|'anti-air', cpa: number | string, fuel_rate: number | null, bar: string | null, before?: { game_turn:number, bar?:string },
  close_assault_defence: Rating, armour_protection: Rating, vulnerability: Rating }
type Plan = { from: string, destination: string, position: number, total: number }
type PlayState = {
  serial: Record<Side,number>
  generated: number
  transit: Record<string,Plan>
}
declare module '../model.ts' { interface World { forces?: PlayState } }
const book = (s: Game) => s.registers.forces
function state(s: Game) {
  check(s.world, 'An initialized board is required')
  return s.world.forces ??= { serial: {cw:0,axis:0}, generated: 0, transit: {} }
}
const enabled = (s: Game) => !!s.world && s.scenario !== 'last-chance'
const theaters = ['tobruk','fox']
const stages = [1,2,3] as const
const ports = ['Tunis','Gabes','Tripoli','Tripolitania','A2802'] as const
const trucks = ['light','medium','heavy'] as const
const strength = (s: Game, id: string) => book(s).profiles[id]
const inEgypt = (h: string) => place('cairo').includes(h) || place('alexandria').includes(h)
const same = (s: Game, d: Lot['due']) => index(s) === index(d)
function next(s: Game, actor: Side = 'cw') {
  let key: string
  do { key = 'rp:' + actor + ':' + (++state(s).serial[actor]) } while (book(s).lots[key] || s.units[key])
  return key
}

const axis = table('axis-replacement-pool')
const cw = table('cw-production')
const weapons = new Map<string, Vehicle>((table('weapon-systems').rows as Vehicle[]).map(row => [row.id,row]))
const sources = new Map<string,Source>()
for (const [nation,key] of [['trucks','trucks'],['de','german'],['it','italian']] as const) {
  for (const row of axis[key].rows as Row[]) sources.set(nation + ':' + row.item,{ nation,row })
}
for (const entry of cw.chart.rows as (Rate & { item: string, total: number })[]) {
  sources.set('cw:' + entry.item,{ nation: 'cw', row: { item: entry.item, total: entry.total, periods: [entry] } })
}

// The production and weapon sheets use different item spellings.
const aliases: Record<string,string> = {
  'cw:light-aa': 'light-aa-bofors-40mm', 'cw:heavy-aa': 'heavy-aa-3-7in',
  'cw:25-pounder': '25-pounder-gun', 'cw:4-5-inch-gun': '4-5in-gun',
  'cw:5-5-inch-howitzer': '5-5in-gun-howitzer', 'cw:crusader-1': 'crusader-mk-i',
  'cw:crusader-2': 'crusader-mk-ii', 'cw:crusader-3': 'crusader-mk-iii',
  'cw:matilda': 'matilda-mk-ii', 'cw:valentine': 'valentine-mk-ii', 'cw:stuart': 'stuart-m3',
  'cw:grant': 'grant-m3', 'cw:churchill': 'churchill-ii',
  'de:light-aa': 'light-20mm-37mm-flak', 'de:heavy-aa': 'heavy-88mm-flak',
  'de:7-5cm-ig18': '7-5-cm-ig18-light-infantry-gun', 'de:10-5cm-k18': '10-5cm-k18-medium-gun',
  'de:15cm-sfh18': '15cm-sfh18-medium-field-howitzer', 'de:15cm-sig33': '15cm-sig33-medium-infantry-gun',
  'de:15cm-k18': '15cm-k18-gun', 'de:17cm-k18': '17cm-k18-gun', 'de:21cm-mrs18': '21cm-mrs18-howitzer',
  'de:sp-10-5cm': '10-5cm-sp-k18-gun', 'de:5cm-pak38': '5cm-pak-38',
  'de:2-8cm-spzb41': '2-8cm-s-pz-b-41-or-28-20-pak', 'de:marder-iii': 'marder-iii-sp',
  'it:light-aa': 'light-20mm-m-35-breda', 'it:heavy-aa-75-46': 'heavy-75-46-mod-34',
  'it:heavy-aa-90-53': 'heavy-90-53', 'it:75-18-howitzer': '75-18-gun-howitzer',
  'it:semovente-75-18': '75-18-gun', 'it:para-art': 'paraart', 'it:149mm-fr': '149mm-vichy-french',
  'it:155mm-rimailho-fr': '155mm-rimhailo-fr', 'it:cv-l3-or-cv-33-35': 'cv-33-l3-35',
  'it:ca-l6-40': 'l-6-40', 'it:ca-m-13-40': 'm-13-40', 'it:ca-m-14-41': 'm14-41',
}
function product(key: string, src: Source): Pick<Pool,'kind'|'model'> {
  const { nation, row } = src
  if (nation === 'trucks') return { kind: 'truck', model: row.item }
  if (row.item === 'infantry') return { kind: 'infantry', model: 'infantry' }
  if (row.item.endsWith('recce')) return { kind: 'recce', model: 'armoured-recce' }
  const name = aliases[key] ?? row.item.replace(/^pz([iv]+)/,'pz-$1')
  const model = 'weapon:' + nation + ':' + name
  const weapon = weapons.get(model)
  check(weapon, '§4.47 Unresolved production weapon ' + model)
  return { kind: weapon.class === 'tank' ? 'tank' : 'gun', model }
}

const foxTotals: Record<string, number> = {
  'trucks:light': 800, 'trucks:medium': 2400, 'trucks:heavy': 500, 'it:cv-l3-or-cv-33-35': 60,
  'cw:armoured-recce': 75, 'cw:light-aa': 70, 'cw:25-pounder': 230, 'cw:2-pounder': 50,
  'cw:mark-vi-light': 5, 'cw:a9-cruiser': 3, 'cw:a10-cruiser': 3, 'cw:a13-cruiser': 5, 'cw:matilda': 20,
}
function total(s: Game, key: string, { row, nation }: Source) {
  const sum = row.total ?? row.periods.reduce((n,p) => n + (p.total ?? 0),0)
  if (s.scenario !== 'fox') return sum
  if (Object.hasOwn(foxTotals,key)) return foxTotals[key]
  const early = row.periods.reduce((n,p) => n + (p.from_turn <= 24 ? p.total ?? 0 : 0),0)
  return nation === 'it' ? sum - Math.ceil(early / 2) : sum
}
const useTruck = (s: Game, model: string) => s.logistics || model === 'medium' || (s.air && model === 'heavy')
function seed(s: Game) {
  if (!enabled(s)) return
  for (const [key,src] of sources) {
    const row = src.row, first = row.periods[0]
    const { kind,model } = product(key,src)
    if (kind === 'truck' && !useTruck(s,model)) continue
    if (!s.air && weapons.get(model)?.class === 'anti-air' &&
      (src.nation === 'cw' || key === 'de:light-aa')) continue
    const side = src.nation === 'cw' ? 'cw' : 'axis'
    const aa = side === 'cw' && row.item.endsWith('-aa') ? row.item.split('-')[0] : undefined
    issue(s,'forces.pool',side,{
      id: key, kind, model, total: total(s,key,src), italian: src.nation === 'it',
      from: first.from_turn, through: row.periods.at(-1)?.to_turn ?? 111,
      limit: first.max ?? 1, period: first.max_per ?? 'turn', tons: row.tonnage ?? 0,
      ...(aa ? { aa } : {}),
    })
  }
}

function rate(pool: Pool, gt: number) {
  const { row } = sources.get(pool.id)!
  const p = row.periods.find(p => p.from_turn <= gt && gt <= (p.to_turn ?? 111))
  check(p, '§§20.66, 20.78 Production unavailable at the planning date')
  pool.limit = p.max ?? 1
  pool.period = p.max_per ?? 'turn'
  return row
}
function balanced(s: Game, turn: number, quantity: number) {
  const sizes = [0,0,0], distribution = [0,0,0]
  const end = catalog[s.scenario].end
  if (end.turn === turn) sizes.length = end.stage
  for (const l of Object.values(book(s).lots)) {
    if (l.due.turn === turn && l.side === 'cw' && l.pool && l.state === 'planned') sizes[l.due.stage-1] += l.quantity
  }
  for (let point = 0; point < quantity; point++) {
    const i = sizes.indexOf(Math.min(...sizes))
    distribution[i]++
    sizes[i]++
  }
  return distribution
}
function distribute(s: Game, pool: Pool, turn: number, quantity: number, at: string, target?: string) {
  const split = balanced(s,turn,quantity)
  for (const stage of stages) {
    const amount = split[stage-1]
    if (!amount) continue
    issue(s,'forces.plan','cw',{ pool: pool.id, id: next(s), turn, stage, quantity: amount, hex: at, ...(target ? { target } : {}) })
  }
}

/** §§20.73–78. Rolls are consumed once per scheduled turn, even where an
 * abstraction subsequently discards light or heavy trucks. */
function draft(s: Game, turn: number) {
  const planned = turn - 4
  if (turn <= state(s).generated || turn > catalog[s.scenario].end.turn ||
    (s.scenario === 'long-retreat' ? turn < 105 : theaters.includes(s.scenario) ? turn < 27 : turn < 7)) return
  state(s).generated = turn
  const band = cw.infantry.bands.findIndex(([start,end]: number[]) => planned >= start && planned <= end)
  const result: [Lot['kind'],string,number][] = []
  for (const type of trucks) {
    const row = cw.trucks.rows[roll(s)-1]
    const count: number = row[planned < 31 ? 'turns_1_30' : 'turns_31_107'][type]
    if (count && useTruck(s,type)) result.push(['truck',type,count])
  }
  if (band >= 0) {
    const n = cw.infantry.rows[roll(s) + roll(s) - 2].points[band]
    if (n) result.push(['infantry','infantry',n])
  }
  for (const [kind,model,n] of result) {
    const key = 'cw:' + model + ':' + turn
    issue(s,'forces.pool','cw',{ id: key, kind, model, total: n, limit: n, from: s.turn, through: s.turn })
    distribute(s,book(s).pools[key],turn,n,place('cairo')[0])
  }
}

function choice<T extends z.ZodType>(name: string, schema: T,
  run?: (s: Game, side: Side, data: z.output<T>) => void, available: (s: Game) => boolean = enabled): Play {
  const op = rules.orders.find(o => o.name === 'forces.'+name)
  check(op && op.role !== 'referee', 'Unknown forces order '+name)
  return play(op.name, op.phases, op.role, op.rule, schema, (s, actor, data) => {
    check(available(s) && ready(s,op,actor), '§§19–20 Order unavailable')
    if (run) run(s,actor,data)
    else issue(s,op.name,actor,data)
  }, (s, actor) => available(s) && ready(s,op,actor))
}
const formationMode = (s: Game) => !!s.world
const request = choice('plan', z.strictObject({
  pool: id, turn: positive.max(111), stage: z.union([z.literal(1),z.literal(2),z.literal(3)]).optional(),
  quantity: positive.max(3000), destination: hex.optional(), target: id.optional(),
}), (s,actor,d) => {
  const pool = book(s).pools[d.pool]
  check(pool?.side === actor && sources.has(pool.id), '§20.6–7 Unknown or automatically generated production row')
  const planned = s.phase === 'setup' ? d.turn - (actor === 'axis' ? 2 : 4) : s.turn
  const source = rate(pool,planned)
  check(!source.tunis_box, '§20.66 These weapons are called up in Tunis')
  if (d.target) check(pool.kind !== 'truck' && validTarget(s,pool,unit(s,d.target,actor)), '§20.3 Incompatible recipient')
  if (actor === 'axis') {
    check(d.stage && !d.destination, '§20.63 Pick an arrival stage. The convoy determines the port')
    if (pool.italian && planned <= 24 && source.periods.some(p => p.from_turn > 24 && p.total)) {
      check(pool.total - pool.remaining + d.quantity <= source.periods[0].total!, '§20.66 Initial Italian pool exhausted')
    }
    issue(s,'forces.plan',actor,{ pool: pool.id, id: next(s,actor), quantity: d.quantity, turn: d.turn,
      stage: d.stage, ...(d.target ? { target: d.target } : {}) })
  } else {
    const at = d.destination ?? place('cairo')[0]
    check(!d.stage && inEgypt(at), '§§20.74–76 Choose a Cairo or Alexandria hex. Stages are divided evenly')
    distribute(s,pool,d.turn,d.quantity,at,d.target)
  }
})

function validTarget(s: Game, item: Pick<Lot,'kind'|'model'|'side'> & { captured?: boolean }, u: Unit): boolean {
  const f = book(s), p = strength(s,u.id)
  if (u.side !== item.side || isReplacement(s,u) || f.forfeited.includes(u.id) || p?.specialty === 'construction') return false
  if (u.maxToe === 0 && u.status === 'active' && item.kind === 'infantry') return false
  if (u.status !== 'active' && !(u.status === 'eliminated' && !isCommando(s,u) &&
    (u.maxToe <= 2 || u.kind === 'engineer' || u.kind === 'hq' || f.sabratha.includes(u.id) ||
      s.registers.breakdown.depleted.includes(u.id)))) return false
  const special = p?.specialty ?? 'standard'
  switch (item.kind) {
    case 'infantry': return ['infantry','hq','engineer'].includes(u.kind) ||
      ['motorcycle','camel','unarmoredRecce'].includes(special)
    case 'tank': return u.kind === 'armor' || (u.kind === 'recce' && !!p?.recceEligible &&
      !f.upgraded.includes(u.id) && ['weapon:cw:stuart-m3','weapon:de:pz-ii','weapon:it:l-6-40','weapon:it:m-11-39'].includes(item.model))
    case 'recce': return u.kind === 'recce' && !['motorcycle','camel','unarmoredRecce'].includes(special)
    case 'gun': {
      const gun = weapons.get(item.model)?.class
      if (fixedArtillery(u)) return gun === 'anti-air'
      if (special === 'heavyWeapons') return !ramcke(s,u)
      if (u.kind !== 'gun') return !!p?.atLimit && gun === 'anti-tank' && !(u.side === 'axis' && item.captured)
      if (special === 'antiTank') return gun === 'anti-tank'
      if (special === 'antiAir') return gun === 'anti-air'
      if (special === 'airborneGun') return ['weapon:it:paraart','weapon:de:7-5-cm-ig18-light-infantry-gun'].includes(item.model)
      return gun === 'artillery'
    }
    case 'truck': return false
  }
}
// Italian axis O/A pp. 12–13, notes to the coast artillery entries.
function fixedArtillery(u: Unit) {
  return u.italian && (oaCounters.get(u.id)?.code === 'pp' || u.id === 'unit:it:tobruk-light-aa-bn')
}
function replacement(s: Game, key: string, actor: Side) {
  const l = book(s).lots[key]
  check(l?.side === actor && l.state === 'landed' && !l.locked && l.kind !== 'truck', '§20.41 Requires a released lot')
  return l
}
function designate(s: Game, l: Lot, key: string) {
  const u = s.units[key]
  check(u && validTarget(s,l,u), '§20.3 Incompatible replacement recipient')
  check(!l.upgrade || strength(s,u.id)?.infantryEligible, '§20.77 Ineligible upgrade target')
  issue(s,'forces.designate',l.side,{ lot: l.id, unit: u.id })
}
function defaultRecipients(s: Game) {
  const roster = rosterValues(s.units)
  for (const l of Object.values(book(s).lots)) {
    if (l.state !== 'landed' || l.locked || l.kind === 'truck') continue
    if (l.target && s.units[l.target] && validTarget(s,l,s.units[l.target])) continue
    l.target = null
    let best = -1
    for (const u of roster) {
      if (!validTarget(s,l,u) || l.upgrade && !strength(s,u.id)?.infantryEligible) continue
      const score = (u.toe < u.maxToe ? 8 : 0) + (u.hex === l.hex ? 4 : 0) +
        (u.kind !== 'hq' ? 2 : 0) + (!isCommando(s,u) ? 1 : 0)
      if (score > best) {
        l.target = u.id
        best = score
      }
    }
    if (l.target && isCommando(s,s.units[l.target])) {
      l.progress = 0
      l.ready = false
    }
  }
}

const logistics: Play[] = [
  request,
  play('forces.divert','arrivals','axis','20.15',
    z.strictObject({unit:id,trucks:z.int().min(0).max(10).default(0)}),
    (s,_,d) => divert(s,d.unit,d.trucks),
    s => enabled(s) && book(s).newcomers.some(k=>s.units[k]?.side === 'axis' && s.units[k].hex === 'Tripoli')),
  choice('unplan', z.strictObject({lot:id}), (s,actor,d) => {
    check(actor === 'axis', '§20.74 Commonwealth stages are committed together')
    issue(s,'forces.unplan',actor,d)
  }),
  play('forces.reschedule',['setup','convoySchedule'],'cw','20.74',z.strictObject({
    moves:z.array(z.strictObject({
      lot:id, stage:z.union([z.literal(1),z.literal(2),z.literal(3)]), quantity:positive.optional(),
    })).min(1).max(1000),
  }), (s,actor,d)=>{
    const f=book(s)
    const available=new Set(Object.keys(f.lots))
    for (const move of d.moves) {
      const l=f.lots[move.lot]
      check(available.delete(move.lot) && l?.side===actor && l.pool && l.state==='planned' &&
        same(s,l.planned) && l.due.stage!==move.stage, '§20.74 Move each current production lot at most once')
      const due={turn:l.due.turn,stage:move.stage}, n=move.quantity ?? l.quantity
      check(n<=l.quantity && index(due)<=index(catalog[s.scenario].end), '§20.74 Invalid quantity or arrival stage')
      if (n===l.quantity) l.due=due
      else {
        const key=next(s)
        l.quantity-=n
        f.lots[key]={...l,id:key,due,quantity:n}
      }
    }
    validatePlans(s)
  }, s=>enabled(s) && Object.values(book(s).lots).some(l=>l.side==='cw' && l.pool && l.state==='planned' && same(s,l.planned))),
  play('forces.destination',['setup','convoySchedule'],'cw','20.74–78',z.strictObject({
    lot: id, destination: hex, quantity: positive.optional(),
  }), (s, actor, d) => {
    const f = book(s), l = f.lots[d.lot]
    check(enabled(s) && l?.side === actor && l.pool && l.state === 'planned' && same(s,l.planned) && inEgypt(d.destination),
      '§20.76 Choose this schedule’s arrivals and a Cairo or Alexandria hex')
    const n = d.quantity ?? l.quantity
    check(n <= l.quantity, '§20.78 Insufficient replacements')
    if (l.kind === 'infantry') {
      check(n === l.quantity, '§20.78 The infantry draft arrives in a single city')
      for (const draft of Object.values(f.lots)) if (draft.pool === l.pool) draft.hex = d.destination
      return
    }
    if (l.kind === 'truck' && place('alexandria').includes(d.destination) && !place('alexandria').includes(l.hex)) {
      const group = Object.values(f.lots).filter(c => c.pool && c.side === actor && c.kind === 'truck' && c.due.turn === l.due.turn)
      const max = group.reduce((a,t) => a + t.quantity,0)
      const there = group.reduce((a,t) => a + (place('alexandria').includes(t.hex) ? t.quantity : 0),0)
      check((there+n)*4 <= max, '§20.78 At most one quarter of the trucks may arrive at Alexandria')
    }
    if (n === l.quantity) l.hex = d.destination
    else {
      l.quantity -= n
      const key = next(s)
      f.lots[key] = { ...l, id: key, quantity: n, hex: d.destination }
    }
  }, enabled),
  play('forces.callUp','arrivals','axis','20.66',z.strictObject({ pool: id, quantity: positive.max(2) }),
    (s, actor, d) => {
      const pool = book(s).pools[d.pool]
      check(enabled(s) && s.scenario !== 'long-retreat' && pool?.side === actor && sources.get(d.pool)?.row.tunis_box &&
        s.turn >= pool.from && pool.remaining >= d.quantity && (pool.used[s.turn] ?? 0) + d.quantity <= pool.limit,
        '§20.66 Tunis call-up unavailable or above the two-per-type limit')
      pool.remaining -= d.quantity
      pool.used[s.turn] = (pool.used[s.turn] ?? 0) + d.quantity
      issue(s,'forces.receive',actor,{ id: next(s,actor), kind: pool.kind, model: pool.model,
        quantity: d.quantity, hex: 'Tunis', schedule: 'tunis', italian: true })
    }, s => enabled(s) && s.turn >= 39 && s.scenario !== 'long-retreat'),
  choice('designate',z.strictObject({ lot: id, unit: id }), (s, actor, d) => {
    const l = replacement(s,d.lot,actor)
    check(!l.trainer && !l.cp && !state(s).transit[l.id], '§20.41 Lot active or in transit')
    designate(s,l,d.unit)
  }),
  play('forces.earmark',['convoySchedule','arrivals'],'cw','20.77',z.strictObject({
    lot:id,unit:id,quantity:positive.optional(),
  }), (s,actor,d)=>{
    const f=book(s), l=f.lots[d.lot], u=unit(s,d.unit,actor)
    check(l?.side===actor && l.kind==='infantry' && l.due.turn>=87 && !l.trainer && !l.upgrade &&
      !l.ready && !l.locked && !l.cp && (!l.target || l.target===u.id) &&
      (s.phase==='convoySchedule' ? l.state==='planned' && same(s,l.planned) : l.state==='landed' && same(s,l.due)),
      '§20.77 Choose a new infantry draft for July 1942 or later')
    const n=d.quantity ?? l.quantity
    check(n<=l.quantity && validTarget(s,l,u) && strength(s,u.id)?.infantryEligible &&
      !f.upgraded.includes(u.id), '§20.77 Insufficient points or ineligible infantry')
    if (n===l.quantity) {
      l.target=u.id
      l.upgrade=true
    } else {
      const key=next(s)
      l.quantity-=n
      f.lots[key]={...l,id:key,quantity:n,target:u.id,upgrade:true}
    }
  },s=>enabled(s) && s.turn>=83),
  // One atomic upgrade can require several arrivals. Combining cannot let
  // points borrow another lot's training, assignment or movement history.
  play('forces.combine',['arrivals','repair','reorganization','training','trucks'],'both','20.41, 20.77',z.strictObject({
    into:id,lots:z.array(id).min(1).max(200),
  }), (s,actor,d)=>{
    const f=book(s), l=replacement(s,d.into,actor)
    const idle=(a:Lot)=>!a.cp && !a.trainer && !state(s).transit[a.id] && !s.registers.breakdown.wear['#R:'+a.id]
    check(idle(l) && l.target, '§20.41 Choose an idle designated lot')
    for (const k of d.lots) {
      const a=replacement(s,k,actor)
      check(k!==l.id && idle(a) && a.target===l.target && a.hex===l.hex && a.kind===l.kind &&
        a.model===l.model && a.italian===l.italian && a.captured===l.captured && a.storesPaid===l.storesPaid &&
        a.upgrade===l.upgrade && a.cohesion===l.cohesion && a.ready===l.ready &&
        (l.ready || a.progress===l.progress), '§20.41 Only interchangeable lots may combine')
      l.quantity+=a.quantity
      delete f.lots[k]
    }
  },enabled),
  play('forces.divide',['arrivals','repair','reorganization'],'both','20.41',z.strictObject({
    lot: id, quantity: positive, unit: id,
  }), (s,actor,d) => {
    const l = replacement(s,d.lot,actor)
    check(enabled(s) && !l.cp && !l.trainer && !state(s).transit[l.id] && d.quantity < l.quantity &&
      (!l.target || same(s,l.due) || s.units[l.target]?.status !== 'active'), '§20.41 Split uncommitted lots before departure')
    const key = next(s,actor)
    l.quantity -= d.quantity
    const part = { ...l, id: key, quantity: d.quantity, target: null }
    book(s).lots[key] = part
    designate(s,part,d.unit)
  }, enabled),
]

function historical(s: Game, u: Unit, to: string | null) {
  const { month, year } = calendar(s.turn)
  const date = year+'-'+String(month).padStart(2,'0')
  return oaCounters.get(u.id)?.shifts?.some(note => note.month === date &&
    note.from === (book(s).assigned[u.id] ?? null) && note.to === to)
}
function legalStack(s: Game, at: string, side: Side) {
  if (!cells.has(at)) return
  const { points, companies } = stackLoad(s,at,occupied(s,at,side))
  check(points <= Math.max(stackLimit(at),s.world?.stackAllowance?.[at] ?? 0) &&
    (cells.get(at)?.terrain === 'city' || companies <= 5), '§9.3 Reorganization would overstack this hex')
}

const italianGroups = ['allegri','bignami','calpani','crucilla','fabrizi','ferrara','moech','pacquali','piana']
  .map(name=>'unit:it:kg-'+name)
const germanGroups = [...new Set([
  ...[...oaCounters.values()].filter(r=>r.echelon === 'battle-group').map(r=>r.id),
  // Section 4 of the counter sheet includes a seventh printed HQ.
  'unit:de:kg-voss',
])]
const group = play('forces.group',['setup','reorganization'],'axis','19.71–73, 61.41',z.strictObject({
  members:z.array(id).min(1).max(6), hq:id.optional(),
}), (s,actor,d) => {
  const f=book(s), leader=unit(s,d.members[0],actor)
  if (s.phase==='setup') check(theaters.includes(s.scenario) && d.members.every(k=>!unit(s,k,actor).italian),
    '§61.41 Only German units in the Rommel opening can form battle groups in setup')
  const known=leader.italian ? italianGroups : germanGroups
  const free=(key:string)=>!s.units[key] || s.units[key].status === 'withdrawn' && strength(s,key)?.level === 'group'
  let key=d.hq ?? known.find(free)
  if (!key && !leader.italian) {
    // The German OA explicitly permits additional counters.
    let n=1
    while (!free('kg:de:'+n)) n++
    key='kg:de:'+n
  }
  check(key && (!d.hq || known.includes(key)) && free(key), '§19.71 Select an unused group HQ of the leading nationality')
  if (leader.italian) check(italianGroups.filter(k=>s.units[k]?.status==='active').length<2,
    '§19.73 Only two Italian battle groups at once')
  check(!s.registers.movement.transit[leader.id], '§8.84 A unit in transit cannot form a battle group')
  const prior=s.units[key]
  if (prior) {
    prior.status='active'
    prior.hex=leader.hex
    prior.morale=leader.morale
  } else if (oaCounters.has(key)) {
    addCounter(s,key,leader.hex,{morale:leader.morale})
  } else {
    const hq=makeUnit('axis',{id:key,kind:'hq',hex:leader.hex,italian:leader.italian,
      toe:1,cpa:30,stacking:2,motorized:true,fuelRate:0,morale:leader.morale})
    hq.toe=hq.maxToe=0
    editUnits(s)[key]=hq
    f.profiles[key]=forcesProfile.parse({unit:key,level:'group',atLimit:6})
    s.registers.movement.profiles[key]={mobility:'standard',flak:false}
  }
  for (const k of d.members) {
    check(!s.registers.movement.transit[k], '§8.84 A unit in transit cannot join a battle group')
    if (s.phase==='setup' && f.attached[k]) issue(s,'forces.detach',actor,{unit:k})
    issue(s,'forces.attach',actor,{unit:k,parent:key})
  }
  legalStack(s,leader.hex,actor)
}, s => !!s.world && (s.phase!=='setup' || theaters.includes(s.scenario)))

const organization: Play[] = [
  group,
  play('forces.refit','reorganization','cw','4.44b',z.strictObject({unit:id}), (s,actor,d) => {
    unit(s,d.unit,actor)
    startRefit(s,d.unit)
  }, s => enabled(s) && s.turn >= 76),
  choice('assign',z.strictObject({ unit:id, parent:id }), (s,actor,d) => {
    const u = unit(s,d.unit,actor)
    check(s.phase === 'reorganization', '§19.21 Reassign during reorganization')
    const authorized = historical(s,u,d.parent)
    if (authorized && !book(s).attached[u.id]) {
      // A brigade that transfers to a division cannot be an extra brigade
      // under §19.5. Use the vacant slot during the authorized transfer.
      check(!s.registers.movement.transit[u.id] && !s.registers.movement.transit[d.parent], '§8.84 In transit')
      issue(s,'forces.attach',actor,{...d,substitute:true})
    }
    issue(s,'forces.assign',actor,{ ...d, shuffle: actor === 'cw',
      ...(authorized ? { historicalMonth:s.turn } : {}) })
    legalStack(s,u.hex,actor)
  }, s => !!s.world && s.phase === 'reorganization'),
  play('forces.independent','reorganization','both','19.24',z.strictObject({ unit:id }), (s,actor,d) => {
    const u = unit(s,d.unit,actor)
    check(historical(s,u,null) && !book(s).attached[u.id], '§19.24 Requires a dated release and physical detachment')
    delete book(s).assigned[u.id]
  }, formationMode),
  choice('exchange',z.strictObject({ first:id,second:id }), undefined,formationMode),
  choice('attach',z.strictObject({ unit:id, parent:id, substitute:z.boolean().optional() }), (s,actor,d) => {
    const u = unit(s,d.unit,actor), p = unit(s,d.parent,actor)
    check(!s.registers.movement.transit[u.id] && !s.registers.movement.transit[p.id], '§8.84 Cannot attach units in transit')
    check(!d.substitute || !book(s).assigned[u.id], '§19.45 A substitute must be independent')
    issue(s,'forces.attach',actor,d)
    legalStack(s,p.hex,actor)
  }, s => !!s.world && s.phase !== 'setup' && s.phase !== 'arrivals'),
  choice('detach',z.strictObject({ unit:id, with:id.optional(), trucks:z.array(id).min(1).max(1000).optional() }),
    (s,actor,d) => {
      const u = unit(s,d.unit,actor)
      issue(s,'forces.detach',actor,d)
      legalStack(s,u.hex,actor)
    }, s => !!s.world && s.phase !== 'setup'),
  choice('withdraw',z.strictObject({ unit:id }), (s,actor,d) => {
    const u = unit(s,d.unit,actor)
    check(!attachedTrucks(s,u).length && !s.registers.prisoners.guards[u.id], '§64.75 Detach trucks and release guard duty first')
    issue(s,'forces.withdraw',actor,{ ...d, reason:'voluntary' })
  }, s => enabled(s) && isCampaign(s)),
  choice('return',z.strictObject({ unit:id, hex }), (s,actor,d) => {
    check(inEgypt(d.hex) && !controlled(s,d.hex,'axis') &&
      book(s).withdrawals.some(w => w.unit === d.unit && !w.returned), '§64.75 Return a voluntary withdrawal to a friendly base')
    issue(s,'forces.return',actor,d)
    legalStack(s,d.hex,actor)
  }, s => enabled(s) && isCampaign(s)),
  choice('release',z.strictObject({ unit:id })),
  choice('releaseLot',z.strictObject({ lot:id,quantity:positive }), (s,actor,d) =>
    issue(s,'forces.releaseLot',actor,{ ...d, as: next(s,actor) })),
  choice('train',z.strictObject({ unit:id, trainer:id }), undefined,formationMode),
  choice('trainLot',z.strictObject({ lot:id, trainer:id }), (s,actor,d) => {
    const l = replacement(s,d.lot,actor)
    check(!state(s).transit[l.id], '§20.43 No training during transit')
    issue(s,'forces.trainLot',actor,d)
  }),
]

/** The board, never the destination order, sets every CP, BAR, fuel rate,
 * hostile ZOC and breakdown input for §20.42–46. */
function traveler(s: Game, actor: Side, key: string) {
  const l = replacement(s,key,actor)
  const target = l.target && s.units[l.target]
  check(target && validTarget(s,l,target) && effectiveCPA(target) > 0, '§20.42 No mobile recipient')
  const motorized = l.kind !== 'infantry'
  const v = makeUnit(actor,{ id: 'rp-move', kind: l.kind === 'tank' ? 'armor' : l.kind,
    hex: l.hex, cpa: effectiveCPA(target), toe: l.quantity, motorized, stacking: Math.ceil(l.quantity/5), morale: -3 })
  v.id = '@lot-' + l.id
  const w = weapons.get(l.model)
  const raw = (w?.before && s.turn < w.before.game_turn ? w.before.bar : null) ?? w?.bar
  const bar = raw == null ? undefined : raw === '1L' ? -1 : raw === '1R' ? 1 : raw === '2R' ? 2 : 0
  return { l, v, ...(bar !== undefined ? {bar}:{}), fuelRate: w?.fuel_rate || 1 }
}

const moveLot = choice('deliver',z.strictObject({
  lot: id, path: z.array(hex).min(1).max(400), truck: id.optional(), source: id.optional(),
  via: z.array(z.enum(['auto','open','road','track','railroad'])).max(400).optional(),
}), (s,actor,d) => {
  const {l,v,bar,fuelRate} = traveler(s,actor,d.lot)
  check(!state(s).transit[l.id] && cells.has(l.hex), '§8.83 Use transit from western boxes')
  const board = boardIndex(s), vehicle = d.truck ? unit(s,d.truck,actor) : v
  let from = l.hex, cp = 0, bp = 0, sandCp = 0, losses = 0
  const path = d.truck ? d.path.slice(0,interceptionStop(s,vehicle,d.path)) : d.path
  for (const [i,to] of path.entries()) {
    const via = d.via?.[i]
    const step = routeStep(s,from,to,via === 'auto' ? undefined : via)
    const last = i === path.length - 1
    check(!board.occupied(to,other(actor)).length, '§8.13 Enemy on route')
    const hostile = board.zocs(to,other(actor)).length
    check(!hostile || (last && board.occupied(to,actor).length), '§20.42 Stop only in a friendly occupied enemy ZOC')
    const debit = cost(s,vehicle,from,step)
    cp += debit.cp
    bp += debit.bp
    sandCp += debit.sandCp
    checkStack(s,step,board.occupied(to,actor).filter(u => u.id !== vehicle.id),[vehicle],false)
    const field = mineAt(s,to)
    if (field && field.side !== actor) {
      revealMine(s,to)
      if (vehicle.motorized && !field.dummy && roll(s) >= 5) losses++
    }
    from = to
  }
  const load = stackLoad(s,from,board.occupied(from,actor),null).points + replacementStack(s,actor,from,l.id)
  check(load <= stackLimit(from), '§9.4 Replacement stack exceeds the terrain limit')
  issue(s,'forces.deliver',actor,{ lot:l.id, to:from, cp,bp,sandCp,fuelRate, bar, source:d.source,truck:d.truck })
  if (losses) {
    if (d.truck) truckLoss(s,vehicle,Math.min(vehicle.toe,losses),from,true)
    l.quantity -= Math.min(losses,l.quantity)
    if (!l.quantity) delete book(s).lots[l.id]
  }
  resolveWear(s)
})

const transit = play('forces.transit','trucks','axis','8.83–86, 20.46',
  z.strictObject({lot:id, to:z.enum(ports), source:id.optional()}), (s,actor,d) => {
    check(enabled(s) && s.phasing === actor, '§20.46 Wrong convoy phase')
    const { l,v,fuelRate } = traveler(s,actor,d.lot)
    const journeys = state(s).transit
    check(!l.cp, '§8.83 Requires the entire CPA')
    const t = journeys[l.id] ?? { from:l.hex, destination:d.to, total:offMapDistance(l.hex,d.to,v.cpa), position:0 }
    check(t.total > 0 && [t.from,t.destination].includes(d.to), '§8.84 Cannot change an established route')
    t.position += d.to === t.from ? -1 : 1
    const arrived = t.position === 0 || t.position === t.total
    let to = arrived ? d.to : 'Transit '+t.from+'-'+t.destination+' '+t.position
    if (to === 'A2802') {
      to = enterMap(s,v)
      delete s.registers.movement.markers[v.id]
      check(!boardIndex(s).hostileZone(to,actor), '§20.42 Western entry is in an unsupported enemy ZOC')
    }
    issue(s,'forces.deliver',actor,{ lot:l.id,to, cp:v.cpa, fuelRate, offmap:true, origin:t.from, source:d.source })
    if (arrived) delete journeys[l.id]
    else journeys[l.id] = t
  }, s => enabled(s) && s.phasing === 'axis')

function ancestors(s: Game, u: Unit) {
  const p = new Set<string>()
  let k = book(s).assigned[u.id]
  while (k && !p.has(k)) {
    p.add(k)
    k = book(s).assigned[k]
  }
  return p
}
function modelFor(s: Game, u: Unit, l: Lot) {
  if (u.kind === 'recce') return strength(s,u.id)?.specialty === 'armoredCar' ? 'armoured-car' : 'recce'
  if (u.kind === 'engineer' || u.kind === 'hq') return u.kind
  return l.kind === 'infantry' ? 'infantry' : l.model
}
const replacements: Play[] = [
  moveLot, transit,
  choice('absorb',z.strictObject({ unit:id, lot:id, quantity:positive, guns:id.optional() }), (s,actor,d) => {
    const u = s.units[d.unit], l = replacement(s,d.lot,actor)
    check(u && validTarget(s,l,u) && !state(s).transit[l.id], '§20.3 Incompatible replacement')
    if (fixedArtillery(u)) check(d.quantity === 1 && !book(s).absorbed[u.id],
      '§4.44 Italian emplaced batteries may absorb only one AA point per stage')
    const old = u.toe
    u.maxToe = replacementMaximum(s,u,modelFor(s,u,l))
    issue(s,'forces.absorb',actor,d)
    if (u.toe > old) addEquipment(s,u,modelFor(s,u,l),u.toe-old)
    legalStack(s,u.hex,actor)
  }),
  choice('upgrade',z.strictObject({ unit:id,lot:id }), (s,actor,d) => {
    const u = unit(s,d.unit,actor), l = replacement(s,d.lot,actor)
    check(validTarget(s,l,u), '§20.5 Requires a qualifying model')
    if (actor === 'cw' && u.kind === 'recce') {
      for (const k of ancestors(s,u)) check(k !== 'unit:cw:18-aus' && strength(s,k)?.organisation !== 'infantry-division',
        '§20.51 Recce assigned to an infantry division cannot upgrade')
    }
    const old = u.toe
    issue(s,'forces.upgrade',actor,d)
    if (u.toe > old) addEquipment(s,u,modelFor(s,u,l),u.toe-old)
    legalStack(s,u.hex,actor)
  }),
  choice('augment',z.strictObject({ unit:id, lot:id, quantity:positive.max(6) }), (s,actor,d) => {
    const u = unit(s,d.unit,actor), l = replacement(s,d.lot,actor)
    const w = weapons.get(l.model)
    check(w?.class === 'anti-tank', '§§19.8–9 Anti-tank gun required')
    check(actor === 'cw' || !l.captured, '§19.86 Native anti-tank gun required for an Axis battery')
    const p = ancestors(s,u)
    for (const v of rosterValues(s.units)) {
      if (v.side !== actor || v.status !== 'active' || strength(s,v.id)?.specialty !== 'antiTank') continue
      if (actor === 'axis') check(v.toe * 100 >= v.maxToe * 67, '§19.82 Existing anti-tank unit below 67%')
      else if (p.has(book(s).assigned[v.id])) check(v.toe >= v.maxToe, '§19.96 Parent AT regiment under strength')
    }
    const oa = oaCounters.get(u.id)
    if (oa?.formation.includes('folgore') || oa?.formation.includes('ramcke')) {
      check(['weapon:it:47-32-mod-37','weapon:de:2-8cm-s-pz-b-41-or-28-20-pak'].includes(l.model), '§20.3 Airborne HQ requires light AT')
    }
    issue(s,'forces.augment',actor,{ ...d, eligibleAT:true, cpa:Number(w.cpa) })
  }),
]

// Honor the chosen city, find an open hex there, and queue a lot if the
// whole city is blocked. Trucks use road space only while moving.
function homeDeliveries(s: Game) {
  const board = boardIndex(s)
  // A long queue can repeatedly encounter the same full city. Only a
  // successful non-truck delivery changes its destination's stacking.
  const room = new Map<string, (lot: Lot) => boolean>()
  function fits(h: string, l: Lot) {
    if (board.controlled(h,'axis')) return false
    if (l.kind === 'truck') return true
    let accepts = room.get(h)
    if (!accepts) {
      const free = stackLimit(h) - stackLoad(s,h,board.occupied(h,'cw'),null).points
      const load = replacementLoad(s,'cw',h)
      accepts = lot => load(lot) <= free
      room.set(h,accepts)
    }
    return accepts(l)
  }
  for (const l of Object.values(book(s).lots)) {
    if (l.side !== 'cw' || !l.pool || l.state !== 'planned' || index(l.due) > index(s)) continue
    const city = place('cairo').includes(l.hex) ? place('cairo') : place('alexandria')
    const destination = [l.hex,...city.filter(h => h !== l.hex)].find(h => fits(h,l))
    if (destination) {
      landHomeLot(s,l.id,destination)
      if (l.kind !== 'truck') room.delete(destination)
    }
  }
}

function releaseRefits(s: Game) {
  if (!theaters.includes(s.scenario) || s.turn < 27) return
  const f = book(s)
  for (const [key,group] of Object.entries(f.held)) {
    const u = s.units[key]
    if (!u || u.status !== 'active' || !f.held[key] || group === 'australian' ||
      f.released.includes(group === 'guards' ? 'regular' : group)) continue
    if (group === 'tank' && u.toe*4 < u.maxToe*3) continue
    issue(s,'forces.release','cw',{unit:key})
  }
}
function releaseTripoli(s: Game) {
  if (s.scenario !== 'long-retreat' || s.stage !== 1 || ![106,108].includes(s.turn)) return
  const f = book(s)
  for (const l of Object.values(f.lots)) {
    if (l.side !== 'axis' || !l.pool || !l.locked || (s.turn===106 && index(l.due)>=index(s))) continue
    const amount = Math.min(l.locked,f.releaseQuota[s.turn===106 ? 'total' : l.pool] ?? 0)
    if (amount) issue(s,'forces.releaseLot','axis',{ lot:l.id, quantity:amount, as:next(s,'axis') })
  }
}

// §20.42. The movement and combat engines need an addressable defender.
// Only the non-phasing side gets these counters. Stacking is metered once
// for all lots together by replacementStack, independently of this view.
const rating = (v: Rating | undefined) => Number(String(v).match(/\d+/)?.[0] ?? 0)
function deployDefenders(s: Game) {
  if (!s.phasing) return
  for (const l of Object.values(book(s).lots)) {
    if (l.state !== 'landed' || l.side === s.phasing || l.kind === 'truck' ||
      !l.quantity || !cells.has(l.hex) || l.locked === l.quantity) continue
    const key = 'rp-defense:' + l.id
    if (s.units[key]) continue
    const dest = l.target && s.units[l.target], motorized = l.kind !== 'infantry'
    const w = weapons.get(l.model)
    const v = makeUnit(l.side,{id:key,hex:l.hex,toe:l.quantity-l.locked,kind:l.kind === 'tank' ? 'armor' : l.kind,
      cpa:dest ? effectiveCPA(dest) : 0, stacking:1, motorized, morale:-3, cohesion:l.cohesion,
      italian:l.side === 'axis' && l.italian, fuelRate:w?.fuel_rate ?? Number(motorized)})
    v.cp=Math.min(l.cp,effectiveCPA(v))
    editUnits(s)[key]=v
    const stats = dest && s.registers.combat.profiles[dest.id]
    const defense = w ? rating(w.close_assault_defence) : stats && dest && dest.kind === v.kind ? stats.defense : 2
    s.registers.combat.profiles[key]={
      attack:0, defense, barrage:0, antiArmor:0, protection:rating(w?.armour_protection),
      vulnerability:rating(w?.vulnerability), parenthesized:String(w?.close_assault_defence).startsWith('('),
      parenthesizedAnti:false,halftrack:false,flak:false,heavyInfantry:false,
    }
    s.registers.combat.positions[key]='front'
    if (l.kind !== 'infantry') {
      const bar = (w?.before && s.turn < w.before.game_turn ? w.before.bar : null) ?? w?.bar
      s.registers.breakdown.profiles[key]={
        kind:l.kind, model:l.model, origin:l.italian ? 'italian' : (l.captured ? other(l.side) : l.side) === 'cw' ? 'cw':'german',
        bar:bar === '1L' || (bar == null && l.kind === 'recce') ? -1 : bar === '1R' ? 1 : bar === '2R' ? 2 : 0,
      }
    }
  }
}

function retireDefenders(s: Game) {
  const f = book(s), b = s.registers.breakdown
  for (const u of rosterValues(s.units)) {
    if (!isReplacement(s,u)) continue
    const key=u.id, l=f.lots[key.slice('rp-defense:'.length)]
    if (l) {
      const survivors=u.status === 'active' ? u.toe : 0
      l.quantity=survivors+l.locked
      if (!l.quantity) delete f.lots[l.id]
      else if (survivors) {
        l.hex=u.hex
        l.cp=Math.max(l.cp,u.cp)
        l.cohesion=u.cp > effectiveCPA(u) ? -26 : u.cohesion
      }
    }
    delete s.registers.combat.profiles[key]
    delete s.registers.combat.positions[key]
    delete s.registers.movement.markers[key]
    delete s.registers.movement.progress[key]
    delete s.registers.movement.probes[key]
    delete s.registers.movement.profiles[key]
    delete s.registers.rations.units[key]
    delete b.profiles[key]
    delete b.wear[key]
    delete editUnits(s)[key]
  }
  const exists = (key:string) => !!s.units[key]
  for (const list of ['eligible','transited'] as const) {
    const m=s.registers.movement
    m[list]=m[list].filter(exists)
  }
  b.depleted=b.depleted.filter(exists)
  s.registers.combat.penalized=s.registers.combat.penalized.filter(exists)
}

export const forces: PlayPack = {
  plays: [...logistics,...organization,...replacements],
  enter(s) {
    if (!s.world) return
    if (s.phase === 'setup' && !s.world.forces) {
      state(s)
      seed(s)
      if (s.scenario === 'long-retreat') {
        draft(s,105)
        draft(s,106)
      }
    }
    if (s.phase === 'convoySchedule' && enabled(s)) {
      for (const [key,src] of sources) {
        const pool=book(s).pools[key]
        if (pool && src.row.periods.some(p=>p.from_turn<=s.turn && (p.to_turn ?? 111)>=s.turn)) rate(pool,s.turn)
      }
      draft(s,s.turn+4)
    }
    if (s.phase === 'arrivals' && enabled(s)) homeDeliveries(s)
    // GT 108 uses all points available after this phase's convoy unloads.
    if (s.phase === 'arrivals' && s.scenario === 'long-retreat' && s.turn === 108 && s.stage === 1) tripoliQuota(s)
    if (s.phase === 'movement' || s.phase === 'forcePlan') deployDefenders(s)
    if (s.phase === 'release') retireDefenders(s)
    if (s.phase === 'trainingComplete') {
      for (const u of rosterValues(s.units)) {
        if (u.side === 'cw' && u.status === 'active' && strength(s,u.id)?.veteran === false) completeCounterTraining(s,u)
      }
    }
    if (s.phase === 'reorganization' || s.phase === 'arrivals') settleAssignments(s)
  },
  auto(s) {
    if (!s.world) return
    if (s.phase === 'stageEnd') {
      if (s.scenario === 'long-retreat' && s.turn === 105 && s.stage === 3) {
        book(s).releaseTripoli = ['C4807','C4321','D3714'].some(h => controlled(s,h,'axis'))
      }
      for (const key of Object.keys(state(s).transit)) if (!book(s).lots[key]) delete state(s).transit[key]
    }
    if (!enabled(s)) return
    if (s.phase === 'arrivals') {
      releaseRefits(s)
      releaseTripoli(s)
    }
    if (['arrivals','repair','stageEnd'].includes(s.phase)) defaultRecipients(s)
  },
}
