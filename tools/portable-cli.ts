/** The portable CLI reuses the installed page template. No build tools, fonts
 * or third-party packages are required on the machine running the match. */
import { readFileSync } from 'node:fs'
import { runCli } from '../src/cli-main.ts'
import { checkPaths, packRecording, writeViewer } from './viewer-output.ts'

const template = () => readFileSync(new URL('./viewer.template', import.meta.url), 'utf8')
await runCli(template, (log, output) => {
  checkPaths(log, output)
  writeViewer(output, template(), packRecording(log))
})
