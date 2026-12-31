import { cpSync, mkdirSync, writeFileSync } from 'node:fs'
import { build } from 'esbuild'
import { statechart, dot } from '../src/statechart.ts'
import { orderCatalog } from '../src/match.ts'
import { viewerTemplate } from './viewer-template.ts'

// Preserve the two-directory offset used by the table loader. The bundle
// includes Zod and all code and needs only Node and the adjacent data tree.
mkdirSync('dist', { recursive: true })
await build({
  entryPoints: { index: 'src/index.ts', cli: 'tools/portable-cli.ts' }, outdir: 'dist/node/runtime',
  bundle: true, splitting: true, platform: 'node', format: 'esm', target:'node24',
  outExtension: { '.js': '.mjs' }, chunkNames: 'shared', sourcemap: true,
})
cpSync('data', 'dist/data', { recursive: true })
for (const file of ['agent.mjs', 'campaign.json.gz', 'last-chance.json', 'western-desert.json.gz', 'commanders.json.gz'])
  cpSync('examples/' + file, 'dist/examples/' + file)
cpSync('docs/portable.md', 'dist/README.md')
cpSync('node_modules/zod/LICENSE', 'dist/node/ZOD-LICENSE.txt')
writeFileSync('dist/node/runtime/viewer.template', await viewerTemplate())
writeFileSync('dist/cna.mjs', "import './node/runtime/cli.mjs'\n")
writeFileSync('dist/index.mjs', "export * from './node/runtime/index.mjs'\n")
writeFileSync('dist/statechart.json', JSON.stringify(statechart(), null, 2) + '\n')
writeFileSync('dist/statechart.dot', dot() + '\n')
writeFileSync('dist/orders.json', JSON.stringify(orderCatalog(), null, 2) + '\n')
