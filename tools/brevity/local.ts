import assert from 'node:assert/strict'
import { actionSchema, configSchema, nextPlayer, runAction, startGame } from '../../src/gameplay.ts'
import { fallbackWindow } from '../../src/play/combat.ts'
import type { Game, Side } from '../../src/model.ts'
import { diceSince } from '../../src/random.ts'
import { RuleError } from '../../src/rules.ts'
import { mark, sequence, type Move, type Script } from './orders.ts'
import { ownership, recorder, type Position } from './trace.ts'

function position(s: Game): Position {
  const units = Object.fromEntries(Object.values(s.units).map(u => [u.id, {
    side: u.side, at: u.status === 'active' ? u.hex : 'lost', toe: u.status === 'active' ? u.toe : 0,
    cpa: u.cpa, cp: u.cp, morale: u.morale, cohesion: u.cohesion,
    weapons: Object.fromEntries((s.registers.oa?.[u.id]?.holdings ?? []).filter(h => h.weapon.startsWith('weapon:'))
      .map(h => [h.weapon, h.points])),
  }]))
  const v = s.result
  return { units, control: ownership(s.world!.control),
    result: v ? { winner: v.winner as Side, level: v.level, points: v.points! } : null }
}

const march = ({ pieces, path }: Move) => ({ unit: pieces[0], stack: pieces.slice(1), path })

/** This driver has the same authority as the internal acceptance tests. The
 * real action parser, movement, combat, scoring and sequence still run. */
export function runLocal(plan: Script, tape: number[]) {
  const start = () => {
    const s = startGame(configSchema.parse({ scenario: 'brevity', seed: plan.seed }))
    assert.equal(s.world!.draws, 0)
    s.world!.comparisonDice = tape
    return s
  }
  let s = start()
  const { trace, checkpoint } = recorder(() => position(s))
  function submit(actor: Side, name: string, data: unknown = {}, required = true) {
    const order = actionSchema.parse({ actor, name, data })
    const draft = structuredClone(s)
    try {
      runAction(draft, order)
      const dice = diceSince(draft, s.world!.draws)
      if (dice.length) {
        const d66 = (p: readonly number[]) => 10 * p[0] + p[1]
        for (const r of draft.world!.combatReports?.slice(s.world!.combatReports?.length ?? 0) ?? []) {
          if (r.action === 'barrage')
            trace.combat.push({ type:'barrage', side:r.side, reading:d66(r.dice), points:r.actual })
          if (r.action === 'antiArmor')
            trace.combat.push({ type:'anti-armor', side:r.side, reading:d66(r.dice), damage:r.damage })
          if (r.action === 'assault' && r.result)
            trace.combat.push({ type:'assault', attack:d66(r.attacker), defense:d66(r.defender),
              column:r.result.differential, attackerLoss:r.result.attackLoss, defenderLoss:r.result.defenseLoss,
              retreat:r.result.retreat, engaged:r.result.engaged })
        }
      }
      trace.entries.push({ actor, order, dice })
      s = draft
    } catch (e) {
      if (required || !(e instanceof RuleError)) throw e
      trace.entries.push({ actor, order, dice: [], error: e.message })
    }
  }
  const phase = () => s.phase
  function pass() {
    const actor = nextPlayer(s)
    assert.ok(actor, 'No local player at ' + s.phase)
    submit(actor, 'pass', {}, true)
  }
  function settle(fallback?: string[]) {
    for (let n = 0; n < 60; n++) {
      const defender = fallbackWindow(s)
      if (defender && fallback) {
        submit(defender,'combat.fallback', { path:fallback }, true)
        continue
      }
      if (s.phase !== 'reaction' && !s.registers.combat.pending && !s.world?.pendingControl) return
      pass()
    }
    throw new Error('Unresolved local interruption')
  }
  for (const side of ['axis','cw'] as const) {
    for (const [unit, at] of plan.setup) if (unit.startsWith('unit:cw:') === (side === 'cw'))
      submit(side, 'brevity.place', { unit, at }, true)
    pass()
  }
  checkpoint('deployment')
  for (const [i, half] of plan.halves.entries()) {
    const first = sequence[i], prefix = mark(i) + '.'
    if (i === 2) {
      assert.equal(s.phase, 'arrivals')
      for (const [unit, at] of plan.arrivals) submit('axis','brevity.place', { unit, at }, true)
      if (phase() === 'arrivals') pass()
      checkpoint('arrivals')
    }
    assert.equal(s.phasing, first)
    assert.equal(s.stage, i < 2 ? 1 : 2)
    assert.equal(s.phase, 'movement')
    for (const [j, m] of (half.moves ?? []).entries()) {
      submit(first, 'movement.move', { ...march(m), declareAssault: !!m.assault }, !m.reject)
      assert.equal(!!trace.entries.at(-1)?.error, !!m.reject, 'Local movement legality')
      settle()
      checkpoint(prefix + 'move' + (j+1))
    }
    pass()
    while (phase() === 'position' || phase() === 'breakdown') pass()
    checkpoint(prefix + 'position')
    for (let j = 0; j < 2; j++) {
      assert.equal(phase(), 'barragePlan')
      const side = nextPlayer(s)!
      for (const fire of half.fires?.[side] ?? []) {
        const { at, kind, number, piece, points } = fire
        submit(side, 'combat.barragePlan', { target: { hex:at, kind, number }, guns: [{ unit:piece, toe:points }] })
      }
      pass()
    }
    settle()
    checkpoint(prefix + 'barrage')
    if (half.retreat?.length) assert.equal(phase(), 'retreat')
    if (phase() === 'retreat') {
      for (const move of half.retreat ?? []) submit(nextPlayer(s)!, 'combat.retreat', march(move))
      pass()
    }
    for (let j = 0; j < 2; j++) {
      assert.equal(phase(), 'forcePlan')
      const side = nextPlayer(s)!
      const assignments = half.forces?.[side]
      if (assignments) submit(side, 'combat.force', { assignments })
      pass()
    }
    while (phase() === 'antiArmor') pass()
    checkpoint(prefix + 'antiArmor')
    for (const target of half.targets ?? []) {
      submit(first, 'combat.assault', { target })
      settle(half.fallback)
    }
    for (let n = 0; phase() !== 'release'; n++) {
      assert.ok(n < 20, 'Expected reserve release after local combat')
      pass()
    }
    checkpoint(prefix + 'combat')
    pass()
    checkpoint(prefix + 'end')
  }
  assert.equal(s.phase, 'finished')
  const copy = start()
  for (const entry of trace.entries) {
    if (entry.error) continue
    const before = copy.world!.draws
    runAction(copy, actionSchema.parse(JSON.parse(JSON.stringify(entry.order))))
    assert.deepEqual(diceSince(copy, before), entry.dice)
  }
  assert.deepEqual(copy, s)
  assert.deepEqual(trace.faces, tape.slice(0, s.world!.draws))
  trace.replayed = true
  return trace
}
