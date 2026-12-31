// Independent regression checks for the transcribed CC0 data. Expected values
// are from the supplied book and chart images identified in docs/audit/tables.md.
// Run with node tools/audit-tables.mjs. No network or scan files are needed.
import { readFileSync, readdirSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { table } from '../src/setup/scenario.ts'
import { antiArmor, assault, barrage, moraleModifier } from '../src/charts.ts'
import { calendar, weatherResult, stormSections } from '../src/calendar.ts'
import { bombardment, flakResult, killThreshold, maneuverBonus, navalReconnaissance,
  reconnaissance, strafing } from '../src/rules/aircombat.ts'
import { distance } from '../src/world/map.ts'

const counts = new Map()
const errors = []
function check(name, key, actual, expected) {
  counts.set(name, (counts.get(name) ?? 0) + 1)
  if (!isDeepStrictEqual(actual, expected)) errors.push({name, key, actual, expected})
}
function rows(name, expected, select) {
  const data = table(name).rows
  if (data.length !== expected.length) check(name, 'row count', data.length, expected.length)
  expected.forEach((row, i) => check(name, 'row ' + (i + 1), data[i] && select(data[i], i), row))
}
const words = text => text.trim().split(/\s+/)
const numbers = text => words(text).map(Number)
const diePairs = Array.from({length: 36}, (_, i) => [1 + Math.floor(i / 6), 1 + i % 6])
const rolls = diePairs.map(([a,b]) => a * 10 + b)
const includes = (range, roll) => !!range && (range.from == null || range.from <= roll) &&
  (range.to == null || roll <= range.to)
const band = range => !range ? '-' : range.from === range.to ? String(range.from) :
  range.to == null ? range.from + '+' : range.from + '-' + range.to
const byId = (name, id) => table(name).rows.find(row => row.id === id)

// Air & Logistics insert, §8.37. CP, breakdown, barrage/AT/assault, limit, footnotes.
// E-031 moves note 4 to Major City and replaces the two printed track CP cells.
rows('terrain-effects', [
  ['clear', 2,2,4, 0,0,0, 6],
  ['gravel', 2,2,6, 0,0,0, 6],
  ['salt-marsh', 3,2,6, 0,0,1, 6, 2],
  ['heavy-vegetation', 3,3,3, 0,-1,-1, 6],
  ['rough', 3,4,8, -1,-1,-2, 6],
  ['mountain', 4,6,12, -2,-2,-3, 3],
  ['delta', 2,4,2, 0,0,0, 6],
  ['desert', 3,4,24, 0,0,0, 6, 3],
  ['major-city', 1,0.5,0.5, 'see-fortifications', 8, 4],
  ['swamp', 'road-or-railroad-only', 0,0,0, 6],
  ['village-bir-oasis', 'as-hex-terrain'],
  ['railroad', 'as-hex-terrain', 5],
  ['road', 1,0.5,0.5, 0,0,0, 5, 6,7],
  ['track', 'halves-hex-terrain','halves', 0,0,0, 5, 7,8],
  ['ridge', 2,4,2, 0,-2,-2],
  ['up-slope', 2,4,2, 0,-1,-2],
  ['down-slope', 1,2,2, 0,-1,1],
  ['up-escarpment', 6,'prohibited','none', 0,'prohibited',-3],
  ['down-escarpment', 4,8,6, 0,-2,1, 9],
  ['wadi', 1,4,8, 0,0,-1, 10],
  ['major-river', 8,'prohibited','none', 0,0,-6, 11],
  ['minor-river', 3,6,1, 0,0,-2],
  ['fortification-1', 'as-hex-terrain', -1,-1,-2, 12],
  ['fortification-2', 'as-hex-terrain', -2,-2,-3, 12],
  ['fortification-3', 'as-hex-terrain', -2,-2,-4, 12],
  ['friendly-minefield', 1,4,0, 0,-1,-1, 13],
  ['enemy-minefield', 4,'cpa',2, 0,0,0, 13],
], ({terrain,cp,breakdown,shifts,stacking,footnotes}) => [
  terrain, ...typeof cp === 'object' ? [cp.non_mot, cp.mot] : [cp],
  breakdown, ...typeof shifts === 'object' ? [shifts.barrage, shifts.anti_armour, shifts.close_assault] : [shifts],
  stacking, ...footnotes ?? [],
].filter(x => x !== undefined))

check('terrain-effects','§8.44',table('terrain-effects').footnotes['2'],
  '§8.44 Light trucks, recce and motorcycle infantry may cross off-road. Other vehicles require a road or track. No motorized or AFV assault into a salt marsh.')


// Common Charts pp. 1–3. A trailing '+' denotes terrain in addition to the listed CP.
rows('cp-costs', words(`
  1 1 2 1 0+ 0+ 1+ 4+ 2+ 4+ 4+ CPA+ 2 4 0 5 3 2 3 2 0 5 1 5 1/3 0 1 2 3/2 0 0 0 0 5 5/10+ 10
`), r => (r.cpa_fraction === 1 ? 'CPA' : r.cpa_fraction === 1/3 ? '1/3' :
  String(r.cost) + (r.alt_cost ? '/' + r.alt_cost : '')) + (r.plus === 'tec' ? '+' : ''))
rows('assault-size-shifts', [1,2,4,8,0,2,4,2], r => r.shift) // E-006
rows('patrol-survival', [['0-3',0,0],['4',0,1],['5',1,0],['6',1,1]], r => [band(r.die),r.killed,r.captured])
check('patrol-survival', 'all recce', table('patrol-survival').recce_only_modifier, -1)
check('initiative-ratings', 'CW', table('initiative-ratings').commonwealth.map(r => [band(r.turns),r.rating]),
  [['1-42',3],['43-90',4],['91-111',5]])
check('initiative-ratings', 'Axis', table('initiative-ratings').axis.map(r => r.rating), [6,3,1])
rows('stacking-point-values', [5,3,2,1,0], r => r.sp)
check('stacking-point-values','fractions',table('stacking-point-values').per_five_points,
  {'truck-convoy': 0.5, 'replacement-points': 1})
rows('prisoners-captured', [10,25,33,50,50,75], r => r.percent)
rows('sas-raid', [0,10,25,25,33,50], r => r.percent)
rows('patrol-reconnaissance', [[0,0,1],[0,1,1],[1,1,2],[1,2,3],[2,3,4],[3,4,'all']],
  r => [1,2,3].map(n => r.units_revealed[n]))
rows('objective-loss', [['1-4',0,0],['5',0,1],['6',1,0]], r => [band(r.die),r.killed,r.captured])

// Common Charts pp. 2–5. Cross-check each possible ordered dice reading
// against the independently implemented, compressed lookup functions.
const br = table('barrage-results'), aa = table('anti-armour-results')
const ca = table('close-assault-results'), morale = table('morale-modifier')
for (const [index,dice] of diePairs.entries()) {
  const roll = rolls[index], sum = dice[0] + dice[1]
  for (const target of ['infantry','armor','gun','truck']) {
    for (const {id,min} of br.columns) {
      const hits = br.rows.filter(r => r.class === target && r.column === id && includes(r.dice,roll))
      const {loss,pinned} = barrage(min,target,dice)
      const result = loss ? 'lose-' + loss : pinned ? 'pinned' : 'no-effect'
      check('barrage-results', [target,id,roll], hits.map(r => r.result), [result])
    }
  }
  for (const {id} of aa.columns) {
    const row = aa.rows[Math.floor(index/2)]
    check('anti-armour-results', [id,roll], row.damage[id] ?? 0, antiArmor(parseInt(id),dice,false))
  }
  for (const {id,overrun} of ca.columns) {
    const actual = assault(Number(id),dice,dice)
    const loss = side => {
      const values = Object.entries(ca.losses[side]).filter(([,ranges]) => includes(ranges[id],roll))
      if (side === 'defender' && id === '+2' && [34,35,36].includes(roll) && !values.length) return 5 // R-023
      return values.length === 1 ? Number(values[0][0]) : 'ambiguous'
    }
    const has = key => ca.sums[key][id]?.includes(sum) ?? false
    const retreat = [1,2,3].find(n => has('retreat_' + n)) ?? 0
    check('close-assault-results', [id,roll], {
      differential: Number(id), attacker: loss('attacker'), defender: loss('defender'),
      attackerCaptured: has('capture_attacker'), defenderCaptured: has('capture_defender'),
      engaged: !retreat && has('engaged'), retreat, overrun
    }, actual)
  }
  for (const {level,modifier} of morale.rows) {
    const values = Object.entries(modifier).filter(([,range]) => includes(range,roll))
      .map(([key]) => key === 'surrender' ? key : Number(key))
    if (level === -4 && roll === 56 && !values.length) values.push(-2) // R-024
    check('morale-modifier', [level,roll], values, [moraleModifier(level,dice)])
  }
}
check('close-assault-results', 'E-008', band(ca.losses.defender['10']['+4']), '34-45')
rows('training', [3,6,1,12,6], r => r.stages)
rows('replacement-training', [1,3,6,6,6], r => r.stages)
rows('well-poisoning', [[1,[1]],[5,[1,2,3]]], r => [r.cp,r.success_on])
rows('strafing', [
  '11-63 11-56 11-53 11-46 11-42 11-34 11-25 11-16 - -',
  '64-66 61-66 54-65 51-64 43-63 35-62 26-61 21-56 11-55 11-46',
  '- - 66 65-66 64-66 63-66 62-66 61-66 56-65 51-64',
  '- - - - - - - - 66 65-66',
], r => r.dice.map(band).join(' '))

// Common Charts pp. 6–8. E-024 and E-025 specify how to read the calendar.
rows('max-attachments', [2,3,2,2,1,1,1,6,5, 4,3,1,4,1,1, 2,2,1,3,0], r => r.max_units)
check('max-attachments','company exception',table('max-attachments').free_company_equivalents,2)
check('air-missions', 'night missions', table('air-missions').rows.filter(r => r.night).map(r => r.id),
  ['scramble','cap','bomb-fortifications-cities','bomb-ports','bomb-rail-road'])
check('air-missions', 'mission types', table('air-missions').rows.map(r => r.kind === 'strategic' ? r.side : r.role),
  [...Array(5).fill('cw'), ...Array(4).fill('axis'), ...Array(10).fill('fighter'), ...Array(9).fill('bombing'),
    ...Array(4).fill('non-combat')])
rows('seasons', [['spring',3,3,6,2],['summer',6,3,9,2],['autumn',9,3,12,2],['winter',12,3,3,2]],
  r => [r.season,r.from.month,r.from.week,r.to.month,r.to.week])
rows('weather', [
  'spring 11-42 43-55 56-64 65-66', 'summer 11-23 24-55 56-66 -',
  'autumn 11-35 36-54 55-61 62-66', 'winter 11-52 - - 53-66',
], r => [r.season, ...['normal','hot','sandstorm','rainstorm'].map(w => band(r.weather[w]))].join(' '))
for (let turn = 1; turn <= 111; turn++) {
  const {year,month,week,season} = calendar(turn)
  check('calendar',turn,table('calendar').rows[turn - 1],{game_turn:turn, year,month,week})
  const matches = table('weather').rows.filter(r => r.turns.some(range => includes(range,turn)))
  check('weather',turn,matches.map(r => r.season), [season === 'fall' ? 'autumn' : season])
  for (const [i,dice] of diePairs.entries()) {
    const results = Object.entries(matches[0].weather).filter(([,range]) => includes(range,rolls[i]))
      .map(([type]) => type.replace('storm',''))
    check('weather',[turn,rolls[i]], results, [weatherResult(turn,...dice)])
  }
}
rows('foul-weather-location', words('AB CD DE BC BD BCD'), r => r.sections.join(''))
for (const row of table('foul-weather-location').rows) {
  check('foul-weather-location',row.die,stormSections(row.die),row.sections)
}

// Cumulative dice ranges printed for each percentage broken down. An unprinted
// cell is a dash. Exactly one percentage must apply to each throw in a column.
const breakdown = table('breakdown')
const bpRanges = words('0-3 4-10 11-20 21-30 31-40 41-50 51-60 61-70 71+')
check('breakdown','columns',breakdown.columns.map(r => band({from:r.min,to:r.max})),bpRanges)
for (const [pct,ranges] of [
  [0,  '11-66 11-42 11-32 11-26 11-23 11-16 11-14 - -'],
  [10, '- 43-64 33-62 31-55 24-53 21-46 15-42 11-33 11-25'],
  [25, '- 65 63-64 56-62 54-61 51-56 43-54 34-52 26-43'],
  [33, '- 66 65 63-65 62-64 61-63 55-63 53-62 44-55'],
  [50, '- - 66 66 65-66 64-65 64-65 63-64 56-63'],
  [75, '- - - - - 66 66 65-66 64-66'],
]) {
  const values = words(ranges)
  for (const [i,column] of bpRanges.entries()) {
    const found = breakdown.rows.find(r => r.percent === pct && r.column === column)
    check('breakdown',[column,pct],band(found?.dice),values[i])
  }
}
for (const column of bpRanges) for (const roll of rolls) {
  check('breakdown',[column,roll],breakdown.rows.filter(r => r.column === column && includes(r.dice,roll)).length,1)
}
rows('breakdown-adjustments', [[-2],[-1],[0],[-1,2],[-1,2]], r => r.shift_max ? [r.shift,r.shift_max] : [r.shift])
rows('replacement-conversion', words(`
  2infantry 3infantry 2infantry 2infantry 2infantry 1infantry+1gun 1infantry 2infantry 1infantry -
  2infantry 1armoured-recce/1light-tank 2armoured-recce/1light-tank 1tank 1artillery
  1italian-para-artillery/1german-75mm-light-gun 1anti-tank 1light-anti-tank 1anti-air
`), r => r.cost.map(choice => choice.map(item => item.points + item.class).join('+')).join('/') || '-') // E-012
rows('vehicle-repair', [
  [2,1,25,50,75], [1,0,10,33,50], [0,0,10,25,50], [0,0,10,25,50], [0,0,0,10,33], [0,0,0,10,33],
  [null,null,null,10,25], [null,null,null,10,10],
], r => [r.field_truck,r.field_armoured_car,r.field_tank_percent,r.temporary_facility_percent,r.major_facility_percent])
rows('destroyed-tank-repair', words('RRRRR -RRRR -R--- ----- --J-- -JJJJ'),
  r => [r.field,r.axis_facility_german,r.axis_facility_italian,r.axis_facility_commonwealth,r.cw_facility]
    .map(v => v ? v[0].toUpperCase() : '-').join(''))
rows('desert-raider-raids', ['1-4','1-2','1-2','-','-','1-2','1-2'], r => band(r.die?.[0]))
check('desert-raider-raids','costs', [table('desert-raider-raids').cp_cost,table('desert-raider-raids').combined_airfield_and_planes_cp],[5,10])

// Common Charts pp. 9–10. Distinguish the charged CP from the stages spent.
rows('construction', [
  [3,30,0,0], [1,15,15,0], [1,3,0,0], [1,1,0,0], [1,1,0,0], [1,2,0,0],
  [1,250,0,50], [1,50,0,10], [1,10,0,0], [3,100,0,50], [1,20,0,10], [1,20,0,10],
  [3,50,0,25], [1,10,0,10], [1,10,0,10], [1,0,0,0], ['3CP',10,0,0], ['2CP',0,0,0],
], r => [r.stages ?? r.cp + 'CP',r.supplies?.stores ?? 0,r.supplies?.ammo ?? 0,r.supplies?.fuel ?? 0])
check('construction','port blocking',table('construction').rows.find(r => r.item === 'port').supplies_by_port,
  {tobruk:{ammo:50,stores:25},other:{ammo:25,stores:10}})
check('construction','extra water in heat',table('construction').hot_weather_extra_water,10)
rows('demolition', [0,1,1,1,0,1,1,0,1,1,1,1,1], r => Number(r.by_units))
check('demolition','dismantling',table('demolition').rows[5].recovers, {fuel:25,stores:120})
check('demolition','clearing ports',table('demolition').rows.slice(8,11).map(r => [r.supplies.ammo,r.supplies.stores]),
  [[25,10],[100,50],[50,25]]) // R-083
const refit = table('aircraft-refit')
check('aircraft-refit','squadron',refit.by_squadron.map(r => [band(r.die),r.percent_refitted]),
  [['1',100],['2',80],['3',70],['4',60],['5',50],['6-7',40],['8-9',33]])
check('aircraft-refit','modifiers',refit.by_squadron_modifiers.map(r => r.add),[1,1,2])
check('aircraft-refit','single', ['cw','de','it'].map(k => band(refit.by_plane[k])),['2-8','2-7','2-6'])
check('aircraft-refit','other squadron',refit.by_plane.other_squadron_add,2)
rows('pilot-plane-recovery', ['RRS','RLS','LLK'], r => [r.strafed.plane,r.shot_down.plane,r.shot_down.pilot]
  .map(value => value[0].toUpperCase()).join(''))

// Common Charts pp. 14–15, September §52.13 and E-032, E-048.
rows('water-availability', ['100 150 200 300 350* 500*','50 100 150 200* 300* 400*'],
  r => r.results.map(v => v.points + (v.depletion_check ? '*' : '')).join(' '))
check('water-availability','depletion',table('water-availability').depletion_roll,{dice:1,depleted_on:[1],secret:true})
check('water-availability','unlimited',table('water-availability').unlimited_sources,['major-city','oasis'])
rows('supply-dump-capacity', [
  Array(4).fill('unlimited'),Array(4).fill('unlimited'),[2500,8000,3000,1000],[1500,5000,1000,1000],[50,0,50,0],
], r => [r.ammo,r.fuel,r.stores,r.water])
rows('supply-dump-demolition', [0,0,0,10,20,33,50,75,100,100,100], r => r.percent)
check('supply-dump-demolition','modifiers',table('supply-dump-demolition').modifiers.map(r => r.value),[1,1,-1,-2,1,-1,1,-1])
rows('truck-characteristics', [
  ['light',25,null,40,0.5,null,1,2,50,6,40,8,1,'2L'],
  ['medium',20,15,30,1,1,2,4,120,15,100,6,1,'2L'],
  ['heavy',20,15,30,2,1,4,8,250,30,200,6,1,'2L'],
], r => [r.truck,r.cpa.infantry,r.cpa.guns,r.cpa.supplies,r.toe.infantry,r.toe.artillery,r.toe.anti_aircraft,
  r.supply_points.ammo,r.supply_points.fuel,r.supply_points.stores,r.supply_points.water,r.fuel_capacity,r.fuel_consumption,r.bar])
const weights = table('equivalent-weights')
check('equivalent-weights','supply',weights.supply_tons, {ammo:'4',fuel:'1/8',stores:'1',water:'1/6'})
check('equivalent-weights','personnel',weights.rail_interport_stacking_points,
  {'truck-point':'1/10','replacement-point':'1/5',sgsu:'1/2','unit-stacking-point':'1/2'}) // chart only, R-070 changes play
check('equivalent-weights','air', [weights.replacement_point_tons.air,weights.truck_point_tons.air],['2','prohibited'])
check('equivalent-weights','truck interport', weights.truck_point_tons.interport,'50')
rows('port-capacity', [
  ['tripoli',10,10,15,15000],['bizerta',10,10,15,3333],['alexandria',10,5,10,15000],
  ['tobruk',5,1,3,1700],['benghazi',3,2,5,2500],['mersa-matruh',1,1,2,250],
  ['bardia',1,0,1,400],['sollum',1,0,1,250],['derna',1,null,1,300],['all-others',1,null,null,100],
], r => [r.port,r.efficiency_level,r.sp_in,r.sp_out,r.max_tons])
check('port-capacity', 'zero-SP exception', table('port-capacity').rows.filter(r => r.sp_in_zero_sp_unit).map(r => r.port),
  ['bardia','sollum'])

// Common Charts pp. 11–13 and §§42.53, 49.3. The range test fails on either
// an overlap or a gap. R-192 and E-036 replace the standalone flak chart.
rows('scramble', ['0-2=6','3-4=5','5-6=4','7-8=3','9-10=2','11-15=1'], r => band(r.distance) + '=' + r.scramble)
rows('harbour-mining', words('0-5=0 6-10=1 11-15=2 16-20=3 21-25=4 26-30=5 31+=6'),
  r => band(r.bombload) + '=' + r.mined)
rows('maneuver-adjustment', words('0=0 1-3=1 4-7=2 8-14=3 15-20=4 21+=5'),
  r => band(r.differential) + '=' + r.adjustment)
rows('tacair-kill', [null,11,12,13,14,15,16,22,24,26,32,34,36,43,46,53,56], r => r.kill_max)
for (let i = -30; i <= 30; i++) {
  const m = table('maneuver-adjustment').rows.filter(r => includes(r.differential,Math.abs(i)))
  const k = table('tacair-kill').rows.filter(r => includes(r.differential,i))
  check('maneuver-adjustment',i,m.map(r => r.adjustment),[Math.abs(maneuverBonus(i))])
  check('tacair-kill',i,k.map(r => r.kill_max ?? 0),[killThreshold(i)])
}
rows('air-reconnaissance', [0,1,2,3,4,5,6,7,8,'all'], r => r.all ? 'all' : r.reveal)
const airRecon = table('air-reconnaissance')
check('air-reconnaissance','formation bonus',airRecon.planes_per_plus_one,4)
for (let n = 1; n <= 52; n++) for (let die = 1; die <= 6; die++) {
  const adjusted = die + Math.floor(n/4)
  const result = airRecon.rows.filter(r => includes(r.roll,adjusted)).map(r => r.all ? 'all' : r.reveal)
  check('air-reconnaissance',[n,die],result,[reconnaissance(n,die)])
}
rows('convoy-reconnaissance',[12,14,22,32,43,53,62,66],r => r.respond)
for (let n = 1; n <= 9; n++) for (const roll of rolls) {
  const results = table('convoy-reconnaissance').rows.filter(r => includes(r.planes,n)).map(r => roll <= r.respond)
  check('convoy-reconnaissance',[n,roll],results,[navalReconnaissance(n,roll)])
}
rows('fuel-evaporation',[6,5,9],r => r.percent)
rows('ammunition-consumption', [4,3,2,1,2,1,1,'tacair-bombload',4,2,1,1,1,1,'bombload'],r => r.ammo)
check('ammunition-consumption','E-037',table('ammunition-consumption').rows[3].applies_to,['infantry'])
rows('motorisation-losses', words(`
  6/2 5/3 4/4
  2/3 2/3 10/1 9/2 7/3 5/4 4/3 3/3 3/3 3/3 3/5 3/4
  2/4 3/3 3/3 3/3 3/3 3/4 3/4 3/4 3/4 3/4 4/6 3/5
  2/4
`), r => r.cw_percent + '/' + r.axis_percent)
const bomb = table('air-bombardment')
const flak = table('anti-aircraft-results')
const strafe = table('strafing')
check('air-bombardment','E-056',bomb.groups[5].targets[1],'flak-destruction')
check('air-bombardment','bomb',bomb.columns.map(c => band(c.bomb)),
  words('1-20 21-40 41-80 81-120 121-160 161-200 201-260 261-320 321-390 391-470 471+'))
check('air-bombardment','torpedo',bomb.columns.map(c => band(c.torpedo)),
  words('1-5 6-12 13-24 25-50 51-80 81-120 121-160 161-210 211-270 271-340 341+'))
check('air-bombardment','secondary barrage',bomb.columns.map(c => band(c.barrage)),
  words('1-2 3-4 5-6 7-8 9-10 11-12 13-14 15-16 17-18 19-20 21+'))
const targetNames = { 'air-facility-port':'airfield','supply-dump':'dump',fortification:'fort',road:'road',
  railroad:'rail',units:'personnel','axis-naval-convoy':'convoy' }
function hits(lines, column, roll) {
  return lines.filter(r => includes(r.dice[column],roll)).map(r => r.result)
}
for (const roll of rolls) {
  for (const [i,col] of bomb.columns.entries()) for (const group of bomb.groups) {
    const results = hits(group.rows,i,roll).map(v => typeof v === 'number' ? v : Number(v !== 'no-effect'))
    for (const weapon of ['bomb','barrage']) {
      const expected = bombardment(targetNames[group.id],col[weapon].from,roll,weapon)
      check('air-bombardment',[group.id,weapon,i,roll],results,[expected])
    }
    if (group.id === 'units') {
      check('air-bombardment',['ship','torpedo',i,roll],results,[bombardment('ship',col.torpedo.from,roll,'torpedo')])
    }
  }
  for (const [i,col] of flak.columns.entries()) {
    const {destroyed,aborted} = flakResult(col.from,false,false,0,roll,roll)
    const fighter = flakResult(col.from,true,false,0,roll)
    check('anti-aircraft-results',['destroyed',i,roll],hits(flak.other_missions.destroyed,i,roll),[destroyed])
    check('anti-aircraft-results',['aborted',i,roll],hits(flak.other_missions.aborted,i,roll),[aborted])
    check('anti-aircraft-results',['fighters',i,roll],hits(flak.fighter_missions,i,roll),[fighter.destroyed])
  }
  for (const [i,col] of strafe.columns.entries()) {
    check('strafing',[i,roll],hits(strafe.rows,i,roll),[strafing(col.from,roll)])
  }
}
for (let n = 1; n <= 144; n++) {
  const shift = Math.min(9,Math.max(0,Math.floor(n/12)-1))
  check('anti-aircraft-results',['density',n],flak.density_shift.filter(r => includes(r.planes,n)).map(r => r.shift),[shift])
}

// Air combat reads the same effective dataset as the engine. A second
// fixture therefore pins the printed upper endpoint of every result box on
// Common Charts pp. 12–13. Together with the one-result-per-d66 tests above
// this also fixes every reachable lower endpoint.
function endpoints(name,key,data,results,limits) {
  check(name,key,data.map(r => r.result),results)
  for (const [i,row] of limits.entries()) {
    check(name,[key,i],data[i].dice.map(x => x?.to ?? '-').join(' '),row)
  }
}
function bombLimits(key,results,limits) {
  endpoints('air-bombardment',key,bomb.groups.find(g => g.id === key).rows,results,limits)
}
bombLimits('air-facility-port',[0,1,2,3,4],[
  '62 55 51 42 36 31 15 12 - - -',
  '66 66 66 66 62 56 55 46 43 36 25',
  '- - - - 66 66 65 64 63 55 52',
  '- - - - - - 66 66 65 63 61',
  '- - - - - - - - 66 66 66',
])
bombLimits('supply-dump',[0,10,20,30,40,50,75],[
  '62 56 46 34 16 - - - - - -',
  '66 66 66 64 56 46 34 16 - - -',
  '- - - 66 66 64 56 46 34 16 -',
  '- - - - - 66 66 64 56 46 34',
  '- - - - - - - 66 66 64 56',
  '- - - - - - - - - 66 64',
  '- - - - - - - - - - 66',
])
for (const [key,result,upper] of [
  ['fortification','reduced','65 63 56 52 43 33 24 16 13 11 -'],
  ['railroad','destroyed','63 61 53 43 32 22 14 - - - -'],
  ['road','destroyed','65 63 56 51 36 25 16 13 - - -'],
]) bombLimits(key,['no-effect',result],[upper,'66 66 66 66 66 66 66 66 66 66 66'])
bombLimits('units',[0,1,2,3,4,5,6,7],[
  '62 46 16 12 - - - - - - -',
  '66 66 66 42 24 - - - - - -',
  '- - - 66 46 36 16 - - - -',
  '- - - - 66 62 46 34 16 - -',
  '- - - - - 66 66 64 56 46 16',
  '- - - - - - - 66 64 56 46',
  '- - - - - - - - 66 66 64',
  '- - - - - - - - - - 66',
])
bombLimits('axis-naval-convoy',[0,5,10,20,25,30,40,50],[
  '66 54 33 22 - - - - - - -',
  '- 64 64 54 45 32 21 14 - - -',
  '- 66 66 64 63 56 51 42 23 15 -',
  '- - - 66 66 66 63 56 51 34 24',
  '- - - - - - 66 66 63 52 36',
  '- - - - - - - - 66 63 54',
  '- - - - - - - - - 66 63',
  '- - - - - - - - - - 66',
])
const flakTable = 'anti-aircraft-results'
check(flakTable,'columns',flak.columns.map(band),words('1-4 5-8 9-12 13-16 17-20 21-24 25-28 29-32 33-36 37+'))
endpoints(flakTable,'destroyed',flak.other_missions.destroyed,[0,1,2,3,4,5],[
  '55 45 36 32 21 12 - - - -',
  '66 65 62 56 55 53 45 36 32 24',
  '- 66 66 64 64 63 61 54 51 43',
  '- - - 66 66 66 65 64 62 56',
  '- - - - - - 66 66 65 64',
  '- - - - - - - - 66 66',
])
endpoints(flakTable,'aborted',flak.other_missions.aborted,[0,1,2,3,4,5,6,7],[
  '53 42 31 22 13 - - - - -',
  '66 64 62 55 52 44 31 21 12 -',
  '- 66 66 64 62 55 52 43 34 26',
  '- - - 66 65 63 62 55 51 43',
  '- - - - 66 66 66 65 63 54',
  '- - - - - - - 66 65 62',
  '- - - - - - - - 66 65',
  '- - - - - - - - - 66',
])
endpoints(flakTable,'fighters',flak.fighter_missions,[0,1,2,3],[
  '64 56 52 42 31 16 - - - -',
  '66 66 66 66 65 62 56 46 34 16',
  '- - - - 66 66 66 64 62 56',
  '- - - - - - - 66 66 66',
])
check('strafing','columns',strafe.columns.map(band),words('1-5 6-10 11-15 16-20 21-25 26-30 31-35 36-40 41-45 46+'))
// Air and Logistics inserts, §§8.89, 36.53, 37.4 and 56.18. Every unordered
// distance is checked in printed order, including prohibited flights (null).
const west = words('tunis gabes tripoli tripolitania nofilia')
function checkPairs(name, start, pairs, property) {
  for (const [i,values] of pairs) {
    for (const [j,expected] of values.entries()) {
      if (i === start[j]) continue
      const [a,b] = [i,start[j]].sort()
      const data = table(name).rows.filter(r => r.a === a && r.b === b)
      check(name,[a,b],data.map(r => r[property]),[expected])
    }
  }
}
checkPairs('off-map-distances',west,[
  ['gabes', [[1,2,5]]],
  ['tripoli', [[2,3,8],[1,1,3]]],
  ['tripolitania', [[3,4,11],[2,2,6],[1,1,3]]],
  ['nofilia', [[4,5,14],[3,3,9],[2,2,6],[1,1,3]]],
],'stages')
checkPairs('air-off-map-distances',words('tripolitania tripoli gabes tunis'),[
  ['tripoli',[32]],['gabes',[68,40]],['tunis',[91,60,40]],
  ['malta',[60,42,58,52]],['nofilia',[32,64,104,120]],['benghazi',[44,88,124,136]],
],'hexes')
checkPairs('air-off-map-distances',words('crete malta sicily italy'),[
  ['malta',[105,null,24,72]],['nofilia',[null,80,null,null]],['benghazi',[62,84,96,138]],
  ['derna',[27,108,105,147]],['tobruk',[48,126,null,null]],['bardia',[50,144,null,null]],
  ['mersa-matruh',[66,null,null,null]],['alexandria',[84,null,null,null]],
],'hexes')
const baseRows = table('air-off-map-distances').commonwealth_bases
check('air-off-map-distances', 'entry hex, distance, squadrons',baseRows.map(b => [b.id,b.entry_hex,b.hexes,b.max_squadrons]),[
  ['port-said','E4033',12,3],['abu-seier','E3433',7,9],['ismailia','E3433',9,9],
  ['fayid','E1833',11,9],['deversoir','E1833',12,9],['kabrit','E1833',13,9],['ethiopia','E0127',60,null],
])
check('air-off-map-distances','Ethiopia',baseRows[6].first_game_turn,35)
const rally = words('sicily italy crete malta benghazi derna tobruk')
const lanes = table('convoy-lanes').lanes
for (const [i,distances] of [
  [20,56,null,42,126,145,165], [45,82,134,35,100,135,160], [41,79,80,50,51,57,80],
  [83,117,38,80,27,22,42], [96,137,28,125,44,18,26], [57,101,62,70,39,38,60],
].entries()) {
  for (const [j,k] of rally.entries()) check('convoy-lanes',[i+1,k],lanes[i].distances[k],distances[j])
}

// Map A holding boxes and counter sheets 5–6. R-111 classifies the four
// printed AA values. Ship gun and AA factors are on counters, not the schedule.
rows('printed-flak', [['tunis',15],['gabes',10],['tripoli',26],['tripolitania',10]], r => [r.box,r.aa_points])
rows('axis-coastal-ships', [['A',1000],['B',1000],['C',1000],['D',2000]],r => [r.counter,r.capacity_tons])
rows('cw-fleet-schedule', words(`
  valiant/6/12 arethusa/3/6 dido/2/6 euryalus/2/6 airedale/1/1 bedouin/1/3 jervis/1/2 lance/1/2
  ledbury/1/2 mohawk/1/2 nubian/1/2 barham/6/12 york/4/8 ajax/3/6 marne/1/3 partridge/1/2
  queen-elizabeth/6/12 fiji/4/8 naiad/2/6
`), r => [r.ship,r.gun_rating,r.aa_rating].join('/'))
for (const [i,r] of table('cw-fleet-schedule').rows.entries()) {
  check('cw-fleet-schedule', r.ship, [r.arrival.turn,r.arrival.stage], i < 11 ? [1,1] : i < 16 ? [8,3] : [33,1])
}
check('cw-fleet-schedule','Valletta exceptions',table('cw-fleet-schedule').malta_options,
  {'one-of-cruisers':1,'two-of-destroyers':2})

// CW pp. 30–31 and Axis pp. 33–36.
rows('raid-on-rommel', words('axis-initiative-3-temporary lrdg-eliminated none lrdg-eliminated none lrdg-eliminated rommel-removed'),
  r => r.result)
check('raid-on-rommel','temporary advantage', table('raid-on-rommel').rows[0].turns,2)
rows('chariot-raid', ['1=3','2-3=2','4-5=1','6=0'],r => band(r.die) + '=' + r.damage_dice)
const simple = table('simplified-supply')
check('simplified-supply','CW',simple.cw.rows.map(r => r.units.join('')),words('123 134 235 235 346 347'))
check('simplified-supply','Axis',simple.axis.rows.map(r => r.units.join('')),words('0011112 0111223 1112233 1223344 2233345 2333446'))
check('simplified-supply','periods',simple.cw.periods.map(r => r.from),['1940-09','1941-05','1942-06'])
rows('axis-convoy-bombing', [
  '21-40 C1 D1 D1 E1 E11 D11','41-80 B16 C16 C21 D21 E1 D1','81-120 B1 C1 C11 D11 D21 C21',
  '121-160 A18 B16 C1 D1 D11 C11','161-200 - B1 B26 C21 D1 C1','201-260 - A18 B20 C11 C21 B26',
  '261-320 - - B10 C1 C11 B20','321-390 - - B1 B26 C1 B10','391-470 - - A18 B20 B26 B1',
  '471+ - - - B10 B20 A18',
], r => [band(r.bomb_points),...r.thresholds.map(t => t ? t.map + t.column : '-')].join(' '))
rows('malta-construction', ['1=0','2-5=1','6=2'],r => band(r.die) + '=' + r.levels)
rows('axis-malta-commitment', ['U 25 12 12','U - - -','U 6 3 1','U 4 2 2','- - - -','U 3 - -'],
  r => r.levels.map(v => v === 'unlimited' ? 'U' : v ?? '-').join(' '))
rows('axis-malta-availability', [
  '10/30 100/200 - 50/100', '50/50 10/10 100/100 100/200', '- 100/100 10/20 100/100',
  '25/25 50/50 100/200 100/300', '25/25 10/10 50/100 100/100', '- 25/50 100/100 100/200',
  '10/10 - 50/50 100/100', '50/25 25/25 25/50 50/50', '- 50/100 25/25 100/200',
  '25/50 100/100 100/300 100/300', '10/20 10/20 100/200 25/75',
], r => r.levels.map(v => v ? v.in_play + '/' + v.strategic : '-').join(' '))
const letters = table('axis-convoy-level').levels
for (const [i,year] of [1940,1941,1942].entries()) {
  check('axis-convoy-level', year, letters[year].map(v => v ?? '-').join(''), ['--------BBBB','BEFEDGCECDEA','CBBGFAFBDAGC'][i])
}
rows('axis-convoy-capacity', [
  ['A',6000,1000],['B',7000,1500],['C',10000,1500],['D',11000,2000],
  ['E',11000,2500],['F',15000,2000],['G',32000,3000],
],r => [r.level,r.fixed_tons,r.tons_per_pip])
check('axis-convoy-capacity','round up',table('axis-convoy-capacity').round_up_to,1000)

// Air and Logistics insert p. 25. Check the twenty named reference cells
// against the printed §37.42 shortcuts and against doubled-column geometry.
// The 11 conflicting shortcuts are intentionally visible in the report.
const places = 'A2703 A1816 A4827 A2629 A4130 B5504 B3715 B4921 B5925 C2803 C4807 C1014 C3019 C4321 D2903 D3714 D3516 E3613 E2418 E1829'.split(' ')
const triangle = [
  [],
  [18],
  [35,30],
  [27,17,22],
  [34,25,7,15],
  [48,39,13,29,14],
  [50,41,26,24,20,20],
  [62,53,27,36,28,20,12],
  [71,61,36,45,37,23,22,10],
  [67,57,52,41,46,46,26,26,31],
  [81,71,46,55,47,40,31,20,21,20],
  [86,68,72,59,66,66,46,46,49,20,38],
  [84,75,67,58,61,61,41,41,42,17,21,20],
  [92,83,62,67,59,56,42,36,37,25,16,33,13],
  [100,91,84,74,77,80,58,58,59,33,38,31,17,22],
  [115,106,91,89,85,85,65,65,66,48,45,46,31,29,15],
  [116,107,94,90,88,88,68,68,69,49,48,47,32,32,16,3],
  [147,138,124,121,118,118,98,98,99,79,78,78,63,62,47,33,31],
  [149,137,135,122,130,129,109,109,110,83,89,76,68,73,51,44,41,12],
  [163,145,149,136,143,143,123,123,124,98,103,85,82,87,65,58,55,25,14],
]
const expectedDifferences = [
  ['B5925','A1816',61,62], ['C2803','A1816',57,58], ['C4807','A1816',71,72],
  ['C4321','A2629',67,66], ['C4321','A4130',59,58], ['D2903','A4130',77,78],
  ['D2903','B5504',80,78], ['E3613','C2803',79,80], ['E2418','A4130',130,129],
  ['E2418','C1014',76,77], ['E1829','C2803',98,97],
]
function doubled(hex) {
  const y = Number(hex.slice(1,3))
  return [2 * ('ABCDE'.indexOf(hex[0]) * 33 + Number(hex.slice(3))) - (y % 2), y]
}
const differences = []
for (const [i,row] of triangle.entries()) for (const [j,printed] of row.entries()) {
  const a = places[i], b = places[j], [ax,ay] = doubled(a), [bx,by] = doubled(b)
  const dy = Math.abs(ay-by), dx = Math.abs(ax-bx)
  const expected = Math.max(dy,(dx+dy)/2)
  if (distance(a,b) !== expected) errors.push({name:'geometry',a,b,expected,actual:distance(a,b)})
  if (expected !== printed) differences.push([a,b,printed,expected])
}
if (!isDeepStrictEqual(differences,expectedDifferences)) errors.push({name:'§37.42',differences})
console.log('§37.42 compared 190 pairs. Printed shortcuts differing from geometry = ' + differences.length)
if (process.argv.includes('--verbose')) for (const row of differences) console.log(...row)
check('air-off-map-distances', '§37.4 example 1', distance('C4807','B3715'),31)
check('air-off-map-distances', '§37.4 example 2', distance('A2629','E3433') + baseRows[2].hexes,149)

// CW p. 30 and Axis p. 33. Code each printed column as [tonnage:]total/cap/turns.
// Suffix t = turn, m = month, f = fortnight. A comma starts a new dated period.
function period(r) {
  const limit = (r.max ?? '-') + (r.max_per?.[0] ?? '')
  return [r.total ?? '-',limit,r.from_turn + (r.to_turn ? '-' + r.to_turn : '')].join('/')
}
function production(name, group, items, values) {
  const data = table(name)[group].rows
  check(name,group,data.map(r => r.item),words(items))
  for (const [i,expected] of words(values).entries()) {
    const r = data[i]
    const actual = r.periods ? r.tonnage + ':' + r.periods.map((p,j) =>
      period({...p, total: p.total ?? (j === 0 ? r.total : null)})).join(',') : period(r)
    check(name,group + ' ' + r.item,actual,expected)
  }
}
production('axis-replacement-pool','trucks','light medium heavy',
  '45:835/4t/4-12,-/15t/13 80:2890/20t/6-12,-/50t/13 150:525/3t/5-12,-/8t/13')
production('axis-replacement-pool','german',`
  infantry armed-recce light-aa heavy-aa 7-5cm-ig18 10-5cm-k18 15cm-sfh18 15cm-sig33 15cm-k18
  17cm-k18 21cm-mrs18 sp-10-5cm 5cm-pak38 2-8cm-spzb41 7-62cm-pak-r marder-iii pzii pziii-e
  pziii-h pziii-j-special pziv-d pziv-e pziv-f2-special
`,`
  30:400/12t/38 80:25/2f/47 13:40/2t/59 65:10/1m/59 5:20/1t/45 66:40/1t/45 65:10/1t/45
  18:5/1t/45 150:18/1t/45 206:5/1m/65 197:5/1m/60 120:3/3m/63 12:25/1t/45 5:15/1t/45
  15:22/1t/64 132:9/1m/64 135:5/1t/41 190:38/5t/53 200:31/5t/53 220:17/2t/76 215:18/1t/59
  220:15/1t/59 235:7/1f/81
`)
production('axis-replacement-pool','italian',`
  infantry armoured-recce light-aa heavy-aa-75-46 heavy-aa-90-53 47-32-mod-37 65-17-gun 75-27-gun
  75-18-howitzer 100-17-howitzer 105-28-gun semovente-75-18 149-13-howitzer para-art 149mm-fr
  155mm-rimailho-fr cv-l3-or-cv-33-35 ca-l6-40 ca-m-13-40 ca-m-14-41
`,`
  30:100/5t/5-8,-/10t/9-24,1100/25t/25 59:25/1t/31 6:15/2t/2-24,45/1t/25 59:5/1t/10-24,25/1t/25
  92:10/1t/73 9:8/2t/10-24,25/1t/25 3:5/1t/9-24,15/1t/25 12:12/2t/9-24,26/2t/25
  12:6/1t/9-24,5/1m/25 17:10/1t/9-24,22/2t/25 48:3/1m/9-24,6/1m/25 60:8/1m/65 84:6/1m/25
  3:4/2t/96 50:10/2t/39 53:10/2t/39 16:68/5t/3 28:5/1m/33-68,21/2t/69 70:49/2t/25 73:61/3t/59
`)
check('axis-replacement-pool','E-014',table('axis-replacement-pool').italian.no_replacements_for,['m-11-39'])
production('cw-production','chart',`
  armoured-recce light-aa heavy-aa 25-pounder 4-5-inch-gun 5-5-inch-howitzer 155mm-howitzer
  2-pounder 6-pounder sp-6-pounder 17-pounder mark-vi-light a9-cruiser a10-cruiser a13-cruiser
  crusader-1 crusader-2 crusader-3 matilda valentine stuart grant sherman churchill
`,`
  90/2t/3 75/1t/7 15/1m/11 250/4t/11 25/3t/76 12/1t/83 6/1t/51-59 60/5m/5-86
  80/5t/75 7/3t/76 6/3t/103 15/3m/3-38 8/2m/3-38 10/3m/3-38 8/2m/9-38 35/5m/31-76
  30/5m/41-78 18/6f/88 25/2m/9-74 20/3m/39 44/10m/35-54 56/8m/66 62/12t/89 1/-/90
`)
const prod = table('cw-production')
for (const [i,expected] of [
  [0,10,0,3,30,3],[2,12,0,5,38,4],[3,15,2,9,44,6],[4,15,3,11,48,8],[4,18,3,13,55,10],[5,20,4,14,60,13]
].entries()) {
  const row = prod.trucks.rows.find(r => r.die === i + 1)
  check('cw-production', 'truck ' + (i+1), [row.turns_1_30,row.turns_31_107].flatMap(r => [r.light,r.medium,r.heavy]),expected)
}
for (const [i,expected] of [
  [0,0,5,0],[3,4,22,5],[15,10,25,3],[0,22,13,2],[5,13,28,11],[6,15,20,0],
  [4,8,16,13],[5,18,30,1],[8,20,19,5],[10,25,35,7],[20,0,8,0]
].entries()) {
  check('cw-production','infantry ' + (i+2),prod.infantry.rows.find(r => r.dice === i + 2).points,expected)
}

// §§34.86–34.89. Each four-digit string counts pilots at ratings 1 through 4.
const pilots = table('pilot-arrival')
check('pilot-arrival','ratings',pilots.ratings,[1,2,3,4])
for (const [nation,from,values] of [
  ['cw','1940-11','0000 0300 1001 1210 0110 2400 1300 2010 0101 2100 0010'],
  ['it','1940-11','0000 3000 0111 0200 1010 2101 1000 2100 1010 0021 0320'],
  ['de','1941-03','0000 3011 0301 0200 1110 2011 0211 1020 3002 0131 0011'],
]) {
  const data = pilots.nations.find(g => g.nation === nation)
  check('pilot-arrival',nation,[data.from,data.to],[from,'1942-10'])
  for (const [i,value] of words(values).entries()) {
    check('pilot-arrival',[nation,i+2],data.rows.find(r => r.dice === i + 2).pilots,value.split('').map(Number))
  }
}
check('pilot-arrival','Marseille',pilots.nations.find(g => g.nation === 'de').fixed.map(r => [r.game_turn,r.rating]),[[29,6]])


// §4.44a–c. Range / TacAir / maneuver / bomb (and torpedo) / fuel,
// then the four mission columns in printed order. The open '(2' on the
// Z.501 and the Blenheim IVF's '0' are literal chart glyphs. E-055 and
// September §4.44a supersede the printed Bf 109E, Z.506B and Gladiator.
rows('aircraft-characteristics',words(`
  117/11/30/-/3:N!.. 135/12/31/-/3:N!.. 146/5/30/-/3:N0.. 74/4/29/-/1:N!.. 44/2/27/-/1:!!..
  52/4/32/-/1:!!.. 88*/4/25/-/2:!... 44/4/36/-/1:!!.. 39/4/33/2/1:!..! 88*/6/25/-/2:!...
  44/6/36/-/1:!!.. 39/6/32/4/1:!..! 86*/8/25/-/2:!... 43/8/36/-/1:!!.. 38/8/30/6/1:!..!
  90*/8/25/-/2:!... 45/8/33/-/1:A!.. 94*/4/31/-/2:!... 71/4/33/-/1:!!.. 60/4/29/2/1:!..!
  95*/6/31/-/2:!... 72/6/33/-/1:!!.. 63/6/30/2/1:!..! 92*/6/30/-/2:!... 68/6/32/-/1:!!..
  60/6/29/2/1:!..! 38/2/27/-/1:!!.. 76/3/18/4/1:!..! 39/6/40/-/1:!!.. 59*/8/37/-/2:!...
  43/8/42/-/1:!!.. 75*/2/27/-/2:!... 62/2/32/-/1:!!.. 70/8/34/-/1:!... 49/2/30/-/1:!...
  56/4/37/-/1:!... 45/4/32/-/1:!!..
  71/(2)/6/8/T8/2:..0. 71/(2)/20/2/2:.!!. 275**/(5)/29/-/5:.... 186/(5)/27/37/4:..!.
  208/(5)/23/64/7:..!. 125/(6)/25/14/4:..!. 170**/(4)/28/-/5:.... 46/(4)/25/25/5:..!.
  101/(6)/22/10/3:..!. 144/(2)/24/-/T8/1:..!. 101/(1)/22/5/2:..!. 131/(3)/21/6/3:..!.
  203**/(1)/6/-/2:.... 88/(1)/5/10/2:..!1or10tons 102/(5)/23/10/3:..!. 194/(5)/27/7/6:..!.
  62/(5)/26/65/6:..!. 145/(3)/8/-/2:...1or10tons 60/(2)/20/-/1:S!.. 76/(3)/20/9/3:.!!.
  75/(5)/26/-/1:.!.. 238/(5)/7/-/4:.!.. 176/(5)/11/9/4:..!. 48/(1)/7/-/T8/1:..!.
  27/0/14/-/1:.!.. 31/0/1/10/1:..!1/4or5tons 229/(3)/20/5/4:..N. 108/(3)/18/23/4:..N.
  220/(3)/23/6/5:..N. 157/(3)/19/17/5:..N. 126/(3)/18/23/5:..N.
  42/3/25/1/1:!!.! 43/3/28/-/1:N!.. 41/3/27/1/1:!!.! 40/2/33/-/1:!!.! 47/2/35/1/1:!!.!
  57/3/25/-/1:!!.. 47/2/34/-/2:!!.. 42/3/35/-/3:!!..
  55/(4)/18/10/2:!... 92/(4)/16/11/3:..!. 145/(2)/17/17/3:..N. 84/(2)/9/4/2:.!!0or½
  108/(2)/10/4/2:.!!. 130/(2/7/7/2:.!!. 110/(3)/14/11/T8/3:.!!. 120/(3)/23/15/T10/4:..!.
  93/(2)/20/2/2:.!!. 120/(4)/19/12/T6/3:..!. 90/(5)/14/11/3:.!N1Por2½ 101/(4)/16/22/T14/4:..!.
  41/6/34/-/1:!!.. 44/6/39/-/1:!!.. 53/8/36/-/1:!!.. 70/5/32/-/1:N*.! 57/(5)/28/5/1:..!.
  140/6/30/-/2:N*.. 60/(3)/10/1/1:.!!. 205/(5)/21/14/3:!!.. 112/(6)/22/27/3:N... 45/(2)/14/2/1:!!..
  72/(2)/8/-/2:...1or21/2 36/(3)/25/5/1:!... 62/(4)/22/20/2:!... 118/(5)/25/33/2:!!..
`), r => [r.range,r.tac_air,r.maneuver,r.bomb,r.fuel].map(x => x ?? '-').join('/') + ':' +
  (r.table === 'fighter' ? ['F','S','R','D'] : ['D','R','B','Transport'])
    .map(k => String(r.missions[k] ?? '.').replaceAll(' ','')).join(''))
check('aircraft-characteristics','R-197',byId('aircraft-characteristics','aircraft:de:bf-110').maneuver_day,30)


// Other air checks aggregate the printed quantities for each period. The
// independent per-entry transcriptions are in tests/air-arrivals.test.ts.
// The nonnumeric BR.20 "B" (GT 63–66) is excluded from the numerical sum.
const periods = Array.from({length:24}, (_,i) => (15+4*i) + '-' + (18+4*i))
for (const [name,early,amounts] of [
  ['air-reinforcement-schedule', ['2','3','8','11'],
    '5 36 4 52 57 72 78 158 153 246 205 217 242 186 191 385 418 232 430 340 437 340 466 629 601 267 150 94'],
  ['axis-air-reinforcement-schedule',['2','3-6','7-10','11-14'],
    '12 12 16 146 72 177 179 181 243 192 196 215 310 276 329 299 211 249 198 238 288 226 194 141 207 144 80 30'],
]) {
  check(name,'periods',table(name).rows.map(r => band(r.game_turns)),[...early,...periods])
  rows(name,numbers(amounts),r => r.arrivals.reduce((n,x) => n + ((x.count ?? 0)),0))
}
check('axis-air-reinforcement-schedule','BR.20',table('axis-air-reinforcement-schedule').rows.flatMap(r =>
  r.arrivals.filter(x => x.count == null).map(x => [r.game_turns.from,x.aircraft,x.count_as_printed])),[[63,'BR20','B']])
rows('fixed-air-facilities', words(`
  takali/M0802/6 luqa/M0704/6 safi/M0604/6 hal-far/M0505/6 kalafrana/M0506/3 valletta/M0805/1
  tunis// gabes// tripoli// tripolitania// italy// sicily// crete//
`),r => [r.id,r.hex,r.max_capacity].join('/'))

// Operating ratings. The separate OA audit checks all of §§4.46–4.49.
// Repeat codes a–h and five weapon rows with September corrections.
function ratings(r) {
  return [r.cpa,r.anti_air,r.barrage,r.anti_armour,r.vulnerability,r.armour_protection,
    r.close_assault_offence,r.close_assault_defence]
}
const vector = values => values.map(x => x ?? '-').join('/')
for (const [nation,expected] of [
  ['cw', `30/-/-/-/-/-/-/-/- 30*/-/-/-/-/-/-/-/(1) 30/-/-/-/-/-/-/-/3 20*/-/-/-/-/-/-/-/(1)
          20/-/-/1/1/-/0/1/1 20/-/-/2/1/-/0/1/1 25/-/-/-/-/-/-/-/10† 15/-/-/-/-/-/2/2/5`],
  ['it', `45/-/-/-/-/-/-/-/(1) 30/-/-/-/-/-/0/(1)/(1) 30*/-/-/(1)/-/(1)/(3)/(2)/(1) 30*/-/-/-/-/-/-/-/(1)
          30*/1/-/-/-/-/0/(1)/4 20/-/-/-/-/-/0/(1)/(1) 20/-/-/-/-/-/-/-/1 20*/-/-/-/-/-/-/-/1`],
  ['de', `60/-/-/-/-/-/-/-/- 30/-/-/-/-/-/-/-/- 30†/-/-/-/-/-/-/-/(1) 30†/-/-/-/-/-/-/-/1
          30/1/-/-/-/-/0/(1)/3 25/-/-/-/-/-/-/-/15 25/-/-/-/-/-/3/2/7 10/-/-/-/-/-/3/5/7`],
]) {
  for (const [i,value] of words(expected).entries()) {
    const code = 'abcdefgh'[i]
    const r = table('unit-characteristics').rows.find(t => t.nation === nation && t.id_code === code)
    check('unit-characteristics', [nation,code], vector([...ratings(r),r.max_toe]),value)
  }
}
for (const [id,expected] of [
  ['cw:a9-cruiser','25/1/-/3/-/1/3/3/2/1R'],['it:m-13-40','20/1/-/3/-/3/3/3/2/1R'],
  ['de:pz-iii-e','25/1/-/4/-/3/4/4/3/0'],['de:7-62cm-pak-r','15/-/-/9/2/-/1/1/1/-'],
  ['de:marder-iii-sp','25/-/-/9/2/2/3/2/2/0'],
]) {
  const r = byId('weapon-systems', 'weapon:' + id)
  check('weapon-systems',id,vector([...ratings(r),r.fuel_rate,r.bar]),expected)
}
check('weapon-systems','Pz III E early',byId('weapon-systems','weapon:de:pz-iii-e').before,{game_turn:31,bar:'1R'})


// §§19.31–33. Header = parent / SP / type / turns. Each symbol is encoded
// [count*]SP:slot. A dash is an unfigured symbol, a bar denotes alternatives.
// The type II armoured brigade has two periods. R-146 adds one support row.
const organisation = table('formation-organisation')
rows('formation-organisation', `
  armoured-division/5/I/1-18 2*2:armoured-brigade-I 2:support-group-I
  armoured-division/5/II/19-70 2*2:armoured-brigade-II 2:support-group-II 1:armoured-car-unit|armoured-recce-unit
  armoured-division/5/III/71-91 2:armoured-brigade-III 2:support-group-III 1:armoured-car-unit
  armoured-division/5/IV/92+ 2:armoured-brigade-II 2:infantry-brigade 3*1:artillery-unit 1:anti-tank-regiment 1:light-aa-unit 1:machinegun-battalion 1:engineer-battalion 1:armoured-car-unit|armoured-recce-unit
  infantry-division/5/-/- 3*2:infantry-brigade 3*1:artillery-unit 1:anti-tank-regiment -:light-aa-unit 1:machinegun-battalion 1:engineer-battalion 1:armoured-car-unit|armoured-recce-unit
  armoured-brigade/2/I/1-18 3*1:tank-battalion
  armoured-brigade/2/II/19-70 3*1:tank-battalion 1:infantry-battalion
  armoured-brigade/2/II/92+ 3*1:tank-battalion 1:infantry-battalion
  armoured-brigade/2/III/71-91 3*1:tank-battalion 1:infantry-battalion 1:artillery-unit
  support-group/2/I/1-18 2*1:infantry-battalion 1:artillery-unit 1:anti-tank-regiment 1:armoured-car-unit|armoured-recce-unit
  support-group/2/II/19-70 1:infantry-battalion 1:artillery-unit 1:anti-tank-regiment
  support-group/2/III/71-91 3*1:infantry-battalion 1:artillery-unit
  support-group/2/-/92+ 3*1:infantry-battalion
  infantry-brigade-3sp/3/-/- 3*1:infantry-battalion 1:artillery-unit -:anti-tank-unit 1:light-aa-unit|machinegun-battalion -:armoured-car-unit|armoured-recce-unit -:unit
  infantry-brigade/2/-/- 3*1:infantry-battalion
  allied-infantry-brigade/2/-/- 3*1:infantry-battalion 1:artillery-unit|anti-tank-unit -:unit
  armoured-division/5/-/- 2:tank-regiment 2:infantry-regiment 1:armoured-car-regiment 1:anti-tank-battalion 1:artillery-regiment
  tank-group/5/-/1-26 2*3:tank-regiment-3sp
  motorised-infantry-division/5/-/- 2*2:infantry-regiment 2:bersaglieri-regiment 1:anti-tank-battalion 1:artillery-regiment -:anti-aircraft-unit 1:machinegun-battalion 1:engineer-battalion
  semi-motorised-infantry-division/5/-/- 2*2:infantry-regiment -:anti-tank-battalion|anti-tank-company 1:artillery-regiment 1:machinegun-battalion 1:engineer-battalion -:bersaglieri-battalion|bersaglieri-motorcycle-recce-company
  libyan-or-parachute-infantry-division/5/-/- 2*2:infantry-regiment 0:anti-tank-company 1:artillery-regiment
  tank-regiment-3sp/3/-/- 5*1:tank-battalion
  tank-regiment/2/-/- 3*1:tank-battalion
  bersaglieri-regiment/2/-/- 2*1:bersaglieri-battalion 1:bersaglieri-motorcycle-battalion|bersaglieri-battalion
  infantry-regiment/2/-/- 3*1:infantry-battalion
  cavalry-regiment/2/-/- 3*1:cavalry-battalion
  sahara-detachment/2/-/- 2*1:infantry-battalion 1:infantry-battalion|cavalry-battalion 1:machinegun-battalion 0:motorised-machinegun-company 1:artillery-battalion
  recam/2/-/- 1:armoured-car-battalion 0:motorised-machinegun-company 1:artillery-regiment 1:engineer-battalion
  5-leichte-panzer-division/5/-/- 2:armoured-regiment 2*1:infantry-battalion 1:tank-destroyer-battalion 1:anti-tank-battalion 1:artillery-unit 1:heavy-aa-unit 1:light-aa-unit 1:armoured-recce-battalion 1:engineer-battalion
  21-panzer-division/5/-/- 2:armoured-regiment 2:infantry-regiment 1:tank-destroyer-battalion 1:anti-tank-battalion 2*1:artillery-unit 1:heavy-aa-unit 1:light-aa-unit 1:armoured-recce-battalion 1:engineer-battalion
  15-panzer-division/5/-/- 2:armoured-regiment 3:15-infantry-brigade 1:tank-destroyer-battalion 2:artillery-group 1:armoured-recce-battalion 1:engineer-battalion
  90-leichte-afrika-division/5/-/- 2*2:infantry-regiment 2*1:infantry-battalion 1:anti-tank-battalion 1:artillery-unit 1:armoured-recce-battalion 1:engineer-battalion
  164-leichte-afrika-division/5/-/- 3*2:infantry-regiment 1:anti-tank-battalion 2:artillery-group 1:light-aa-unit 1:armoured-recce-battalion 1:engineer-battalion
  armoured-regiment/2/-/- 2*1:tank-battalion
  15-infantry-brigade/3/-/- 3*2:infantry-regiment
  ramcke-brigade/3/-/- 4*1:infantry-battalion 1:heavy-weapons-parachute-battalion
  infantry-regiment/2/-/- 3*1:infantry-battalion
  288-sonderverband/2/-/- 3*1:infantry-battalion 1:anti-tank-battalion 0:engineer-company
  361-afrika-regiment/2/-/- 2*1:infantry-battalion 1:artillery-unit
`.trim().split(/\n\s*/), r => {
  const header = [r.parent,r.sp,r.type ?? '-',band(r.turns)].join('/')
  const symbols = r.components.map(c => (c.count > 1 ? c.count + '*' : '') + (c.sp ?? '-') +
    ':' + (c.unit ?? c.any_of.join('|')) + (c.type ? '-' + c.type : ''))
  return [header,...symbols].join(' ')
})
check('formation-organisation','R-142',organisation.part_slots,{
  'artillery-group':{parts:3,min:3},'artillery-regiment':{parts:3,min:1},'anti-tank-battalion':{parts:3,min:1},
})
for (const [i,r] of organisation.rows.entries()) {
  check('formation-organisation',['nation',i+1],r.nation,i < 16 ? 'cw' : i < 28 ? 'it' : 'de')
  for (const [j,c] of r.components.entries()) {
    check('formation-organisation',['R-141',i+1,j+1],c.counts_for_shell,c.sp >= (r.sp === 5 ? 2 : 1))
  }
}


// Air and Logistics rules pp. 19–20, §48. Chart order labels the seven
// organisation choices. It does not force their play order (R-030).
const sequence = table('logistics-sequence').rows
rows('logistics-sequence',words(`
  initiative-determination
  strategic-air-planning air-designation axis-malta-availability strategic-mission-assignment malta-raid
  naval-convoy convoy-schedule convoy-resolution convoy-reconnaissance convoy-lane-assignment convoy-bombing
  stores-expenditure
  operations-stage initiative-declaration weather organisation water-distribution reorganisation attrition
  construction training supply-distribution tactical-shipping arrival cw-fleet fleet-assignment fleet-repair
  land-support-air mission-assignment mission-deployment air-to-air-combat flak mission-completion return-to-base
  tactical-maintenance reserve-designation movement-combat movement breakdown combat reserve-release
  truck-convoy rail repair towing maintenance patrol
  strategic-air-recovery air-return-to-base aircraft-maintenance end-of-turn
`),r => r.name)
const stages = [['I',1],['II',5],['III',6],['IV',1],['V',35],['VIII',3],['IX',1]]
  .flatMap(([name,n]) => Array(n).fill(name))
for (const [i,r] of sequence.entries()) {
  const n = i + 1
  const actor = [4,6,8].includes(n) ? 'axis' : [10,26,27,28].includes(n) ? 'cw' :
    [15,16].includes(n) ? 'initiative-holder' : n >= 37 && n <= 48 ? 'player-a' : 'both'
  const airOnly = ['II','VIII'].includes(stages[i]) || [10,11].includes(n) || n >= 29 && n <= 36
  check('logistics-sequence', n, [r.order,r.stage,r.actor,r.frequency,r.air_game_only,r.logistics_game_only],
    [n,stages[i],actor,stages[i] === 'V' ? 'stage' : 'turn',airOnly,[13,18,20].includes(n)])
}


// §§4.43a–b after E-035. Turn.stage, Italian or German if Axis, plus
// arrivals or minus withdrawals, number of named OA counters, then trucks
// L/M/H, withdrawal truck value / motorisation, or @return transport source.
// GT 36.3 combines two printed CW lots. GT 20.2 includes Rommel per R-135.
// Recovery crews appear in notes, the Tiger convoy has no OA counters.
const reinforcement = 'reinforcement-schedule'
const track = table(reinforcement)
const events = [...track.rows,...track.unplaced].sort((a,b) => a.game_turn - b.game_turn || a.opstage - b.opstage)
const eventDate = r => r.game_turn + '.' + r.opstage
function event(r) {
  const nation = r.side === 'cw' ? '' : r.units[0]?.startsWith('unit:it:') ? 'i' : 'g'
  const cargo = r.trucks ? [r.trucks.light,r.trucks.medium,r.trucks.heavy].map(n => n ?? 0).join('/') :
    r.transport ? [r.transport.truck_value,r.transport.motorisation].join('/') :
    r.transport_from ? '@' + r.transport_from.map(eventDate).join(',') : ''
  return eventDate(r) + nation + (r.kind === 'withdraws' ? '-' : '+') + r.units.length + (cargo ? ':' + cargo : '')
}
const tracks = {
  cw: words(`
    1.3+1 2.3+3 3.3+1 4.3+1 5.1+1:5/20/0 6.3+1:25/85/5 7.1+1 8.3+1 9.2+1:28/74/15 9.3+1
    11.1+2 11.2+1 12.3+2 13.1+1:10/25/6 13.3-1:10/10 14.3+1:12/30/10 14.3-1:23/20
    15.1+4:4/72/13 15.2+1 15.2-1:16/12 16.1+1 19.2+1 20.3+4:10/25/6 21.2+2:10/34/6
    23.3+1:10/25/0 23.3-1:40/30 25.1-1:10/10 25.2-1:25/15 26.1-1:20/20 27.1+1 27.2-1:78/50
    28.1+1 28.2-1:20/20 28.2+1:0/4/0 28.3+1:30/74/16 29.2+1 29.3+7 30.1+1 30.1+1:4/6/1
    30.2+1 30.2+1:4/6/1 31.1+2 31.1+1:6/6/0 31.1+1:@23.3 32.1+4:10/34/5 32.2+1 32.3+0
    33.1+1 35.1+5:5/25/6 35.1+1:@25.1,25.2 36.1+1:0/20/4 36.1-1:32/30 36.2+1
    36.3+3:18/64/7 36.3-2:20/20 37.2+1:10/34/6 38.1+4:20/68/12 38.2+1:10/25/5 38.2-2:15/15
    38.3+4:0/4/5 40.1+1:9/25/5 40.1-1:20/20 40.3+2:10/25/5 41.2+3 41.3+1 42.3+1
    43.1+2 43.2+2 43.3+2 44.2+6 44.2-1:38/32 44.3+1:10/34/6 45.1+5 46.1-1:56/40
    46.3-1:27/20 47.1+1 47.2+2 48.2+2 49.2-1:67/47 50.1+1 50.1-1:39/30 50.2+1
    50.2+1:@36.3 50.3+1 51.1+1 51.2+1:5/30/6 51.3+2 51.3+2:@38.2 52.1+1 53.1+1
    53.2-1:33/21 54.1+1:@40.1 54.2-1:33/21 55.1+1 56.2+1 56.3+1:2/2/0 58.2+2
    58.3+2:10/30/6 58.3+1:@44.2 59.2+2 59.3+1:8/30/6 60.1+2 60.3+3 62.2+5:10/15/3
    63.1+1 63.1-1:25/20 63.3+2 64.2-1:20/15 65.1+1:2/10/0 65.3+1:0/5/0 66.1+1 67.1-1:3/2
    68.3+3:1/8/5 69.1+1:8/30/3 69.2+3:8/30/5 69.3+1:8/20/5 70.1+1 70.2-1:50/40 72.2-1:107/90
    73.1+2:10/27/5 73.1-1:20/20 73.2+1 73.3+1:7/24/5 75.1+1 75.1-1:22/20 75.3+4:5/14/2
    75.3+3:10/27/6 76.2+1:@64.2 76.3+1 79.1+1 79.2+1 80.2+2:8/30/5 80.3+1 81.3+1
    82.2+1:2/15/3 82.3+2:4/30/6 83.3+2 84.1+1 84.2+1 84.3+1 85.1+2 85.2+1:@72.2
    86.1+3:7/24/2 86.3+1:@49.2,53.2,54.2 87.2+1 87.3+3:8/36/8 88.1+1:7/36/8 88.1-1:30/25
    89.1+1 89.2+1:2/10/0 89.3+2 90.1+1:10/35/0 90.2+1:22/73/20 92.2+4:27/102/19 92.3+3
    93.1+6:8/28/6 93.2-3:22/18 94.1+1:2/10/0 94.2+1 95.1+1 95.2+4 97.2-1:26/21 98.1+1
    99.1+2:4/0/0 100.2-1:40/30 108.1-1:125/90 110.1-1:7/3 110.3-1:33/26
  `),
  axis: words(`
    9.2i+1 10.1i+1 10.2i+1 10.3i+1:10/35/15 11.1i+1:2/25/3 12.1i+1:10/35/15 12.2i+1 13.3i+2
    15.2i+2 17.3i+1 18.1i+3:25/40/5 20.2g+2 21.1g+2:0/40/0 21.1i+1:10/95/15 21.2g+1
    21.2i+3:15/40/10 21.3g+1 22.1g+1 22.2g+2:10/0/10 22.2i+2:25/30/0 22.3g+2 23.1g+1
    24.1i+2:10/30/10 24.2g+3:0/10/0 24.3g+3 25.1g+2 25.1i+2:10/45/5 25.2g+1 25.3g+1:0/40/0
    26.1g+1:10/0/5 26.1i+4 27.1g+1 27.2g+2 27.3g+0:0/40/0 28.1g+4 28.2g+0:25/0/0 28.3g+1
    29.1g+1 29.2g+1:0/0/20 29.3g+1:0/40/0 30.1g+1 30.2g+5 31.1g+0:0/20/0 31.2g+4 31.3g+1
    32.1g+1 32.3g+2:0/25/10 33.1g+1:0/20/0 33.3g+1:0/10/0 34.1g+1 34.2g+2 34.3g+1 35.2g+1
    35.3g+1 36.2g+1 37.1g+2 38.2g+0:0/0/5 39.1g+2 40.3g+1 43.1g+1 43.2g+0:0/15/0
    44.2g+1:10/10/0 45.1g+1 45.1i+1:0/10/0 49.3g+2 50.3i+1:10/65/5 51.3i+1 52.3g+1
    55.1i+3 55.3i+1 58.1g+1 59.2g+2 59.2i+1 60.3g+1 61.1g+2 62.3i+3:40/50/0 66.1g+1
    66.2g+2 66.3g+2 67.1g+1 68.1g+1 68.2g+1 70.2g+1 70.2i+1:0/5/0 71.3g+1 71.3i+3
    74.1g+1 76.2g+1:5/18/4 76.3g+1 80.2g+1 82.2g+1 85.1g+1 86.2g+2 87.2g+1 88.2g+1
    89.2g+1 89.3g+1 90.2i+1 91.1g+3 91.3g+1 92.1g+1 92.1i+1 92.2g+2 92.2i+1:5/45/0 92.3g+1
    93.1g+3:0/30/0 93.2g+1:10/30/0 93.3g+2 94.1g+1 94.2g+1:0/25/20 94.2i+1:5/30/5 94.3i+1
    95.1g+1 95.3g+1:0/25/0 96.1g+0:10/0/10 97.1i+1:5/20/0 97.2i+1 97.3g+1 99.2i+1:0/15/0
  `),
}
for (const [side,expected] of Object.entries(tracks)) {
  const entries = events.filter(r => r.side === side)
  check(reinforcement,side,entries.length,expected.length)
  expected.forEach((value,i) => check(reinforcement,[side,i+1],entries[i] && event(entries[i]),value))
}
check(reinforcement,'separate stock entries',track.unplaced.map(eventDate),words('32.3 27.3 28.2 31.1 38.2 43.2 96.1'))
for (const [field,expected] of [
  ['less',`15.2:5-in-hq,7-in-hq 25.2:4-nz-hq,5-nz-hq,4-nz-fld,6-nz-fld 27.2:16-aus-hq,17-aus-hq
           28.3:7-in-hq,11-in-hq 46.3:10-in-hq,29-in-hq 49.2:20-aus,26-aus 70.2:16th-infantry-bde-hq`],
  ['hq_only',`36.3:70th-infantry-div-hq 67.1:7th-armored-bde-hq 75.3:5-indian-div-hq
              97.2:22-gds 110.1:10-armd-div-hq`],
]) {
  check(reinforcement,field,events.filter(r => r[field]).map(r =>
    eventDate(r) + ':' + r[field].map(id => id.slice(8)).join(',')),words(expected))
}
check(reinforcement,'97.2',events.filter(r => r.pick).map(r => [eventDate(r),r.pick]),[
  ['97.2',{count:3,fills:'infantry-battalion'}],
])
// R-100 schedule dates, E-035 inserts, R-135 and four OA aliases.
for (const [date,counter] of [
  ['20.3','cw:22-gds'],['22.1','de:5-pz-regt-hq'],['22.2','de:i-5-pz-bn'],['24.2','de:ii-5-pz-bn'],
  ['25.3','de:2-mg-bn'],['28.2','cw:42-rtr'],['43.1','cw:102nd-anti-tank-regt'],['51.2','cw:22-armd-bde-hq'],
  ['56.2','cw:78-fld'],['64.2','cw:32-army-tank-bde-hq'],['65.3','cw:1-marine'],['76.2','cw:32-army-tank-bde-hq'],
  ['82.2','de:190-arty-regt'],['93.3','de:164-200-pi-bn'],['94.2','de:165-aufkl-bn'],
  ['99.2','it:57th-bersaglieri-mitrg-coy'],['20.2','de:rommel'],
]) {
  const hit = events.filter(r => eventDate(r) === date && r.units.includes('unit:' + counter))
  check(reinforcement,[date,counter],hit.map(r => r.kind),[date === '64.2' ? 'withdraws' : 'arrives'])
}
// Compare every first-arrival reference against its independent OA record.
// The nine disagreements here are in the original printing, including the
// battalion listed at 65.1 in its OA and 65.3 in the schedule (R-100).
const rosters = new Map()
for (const nation of ['it','de','cw']) {
  const path = new URL('../data/oa/' + nation + '.json',import.meta.url)
  for (const formation of JSON.parse(readFileSync(path,'utf8')).formations) {
    for (const unit of formation.units) rosters.set(unit.id,unit)
  }
}
const oaDifferences = []
for (const row of events) {
  for (const id of row.units) check(reinforcement,id,rosters.has(id),true)
  if (row.kind === 'withdraws' || row.notes?.includes('returns after withdrawal')) continue
  for (const id of row.units) {
    const date = rosters.get(id)?.arrives
    const printed = date && typeof date === 'object' ? eventDate(date) : '-'
    if (printed !== eventDate(row)) oaDifferences.push([id.slice(5),printed,eventDate(row)])
  }
}
check(reinforcement,'R-100 OA vs schedule',oaDifferences,[
  ['cw:22-gds','-','20.3'],['de:5-pz-regt-hq','21.2','22.1'],['de:i-5-pz-bn','22.1','22.2'],
  ['de:ii-5-pz-bn','22.2','24.2'],['de:2-mg-bn','24.2','25.3'],['cw:102nd-anti-tank-regt','45.1','43.1'],
  ['cw:22-armd-bde-hq','20.3','51.2'],['cw:78-fld','56.1','56.2'],['cw:1-marine','65.1','65.3'],
])
check(reinforcement,'September §4.44b(3) company',events.filter(r => r.units.includes('unit:cw:1-fr-mtr-marine')),[])

const catalog = readdirSync(new URL('../data/tables/',import.meta.url))
  .filter(name => name.endsWith('.json')).map(name => name.slice(0,-5))
for (const name of catalog) if (!counts.has(name)) errors.push({name,reason:'No table audit'})
const total = [...counts.values()].reduce((a,b) => a + b, 0)
if (process.argv.includes('--verbose')) for (const [name,n] of [...counts].sort()) console.log(name, n)
console.log(counts.size + ' tables, ' + total + ' comparisons, ' + errors.length + ' mismatches')
if (errors.length) {
  console.error(JSON.stringify(errors.slice(0,25), null, 2))
  process.exitCode = 1
}
