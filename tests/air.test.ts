import assert from 'node:assert/strict'
import test from 'node:test'
import type { Game, Phase, Side } from '../src/model.ts'
import { act, advance, fixture } from '../src/testing.ts'
import { transition } from '../src/engine.ts'
import { air, capacity, damageBase, flying, grounded, shootDown, strafePlane, transferRange } from '../src/rules/air.ts'
import { makeUnit, spend } from '../src/units.ts'
import { air as commander, airDistance, airRoute, getFlightPath } from '../src/play/air.ts'
import { locateConvoy } from '../src/rules/shipping.ts'
import { createMatch, replay } from '../src/index.ts'
import { aircraftCard } from '../src/setup/skies.ts'
import { movement } from '../src/play/movement.ts'

function add(s: Game, side: Side = 'cw', ids = ['H'], card = {}, field = {}) {
  const base = side + '-base'
  const squadron = side + '-q'
  const nation = side === 'cw' ? 'cw' : 'german'
  const location = side === 'cw' ? 'C1010' : 'C1020'
  s = act(s, 'air.base', side, { id: base, hex: location, ...field })
  s = act(s, 'air.squadron', side, { id: squadron, base, nation, kind: 'fighter' })
  return act(s, 'air.add', side, {
    ids, squadron, kind: 'fighter', model: side === 'cw' ? 'Hurricane' : 'Bf109F',
    tacAir: 6, range: 40, maneuver: 30, capabilities: ['capO','capD','strafing','scramble'], ...card,
  })
}
function until(s: Game, phase: Phase) {
  for (let i = 0; i < 150 && s.phase !== phase; i++) s = advance(s)
  assert.equal(s.phase, phase)
  return s
}
function plan(s: Game, data = {}, side: Side = 'cw') {
  return act(s, 'air.assign', side, {id: 'patrol', planes:['H'], mission: 'capD', target: 'C1013', distance: 5, ...data})
}
const flight = (s: Game, id = 'H') => s.registers.air.planes[id]
const names = (n: number) => Array.from({ length:n }, (_, i) => 'H' + i)
function maintain(s: Game, service: string, data = {}) {
  return act(s, 'air.maintain', 'cw', {provider:'cw-q', planes:['H'], service, ...data})
}

test('§§34–36 validate class, air region, ownership, capacity and identities transactionally', () => {
  assert.throws(() => add(fixture('setup', {mode:'land'})), /unavailable/)
  assert.throws(() => add(fixture('setup'), 'axis', ['H'], {}, {region:'malta'}), /other side/)
  assert.throws(() => add(fixture('setup'), 'cw', ['H','H']))
  assert.throws(() => add(fixture('setup'), 'cw', ['H'], {kind:'boat'}), /water base/)
  assert.throws(() => add(fixture('setup'), 'cw', ['H'], {kind:'bomber'}), /class mismatch/)
  assert.throws(() => add(fixture('setup'), 'cw', ['H'], {}, {kind:'strip',level:2}), /capacity/)
  const s = add(fixture('setup'))
  assert.equal(s.units['cw-q'].kind,'sgsu')
  assert.equal(s.units['cw-q'].stacking,0)
  assert.throws(() => act(s,'air.base','cw',{id:'other',hex:'C1010'}), /Duplicate facility/)
  const b = act(s,'air.base','cw',{id:'water',hex:'C1010',kind:'basin'})
  assert.equal(capacity(b,b.registers.air.bases.water),3)
  s.phase = 'airAssignment'
  assert.throws(() => plan(s,{},'axis'), /friendly/)
  assert.throws(() => plan(s,{planes:['H','unknown']}))
  assert.equal(flight(s).flight,null)
})

test('§35.23 corrected British 12+4 limit, July 1941 expansion and reserve restrictions', () => {
  const s = add(fixture('setup'), 'cw', names(16))
  assert.equal(flight(s,'H11').reserve,false)
  assert.equal(flight(s,'H12').reserve,true)
  assert.throws(() => add(fixture('setup'), 'cw', names(17)), /full/)
  const later = add(fixture('setup',{turn:39}),'cw',names(24))
  assert.equal(flight(later,'H17').reserve,false)
  assert.equal(flight(later,'H18').reserve,true)
  s.phase = 'airAssignment'
  assert.throws(() => plan(s,{planes:names(13)}), /ceiling/)
  assert.throws(() => act(s,'air.assign','cw',{id:'sc',planes:['H12'],mission:'scramble'}), /reserve/)
  assert.ok(plan(s,{planes:['H15']}).registers.air.planes.H15.flight)
})

test('§§37,39 the assignment, deployment and return lifecycle consumes fuel and refit at takeoff', () => {
  let s = add(fixture('setup'))
  s.phase = 'airAssignment'
  assert.throws(() => plan(s,{distance:41}), /out of range/)
  assert.throws(() => plan(s,{distance:1}), /shorter than/)
  assert.throws(() => plan(s,{mission:'recon'}), /capability/)
  s = plan(s)
  assert.ok(grounded(flight(s)) && flight(s).fueled)
  assert.throws(() => plan(s,{id:'another'}), /already assigned/)
  s = advance(s)
  assert.equal(s.phase,'airDeployment')
  assert.equal(flying(s).length,1)
  assert.equal(flight(s).fueled,false)
  assert.equal(flight(s).refitted,false)
  s = until(s,'airMaintenance')
  assert.equal(flight(s).flight,null)
  assert.ok(grounded(flight(s)))
  assert.equal(flight(s).base,'cw-base')
  assert.throws(() => maintain(s,'fuel'), /insufficient/)
  assert.equal(flight(s).fueled,false)
})

test('§59.36 first-stage maintenance is skipped even for a late scenario start', () => {
  for (const [scenario,turn,stage] of [['campaign',1,1],['crusader',57,3]] as const) {
    let s = add(fixture('setup',{scenario,turn,stage}))
    s.phase = 'airAssignment'
    s = until(plan(s),'airReturn')
    assert.equal(advance(s).phase,'reserve')
    assert.throws(() => maintain(s,'refit',{die:1}), /unavailable/)
  }
})

test('§§38.23–38.39 refuel and refit debit separate resources, round up and forbid retry', () => {
  let s = add(fixture('setup'),'cw',names(4),{fuelRate:2})
  s = act(s,'supply.add','cw',{id:'s',kind:'dump',hex:'C1010',stock:{fuel:8,stores:1}})
  s.phase = 'airAssignment'
  s = until(plan(s,{planes:names(4)}),'airMaintenance')
  s = maintain(s,'fuel',{planes:names(4)})
  assert.equal(s.depots.s.stock.fuel,0)
  assert.equal(s.depots.s.stock.stores,1)
  assert.throws(() => maintain(s,'fuel',{planes:names(4)}), /duplicate/)
  s = maintain(s,'refit',{planes:names(4),die:4})
  assert.deepEqual(names(4).map(key => flight(s,key).refitted),[true,true,true,false])
  assert.equal(s.depots.s.stock.stores,0)
  assert.throws(() => maintain(s,'refit',{planes:['H3'],die:1}), /duplicate/)
  assert.throws(() => maintain(s,'bombs',{planes:['H1']}), /cannot load/)
  assert.deepEqual(JSON.parse(JSON.stringify(s)),s)
})

test('§47.2 aircraft consume simplified supply per squadron, even with staggered refueling', () => {
  let s = add(fixture('setup',{mode:'air'}),'cw',names(4))
  s = act(s,'supply.add','cw',{id:'s',kind:'regular',hex:'C1010',stock:{fuel:5,ammo:3}})
  s.phase = 'airAssignment'
  s = until(plan(s,{planes:names(4)}),'airMaintenance')
  s = maintain(s,'fuel',{planes:names(2)})
  s = maintain(s,'fuel',{planes:['H2','H3']})
  assert.equal(s.depots.s.stock.fuel,4)
  s = maintain(s,'refit',{planes:names(4), individual:[[2,6],[2,5],[3,6],[2,2]]})
  assert.deepEqual(names(4).map(key => flight(s,key).refitted),[true,true,false,true])
})

test('§§37.22,38.37 prevent bad-weather missions and rework 20% of grounded planes per hex', () => {
  let s = add(fixture('setup'),'cw',names(6))
  s.phase = 'stormLocation'
  s.storm = 'sand'
  s = transition(s,{type:'locate',actor:'axis',die:2})
  assert.equal(names(6).filter(key => !flight(s,key).refitted).length,2)
  s.phase = 'airAssignment'
  assert.throws(() => plan(s,{planes:['H5']}), /storm/)
  s = add(fixture('setup'),'cw',['H'],{},{delta:true})
  s.weather.C = 'sand'
  s.phase = 'airAssignment'
  assert.ok(plan(s,{targetDelta:true}))
  s.weather.C = 'rain'
  assert.throws(() => plan(s,{targetDelta:true}), /storm/)
})

test('§§40.3–4 missed scramble consumes fuel, standby does not, squadron has a single target', () => {
  let s = add(add(fixture('setup'),'cw',names(2)),'axis',['X'])
  s.phase = 'airAssignment'
  s = act(s,'air.assign','cw',{id:'intercept',planes:names(2),mission:'scramble'})
  s = advance(plan(s,{id:'attack',planes:['X'],mission:'capO',distance:8,target:'C1014'},'axis'))
  assert.equal(flying(s).length,1)
  assert.throws(() => act(s,'air.scramble','cw',{squadron:'cw-q',target:'C1015',distance:5,die:1,clearRoute:true}), /intercept/)
  const stayed = advance(s)
  assert.ok(flight(stayed,'H0').fueled && !flight(stayed,'H0').flight)
  const attempt = {squadron:'cw-q',target:'C1014',distance:4,die:6,clearRoute:true}
  const missed = act(s,'air.scramble','cw',attempt)
  assert.ok(!flight(missed,'H0').fueled && !flight(missed,'H1').refitted)
  assert.equal(flight(missed,'H1').flight?.status,'aborted')
  assert.throws(() => act(missed,'air.scramble','cw',attempt), /No scramble/)
  const intercepted = act(s,'air.scramble','cw',{...attempt,die:5})
  assert.equal(flying(intercepted).length,3)
})

test('§§39.3,40.26 withdrawal depends on opposing CAP, weapons use and relative maneuver', () => {
  let s = add(add(fixture('setup'),'cw',['H'],{maneuver:19}),'axis',['X'])
  s.phase = 'airAssignment'
  s = advance(advance(plan(plan(s),{id:'hostile',planes:['X'],mission:'capO',distance:7},'axis')))
  assert.throws(() => act(s,'air.abort','axis',{planes:['X']}), /committed/)
  assert.throws(() => act(s,'air.abort','cw',{planes:['H']}), /too fast/)
  flight(s).maneuver = 20
  const escaped = act(s,'air.abort','cw',{planes:['H']})
  assert.equal(flight(escaped).flight?.status,'aborted')
  assert.ok(!flight(escaped).fueled)
  flight(s).flight!.engaged = true
  assert.throws(() => act(s,'air.abort','cw',{planes:['H']}), /committed/)
})

test('§42.14 a fueled unrefitted aircraft may transfer at double range, and needs refit afterward', () => {
  let s = add(fixture('setup'),'cw',['H'],{range:5,refitted:false})
  s = act(s,'air.base','cw',{id:'forward',hex:'C1020'})
  s.phase = 'airAssignment'
  assert.throws(() => plan(s), /not ready/)
  const transfer = {mission:'transfer',target:'C1020',distance:10,destination:'forward'}
  assert.throws(() => plan(s,{...transfer,distance:11}), /range/)
  s = until(plan(s,transfer),'airMaintenance')
  assert.equal(flight(s).base,'forward')
  assert.ok(!flight(s).refitted && !flight(s).fueled)
  assert.throws(() => maintain(s,'refit',{die:1}), /current base/)
})

test('§37.23 original field, diversion, and crash recovery are mutually exclusive', () => {
  let s = add(fixture('setup'))
  s = act(s,'air.base','cw',{id:'forward',hex:'C1020'})
  s.phase = 'airAssignment'
  s = until(plan(s),'airReturn')
  const alternate = {planes:['H'],alternate:'forward',distance:7}
  assert.throws(() => act(s,'air.return','cw',alternate), /Must return/)
  damageBase(s,s.registers.air.bases['cw-base'],6)
  assert.throws(() => advance(s), /diversion/)
  assert.equal(flight(act(s,'air.return','cw',alternate)).base,'forward')
  const crash = act(s,'air.crash','cw',{plane:'H',noAlternative:true,die:3,nearest:'forward'})
  assert.equal(flight(crash).damage,'crashed')
  assert.equal(flight(crash).available,6)
  const loss = act(s,'air.crash','cw',{plane:'H',noAlternative:true,die:4})
  assert.equal(flight(loss),undefined)
})

test('§§34.83,40.1,45.6 pilots cannot double fly, and bailouts use the same recovery roll', () => {
  let s = add(fixture('setup'),'cw',['H','J'],{},{hex:'Cairo'})
  s = act(s,'air.pilot','cw',{id:'ace',squadron:'cw-q',model:'Hurricane',rating:3})
  s.phase = 'airAssignment'
  assert.throws(() => plan(s,{planes:['H','J'],pilots:{H:'ace',J:'ace'}}), /unavailable/)
  s = advance(plan(s,{pilots:{H:'ace'}}))
  assert.equal(flight(s).pilot,3)
  shootDown(s,flight(s))
  strafePlane(s,flight(s,'J'))
  s = until(s,'airMaintenance')
  assert.throws(() => advance(s), /pilot survival/)
  const recovered = act(s,'air.repair','cw',{plane:'H',provider:'cw-q',die:1})
  assert.equal(flight(recovered).available,7)
  assert.equal(recovered.registers.air.pilots.ace.available,7)
  assert.throws(() => maintain(recovered,'fuel'), /unavailable/)
  const bailed = act(s,'air.repair','cw',{plane:'H',provider:'cw-q',die:2})
  assert.equal(flight(bailed),undefined)
  assert.equal(bailed.registers.air.pilots.ace.available,7)
  assert.equal(flight(advance(bailed),'J'),undefined)
  const dead = act(s,'air.repair','cw',{plane:'H',provider:'cw-q',die:3})
  assert.equal(dead.registers.air.pilots.ace,undefined)
})

test('§§33,39.16 strategic designation binds the whole squadron through all land support stages', () => {
  let s = add(fixture('setup'),'axis',['X','Y'],{},{region:'italy',hex:'Italy'})
  s.phase = 'airDesignation'
  s = act(s,'air.designate','axis',{squadrons:['axis-q'],role:'strategic'})
  s = until(s,'convoyLanes')
  s = plan(s,{id:'cover',planes:['X'],target:'2',mission:'capO',distance:25},'axis')
  s = advance(s)
  assert.equal(flying(s)[0].flight?.theater,'convoy')
  s = until(s,'airAssignment')
  assert.equal(flying(s).length,0)
  assert.throws(() => plan(s,{planes:['Y']},'axis'), /designation/)
  s.phase = 'strategicReturn'
  s = advance(s)
  assert.ok(grounded(flight(s,'X')) && !flight(s,'X').fueled)
  s = act(s,'air.maintain','axis',{planes:['X'],provider:'axis-q',service:'fuel'})
  assert.ok(flight(s,'X').fueled)
  s = advance(advance(s))
  assert.equal(s.registers.air.squadrons['axis-q'].role,'support')
})

test('§§44.23–29 Malta commitment creates temporary aircraft and never refunds a cancelled raid', () => {
  let s = add(fixture('setup',{turn:27,scenario:'tobruk'}),'axis',['X','Y'],{},{region:'sicily',hex:'Sicily'})
  s = act(s,'air.base','cw',{id:'Malta',region:'malta',hex:'Luqa'})
  s.phase = 'airDesignation'
  s = act(s,'air.designate','axis',{squadrons:['axis-q'],role:'strategic'})
  s = advance(s)
  const roll = {level:3,dice:[3,3]}
  s = act(s,'air.commit','axis',roll)
  assert.deepEqual(s.registers.air.commitment?.aircraft.Bf109F,{own:1,extra:2})
  assert.throws(() => act(s,'air.commit','axis',roll), /already/)
  s = advance(s)
  const raid = {id:'escort',target:'Luqa',distance:15,mission:'capD'}
  assert.throws(() => plan(s,{...raid,planes:['X','Y']},'axis'), /allowance/)
  s = plan(s,{...raid,planes:['X','Malta-1','Malta-2']},'axis')
  s = advance(s)
  assert.equal(flying(s).length,3)
  shootDown(s,flight(s,'Malta-1'))
  s = advance(s)
  assert.deepEqual(Object.keys(s.registers.air.planes),['X','Y'])
  assert.equal(flight(s,'X').damage,'shot')
  assert.equal(s.registers.air.maltaUses[2],1)
})

test('§§44.13,60.46,61.34 one weekly construction roll per Maltese base and start limits', () => {
  let s = fixture('setup')
  for (const key of ['A','B']) s = act(s,'air.base','cw',{id:key,region:'malta',hex:key,level:2})
  s.phase = 'construction'
  const build = (g: Game, base: string) => act(g,'air.rebuild','cw',{base,die:6})
  assert.throws(() => build(s,'A'), /not yet/)
  s.turn = 3
  s = build(build(s,'A'),'B')
  assert.equal(s.registers.air.bases.A.level,4)
  assert.throws(() => build(s,'A'), /once/)
  s.turn = 26
  s.scenario = 'fox'
  assert.throws(() => build(s,'B'), /not yet/)
})

function transport() {
  let s = act(fixture('setup'),'air.base','cw',{id:'base',hex:'E1121'})
  s = act(s,'air.base','cw',{id:'goal',hex:'E1125'})
  s = act(s,'air.squadron','cw',{id:'lift',base:'base',nation:'cw',kind:'transport'})
  s = act(s,'air.add','cw',{ids:['a','b'],kind:'transport',model:'Dakota',squadron:'lift',
    range:12,transportToe:1,transportTons:4,capabilities:['transport','drop']})
  s.units.foot = makeUnit('cw',{id:'foot',kind:'infantry',hex:'E1121',toe:2,cpa:10})
  s.phase = 'declaration'
  air.enter!(s)
  s.phase = 'airAssignment'
  return s
}
const lift = {id:'cargo',planes:['a','b'],target:'E1125',distance:4,mission:'transport',destination:'goal',cargo:{unit:'foot'}}
const zone = {terrain:'clear',inZoc:false,landmark:2,friendly:false,legalStack:true,enemyFree:true}
test('§42 payload capacity, successful transport, and casualties carried on the aircraft that was lost', () => {
  let s = transport()
  assert.throws(() => plan(s,{...lift,planes:['a']}), /capacity/)
  s = advance(plan(s,lift))
  shootDown(s,flight(s,'b'))
  assert.equal(s.units.foot.toe,1)
  s = until(s,'airReturn')
  assert.equal(s.units.foot.hex,'E1125')
  assert.equal(s.units.foot.cp,10)
  assert.throws(() => spend(s.units.foot,1), /transported by air/)
  assert.equal(flight(advance(s),'a').base,'base')
})

test('§42.47 erratum airdropped units spend 5 CP, cannot exceed CPA or repeat for 12 stages', () => {
  let s = transport()
  const drop = {id:'drop',planes:['a','b'],target:'E1125',distance:4,mission:'drop',zone,cargo:{unit:'foot',airborne:true}}
  assert.throws(() => plan(s,{...drop,zone:{...zone,inZoc:true}}), /drop zone/)
  s.registers.air.drops.foot = 3
  assert.throws(() => plan(s,drop), /eligible airborne/)
  s.registers.air.drops.foot = -9
  s = until(plan(s,drop),'airReturn')
  assert.equal(s.units.foot.cp,5)
  spend(s.units.foot,5)
  assert.throws(() => spend(s.units.foot,1), /CPA/)
})

test('§42.46 fuel cannot be dropped and ammunition lands immediately', () => {
  let s = transport()
  s.phase = 'setup'
  s = act(s,'supply.add','cw',{id:'from',kind:'dump',hex:'E1121',stock:{fuel:4,ammo:3}})
  s = act(s,'supply.add','cw',{id:'to',kind:'dump',hex:'E1125'})
  s.phase = 'airAssignment'
  const d = {id:'drop',planes:['a','b'],target:'E1125',distance:4,mission:'drop',zone}
  const c = {source:'from',destination:'to',resource:'ammo',amount:2}
  assert.throws(() => plan(s,{...d,cargo:{...c,resource:'fuel'}}), /ammunition and stores/)
  assert.throws(() => plan(s,{...d,cargo:c}), /stage start/)
  s.phase = 'declaration'
  air.enter!(s)
  s.phase = 'airAssignment'
  s = until(plan(s,{...d,cargo:c}),'airReturn')
  assert.equal(s.depots.from.stock.ammo,1)
  assert.equal(s.depots.to.stock.ammo,2)
})

test('§§35.12,35.27,37.35 adjacent movement forces an immediate opportunity before SGSU capture', () => {
  let s = add(fixture('setup'),'cw',['H','J'])
  s = act(s,'air.base','cw',{id:'alt',hex:'C1015'})
  s = act(s,'unit.add','axis',{id:'invader',hex:'C1008',kind:'infantry',toe:2,cpa:10,stock:{water:8,ammo:2}})
  s.phase = 'movement'
  s = act(s,'movement.move','axis',{unit:'invader',path:[{to:'C1009'}]})
  assert.throws(() => advance(s), /emergency flight/)
  s = transition(s,{type:'react',actor:'axis'})
  s = act(s,'air.threat','cw',{base:'cw-base',adjacent:true,escape:[
    {plane:'H',destination:'alt',distance:6,die:1},
    {plane:'J',destination:'alt',distance:6,die:4},
  ]})
  assert.throws(() => act(s,'air.threat','cw',{base:'cw-base',adjacent:true}), /immediate reaction/)
  s = advance(s)
  assert.equal(s.units['cw-q'].status,'eliminated')
  assert.equal(flight(s).base,'alt')
  assert.equal(flight(s).fueled,false)
  assert.equal(flight(s,'J'),undefined)
  assert.equal(s.registers.air.captured.J.by,'axis')
  assert.equal(s.registers.air.captured.J.after,7)
})

test('§37.31 erratum only major cities ignore adjacent enemy combat units', () => {
  for (const majorCity of [false,true]) {
    const s = add(fixture('setup'),'cw',['H'],{},{majorCity})
    s.units.enemy = makeUnit('axis',{id:'enemy',kind:'infantry',hex:'C1009',toe:2,cpa:10})
    s.phase = 'airAssignment'
    if (majorCity) assert.ok(flight(plan(s)).flight)
    else assert.throws(() => plan(s), /adjacent/)
  }
})

test('§§38.26,45.7 jettisoning tanks rules out a long return, with a reachable alternate checked', () => {
  let s = add(fixture('setup'),'cw',['H'],{range:4,extendedRange:8,extendedManeuver:20})
  s = act(s,'air.base','cw',{id:'alt',hex:'C1019'})
  s.phase = 'airAssignment'
  const range = {distance:7,target:'C1017'}
  assert.throws(() => plan(s,range), /out of range/)
  s = until(plan(s,{...range,tanks:true}),'airReturn')
  assert.equal(flight(advance(s)).base,'cw-base')
  flight(s).flight!.jettisoned = true
  assert.throws(() => advance(s), /diversion/)
  const alternate = {planes:['H'],alternate:'alt'}
  assert.throws(() => act(s,'air.return','cw',{...alternate,distance:5}), /range/)
  assert.throws(() => act(s,'air.return','cw',{...alternate,distance:1}), /shorter/)
  assert.equal(flight(act(s,'air.return','cw',{...alternate,distance:2})).base,'alt')
})

test('§42.33 a bombed-out airfield prevents unloading even after escorts have fought', () => {
  let s = advance(plan(transport(),lift))
  damageBase(s,s.registers.air.bases.goal,6)
  for (const p of flying(s)) p.flight!.engaged = true
  s = until(s,'airReturn')
  assert.equal(s.units.foot.hex,'E1121')
  assert.equal(s.units.foot.cp,0)
  assert.equal(flight(s,'a').flight?.status,'aborted')
  assert.equal(flight(advance(s),'a').base,'base')
})

test('§43.24 an African escort cannot be paired with a Cretan bombing raid in either order', () => {
  let s = add(fixture('setup',{turn:35}),'axis',['X'])
  s = act(s,'air.base','axis',{id:'crete',region:'crete',hex:'Crete'})
  s = act(s,'air.squadron','axis',{id:'KG',base:'crete',nation:'german',kind:'bomber'})
  s = act(s,'air.add','axis',{ids:['Y'],squadron:'KG',kind:'bomber',model:'He111',
    range:150,bombs:6,capabilities:['bombing']})
  s.phase = 'airAssignment'
  const escort = {id:'escort',planes:['X'],distance:7}
  const raid = {id:'raid',planes:['Y'],mission:'bombing',objective:'port',distance:140}
  for (const [first,second] of [[escort,raid],[raid,escort]]) {
    const assigned = plan(s,first,'axis')
    assert.throws(() => plan(assigned,second,'axis'), /Crete/)
  }
})

// Authoritative commands accept choices only. Internal test fixtures can still
// construct uncommon board positions without relying on a particular scenario.
function match(s: Game, seed = 42): Game {
  return { ...s, world:{ seed, draws:0, control:{} } }
}
function command(s: Game, name: string, side: Side, payload: unknown) {
  const play = commander.plays.find(p => p.name === name)!
  assert.ok(play?.phases.includes(s.phase))
  const draft = structuredClone(s)
  play.run(draft,side,payload)
  return draft
}
const capChoice = {id:'CAP',planes:['H'],mission:'capD',target:'C1013'}

test('R-168 the air chart uses one gateway at each end, the Malta inset and prohibited cells', () => {
  const s = match(fixture('airAssignment'))
  assert.equal(airDistance(s,'Tripoli','A4827'),88)
  assert.equal(airDistance(s,'A2629','Ismailia'),149)
  assert.equal(airDistance(s,'Crete','Ismailia'),114)
  assert.equal(airDistance(s,'Crete','A2703'),Infinity)
  assert.equal(airDistance(s,'M0802','C4321'),142)
  assert.equal(airDistance(s,'M0704','M0604'),0)
  assert.equal(airDistance(s,'M0704','2'),35)
  assert.equal(airDistance(s,'Crete','1'),Infinity)
  assert.equal(airDistance(s,'A4827','1'),126)
  assert.equal(airDistance(s,'B5925','1'),145)
  assert.equal(airDistance(s,'unknown','C1010'),Infinity)
  assert.equal(airDistance(s,'1','2'),Infinity)
})

test('§37 bot routes derive real hexes and weather, disallow distance or destination evidence', () => {
  const s = match(add(fixture('setup')))
  s.phase = 'airAssignment'
  for (const forged of [{distance:1},{targetDelta:true},{majorCity:false},{foo:123}]) {
    assert.throws(() => command(s,'air.assign','cw',{...capChoice,...forged}),/Unrecognized/)
  }
  assert.throws(() => command(s,'air.assign','cw',{...capChoice,target:'C9999'}),/Unknown target/)
  assert.throws(() => command(s,'air.assign','cw',{...capChoice,via:['C9900']}),/Waypoints/)
  const placed = command(s,'air.assign','cw',capChoice)
  assert.deepEqual(getFlightPath(placed,flight(placed)),['C1011','C1012','C1013'])
  assert.equal(flight(placed).flight!.distance,3)
  const via = command(s,'air.assign','cw',{...capChoice,via:['C1110']})
  assert.ok(flight(via).flight!.distance > 3)
  assert.ok(getFlightPath(via,flight(via)).includes('C1110'))
  s.weather.C = 'rain'
  assert.throws(() => command(s,'air.assign','cw',capChoice), /Storm/)
})

test('§§37.23,45.7 the return path is reversed, then a closure forces an automatic diversion', () => {
  let s = match(add(fixture('setup')))
  s = act(s,'air.base','cw',{id:'alternate',hex:'C1020'})
  s.phase = 'airAssignment'
  s = until(command(s,'air.assign','cw',capChoice),'airReturn')
  assert.deepEqual(getFlightPath(s,flight(s)),['C1012','C1011','C1010'])
  damageBase(s,s.registers.air.bases['cw-base'],6)
  commander.auto!(s)
  assert.equal(flight(s).base,'alternate')
  assert.equal(s.world!.draws,0)
  assert.ok(!s.world!.airRoutes)
  assert.equal(advance(s).phase,'airMaintenance')
})

test('§§37.23,38.34,45.66 recovery and refit use only deterministic match rolls', () => {
  let s = match(add(fixture('setup')))
  s = act(s,'supply.add','cw',{id:'stores',kind:'dump',hex:'C1010',stock:{stores:1}})
  s.phase = 'airAssignment'
  s = until(command(s,'air.assign','cw',capChoice),'airReturn')
  const crashed = structuredClone(s)
  damageBase(crashed,crashed.registers.air.bases['cw-base'],6)
  commander.auto!(crashed)
  assert.equal(crashed.world!.draws,1)
  assert.ok(!flight(crashed) || flight(crashed).damage === 'crashed')
  commander.auto!(s)
  s = advance(s)
  const d = {provider:'cw-q',planes:['H'],service:'refit'}
  assert.throws(() => command(s,'air.maintain','cw',{...d,die:1}), /Unrecognized/)
  const result = command(s,'air.maintain','cw',d)
  assert.deepEqual(command(s,'air.maintain','cw',d), result)
  assert.equal(result.world!.draws,1)
  assert.equal(result.depots.stores.stock.stores,0)
  assert.equal(command(s,'air.maintain','cw',{...d,individual:true}).world!.draws,2)
})

test('§40.33 scramble route avoids hostile blocking fighters, no exposed die or clear-route input', () => {
  let s = match(add(add(fixture('setup'),'cw',['H']),'axis',['X','Y']))
  s.phase = 'airAssignment'
  s = command(s,'air.assign','cw',{id:'standby',planes:['H'],mission:'scramble'})
  s = command(s,'air.assign','axis',{id:'hostile',planes:['X'],mission:'capO',target:'C1013'})
  s = command(s,'air.assign','axis',{id:'blocking',planes:['Y'],mission:'capO',target:'C1012'})
  s = advance(s)
  const d = {squadron:'cw-q',target:'C1013'}
  assert.throws(() => command(s,'air.scramble','cw',{...d,clearRoute:true}), /Unrecognized/)
  assert.throws(() => command(s,'air.scramble','cw',{...d,die:1}), /Unrecognized/)
  const out = command(s,'air.scramble','cw',d)
  assert.ok(!getFlightPath(out,flight(out)).includes('C1012'))
  assert.ok(flight(out).flight!.distance > 3)
  assert.equal(out.world!.draws,0)
  assert.equal(flight(out).fueled,true)
  assert.throws(() => command(out,'air.scramble','cw',d), /uncommitted/)
  commander.auto!(out)
  assert.equal(out.world!.draws,1)
  assert.ok(!flight(out).fueled)
})

test('§42.43 authorized airborne counters, landmarks, terrain and stacking come from OA and map', () => {
  let s = match(fixture('setup'))
  s = act(s,'air.base','axis',{id:'strip',hex:'C1010'})
  s = act(s,'air.squadron','axis',{id:'lift',kind:'bomber',nation:'italian',base:'strip'})
  s = act(s,'air.add','axis',{ids:['SM'],kind:'bomber',model:'SM81',squadron:'lift',
    range:90,transportToe:1,transportTons:2.5,paratroops:true,capabilities:['transport','drop']})
  const key = 'unit:de:i-kroh-bn'
  for (const id of [key,'ordinary']) s.units[id] = makeUnit('axis',{id,kind:'infantry',hex:'C1010',toe:1,cpa:10})
  s.phase = 'declaration'
  air.enter!(s)
  s.phase = 'airAssignment'
  const d = {id:'drop',mission:'drop',planes:['SM'],target:'C0806',cargo:{unit:key}}
  assert.throws(() => command(s,'air.assign','axis',{...d,zone}), /Unrecognized/)
  assert.throws(() => command(s,'air.assign','axis',{...d,cargo:{unit:'ordinary',airborne:true}}))
  assert.throws(() => command(s,'air.assign','axis',{...d,cargo:{unit:'ordinary'}}), /eligible airborne/)
  assert.throws(() => command(s,'air.assign','axis',{...d,target:'C0905'}), /drop hex/)
  const blocked = structuredClone(s)
  blocked.units.enemy = makeUnit('cw',{id:'enemy',kind:'infantry',hex:'C0806',toe:1,cpa:10})
  assert.throws(() => command(blocked,'air.assign','axis',d), /Enemy at destination/)
  const crowded = structuredClone(s)
  crowded.units.ally = makeUnit('axis',{id:'ally',kind:'infantry',hex:'C0806',toe:1,cpa:10,stacking:6})
  assert.throws(() => command(crowded,'air.assign','axis',d), /stacking/)
  const out = until(command(s,'air.assign','axis',d),'airReturn')
  assert.equal(out.units[key].hex,'C0806')
  assert.equal(out.units[key].cp,5)
  assert.equal(out.units[key].airLift,'dropped')
})

test('§§44.23–29 commander commitments roll on the match stream and cannot be rerolled', () => {
  let s = match(fixture('maltaAllocation',{scenario:'tobruk',turn:27}))
  assert.throws(() => command(s,'air.commit','axis',{level:3,dice:[4,4]}),/Unrecognized/)
  s = command(s,'air.commit','axis',{level:3})
  assert.equal(s.world!.draws,2)
  assert.equal(s.registers.air.maltaUses[2],1)
  assert.throws(() => command(s,'air.commit','axis',{level:2}), /already/)
})

test('§37 detours preserve adjacency and respect chart exclusions', () => {
  const s = match(fixture('airAssignment'))
  assert.deepEqual(airRoute(s,'C1010','C1013').path, ['C1011','C1012','C1013'])
  assert.throws(() => airRoute(s,'Crete','A2703'), /No direct/)
  const detour = airRoute(s,'C1010','C1013',[],new Set(['C1012']))
  assert.equal(detour.cost,4)
  assert.equal(detour.path.at(-1),'C1013')
})

test('§§34.73–74 opposing plans may reuse a name and class counters survive aircraft loss', () => {
  let s = match(add(add(fixture('setup'),'cw',['H','J']),'axis',['X']))
  s.phase = 'airAssignment'
  s = command(s,'air.assign','cw',{...capChoice,planes:['H','J']})
  s = command(s,'air.assign','axis',{...capChoice,planes:['X'],mission:'capO'})
  s = advance(s)
  commander.auto!(s)
  assert.equal(flight(s).flight!.id,'cw:CAP')
  assert.equal(flight(s,'X').flight!.id,'axis:CAP')
  assert.equal(s.world!.deployedClasses!.length,2)
  assert.equal(getFlightPath(s,flight(s)).length,3)
  assert.equal(getFlightPath(s,flight(s,'X')).length,7)
  shootDown(s,flight(s))
  shootDown(s,flight(s,'J'))
  assert.equal(s.world!.deployedClasses!.length,2)
  assert.deepEqual(s.world!.deployedClasses!.find(c => c.side === 'cw'),
    {side:'cw',target:'C1013',night:false,kind:'fighter',strike:null})
})

test('§§45.63–66 a returning fighter automatically spends one fuel and store on the pilot roll', () => {
  let s = match(add(fixture('setup')),7)
  s = act(s,'supply.add','cw',{id:'stores',kind:'dump',hex:'C1010',stock:{stores:1,fuel:1}})
  s = act(s,'air.pilot','cw',{id:'ace',squadron:'cw-q',model:'Hurricane',rating:3})
  s.phase = 'airAssignment'
  s = advance(command(s,'air.assign','cw',{...capChoice,pilots:{H:'ace'}}))
  shootDown(s,flight(s))
  s = until(s,'airMaintenance')
  const short = structuredClone(s)
  short.depots.stores.stock.fuel = 0
  commander.auto!(short)
  assert.equal(flight(short),undefined)
  assert.equal(short.registers.air.pilots.ace.available,7)
  assert.equal(short.world!.draws,1)
  commander.auto!(s)
  assert.equal(flight(s).available,7)
  assert.equal(s.registers.air.pilots.ace.available,7)
  assert.equal(s.world!.draws,1)
  assert.equal(s.depots.stores.stock.fuel,0)
  assert.equal(s.depots.stores.stock.stores,0)
  assert.equal(flight(s).fueled,false)
})

test('R-173 and R-174 require reachable abstract supplies but charge no points for recovery', () => {
  let s = match(add(fixture('setup',{mode:'air'})),7)
  strafePlane(s,flight(s))
  s.phase = 'airMaintenance'
  const attempt = {plane:'H',provider:'cw-q'}
  assert.throws(() => command(s,'air.repair','cw',attempt),/supplied/)
  s.phase = 'setup'
  s = act(s,'supply.add','cw',{id:'s',kind:'regular',hex:'C1010',stock:{fuel:1}})
  s.phase = 'airMaintenance'
  const repaired = command(s,'air.repair','cw',attempt)
  assert.equal(repaired.depots.s.stock.fuel,1)
  assert.equal(flight(repaired).available,7)
})

test('§§34.52,54.5 only ready infantry replacements can fly and partial losses stay lost', () => {
  let s = match(transport())
  const lot = s.registers.forces.lots.infantry = {
    id:'infantry',side:'cw',kind:'infantry',model:'rifles',quantity:2,italian:false,pool:null,
    due:{turn:1,stage:1},state:'landed',hex:'E1121',target:null,progress:0,trainer:null,
    ready:true,cp:0,locked:0,cohesion:0,upgrade:false,planned:{turn:1,stage:1},storesPaid:true,captured:false,
  }
  const d = {id:'lift',mission:'transport',planes:['a','b'],destination:'goal',cargo:{lot:lot.id}}
  assert.throws(() => command(s,'air.assign','cw',d), /stage start/)
  s.phase = 'declaration'
  air.enter!(s)
  s.phase = 'airAssignment'
  lot.locked = 1
  assert.throws(() => command(s,'air.assign','cw',d), /ready infantry/)
  lot.locked = 0
  s = advance(command(s,'air.assign','cw',d))
  shootDown(s,flight(s,'b'))
  s = until(s,'airReturn')
  assert.equal(s.registers.forces.lots.infantry.hex,'E1125')
  assert.equal(s.registers.forces.lots.infantry.quantity,1)
  assert.equal(s.registers.forces.lots.infantry.cp,100)
})

test('R-196 convoy CAP comes from Malta while Africa may fly suppression to an identified lane', () => {
  const card = {range:300,capabilities:['capD','suppression']}
  for (const region of ['map','malta']) {
    const s = match(add(fixture('setup'),'cw',['H'],card, {region,hex:region === 'map' ? 'C1010' : 'M0802'}))
    s.phase = 'convoyRecon'
    s.registers.air.squadrons['cw-q'].role = 'strategic'
    s.registers.shipping.convoys.push({lane:2,turn:s.turn,loads:[],tons:1000,report:null,sailed:false,strike:null,dice:null})
    assert.ok(locateConvoy(s,2))
    s.phase = 'convoyLanes'
    const cover = {...capChoice,target:'2'}
    if (region === 'map') assert.throws(() => command(s,'air.assign','cw',cover), /R-196/)
    else assert.equal(flight(command(s,'air.assign','cw',cover)).flight!.distance,35)
    assert.ok(flight(command(s,'air.assign','cw',{...cover,mission:'suppression'})).flight)
  }
})

test('§§24.9,42.46,54.5 paired small transports can drop ammunition without a pre-existing dump', () => {
  let s = match(fixture('setup'))
  s = act(s,'air.base','axis',{id:'strip',hex:'C1010'})
  s = act(s,'air.squadron','axis',{id:'lift',kind:'transport',nation:'german',base:'strip'})
  s = act(s,'air.add','axis',{ids:['a','b'],kind:'transport',model:'Ju52',squadron:'lift',
    range:72,transportToe:1,transportTons:2.5,paratroops:false,capabilities:['transport','drop']})
  s = act(s,'supply.add','axis',{id:'stock',kind:'dump',hex:'C1010',stock:{ammo:3}})
  s.phase = 'declaration'
  air.enter!(s)
  s.phase = 'airAssignment'
  const d = {id:'drop',mission:'drop',planes:['a','b'],target:'C0806',cargo:{source:'stock',resource:'ammo',amount:1}}
  assert.throws(() => command(s,'air.assign','axis',{...d,planes:['a']}), /tonnage/)
  s = advance(command(s,'air.assign','axis',d))
  assert.equal(Object.keys(s.depots).length,1)
  const loss = structuredClone(s)
  shootDown(loss,flight(loss,'a'))
  const short = until(loss,'airReturn')
  assert.equal(Object.keys(short.depots).length,1)
  assert.equal(short.depots.stock.stock.ammo,2)
  const out = until(s,'airReturn')
  assert.equal(out.depots['air-cache:axis:C0806'].stock.ammo,1)
  assert.equal(out.registers.supply.sites.C0806,'loose')
})

function passTo(m: ReturnType<typeof createMatch>, until: Phase) {
  while (m.phase !== until) {
    assert.ok(m.actor && m.length < 100)
    m.submit({actor:m.actor,name:'pass'})
  }
}

test('§§33 II.D,48 II.D ship strikes at Valletta are tactical while Maltese field raids remain strategic', () => {
  const m = createMatch({scenario:'graziani',mode:'air',seed:1979})
  m.submit({actor:'axis',name:'pass'})
  m.submit({actor:'cw',name:'fleet.muster',data:{valletta:['Arethusa']}})
  passTo(m,'airAssignment')
  const data = {id:'fleet',planes:['plane:opening:italian:146'],mission:'bombing',objective:'ship',target:'M0805'}
  const attack = {actor:'axis',name:'air.assign',data} as const
  assert.equal(m.validate({...attack,data:{...data,objective:'airfield',target:'M0802'}}).ok,false)
  assert.equal(m.validate({...attack,data:{...data,target:'M0802'}}).ok,false)
  assert.deepEqual(m.validate({...attack,data:{...data,planes:['plane:opening:italian:170'],mission:'torpedo'}}),{ok:true})
  m.submit(attack)
  m.submit({actor:'axis',name:'pass'})
  assert.deepEqual(m.port('cw').validate({name:'air.assign',data:{
    id:'guard',planes:['plane:opening:cw:144'],mission:'capD',target:'M0805',
  }}),{ok:true})
  passTo(m,'airReturn')
  const s = m.snapshot()
  assert.equal(flight(s,data.planes[0]).flight?.status,'complete')
  assert.deepEqual(s.world!.aircombat!.reports.axis.filter(r => r.at === data.target).map(r => r.kind),['flak','ship'])
})

for (const [scenario,seed,first,scout,strike,target] of [
  ['last-chance',1979,'axis','cw:5','german:1','E3002'],
  ['crusader',45,'cw','cw:606','german:276','C3532'],
] as const) {
  test('§42.25 secret ' + first + ' orders cannot be detected through opposing assignment validation', () => {
    const recon = {actor:'cw' as const,name:'air.assign',data:{id:'recon',planes:['plane:opening:'+scout],mission:'recon',target}}
    const raid = {actor:'axis' as const,name:'air.assign',data:{id:'bomb',planes:['plane:opening:'+strike],mission:'bombing',objective:'personnel',target}}
    const [a,b] = first === 'axis' ? [raid,recon] : [recon,raid]
    function open(secret: boolean) {
      const m = createMatch({scenario,seed,mode:'air'})
      passTo(m,'airAssignment')
      if (secret) m.submit(a)
      m.submit({actor:a.actor,name:'pass'})
      return m
    }
    const m = open(true), baseline = open(false)
    const defender = m.port(b.actor)
    assert.deepEqual(defender.view(),baseline.port(b.actor).view())
    assert.deepEqual(defender.validate(b),{ok:true})
    assert.deepEqual(defender.validate(b),baseline.port(b.actor).validate(b))
    m.submit(b)
    passTo(m,'airDeployment')
    const s = m.snapshot()
    assert.equal(flight(s,raid.data.planes[0]).flight?.status,'flying')
    assert.equal(flight(s,recon.data.planes[0]).flight?.status,'aborted')
    assert.equal(flight(s,recon.data.planes[0]).fueled,false)
    passTo(m,'reserve')
    assert.equal(flight(m.snapshot(),recon.data.planes[0]).flight,null)
  })
}

test('§40.33 simultaneous scramble choices stay secret and cannot block each other before reveal', () => {
  const m = createMatch({scenario:'crusader',mode:'air'})
  passTo(m,'airAssignment')
  for (const [actor,fighter,bomber,target] of [
    ['cw','cw:55','cw:325','C4707'], ['axis','italian:36','german:1','C4806'],
  ] as const) {
    m.submit({actor,name:'air.assign',data:{id:'standby',planes:['plane:opening:'+fighter],mission:'scramble'}})
    m.submit({actor,name:'air.assign',data:{id:'strike',planes:['plane:opening:'+bomber],mission:'bombing',target,objective:'personnel'}})
    m.submit({actor,name:'pass'})
  }
  assert.equal(m.phase,'airDeployment')
  const baseline = replay(m.log())
  const draws = m.snapshot().world!.draws
  m.submit({actor:'cw',name:'air.scramble',data:{squadron:'sgsu:cw:4',target:'C4806'}})
  for (const game of [m,baseline]) game.submit({actor:'cw',name:'pass'})
  const decision = {name:'air.scramble',data:{squadron:'sgsu:italian:4',target:'C4707',via:['C4806']}}
  assert.deepEqual(m.port('axis').view(),baseline.port('axis').view())
  for (const game of [m,baseline]) assert.deepEqual(game.port('axis').validate(decision),{ok:true})
  m.submit({actor:'axis',...decision})
  assert.equal(m.snapshot().world!.draws,draws)
  m.submit({actor:'axis',name:'pass'})
  const s = m.snapshot()
  assert.equal(s.phase,'airCombat')
  assert.equal(s.world!.draws,draws+2)
  assert.equal(flight(s,'plane:opening:cw:55').fueled,false)
  assert.equal(flight(s,'plane:opening:italian:36').fueled,false)
  assert.equal(replay(m.log()).hash,m.hash)
})

test('§§34.82,35.13,36.14 E-012 on-demand crews use physical slots and a lost crew reserves its number for three stages', () => {
  let s = match(add(fixture('setup'),'cw',['H'],{},{hex:'E1730'}))
  s.phase = 'arrivals'
  damageBase(s,s.registers.air.bases['cw-base'],5)
  const cw = {base:'cw-base',branch:'cw',kind:'fighter'}
  assert.throws(() => command(s,'air.commission','cw',{...cw,id:'forged'}),/Unrecognized/)
  assert.throws(() => command(s,'air.commission','cw',{...cw,branch:'usa'}),/date/)
  assert.throws(() => command(s,'air.commission','cw',{...cw,branch:'italian'}),/friendly/)
  s = command(s,'air.commission','cw',cw)
  s = command(s,'air.commission','cw',cw)
  const key = 'sgsu:commission:cw:1'
  assert.equal(s.units[key].hex,'E1730')
  assert.equal(s.units[key].cpa,25)
  assert.equal(s.units[key].stacking,0)
  assert.equal(s.registers.air.bases['cw-base'].maximum,6)
  assert.equal(capacity(s,s.registers.air.bases['cw-base']),1)
  assert.throws(() => command(s,'air.commission','cw',cw),/limit/)
  s.units[key].status = 'eliminated'
  air.enter!(s)
  assert.equal(s.registers.air.squadrons[key].lostOn,4)
  s.stage = 3
  assert.throws(() => command(s,'air.commission','cw',cw),/limit/)
  assert.throws(() => command(s,'air.commission','cw',{...cw,replace:key}),/replaceable/)
  s.stage = 1
  s.turn++
  s = command(s,'air.commission','cw',{...cw,replace:key})
  assert.equal(s.units[key].status,'active')
  assert.equal(s.registers.air.squadrons[key].lostOn,null)
  assert.equal(Object.keys(s.registers.air.squadrons).length,3)
})

test('§§34.82,35.18 Italy and Germany have separate allowances and USAAF has three CPA-30 counters', () => {
  let s = add(fixture('setup'),'axis',names(11))
  s = act(s,'air.base','axis',{id:'tripoli',hex:'Tripoli',region:'tripoli'})
  s = match(s)
  s.phase = 'arrivals'
  const axis = {base:'tripoli',branch:'german',kind:'bomber'}
  assert.throws(() => command(s,'air.commission','axis',{...axis,branch:'italian'}),/limit/)
  s = command(s,'air.commission','axis',axis)
  assert.equal(s.units['sgsu:commission:german:1'].hex,'Tripoli')
  assert.throws(() => command(s,'air.commission','axis',axis),/limit/)
  let c = match(add(fixture('setup',{turn:91}),'cw',names(24),{},{hex:'E1730'}))
  c = act(c,'air.squadron','cw',{id:'cw-2',kind:'fighter',base:'cw-base',nation:'cw'})
  c = act(c,'air.add','cw',{ids:names(13).map(x=>'K'+x),squadron:'cw-2',kind:'fighter',
    model:'Hurricane',range:40,capabilities:['capD']})
  c.phase = 'arrivals'
  const usa = {base:'cw-base',branch:'usa',kind:'transport'}
  for (let i = 1; i <= 3; i++) {
    c = command(c,'air.commission','cw',usa)
    assert.equal(c.units['sgsu:commission:usa:'+i].cpa,30)
  }
  // The sixth slot and national allowance permit a regular crew, but no fourth U.S. counter.
  assert.throws(() => command(c,'air.commission','cw',usa),/limit/)
  assert.doesNotThrow(() => command(c,'air.commission','cw',{...usa,branch:'cw'}))
})

test('§37.35 evacuation bookings include every escape before the first die is known', () => {
  let s = add(fixture('setup'),'cw',['H'])
  s = act(s,'air.base','cw',{id:'strip',hex:'C1015',kind:'strip'})
  s = act(s,'air.squadron','cw',{id:'second',base:'cw-base',kind:'fighter',nation:'cw'})
  s = act(s,'air.add','cw',{ids:['J'],squadron:'second',kind:'fighter',model:'Hurricane',range:40,capabilities:['capD']})
  s = match(s)
  s.phase = 'reaction'
  s.registers.air.threats = ['cw-base']
  const move = {base:'cw-base',escape:[{plane:'H',destination:'strip'}]}
  assert.throws(() => command(s,'air.evacuate','cw',{...move,escape:[...move.escape,{plane:'J',destination:'strip'}]}), /suitable escape/)
  assert.equal(s.world!.draws,0)
  const result = command(s,'air.evacuate','cw',move)
  assert.equal(result.world!.draws,1)
  assert.deepEqual(result.registers.air.threats,[])
})

test('§§4.44A,27.83,42.43 SAS drops can use a British troop transport and opposing sealed drops compete only on landing', () => {
  let s = fixture('setup',{turn:57,first:'cw'})
  for (const [side,location,nation,model,key] of [
    ['cw','C1010','cw','aircraft:cw:bombay-mk-i','sas'],
    ['axis','C1410','italian','aircraft:it:s-m-81-pipistrello','unit:de:i-kroh-bn'],
  ] as const) {
    s = act(s,'air.base',side,{id:side,hex:location})
    s = act(s,'air.squadron',side,{id:side+'-q',base:side,kind:'bomber',nation})
    s = act(s,'air.add',side,{ids:[model],squadron:side+'-q',...aircraftCard(model)})
    s.units[key] = makeUnit(side,{id:key,hex:location,toe:1,cpa:15,kind:'infantry',motorized:false,stacking:4})
  }
  s = match(act(s,'forces.profile','cw',{unit:'sas',specialty:'sas'}))
  const british = 'aircraft:cw:bombay-mk-i'
  assert.equal(transferRange(flight(s,british)),406)
  assert.equal(flight(s,british).paratroops,false)
  s.phase = 'declaration'
  air.enter!(s)
  s.phase = 'airAssignment'
  const orders = {id:'drop',target:'C0806',mission:'drop'}
  const allies = {...orders,planes:[british],cargo:{unit:'sas'}}
  const axis = {...orders,planes:['aircraft:it:s-m-81-pipistrello'],cargo:{unit:'unit:de:i-kroh-bn'}}
  s = command(s,'air.assign','axis',axis)
  s = advance(command(s,'air.assign','cw',allies))
  assert.equal(flight(s,british).loaded,false)
  s = until(s,'airReturn')
  assert.equal(s.units.sas.hex,'C0806')
  assert.equal(s.units.sas.cp,5)
  assert.equal(s.units['unit:de:i-kroh-bn'].hex,'C1410')
  assert.equal(flight(s,axis.planes[0]).flight!.status,'aborted')
})

test('§§4.44A,39.5 Albacore night land support and strategic convoy bombing are separate permissions', () => {
  let s = fixture('setup')
  s = act(s,'air.base','axis',{id:'tripoli',hex:'Tripoli',region:'tripoli'})
  s = act(s,'air.base','cw',{id:'field',hex:'M0802',region:'malta'})
  s = act(s,'air.squadron','cw',{id:'q',base:'field',kind:'bomber',nation:'cw'})
  s = match(act(s,'air.add','cw',{ids:['A'],squadron:'q',...aircraftCard('aircraft:cw:albacore')}))
  s.phase = 'airAssignment'
  const attack = {id:'raid',planes:['A'],target:'Tripoli',mission:'bombing',objective:'port'}
  assert.throws(() => command(s,'air.assign','cw',attack), /night missions/)
  for (const mission of ['bombing','torpedo']) {
    assert.doesNotThrow(() => command(s,'air.assign','cw',{...attack,mission,night:true}))
  }
  s.phase = 'convoyRecon'
  s.registers.air.squadrons.q.role = 'strategic'
  s.registers.shipping.convoys.push({lane:2,turn:s.turn,loads:[],tons:1000,report:null,sailed:false,strike:null,dice:null})
  assert.ok(locateConvoy(s,2))
  s.phase = 'convoyLanes'
  const convoy = {...attack,objective:'convoy',target:'2'}
  assert.equal(flight(command(s,'air.assign','cw',convoy),'A').flight!.distance,35)
})

test('§40.18 and R-115 offer an optional full campaign starting without historic pilots', () => {
  assert.throws(() => createMatch({ scenario: 'last-chance', earnedAces: true }), /campaign/)
  assert.throws(() => createMatch({ scenario: 'campaign', mode: 'land', earnedAces: true }), /air game/)
  const normal = createMatch()
  assert.ok(Object.keys(normal.snapshot().registers.air.pilots).length)
  assert.equal(normal.port('axis').view().registers.air.earnedAces, false)
  for (const mode of ['air', 'full'] as const) {
    const m = createMatch({ scenario: 'campaign', mode, earnedAces: true })
    assert.deepEqual(m.snapshot().registers.air.pilots, {})
    for (const side of ['axis', 'cw'] as const) assert.equal(m.port(side).view().registers.air.earnedAces, true)
    while (m.phase === 'setup') m.submit({ actor: m.actor!, name: 'pass' })
    assert.deepEqual(replay(JSON.parse(JSON.stringify(m.log()))).snapshot(), m.snapshot())
  }
})

test('§§35.22–25 only a depleted squadron or a lost crew permits reassignment at the same base', () => {
  let s = add(fixture('setup'),'cw',names(10))
  s = act(s,'air.squadron','cw',{id:'new',base:'cw-base',nation:'cw',kind:'fighter'})
  s = act(s,'air.base','cw',{id:'distant',hex:'C1018'})
  s = act(s,'air.squadron','cw',{id:'far',base:'distant',nation:'cw',kind:'fighter'})
  s = match(s)
  s.phase = 'reorganization'
  const transfer = {planes:names(6),squadron:'new'}
  assert.throws(() => command(s,'air.reassign','cw',{...transfer,squadron:'far'}), /transfer first/)
  s = command(s,'air.reassign','cw',transfer)
  assert.equal(flight(s,'H0').squadron,'new')
  assert.equal(flight(s,'H6').squadron,'cw-q')
  assert.throws(() => command(s,'air.reassign','cw',{planes:['H6'],squadron:'new'}), /exception/)
  s.registers.air.squadrons['cw-q'].lostOn = 0
  s = command(s,'air.reassign','cw',{planes:['H6'],squadron:'new'})
  assert.equal(flight(s,'H6').squadron,'new')
  assert.equal(s.world!.draws,0)
})

test('§44.15 moving a plane between Maltese fields consumes no mission or pilot', () => {
  let s = add(fixture('setup'),'cw',['H','J'],{},{region:'malta',hex:'Luqa'})
  s = act(s,'air.base','cw',{id:'M2',region:'malta',hex:'M0704'})
  s = act(s,'air.base','cw',{id:'M3',region:'malta',hex:'M0604',level:0})
  s = act(s,'air.base','cw',{id:'Nile',hex:'C1010'})
  s = match(s)
  s.phase = 'reorganization'
  const change = (destination:string) => command(s,'air.relocate','cw',{planes:['H'],destination})
  assert.throws(() => change('Nile'),/Maltese/)
  assert.throws(() => change('M3'),/capacity/)
  const moved = change('M2')
  assert.deepEqual(flight(moved),{...flight(s),base:'M2'})
  assert.deepEqual(flight(moved,'J'),flight(s,'J'))
  assert.deepEqual(moved.registers.air.pilots,s.registers.air.pilots)
})

test('§§36.5, 44.5 a single off-map repair roll serves all fields, including a failed roll', () => {
  let start = act(fixture('setup'),'air.base','cw',{id:'A',region:'offmap',hex:'Ismailia',level:4})
  start = act(start,'air.base','cw',{id:'B',region:'offmap',hex:'Deversoir',level:5})
  start.phase = 'construction'
  const rebuild = (s:Game,bases:string[]) => command(s,'air.rebuildOffmap','cw',{bases})
  for (const [seed,a,b] of [[7,4,5],[0,5,5],[4,5,6]]) {
    const s = rebuild(match(start,seed),['A','B'])
    assert.equal(s.world!.draws,1)
    assert.equal(s.registers.air.bases.A.level,a)
    assert.equal(s.registers.air.bases.B.level,b)
    assert.throws(() => rebuild(s,['A']),/weekly/)
  }
  assert.throws(() => rebuild(match(start,4),['B','B']),/damaged/)
  assert.equal(rebuild(match(start,4),['A','A']).registers.air.bases.A.level,6)
})

test('§§37.23, 45.7 a nominated alternate must be reachable and never displaces an open home', () => {
  let s = add(fixture('setup'))
  s = act(s,'air.base','cw',{id:'near',hex:'C1014'})
  s = act(s,'air.base','cw',{id:'farther',hex:'C1020'})
  s = act(s,'air.base','cw',{id:'distant',hex:'A4827'})
  s = match(s)
  s.phase = 'airAssignment'
  s = until(command(s,'air.assign','cw',capChoice),'airReturn')
  const request = (destination:string) => command(s,'air.divert','cw',{planes:['H'],destination})
  assert.throws(() => request('cw-base'),/alternate/)
  assert.throws(() => request('distant'),/alternate/)
  const open = request('farther')
  commander.auto!(open)
  assert.equal(flight(open).base,'cw-base')
  damageBase(s,s.registers.air.bases['cw-base'],6)
  const closed = request('farther')
  commander.auto!(closed)
  assert.equal(flight(closed).base,'farther')
  assert.equal(closed.world!.draws,0)
})

test('§36.15 demolition requires occupation by a combat unit and captures grounded aircraft', () => {
  let s = add(fixture('setup'))
  s = act(s,'unit.add','axis',{id:'tank',hex:'C1011',kind:'armor',toe:2,cpa:25})
  s = match(s)
  s.phase = 'movement'
  s.phasing = 'axis'
  const demolish = () => command(s,'air.destroy','axis',{unit:'tank',base:'cw-base'})
  assert.throws(demolish,/Occupy/)
  s.units.tank.hex = 'C1010'
  const taken = demolish()
  const airfield = taken.registers.air.bases['cw-base']
  assert.equal(airfield.side,'axis')
  assert.equal(capacity(taken,airfield),0)
  assert.equal(taken.registers.air.captured.H.by,'axis')
})

test('§35.12 a ground crew moves in the truck segment without moving its aircraft', () => {
  let s = add(fixture('setup',{mode:'air'}))
  s = act(s,'air.base','cw',{id:'destination',hex:'C1011'})
  s = match(s)
  s.phasing = 'cw'
  s.phase = 'trucks'
  const march = movement.plays.find(o => o.name === 'movement.relocate')!
  assert.deepEqual(march.phases,['trucks'])
  assert.throws(() => march.run(structuredClone(s),'cw',{unit:'cw-q',path:['C1014']}), /adjacent/)
  march.run(s,'cw',{unit:'cw-q',path:['C1011']})
  assert.equal(s.units['cw-q'].hex,'C1011')
  assert.ok(s.units['cw-q'].cp > 0)
  assert.equal(s.registers.air.squadrons['cw-q'].base,'destination')
  assert.equal(flight(s).base,'cw-base')
})
