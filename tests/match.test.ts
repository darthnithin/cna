import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  createMatch, replay, orderCatalog, orderSchema, playBots, statechart,
  adjacent, cells, sides, type Match, type Action,
} from '../src/index.ts'
import { finalFacts } from '../src/world/victory.ts'
import { score } from '../src/victory.ts'
import { respond, status } from '../src/protocol.ts'
import { diceSince, roll } from '../src/random.ts'
import { fixture } from '../src/testing.ts'

function step(m: Match) {
  assert.ok(m.actor)
  m.submit({actor:m.actor,name:'pass'})
}
function until(m: Match, phase: string) {
  while (m.phase !== phase) {
    assert.ok(m.length < 150)
    step(m)
  }
}
function reject(m: Match, order: unknown) {
  const old = m.hash, length = m.length
  assert.equal(m.validate(order).ok,false)
  assert.throws(() => m.submit(order as Action))
  assert.equal(m.hash,old)
  assert.equal(m.length,length)
}

test('real setup, actor locks, immutable observations and the commander-only boundary', () => {
  assert.throws(() => createMatch({scenario:'fox', openingRoll:true}))
  const m = createMatch({ scenario:'graziani', mode:'land', seed:0 })
  assert.equal(m.phase,'setup')
  assert.equal(m.actor,'axis')
  const own = m.port('axis'), enemy = m.port('cw')
  const state = m.snapshot(), before = m.hash
  const v = own.view()
  assert.ok(Object.keys(state.units).length >= 250)
  assert.ok(Object.keys(state.depots).length)
  assert.ok(Object.keys(v.units).length && v.enemy.units.length)
  assert.ok(Object.values(v.units).every(u=>u.side==='axis'))
  assert.ok(!('world' in v) && !('seed' in v) && !('draws' in v))
  assert.deepEqual(enemy.status().choices,[])
  assert.deepEqual(enemy.status().orders,[])
  Object.values(v.units)[0].toe = 999
  state.world!.control = {}
  state.phase = 'finished'
  assert.equal(before, m.hash)
  for (const order of [
    { actor:'referee',name:'pass' }, { actor:'cw',name:'pass' },
    { actor:'axis',name:'pass',dice:[6,6] }, { actor:'axis',name:'pass',data:{result:'axis'} },
    { actor:'axis',name:'unit.add',data:{id:'ghost'} }, { actor:'axis',name:'score',data:{facts:{}} },
    { actor:'axis',name:'table.axisPresence',data:{german:true} },
    { actor:'axis',name:'weather',data:{dice:[6,6]} },
    { actor:'axis',name:'movement.move',data:{unit:'ghost',path:['E3212']} },
  ]) reject(m, order)
  step(m)
  assert.equal(m.actor,'cw')
  assert.equal(m.phase,'setup')
  reject(m,{ actor:'axis',name:'pass' })
  assert.deepEqual(replay(JSON.parse(JSON.stringify(m.log()))).snapshot(),m.snapshot())
})

test('the exported statechart is closed, including alternating command, reaction and repeat paths', () => {
  const { nodes, initial, terminal, interrupts } = statechart()
  assert.deepEqual(interrupts.map(i => i.kind), ['fallback', 'prisoners', 'intercept'])
  assert.deepEqual(interrupts[0].phases, ['assault'])
  assert.deepEqual(interrupts[2].phases, ['trucks'])
  for (const w of interrupts) {
    assert.ok(w.phases.length && w.orders.length)
    for (const name of w.orders) assert.ok(orderSchema(name).phases.every(p => w.phases.includes(p)))
  }
  const byId = new Map(nodes.map(n=>[n.id,n]))
  assert.equal(initial,'setup')
  assert.equal(terminal,'finished')
  const reachable=new Set<string>([initial])
  for (const id of reachable) {
    const n=byId.get(id as typeof nodes[number]['id'])
    assert.ok(n)
    for (const r of n.routes) reachable.add(r.to)
    assert.equal(n.routes.length === 0,id === terminal)
    assert.notEqual(n.role,'referee')
  }
  assert.equal(reachable.size,nodes.length)
  // A cycle can have no dead ends and still trap a game. Walk backwards
  // from the verdict as a second, independent check of the exported edges.
  const canFinish = new Set<string>([terminal])
  for (const id of canFinish)
    for (const n of nodes) if (n.routes.some(r => r.to === id)) canFinish.add(n.id)
  assert.deepEqual(nodes.filter(n => !canFinish.has(n.id)).map(n => n.id), [])
  assert.deepEqual(byId.get('movement')!.routes.map(r=>r.to),['reaction','breakdown'])
  assert.equal(byId.get('reaction')!.routes[0].to,'movement')
  assert.deepEqual(byId.get('release')!.routes, [
    { to:'movement', via:'repeat' },
    { to:'reserve', via:'next', when:'Brevity second player' },
    { to:'stageEnd', via:'next', when:'Brevity' },
    { to:'trucks', via:'next' },
  ])
  const catalog=orderCatalog()
  assert.ok(catalog.length>100)
  assert.ok(catalog.every(x=>!x.name.startsWith('table.') && !x.name.startsWith('unit.')))
  for(const action of catalog) {
    assert.ok(nodes.some(n=>n.orders.includes(action.name)), action.name)
    const data=JSON.stringify(action.data)
    assert.doesNotMatch(data, /"(?:dice|die|roll|zoc|hexside|terrain|enemyFree|targetDelta|distance|eligible|legalStack)"\s*:/,action.name)
  }
  assert.equal(orderSchema('movement.move').data.additionalProperties,false)
})

test('host keeps a movement atomic across invalid legs and refuses supplied map facts', () => {
  const m = createMatch({ scenario:'graziani',mode:'land',seed:1979 })
  until(m,'movement')
  const p = m.port('axis')
  const original = m.snapshot()
  const candidate = Object.values(p.view().units).find(u =>
    ['infantry','recce','armor'].includes(u.kind) && !original.registers.forces.attached[u.id] && p.moves(u.id).length)
  assert.ok(candidate)
  const unit=candidate.id, to=p.moves(unit)[0]
  assert.ok(cells.get(to) && adjacent(candidate.hex,to))
  assert.deepEqual(m.snapshot(),original)
  const order = (data: Action['data']): Action => ({ actor:'axis',name:'movement.move',data:{unit,path:[to],...data} })
  const invalid: Action['data'][] = [
    { path:['E9999'] }, {path:['M0805']}, {path:[to,'E9999']},
    {path:[{to,terrain:'clear',zones:[]}]}, {adjacent:true}, {dice:[1,1]}, {zoc:false},
    {stackLimit:100}, {cost:0}, {legalStack:true}, {supplyPath:[]}, {enemyFree:true},
    {unit:Object.values(original.units).find(u=>u.side==='cw')!.id},
  ]
  for (const bad of invalid) reject(m, order(bad))
  const decision=order({})
  assert.deepEqual(m.validate(decision),{ok:true})
  assert.deepEqual(m.snapshot(),original)
  m.submit(decision)
  assert.equal(m.snapshot().units[unit].hex,to)
  assert.ok(m.snapshot().units[unit].cp>0)
  const log=m.log()
  assert.deepEqual(replay(JSON.parse(JSON.stringify(log))).snapshot(),m.snapshot())
  const alt=structuredClone(log)
  alt.actions.at(-1)!.data.path=['E9999']
  assert.throws(()=>replay(alt),/Action/)
  const wrong=structuredClone(log)
  wrong.actions[0].phase='assault'
  assert.throws(()=>replay(wrong),/sequence/)
  assert.throws(()=>replay({...log, stateHash:'0'.repeat(64)}),/hash/)
  assert.throws(()=>replay({...log, state:original}))
})

test('validation caches only the exact order, detaches nested choices and expires them on commit', () => {
  const m = createMatch({scenario:'last-chance',mode:'full'})
  const p = m.port('axis'), start = m.hash
  const data = {truck:'truck:axis:convoy:0:medium:0',cargo:{fuel:612,ammo:20,water:200,stores:45}}
  const order = {actor:'axis' as const,name:'setup.load',data}
  assert.deepEqual(p.validate(order),{ok:true})
  assert.equal(m.hash,start)
  data.cargo.fuel = 1_000_000
  assert.throws(() => m.submit(order))
  assert.equal(m.hash,start)
  data.cargo.fuel = 612
  assert.deepEqual(p.validate(order),{ok:true})
  data.cargo.fuel = 1
  m.submit(order)
  data.cargo.fuel = 0
  const log = m.log()
  assert.deepEqual(log.actions[0].data, {truck:data.truck,cargo:{...data.cargo,fuel:1}})
  assert.deepEqual(m.snapshot(),replay(log).snapshot())
  assert.deepEqual(p.validate({name:'pass'}),{ok:true})
  m.submit({actor:'axis',name:'pass'})
  assert.equal(m.actor,'cw')
  const after = m.hash
  assert.throws(() => m.submit({actor:'axis',name:'pass'}))
  assert.equal(m.hash,after)
})

test('a prepared order must match the in-process numeric values as well as the wire representation', () => {
  const m = createMatch({ scenario:'last-chance', mode:'full' })
  const truck = 'truck:axis:convoy:0:medium:0'
  const cargo = { fuel:-0, ammo:20, water:200, stores:45 }
  const order = { actor:'axis' as const, name:'setup.load', data:{ truck, cargo } }
  assert.deepEqual(m.validate(order), {ok:true})
  cargo.fuel = 0
  m.submit(order)
  const state = m.snapshot()
  assert.equal(state.registers.transport.trucks[truck].cargo.fuel, 0)
  assert.deepStrictEqual(state, replay(m.log()).snapshot())
})

test('an invalid order after many rolls restores the complete board, receipts and future random stream', () => {
  const log = JSON.parse(readFileSync(new URL('../examples/last-chance.json',import.meta.url),'utf8'))
  const m = createMatch(log.options)
  // Exercise a long journal, a new checkpoint and a turn with 165 die rolls.
  for (const {actor,name,data} of log.actions.slice(0,100)) {
    if ([31,63,95].includes(m.length)) {
      const before = m.snapshot(), receipts = m.log()
      assert.throws(() => m.submit({actor,name:'pass',data:{illegal:true}}))
      assert.deepStrictEqual(m.snapshot(),before)
      assert.deepStrictEqual(m.log(),receipts)
    }
    if (m.length === 67) {
      // Syntactically valid and in phase, but the second leg is illegal.
      // Exercise rule rollback separately from rejecting malformed input.
      const bad = { actor, name, data:{ ...data, path:[...data.path, 'E9999'] } }
      const before = m.snapshot(), receipts = m.log()
      assert.equal(m.validate(bad).ok, false)
      assert.throws(() => m.submit(bad))
      assert.deepStrictEqual(m.snapshot(), before)
      assert.deepStrictEqual(m.log(), receipts)
    }
    m.submit({actor,name,data})
  }
  assert.deepEqual(m.log().actions,log.actions.slice(0,100))
  const resumed = replay(m.log())
  for (const {actor,name,data} of log.actions.slice(100,105)) {
    resumed.submit({actor,name,data})
    m.submit({actor,name,data})
  }
  assert.deepStrictEqual(m.snapshot(),resumed.snapshot())
  assert.deepEqual(m.log().actions,log.actions.slice(0,105))
})

test('long uninterrupted play, alternative orders and preview reads conserve every receipt', () => {
  const log = JSON.parse(readFileSync(new URL('../examples/last-chance.json',import.meta.url),'utf8'))
  const m = createMatch(log.options)
  const ports = { axis:m.port('axis'), cw:m.port('cw') }
  for (const { actor, name, data } of log.actions.slice(0, 260)) {
    const order = { actor, name, data }
    if ([223, 231, 247].includes(m.length)) {
      const before = m.snapshot(), receipts = m.log()
      const view = ports.axis.view(), status = ports.cw.status()
      assert.deepEqual(m.validate(order), { ok: true })
      assert.deepEqual(m.snapshot(), before)
      assert.deepEqual(m.log(), receipts)
      assert.deepEqual(ports.axis.view(), view)
      assert.deepEqual(ports.cw.status(), status)
      assert.equal(m.validate({ actor, name:'pass', data:{ extra:true } }).ok, false)
      assert.deepEqual(m.validate(order), { ok: true })
    }
    m.submit(order)
  }
  assert.deepEqual(m.log().actions, log.actions.slice(0, 260))
  assert.deepEqual(m.snapshot(), replay(m.log()).snapshot())
})

test('reads during a prepared transition expose only the committed revision, including moves and dice', () => {
  const log = JSON.parse(readFileSync(new URL('../examples/last-chance.json',import.meta.url),'utf8'))
  const m = createMatch(log.options)
  const axis = m.port('axis'), cw = m.port('cw')
  for (const { actor, name, data, dice } of log.actions.slice(0, 110)) {
    const order = { actor, name, data }
    if (m.length === 67) {
      const moves = axis.moves(data.unit)
      assert.ok(moves.includes(data.path[0]))
      const view = axis.view()
      assert.ok(axis.validate(order).ok)
      assert.deepEqual(axis.moves(data.unit), moves)
      assert.deepEqual(axis.view(), view)
      assert.ok(axis.validate({ name: 'pass' }).ok)
      // A different submission must displace the prepared pass, including
      // the candidate board seen by any old movement probe.
    } else if (m.length === 73) {
      assert.equal(dice.length, 165)
      const before = m.snapshot(), receipts = m.log(), own = cw.status(), enemy = axis.view()
      assert.ok(cw.validate(order).ok)
      assert.equal(m.actor, actor)
      assert.equal(m.phase, before.phase)
      assert.deepEqual(cw.status(), own)
      assert.deepEqual(axis.view(), enemy)
      assert.deepEqual(m.snapshot(), before)
      assert.deepEqual(m.log(), receipts)
      assert.equal(m.validate({ ...order, data: { illegal: true } }).ok, false)
      assert.deepEqual(m.log(), receipts)
    } else if (m.length === 108) {
      assert.ok(dice.length > 100)
      assert.ok(m.validate(order).ok)
      assert.ok(m.validate(order).ok)
    }
    m.submit(order)
    if (m.length === 68) assert.deepEqual(axis.moves(data.unit), replay(m.log()).port('axis').moves(data.unit))
  }
  assert.deepEqual(m.log().actions, log.actions.slice(0, 110))
  assert.deepEqual(m.snapshot(), replay(m.log()).snapshot())
})

test('JSON host only accepts requests at the current revision and never accepts a referee snapshot', () => {
  const m=createMatch({scenario:'graziani',mode:'land'})
  const q=(x:unknown)=>respond(m,JSON.parse(JSON.stringify(x)))
  assert.equal(status(m).current,'axis')
  assert.equal(q({op:'view',actor:'cw'}).ok,false)
  assert.equal(q({op:'schema',name:'movement.move'}).ok,true)
  assert.equal(q({op:'load',state:{phase:'finished'}}).ok,false)
  assert.equal(q({op:'validate',action:{actor:'axis',name:'pass'}}).ok,true)
  assert.equal(m.length,0)
  assert.equal(q({op:'submit',revision:0,action:{actor:'axis',name:'pass'}}).ok,true)
  assert.equal(q({op:'submit',revision:0,action:{actor:'cw',name:'pass'}}).ok,false)
  assert.equal(m.length,1)
  assert.equal(q({op:'submit',revision:1,action:{actor:'cw',name:'pass'}}).ok,true)
  assert.equal(m.length,2)
})

test('§44.11 Malta is an inset for ships and aircraft, never a land supply placement area', () => {
  const m = createMatch({scenario:'graziani',mode:'land'})
  until(m, 'arrivals')
  const p = m.port('axis')
  assert.ok(p.status().orders.includes('supply.dummy'))
  reject(m, { actor: 'axis', name: 'supply.dummy', data: { hex: 'M0505' } })
  m.submit({ actor: 'axis', name: 'supply.dummy', data: { hex: 'A2703' } })
  assert.ok(Object.values(p.view().depots).some(d => d.kind === 'dummy' && d.hex === 'A2703'))
})

test('dice receipts agree with actual draws even across unsigned wraparound', () => {
  const s=fixture('setup')
  s.world={seed:0xffffffff,draws:0,control:{}}
  const sequence=Array.from({length:2500},()=>roll(s))
  assert.deepEqual(diceSince(s,0),sequence)
  assert.deepEqual(diceSince(s,981),sequence.slice(981))
  assert.deepEqual(diceSince(s,2500),[])
  assert.deepEqual(new Set(sequence),new Set([1,2,3,4,5,6]))
})

test('two independent scripted commanders play every Last Chance stage in full mode and replay exactly', () => {
  const match = playBots({ scenario:'last-chance', mode:'full', seed:1979 })
  const final = match.snapshot(), log = match.log()
  assert.ok(Object.keys(final.units).length >= 800)
  assert.ok(Object.keys(final.registers.air.planes).length > 1000)
  assert.equal(final.turn,102)
  assert.equal(final.stage,3)
  assert.equal(final.phase,'finished')
  assert.equal(match.actor,null)
  assert.equal(final.result?.rule,'63.91')
  assert.deepEqual(final.result,score('last-chance',finalFacts(final)))
  assert.deepEqual(log.actions.filter(a=>a.name==='declare').map(a=>a.stage),[1,2,3])
  for(const actor of sides) {
    const list=log.actions.filter(a=>a.actor===actor)
    assert.equal(list[0].phase,'setup')
    assert.ok(list.some(a=>a.name==='setup.load'))
    assert.ok(list.some(a=>a.name==='transport.move'))
    assert.ok(list.some(a=>a.name==='transport.unload'))
    assert.ok(list.some(a=>a.name==='movement.move'))
    assert.ok(list.some(a=>a.name==='air.assign'))
    assert.ok(list.some(a=>a.name==='combat.barragePlan'))
    assert.ok(list.some(a=>a.name==='combat.assault'))
  }
  const rolls=log.setupDice.length+log.actions.reduce((v,a)=>v+a.dice.length,0)
  assert.equal(rolls,final.world!.draws)
  assert.ok(rolls>0)
  assert.throws(()=>match.submit({actor:'cw',name:'pass'}),/over/)
  const raw=JSON.stringify(log)
  const sample = JSON.parse(readFileSync(new URL('../examples/last-chance.json', import.meta.url), 'utf8'))
  assert.deepStrictEqual(log, sample, 'Record a fresh example if the approved rules or scripts changed')
  const repeated=replay(JSON.parse(raw))
  assert.deepStrictEqual(repeated.snapshot(),final)
  assert.deepStrictEqual(repeated.log(),log)
  assert.equal(repeated.hash,match.hash)
  const bad=JSON.parse(raw)
  bad.setupDice[0]=bad.setupDice[0]%6+1
  assert.throws(()=>replay(bad),/dice/)
  const event=log.actions.find(a=>a.dice.length)!
  event.dice[0]=event.dice[0]%6+1
  assert.throws(()=>replay(log),/dice/)
  assert.equal(JSON.stringify(match.log()),raw)
})
