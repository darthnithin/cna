import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createGame } from '../src/engine.ts'
import type { Mode, ScenarioId } from '../src/model.ts'
import { effectiveCPA, lose } from '../src/units.ts'
import { forcesProfile } from '../src/rules/forces.ts'
import {
  addCounter, addEquipment, completeCounterTraining, counterAvailable, counterBlocks,
  counterProfile, historicalMotorization, landBarrageLimit, oaCounter, oaCounters,
  oaFormations, reconcileCounters, removeCounterPoints, replacementMaximum, weaponBlock,
} from '../src/setup/oa.ts'

function setup(scenario:ScenarioId='graziani',mode:Mode='full') {
  const s=createGame({scenario,mode})
  s.world={seed:42,draws:0,control:{}}
  return s
}

test('§§3–4 every O/A row resolves to a valid, distinct register entry or its special procedure',()=>{
  assert.equal(oaCounters.size,1024)
  assert.equal([...oaFormations.values()].flatMap(f=>f.units).length,oaCounters.size)
  const s=setup()
  const separate:string[]=[]
  for (const [id,row] of oaCounters) {
    assert.equal(oaCounter(id),row)
    assert.ok(oaFormations.get(row.formation)?.units.includes(row))
    if (!counterAvailable(s,id)) {
      separate.push(id)
      continue
    }
    const u=addCounter(s,id,'D3615')
    assert.equal(s.units[id],u)
    assert.equal(u.side,row.nation==='cw' ? 'cw':'axis')
    assert.ok(u.maxToe>=u.toe && u.toe>=0 && Number.isInteger(u.toe))
    assert.ok(Number.isFinite(u.cpa) && Number.isFinite(u.fuelRate))
    assert.ok(s.registers.movement.profiles[id])
    if (row.raider) {
      assert.equal(u.kind,'raider')
      assert.deepEqual(s.registers.recon.raiders[id],{
        hidden:false,water:true,supplied:true,raids:[],reaction:false,replaceAt:0,
      })
      continue
    }
    const blocks=counterBlocks(s,u)
    assert.equal(blocks.reduce((n,b)=>n+b.points,0),u.toe,id)
    for (const block of blocks) {
      assert.ok(block.points>0 && block.model)
      for (const x of [block.attack,block.defense,block.barrage,block.antiArmor,block.protection,
        block.vulnerability,block.fuelRate,block.cpa,block.antiAir]) assert.ok(Number.isFinite(x),id)
    }
    const p=forcesProfile.parse(s.registers.forces.profiles[id])
    assert.equal(p.unit,id)
    assert.deepEqual(s.registers.combat.profiles[id],counterProfile(s,u))
  }
  assert.deepEqual(separate.sort(),['unit:de:rommel','unit:it:the-san-giorgio'])
  assert.equal(Object.keys(s.units).length,1022)
  assert.deepEqual(s.registers.forces.assigned,{})
  assert.deepEqual(s.registers.forces.attached,{})
})

test('No implicit creation, duplicate insertion, fabricated weapons or overstrength on a live counter',()=>{
  const s=setup()
  const id='unit:cw:4-rtr'
  assert.throws(()=>addCounter(s,'unit:de:unknown','A1816'),/No O\/A/)
  assert.throws(()=>addCounter(s,id,'D3615',{toe:11}),/strength/)
  assert.throws(()=>addCounter(s,id,'D3615',{toe:[{weapon:'made up',points:2}]}),/weapon/)
  assert.throws(()=>addCounter(s,id,'D3615',{toe:[{weapon:'Stuart',points:1.5}]}),/quantity/)
  assert.deepEqual(s.units,{})
  const u=addCounter(s,id,'D3615')
  assert.throws(()=>addCounter(s,id,'D3616',{returning:true}),/already registered/)
  assert.equal(s.units[id],u)
  u.status='withdrawn'
  s.phase='arrivals'
  const returned=addCounter(s,id,'D3616',{returning:true})
  assert.notEqual(returned,u)
  assert.equal(returned.hex,'D3616')
  assert.equal(returned.toe,returned.maxToe)
})

test('September 1979 §4.44b, §4.46c and counter addendum correct independent row errors',()=>{
  const s=setup()
  assert.equal(oaCounter('unit:cw:1-fr-mtr-marine').arrives,'deployed')
  assert.equal(oaCounter('unit:it:30th-gaf-s-di-c-hq').abbreviation,'30GaF')
  assert.equal(oaCounter('unit:it:5th-artiglieri-regt').abbreviation,'V/31')
  const german=addCounter(s,'unit:de:362-arty-bty','A1816')
  assert.equal(oaCounter(german.id).id_code,'x')
  assert.equal(s.registers.oa![german.id].code,'w')
  assert.equal(s.registers.forces.profiles[german.id].level,'company')
  assert.equal(counterBlocks(s,german)[0].model,'weapon:de:17cm-k18-gun')
  const engineer=addCounter(s,'unit:it:viii-ii-engineer-bn','A4827')
  assert.equal(oaCounter(engineer.id).id_code,'bb')
  assert.equal(engineer.kind,'engineer')
  assert.equal(s.registers.engineering.profiles[engineer.id],'battalion')
  const noEngineer=addCounter(s,'unit:cw:9-aus','D3615')
  assert.equal(s.registers.engineering.profiles[noEngineer.id],undefined)
  assert.deepEqual([noEngineer.toe,noEngineer.maxToe,noEngineer.status],[0,0,'active'])
  const arko=addCounter(s,'unit:de:arko-104-hq','A1816')
  assert.equal(s.registers.forces.profiles[arko.id].slots['artillery-unit'],5)
  assert.equal(addCounter(s,'unit:it:136th-giovani-fascisti-div-hq','A1816').stacking,3)
  assert.equal(addCounter(s,'unit:it:21st-artillery-bn','A1816').stacking,0)
  assert.equal(s.registers.forces.profiles['unit:it:21st-artillery-bn'].level,'company')
  assert.equal(addCounter(s,'unit:de:114-flak-bn','A1816').stacking,0)
  assert.equal(s.registers.forces.profiles['unit:de:114-flak-bn'].level,'company')
  assert.equal(addCounter(s,'unit:it:giariabub-oasis-artillery-bty','A1816').stacking,0)
})

test('§§17.3, 32.54 Central India Horse changes from infantry to recce on training, without replacing losses',()=>{
  const s=setup('campaign')
  const u=addCounter(s,'unit:cw:1-cih','D3615')
  assert.deepEqual([u.kind,u.morale,u.maxToe,u.cpa],['infantry',0,6,10])
  assert.equal(counterBlocks(s,u)[0].bar,null)
  assert.equal(historicalMotorization(s,u),true)
  assert.equal(historicalMotorization(s,addCounter(s,'unit:it:i-65-bn','A1816')),true)
  lose(u,1)
  completeCounterTraining(s,u)
  assert.equal(u.kind,'infantry')
  u.morale=1
  completeCounterTraining(s,u)
  assert.deepEqual([u.kind,u.toe,u.maxToe,u.cpa,u.motorized],['recce',5,8,45,true])
  assert.equal(s.registers.oa![u.id].code,'kk')
  assert.equal(counterBlocks(s,u)[0].bar,0)
  assert.equal(s.registers.forces.profiles[u.id].veteran,true)
  assert.equal(historicalMotorization(s,u),false)
  assert.equal(oaCounter(u.id).id_code,'ll')
})

test('§§3.4, 32.8 and R-114 separate the emplaced guns from the optional AA at Tobruk',()=>{
  for (const mode of ['land','logistics','air','full'] as const) {
    const s=setup('graziani',mode)
    assert.equal(counterAvailable(s,'unit:de:613-flak-bn'),s.air)
    assert.equal(counterAvailable(s,'unit:it:tobruk-light-aa-bn'),s.air)
    if (!s.air) assert.throws(()=>addCounter(s,'unit:it:tobruk-light-aa-bn','C4807'),/Unavailable/)
    const u=addCounter(s,'unit:it:2nd-tobruk-cd-arty-group','C4807')
    assert.deepEqual([u.toe,u.cpa,effectiveCPA(u),landBarrageLimit(s,u)],[s.air ? 12:6,0,10,4])
    const [artillery,aa]=counterBlocks(s,u)
    assert.deepEqual([artillery.vulnerability,artillery.attack,artillery.defense,artillery.antiArmor],[0,0,0,0])
    assert.equal(!!aa,s.air)
    assert.equal(artillery.points,6)
    lose(u,3)
    removeCounterPoints(s,u,artillery.model,3)
    assert.equal(landBarrageLimit(s,u),3)
  }
})

test('R-177 halftracks retain infantry status and have protection only when carried',()=>{
  const s=setup()
  for (const key of ['unit:de:i-104-schutzen-bn','unit:it:10th-bersaglieri-mtr-bn']) {
    const u=addCounter(s,key,'A1816')
    assert.equal(u.kind,'infantry')
    assert.equal(counterProfile(s,u).halftrack,true)
    assert.equal(counterProfile(s,u).protection,0)
    u.motorized=true
    assert.equal(counterBlocks(s,u)[0].protection,1)
    u.motorized=false
    assert.equal(counterBlocks(s,u)[0].protection,0)
  }
})

test('§§4.46–49 and 21.12 mixed equipment uses the slowest CPA and dated ratings, with exact losses and refits',()=>{
  const s=setup()
  const u=addCounter(s,'unit:de:i-5-pz-bn','A1816')
  const guns=addCounter(s,'unit:it:42nd-artillery-regt','A1816')
  assert.deepEqual([u.cpa,u.toe],[24,14])
  assert.ok(counterBlocks(s,u).every(b=>b.bar===1))
  s.turn=31
  assert.ok(counterBlocks(s,u).every(b=>b.bar===0))
  const first=counterBlocks(s,u)[0]
  lose(u,1)
  removeCounterPoints(s,u,first.model,1)
  assert.equal(u.cpa,25)
  assert.ok(!counterBlocks(s,u).some(b=>b.model===first.model))
  assert.equal(counterBlocks(s,guns)[0].antiArmor,0)
  s.turn=63
  assert.equal(counterBlocks(s,guns)[0].antiArmor,2)
  const rha=addCounter(s,'unit:cw:11-rha-1-armd-div','D3615')
  lose(rha,2)
  removeCounterPoints(s,rha,'weapon:cw:25-pounder-gun',2)
  rha.toe+=2
  addEquipment(s,rha,'weapon:cw:sp-25-pounder-gun',2)
  assert.deepEqual(counterBlocks(s,rha).map(b=>b.points),[4,2])
  assert.equal(rha.cpa,15)
  assert.throws(()=>removeCounterPoints(s,u,'unknown',1),/Insufficient/)
  const copy=JSON.parse(JSON.stringify(s))
  assert.deepEqual(counterBlocks(copy,copy.units[rha.id]),counterBlocks(s,rha))
  assert.deepEqual(counterProfile(copy,copy.units[u.id]),counterProfile(s,u))
})

test('§61.38 and R-103 retain 5 RTR in the 3rd Brigade and put the corrected 4 RTR with the 7th',()=>{
  for (const scenario of ['tobruk','fox'] as const) {
    const s=setup(scenario)
    const four=addCounter(s,'unit:cw:4-rtr','D3615')
    const five=addCounter(s,'unit:cw:5-rtr','A2022')
    const six=addCounter(s,'unit:cw:6-rtr','A2022')
    assert.equal(s.registers.forces.profiles[four.id].seventhArmored,true)
    assert.equal(s.registers.forces.profiles[six.id].seventhArmored,false)
    assert.deepEqual(counterBlocks(s,five).map(b=>b.points),[1,4])
    assert.deepEqual([six.toe,s.registers.breakdown.profiles[six.id].origin,counterBlocks(s,six)[0].bar],[5,'italian',1])
  }
})

test('§62.32 Crusader preserves explicitly overstrength units and reduces the Indian recce regiment',()=>{
  const s=setup('crusader')
  const ci=addCounter(s,'unit:cw:1-cih','C3721')
  assert.deepEqual([ci.kind,ci.toe,ci.maxToe],['recce',3,8])
  const hus=addCounter(s,'unit:cw:7-hus','C3721')
  assert.deepEqual([hus.toe,hus.maxToe,hus.cpa],[11,11,15])
  const panzer=addCounter(s,'unit:de:ii-8-pz-bn','C4216')
  assert.deepEqual(counterBlocks(s,panzer).map(b=>b.points),[4,3,5,4])
  assert.equal(panzer.maxToe,16)
})

test('§§4.46, 19.61–64 reinforcements obey the current equipment and paper ceiling',()=>{
  const s=setup('crusader')
  const hus=addCounter(s,'unit:cw:7-hus','C3721')
  lose(hus,1)
  assert.equal(replacementMaximum(s,hus,'A13'),10)
  const us=addCounter(s,'unit:cw:8-hus','C3721')
  lose(us,1)
  assert.equal(replacementMaximum(s,us,'Stuart'),9)
  assert.equal(replacementMaximum(s,us,'A13'),10)
  us.toe++
  addEquipment(s,us,'A13',1)
  assert.equal(us.maxToe,10)
  assert.equal(counterBlocks(s,us).at(-1)?.model,'weapon:cw:a13-cruiser')
  const guns=addCounter(s,'unit:it:42nd-artillery-regt','C4216')
  lose(guns,1)
  assert.equal(replacementMaximum(s,guns,'75/27 Gun'),11)
  assert.equal(replacementMaximum(s,guns,'weapon:it:heavy-90-53'),12)
})

test('Unspecified losses remove the last listed equipment and update movement before the next order',()=>{
  const s=setup('crusader')
  const u=addCounter(s,'unit:cw:7-hus','C3721')
  assert.equal(u.cpa,15)
  lose(u,4)
  reconcileCounters(s)
  assert.deepEqual([u.toe,u.maxToe,u.cpa],[7,10,25])
  assert.deepEqual(s.registers.oa![u.id].holdings.map(b=>b.points),[4,3])
  const snapshot=JSON.stringify(s)
  reconcileCounters(s)
  assert.equal(JSON.stringify(s),snapshot)
  lose(u,u.toe)
  reconcileCounters(s)
  assert.deepEqual(s.registers.oa![u.id].holdings,[])
  assert.equal(s.registers.combat.profiles[u.id].attack,0)
  u.toe=1
  u.status='active'
  addEquipment(s,u,'Stuart',1)
  assert.equal(u.cpa,35)
  assert.equal(s.registers.oa![u.id].emptyModel,undefined)
})

test('§§3.34–35, 49.12 a slow organic battery limits HQ movement until lost',()=>{
  const s=setup('last-chance')
  const tankHQ=addCounter(s,'unit:cw:7-mtr-hq','E3005')
  assert.equal(counterBlocks(s,tankHQ)[0].parenthesized,true)
  assert.equal(tankHQ.fuelRate,0)
  const u=addCounter(s,'unit:cw:14th-infantry-bde-hq','E3005')
  assert.deepEqual([u.toe,u.cpa],[3,15])
  u.toe=0
  reconcileCounters(s)
  assert.deepEqual([u.status,u.cpa,u.fuelRate],['active',30,0])
})

test('§§63.31–32 and 63.48 resolve late scenario changes without changing other games',()=>{
  for (const scenario of ['last-chance','long-retreat'] as const) {
    const s=setup(scenario)
    const tank=addCounter(s,'unit:cw:42-rtr','E3001')
    const guns=addCounter(s,'unit:de:605-sp-pzjg-bn','E3002')
    const kiwi=addCounter(s,'unit:cw:2-nz-cv','E3001')
    assert.equal(s.registers.engineering.profiles[tank.id],'scorpion')
    assert.deepEqual([guns.cpa,guns.toe,counterBlocks(s,guns)[0].model],[25,6,'weapon:de:marder-iii-sp'])
    assert.deepEqual(counterBlocks(s,kiwi).map(b=>[b.points,b.type]),[[5,'recce'],[6,'tank']])
    assert.equal(kiwi.cpa,35)
    const aus=addCounter(s,'unit:cw:9-auscav','E3101')
    assert.deepEqual([aus.kind,aus.toe,aus.cpa],['armor',10,25])
    assert.deepEqual(counterBlocks(s,aus).map(b=>[b.points,b.type,b.protection]),
      [[3,'tank',4],[1,'tank',3],[6,'recce',1]])
    const hq=addCounter(s,'unit:de:125-pzgren-regt-hq','E3002')
    assert.equal(hq.toe,0)
    assert.equal(s.registers.forces.guns[hq.id].quantity,4)
    assert.ok(counterProfile(s,hq).augmented)
    const inf=addCounter(s,'unit:cw:1-krrc','E3001')
    const aux=s.registers.forces.guns[inf.id]
    assert.equal(aux.quantity,2)
    assert.equal(weaponBlock(s,inf,aux.model,aux.quantity).type,'anti-tank')
    assert.equal(counterBlocks(s,inf).length,1)
    const heavy=addCounter(s,'unit:it:30th-artillery-regt','E3002')
    assert.ok(counterBlocks(s,heavy).some(p=>p.model==='weapon:it:heavy-90-53' && p.points===2))
  }
  const initial=setup('italian')
  const tank=addCounter(initial,'unit:cw:42-rtr','D3615')
  assert.equal(counterBlocks(initial,tank)[0].model,'weapon:cw:matilda-mk-ii')
  assert.equal(initial.registers.engineering.profiles[tank.id],undefined)
})
