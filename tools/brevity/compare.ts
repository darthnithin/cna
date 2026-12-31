import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { readJson, writeJson } from '../../src/files.ts'
import { judge } from './judge.ts'
import { runLocal } from './local.ts'
import { runs } from './orders.ts'
import { engineCommit, openPeer, rulesCommit } from './peer.ts'
import { runPeer } from './remote.ts'

const { values } = parseArgs({ options:{
  peer:{ type:'string', default:'.git/peer' }, traces:{ type:'string' }, write:{ type:'boolean' },
} })
const output = 'docs/brevity.json'
const folder = mkdtempSync(join(tmpdir(), 'cna-brevity-'))
const results: ReturnType<typeof judge>[] = []
try {
  const peer = openPeer(values.peer,join(folder,'bridge'))
  try {
    if (values.traces) mkdirSync(values.traces, {recursive:true})
    for (const plan of runs) {
      const id = plan.name+'-'+plan.seed
      try {
        const { trace:other, tape, log } = await runPeer(peer,plan)
        const local = runLocal(plan,tape)
        if (values.traces) writeJson(join(values.traces,id+'.json.gz'), { plan, local, peer:other, log })
        results.push(judge(plan,local,other))
      } catch (cause) {
        throw new Error('Failed independent comparison for '+id, {cause})
      }
    }
  } finally {
    await peer.close()
  }
} finally {
  rmSync(folder, { recursive:true, force:true })
}

const sum = (count: (r:typeof results[number]) => number) => results.reduce((n,r)=>n+count(r),0)
const totals = { games:results.length, scripts:new Set(results.map(r => r.name)).size,
  checkpoints:sum(r=>r.checkpoints), unitReadings:sum(r=>r.positions), dice:sum(r=>r.faces.length),
  localActions:sum(r=>r.local.actions), peerActions:sum(r=>r.peer.actions), rejectedEach:sum(r=>r.local.rejected),
  cwWins:sum(r=>Number(r.result.winner === 'cw')), axisWins:sum(r=>Number(r.result.winner === 'axis')) }
const report = { engineCommit, rulesCommit, totals, results }
if (values.write) writeJson(output,report)
else assert.deepEqual(report,readJson(output),'Brevity changed. Inspect --traces before updating the reference.')
console.log(JSON.stringify(totals))
