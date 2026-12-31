import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import test from 'node:test'
import { readJson } from '../src/files.ts'
import { createMatch, replay, type GameLog } from '../src/match.ts'
import { watchMatch } from '../src/watch.ts'
import { Archive, type Broadcast } from '../ui/archive.ts'
import { compileReel } from '../ui/reel-source.ts'
import type { ReelUpdate } from '../ui/reel.ts'

const template = readFileSync('ui/viewer.html', 'utf8')
const reference = readJson('examples/last-chance.json') as GameLog

// Read the actual SSE bytes from the loopback listener. Deliberately consume
// one frame at a time, including bodies spanning several network reads.
async function subscribe(t: test.TestContext, url: string, after?: number) {
  const response = await fetch(url + 'events', {
    signal: t.signal, headers: after === undefined ? {} : { 'Last-Event-ID': String(after) },
  })
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type')!, /text\/event-stream/)
  const input = response.body!.getReader(), decoder = new TextDecoder()
  const close = () => input.cancel().catch(() => {})
  t.after(close)
  let buffer = ''
  async function next() {
    for (;;) {
      const end = buffer.indexOf('\n\n')
      if (end === -1) {
        const chunk = await input.read()
        if (chunk.done) throw new Error('Premature end of event stream')
        buffer += decoder.decode(chunk.value, { stream: true })
        continue
      }
      const event = buffer.slice(0, end)
      buffer = buffer.slice(end + 2)
      if (event.startsWith('retry:')) continue
      const [id, kind, json] = event.split('\n')
      return { n: Number(id.slice(4)), type: kind.slice(7), body: JSON.parse(json.slice(6)) }
    }
  }
  return {
    close,
    async start(): Promise<Broadcast> {
      const { n, type, body } = await next()
      assert.equal(type, 'recording')
      assert.equal(n, body.reel.actions.length)
      return body
    },
    async receive(a: Archive) {
      const { n, type, body } = await next()
      assert.ok(type === 'update' || type === 'ended', type)
      a.append(body as ReelUpdate)
      assert.equal(n, a.last)
      return type
    },
  }
}

test('watch | multiple readers can join, rewind and reconnect at different revisions', { timeout: 15000 }, async t => {
  const m = createMatch(reference.options)
  const seats = { axis: 'One', cw: 'Two' }
  const host = await watchMatch(m, template, seats)
  t.after(() => host.close())
  assert.match(host.url, /^http:\/\/127\.0\.0\.1:\d+\/[\w-]{20,}\/$/)
  const page = await fetch(host.url)
  assert.match(page.headers.get('cache-control')!, /no-store/)
  assert.equal(page.headers.get('referrer-policy'), 'no-referrer')
  const html = await page.text()
  assert.match(html, /connect-src 'self'/)
  assert.match(html, /id="recording" data-live/)
  assert.match(template, /connect-src 'none'/)
  assert.equal((await fetch(new URL('/', host.url))).status, 404)
  assert.equal((await fetch(host.url, { method: 'POST' })).status, 403)
  assert.equal((await fetch(host.url + 'events', { headers: { Origin: 'https://example.org' } })).status, 403)
  assert.equal((await fetch(host.url + 'events', { headers: { 'Last-Event-ID': '23' } })).status, 409)
  const one = await subscribe(t, host.url)
  const initial = await one.start()
  assert.deepEqual(initial.seats, seats)
  const a = new Archive(initial)
  const advance = async (until: number) => {
    while (m.length < until) {
      const { actor, name, data } = reference.actions[m.length]
      m.submit({ actor, name, data })
    }
    await host.publish()
  }
  await advance(7)
  assert.equal(await one.receive(a), 'update')
  assert.equal(a.last, 7)
  await one.close()
  await advance(30)
  const two = await subscribe(t, host.url)
  const b = new Archive(await two.start())
  assert.equal(b.last, 30)
  const again = await subscribe(t, host.url, a.last)
  assert.equal(await again.receive(a), 'update')
  assert.equal(a.last, b.last)
  const held = a.reel.frame(5)
  await advance(48)
  assert.equal(await two.receive(b), 'update')
  assert.equal(b.last, 48)
  assert.equal(a.last, 30)
  assert.equal(await again.receive(a), 'update')
  host.close()
  for (const [sub, archive] of [[two, b], [again, a]] as const) {
    assert.equal(await sub.receive(archive), 'ended')
    assert.equal(archive.reel.hash, m.hash)
    assert.equal(archive.reel.result, null)
    assert.deepEqual(archive.reel.frame(5), held)
    assert.deepEqual(archive.reel.frame(48), a.reel.frame(48))
  }
})

async function launch(t: test.TestContext, ...args: string[]) {
  const root = mkdtempSync(join(tmpdir(), 'north africa live '))
  const log = join(root, 'orders.json.gz')
  const child = spawn(process.execPath, ['src/cli.ts', ...args, '--watch', '--log', log])
  const exit = once(child, 'close').then(([code]) => code)
  t.after(() => {
    if (child.exitCode === null) child.kill('SIGKILL')
    rmSync(root, { recursive: true, force: true })
  })
  const stderr = createInterface({ input: child.stderr })[Symbol.asyncIterator]()
  const stdout = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const line = (await stderr.next()).value
  const url = line?.match(/http:\/\/127\.0\.0\.1:\d+\/[\w-]+\//)?.[0]
  assert.ok(url, line)
  return { child, exit, log, url, stdout, sub: await subscribe(t, url) }
}

test('watch | JSON session only publishes accepted decisions and finishes on EOF', { timeout: 20000 }, async t => {
  const { child, sub, stdout, exit, log } = await launch(t, 'session')
  const archive = new Archive(await sub.start())
  const reply = async () => JSON.parse((await stdout.next()).value!)
  assert.equal((await reply()).status.revision, 0)
  const { actor, name, data } = reference.actions[0]
  const action = { actor, name, data }
  for (const request of [
    { op: 'validate', action }, { op: 'submit', action, revision: 5 }, { op: 'submit', action, revision: 0 },
  ]) {
    child.stdin.write(JSON.stringify(request) + '\n')
    assert.equal((await reply()).ok, request.revision !== 5)
  }
  assert.equal(await sub.receive(archive), 'update')
  assert.equal(archive.last, 1)
  assert.equal(archive.reel.actions[0].name, name)
  child.stdin.end()
  assert.equal(await sub.receive(archive), 'ended')
  assert.equal(await exit, 0)
  assert.ok((await stdout.next()).done)
  const m = replay(readJson(log))
  assert.equal(m.length, 1)
  assert.equal(m.hash, archive.reel.hash)
})

for (const external of [false, true]) {
  test('watch | score and verify ' + (external ? 'two external agents' : 'the published scripted match'),
    { timeout: 30000 }, async t => {
      const seats = external ? ['--axis-agent', 'examples/agent.mjs', '--cw-agent', 'examples/agent.mjs'] : []
      const { sub, log, stdout, exit } = await launch(t, 'play', ...seats, '--watch-ms', '1')
      const recording = await sub.start()
      const archive = new Archive(recording)
      assert.equal(archive.last, 0)
      assert.equal(recording.seats.cw, external ? 'agent.mjs' : 'scripted')
      let batches = 0
      while (await sub.receive(archive) !== 'ended') batches++
      assert.ok(batches > 0)
      assert.equal(await exit, 0)
      const summary = JSON.parse((await stdout.next()).value!)
      assert.ok((await stdout.next()).done)
      const saved = readJson(log)
      if (!external) assert.deepEqual(saved, reference)
      assert.deepEqual(recording.reel, JSON.parse(JSON.stringify(compileReel(saved))))
      assert.equal(archive.last, summary.actions)
      assert.equal(archive.reel.hash, summary.stateHash)
      assert.deepEqual(archive.reel.frame(archive.last).result, summary.result)
    })
}

test('watch | interrupted play can resume with its complete history and no invented verdict', { timeout: 30000 }, async t => {
  const agent = 'examples/agent.mjs'
  const { child, sub, log, exit, stdout } = await launch(t, 'play', '--axis-agent', agent, '--watch-ms', '1000')
  const partial = new Archive(await sub.start())
  await sub.receive(partial)
  child.kill('SIGINT')
  while (await sub.receive(partial) !== 'ended') {}
  assert.equal(await exit, 130)
  assert.ok((await stdout.next()).done)
  const saved = replay(readJson(log))
  assert.ok(!saved.result && saved.length && saved.length === partial.last)
  assert.equal(saved.hash, partial.reel.hash)
  const next = await launch(t, 'play', '--resume', log, '--axis-agent', agent, '--watch-ms', '1')
  const recording = await next.sub.start()
  const resumed = new Archive(recording)
  assert.equal(resumed.last, partial.last)
  assert.equal(resumed.reel.hash, partial.reel.hash)
  while (await next.sub.receive(resumed) !== 'ended') {}
  assert.equal(await next.exit, 0)
  assert.ok(resumed.reel.result)
  assert.deepEqual(replay(readJson(next.log)).log().actions.slice(0, saved.length), saved.log().actions)
})
