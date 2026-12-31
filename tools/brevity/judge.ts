import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mark, type Script } from './orders.ts'
import type { Combat, Reading, Trace, UnitReading } from './trace.ts'

// Stable across Rust map iteration order and object-key order in JS.
export function digest(input: unknown) {
  const text = JSON.stringify(input, (_key, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value)
  return createHash('sha256').update(text).digest('hex')
}

export function receipt(t: Trace) {
  assert.ok(t.replayed, 'Missing full-state replay')
  const { checkpoints, combat, entries } = t
  const orders = entries.map(({ actor, order, dice, error }) => ({ actor, order, dice, error }))
  return { actions: orders.length, rejected: orders.filter(e => e.error).length,
    digest:digest({ orders, checkpoints, combat }) }
}

// Judgment IDs are explained in docs/decisions/brevity.md. Each exception
// requires a specific pair of readings. Any third value fails, even on a
// field and unit for which there is already a recorded discrepancy.
const capacities: Record<string, [number, number]> = {
  'unit:cw:2-rtr':[30,25], 'unit:cw:4-rtr':[15,25],
  'unit:cw:4-rha':[15,20], 'unit:cw:8-fld':[15,20],
  'unit:de:i-75-arty-bn':[15,20], 'unit:de:33-pzjg-bn':[15,20],
}
const guards = 'unit:cw:3-cldgds', italian = 'unit:it:ii-20-infantry-bn'

function close(t: Trace, rest: boolean) {
  const last = t.checkpoints.at(-1)!, prior = t.checkpoints.at(-2)!
  assert.equal(last.key, '2B.end')
  assert.equal(prior.key, '2B.combat')
  const units = structuredClone(prior.units)
  if (rest) for (const u of Object.values(units)) {
    if (!u.cp && u.cohesion < 0) u.cohesion = Math.min(0, u.cohesion+5)
    u.cp = 0
  }
  assert.deepEqual(last.units, units, 'Unexpected change in closing bookkeeping')
  assert.deepEqual(last.control, prior.control)
  assert.ok(last.result)
  assert.equal(last.result.points.cw, Object.values(last.control).filter(side => side === 'cw').length)
}

function sortSalvos(combat: Combat[]) {
  // Simultaneous fire is logged in opposite order. Keep each reading and
  // damage tied to its firing side, and compare raw dice in original order.
  return combat.toSorted((a,b) => a.type === 'anti-armor' && b.type === 'anti-armor'
    ? a.side.localeCompare(b.side) : 0)
}

export function judge(plan: Script, local: Trace, peer: Trace) {
  const { name, seed } = plan
  const reasons = new Set<string>()
  const note = (id: string) => { reasons.add(id) }
  assert.deepEqual(local.faces, peer.faces, 'Die streams differ')
  assert.equal(local.checkpoints.length, peer.checkpoints.length)
  const expectedErrors = new Set(plan.halves.flatMap((half,i) => half.moves?.flatMap((m,j) =>
    m.reject ? [mark(i)+'.move'+(j+1)] : []) ?? []))
  const fired = plan.halves.flatMap(h => h.targets ?? [])
  const expectedCombat = name === 'shell-halfaya' ? ['barrage']
    : name === 'tank-duel' ? ['anti-armor','anti-armor'] : fired.map(() => 'assault')
  assert.deepEqual(local.combat.map(c => c.type), expectedCombat)
  const a = sortSalvos(local.combat), b = structuredClone(sortSalvos(peer.combat))
  const fatigue = name === 'take-halfaya' && [1,4,14,1979,2026].includes(seed)
  const successful = name === 'take-halfaya' && [2,3,5,8,9,15].includes(seed)
  if (fatigue) {
    const other = b[0]
    assert.equal(other.type, 'assault')
    assert.equal(other.column, seed === 1979 ? 3 : 1)
    other.column -= 1
    if (seed === 4) {
      assert.deepEqual([other.defenderLoss, other.retreat], [20,1])
      other.defenderLoss = 15
      other.retreat = 0
    }
    if (seed === 2026) {
      assert.equal(other.attackerLoss, 5)
      other.attackerLoss = 10
    }
    note('B5')
  }
  assert.deepEqual(a, b, 'Unexplained combat result')
  let positions = 0
  const seen = new Set<string>()
  for (const [i,l] of local.checkpoints.entries()) {
    const r = peer.checkpoints[i]
    const k = l.key
    seen.add(k)
    assert.equal(k, r.key)
    assert.equal(l.errors.length, expectedErrors.delete(k) ? 1 : 0, k + ' unexpected rejection')
    assert.equal(l.errors.length, r.errors.length, k + ' disagreement on legality')
    assert.deepEqual(l.rolls, r.rolls, k + ' die consumption')
    assert.equal(l.count, r.count)
    assert.deepEqual(l.control, r.control, k + ' control')
    assert.deepEqual(l.result, r.result, k + ' score')
    positions += Object.keys(l.units).length
    if (k === '2B.end') {
      // Both final transforms must be exactly reproducible from the already
      // compared pre-scoring states, including every other unit attribute.
      close(local, true)
      close(peer, false)
      note('B8')
      continue
    }
    assert.equal(l.result, null)
    assert.deepEqual(Object.keys(l.units).sort(), Object.keys(r.units).sort(), k + ' roster')
    for (const [id, u] of Object.entries(l.units)) {
      const v = r.units[id]
      const patched = { ...v }
      function pair<K extends Exclude<keyof UnitReading,'weapons'>>(field: K, own: UnitReading[K], other: UnitReading[K], reason: string) {
        assert.deepEqual([u[field],v[field]], [own,other], k+' '+id+' '+field+' '+reason)
        patched[field] = own
        note(reason)
      }
      if (capacities[id]) pair('cpa', ...capacities[id], 'B1')
      if (id === 'unit:it:57th-artillery-regt') {
        pair('toe',9,11,'B2')
        patched.weapons = { ...v.weapons }
        assert.equal(patched.weapons['weapon:it:heavy-aa'],2)
        delete patched.weapons['weapon:it:heavy-aa']
      }
      if (name === 'endurance') {
        if (id === 'unit:cw:2-rtr' && seen.has('1A.move1')) pair('cohesion',0,-3,'B1')
        if (id === 'unit:cw:4-rtr' && seen.has('1A.move2')) pair('cohesion',-2,0,'B1')
        if (id === 'unit:cw:4-rha' && seen.has('1A.move3')) pair('cohesion',-1,0,'B1')
      }
      if (name === 'maneuver' && id === 'unit:de:i-8-pz-bn' && seen.has('2B.move1')) pair('cp',4,2,'B3')
      if (name === 'long-approach' && id === 'unit:cw:11-hus' && seen.has('2A.move1')) {
        pair('at','C3720','C3920','B4')
        pair('cp',4,8,'B4')
      }
      if (seen.has('1A.combat')) {
        if (id === italian && fatigue && seed === 4) {
          pair('at','C3922','C3923','B5')
          if (!seen.has('1B.end')) pair('cp',3,5,'B5')
        }
        if (id === guards && successful) pair('cohesion',seed === 5 ? -1 : 2,seed === 5 ? -4 : -1,'B6')
        if (id === italian && name === 'stand-at-halfaya') pair('toe',6,7,'B7')
      }
      assert.deepEqual(u, patched, k+' '+id+' unclassified unit difference')
    }
  }
  assert.equal(expectedErrors.size, 0)
  assert.equal(local.checkpoints.at(-1)?.count, local.faces.length)
  const result = local.checkpoints.at(-1)!.result!
  const occupied = ['stand-fast','long-approach','recapture','take-the-road','drive-to-bardia'].indexOf(name)
  if (occupied >= 0) {
    assert.deepEqual(result, {
      winner:occupied < 2 ? 'axis' : 'cw',
      level:['victory','victory','marginal','tactical','decisive'][occupied],
      points:{ axis:4-occupied,cw:occupied },
    })
  }
  return { name, seed, orders:digest(plan), faces:local.faces.join(''), checkpoints:local.checkpoints.length,
    positions, result, judgments:[...reasons].sort(),
    local:receipt(local), peer:receipt(peer) }
}
