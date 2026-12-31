import test from 'node:test'
import assert from 'node:assert/strict'
import { createMatch, replay, type Action } from '../src/index.ts'
import { readJson } from '../src/files.ts'
import { digest, judge, receipt } from '../tools/brevity/judge.ts'
import { runLocal } from '../tools/brevity/local.ts'
import { runs, type Script } from '../tools/brevity/orders.ts'
import type { Trace } from '../tools/brevity/trace.ts'
import report from '../docs/brevity.json' with { type:'json' }

const guards = 'unit:cw:3-cldgds'
const garrison = 'unit:it:ii-20-infantry-bn'
const fixture = () => readJson('tests/fixtures/brevity-1979.json.gz') as { plan:Script, local:Trace, peer:Trace }

test('both morale rolls precede both loss rolls at Halfaya, §§15.61 and 15.75', () => {
  const { plan, peer } = fixture()
  const trace = runLocal(plan,[1,1,6,6,3,3,1,1,2])
  assert.deepEqual(trace.combat,[{ type:'assault',attack:33,defense:11,column:2,
    attackerLoss:5,defenderLoss:25,retreat:0,engaged:false }])
  for (const t of [trace,peer]) {
    const units = t.checkpoints.find(c => c.key === '1A.combat')!.units
    assert.equal(units[guards].toe,5)
    assert.equal(units[garrison].toe,6)
    assert.equal(units[guards].cohesion,-1)
  }
  assert.deepEqual(judge(plan,trace,peer), report.results.find(r => r.seed === plan.seed && r.name === plan.name))
})

test('a missing, extra or incorrect observation cannot hide in a classified difference', () => {
  const { plan, local, peer } = fixture()
  for (const corrupt of [
    (t: Trace) => { t.checkpoints[0].units['unit:cw:4-rtr'].cpa++ },
    (t: Trace) => { t.checkpoints[1].units[guards].cp-- },
    (t: Trace) => { t.checkpoints.at(-1)!.units[guards].cohesion = 0 },
    (t: Trace) => { delete t.checkpoints[3].units[garrison] },
    (t: Trace) => { t.checkpoints[0].rolls.push(3) },
    (t: Trace) => { t.faces.shift() },
    (t: Trace) => { t.checkpoints[2].control.C4020 = 'cw' },
    (t: Trace) => { t.combat.length = 0 },
  ]) {
    const altered = structuredClone(peer)
    corrupt(altered)
    assert.throws(() => judge(plan,local,altered))
  }
})

test('comparison dice are private to the test driver and cannot be sent to a match or replay', () => {
  const { plan } = fixture()
  const extra = { comparisonDice:[1,2,3] }
  assert.throws(() => createMatch({ scenario:'brevity', ...extra }))
  const m = createMatch({ scenario:'brevity' })
  assert.throws(() => m.submit({ actor:'axis',name:'pass',...extra }))
  assert.throws(() => replay({ ...m.log(), options:{ ...m.log().options, ...extra } }))
  assert.throws(() => runLocal(plan,[1,1,6,6]), /exhausted comparison dice/)
  assert.throws(() => runLocal(plan,[7]), /exhausted comparison dice/)
})

test('all paired orders reproduce the recorded local receipts offline, including refusals and dice', () => {
  assert.equal(runs.length, report.results.length)
  for (const [i, plan] of runs.entries()) {
    const expected = report.results[i], id = plan.name+'-'+plan.seed
    assert.equal(digest(plan), expected.orders, id)
    const local = runLocal(plan,Array.from(expected.faces,Number))
    assert.equal(local.faces.join(''), expected.faces, id)
    assert.deepEqual(receipt(local),expected.local,id)
    assert.deepEqual(local.checkpoints.at(-1)?.result,expected.result,id)
  }
})

test('legal orders through the live ports achieve every Brevity score, including a last-half recapture', () => {
  const cases = ['stand-fast','long-approach','recapture','take-the-road','drive-to-bardia']
  for (const [held,name] of cases.entries()) {
    const plan = runs.find(r => r.name === name)!
    const m = createMatch({scenario:'brevity',seed:plan.seed})
    const ports = { axis:m.port('axis'),cw:m.port('cw') }
    for (const {actor,order,error} of runLocal(plan,[]).entries) {
      assert.equal(error,undefined)
      assert.equal(m.actor,actor)
      assert.deepEqual(ports[actor].validate(order as Action),{ok:true})
      m.submit(order as Action)
    }
    const s = m.snapshot()
    assert.equal(s.world!.draws,0)
    assert.equal(m.actor,null)
    assert.equal(m.result?.winner,held < 2 ? 'axis' : 'cw')
    assert.equal(m.result?.level,['victory','victory','marginal','tactical','decisive'][held])
    assert.deepEqual(m.result?.points,{axis:4-held,cw:held})
    if (name === 'recapture') {
      assert.equal(s.units['unit:de:ii-5-pz-bn'].hex,'C4020')
      assert.equal(s.world!.control.C4020,'axis')
    }
    assert.deepEqual(replay(m.log()).snapshot(),s)
  }
})
