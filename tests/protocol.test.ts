import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { createMatch, replay, viewRegisters, type GameLog, type Match } from '../src/index.ts'
import { readJson } from '../src/files.ts'
import { respond } from '../src/protocol.ts'

function ask(m: Match, request: unknown) {
  return JSON.parse(JSON.stringify(respond(m, request)))
}

test('the JSON protocol gives the printed board and range, separately from legal movement', () => {
  const m = createMatch({scenario:'last-chance'})
  assert.deepEqual(ask(m, {op:'place', id:'tobruk'}), {ok:true,hexes:['C4807']})
  const h = ask(m,{op:'hex',hex:'d 2228'})
  assert.equal(h.cell.id,'D2228')
  assert.equal(h.neighbors.length,6)
  assert.ok(h.neighbors.find((n:{to:string})=>n.to==='D2328').features.includes('escarpment'))
  assert.equal(ask(m,{op:'distance',from:'D2228',to:'D2328'}).distance,1)
  assert.equal(ask(m,{op:'distance',from:'C4807',to:'M0505'}).distance,null)
  assert.equal(ask(m,{op:'hex',hex:'E9999'}).ok,false)
  assert.equal(ask(m,{op:'distance',from:'Z9999',to:'C4807'}).ok,false)
  assert.equal(m.length,0)
})

test('failed submissions disclose only the same diagnostics as player validation', () => {
  const m = createMatch({scenario:'graziani',mode:'land'})
  while (m.phase !== 'movement') {
    assert.ok(m.actor && m.length < 100)
    m.submit({actor:m.actor,name:'pass'})
  }
  const before=m.hash
  for (const data of [{unit:'hidden',path:['D2228']},{unit:'hidden',path:['D2228'],terrain:'clear'}]) {
    const action={actor:m.actor,name:'movement.move',data}
    const validated=ask(m,{op:'validate',action})
    const submitted=ask(m,{op:'submit',action,revision:m.length})
    assert.equal(validated.ok,false)
    assert.deepEqual(submitted,{...validated,revision:m.length})
    assert.doesNotMatch(submitted.error,/hidden/)
    assert.match(submitted.error,'terrain' in data ? /terrain/ : /§/)
  }
  assert.equal(m.hash,before)
})

test('an external process can step and resume an exact match with JSON lines', () => {
  const dir=mkdtempSync(join(tmpdir(),'cna-session-'))
  const log=join(dir,'orders.json')
  const state=join(dir,'state.json')
  function command(args:string[],requests:unknown[]) {
    const run=spawnSync(process.execPath,['src/cli.ts','session',...args],{
      input:requests.map(q=>typeof q==='string'?q:JSON.stringify(q)).join('\n')+'\n', encoding:'utf8',
    })
    assert.equal(run.status,0,run.stderr)
    return run.stdout.trim().split('\n').map(line=>JSON.parse(line))
  }
  try {
    const first=command(['--scenario','graziani','--mode','land','--seed','83','--log',log],[
      '{broken',{op:'submit',action:{actor:'axis',name:'pass'},revision:0},
      {op:'submit',action:{actor:'axis',name:'pass'},revision:0},
      {op:'status'},
    ])
    assert.equal(first.length,5)
    assert.equal(first[0].status.current,'axis')
    assert.equal(first[1].ok,false)
    assert.equal(first[2].status.current,'cw')
    assert.equal(first[3].ok,false)
    assert.deepEqual(first[2],first[4])
    const saved = join(dir, 'checkpoint.json.gz')
    const second=command(['--resume',log,'--log',saved,'--state',state],[
      {op:'submit',revision:1,action:{actor:'cw',name:'pass'}},
    ])
    assert.deepEqual(second[0],first[4])
    assert.equal(second[1].status.revision,2)
    const fromDisk=replay(JSON.parse(gunzipSync(readFileSync(saved)).toString()))
    assert.equal(fromDisk.length,2)
    assert.deepEqual(JSON.parse(JSON.stringify(fromDisk.snapshot())), JSON.parse(readFileSync(state,'utf8')))
    const third = command(['--resume',saved,'--log',log], [{op:'status'}])
    assert.deepEqual(third[0],second[1])
    assert.deepEqual(fromDisk.log(),JSON.parse(readFileSync(log,'utf8')))
  } finally { rmSync(dir,{recursive:true,force:true}) }
})

test('register selection across JSON returns the same grants and never changes the current player', () => {
  const m = createMatch({scenario:'last-chance'})
  for (const side of ['axis','cw']) {
    assert.equal(m.actor,side)
    const before = m.hash
    const full = ask(m,{op:'view'}).view
    assert.deepEqual(Object.keys(full.registers),viewRegisters)
    for (const registers of [[],['supply','transport'],['forces','combat','movement'],viewRegisters]) {
      const partial = ask(m,{op:'view',registers})
      const expected = Object.fromEntries(registers.map(k=>[k,full.registers[k]]))
      assert.deepEqual(partial,{ok:true,view:{...full,registers:expected}})
    }
    for (const value of [{registers:['weather','seed']},{registers:['world']},{actor:side},{registers:'combat'}]) {
      assert.equal(ask(m,{op:'view',...value}).ok,false)
    }
    assert.equal(m.hash,before)
    m.submit({actor:m.actor!,name:'pass'})
  }
})

test('a full game survives host restarts during sealed fire, prisoner intake, reaction and fallback', () => {
  const log = readJson('examples/last-chance.json') as GameLog
  const actions = log.actions
  // Deliberate checkpoints in the published log. A change to this fixture
  // should preserve coverage of decisions that can interrupt a phase.
  const stops = [
    [76, 'barragePlan', null],
    [86, 'assault', 'prisoners'],
    [101, 'reaction', null],
    [354, 'assault', 'fallback'],
    [actions.length, 'finished', null],
  ] as const
  const dir = mkdtempSync(join(tmpdir(),'cna-commanders-'))
  try {
    let start = 0, previous
    const checkpoint = (i:number) => join(dir,i+'.json.gz')
    for (const [end,phase,interrupt] of stops) {
      const args = start ? ['--resume',checkpoint(start)] :
        ['--scenario',log.options.scenario,'--mode',log.options.mode,'--seed',String(log.options.seed)]
      // Send only the command, never the saved dice, clock or private state.
      const requests = actions.slice(start,end).map(({actor,name,data},i) =>
        JSON.stringify({op:'submit',revision:start+i,action:{actor,name,data}}))
      const run = spawnSync(process.execPath,['src/cli.ts','session',...args,'--log',checkpoint(end)],{
        input:requests.join('\n')+'\n', encoding:'utf8', maxBuffer:8<<20,
      })
      assert.equal(run.status,0,run.stderr || String(run.error))
      const replies = run.stdout.trim().split('\n').map(line=>JSON.parse(line))
      assert.equal(replies.length,end-start+1)
      if (previous) assert.deepEqual(replies[0],previous)
      for (const [i,r] of replies.entries()) {
        assert.ok(r.ok,JSON.stringify(r))
        assert.equal(r.status.revision,start+i)
        assert.equal(r.status.current,actions[start+i]?.actor ?? null)
      }
      previous = replies.at(-1)
      assert.equal(previous.status.phase,phase)
      assert.equal(previous.status.interrupt ?? null,interrupt)
      start = end
    }
    assert.deepEqual(readJson(checkpoint(start)),log)
    assert.deepEqual(previous.status.result,replay(log).result)
  } finally { rmSync(dir,{recursive:true,force:true}) }
})
