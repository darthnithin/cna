import { readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'

/** Storage belongs to the host. Compression has no effect on replay,
 * log validation, the random stream, or the digest of the game state. */
export function readJson(file: string): unknown {
  const data = readFileSync(file)
  const json = data[0] === 0x1f && data[1] === 0x8b ? gunzipSync(data) : data
  return JSON.parse(json.toString('utf8'))
}

export function writeJson(file: string, value: unknown) {
  const compressed = /\.gz$/i.test(file)
  const text = JSON.stringify(value, null, compressed ? 0 : 2) + '\n'
  writeFileSync(file, compressed ? gzipSync(text, { level: 9 }) : text)
}
