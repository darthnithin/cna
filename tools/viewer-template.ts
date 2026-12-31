import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build, transform } from 'esbuild'

const root = new URL('../', import.meta.url)
const file = (name: string) => readFileSync(new URL(name, root), 'utf8')

/** Build the browser code, styles, typefaces and notices once per release. */
export async function viewerTemplate() {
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
      ';font-style:' + style + ';font-display:swap;src:url(data:font/woff2;base64,' + readFileSync(new URL(path, root)).toString('base64') + ') format("woff2")}'
  }).join('\n')
  const notices = [...new Set(['three', 'preact', ...fonts.map(f => f[0])])]
    .map(pkg => pkg + '\n' + file('node_modules/' + pkg + '/LICENSE')).join('\n\n')
  const js = await build({
    absWorkingDir: fileURLToPath(root), entryPoints: ['ui/main.ts'], bundle: true, write: false, minify: true, target: 'es2022',
    platform: 'browser', format: 'iife', legalComments: 'inline',
  })
  const css = await transform(file('ui/viewer.css'), { minify: true, loader: 'css' })
  return file('ui/viewer.html')
    .replace('/* styles */', () => faces + '\n' + css.code)
    .replace('/* application */', () => js.outputFiles[0].text.replace(/<\/script/gi, '<\\/script'))
    .replace('<!-- notices -->', () => '<!--\n' + notices.replaceAll('--', '—') + '\n-->')
}
