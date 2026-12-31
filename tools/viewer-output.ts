/** The source build and the portable exporter share the exact recording format. */
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { calendar } from '../src/calendar.ts'
import { readJson } from '../src/files.ts'
import { compileReel } from '../ui/reel-source.ts'

export function checkPaths(log: string, out: string) {
  if (resolve(log) === resolve(out) || !/\.html?$/i.test(out)) throw new Error('Choose a separate .html output path')
}

export function write(path: string, bytes: string | Buffer) {
  mkdirSync(dirname(path), { recursive: true })
  const temp = path + '.' + process.pid + '.tmp'
  writeFileSync(temp, bytes)
  renameSync(temp, path)
}

export function packRecording(log: string) {
  console.log('Replaying and checking orders, dice and final state in ' + log)
  const reel = compileReel(readJson(log))
  const dates = Array.from({ length: 111 }, (_, i) => calendar(i + 1).label)
  const bytes = gzipSync(JSON.stringify({ reel, dates }), { level: 9 })
  console.log(reel.title + ' · ' + reel.actions.length + ' decisions · ' + reel.hash)
  return bytes
}

export function writeViewer(out: string, template: string, bytes: Buffer) {
  const marker = '<!-- data -->'
  if (!template.includes(marker) || template.indexOf(marker) !== template.lastIndexOf(marker))
    throw new Error('Invalid viewer template')
  const result = template.replace(marker, () => bytes.toString('base64'))
  write(out, result)
  console.log('Wrote ' + out + ' (' + (Buffer.byteLength(result) / 1048576).toFixed(2) + ' MiB, offline)')
}
