// §§3, 4.42–49. The printed O/A assignment is immutable. Current assignment,
// physical attachment, strength and weapon holdings are properties of a game.
import { editAttachments, editUnits } from '../rosters.ts'
import cw from '../../data/oa/cw.json' with { type: 'json' }
import it from '../../data/oa/it.json' with { type: 'json' }
import de from '../../data/oa/de.json' with { type: 'json' }
import { table } from './scenario.ts'
import type { Game, Side, Stage, Unit, UnitKind } from '../model.ts'
import { check } from '../rules.ts'
import { makeUnit } from '../units.ts'
import { attachedTrucks, configure } from '../rules/transport.ts'

type Nation = 'cw' | 'it' | 'de'
type Rating = number | string | null
type Arrival = { game_turn:number, opstage:Stage } | 'deployed' | null
export type TOE = { weapon:string, points:number }
interface Ratings {
  cpa:Rating, anti_air:Rating, barrage:Rating, anti_armour:Rating, vulnerability:Rating,
  armour_protection:Rating, close_assault_offence:Rating, close_assault_defence:Rating
}
interface Characteristic extends Ratings {
  nation:Nation, id_code:string, unit_type:string, equivalent:'hq'|'brigade'|'battalion'|'company'|'by-unit',
  max_toe:Rating, halftrack?:boolean
}
interface Weapon extends Ratings {
  id:string, nation:Nation, weapon:string, class:'tank'|'artillery'|'anti-air'|'anti-tank',
  bar:Rating, fuel_rate:number, marks?:string,
  before?:{game_turn:number, bar?:Rating, anti_armour?:Rating}
}
interface PrintedUnit {
  id:string, name:string, abbreviation:string, id_code:string|null, parent:string|null,
  toe:TOE[], toe_mark?:string, arrives:Arrival, notes?:string[], morale?:number,
  fills:string[], fills_part?:string[], attachment_parent?:string[], organisation?:string|null,
  equivalent?:'battalion'|'company', echelon?:'division'|'brigade'|'corps'|'battle-group',
  infantry_type?:'machine-gun'|'heavy-weapons', vehicle?:'armoured-recce'|'armoured-car'|'truck'|'none',
  replaces?:string, assigns?:string[], shifts?:{from:string|null,to:string|null,month:string|null,notes:string[]}[],
  commander?: {cpa:number, moves_as:string, combat_ratings:false, stack_morale_bonus:number,
    escort_cpa_bonus:number, recall_roll:number, initiative_while_recalled:number},
  raider?:{kind:'dsa'|'lrdg', cpa:number, moves_as:string, combat_ratings:false,
    stacking_points:number, breaks_down:false, formed_from_vehicle:string[], max_in_play:number},
  blockship?:{gun_rating:number, aa_rating:number, vulnerability:null, hex:string, sources:string[]}
}
interface FormationInfo {
  id:string, name:string, basic_morale:number|null, basic_morale_alt:number|null, notes?:string[],
  sources:string[], attached?:{unit:string,to:string,notes?:string[]}[]
}
export interface OACounter extends PrintedUnit {
  nation:Nation, formation:string, formationName:string, basic_morale:number|null,
  basic_morale_alt:number|null, code:string|null, printedCpa:Rating, unitType:string
}
export interface OAFormation extends FormationInfo { nation:Nation, units:OACounter[] }
export interface CounterOverride {
  toe?:number | TOE[], id_code?:string, morale?:number, veteran?:boolean, cohesion?:number,
  status?:string, returning?:boolean
}
type CombatProfile = Game['registers']['combat']['profiles'][string]
type ForceProfile = Game['registers']['forces']['profiles'][string]
type Engineer = Game['registers']['engineering']['profiles'][string]
type Breakdown = Game['registers']['breakdown']['profiles'][string]
type BlockType = Weapon['class']|'infantry'|'recce'|'hq'|'engineer'|'other'
export type CounterBlock = CombatProfile & {
  points:number, model:string, type:BlockType, fuelRate:number, cpa:number,
  antiAir:number, bar:number|null
}
// Only quantities and model IDs vary. Ratings use the current turn's table
// each time, including the changes at GT31 and GT63.
interface Equipment { code:string|null, holdings:TOE[], emptyModel?:string }
declare module '../model.ts' { interface Registers { oa?:Record<string,Equipment> } }

const weaponSystems = table('weapon-systems')
const rows = new Map((table('unit-characteristics').rows as Characteristic[]).map(r=>[r.nation+':'+r.id_code, r]))
const models = new Map((weaponSystems.rows as unknown as Weapon[]).map(r=>[r.id, r]))
const names = weaponSystems.oa_names as Record<Nation,Record<string,string>>
function chart(nation:Nation, code:string) {
  const data = rows.get(nation+':'+code)
  check(data, 'Unknown §4.46 row '+nation+':'+code)
  return data
}
const counters = new Map<string,OACounter>()
const formations = new Map<string,OAFormation>()
export const oaCounters: ReadonlyMap<string,OACounter> = counters
export const oaFormations: ReadonlyMap<string,OAFormation> = formations
for (const sheet of [cw,it,de] as unknown as {nation:Nation, formations:(FormationInfo & {units:PrintedUnit[]})[]}[]) {
  const { nation } = sheet
  for (const form of sheet.formations) {
    const formation = nation+':'+form.id
    check(!formations.has(formation), 'Duplicate O/A formation '+formation)
    const units = form.units.map((r):OACounter=>{
      check(!counters.has(r.id) && r.id.startsWith('unit:'+nation+':'), 'Invalid or duplicate O/A counter '+r.id)
      // Blank Italian codes on the unassigned armour sheet. Light and
      // medium battalions of the same type have codes k and l elsewhere.
      // §4.44b(6) reverses x and w in its explanation. The 17 cm battery
      // uses the artillery company row of §4.46c, retaining printed id_code x.
      const code = r.id==='unit:de:362-arty-bty' ? 'w' :
        r.id==='unit:it:viii-ii-engineer-bn' ? 'bbb' : r.id_code ?? (nation==='it' && r.fills.includes('tank-battalion')
        ? (r.name.includes('(L)') ? 'k':'l') : null)
      const row = code ? chart(nation,code) : null
      check(row || r.raider || r.commander || r.blockship, 'Missing O/A code for '+r.id)
      const counter:OACounter = {
        ...r, nation, formation, formationName:form.name, basic_morale:form.basic_morale,
        basic_morale_alt:form.basic_morale_alt, code,
        printedCpa:r.notes?.some(n=>n.includes('CPA should be 10+')) ? '10+' :
          row?.cpa ?? r.commander?.cpa ?? r.raider?.cpa ?? null,
        unitType:row?.unit_type ?? (r.commander ? 'Commander' : r.raider ? 'Raider':'Blockship'),
      }
      // September 1979 §4.44b(3) and counter addendum §2D.
      if (r.id==='unit:cw:1-fr-mtr-marine') counter.arrives = 'deployed'
      if (r.id==='unit:cw:2-sa-plc') counter.abbreviation='2 SA Plc'
      if (r.id==='unit:it:30th-gaf-s-di-c-hq') counter.abbreviation='30GaF'
      if (/^unit:it:[567]th-artiglieri-regt$/.test(r.id)) counter.abbreviation += '/31'
      counters.set(r.id,counter)
      return counter
    })
    formations.set(formation,{...form, nation, units})
  }
}
export function oaCounter(key:string):OACounter {
  const row = counters.get(key)
  check(row,'No O/A counter '+key)
  return row
}
/** §32.54. The plus sign records truck priority independently of whether
 * the unit currently has carriers. Use its effective pre-training code. */
export function historicalMotorization(s:Game,u:Unit):boolean {
  const oa=counters.get(u.id), code=s.registers.oa?.[u.id]?.code
  return !!oa && u.kind==='infantry' &&
    String(code && code!==oa.code ? chart(oa.nation,code).cpa : oa.printedCpa).includes('+')
}

// §32.8 and R-114. Mixed batteries lose only the listed AA points, except
// German z, which §32.82 explicitly removes as a whole unit.
export function counterAvailable(s:Game, key:string):boolean {
  const r = oaCounter(key)
  if (r.commander || r.blockship) return false // §§30.17, 31 use their own registers
  if (s.air || !r.code) return true
  return !(r.nation==='cw' ? ['ee','ff','gg'] : r.nation==='de' ? ['z','aa','bb'] :
    ['ss','tt','uu']).includes(r.code)
}
function retained(s:Game, nation:Nation, code:string, model:string) {
  if (s.air || models.get(model)?.class!=='anti-air') return true
  if (nation==='cw') return false
  if (nation==='de') return !model.includes(':light-')
  return code!=='pp' && !(code==='kk' && model.includes('heavy'))
}

function value(x:Rating):number {
  if (x===null || x==='*') return 0
  if (typeof x==='number') return x
  const m = /^\(?(\d+)\)?[+*‡†]*$/.exec(x)
  check(m,'Unknown §4.46–49 rating '+x)
  return Number(m[1])
}
function maximum(row:Characteristic):number {
  if (row.max_toe==='9+3') return 12
  if (row.max_toe==='8AA') return 8
  return value(row.max_toe)
}
const paren = (x:Rating) => typeof x==='string' && x.startsWith('(')
function adjustment(x:Rating) {
  if (x===null) return null
  if (x===0) return 0
  const m = /^(\d+)(L|R)$/.exec(String(x))
  check(m,'Unknown §21.12 BAR '+x)
  return Number(m[1]) * (m[2]==='L' ? -1:1)
}
function resolve(nation:Nation, name:string):string {
  if (models.has(name)) return name
  const known = names[nation][name]
  if (typeof known==='string' && models.has(known)) return known
  if (nation==='it' && name==='vv') return 'armoured-car'
  if (['infantry','engineer','hq','recce','armoured-car','other'].includes(name)) return name
  const match = [...models.values()].find(w=>w.nation===nation && w.weapon===name)
  check(match,'Unknown O/A weapon '+name+' ('+nation+')')
  return match.id
}
function classify(row:Characteristic):UnitKind {
  if (row.equivalent==='hq') return 'hq'
  if (row.unit_type.startsWith('Tank')) return 'armor'
  if (row.unit_type.startsWith('Infantry')) return 'infantry'
  if (row.unit_type.startsWith('Rec')) return 'recce'
  if (/^(Engineer|Construction)/.test(row.unit_type)) return 'engineer'
  check(/Artillery|Anti-/.test(row.unit_type),'Unclassified row '+row.unit_type)
  return 'gun'
}

function ratings(r:Ratings):CombatProfile {
  return {
    attack:value(r.close_assault_offence), defense:value(r.close_assault_defence),
    antiArmor:value(r.anti_armour), protection:value(r.armour_protection),
    barrage:value(r.barrage), vulnerability:value(r.vulnerability),
    parenthesized:paren(r.close_assault_offence) || paren(r.close_assault_defence),
    parenthesizedAnti:paren(r.anti_armour), halftrack:false, flak:false, heavyInfantry:false,
  }
}
const zero:CombatProfile = {
  attack:0, defense:0, barrage:0, antiArmor:0, vulnerability:0, protection:0,
  parenthesized:false, parenthesizedAnti:false, halftrack:false, flak:false, heavyInfantry:false,
}

function asBlock(turn:number, oa:OACounter, row:Characteristic, part:TOE):CounterBlock {
  const {weapon:model, points} = part, w = models.get(model)
  const hq = row.equivalent==='hq'
  const coastal = oa.nation==='it' && row.id_code==='pp'
  const emplaced = coastal && w?.class==='artillery'
  const exempt = hq && (paren(row.max_toe) || w?.class==='tank')
  if (w) {
    const early = w.before && turn < w.before.game_turn ? w.before : undefined
    const p = ratings(w)
    if (early?.anti_armour!==undefined) p.antiArmor = value(early.anti_armour)
    if (emplaced) p.vulnerability=p.antiArmor=p.attack=p.defense=0
    if (hq && w.class==='tank') p.parenthesized=p.parenthesizedAnti=true
    p.flak=w.class==='anti-air'
    return {
      ...p, model, points, type:w.class, antiAir:value(w.anti_air),
      cpa:coastal ? 0 : value(w.cpa),
      bar:hq || coastal ? null : adjustment(early?.bar ?? w.bar),
      fuelRate:exempt || coastal || !value(w.cpa) ? 0:w.fuel_rate,
    }
  }
  const base = oa.id==='unit:it:recam-hq' ? chart('it','vv') :
    oa.id==='unit:cw:9-auscav' && model==='recce' ? chart('cw','ll') : row
  const recon = base.unit_type.startsWith('Rec')
  const vehicle = recon ? oa.vehicle ?? (oa.id==='unit:it:recam-hq' ? 'armoured-car':undefined) : undefined
  const bar = vehicle==='armoured-car' ? -1 : vehicle==='armoured-recce' ? 0 :
    vehicle==='truck' ? -2:null
  const p = ratings(base)
  p.halftrack=Boolean(base.halftrack)
  p.heavyInfantry=Boolean(oa.infantry_type)
  if (hq && recon) p.parenthesized=p.parenthesizedAnti=true
  return {
    ...p, points, model, type:recon ? 'recce':model as BlockType,
    antiAir:value(base.anti_air), cpa:value(base.cpa), bar:hq ? null : bar,
    fuelRate:exempt || motorcycle(oa) || vehicle==='none' ? 0 :
      recon || hq || p.barrage>0 || model==='engineer' ||
      model==='infantry' && motorized(oa,'infantry',value(base.cpa)) ? 1:0,
  }
}

const total = (lots:TOE[])=>lots.reduce((n,p)=>n+p.points,0)
function compact(lots:TOE[]):TOE[] {
  const result = new Map<string,number>()
  for (const {weapon,points} of lots) {
    check(Number.isSafeInteger(points) && points>0,'Invalid O/A weapon quantity for '+weapon)
    result.set(weapon,(result.get(weapon) ?? 0)+points)
  }
  return Array.from(result,([weapon,points])=>({weapon,points}))
}
// Preserve the printed order of the weapon systems. Absent a model-specific
// loss, remove from the tail. Model-specific losses reconcile explicitly below.
function resized(lots:TOE[], strength:number):TOE[] {
  check(Number.isSafeInteger(strength) && strength>=0,'Invalid TOE strength')
  if (!strength) return []
  check(lots.length,'Cannot assign points without a weapon type')
  const result:TOE[] = []
  let left = strength
  for (const lot of lots) {
    const count = Math.min(lot.points,left)
    if (count) result.push({weapon:lot.weapon,points:count})
    left -= count
    if (!left) break
  }
  if (left) result[0].points += left
  return result
}
function contents(rec:Equipment,strength:number) {
  if (!rec.holdings.length && rec.emptyModel && strength>0)
    return [{weapon:rec.emptyModel,points:strength}]
  return resized(rec.holdings,strength)
}
function record(rec:Equipment,lots:TOE[],emptyModel?:string) {
  rec.holdings=lots
  // A counter stripped of its last point still has an identity when its
  // personnel return. A template contributes no actual TOE (§19.62, R-164).
  if (lots.length || !emptyModel) delete rec.emptyModel
  else rec.emptyModel=emptyModel
}

function blocks(s:Game, u:Unit, strength:number):CounterBlock[] {
  const rec = s.registers.oa?.[u.id]
  if (!rec?.code || !strength) return []
  const oa = oaCounter(u.id), row = chart(oa.nation,rec.code)
  const list = contents(rec,strength)
  const upgraded = s.registers.forces.upgraded.includes(u.id)
  return list.map(lot=>{
    const part = asBlock(s.turn,oa,row,lot)
    if (part.halftrack && !u.motorized) part.protection=0 // R-177
    if (upgraded && part.type==='recce') { part.antiArmor=1; part.attack=3 }
    if (upgraded && part.type==='infantry') part.attack=2
    return part
  })
}
/** Current organic TOE only. §§19.8–9 auxiliary guns never inflate the host's
 * infantry strength, or its shell denominator. They are in forces.guns. */
export function counterBlocks(s:Game, u:Unit):CounterBlock[] {
  return blocks(s,u,u.toe)
}
// Italian O/A, Tobruk garrison, note b. Some guns face seaward only.
const shoreward:Record<string,number>={
  'unit:it:2nd-tobruk-cd-arty-group':4,
  'unit:it:4th-tobruk-cd-arty-group':2,
  'unit:it:5th-tobruk-cd-arty-group':2,
}
export function landBarrageLimit(s:Game,u:Unit):number {
  if (!s.registers.oa?.[u.id]) return u.toe
  const points=counterBlocks(s,u).reduce((n,b)=>n+(b.barrage>0 ? b.points:0),0)
  return Math.min(points,shoreward[u.id] ?? points)
}
function mean(list:CounterBlock[], field:'attack'|'defense'|'barrage'|'antiArmor'|'protection'|'vulnerability'|'fuelRate') {
  const points = list.reduce((sum,b)=>sum+b.points,0)
  return points ? list.reduce((sum,b)=>sum+b[field]*b.points,0)/points : 0
}
function aggregate(list:CounterBlock[]):CombatProfile {
  if (!list.length) return {...zero}
  return {
    attack:mean(list,'attack'), defense:mean(list,'defense'), barrage:mean(list,'barrage'),
    antiArmor:mean(list,'antiArmor'), vulnerability:mean(list,'vulnerability'), protection:mean(list,'protection'),
    parenthesized:list.every(b=>b.parenthesized || !b.attack && !b.defense) && list.some(b=>b.parenthesized),
    parenthesizedAnti:list.every(b=>b.parenthesizedAnti || !b.antiArmor) && list.some(b=>b.parenthesizedAnti),
    flak:list.every(b=>b.flak), heavyInfantry:list.some(b=>b.heavyInfantry), halftrack:list.some(b=>b.halftrack),
  }
}
export function gunRatings(model: string) {
  const w = models.get(model)
  check(w?.class === 'anti-tank', '§19.9 Invalid anti-tank model')
  const {antiArmor, protection, vulnerability} = ratings(w)
  return {antiArmor, protection, vulnerability}
}

/** Compact compatibility view for procedures operating on a complete counter.
 * Call counterBlocks when allocating particular weapons or selecting losses. */
export function counterProfile(s:Game, u:Unit):CombatProfile {
  if (!s.registers.oa?.[u.id]) return s.registers.combat.profiles[u.id]
  const p = aggregate(counterBlocks(s,u))
  const guns = s.registers.forces.guns[u.id]
  if (guns && models.has(guns.model)) {
    const augmented = gunRatings(guns.model)
    // For availability checks a mixed battery can project either capability.
    // Actual attacks and losses use each participating model separately.
    if (guns.secondModel) {
      const other = gunRatings(guns.secondModel)
      augmented.antiArmor = Math.max(augmented.antiArmor, other.antiArmor)
      augmented.protection = Math.max(augmented.protection, other.protection)
    }
    Object.assign(p,{augmented})
  }
  return p
}
function breakdown(oa:OACounter, part:CounterBlock):Breakdown | undefined {
  if (part.bar===null) return
  const origin = models.get(part.model)?.nation ?? oa.nation
  return {
    kind:part.type==='tank' ? 'tank' : part.type==='recce' ? (oa.vehicle==='truck' ? 'truck':'recce') : 'gun',
    model:part.model, origin:origin==='cw' ? 'cw' : origin==='it' ? 'italian':'german',
    bar:part.bar,
  }
}

function allowance(r:Characteristic, list:CounterBlock[]) {
  // * (or the German reprint dagger) makes the HQ allowance independent
  // of its guns or tank. Mixed organic systems otherwise take the slowest.
  return !list.length || /[*†]/.test(String(r.cpa)) ? value(r.cpa) : Math.min(...list.map(b=>b.cpa))
}
function refresh(s:Game, u:Unit) {
  const data=s.registers.oa?.[u.id]
  if (!data) return
  const oa=oaCounter(u.id), list=counterBlocks(s,u)
  if (data.code) u.maxToe=Math.max(u.toe,printedMaximum(s,oa,chart(oa.nation,data.code),data.holdings))
  s.registers.combat.profiles[u.id]=counterProfile(s,u)
  const movement=s.registers.movement.profiles[u.id]
  if (movement) movement.flak=list.length>0 && list.every(p=>p.flak)
  const b=s.registers.breakdown.profiles
  const primary=list.find(part=>part.bar!==null)
  if (primary) b[u.id]=breakdown(oa,primary)!
  else delete b[u.id]
  if (data.code && !s.registers.transport.mounts[u.id]) {
    const row=chart(oa.nation,data.code)
    if (u.kind==='hq') {
      // §3.34. With all organic guns gone, the HQ can still move. §19.85
      // overrides its normal allowance while an auxiliary battery remains.
      const auxiliary=s.registers.forces.guns[u.id]
      if (auxiliary) auxiliary.baseCpa=allowance(row,list)
      else u.cpa=allowance(row,list)
    } else if (list.length && (u.kind==='gun' || u.kind==='armor' || u.kind==='recce')) {
      u.cpa=allowance(row,list)
      u.motorized=motorized(oa,u.kind,u.cpa)
    }
    u.fuelRate=mean(list,'fuelRate')
  }
}
/** Run once after an order or automatic resolution. The common path does no
 * allocations. Rules such as mine losses change only the counter's strength,
 * so reconcile them before the next route or supply calculation. */
export function reconcileCounters(s:Game) {
  const data=s.registers.oa
  if (!data) return
  for (const id in data) {
    const rec=data[id], u=s.units[id]
    if (!u || !rec.code) continue
    let count=0
    for (const lot of rec.holdings) count+=lot.points
    if (count===u.toe) continue
    record(rec,contents(rec,u.toe),rec.holdings[0]?.weapon)
    refresh(s,u)
  }
}
/** Identify which points were removed by a just-applied lose(u, points).
 * Generic losses need no callback. This does not spend the same TOE twice. */
export function removeCounterPoints(s:Game, u:Unit, model:string, points:number) {
  const rec=s.registers.oa?.[u.id]
  if (!rec?.code) return
  check(Number.isSafeInteger(points) && points>0 && u.toe+points<=u.maxToe,'Invalid O/A loss')
  const before=contents(rec,u.toe+points)
  const part=before.find(l=>l.weapon===model)
  check(part && part.points>=points,'Insufficient '+model+' to lose in '+u.id)
  part.points-=points
  record(rec,before.filter(p=>p.points>0),model)
  refresh(s,u)
}

// Scenario strength exceptions, indexed independently of the placement
// algorithm. The values below are point quantities, not battalion counts.
function loadout(nation:Nation, systems:Record<string,number>):TOE[] {
  return Object.entries(systems).map(([weapon,points])=>({weapon:resolve(nation,weapon),points}))
}
type ScenarioStrengths = Map<string,TOE[]>
const desertFox:ScenarioStrengths=new Map(), crusader:ScenarioStrengths=new Map(), alamein:ScenarioStrengths=new Map()
function set(book:ScenarioStrengths,nation:Nation,ids:string,systems:Record<string,number>) {
  const holdings=loadout(nation,systems)
  for (const name of ids.split(' ')) {
    const id='unit:'+nation+':'+name
    check(counters.has(id) && !book.has(id),'Invalid scenario O/A override '+id)
    book.set(id,holdings)
  }
}
// §§61.31–2, 61.41, R-103.
set(desertFox,'cw','3-hus',{'Mark VI Light':3})
set(desertFox,'cw','5-rtr',{A9:1,A13:4})
set(desertFox,'cw','6-rtr',{'weapon:it:m-13-40':5})
set(desertFox,'it','42nd-artillery-regt',{'75/27 Gun':1})
// §§62.31–2 and 62.41–2. Printed overstrength on 7 Hus and II/8 is intentional.
set(crusader,'cw','1-rtr',{'Mark VI Light':4})
set(crusader,'cw','4-rtr',{Matilda:10})
set(crusader,'cw','7-rtr',{Matilda:4})
set(crusader,'cw','8-rtr',{Valentine:10})
set(crusader,'cw','42-rtr',{Matilda:3})
set(crusader,'cw','8-hus 3-rtr 5-rtr',{Stuart:10})
set(crusader,'cw','7-hus',{'Crusader I':4,A13:3,A10:4})
set(crusader,'cw','6-rtr',{'Crusader I':10})
set(crusader,'cw','2-hus 4-cly',{'Crusader I':9,A10:1})
set(crusader,'de','i-8-pz-bn',{PzII:4,PzIIIE:2,PzIIIH:5,PzIVD:2})
set(crusader,'de','ii-8-pz-bn',{PzII:4,PzIIIE:3,PzIIIH:5,PzIVE:4})
set(crusader,'de','i-5-pz-bn',{PzII:3,PzIIIH:7,PzIVD:1})
set(crusader,'de','ii-5-pz-bn',{PzII:3,PzIIIH:6,PzIVE:2})
set(crusader,'de','33-arty-regt',{'15cm Med Inf Gun':6})
set(crusader,'it','viim-tank-bn viiim-tank-bn ixm-tank-bn liim-tank-bn',{'M13/40':6})
set(crusader,'it','iiim-tank-bn',{'M13/40':5})
set(crusader,'it','il-tank-bn iil-tank-bn',{CV33:5})
// §§63.31–2.
set(alamein,'cw','2-nz-cv',{recce:5,Stuart:6})
set(alamein,'cw','3-rha',{'25-pounder':6})
set(alamein,'cw','40-rtr',{Valentine:8})
set(alamein,'cw','46-rtr 8-rtr',{Valentine:10})
set(alamein,'cw','50-rtr',{Valentine:9})
set(alamein,'cw','3-hus',{Grant:2,Sherman:2,'Crusader I':3})
set(alamein,'cw','rwiyeo',{Grant:3,Sherman:2,'Crusader I':3})
set(alamein,'cw','wkyeo',{Grant:3,Sherman:3,'Crusader Mk II':3})
set(alamein,'cw','9-auscav',{'Crusader Mk II':3,Stuart:1,recce:6})
set(alamein,'cw','sctsgry',{Stuart:4,Grant:3})
set(alamein,'cw','8-hus',{Stuart:9})
set(alamein,'cw','1-rtr',{Stuart:4,Grant:5})
set(alamein,'cw','5-rtr',{'Crusader Mk II':4,Grant:5})
set(alamein,'cw','4-cly',{'Crusader Mk II':6,Grant:2})
set(alamein,'cw','2-bays',{Sherman:7,'Crusader Mk II':3})
set(alamein,'cw','9-lancr',{Sherman:6,'Crusader Mk II':4})
set(alamein,'cw','10-hus',{Sherman:5,'Crusader Mk II':5})
set(alamein,'cw','7-mtr-hq',{'Churchill II':1})
set(alamein,'cw','3-rtr',{'weapon:cw:crusader-mk-iii':3,Sherman:2,Grant:3})
set(alamein,'cw','nottyeo stffyeo',{'weapon:cw:crusader-mk-iii':3,Sherman:2,Grant:4})
set(alamein,'cw','41-rtr 45-rtr',{'weapon:cw:crusader-mk-iii':3,Sherman:6})
set(alamein,'cw','47-rtr',{'weapon:cw:crusader-mk-iii':3,Sherman:7})
set(alamein,'cw','42-rtr 44-rtr',{Scorpion:10})
// §§63.41–2 and 63.48.
set(alamein,'de','i-5-pz-bn',{PzII:2,PzIIIE:1,PzIIIH:4,'weapon:de:pz-iii-j-special':4})
set(alamein,'de','ii-5-pz-bn',{PzII:2,PzIIIE:2,PzIIIH:4,'weapon:de:pz-iii-j-special':4,PzIVE:1})
set(alamein,'de','i-8-pz-bn',{PzII:1,PzIIIH:4,'weapon:de:pz-iii-j-special':5,'weapon:de:pz-iv-f2-special':3})
set(alamein,'de','ii-8-pz-bn',{PzII:1,PzIIIE:1,PzIIIH:3,'weapon:de:pz-iii-j-special':5,PzIVE:1,'weapon:de:pz-iv-f2-special':3})
set(alamein,'it','liim-tank-bn viiim-tank-bn',{'M13/40':6})
set(alamein,'it','il-tank-bn',{'L6/40':6})
set(alamein,'it','iil-tank-bn',{'L6/40':4})
set(alamein,'it','132nd-artillery-regt',{'105/28 Gun':3,'weapon:it:heavy-90-53':2})
set(alamein,'it','v-articelere-bn vi-articelere-bn dliv-articelere-bn dlvi-articelere-bn',{'75/18 SP Gun':4})
set(alamein,'de','605-sp-pzjg-bn',{'weapon:de:marder-iii-sp':6})
set(alamein,'de','33-pzjg-bn 39-pzjg-bn',{'5cm':5,'weapon:de:7-62cm-pak-r':3})
set(alamein,'de','190-pzjg-bn',{'weapon:de:7-62cm-pak-r':4})
set(alamein,'de','iii-220-arty-bn iv-220-arty-bn',{'15cm Gun':3,'15cm Med Field Howitzer':3})
set(alamein,'de','149-coastal-arty-bn',{'15cm Med Inf Gun':3})
set(alamein,'de','526-coastal-arty-bn',{'17cm Gun':3})
set(alamein,'de','533-coastal-arty-bn',{'21cm Howitzer':3})

function motorcycle(oa:OACounter) {
  return oa.nation==='it' && ['n','aaa'].includes(oa.code!) || oa.id==='unit:de:15-krad-bn'
}
function roles(oa:OACounter, r:Characteristic, u:Unit):ForceProfile['specialty'] {
  if (oa.id==='unit:cw:a') return 'layforce'
  if (oa.id==='unit:cw:sas') return 'sas'
  if (motorcycle(oa)) return 'motorcycle'
  if (u.kind==='recce') {
    if (oa.vehicle==='armoured-car') return 'armoredCar'
    if (oa.vehicle==='none') return 'camel'
    if (oa.vehicle==='truck') return 'unarmoredRecce'
  }
  if (oa.infantry_type==='machine-gun') return 'machineGun'
  if (oa.infantry_type==='heavy-weapons') return 'heavyWeapons'
  if (u.kind==='infantry' && oa.formation==='it:185-folgore-div') return 'paratroop'
  if (u.kind==='infantry' && /bersaglieri/i.test(oa.name)) return 'bersaglieri'
  if (r.unit_type.includes('Anti-tank')) return 'antiTank'
  if (r.unit_type.includes('Anti-air')) return 'antiAir'
  if (oa.id==='unit:it:185th-artiglieria-regt') return 'airborneGun'
  if (r.unit_type.startsWith('Construction')) return 'construction'
  return 'standard'
}

interface OrgRow {
  nation:Nation, parent:string, turns?:{from:number,to:number|null}, sp:number,
  components:{unit?:string,any_of?:string[],count:number,counts_for_shell:boolean}[]
}
const orgRows:OrgRow[]=table('formation-organisation').rows
// §9.11, counter sheets 1, 2, 4 and 7. The printed SP prevails over the
// organization-chart value for these individual counters.
const printedSP:Record<string,number>={
  'unit:it:136th-giovani-fascisti-div-hq':3,
  'unit:it:21st-artillery-bn':0,
  'unit:it:giariabub-oasis-artillery-bty':0,
  'unit:de:30-flak-bty':0,
  'unit:de:114-flak-bn':0,
  'unit:cw:selby-force-the-matruh-garrison':3,
}
function shape(oa:OACounter, r:Characteristic, turn:number) {
  const org=orgRows.find(x=>x.nation===oa.nation && x.parent===oa.organisation &&
    (!x.turns || x.turns.from<=turn && (x.turns.to===null || x.turns.to>=turn)))
  const slots:Record<string,number>={}
  let required=0
  for (const component of org?.components ?? []) {
    if (component.counts_for_shell) required+=component.count
    for (const name of component.any_of ?? [component.unit!]) slots[name]=(slots[name]??0)+component.count
  }
  if (oa.attachment_parent?.includes('artillery-brigade-hq')) {
    // Non-divisional artillery notes a–b and the printed battalion lists.
    slots['artillery-unit']=oa.id==='unit:de:arko-104-hq' ? 5 : oa.id==='unit:de:220-arty-regt-hq' ? 4 : 3
  }
  const level:NonNullable<ForceProfile['level']> = printedSP[oa.id]===0 ? 'company' :
    oa.echelon==='battle-group' ? 'group' :
    oa.echelon==='corps' ? 'division' : oa.echelon ??
    (r.equivalent==='by-unit' ? oa.equivalent! : r.equivalent==='hq' ? 'brigade':r.equivalent)
  check(level,'Missing §9.2 size for '+oa.id)
  const sp=printedSP[oa.id] ?? org?.sp ?? (oa.echelon==='corps' ? 0 : level==='division' ? 5 :
    level==='brigade' || level==='group' ? 2:level==='battalion' ? 1:0)
  return {level,sp,slots,required}
}
function eng(oa:OACounter, r:Characteristic, holdings:TOE[]):Engineer | undefined {
  if (holdings.some(l=>l.weapon==='weapon:cw:scorpion')) return 'scorpion'
  if (oa.id==='unit:cw:1-sarc') return 'saRoad'
  if (r.unit_type.startsWith('Construction')) return 'nzRail'
  if (oa.id==='unit:cw:2-1-ausp') return 'battalion'
  if (r.unit_type.startsWith('Engineer')) return oa.equivalent ?? 'battalion'
  if (oa.id==='unit:cw:9-aus') return // counter addendum §8B
  if (oa.name.includes('^E') || oa.id==='unit:cw:7th-armored-div-hq' ||
    oa.notes?.some(note=>note.includes('superscript E')) ||
    oa.nation==='cw' && oa.organisation==='infantry-division') return 'hq'
}
const lateStart=(s:Game)=>s.phase==='setup' && (s.scenario==='last-chance' || s.scenario==='long-retreat')
const foxStart=(s:Game)=>s.phase==='setup' && (s.scenario==='tobruk' || s.scenario==='fox')

function forceInfo(s:Game,oa:OACounter,r:Characteristic,u:Unit,basic:number,holdings:TOE[]):ForceProfile {
  const {level,slots,required}=shape(oa,r,s.turn)
  const isCW=oa.nation==='cw', specialty=roles(oa,r,u)
  const parent=oa.parent && counters.get(oa.parent)
  const recceEligible=u.kind==='recce' && value(r.anti_armour)===0 &&
    (oa.vehicle==='armoured-car' || oa.vehicle==='armoured-recce') &&
    !(isCW && (oa.parent==='unit:cw:18-aus' || (parent && parent.organisation==='infantry-division')))
  const cwAT=isCW && u.kind==='infantry' && level==='battalion' && value(r.cpa)===10 &&
    value(r.close_assault_defence)===2 && [1,2].includes(value(r.close_assault_offence))
  const axisAT=!isCW && u.kind==='hq' && (level==='group' || level==='brigade' &&
    (oa.nation==='it' ? ['infantry-regiment','bersaglieri-regiment'].includes(oa.organisation ?? '') :
      ['b','e'].includes(r.id_code) && !oa.attachment_parent?.includes('artillery-brigade-hq')))
  const table = oa.id==='unit:cw:selby-force-the-matruh-garrison' ? (s.turn<=12 ? 'matruh':'selby') :
    oa.organisation==='tank-group' ? 'tankGroup' : oa.attachment_parent?.includes('artillery-brigade-hq') ? 'artilleryHQ':null
  const fills = oa.id==='unit:cw:9-auscav' && u.kind==='armor' ? ['tank-battalion'] :
    oa.id==='unit:cw:1-cih' && u.kind==='infantry' ? ['infantry-battalion','unit'] :
    oa.id==='unit:cw:3-rha' && r.id_code==='x' ? ['artillery-unit','unit'] :
    oa.id==='unit:de:362-arty-bty' ? [] : [...oa.fills]
  const seventhArmored = foxStart(s) ?
    oa.formation==='cw:7-armd-div' && oa.id!=='unit:cw:6-rtr' || oa.id==='unit:cw:4-rtr' :
    oa.formation==='cw:7-armd-div'
  return {
    unit:u.id,level,specialty,slots,oversized:false,seventhArmored,recceEligible,
    veteran:u.morale>=basic, ...(isCW ? {basic}:{}),
    armor:u.kind==='recce' && (oa.vehicle==='armoured-car' || oa.vehicle==='armoured-recce') ||
      holdings.some(l=>models.get(l.weapon)?.class==='tank') ||
      Boolean(oa.attachment_parent?.some(n=>n.startsWith('armour-division') || n.startsWith('tank-brigade'))),
    infantryEligible:isCW && u.kind==='infantry' && ['n','p','r','s'].includes(r.id_code),
    atLimit:cwAT ? (String(r.cpa).includes('+') ? 2:1) : axisAT ? 6:0,
    absentParent:oa.formation==='it:assigned-units-without-a-parent-formation',
    ...(table ? {table}:{}), ...(required ? {required}:{}),
    ...(oa.organisation ? {organisation:oa.organisation}:{}),
    fills, fillsPart:[...oa.fills_part ?? []], ...(fills.length ? {slot:fills[0]}:{}),
    ...(oa.formation.includes('garrison') ? {garrison:u.hex}:{}),
  }
}

function intrinsic(oa:OACounter,r:Characteristic,kind:UnitKind):TOE[] {
  const source = oa.replaces && !oa.toe.length && !oa.toe_mark ? oaCounter(oa.replaces):oa
  const lots=source.toe.map(t=>({weapon:resolve(oa.nation,t.weapon),points:t.points}))
  if (source.toe_mark) {
    const mark=source.toe_mark, m=/^[UO]@(\d+)$/.exec(mark)
    check(mark==='N' || m,'Unknown O/A mark '+mark)
    const points=mark==='N' ? maximum(r) : Number(m![1])
    // The only N plus a separate weapon line is the German parachute
    // battalions, whose one light infantry gun is additional to their men.
    const weapon=kind==='recce' && oa.vehicle==='armoured-car' ? 'armoured-car' :
      oa.nation==='it' && r.id_code==='g' ? 'weapon:it:65-17-gun':kind
    if (points) lots.unshift({weapon,points})
  }
  return compact(lots)
}
const atHQ = new Set([
  'unit:it:35th-fanteria-regt-hq','unit:it:36th-fanteria-regt-hq',
  'unit:it:27th-infantry-regt-hq','unit:it:28th-infantry-regt-hq',
  'unit:de:125-pzgren-regt-hq','unit:de:382-pzgren-regt-hq',
])
function startingEquipment(s:Game,oa:OACounter,r:Characteristic,kind:UnitKind):TOE[] {
  const id=oa.id
  const special=foxStart(s) ? desertFox : s.phase==='setup' && s.scenario==='crusader' ? crusader :
    lateStart(s) ? alamein : undefined
  if (special?.has(id)) return special.get(id)!.map(b=>({...b}))
  if (s.turn>=99 && (id==='unit:cw:42-rtr' || id==='unit:cw:44-rtr')) return loadout('cw',{Scorpion:10})
  const lots=intrinsic(oa,r,kind)
  if (special===desertFox) {
    if (id==='unit:it:60th-machinegun-bn') return resized(lots,1)
    if (kind==='armor' && oa.formation==='cw:7-armd-div') return resized(lots,maximum(r))
  }
  if (special===crusader) {
    if (id==='unit:cw:1-cih') return resized(lots,3)
    if (id==='unit:cw:2-15-aus') return resized(lots,4)
  }
  if (special!==alamein) return lots
  if (id==='unit:cw:11-hus') return resized(lots,8)
  if (id==='unit:cw:2-deryeo') return resized(lots,6)
  if (id==='unit:cw:4-sa' || id==='unit:cw:6-sa') return resized(lots,7)
  for (const part of lots) {
    if (kind==='infantry' && oa.nation!=='cw' && part.weapon==='infantry')
      part.points=Math.ceil(2*maximum(r)/3)
    if (oa.nation==='it' && oa.parent && oaCounter(oa.parent).echelon==='division' &&
      part.weapon==='weapon:it:75-18-gun-howitzer') part.weapon='weapon:it:75-27-gun'
    if (['unit:it:30th-artillery-regt','unit:it:26th-artillery-regt'].includes(id) &&
        part.weapon==='weapon:it:heavy-75-46-mod-34') {
      part.weapon='weapon:it:heavy-90-53'
      part.points=2
    }
    if (r.unit_type.startsWith('Artillery') &&
        ['weapon:cw:18-pounder-gun','weapon:cw:18-25-pounder-gun'].includes(part.weapon))
      part.weapon='weapon:cw:25-pounder-gun'
  }
  return compact(lots)
}

/** Resolve a grant of auxiliary guns, or a replacement weapon, without
 * pretending it is already on the strength of the battalion. */
export function weaponBlock(s:Game,u:Unit,model:string,points:number):CounterBlock {
  const row=oaCounter(u.id)
  const weapon=resolve(row.nation,model), w=models.get(weapon)
  check(w && Number.isSafeInteger(points) && points>0,'Missing weapon or invalid strength')
  const b=asBlock(s.turn,row,chart(row.nation,s.registers.oa?.[u.id]?.code ?? row.code!),{weapon,points})
  if (w.class==='anti-tank') {
    b.fuelRate=w.fuel_rate
    b.cpa=u.kind==='infantry' ? u.cpa : value(w.cpa)
  }
  return b
}

/** Record a specific reinforcement just absorbed by the counter. The caller
 * has checked replacement eligibility and has already increased u.toe. */
export function addEquipment(s:Game,u:Unit,model:string,points:number) {
  const rec=s.registers.oa?.[u.id]
  if (!rec?.code) return
  check(Number.isSafeInteger(points) && points>0 && u.toe>=points,
    'Invalid O/A absorption')
  const oa=oaCounter(u.id)
  const weapon=resolve(oa.nation,model)
  const previous=contents(rec,u.toe-points)
  const list=compact([...previous,{weapon,points}]), row=chart(oa.nation,rec.code)
  const cap=printedMaximum(s,oa,row,list)
  check(u.toe<=cap && u.toe<=componentMaximum(row,previous,weapon),'§19.61 Exceeds authorized TOE')
  u.maxToe=cap
  record(rec,list)
  refresh(s,u)
}
/** §17.34. The 4th Indian O/A sheet, note c, changes the Central India
 * Horse's equipment on training. It does not grant replacement personnel. */
export function completeCounterTraining(s:Game,u:Unit) {
  const rec=s.registers.oa?.[u.id], p=s.registers.forces.profiles[u.id]
  if (!rec || p?.basic===undefined || u.morale<p.basic) return
  p.veteran=true
  if (u.id!=='unit:cw:1-cih' || u.kind!=='infantry') return
  for (const carrier of attachedTrucks(s,u)) {
    if (s.registers.transport.trucks[carrier.id].duty!=='infantry') continue
    if (u.cohesion<=-5) configure(s,carrier,'cargo',u.id) // §8.97 still attached
    else configure(s,carrier,'convoy',null)
  }
  delete s.registers.transport.mounts[u.id]
  const oa=oaCounter(u.id), row=chart(oa.nation,'kk')
  rec.code=row.id_code
  record(rec,u.toe ? [{weapon:'recce',points:u.toe}] : [],'recce')
  u.kind='recce'
  u.maxToe=maximum(row)
  s.registers.forces.profiles[u.id]={...forceInfo(s,oa,row,u,p.basic,rec.holdings),oversized:p.oversized}
  refresh(s,u)
}
function startingMorale(s:Game,oa:OACounter,override:CounterOverride) {
  const basic=oa.morale ?? oa.basic_morale ?? 0
  const lower=oa.id==='unit:cw:20-aus' || oa.parent==='unit:cw:20-aus' ? 0 : oa.basic_morale_alt
  const initialIndia=oa.formation==='cw:4-indian-div' && s.phase==='setup' && s.turn===1
  const trained=override.veteran ?? (override.status!=='in-training' && !initialIndia &&
    (s.phase==='setup' || override.returning))
  return {basic,morale:override.morale ?? (trained ? basic : lower ?? basic)}
}
function mobility(oa:OACounter,kind:UnitKind,cpa:number) {
  if (oa.nation==='it' && (oa.code==='yy' || oa.code==='zz')) return 'camel'
  if (motorcycle(oa)) return 'motorcycle'
  if (kind==='recce' && oa.vehicle==='truck') return 'unarmored'
  return 'standard'
}
function motorized(oa:OACounter,kind:UnitKind,cpa:number) {
  if (oa.id==='unit:cw:a' || oa.id==='unit:cw:sas' || mobility(oa,kind,cpa)==='camel') return false
  return cpa>10 || kind==='armor'
}

function upgradeEquipment(s:Game,oa:OACounter,r:Characteristic,holdings:TOE[]) {
  if (!lateStart(s) || oa.nation!=='cw' || !r.unit_type.includes('Anti-tank')) return
  // §63.31C. Give each successive seat in ceil(.4*n) to the next eligible
  // 2-pounder unit in deterministic deployment order. Never exceed the cap.
  const anti=Object.values(s.registers.forces.profiles).filter(p=>p.specialty==='antiTank' &&
    s.units[p.unit].side==='cw')
  const changed=anti.filter(p=>oaCounter(p.unit).toe.some(t=>t.weapon.startsWith('2-pounder')) &&
    s.registers.oa?.[p.unit]?.holdings.some(t=>t.weapon==='weapon:cw:6-pounder')).length
  if (changed<Math.ceil((anti.length+1)*.4))
    for (const p of holdings) if (p.weapon==='weapon:cw:2-pounder') p.weapon='weapon:cw:6-pounder'
}

function setupGuns(s:Game,u:Unit,p:ForceProfile) {
  if (!lateStart(s) || !p.atLimit || u.side==='axis' && !atHQ.has(u.id)) return
  const model=u.side==='cw' ? 'weapon:cw:6-pounder' :
    u.italian ? 'weapon:it:47-32-mod-37':'weapon:de:2-8cm-s-pz-b-41-or-28-20-pak'
  s.registers.forces.guns[u.id]={model,quantity:u.side==='cw' ? p.atLimit : 4,baseCpa:u.cpa}
  if (u.kind==='hq') u.cpa=value(models.get(model)!.cpa)
}
function printedMaximum(s:Game,oa:OACounter,r:Characteristic,holdings:TOE[]) {
  let cap=maximum(r)
  if (r.nation==='cw' && r.id_code==='g' && holdings.length &&
    holdings.every(p=>models.get(p.weapon)?.marks==='*')) cap=9
  if (r.nation==='de' && r.id_code==='h') cap++ // N infantry + 1 gun
  if (r.nation==='it' && r.id_code==='pp')
    cap+=holdings.filter(p=>models.get(p.weapon)?.class!=='anti-air').reduce((sum,p)=>sum+p.points,0)
  if (s.scenario==='last-chance' || s.scenario==='long-retreat') {
    if (oa.id==='unit:cw:8-hus') cap=10
    if (['unit:cw:4-sa','unit:cw:6-sa'].includes(oa.id)) cap=8
  }
  return cap
}
function componentMaximum(row:Characteristic, previous:TOE[], weapon:string) {
  if (row.nation!=='it' || row.id_code!=='kk') return Infinity
  // Italian regiments have nine gun and three anti-air places. An empty
  // anti-air place is never a spare place for a tenth artillery point.
  const aa=models.get(weapon)?.class==='anti-air'
  const other=previous.filter(p=>(models.get(p.weapon)?.class==='anti-air')!==aa)
  return total(other)+(aa ? 3:9)
}
/** §4.46 permits starting above the chart maximum. §19.61 precludes
 * rebuilding to that strength. The prospective model can also change the
 * all-American tank limit from nine to ten, or vice versa. */
export function replacementMaximum(s:Game,u:Unit,model:string):number {
  const rec=s.registers.oa?.[u.id]
  if (!rec?.code) return u.maxToe
  const oa=oaCounter(u.id), r=chart(oa.nation,rec.code), weapon=resolve(oa.nation,model)
  const previous=contents(rec,u.toe)
  const cap=printedMaximum(s,oa,r,[...previous,{weapon,points:1}])
  return Math.max(u.toe,Math.min(cap,componentMaximum(r,previous,weapon)))
}
function raider(s:Game,oa:OACounter,side:Side,at:string) {
  const u=makeUnit(side,{id:oa.id,kind:'raider',hex:at,toe:1,stacking:0,cpa:oa.raider!.cpa,
    motorized:true,fuelRate:0})
  const setup=s.phase==='setup'
  s.registers.recon.raiders[u.id]={hidden:false,water:setup,supplied:setup,raids:[],reaction:false,replaceAt:0}
  s.registers.movement.profiles[u.id]={mobility:'standard',flak:false}
  editUnits(s)[u.id]=u
  return u
}

/** Engine-internal construction only. Callers supply the authoritative
 * location, arrival exceptions and deployment order, never combat ratings.
 * Parent assignment and physical attachment are separate deployment steps. */
export function addCounter(s:Game,key:string,at:string,override:CounterOverride={}):Unit {
  const oa=oaCounter(key), old=s.units[key]
  check(counterAvailable(s,key),'Unavailable land counter '+key+' (§32.8 or separate register)')
  check(!old || override.returning && (old.status==='withdrawn' || oa.raider && old.status==='eliminated'),
    'O/A counter already registered '+key)
  const side:Side=oa.nation==='cw' ? 'cw':'axis'
  if (oa.raider) return raider(s,oa,side,at)
  const {basic,morale}=startingMorale(s,oa,override)
  const code=override.id_code ?? (key==='unit:cw:1-cih' ? (morale<basic ? 'l':'kk') :
    lateStart(s) && key==='unit:cw:9-auscav' ? 'g' :
    lateStart(s) && key==='unit:cw:3-rha' ? 'x':oa.code!)
  const r=chart(oa.nation,code), kind=classify(r)
  const normal=startingEquipment(s,oa,r,kind)
  const maxToe=Math.max(printedMaximum(s,oa,r,normal),total(normal))
  let holdings=Array.isArray(override.toe) ? compact(override.toe.map(p=>({
    weapon:resolve(oa.nation,p.weapon),points:p.points,
  }))) : normal
  const requested=typeof override.toe==='number' ? override.toe : Array.isArray(override.toe) ?
    total(holdings) : override.returning ? maxToe : total(normal)
  check(Number.isSafeInteger(requested) && requested>=0 && requested<=maxToe,
    'Unauthorized O/A strength for '+key)
  if (requested!==total(holdings)) holdings=resized(holdings,requested)
  upgradeEquipment(s,oa,r,holdings)
  holdings=compact(holdings.filter(t=>retained(s,oa.nation,code,t.weapon)))
  const list=holdings.map(l=>asBlock(s.turn,oa,r,l))
  const cpa=allowance(r,list)
  const {sp}=shape(oa,r,s.turn), toe=total(holdings)
  // makeUnit validates ordinary counters, for which player-declared TOE must
  // be positive. O/A sheets also include bare HQs and training frames (§3.5).
  const u=makeUnit(side,{
    id:key,kind,hex:at,italian:oa.nation==='it',morale,cohesion:override.cohesion ?? 0,
    toe:Math.max(1,toe),maxToe:Math.max(1,maxToe),stacking:sp,cpa,
    fuelRate:mean(list,'fuelRate'),motorized:motorized(oa,kind,cpa),
  })
  u.toe=toe
  u.maxToe=maxToe
  const profile=forceInfo(s,oa,r,u,basic,holdings)
  const f=s.registers.forces
  const equipment=s.registers.oa ??= {}
  equipment[key]={code,holdings}
  if (!toe && normal.length) equipment[key].emptyModel=normal[0].weapon
  editUnits(s)[key]=u
  f.profiles[key]=profile
  if (old) {
    for (const record of [f.guns,f.held,f.training,f.assigned,editAttachments(f)]) delete record[key]
    f.upgraded=f.upgraded.filter(id=>id!==key)
  }
  if (profile.recceEligible && (lateStart(s) && (side==='axis' || oa.vehicle==='armoured-car') ||
    override.returning && s.turn>=39) || profile.infantryEligible && override.returning && s.turn>=87)
    f.upgraded.push(key)
  setupGuns(s,u,profile)
  const engineer=eng(oa,r,holdings)
  if (engineer) s.registers.engineering.profiles[key]=engineer
  else delete s.registers.engineering.profiles[key]
  s.registers.movement.profiles[key]={
    mobility:mobility(oa,kind,cpa),flak:list.length>0 && list.every(p=>p.flak),
    ...(profile.garrison ? {garrison:profile.garrison}:{}),
  }
  refresh(s,u)
  return u
}
