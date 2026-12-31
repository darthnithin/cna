import assert from 'node:assert/strict'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options:{ rulings:{ type:'string' }, write:{ type:'boolean' } } })
const root = fileURLToPath(new URL('../',import.meta.url))
const read = file => readFileSync(join(root,file),'utf8')
const revision = '7806771d14d85d92ab0642af46b005781e5dd864'
const link = 'https://github.com/memoriesadrift/cna/blob/'+revision+'/rulings/'
const index = read('data/errata/INDEX.md')
const errata = [...index.matchAll(/^\| (E-\d{3}) \| ([^|]+?) \|/gm)]
assert.equal(errata.length,56)
// Issued numbers have gaps. These are the blocks at the imported revision.
const ranges = [[1,27],[30,32],[40,43],[50,53],[60,62],[70,73],[80,83],[90,174],[176,197]]
const codes = ranges.flatMap(([a,b])=>Array.from({length:b-a+1},(_,i)=>'R-'+String(i+a).padStart(3,'0')))
const replaced = { 'R-026':'R-190', 'R-050':'R-191', 'R-113':'R-192', 'R-116':'R-193', 'R-163':'R-194' }
if (values.rulings) {
  const dir = values.rulings
  const names = readdirSync(dir).filter(f=>/^R-\d+\.md$/.test(f)).sort()
  assert.deepEqual(names,codes.map(k=>k+'.md'))
  for (const code of codes) {
    const front = readFileSync(join(dir,code+'.md'),'utf8').split('---')[1]
    assert.equal(/^id: (\S+)/m.exec(front)?.[1],code)
    assert.equal(/^status: (\S+)/m.exec(front)?.[1],replaced[code] ? 'superseded' : 'accepted',code)
    const prior = Object.keys(replaced).find(k=>replaced[k] === code)
    assert.equal(/^supersedes: (R-\d+)/m.exec(front)?.[1],prior,code)
  }
}
const files = ['DECISIONS.md',...readdirSync(join(root,'docs/decisions')).sort()
  .filter(s=>s.endsWith('.md')).map(s=>'docs/decisions/'+s)]
const references = new Map()
for (const file of files) {
  const label = file === 'DECISIONS.md' ? 'Overview' : file.split('/').pop().replace(/\.md$/,'').replaceAll('-',' ')
  const target = file === 'DECISIONS.md' ? '../../DECISIONS.md' : file.replace('docs/','../')
  for (const id of new Set(read(file).match(/\b[ER]-\d{3}\b/g))) {
    if (!references.has(id)) references.set(id,[])
    references.get(id).push('['+label+']('+target+')')
  }
}
assert.deepEqual([...references.keys()].sort(),[...errata.map(m=>m[1]),...codes],
  'Missing or unknown source ID in the decision notes')
const lines = [
  '# Decision index by source ID','',
  'Use the last column to find the local interpretation. A citation can identify a disagreement or a superseded reading. The [implementation audit](errata-coverage.md) tracks what was exercised for each correction.','',
  '## Corrections','',
  'E-001 through E-035 come from the [separate September 1979 sheet](errata.md). E-036 through E-056 are from the later 2021 compilation. The [source index](../../data/errata/INDEX.md) describes the changes.','',
  '| ID | Case | Decision notes |','| --- | --- | --- |',
  ...errata.map(([,id,rule])=>'| '+id+' | '+rule+' | '+references.get(id).join(', ')+' |'),'',
  '## Rulings','',
  'Each ID links to its source at revision '+revision.slice(0,7)+'. There are 151 accepted rulings and five superseded ones. The gaps in numbering are present in the source.','',
  '| ID | Status at this revision | Decision notes |','| --- | --- | --- |',
  ...codes.map(id=>'| ['+id+']('+link+id+'.md) | '+(replaced[id]?'Replaced by ['+replaced[id]+']('+link+replaced[id]+'.md)':'Accepted')+
    ' | '+references.get(id).join(', ')+' |'),'',
]
const file = 'docs/audit/decision-index.md'
if (values.write) writeFileSync(join(root,file),lines.join('\n'))
else assert.equal(read(file),lines.join('\n'),'Regenerate the source index with node tools/audit-decisions.mjs --write')
console.log('Decision notes reference every indexed correction and ruling ('+errata.length+' E, '+codes.length+' R).')
