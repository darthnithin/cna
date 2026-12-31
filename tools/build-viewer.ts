/** A single, movable file. No HTTP server, CDN, worker URL or eval. */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { build } from 'esbuild'
import { checkPaths, packRecording, write, writeViewer } from './viewer-output.ts'
import { viewerTemplate } from './viewer-template.ts'

const { values: { log, out, rebuild, help } } = parseArgs({
  options: {
    log: { type: 'string', default: 'examples/campaign.json.gz' },
    out: { type: 'string', default: 'dist/campaign.html' },
    rebuild: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h' },
  },
})
if (help) {
  console.log('npm run viewer -- [--log examples/campaign.json.gz] [--out dist/campaign.html] [--rebuild]')
  process.exit(0)
}
checkPaths(log, out)

const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex')

// Fingerprint only the compiler and its actual dependencies. Changes to the
// renderer and CLI mustn't require playing through three years of orders.
async function pack() {
  const graph = await build({
    entryPoints: ['ui/reel-source.ts'], bundle: true, platform: 'node', target: 'node24',
    format: 'esm', write: false, metafile: true, packages: 'external',
  })
  const files = new Set([
    ...Object.keys(graph.metafile.inputs), 'ui/reel.ts', 'src/files.ts', 'tools/viewer-output.ts', 'package-lock.json',
    ...readdirSync('data', { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.json')).map(f => 'data/' + f),
  ])
  const key = createHash('sha256').update('viewer-1:' + process.version).update(sha(readFileSync(log)))
  for (const path of [...files].sort()) key.update(path + ':' + sha(readFileSync(path)))
  const cache = 'node_modules/.cache/cna-viewer/' + key.digest('hex')
  if (!rebuild && existsSync(cache)) {
    const data = readFileSync(cache), bytes = data.subarray(64)
    if (data.toString('ascii', 0, 64) === sha(bytes)) {
      console.log('Reusing verified replay for ' + log)
      return bytes
    }
  }

  const bytes = packRecording(log)
  write(cache, Buffer.concat([Buffer.from(sha(bytes)), bytes]))
  return bytes
}

const packed = await pack()
writeViewer(out, await viewerTemplate(), packed)
