/** Private coordinator for two local players. Processes receive requests
 * only for their own seat. The coordinator keeps the log, seed and state. */
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import type { Bot } from './bots.ts'
import type { Match } from './match.ts'
import { sides, type Side } from './model.ts'
import { respond, status } from './protocol.ts'
import { check } from './rules.ts'

type Player = { decide: () => Promise<void> | void, close: () => Promise<void> | void }
type Entrant = Bot | string

async function open(match: Match, side: Side, entrant: Entrant): Promise<Player> {
  const port = match.port(side)
  if (typeof entrant === 'function') return {
    decide() { match.submit({ ...entrant(port), actor: side }) },
    close() {},
  }

  // A literal program path, with no shell interpretation. The programs
  // run with the caller's privileges. Only use trusted local code.
  const path = resolve(entrant)
  const node = /\.[cm]?[jt]s$/i.test(path)
  const child = spawn(node ? process.execPath : path, node ? [path] : [], { stdio: ['pipe', 'pipe', 'inherit'] })
  const closed = new Promise<void>(done => child.once('close', () => done()))
  const stream = createInterface({ input: child.stdout, crlfDelay: Infinity })
  const lines = stream[Symbol.asyncIterator]()
  let failure: Error | undefined
  let stopped = false
  child.stdin.on('error', e => { failure = e })
  child.on('error', e => { failure = e })
  await once(child, 'spawn')

  async function send(message: object) {
    if (failure) throw failure
    await new Promise<void>((done, fail) => {
      child.stdin.write(JSON.stringify(message) + '\n', error => error ? fail(error) : done())
    })
  }
  return {
    async decide() {
      await send({ event: 'turn', status: status(match) })
      while (!stopped && match.actor === side) {
        const message = await lines.next()
        if (stopped) return
        if (failure) throw failure
        check(!message.done, 'Agent closed its output before submitting an order')
        let request: unknown
        try { request = JSON.parse(message.value) }
        catch {
          await send({ ok: false, error: 'Expected a JSON request', revision: match.length })
          continue
        }
        const before = match.length
        const reply = respond(match, request)
        if (match.length !== before) {
          // The session response contains the NEXT player's possible
          // orders and private choices. Acknowledge only this submission.
          try { await send({ ok: true, accepted: true, revision: match.length }) }
          catch (error) { if (!match.result) throw error }
          return
        }
        await send(reply)
      }
    },
    async close() {
      if (stopped) return closed
      stopped = true
      // A disconnected process cannot change a verdict the engine reached.
      if (match.result && !child.stdin.destroyed) {
        child.stdin.end(JSON.stringify({ event: 'finished', result: match.result }) + '\n')
      } else {
        child.stdin.destroy()
        child.kill()
      }
      const force = setTimeout(() => child.kill('SIGKILL'), 1000)
      try { await closed }
      finally { clearTimeout(force); stream.close() }
    },
  }
}

async function timed(decide: () => Promise<void> | void, ms: number) {
  if (!ms) return decide()
  let timer: ReturnType<typeof setTimeout> | undefined
  const alarm = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Agent exceeded ' + ms + ' ms for one order')), ms)
  })
  try { await Promise.race([decide(), alarm]) }
  finally { clearTimeout(timer) }
}

export async function runAgents(match: Match, entrants: Record<Side, Entrant>, timeoutMs = 0,
  observer?: { accepted: () => Promise<void>, signal: AbortSignal }) {
  const players: Partial<Record<Side, Player>> = {}
  let active: Side | undefined
  const abort = () => { for (const p of Object.values(players)) void p.close() }
  const builtIn = sides.every(side => typeof entrants[side] === 'function')
  try {
    if (!match.actor) return
    observer?.signal.addEventListener('abort', abort, { once: true })
    for (const side of sides) {
      observer?.signal.throwIfAborted()
      active = side
      players[side] = await open(match, side, entrants[side])
    }
    while (match.actor) {
      observer?.signal.throwIfAborted()
      if (builtIn) check(match.length < 500_000, 'Bot decision limit exceeded at ' + match.phase)
      active = match.actor
      await timed(players[active]!.decide, timeoutMs)
      observer?.signal.throwIfAborted()
      // Observation and display pacing must never use up an agent's clock.
      if (observer) await observer.accepted()
    }
    check(match.phase === 'finished' && match.result, 'Match stopped before scoring')
  } catch (cause) {
    throw new Error('Agent ' + active + ' stopped at revision ' + match.length + ' in ' + match.phase, { cause })
  } finally {
    observer?.signal.removeEventListener('abort', abort)
    await Promise.all(Object.values(players).map(player => player.close()))
  }
}
