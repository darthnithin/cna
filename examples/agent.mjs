// A small external commander. Its only input is its own JSON Lines stream.
// Run two copies with --axis-agent examples/agent.mjs --cw-agent examples/agent.mjs.
import { createInterface } from 'node:readline'

const input = createInterface({ input: process.stdin, crlfDelay: Infinity })[Symbol.asyncIterator]()
async function receive() {
  const row = await input.next()
  return row.done ? null : JSON.parse(row.value)
}
async function ask(request) {
  process.stdout.write(JSON.stringify(request) + '\n')
  const reply = await receive()
  if (!reply?.ok) throw new Error(reply?.error ?? 'Host disconnected')
  return reply
}

let moved = ''
async function choose(s) {
  const pass = { actor: s.actor, name: 'pass' }
  const tick = s.turn + '.' + s.stage
  if (s.interrupt || s.phase !== 'movement' || moved === tick || !s.orders.includes('movement.move')) return pass
  moved = tick
  const { view } = await ask({ op: 'view', registers: [] })
  const id = view.scenario === 'brevity' ? 'sollum' : s.actor === 'axis' ? 'alexandria' : 'tobruk'
  const { hexes: [goal] } = await ask({ op: 'place', id })
  const distance = async from => (await ask({ op: 'distance', from, to: goal })).distance
  // Move one formation toward the objective each stage. Ask the host for
  // a legal first step and let it resolve every compulsory consequence.
  for (const u of Object.values(view.units)) {
    if (u.status !== 'active' || !['armor', 'infantry', 'recce'].includes(u.kind)) continue
    if (!/^[A-E]\d{4}$/.test(u.hex)) continue
    const { moves } = await ask({ op: 'moves', unit: u.id })
    if (!moves.length) continue
    let best = await distance(u.hex), step
    for (const hex of moves) {
      if (!/^[A-E]\d{4}$/.test(hex)) continue
      const n = await distance(hex)
      if (n !== null && (best === null || n < best)) { step = hex; best = n }
    }
    if (step) return { actor: s.actor, name: 'movement.move', data: { unit: u.id, path: [step] } }
  }
  return pass
}

for (;;) {
  const message = await receive()
  if (!message || message.event === 'finished') break
  if (message.event !== 'turn') throw new Error('Expected a decision request')
  const { status } = message
  await ask({ op: 'submit', revision: status.revision, action: await choose(status) })
}
