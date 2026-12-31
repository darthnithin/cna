import { test } from 'node:test'
import assert from 'node:assert/strict'
import { act, advance, fixture } from '../src/testing.ts'
import { transition } from '../src/engine.ts'
import { catalog } from '../src/calendar.ts'
import { forces as commands } from '../src/play/forces.ts'
import { addCounter, counterProfile } from '../src/setup/oa.ts'
import { surrenderUnit } from '../src/rules/prisoners.ts'
import { occupied, stackLoad } from '../src/world/board.ts'
import { endStage, lose, makeUnit } from '../src/units.ts'
import type { Game, Side, UnitKind } from '../src/model.ts'
import { factsSchema, exampleFacts } from '../src/victory.ts'
import {
  axisAwaiting, cancelReplacements, canDepart, forces, formation, landReplacements,
  receiveRepaired, replacementInfo, shipReplacements, stacking, combatSize, effectiveLevel, forcesProfile, settleAssignments,
} from '../src/rules/forces.ts'

const f = (s: Game) => s.registers.forces
const add = (s: Game, id: string, kind: UnitKind = 'infantry', override = {}, side: Side = 'cw') =>
  s.units[id] = makeUnit(side,{ id, kind, hex: 'Cairo', cpa: 10, toe: 4, maxToe: 6, ...override })
const cw = (s: Game, name: string, data: unknown) => act(s,'forces.'+name,'cw',data)
const axis = (s: Game, name: string, data: unknown) => act(s,'forces.'+name,'axis',data)
function brigade(s: Game, key: string, slots = 1) {
  add(s,key,'hq',{ stacking: 2 })
  return cw(s,'profile',{ unit: key, slots: { infantry: slots }, required: slots })
}
function finishStage(s: Game) {
  s.phase = 'stageEnd'
  forces.leave!(s)
  endStage(s)
  s.phase = 'trainingComplete'
  forces.enter!(s)
  s.phase = 'training'
}

test('§19.63 Reconciliation records each lost HQ’s whole roster before unlinking casualties', () => {
  const s = fixture('assault')
  for (const key of ['A','B','C']) add(s, key, 'hq')
  for (const key of ['a1','b1','a2','b2','c1']) add(s, key, 'infantry', { toe: 2, maxToe: 2 })
  f(s).assigned = { a1:'A', b1:'B', a2:'A', b2:'B', c1:'C' }
  f(s).attached = { ...f(s).assigned }
  f(s).substitutes = ['a2','b2']
  f(s).displaced = ['a1','a2','b1']
  for (const key of ['A','B','a1','b2']) lose(s.units[key], s.units[key].toe)
  forces.leave!(s)
  assert.deepEqual(f(s).cadre, { A:['a1','a2'], B:['b1','b2'] })
  assert.deepEqual(f(s).former, { a1:'A', b2:'B' })
  assert.deepEqual(f(s).assigned, { c1:'C' })
  assert.deepEqual(f(s).attached, { c1:'C' })
  assert.deepEqual(f(s).substitutes, [])
  assert.deepEqual(f(s).displaced, [])
})

test('§§9, 19 detached assignments still occupy a slot, extra attachments spend CP on both counters', () => {
  let s = brigade(brigade(fixture('setup'),'A'),'B')
  add(s,'rifles')
  add(s,'other')
  const assignment = { unit: 'rifles', parent: 'A' }
  s = cw(s,'assign',assignment)
  s = cw(s,'attach',assignment)
  assert.equal(stacking(s,s.units.A),2)
  assert.equal(stacking(s,s.units.rifles),0)
  assert.equal(s.units.A.cp,0)
  s.phase = 'reorganization'
  s = cw(s,'detach',{unit:'rifles'})
  s = cw(s,'attach',{ unit:'rifles',parent:'B' })
  assert.equal(f(s).assigned.rifles,'A')
  assert.equal(f(s).attached.rifles,'B')
  assert.deepEqual([s.units.rifles.cp,s.units.A.cp,s.units.B.cp],[3,1,2])
  assert.equal(stacking(s,s.units.A),0)
  assert.throws(() => cw(s,'attach',{unit:'other',parent:'A',substitute:true}), /vacant/)
  assert.throws(() => cw(s,'attach',{unit:'other',parent:'B'}), /Attachment limit/)
  assert.throws(() => cw(s,'assign',{unit:'rifles',parent:'B'}), /permanent/)
  assert.equal(s.units.other.cp,0)
  s = cw(s,'assign',{unit:'rifles',parent:'B',shuffle:true})
  s = cw(s,'attach',{unit:'other',parent:'A',substitute:true})
  s = cw(s,'assign',{unit:'other',parent:'A'})
  assert.deepEqual(f(s).assigned,{rifles:'B',other:'A'})
})

test('§9.26 shells propagate recursively, §19.14 both directions see the same stacked formation', () => {
  let s = brigade(fixture('setup'),'B',2)
  add(s,'D','hq',{ stacking: 5 })
  add(s,'I')
  add(s,'II','infantry',{toe:2})
  s = cw(s,'profile',{unit:'D',required:2,slots:{hq:2}})
  for (const [unit,parent] of [['B','D'],['I','B'],['II','B']]) {
    s = cw(s,'assign',{unit,parent})
    s = cw(s,'attach',{unit,parent})
  }
  assert.equal(stacking(s,s.units.D),3)
  assert.deepEqual(formation(s,s.units.II).map(u=>u.id).sort(),['B','D','I'])
  assert.throws(() => cw(s,'attach',{unit:'D',parent:'I'}),/higher/)
  s = cw(s,'detach',{unit:'B'})
  assert.equal(stacking(s,s.units.B),2,'two battalions, one intact')
  s = cw(s,'detach',{unit:'II'})
  assert.equal(stacking(s,s.units.B),1)
  assert.equal(stacking(s,s.units.II),0)
  add(s,'abstract','infantry',{stacking:5})
  assert.equal(stacking(s,s.units.abstract),5)
})

test('§19.26 two full brigades exchange assigned battalions only after physical transfer', () => {
  let s = brigade(brigade(fixture('setup'),'A'),'B')
  add(s,'a')
  add(s,'b')
  s = cw(s,'assign',{unit:'a',parent:'A'})
  s = cw(s,'assign',{unit:'b',parent:'B'})
  s.phase = 'reorganization'
  assert.throws(() => cw(s,'exchange',{first:'a',second:'b'}),/Attach/)
  s = cw(s,'attach',{unit:'a',parent:'B'})
  s = cw(s,'attach',{unit:'b',parent:'A'})
  s = cw(s,'exchange',{first:'a',second:'b'})
  assert.deepEqual(f(s).assigned,{a:'B',b:'A'})
})

test('§§17.33–35 six idle stages earn one morale level, interruption earns nothing, teacher does not rest', () => {
  let s = fixture('setup')
  add(s,'novice','infantry',{morale:-1})
  add(s,'teacher','infantry',{toe:2,cohesion:-5})
  add(s,'small','infantry',{toe:1})
  s = cw(s,'profile',{unit:'novice',basic:0})
  s.phase = 'training'
  assert.throws(() => cw(s,'train',{unit:'novice',trainer:'small'}),/one-third/)
  for (let i = 0; i < 7; i++) {
    s = cw(s,'train',{unit:'novice',trainer:'teacher'})
    assert.equal(stacking(s,s.units.teacher),0)
    if (i === 2) s.units.novice.cp = 1
    finishStage(s)
    assert.equal(s.units.novice.morale,i < 6 ? -1 : 0)
    assert.equal(s.units.teacher.cohesion,-5)
  }
  assert.throws(() => cw(s,'train',{unit:'novice',trainer:'teacher'}),/No further training/)
})

test('§17.35 tank formations need armor instructors and Axis counters cannot train for morale', () => {
  let s = fixture('setup')
  add(s,'armor','armor')
  add(s,'teacher')
  add(s,'axis','infantry',{},'axis')
  s = cw(s,'profile',{unit:'armor',basic:1})
  assert.throws(() => axis(s,'profile',{unit:'axis',basic:1}),/Commonwealth/)
  s.phase = 'training'
  assert.throws(() => cw(s,'train',{unit:'armor',trainer:'teacher'}),/Tank instructor/)
})

test('§§20.43–49 arrival-stage RP training, co-location, exact class and ceiling, charges to unit and parent', () => {
  let s = brigade(fixture('setup',{turn:9}),'B')
  add(s,'rifles')
  add(s,'teacher')
  s = cw(s,'assign',{unit:'rifles',parent:'B'})
  s = cw(s,'attach',{unit:'rifles',parent:'B'})
  s.phase = 'arrivals'
  s = cw(s,'receive',{id:'pool',schedule:'track',kind:'infantry',model:'rifle',quantity:4,hex:'Cairo',target:'rifles'})
  s = cw(s,'trainLot',{lot:'pool',trainer:'teacher'})
  const replace = {unit:'rifles',quantity:1,lot:'pool'}
  assert.throws(() => cw({...s,phase:'reorganization'},'absorb',replace),/trained/)
  finishStage(s)
  for (let i=0;i<2;i++) {
    s = cw(s,'trainLot',{lot:'pool',trainer:'teacher'})
    finishStage(s)
  }
  assert.equal(f(s).lots.pool.ready,true)
  s.phase = 'reorganization'
  s.units.rifles.hex = 'elsewhere'
  assert.throws(() => cw(s,'absorb',replace),/co-located/)
  s.units.rifles.hex = 'Cairo'
  s = cw(s,'absorb',replace)
  s = cw(s,'absorb',replace)
  assert.deepEqual([s.units.rifles.toe,s.units.rifles.cp,s.units.B.cp],[6,1,1])
  assert.equal(f(s).lots.pool.quantity,2)
  assert.throws(() => cw(s,'absorb',replace),/authorized TOE/)
})

test('§20.3 heavy weapons need both classes, no points lost after an invalid second lot', () => {
  let s = fixture('setup')
  add(s,'HW')
  s = cw(s,'profile',{unit:'HW',specialty:'heavyWeapons'})
  for (const kind of ['infantry','gun']) {
    s = cw(s,'receive',{id:kind,schedule:'initial',kind,model:kind,hex:'Cairo',target:'HW',quantity:2,ready:true})
  }
  s.phase = 'reorganization'
  const data = {unit:'HW',lot:'infantry',quantity:2}
  assert.throws(() => cw(s,'absorb',{...data,guns:'bad'}))
  assert.equal(f(s).lots.infantry.quantity,2)
  s = cw(s,'absorb',{...data,guns:'gun'})
  assert.deepEqual(f(s).lots,{})
  assert.equal(s.units.HW.toe,6)
})

test('§§19.62–63, 23.12 eliminated engineers and small counters may return, larger counters require breakdown', () => {
  let s = fixture('setup')
  for (const [key,kind,n] of [['eng','engineer',5],['big','infantry',3],['tiny','infantry',2]] as const) {
    const u = add(s,key,kind,{toe:n,maxToe:n})
    lose(u,u.toe)
    s = cw(s,'receive',{id:'rp-'+key,kind:'infantry',schedule:'setup',model:'rifles',hex:'Cairo',target:key,quantity:2,ready:true})
  }
  s.phase = 'reorganization'
  s = cw(s,'absorb',{unit:'eng',lot:'rp-eng',quantity:1})
  s = cw(s,'absorb',{unit:'tiny',lot:'rp-tiny',quantity:2})
  assert.equal(s.units.eng.status,'active')
  assert.equal(s.units.tiny.toe,2)
  assert.throws(() => cw(s,'absorb',{unit:'big',lot:'rp-big',quantity:1}),/restore/)
})

test('§§19.62, 22.5, 61.38 a broken tank battalion uses repaired tanks without training, then waits for 75%', () => {
  let s = fixture('setup',{scenario:'tobruk',turn:26,stage:3})
  add(s,'RTR','armor',{toe:4,maxToe:4,hex:'Alexandria'})
  add(s,'inf')
  add(s,'inf2')
  s = cw(s,'profile',{unit:'RTR',seventhArmored:true})
  s = act(s,'breakdown.refit','cw',{unit:'RTR'})
  s = advance(s)
  assert(!canDepart(s,s.units.inf))
  s.turn = 27
  s.stage = 1
  s.phase = 'reorganization'
  const key = receiveRepaired(s,'cw','Alexandria','tank','A10',3)
  s = cw(s,'designate',{unit:'RTR',lot:key})
  s = cw(s,'absorb',{unit:'RTR',lot:key,quantity:2})
  assert.throws(() => cw(s,'release',{unit:'RTR'}),/75%/)
  s = cw(s,'absorb',{unit:'RTR',lot:key,quantity:1})
  s = cw(s,'release',{unit:'RTR'})
  s = cw(s,'release',{unit:'inf'})
  assert.throws(() => cw(s,'release',{unit:'inf2'}),/release/)
  assert(canDepart(s,s.units.RTR))
})

test('§20.63 schedules two weeks ahead, binds one convoy stage, accounts for losses and cancellations', () => {
  let s = fixture('convoySchedule')
  s = axis(s,'pool',{id:'rifles',kind:'infantry',italian:true,model:'rifle',total:15,limit:12,tons:30})
  const row = { id:'group',quantity:10,turn:4,stage:2,pool:'rifles' }
  assert.throws(() => axis(s,'plan',{...row,turn:3}),/two game-turns/)
  s = axis(s,'plan',row)
  assert.deepEqual(axisAwaiting(s,4),['group'])
  assert.equal(replacementInfo(s,'group').tons,300)
  assert.throws(() => axis(s,'plan',{...row,id:'next',quantity:3}),/limit/)
  assert.throws(() => shipReplacements(s,['group'],4,1),/another stage/)
  assert.equal(shipReplacements(s,['group'],4,2),300)
  assert.throws(() => shipReplacements(s,['group'],4,2))
  assert.throws(() => landReplacements(s,['group'],'Tripoli',{}))
  const canceled = structuredClone(s)
  cancelReplacements(canceled,['group'])
  assert.equal(f(canceled).pools.rifles.remaining,15)
  assert.deepEqual(f(canceled).lots,{})
  s.turn = 4
  s.stage = 2
  s.phase = 'arrivals'
  landReplacements(s,['group'],'Tripoli',{group:2})
  assert.equal(f(s).lots.group.quantity,8)
  assert.equal(f(s).pools.rifles.remaining,5)
})

test('§20.72 erratum uses first week and planning-month table, §20.74 balance considers totals across types', () => {
  let s = fixture('convoySchedule',{turn:3})
  s = cw(s,'pool',{id:'tanks',kind:'tank',model:'A9',total:13,limit:9,from:3,through:3})
  const row = {id:'early',pool:'tanks',quantity:3,turn:7,stage:1}
  assert.throws(() => cw(s,'plan',{...row,turn:11}),/next month/)
  assert.throws(() => cw({...s, turn:4},'plan',row),/planning date/)
  s = cw(s,'plan',row)
  assert.throws(() => advance(s),/evenly/)
  s = cw(s,'unplan',{lot:'early'})
  assert.equal(f(s).pools.tanks.remaining,13)
  for (const stage of [1,2,3]) s = cw(s,'plan',{...row,id:'A'+stage,stage})
  assert.doesNotThrow(() => advance(s))
  s.turn = 7
  s.phase = 'arrivals'
  forces.enter!(s)
  assert.equal(f(s).lots.A1.state,'landed')
  assert.equal(f(s).lots.A2.state,'planned')
  assert.equal(f(s).lots.A3.state,'planned')
})

test('§§20.14–15 proper entry port, diversion and special lift caps, §8.86 immediate readiness', () => {
  let s = fixture('arrivals')
  const entry = {counter:{id:'I',hex:'A4827',kind:'infantry',cpa:10,toe:3},schedule:'2.1'}
  assert.throws(() => axis(s,'reinforce',entry),/Tripoli/)
  assert.throws(() => cw(s,'reinforce',entry),/Cairo/)
  s = axis(s,'reinforce',{...entry,clearToBenghazi:true})
  assert.equal(s.units.I.cp,0)
  assert.equal(s.registers.shipping.ports.benghazi?.replacementSP,1)
  assert.throws(() => axis(s,'reinforce',{...entry,counter:{...entry.counter,id:'II'},clearToBenghazi:true}),/limit/)
  assert.throws(() => axis({...s,scenario:'last-chance'},'reinforce',{...entry,counter:{...entry.counter,id:'III',hex:'Tripoli'}}))
})

test('§58.43 truck production loses rounded-up tenth in logistics mode, using collision-free IDs', () => {
  let s = fixture('convoySchedule',{mode:'logistics'})
  s = axis(s,'pool',{id:'med',kind:'truck',model:'medium',tons:80,total:40,limit:40})
  s = axis(s,'plan',{id:'same',pool:'med',quantity:11,turn:4,stage:1})
  shipReplacements(s,['same'],4,1)
  s.turn = 4
  add(s,'same')
  landReplacements(s,['same'],'Tripoli',{})
  assert.equal(s.units.same.kind,'infantry')
  assert.equal(s.units['trucks-1'].toe,9)
  assert.equal(s.units['trucks-1'].kind,'truck')
})

test('§63.47 Long Retreat first release is conditional on the preceding stage, second is unconditional', () => {
  let s = fixture('convoySchedule',{scenario:'long-retreat',turn:102})
  s = axis(s,'pool',{id:'p',kind:'infantry',model:'rifle',tons:30,total:207,limit:10})
  assert.equal(f(s).pools.p.remaining,10)
  s = axis(s,'plan',{id:'a',pool:'p',quantity:10,turn:104,stage:1})
  shipReplacements(s,['a'],104,1)
  s.turn = 104
  landReplacements(s,['a'],'Tripoli',{})
  s.turn = 105
  s.stage = 3
  s.phase = 'stageEnd'
  s = axis(s,'hold',{town:'tobruk'})
  s.turn = 106
  s.stage = 1
  s.phase = 'arrivals'
  forces.enter!(s)
  assert.throws(() => axis(s,'releaseLot',{lot:'a',quantity:4,as:'b'}),/Tripoli release/)
  s = axis(s,'releaseLot',{lot:'a',quantity:3,as:'b'})
  assert.equal(f(s).lots.a.locked,7)
  assert.equal(f(s).lots.b.locked,0)
  s.turn = 108
  forces.enter!(s)
  s = axis(s,'releaseLot',{lot:'a',quantity:2,as:'c'})
  assert.equal(f(s).lots.a.locked,5)
})

test('§§20.9, 64.75 recorded withdrawals are valid victory facts, six-month exclusion after return', () => {
  let s = fixture('reorganization')
  add(s,'R','infantry',{ toe:3, maxToe:4 })
  s = cw(s,'withdraw',{ unit:'R',reason:'voluntary' })
  assert.equal(s.units.R.status,'withdrawn')
  s.phase = 'arrivals'
  s.stage = 2
  s = cw(s,'return',{unit:'R',hex:'E3613'})
  assert.equal(s.units.R.status,'active')
  assert.doesNotThrow(() => factsSchema('campaign').parse({...exampleFacts('campaign'),withdrawals:f(s).withdrawals}))
  assert.throws(() => cw(s,'withdraw',{unit:'R',reason:'voluntary'}), /Six-month/)
  s.turn += 24
  s = cw(s,'withdraw',{unit:'R',reason:'voluntary'})
  assert.equal(f(s).withdrawals.length,2)
})

test('§§19.41–42 reject nonassigned attachments in movement and invalid roles before mutation', () => {
  const s = brigade(fixture('setup'),'B')
  add(s,'u')
  s.phase = 'movement'
  assert.throws(() => cw(s,'attach',{unit:'u',parent:'B'}),/reorganization/)
  assert.throws(() => transition(s,{type:'order',name:'forces.attach',actor:'axis',data:{unit:'u',parent:'B'}}))
  assert.deepEqual(f(s).attached,{})
  assert.equal(s.units.u.cp,0)
})

// Exercise the agent-facing command set separately from the internal events.
// The fixture assembles only relevant counters and the real production tables.
function board(scenario: Game['scenario'] = 'campaign', mode: Game['mode'] = 'full') {
  const s = fixture('setup',{scenario,mode,...catalog[scenario].start,world:{seed:1979,draws:0,control:{}}})
  commands.enter!(s)
  return s
}
function command(s: Game, side: Side, name: string, data: unknown) {
  const op = commands.plays.find(play => play.name === 'forces.' + name)!
  assert(op && op.phases.includes(s.phase) && (op.available?.(s,side) ?? true), 'Unavailable command ' + name)
  const result = structuredClone(s)
  op.run(result,side,data)
  return result
}
function schedule(s: Game, turn: number) {
  s.turn = turn
  s.stage = 1
  s.phase = 'convoySchedule'
  commands.enter!(s)
}
function landDue(s: Game, turn: number) {
  s.phase = 'arrivals'
  s.turn = turn
  forces.enter!(s)
  commands.enter!(s)
}

test('§§20.66, 20.78, 63–64 scenario pool quantities and mode exclusions come from the charts', () => {
  const campaign = f(board()).pools, fox = f(board('fox')).pools
  assert.equal(Object.keys(campaign).length,70)
  assert.equal(Object.values(campaign).some(p => p.model === 'weapon:it:m-11-39'),false)
  for (const key of Object.keys(campaign).filter(k => k.startsWith('de:'))) assert.deepEqual(fox[key],campaign[key])
  assert.deepEqual(['it:infantry','it:cv-l3-or-cv-33-35','trucks:light','trucks:medium','trucks:heavy',
    'cw:mark-vi-light','cw:25-pounder'].map(key=>fox[key].remaining),[1150,60,800,2400,500,5,230])
  const land = f(board('campaign','land')).pools
  assert(!land['trucks:light'] && !land['trucks:heavy'] && land['trucks:medium'] && !land['cw:heavy-aa'])
  const last = board('last-chance')
  assert.deepEqual(f(last).pools,{})
  assert.throws(()=>command(last,'axis','plan',{pool:'it:infantry',turn:102,stage:2,quantity:1}),/Unavailable/)
  for (const name of ['pool','receive','profile','hold','reinforce','restructure']) {
    assert.equal(commands.plays.some(p=>p.name==='forces.'+name),false,'must be internal '+name)
  }
})

test('§63.38, 63.47 Long Retreat preplans GT105–106 once, uses five and ten percent, ends GT111.1', () => {
  const s = board('long-retreat')
  assert.deepEqual([f(s).pools['it:infantry'].remaining,f(s).pools['cw:armoured-recce'].remaining],[60,9])
  assert.equal(s.world!.draws,10)
  assert.deepEqual([...new Set(Object.values(f(s).lots).map(l=>l.due.turn))],[105,106])
  schedule(s,102)
  assert.equal(s.world!.draws,10)
  schedule(s,107)
  assert.equal(s.world!.draws,15)
  const last = Object.values(f(s).lots).filter(l=>l.due.turn===111)
  assert(last.length && last.every(l=>l.due.stage===1))
  assert.doesNotThrow(()=>forces.leave!(s))
})

test('E-015 and §§20.72–78 draw from the planning month, balance all stages, debit the period exactly once', () => {
  let s = board()
  schedule(s,3)
  const second = board()
  schedule(second,3)
  assert.equal(s.world!.draws,5)
  assert.deepEqual(f(s).lots,f(second).lots)
  commands.enter!(s)
  assert.equal(s.world!.draws,5)
  const take = {pool:'cw:mark-vi-light',turn:7,quantity:3}
  assert.throws(()=>command(s,'cw','plan',{...take,roll:6}),/Unrecognized/)
  assert.throws(()=>command(s,'cw','plan',{...take,stage:1}),/evenly/)
  s = command(s,'cw','plan',take)
  assert.throws(()=>command(s,'cw','plan',{...take,turn:8,quantity:1}),/period limit/)
  const all = Object.values(f(s).lots)
  assert(all.every(l=>l.due.turn===7 && l.state==='planned'))
  const byStage = [1,2,3].map(stage=>all.filter(l=>l.due.stage===stage).reduce((n,l)=>n+l.quantity,0))
  assert(Math.max(...byStage)-Math.min(...byStage)<=1)
  assert.equal(f(s).pools[take.pool].remaining,12)
  schedule(s,31)
  const tank = {pool:'cw:stuart',turn:35,quantity:2}
  assert.throws(()=>command(s,'cw','plan',tank),/planning date/)
  schedule(s,35)
  s = command(s,'cw','plan',{...tank,turn:39})
  assert.equal(f(s).pools[tank.pool].remaining,42)
})

test('§20.78 the whole infantry draft shares its city and one-quarter of trucks may enter Alexandria', () => {
  let s=board()
  schedule(s,3)
  const all=Object.values(f(s).lots), men=all.find(l=>l.kind==='infantry')!
  const trucks=all.filter(l=>l.kind==='truck')
  const at={destination:'E3613'}
  assert.throws(()=>command(s,'cw','destination',{lot:men.id,quantity:1,...at}),/single city/)
  s=command(s,'cw','destination',{lot:men.id,...at})
  assert(Object.values(f(s).lots).filter(l=>l.kind==='infantry').every(l=>l.hex==='E3613'))
  let quota=Math.floor(trucks.reduce((n,l)=>n+l.quantity,0)/4)
  for (const l of trucks) {
    const quantity=Math.min(quota,l.quantity)
    if (!quantity) {
      assert.throws(()=>command(s,'cw','destination',{lot:l.id,quantity:1,...at}),/quarter/)
      break
    }
    s=command(s,'cw','destination',{lot:l.id,quantity,...at})
    quota-=quantity
  }
  landDue(s,6)
  assert.equal(f(s).lots[men.id].state,'planned')
  landDue(s,7)
  assert.equal(f(s).lots[men.id].state,'landed')
  assert(!f(s).lots[men.id].ready)
  assert(Object.values(s.units).some(u=>u.side==='cw' && u.kind==='truck' && u.hex==='E3613'))
})

test('§20.6 Axis notice, actual tonnage, turn caps and Tunis gun call-ups reject spoofed deliveries', () => {
  let s=board()
  schedule(s,5)
  const order={pool:'it:infantry',turn:7,stage:1,quantity:5}
  assert.throws(()=>command(s,'axis','plan',{...order,turn:6}),/two game-turns/)
  assert.throws(()=>command(s,'axis','plan',{...order,tons:0}),/Unrecognized/)
  assert.throws(()=>command(s,'cw','plan',order),/row/)
  s=command(s,'axis','plan',order)
  const [key]=axisAwaiting(s,7)
  assert.equal(replacementInfo(s,key).tons,150)
  assert.throws(()=>command(s,'axis','plan',{...order,quantity:1}),/period limit/)
  s=command(s,'axis','unplan',{lot:key})
  assert.equal(f(s).pools[order.pool].remaining,1200)
  schedule(s,39)
  const french={pool:'it:149mm-fr',quantity:2}
  assert.throws(()=>command(s,'axis','plan',{...french,turn:41,stage:1}),/Tunis/)
  landDue(s,39)
  s=command(s,'axis','callUp',french)
  assert.throws(()=>command(s,'axis','callUp',french),/two-per-type/)
  const guns=Object.values(f(s).lots).find(l=>l.hex==='Tunis')!
  assert(guns.italian && !guns.ready && guns.quantity===2)
})

test('§§17.3, 4.44 Central India Horse becomes a recce unit only on completing its real course', () => {
  const s=board()
  const u=addCounter(s,'unit:cw:1-cih','E1829')
  const toe=u.toe
  assert.equal(u.kind,'infantry')
  assert.equal(f(s).profiles[u.id].veteran,false)
  f(s).training[u.id]={stages:5,trainer:null,hex:u.hex}
  s.phase='trainingComplete'
  forces.enter!(s)
  commands.enter!(s)
  assert.equal(u.kind,'infantry')
  f(s).training[u.id].stages++
  forces.enter!(s)
  commands.enter!(s)
  assert.equal(u.kind,'recce')
  assert.equal(u.toe,toe)
  assert.equal(f(s).profiles[u.id].veteran,true)
  assert.equal(s.registers.oa![u.id].code,'kk')
})

test('§§20.42–46 delivery calculates the route on the actual map, rejects claimed costs and enemy entry', () => {
  let s=board()
  add(s,'R','infantry',{hex:'E1830'})
  s=cw(s,'receive',{id:'rp1',kind:'infantry',model:'infantry',quantity:2,hex:'E1829',schedule:'setup',target:'R',ready:true})
  s.phase='trucks'
  s.phasing='cw'
  const route={lot:'rp1',path:['E1830']}
  assert.throws(()=>command(s,'cw','deliver',{...route,cp:0}),/Unrecognized/)
  assert.throws(()=>command(s,'cw','deliver',{lot:'rp1',path:['E3613']}))
  const blocked=structuredClone(s)
  add(blocked,'enemy','infantry',{hex:'E1830'},'axis')
  assert.throws(()=>command(blocked,'cw','deliver',route),/Enemy/)
  s=command(s,'cw','deliver',route)
  assert.equal(f(s).lots.rp1.hex,'E1830')
  assert(f(s).lots.rp1.cp>0)
  s.phase='reorganization'
  s=command(s,'cw','absorb',{unit:'R',lot:'rp1',quantity:2})
  assert.equal(s.units.R.toe,6)
  assert.equal(s.units.R.cp,1)
  assert(!f(s).lots.rp1)
})

test('R-176 authorizes the 5th Indian Brigade shift in June 1942 only and cannot be forged', () => {
  let s=board()
  const u=addCounter(s,'unit:cw:5-in-hq','E1829')
  const from=addCounter(s,'unit:cw:4-in-hq','E1829')
  const to=addCounter(s,'unit:cw:10-indian-div-hq','E1829')
  s.phase='reorganization'
  f(s).assigned[u.id]=from.id
  const change={unit:u.id,parent:to.id}
  s.turn=82
  assert.throws(()=>command(s,'cw','assign',change),/Attach/)
  const attached=structuredClone(s)
  f(attached).attached[u.id]=to.id
  assert.throws(()=>command(attached,'cw','assign',change),/permanent/)
  assert.throws(()=>command(s,'cw','assign',{...change,historicalMonth:82}),/Unrecognized/)
  s.turn=83
  s=command(s,'cw','assign',change)
  assert.equal(f(s).assigned[u.id],to.id)
  assert.equal(f(s).attached[u.id],to.id)
  assert.equal(s.units[u.id].cp,2)
})

test('R-180 returning assignment upgrades a substitute to an extra, detaching overage free', () => {
  let s=brigade(fixture('setup'),'B')
  for (const key of ['old','extra','new']) add(s,key)
  s=cw(s,'attach',{unit:'extra',parent:'B'})
  s=cw(s,'attach',{unit:'new',parent:'B',substitute:true})
  f(s).assigned.old='B'
  s.phase='arrivals'
  settleAssignments(s)
  assert.deepEqual(f(s).substitutes,[])
  assert.equal(f(s).attached.new,'B')
  s.phase='reorganization'
  settleAssignments(s)
  assert(!f(s).attached.new)
  assert.equal(f(s).attached.extra,'B')
  assert.equal(s.units.new.cp+s.units.B.cp,0)
})

test('§§9.26, 15.55 count only committed TOE and a detached counter no longer follows its parent', () => {
  const s=board()
  const b=add(s,'B','hq',{stacking:2})
  f(s).profiles.B=forcesProfile.parse({unit:'B',level:'brigade',required:3})
  for (const key of ['first','second','third']) {
    add(s,key)
    f(s).attached[key]='B'
    f(s).assigned[key]='B'
  }
  assert.equal(effectiveLevel(s,b),'brigade')
  assert.equal(combatSize(s,{first:4,second:4}),2)
  assert.equal(combatSize(s,{first:4,second:1}),1)
  const clone=structuredClone(s)
  delete f(clone).attached.first
  assert(!formation(clone,clone.units.B).some(u=>u.id==='first'))
  assert(formation(s,b).some(u=>u.id==='first'))
})

test('§§19.31–32 verified symbols and multiplicities override the final R-142 examples', () => {
  let s=fixture('setup')
  const parent=(id:string,side:Side,organisation:string) => {
    add(s,id,'hq',{stacking:5,italian:side==='axis'},side)
    f(s).profiles[id]=forcesProfile.parse({unit:id,level:'division',organisation})
  }
  function member(parent:string,key:string,slot:string) {
    const side=s.units[parent].side
    add(s,key,'gun',{italian:side==='axis'},side)
    f(s).profiles[key]=forcesProfile.parse({unit:key,fills:[slot],
      fillsPart:slot==='anti-tank-company' ? ['anti-tank-battalion'] : []})
    s=act(s,'forces.assign',side,{unit:key,parent})
  }
  parent('commonwealth','cw','infantry-division')
  member('commonwealth','AA','light-aa-unit')
  assert.throws(()=>member('commonwealth','AA2','light-aa-unit'),/vacant/)
  parent('motor','axis','semi-motorised-infantry-division')
  member('motor','AT','anti-tank-company')
  assert.throws(()=>member('motor','AT2','anti-tank-company'),/vacant/)
  parent('other','axis','semi-motorised-infantry-division')
  member('other','AT3','anti-tank-battalion')
  parent('armor','axis','armoured-division')
  for (const type of ['tank-regiment','infantry-regiment']) {
    member('armor','first'+type,type)
    assert.throws(()=>member('armor','second'+type,type),/vacant/)
  }
})

test('§19.63 a bare HQ can be rebuilt with two infantry if at least half of its old command is available', () => {
  let s=board()
  const hq=add(s,'HQ','hq',{hex:'E1829',stacking:2})
  hq.toe=hq.maxToe=0
  for (const key of ['one','two','three']) {
    add(s,key,'infantry',{hex:'E1829'})
    f(s).assigned[key]=hq.id
  }
  hq.status='eliminated'
  s=cw(s,'receive',{id:'staff',kind:'infantry',model:'infantry',quantity:2,hex:'E1829',schedule:'setup',target:'HQ',ready:true})
  s.phase='reorganization'
  const request={unit:'HQ',lot:'staff',quantity:1}
  const failed=structuredClone(s)
  failed.units.one.status=failed.units.two.status='eliminated'
  assert.throws(()=>command(failed,'cw','absorb',request),/half/)
  s=command(s,'cw','absorb',request)
  assert.equal(s.units.HQ.status,'active')
  assert.equal(s.units.HQ.toe,0)
  assert(!f(s).lots.staff)
})

test('§20.42 a landed lot is one defender, pays losses and retreat CP, and never appears as an attacker', () => {
  let s=board()
  add(s,'R','infantry',{hex:'E1830'})
  s=cw(s,'receive',{id:'detail',kind:'infantry',model:'infantry',quantity:4,hex:'E1829',schedule:'setup',target:'R',ready:true})
  s.phase='movement'
  s.phasing='axis'
  commands.enter!(s)
  const [u]=occupied(s,'E1829','cw')
  assert.equal(u.morale,-3)
  assert.equal(stackLoad(s,'E1829',[u]).points,1)
  assert(!canDepart(s,u))
  assert.equal(s.registers.combat.profiles[u.id].attack,0)
  s.phase='forcePlan'
  commands.enter!(s)
  assert.deepEqual(occupied(s,'E1829','cw'),[u])
  assert.throws(()=>act(s,'combat.force','cw',{assignments:[{unit:u.id,target:u.hex,anti:1}]}),/only defend/)
  lose(u,1)
  u.cp=15
  u.hex='E1930'
  s.phase='release'
  commands.enter!(s)
  assert(!s.units[u.id] && !s.registers.combat.profiles[u.id])
  const l=f(s).lots.detail
  assert.deepEqual([l.quantity,l.hex,l.cp,l.cohesion],[3,'E1930',15,-26])
  s.phase='movement'
  s.phasing='cw'
  commands.enter!(s)
  assert(!s.units[u.id])
})

test('§19.7 and German O/A Kampfgruppen require a German core and release guns and Italians on disbandment', () => {
  let s=board()
  s.turn=75
  s.phase='reorganization'
  const hq='unit:de:kg-graf'
  for (const key of ['G','I','I2','I3','I4']) add(s,key,'infantry',{hex:'Tripoli',italian:key!=='G'},'axis')
  for (const key of ['gun1','gun2','gun3']) add(s,key,'gun',{hex:'Tripoli'},'axis')
  assert.throws(()=>command(s,'axis','group',{hq,members:['I']}),/nationality/)
  assert.throws(()=>command(s,'axis','group',{hq,members:['gun1','gun2','gun3']}),/limit/)
  s=command(s,'axis','group',{hq,members:['G','I']})
  assert.equal(s.units[hq].cp,4)
  const gun=receiveRepaired(s,'axis','Tripoli','gun','weapon:de:5cm-pak-38',3)
  f(s).lots[gun].target=hq
  const captured=structuredClone(s)
  f(captured).lots[gun].captured=true
  const augment={unit:hq,lot:gun,quantity:3}
  assert.throws(()=>command(captured,'axis','augment',augment),/Native/)
  const early=structuredClone(s)
  early.turn=74
  assert.throws(()=>command(early,'axis','augment',augment),/GT 75/)
  s=command(s,'axis','augment',augment)
  assert.equal(s.units[hq].cpa,15)
  s=command(s,'axis','detach',{unit:'G'})
  assert.equal(s.units[hq].status,'withdrawn')
  assert(!f(s).attached.I && !f(s).guns[hq])
  assert.equal(s.units[hq].cpa,30)
  assert(Object.values(f(s).lots).some(l=>l.kind==='gun' && l.quantity===3 && l.ready))
  s=command(s,'axis','group',{members:['I2']})
  s=command(s,'axis','group',{members:['I3']})
  assert.throws(()=>command(s,'axis','group',{members:['I4']}),/two Italian/)
})

test('§§19.86, 19.94–98 and R-152 retain two Commonwealth gun models through augmentation and capture', () => {
  let s = board()
  s.turn = 75
  s.phase = 'reorganization'
  const u = addCounter(s,'unit:cw:1-krrc','E1829')
  assert.equal(f(s).profiles[u.id].atLimit,2)
  const issue = (model: string, captured: boolean) => {
    const lot = receiveRepaired(s,'cw',u.hex,'gun',model,1,false,captured)
    f(s).lots[lot].target = u.id
    s = command(s,'cw','augment',{unit:u.id,lot,quantity:1})
  }
  const first = 'weapon:cw:2-pounder', second = 'weapon:de:marder-iii-sp'
  issue(first,false)
  issue(second,true)
  assert.deepEqual(f(s).guns[u.id],{model:first,quantity:2,secondModel:second,baseCpa:u.cpa})
  assert.equal(s.units[u.id].cpa,u.cpa)
  assert.equal(s.units[u.id].toe,u.toe)
  assert.equal(counterProfile(s,s.units[u.id]).augmented?.protection,2)
  const trial = structuredClone(s)
  assert.throws(() => issue(first,false),/no space/)
  surrenderUnit(trial,trial.units[u.id])
  assert.equal(f(trial).guns[u.id],undefined)
  const taken = Object.values(f(trial).lots).filter(l => l.side === 'axis' && l.kind === 'gun')
  assert.deepEqual(taken.map(l=>[l.model,l.quantity]),[[first,1],[second,1]])
})

test('§20.77 planned infantry upgrades merge compatible stages, skipping training but never increasing TOE', () => {
  let s=board()
  const u=add(s,'New','infantry',{toe:2,maxToe:5,hex:'E1730'})
  f(s).profiles.New=forcesProfile.parse({unit:u.id,infantryEligible:true})
  schedule(s,83)
  const pieces=Object.values(f(s).lots).filter(l=>l.kind==='infantry').slice(0,2)
  assert.equal(pieces.length,2)
  const keys:string[]=[]
  for (const l of pieces) {
    s=command(s,'cw','earmark',{unit:'New',lot:l.id,quantity:1})
    keys.push(Object.values(f(s).lots).find(a=>a.upgrade && a.due.stage===l.due.stage)!.id)
  }
  for (const l of pieces) {
    s.stage=l.due.stage
    landDue(s,87)
  }
  s.phase='reorganization'
  assert.throws(()=>command(s,'cw','upgrade',{unit:'New',lot:keys[0]}),/Insufficient/)
  const from=f(s).lots[keys[0]]
  s.units.New.hex=from.hex
  const bad=structuredClone(s)
  f(bad).lots[keys[1]].progress=1
  assert.throws(()=>command(bad,'cw','combine',{into:keys[0],lots:[keys[1]]}),/interchangeable/)
  s=command(s,'cw','combine',{into:keys[0],lots:[keys[1]]})
  assert.equal(f(s).lots[keys[0]].quantity,2)
  s=command(s,'cw','upgrade',{unit:'New',lot:keys[0]})
  assert.equal(s.units.New.toe,2)
  assert(f(s).upgraded.includes('New'))
  assert(!f(s).lots[keys[0]] && !f(s).lots[keys[1]])
})

test('§20.41 a split assigns only the detached replacement points and preserves the parent lot', () => {
  const s=board()
  const u=addCounter(s,'unit:it:1st-tobruk-cd-arty-group','C4807')
  const key=receiveRepaired(s,'axis',u.hex,'gun','weapon:it:light-20mm-m-35-breda',3,true)
  s.phase='reorganization'
  const split={lot:key,unit:u.id,quantity:1}
  assert.throws(()=>command(s,'axis','divide',{...split,quantity:3}),/Split/)
  assert.throws(()=>command(s,'axis','divide',{...split,unit:'missing'}),/recipient/)
  const after=command(s,'axis','divide',split)
  const child=Object.values(f(after).lots).find(l=>l.id!==key)!
  assert.deepEqual(f(after).lots[key],{...f(s).lots[key],quantity:2})
  assert.deepEqual(child,{...f(s).lots[key],id:child.id,target:u.id,quantity:1})
  f(s).lots[key].cp=1
  assert.throws(()=>command(s,'axis','divide',split),/Split/)
})

test('Axis OA pp. 12–13 emplaced batteries can add only one AA point per stage', () => {
  let s=board()
  const u=addCounter(s,'unit:it:1st-tobruk-cd-arty-group','C4807')
  const at=u.hex
  const guns=receiveRepaired(s,'axis',at,'gun','weapon:it:75-18-gun-howitzer',3,true)
  const aa=receiveRepaired(s,'axis',at,'gun','weapon:it:light-20mm-m-35-breda',3,true)
  s.phase='reorganization'
  assert.throws(()=>command(s,'axis','designate',{unit:u.id,lot:guns}),/Incompatible/)
  s=command(s,'axis','designate',{unit:u.id,lot:aa})
  assert.throws(()=>command(s,'axis','absorb',{unit:u.id,lot:aa,quantity:2}),/one AA/)
  const request={unit:u.id,lot:aa,quantity:1}
  s=command(s,'axis','absorb',request)
  assert.equal(s.units[u.id].toe,u.toe+1)
  assert.throws(()=>command(s,'axis','absorb',request),/one AA/)
})

test('§58.43 one ten-percent truck reduction across simultaneous production lots', () => {
  let s=fixture('convoySchedule',{mode:'logistics'})
  s=axis(s,'pool',{id:'med',kind:'truck',model:'medium',tons:80,total:40,limit:40})
  for(const id of ['A','B']) s=axis(s,'plan',{id,pool:'med',quantity:5,turn:4,stage:1})
  shipReplacements(s,['A','B'],4,1)
  s.phase='arrivals'
  s.turn=4
  landReplacements(s,['A','B'],'Tripoli',{})
  assert.equal(s.units.A.toe+s.units.B.toe,9)
})

test('R-159 the opening Guards release is a single entitlement even after a change of attachment', () => {
  let s=board('fox')
  const key='unit:cw:22-gds'
  add(s,key,'hq',{stacking:2,hex:'E3613'})
  for(const k of ['A','B','C','tank','support']) add(s,k,k==='tank'?'armor':'infantry',{hex:'E3613'})
  for(const k of ['A','B']) f(s).attached[k]=key
  for(const k of ['tank','support']) f(s).profiles[k]=forcesProfile.parse({unit:k,seventhArmored:true})
  forces.leave!(s)
  assert(!canDepart(s,s.units.A))
  delete f(s).attached.B
  s.turn=27
  s.stage=1
  s.phase='arrivals'
  s=command(s,'cw','release',{unit:'A'})
  commands.auto!(s)
  assert(canDepart(s,s.units.A) && canDepart(s,s.units.B) && canDepart(s,s.units[key]))
  assert(!canDepart(s,s.units.C) && !canDepart(s,s.units.tank))
  assert(canDepart(s,s.units.support))
  s.phase='stageEnd'
  forces.leave!(s)
  s.stage=2
  s.units.tank.toe=5
  s.phase='arrivals'
  commands.auto!(s)
  assert(canDepart(s,s.units.C) && canDepart(s,s.units.tank))
})

test('§8.56 reaction cannot strip an occupied brigade or make a parent vulnerable to a faster battalion', () => {
  let s=fixture('setup')
  add(s,'HQ','hq',{stacking:5,cpa:20})
  f(s).profiles.HQ=forcesProfile.parse({unit:'HQ',level:'division',required:2})
  for (const k of ['A','B']) {
    add(s,k,'hq',{stacking:2,cpa:20})
    f(s).profiles[k]=forcesProfile.parse({unit:k,level:'brigade'})
    f(s).assigned[k]=f(s).attached[k]='HQ'
  }
  add(s,'mover','recce',{cpa:45},'axis')
  add(s,'sub','infantry',{cpa:20})
  f(s).assigned.sub=f(s).attached.sub='A'
  s.phase='reaction'
  s.registers.movement.trigger={mover:'mover',stack:['mover'],ground:[],adjacent:['A','HQ','B'],declared:'Cairo',rommel:false}
  assert.throws(()=>cw(s,'detach',{unit:'A'}),/subordinate/)
  delete f(s).attached.sub
  assert.throws(()=>cw(s,'detach',{unit:'A'}),/newly pin/)
  s.registers.movement.trigger.declared=null
  s=cw(s,'detach',{unit:'A'})
  assert.equal(s.units.A.cp,1)
  assert(!f(s).attached.A)
})

test('R-179 Ramcke pays two infantry points while keeping the heavy weapons attachment role', () => {
  let s=board()
  const u=addCounter(s,'unit:de:i-kroh-bn','Tripoli',{toe:6})
  assert.equal(f(s).profiles[u.id].specialty,'heavyWeapons')
  s=axis(s,'receive',{id:'rp',kind:'infantry',model:'infantry',quantity:3,hex:'Tripoli',schedule:'setup',target:u.id,ready:true})
  s.phase='reorganization'
  s=command(s,'axis','absorb',{unit:u.id,lot:'rp',quantity:1})
  assert.equal(f(s).lots.rp.quantity,1)
  assert.equal(s.units[u.id].toe,7)
})

test('§§8.83, 20.46 delivery uses full off-map stages and real origin fuel even on reversal', () => {
  let s=board()
  const u=add(s,'Pz','armor',{hex:'A2802',toe:2,cpa:10},'axis')
  s.depots.source={id:'source',side:'axis',hex:'Tripoli',kind:'dump',stock:{stores:20,fuel:100,water:0,ammo:0}}
  const key=receiveRepaired(s,'axis','Tripoli','tank','weapon:de:pz-ii',1)
  f(s).lots[key].target=u.id
  s.phase='trucks'
  const go={lot:key,to:'A2802'}
  s=command(s,'axis','transit',go)
  assert.equal(s.world!.forces!.transit[key].position,1)
  assert.equal(f(s).lots[key].cp,10)
  const spent=100-s.depots.source.stock.fuel
  assert(spent>0)
  assert.throws(()=>command(s,'axis','transit',go),/entire CPA/)
  finishStage(s)
  s.phase='trucks'
  s.phasing='axis'
  assert.throws(()=>command(s,'axis','transit',{lot:key,to:'Tunis'}),/route/)
  s=command(s,'axis','transit',{lot:key,to:'Tripoli'})
  assert(!s.world!.forces!.transit[key])
  assert.equal(f(s).lots[key].hex,'Tripoli')
  assert.equal(s.depots.source.stock.fuel,100-spent*2)
  assert.equal(s.depots.source.stock.stores,16)
})

test('§§17.6, 27.89 a commando lot cannot use the three-stage infantry shortcut', () => {
  let s=fixture('setup')
  add(s,'sas')
  add(s,'teacher')
  s=cw(s,'profile',{unit:'sas',specialty:'sas'})
  s=cw(s,'receive',{id:'three',schedule:'start',kind:'infantry',model:'infantry',quantity:3,hex:'Cairo',target:'sas'})
  s.phase='training'
  assert.throws(()=>cw(s,'trainLot',{lot:'three',trainer:'teacher'}),/commandos/)
  for (let stage=0;stage<12;stage++) {
    assert.equal(f(s).lots.three.ready,false)
    s=cw(s,'trainLot',{lot:'three',trainer:'sas'})
    finishStage(s)
  }
  assert.equal(f(s).lots.three.ready,true)
  s.phase='reorganization'
  s=cw(s,'absorb',{unit:'sas',lot:'three',quantity:1})
  assert(!f(s).lots.three)
  assert.equal(s.units.sas.toe,5)
})

test('§63.47 qualifying GT 106 releases one combined quarter, GT 108 releases by type', () => {
  let s=fixture('convoySchedule',{scenario:'long-retreat',turn:102})
  for (const kind of ['gun','infantry','recce']) {
    s=axis(s,'pool',{id:kind,kind,model:kind,tons:10,total:100,limit:5})
    s=axis(s,'plan',{id:'lot-'+kind,pool:kind,quantity:1,turn:104,stage:1})
  }
  const ids=axisAwaiting(s,104)
  shipReplacements(s,ids,104,1)
  s.turn=104
  landReplacements(s,ids,'Tripoli',{})
  f(s).releaseTripoli=true
  s.turn=106
  s.phase='arrivals'
  forces.enter!(s)
  assert.deepEqual(f(s).releaseQuota,{total:1})
  s=axis(s,'releaseLot',{lot:ids[0],quantity:1,as:'first'})
  assert.throws(()=>axis(s,'releaseLot',{lot:ids[1],quantity:1,as:'next'}),/release/)
  s.turn=108
  forces.enter!(s)
  assert.deepEqual(f(s).releaseQuota,{infantry:1,recce:1})
  s.world={seed:55,draws:0,control:{}}
  commands.auto!(s)
  assert(Object.values(f(s).lots).every(l=>!l.locked))
})

test('§§19.71, 61.41 optional German opening groups and additional markers beyond the sheets', () => {
  let s=board('fox')
  for (let i=1;i<=8;i++) {
    const u=add(s,'G'+i,'infantry',{hex:'Tripoli'},'axis')
    s=command(s,'axis','group',{members:[u.id]})
    const k=f(s).attached[u.id]
    assert.equal(f(s).profiles[k].level,'group')
    assert.equal(s.units[u.id].cp+s.units[k].cp,0)
  }
  assert.equal(new Set(Object.values(f(s).attached)).size,8)
  assert(s.units['unit:de:kg-voss'])
  add(s,'I','infantry',{hex:'Tripoli',italian:true},'axis')
  assert.throws(()=>command(s,'axis','group',{members:['I']}),/Only German/)
})

test('§20.74 commanders may exchange stage mixes atomically, preserving the aggregate balance and points', () => {
  let s=board()
  schedule(s,3)
  const lots=Object.values(f(s).lots)
  const first=lots.find(l=>l.kind==='infantry' && l.due.stage===1)!
  const second=lots.find(l=>l.kind==='truck' && l.model==='medium' && l.due.stage===2)!
  const a={lot:first.id,stage:2,quantity:3}, b={lot:second.id,stage:1,quantity:3}
  const total=lots.reduce((n,l)=>n+l.quantity,0)
  assert.throws(()=>command(s,'cw','reschedule',{moves:[a]}),/evenly/)
  s=command(s,'cw','reschedule',{moves:[a,b]})
  assert.equal(f(s).lots[first.id].quantity,first.quantity-3)
  assert.equal(f(s).lots[second.id].quantity,second.quantity-3)
  assert.equal(Object.values(f(s).lots).reduce((n,l)=>n+l.quantity,0),total)
  assert.equal(s.world!.draws,5)
  schedule(s,4)
  assert.throws(()=>command(s,'cw','reschedule',{moves:[a,b]}),/current production/)
})

test('§9.4 a home arrival may share the final stacking point with a partial replacement lot', () => {
  let s=board()
  const hex='E1829'
  add(s,'division','infantry',{hex,stacking:5})
  add(s,'brigade','infantry',{hex,stacking:2})
  s=cw(s,'receive',{id:'partial',schedule:'start',kind:'infantry',model:'infantry',quantity:2,hex})
  assert.equal(stackLoad(s,hex,occupied(s,hex,'cw')).points,8)
  s.phase='convoySchedule'
  s.turn=11
  s=cw(s,'plan',{pool:'cw:25-pounder',id:'guns',quantity:3,turn:15,stage:1,hex})
  s=cw(s,'plan',{pool:'cw:25-pounder',id:'more',quantity:1,turn:15,stage:1,hex})
  landDue(s,15)
  assert.equal(f(s).lots.guns.state,'landed')
  assert.equal(f(s).lots.guns.hex,hex)
  assert.equal(f(s).lots.more.state,'landed')
  assert.notEqual(f(s).lots.more.hex,hex)
  assert.equal(stackLoad(s,hex,occupied(s,hex,'cw')).points,8)
})
