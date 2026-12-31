/** A host-only, read-only feed. Each browser owns its clock. The only
 * information a spectator sends back is the last event ID on reconnect. */
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type ServerResponse } from 'node:http'
import { setImmediate, setTimeout as delay } from 'node:timers/promises'
import { category, type Broadcast } from '../ui/archive.ts'
import { dates, ReelCompiler } from '../ui/reel-source.ts'
import { position, updateSince, type ReelPosition } from '../ui/reel.ts'
import type { Match } from './match.ts'

function livePage(template: string) {
  const marker = 'id="recording"><!-- data -->'
  if (!template.includes(marker) || !template.includes("connect-src 'none'")) throw new Error('Invalid viewer template')
  return template.replace(marker, 'id="recording" data-live>')
    .replace("connect-src 'none'", "connect-src 'self'")
}

export async function watchMatch(match: Match, template: string, seats: Broadcast['seats']) {
  const page = livePage(template)
  const compiler = new ReelCompiler(match.log())
  const { reel } = compiler
  const recording: Broadcast = { reel, dates, seats }
  const path = '/' + randomBytes(18).toString('base64url') + '/'
  let connected: () => void
  const first = new Promise<void>(resolve => { connected = resolve })
  const clients = new Map<ServerResponse, ReelPosition>()
  // Retain small dictionary offsets for published revisions, never copies
  // of the board or a per-spectator queue of unconsumed messages.
  const sent = new Map<number, ReelPosition>()
  let timer: NodeJS.Timeout | undefined
  let closed = false
  let host: string

  function cursor() {
    const n = reel.actions.length
    if (!sent.has(n)) sent.set(n, position(reel))
    return sent.get(n)!
  }

  function send(res: ServerResponse, ending = false) {
    const at = clients.get(res)
    if (!at || res.destroyed || res.writableEnded) return
    if (!ending && (res.writableNeedDrain || at.actions === reel.actions.length)) return
    const data = JSON.stringify(updateSince(reel, at))
    const next = cursor()
    clients.set(res, next)
    res.write('id: ' + next.actions + '\nevent: ' + (ending ? 'ended' : 'update') + '\ndata: ' + data + '\n\n')
    if (ending) res.end()
  }

  function flush(ending = false) {
    clearTimeout(timer)
    timer = undefined
    for (const res of clients.keys()) send(res, ending)
  }

  const server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    const { origin } = req.headers
    if (closed || req.method !== 'GET' || req.headers.host !== host || origin && origin !== 'http://' + host) {
      return res.writeHead(403).end()
    }
    if (req.url === path) return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page)
    if (req.url !== path + 'events') return res.writeHead(404).end()
    const id = req.headers['last-event-id']
    const resume = typeof id === 'string' ? sent.get(Number(id)) : undefined
    if (id !== undefined && !resume) return res.writeHead(409).end()
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', Connection: 'close' })
    res.write('retry: 1000\n\n')
    clients.set(res, resume ?? cursor())
    res.once('close', () => clients.delete(res))
    res.on('drain', () => send(res))
    if (!resume) res.write('id: ' + reel.actions.length + '\nevent: recording\ndata: ' + JSON.stringify(recording) + '\n\n')
    send(res, !!reel.result)
    connected()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Cannot open local spectator feed')
  host = '127.0.0.1:' + address.port

  function capture() {
    while (reel.actions.length < match.length) compiler.append(match.receipt(reel.actions.length + 1))
  }

  function close() {
    if (closed) return
    closed = true
    server.close()
    // A stalled tab must not keep a completed game process alive.
    setTimeout(() => server.closeAllConnections(), 3000).unref()
    clearTimeout(timer)
    try {
      capture()
      compiler.verify(match.hash)
      flush(true)
    } catch (error) {
      for (const res of clients.keys()) if (!res.writableEnded) res.end('event: failed\ndata: {}\n\n')
      throw error
    }
  }

  return {
    url: 'http://' + host + path,
    // Allow time to open the map. Unattended games still start on their own.
    async ready(signal: AbortSignal) {
      await Promise.race([first, delay(5000, undefined, { signal, ref: false })])
    },
    async publish(ms = 0, signal?: AbortSignal) {
      capture()
      if (reel.result) {
        compiler.verify(match.hash)
        flush(true)
        return
      }
      const latest = reel.actions.at(-1)
      const wait = latest && category(latest) === 'routine' ? 0 : ms
      // Batch rapid decisions without skipping any on the timeline. Always
      // yield to the network, including during an unpaced synchronous game.
      if (wait > 60) flush()
      else if (clients.size && !timer) timer = setTimeout(flush, 60)
      if (wait) await delay(wait, undefined, { signal })
      else await setImmediate(undefined, { signal })
    },
    close,
  }
}
