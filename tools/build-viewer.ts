/** A single, movable file. No HTTP server, CDN, worker URL or eval. */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { gzipSync } from 'node:zlib'
import { build, transform } from 'esbuild'
import { readJson } from '../src/files.ts'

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
if (resolve(log) === resolve(out) || !/\.html?$/i.test(out)) throw new Error('Choose a separate .html output path')

const file = (name: string) => readFileSync(name, 'utf8')
const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex')
function write(path: string, bytes: string | Buffer) {
  mkdirSync(dirname(path), { recursive: true })
  const temp = path + '.' + process.pid + '.tmp'
  writeFileSync(temp, bytes)
  renameSync(temp, path)
}

// Fingerprint only the compiler and its actual dependencies. Changes to the
// renderer and CLI mustn't require playing through three years of orders.
async function pack() {
  const graph = await build({
    entryPoints: ['ui/reel-source.ts'], bundle: true, platform: 'node', target: 'node24',
    format: 'esm', write: false, metafile: true, packages: 'external',
  })
  const files = new Set([
    ...Object.keys(graph.metafile.inputs), 'ui/reel.ts', 'src/files.ts', 'package-lock.json',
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

  console.log('Replaying and checking orders, dice and final state in ' + log)
  const { compileReel } = await import('../ui/reel-source.ts')
  const { calendar } = await import('../src/calendar.ts')
  const reel = compileReel(readJson(log))
  const dates = Array.from({ length: 111 }, (_, i) => calendar(i + 1).label)
  const bytes = gzipSync(JSON.stringify({ reel, dates }), { level: 9 })
  write(cache, Buffer.concat([Buffer.from(sha(bytes)), bytes]))
  console.log(reel.title + ' · ' + reel.actions.length + ' decisions · ' + reel.hash)
  return bytes
}

const fonts = [
  ['@fontsource-variable/karla', 'Karla', 'wght', 'normal'],
  ['@fontsource/barlow-condensed', 'Barlow Condensed', '600', 'normal'],
  ['@fontsource/ibm-plex-mono', 'IBM Plex Mono', '500', 'normal'],
  ['@fontsource/source-serif-4', 'Source Serif 4', '600', 'normal'],
  ['@fontsource/source-serif-4', 'Source Serif 4', '400', 'italic'],
]
const faces = fonts.map(([pkg, family, weight, style]) => {
  const path = 'node_modules/' + pkg + '/files/' + pkg.split('/')[1] + '-latin-' + weight + '-' + style + '.woff2'
  return '@font-face{font-family:"' + family + '";font-weight:' + (weight === 'wght' ? '200 800' : weight) +
    ';font-style:' + style + ';font-display:swap;src:url(data:font/woff2;base64,' + readFileSync(path).toString('base64') + ') format("woff2")}'
}).join('\n')
const notices = [...new Set(['three', 'preact', ...fonts.map(f => f[0])])]
  .map(pkg => pkg + '\n' + file('node_modules/' + pkg + '/LICENSE')).join('\n\n')
const packed = await pack()
const js = await build({
  entryPoints: ['ui/main.ts'], bundle: true, write: false, minify: true, target: 'es2022',
  platform: 'browser', format: 'iife', legalComments: 'inline',
})
const css = await transform(file('ui/viewer.css'), { minify: true, loader: 'css' })
const result = file('ui/viewer.html')
  .replace('/* styles */', () => faces + '\n' + css.code)
  .replace('<!-- data -->', () => packed.toString('base64'))
  .replace('/* application */', () => js.outputFiles[0].text.replace(/<\/script/gi, '<\\/script'))
  .replace('<!-- notices -->', () => '<!--\n' + notices.replaceAll('--', '—') + '\n-->')
write(out, result)
console.log('Wrote ' + out + ' (' + (Buffer.byteLength(result) / 1048576).toFixed(2) + ' MiB, offline)')
