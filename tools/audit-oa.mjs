// Independent roster and rating regression audit. Run with node tools/audit-oa.mjs.
// The fixture contains a second visual transcription. See docs/audit/oa.md.
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { createGame } from '../src/engine.ts'
import { addCounter, counterAvailable, oaCounters } from '../src/setup/oa.ts'
import { table } from '../src/setup/scenario.ts'

const text = file => readFileSync(new URL(file, import.meta.url), 'utf8')
const read = file => JSON.parse(text('../data/' + file + '.json'))
const checks = new Map()
const failures = []
function check(group, id, actual, expected) {
  checks.set(group, (checks.get(group) ?? 0) + 1)
  if (!isDeepStrictEqual(actual, expected)) failures.push({group, id, actual, expected})
}

const sheets = new Map()
const ratings = {unit:new Map(), weapon:new Map()}
let sheet, chart
for (const line of text('./audit-oa.txt').split(/\r?\n/)) {
  if (!line || line.startsWith('//')) continue
  const [first, ...rest] = line.split(/\s+/)
  if (first === '#') {
    sheet = {morale:rest[1], rows:[]}
    sheets.set(rest[0],sheet)
  } else if (first === '%') chart = ratings[rest[0]]
  else if (chart) chart.set(first,rest)
  else sheet.rows.push([first, ...rest])
}

// A dash is a blank cell. Zero, asterisk, parentheses and footnote marks
// remain distinct. Check both the CC0 input and what the engine loads.
const common = ['cpa','anti_air','barrage','anti_armour','vulnerability',
  'armour_protection','close_assault_offence','close_assault_defence']
const cell = v => v === null ? '-' : String(v).replaceAll(' ','')
for (const [kind, name, extra, count] of [
  ['unit','unit-characteristics',['max_toe'],124],
  ['weapon','weapon-systems',['fuel_rate','bar'],81],
]) {
  const columns = [...common,...extra]
  const key = r => kind === 'unit' ? r.nation + ':' + r.id_code : r.id.replace(/^weapon:/,'')
  check('fixture', kind, ratings[kind].size, count)
  for (const [version,data] of [['raw',read('tables/' + name)],['effective',table(name)]]) {
    check('rows', version + ' ' + name, data.rows.map(key).sort(), [...ratings[kind].keys()].sort())
    for (const row of data.rows) {
      const id = key(row)
      const expected = ratings[kind].get(id)
      if (!expected) continue
      columns.forEach((c,i) => {
        // September §4.49 adds 25 in the blank Marder CPA cell.
        const missing = version === 'raw' && id === 'de:marder-iii-sp' && c === 'cpa'
        check(version + ' ' + kind + ' cells', id + ' ' + c, cell(row[c]), missing ? '-' : expected[i])
      })
      if (kind === 'weapon') {
        const before = id.startsWith('de:pz-') ? {game_turn:31,bar:'1R'} :
          expected[3].endsWith('**') ? {game_turn:63,anti_armour:0} : undefined
        check('timed ratings', version + ' ' + id, row.before, before)
      }
    }
  }
}

const abbrev = s => s.toLowerCase().replace(/[^a-z0-9]/g,'') || '-'
const date = d => d === 'deployed' ? 'D' : d === null ? '-' : d.opstage + '/' + d.game_turn
const names = read('tables/weapon-systems').oa_names
function toe(nation,u) {
  const field = u.toe_mark ? [u.toe_mark.replace('@','')] : []
  for (const {points,weapon} of u.toe) {
    // RECAM's "vv" is a unit chart code for an armoured car.
    const id = nation === 'it' && weapon === 'vv' ? 'it:vv' : names[nation][weapon]?.replace(/^weapon:/,'')
    field.push(points + '*' + id)
  }
  return field.join('+') || '-'
}

// The September §4.44b(6) explanation reverses w and x. Counter section 2
// gives VIII/II an engineer symbol. Nine Italian tank rows have blank codes.
function resolvedCode(id,code,toe) {
  if (id === 'unit:de:362-arty-bty') return 'w'
  if (id === 'unit:it:viii-ii-engineer-bn') return 'bbb'
  if (code !== '-') return code
  if (toe.includes('it:cv-33')) return 'k'
  if (toe.includes('it:m-13-40') || toe.includes('it:m14-41')) return 'l'
  return null
}

const game = createGame({scenario:'campaign',mode:'full'})
const unitIds = new Set()
const attached = []
const missingMarks = new Set(['4-in-hq','70th-infantry-div-hq','2-nz-hq','6-aus-hq'].map(s => 'unit:cw:' + s))
// Blank equipment on three redesignations. For a fresh full-strength
// construction, carry the predecessor's printed load. Actual losses and
// in-play changes of designation are outside this probe.
const inherited = new Map([
  ['unit:cw:32-army-tank-bde-hq','1*cw:crusader-mk-i'],
  ['unit:de:21-pz-div-hq','1*de:pz-ii'],
  ['unit:de:ii-155-arty-bn','3*de:10-5cm-k18-medium-gun'],
])
// R-179. These sets describe this roster after the VIII/II correction.
// A future unit sharing one of these codes needs its own symbol checked.
const mg = {cw:['u','w'],it:['y','z','aa','bb','cc','hh'],de:['n','q']}
const heavy = {cw:[],it:['p','q','r','s','dd','ee','ff'],de:['h','p','t']}
for (const [nation, count] of [['cw',438],['it',436],['de',150]]) {
  const forms = read('oa/' + nation).formations
  check('fixture', nation + ' count', forms.reduce((n,f) => n + f.units.length,0),count)
  check('formations', nation, forms.map(f => nation + ':' + f.id).sort(),
    [...sheets.keys()].filter(id => id.startsWith(nation + ':')).sort())
  for (const f of forms) {
    const key = nation + ':' + f.id
    const expected = sheets.get(key)
    if (!expected) continue
    const morale = [f.basic_morale,f.basic_morale_alt].filter(v => v != null).join('/') || '-'
    check('basic morale',key,morale,expected.morale)
    check('rows',key,f.units.length,expected.rows.length)
    for (const a of f.attached ?? []) attached.push([a.unit,a.to])
    for (const [j,u] of f.units.entries()) {
      const {id} = u
      check('unit IDs',id,id.startsWith('unit:' + nation + ':') && !unitIds.has(id),true)
      unitIds.add(id)
      if (!expected.rows[j]) continue
      const [label,code,equipment,arrival,parent,sp,individual] = expected.rows[j]
      const eng = label.endsWith('!')
      const rawMark = u.name.includes('^E') || [u.notes,j === 0 && f.notes].flat().some(
        s => s && s.includes('superscript E'))
      check('raw E flags',id,rawMark,eng && !missingMarks.has(id))
      check('roster',id,[abbrev(u.abbreviation),u.id_code, toe(nation,u),date(u.arrives),u.parent,u.morale],
        [label.replace('!',''),code === '-' ? null : code,equipment,arrival,
          parent === '0' ? null : f.units[Number(parent)-1]?.id, individual === undefined ? undefined : Number(individual)])
      const entry = oaCounters.get(id)
      check('catalog',id,entry?.formation,key)
      if (!entry) continue
      const effective = resolvedCode(id,code,equipment)
      check('effective code',id,entry.code,effective)
      check('R-179 subtype',id,u.infantry_type,mg[nation].includes(effective) ? 'machine-gun' :
        heavy[nation].includes(effective) ? 'heavy-weapons' : undefined)
      check('effective date',id,date(entry.arrives),id === 'unit:cw:1-fr-mtr-marine' ? 'D' : arrival)
      // This is an isolated construction probe. It does not perform deployment,
      // adjudicate stacking of the pile or assert which units start at GT 1.
      check('land counter',id,counterAvailable(game,id),sp !== '-')
      if (sp === '-') continue
      const ground = addCounter(game,id,'C3922')
      check('base SP',id,ground.stacking,Number(sp))
      check('engineering HQ',id,game.registers.engineering.profiles[id] === 'hq',eng)
      if (u.raider) {
        check('raider profile',id,[ground.cpa,ground.toe],[50,1])
        continue
      }
      const initialCode = id === 'unit:cw:1-cih' ? 'l' : effective
      check('initial code',id,game.registers.oa[id].code,initialCode)
      // N takes the maximum on the unit chart. Ramcke units carry N men
      // and an additional light gun. Replacement counters may inherit TOE.
      const components = inherited.get(id) ?? equipment
      const max = ratings.unit.get(nation + ':' + initialCode).at(-1)
      const tokens = components === '-' ? [] : components.split('+')
      const strength = tokens.reduce((total,token) => total +
        (token === 'N' ? Number(max.match(/\d+/)?.[0] ?? 0) : Number(token.match(/\d+/)[0])),0)
      check('initial TOE',id,ground.toe,strength)
      const weapons = tokens.filter(s => s.includes('*'))
      if (nation === 'it' && initialCode === 'g' && components === 'N') weapons.push('1*it:65-17-gun')
      const holdings = game.registers.oa[id].holdings
      const actual = holdings.filter(h => h.weapon.startsWith('weapon:') ||
        id === 'unit:it:recam-hq' && h.weapon === 'armoured-car')
      check('initial weapons',id,actual.map(h => h.points + '*' +
        (h.weapon === 'armoured-car' ? 'it:vv' : h.weapon.slice('weapon:'.length))),weapons)
    }
  }
}
check('unit IDs','distinct',unitIds.size,1024)

// Attached rows appear again on the receiving sheet. Check the destination
// independently. A second counter would violate the sheet's assignment.
const attachmentList = [
  ['cw','13-dcl','18-in-hq'],
  ['it','il-tank-bn','ariete-132nd-div-hq'],['it','iil-tank-bn','ariete-132nd-div-hq'],
  ['it','ixl-tank-bn','2nd-libyan-infantry-hq'],['it','iim-tank-bn','maletti-div-hq'],
  ['it','9th-ccnn-legion-hq','17th-pavia-div-hq'],['it','59th-ccnn-bn','9th-ccnn-legion-hq'],
  ['it','60th-ccnn-bn','9th-ccnn-legion-hq'],['it','32nd-ccnn-bn','25th-bologna-div-hq'],
  ['it','7th-ccnn-legion-hq','55th-savona-div-hq'],['it','7th-ccnn-bn','7th-ccnn-legion-hq'],
  ['it','33rd-ccnn-bn','27-brescia-div-hq'],['it','56th-ccnn-bn','27-brescia-div-hq'],
  ['it','im-tank-bn','1st-ccnn-div-hq'],['it','lxiil-tank-bn','62nd-marmarica-div-hq'],
  ['it','lxiiil-tank-bn','63rd-cirene-div-hq'],
  ['de','707-schwinf-koy','164-le-div-hq'],['de','708-schwinf-koy','164-le-div-hq'],
].map(([n,a,b]) => ['unit:' + n + ':' + a,'unit:' + n + ':' + b])
check('attachments','all 18 pairs',attached.sort(),attachmentList.sort())
for (const [a,b] of attached) check('attachment IDs',a,unitIds.has(a) && unitIds.has(b),true)

const counter = k => oaCounters.get('unit:' + k)
for (const [target,source] of [
  ['cw:7-mtr-hq','cw:7-spt-hq'],['cw:32-army-tank-bde-hq','cw:3-armd-bde-hq'],
  ['de:21-pz-div-hq','de:5le-div-hq'],['de:ii-155-arty-bn','de:i-75-arty-bn'],
]) check('redesignations',target,counter(target).replaces,'unit:' + source)
for (const [id,printed] of [
  ['it:30th-gaf-s-di-c-hq','30GaF'],['it:5th-artiglieri-regt','V/31'],
  ['it:6th-artiglieri-regt','VI/31'],['it:7th-artiglieri-regt','VII/31'],
  ['cw:2-sa-plc','2 SA Plc'],
]) check('counter labels',id,counter(id).abbreviation,printed)
check('special','R-135 §31',counter('de:rommel').commander,{
  cpa:60,moves_as:'medium',combat_ratings:false,stack_morale_bonus:1,
  escort_cpa_bonus:5,recall_roll:12,initiative_while_recalled:3,
})
for (const id of ['cw:lrdg-1','cw:lrdg-2','de:dsa']) {
  const cw = id.startsWith('cw:')
  check('special','R-147 §27 ' + id,counter(id).raider,{
    kind:cw ? 'lrdg':'dsa',cpa:50,moves_as:'recce',combat_ratings:false,stacking_points:0,
    breaks_down:false,formed_from_vehicle:['armoured-car','armoured-recce'],max_in_play:cw ? 2:1,
  })
}
const ship = counter('it:the-san-giorgio').blockship
check('special','§30.17 San Giorgio',[ship.gun_rating,ship.aa_rating,ship.vulnerability,ship.hex],[2,6,null,'C4807'])

console.log('O/A audit',Object.fromEntries(checks))
if (failures.length) {
  console.error('Discrepancies:',failures.length)
  console.dir(failures,{depth:6,maxArrayLength:30})
  process.exitCode = 1
}
