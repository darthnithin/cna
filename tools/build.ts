import { cpSync, mkdirSync, writeFileSync } from 'node:fs'
import { build } from 'esbuild'
import { statechart, dot } from '../src/statechart.ts'
import { orderCatalog } from '../src/match.ts'

// Preserve the two-directory offset used by the table loader. The bundle
// includes Zod and all code and needs only Node and the adjacent data tree.
mkdirSync('dist', { recursive: true })
await build({
  entryPoints: ['src/index.ts','src/cli.ts'], outdir: 'dist/node/runtime',
  bundle: true, splitting: true, platform: 'node', format: 'esm', target:'node24',
  outExtension: { '.js': '.mjs' }, chunkNames: 'shared', sourcemap: true,
})
cpSync('data', 'dist/data', { recursive: true })
writeFileSync('dist/cna.mjs', "import './node/runtime/cli.mjs'\n")
writeFileSync('dist/index.mjs', "export * from './node/runtime/index.mjs'\n")
writeFileSync('dist/statechart.json', JSON.stringify(statechart(), null, 2) + '\n')
writeFileSync('dist/statechart.dot', dot() + '\n')
writeFileSync('dist/orders.json', JSON.stringify(orderCatalog(), null, 2) + '\n')
