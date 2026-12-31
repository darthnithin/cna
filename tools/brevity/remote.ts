import assert from 'node:assert/strict'
import { z } from 'zod'
import type { Side } from '../../src/model.ts'
import { mark, sequence, type Assignment, type Move, type Script } from './orders.ts'
import type { Peer, PeerState } from './peer.ts'
import { ownership, recorder, type Position } from './trace.ts'

const fire = z.object({ side:z.enum(['axis','cw']), reading:z.int() })
const losses = z.object({ reading:z.int(), pct:z.int(), retreat:z.int(), engaged:z.boolean() })
const events = z.object({
  barrage:fire.extend({ points:z.int() }).optional(),
  'anti-armour':fire.extend({ damage:z.int() }).optional(),
  assault:z.object({ attacker:losses, defender:losses, column:z.coerce.number() }).optional(),
})

// Correspondence of the O/A's printed names and the corrected weapon keys.
// Compare quantities by model. Never assume equal totals imply equal weapons.
const models: Record<string,string> = {
  '2-pounder':'cw:2-pounder', '2-pounders':'cw:2-pounder', 'A9':'cw:a9-cruiser',
  'A13 Cruiser':'cw:a13-cruiser', Matilda:'cw:matilda-mk-ii',
  '18/25-pounders':'cw:18-25-pounder-gun', '25-pounder':'cw:25-pounder-gun',
  '75/18 Gun-Howitzer':'it:75-18-gun-howitzer', '100/17 Howitzer':'it:100-17-howitzer',
  'Heavy AA':'it:heavy-aa', '10.5cm Med Gun':'de:10-5cm-k18-medium-gun',
  'PzII':'de:pz-ii', 'PzIIIH':'de:pz-iii-h', 'PzIVD':'de:pz-iv-d', 'PzIVE':'de:pz-iv-e',
  '3.7cm':'de:3-7cm-pak-35-36', '5cm':'de:5cm-pak-38',
}

function position(s: PeerState): Position {
  const units: Position['units'] = {}
  for (const p of Object.values(s.pieces)) {
    if (typeof p.location === 'object' && p.location.pending) continue
    const at = typeof p.location === 'object' && p.location.hex || 'lost'
    const weapons: Record<string,number> = {}
    for (const { weapon, points } of p.weapons ?? []) {
      assert.ok(Object.hasOwn(models, weapon), 'Unknown weapon ' + weapon)
      const key = 'weapon:' + models[weapon]
      weapons[key] = (weapons[key] ?? 0) + points
    }
    units[p.id] = { side:p.side, at, weapons, toe:at === 'lost' ? 0 : p.toe, cpa:parseInt(p.cpa) || 0,
      cp:p.cp_spent, morale:p.morale ?? 0, cohesion:p.cohesion.level }
  }
  const v = s.over
  const winner = v?.cw ? 'cw' : 'axis'
  return { units, control: ownership(s.control), result: v ? { winner, level: v[winner]!, points: v.points } : null }
}

function allocation(a: Assignment, attacking: boolean) {
  const role = (points: number) => [attacking ? { target:a.target, points } : { points }]
  return { piece:a.unit, ...(a.anti ? { anti_armour:role(a.anti) } : {}),
    ...(a.close ? { close_assault:role(a.close) } : {}) }
}

export async function runPeer(peer: Peer, plan: Script) {
  const start = await peer.start(plan.seed)
  let { state, actor } = start
  const { trace, checkpoint } = recorder(() => position(state))
  async function submit(order: unknown, required = true, side = actor) {
    assert.ok(side, 'No peer player for ' + JSON.stringify(order))
    const frame = await peer.step(side, order)
    const error = frame.error ? '§' + frame.error.rule + ' ' + frame.error.reason : undefined
    if (required && error) {
      throw new Error(JSON.stringify({ name:plan.name, order, side, error, pending:state.pending, clock:state.clock }))
    }
    trace.entries.push({ actor:side, order, dice:frame.dice, events:frame.events, ...(error ? { error } : {}) })
    for (const event of frame.events ?? []) {
      if (!frame.dice.length || typeof event !== 'object') continue
      const e = events.parse(event)
      if (e.barrage) trace.combat.push({ type:'barrage', ...e.barrage })
      if (e['anti-armour']) trace.combat.push({ type:'anti-armor', ...e['anti-armour'] })
      if (e.assault) {
        const { attacker, defender, column } = e.assault
        trace.combat.push({ type:'assault', attack:attacker.reading, defense:defender.reading,
          column, attackerLoss:attacker.pct, defenderLoss:defender.pct,
          retreat:defender.retreat, engaged:!defender.retreat && attacker.engaged })
      }
    }
    state = frame.state
    actor = frame.actor
  }
  async function settle(fallback?: string[]) {
    for (let n = 0; n < 60; n++) {
      const p = state.pending
      if (p?.['declare-zoc']) {
        // 10.16 is a disclosure. Answer for every eligible source the
        // other engine itself identified. Never import zones from our board.
        await submit({ 'declare-zoc': { exerting:p['declare-zoc'].hexes } })
      } else if (p && 'forced-retreat' in p && fallback?.length) {
        await submit({ retreat:{ path:fallback } })
      } else if (p?.reaction || p && ('shift-prisoners' in p || 'forced-retreat' in p)) {
        await submit('pass')
      } else return
    }
    throw new Error('Unresolved peer interruption')
  }
  async function sealed(step: string, payload: (side: Side) => object, expected = false) {
    if (expected) assert.equal(state.pending?.sealed?.step, step)
    const sent = new Set<Side>()
    for (let n = 0; n < 2 && state.pending?.sealed?.step === step; n++) {
      sent.add(actor!)
      await submit({ [step]:payload(actor!) })
      await settle()
    }
    if (expected) assert.equal(sent.size, 2)
  }
  for (const [piece, hex] of plan.setup) await submit({ place:{ piece, hex } })
  await settle()
  checkpoint('deployment')
  for (const [i, half] of plan.halves.entries()) {
    const first = sequence[i], prefix = mark(i) + '.'
    if (i === 2) {
      for (const [piece, hex] of plan.arrivals) await submit({ place:{ piece, hex } })
      await settle()
      checkpoint('arrivals')
    }
    assert.equal(actor, first)
    assert.equal(state.clock.stage, i < 2 ? 1 : 2)
    assert.equal<string | null>(state.clock.segment, 'movement')
    const move = ({ pieces, path, assault }: Move) => ({ pieces, path, assault:!!assault })
    for (const [j, m] of (half.moves ?? []).entries()) {
      await submit({ move:move(m) }, !m.reject, first)
      assert.equal(!!trace.entries.at(-1)?.error, !!m.reject, 'Peer movement legality')
      await settle()
      checkpoint(prefix + 'move' + (j+1))
    }
    await submit('end-segment')
    await settle()
    await sealed('gun-positions', () => ({ forward:[] }))
    checkpoint(prefix + 'position')
    await sealed('barrage', side => ({
      fires:(half.fires?.[side] ?? []).map(({ piece, points, at, kind, number }) => ({
        piece, points, target:['blind',at,kind,number].join(':'),
      })),
    }), !!half.fires)
    checkpoint(prefix + 'barrage')
    if (half.retreat?.length) assert.ok(state.pending && 'retreat-before-assault' in state.pending)
    if (state.pending && 'retreat-before-assault' in state.pending) {
      for (const { pieces, path } of half.retreat ?? []) await submit({ 'retreat-before-assault': { pieces, path } })
      if (state.pending && 'retreat-before-assault' in state.pending) await submit('pass')
    }
    await sealed('assign-forces', side => ({
      assignments:(half.forces?.[side] ?? []).map(a => allocation(a, side === first)),
    }), !!half.forces)
    checkpoint(prefix + 'antiArmor')
    for (const target of half.targets ?? []) {
      await submit({ assault:{ target } }, true, first)
      await settle(half.fallback)
    }
    for (let n = 0; state.clock.segment === 'close-assault'; n++) {
      assert.ok(n < 30)
      await submit('pass')
      await settle()
    }
    assert.equal(state.clock.segment, 'reserve-release')
    checkpoint(prefix + 'combat')
    await submit('pass')
    await settle()
    checkpoint(prefix + 'end')
  }
  assert.ok(state.over)
  const { replayed, log } = await peer.replay()
  assert.ok(replayed)
  trace.replayed = replayed
  assert.deepEqual(trace.faces, start.tape.slice(0, trace.faces.length))
  return { trace, log, tape:start.tape }
}
