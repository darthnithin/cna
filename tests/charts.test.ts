import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import {
  actual, adjustedMorale, antiArmor, assault, barrage, combinedArms, moraleModifier,
  prisoners, rawLoss, sizeShift, superiority, type Roll, type Target,
} from '../src/charts.ts'

const rolls = Array.from({ length: 36 }, (_, index): Roll => [1 + Math.floor(index / 6), 1 + index % 6])
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)
const bands = [-11, -8, -6, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 7, 9, 11, 14, 17]

test('§11.3 totals raw strength once and rounds halves upwards', () => {
  assert.equal(actual(4), 0)
  assert.equal(actual(5), 1)
  assert.equal(actual(65), 7)
  assert.equal(actual(27 + 81), 11)
})

test('§12.6 loss and pin totals over every d66 in each barrage column', () => {
  function totals(target: Target) {
    const columns = Array.from({ length: 9 }, (_, i) => rolls.map(dice => barrage(2 * i + 1, target, dice)))
    return {
      losses: columns.map(column => sum(column.map(result => result.loss))),
      pins: columns.map(column => column.filter(result => result.pinned).length),
    }
  }
  assert.deepEqual(totals('infantry'), {
    losses: [0, 0, 1, 2, 5, 14, 21, 28, 30], pins: [9, 14, 17, 20, 26, 30, 36, 36, 36],
  })
  assert.deepEqual(totals('armor'), {
    losses: [0, 0, 0, 0, 0, 0, 3, 4, 8], pins: [4, 8, 13, 18, 23, 28, 32, 36, 36],
  })
  assert.deepEqual(totals('gun'), {
    losses: [5, 8, 12, 18, 24, 30, 40, 44, 54], pins: Array(9).fill(0),
  })
  assert.deepEqual(totals('truck'), {
    losses: [0, 2, 4, 6, 10, 12, 17, 21, 27], pins: Array(9).fill(0),
  })
})

test('§12.34 shifts are by column, disappear below the chart and spare no trucks', () => {
  assert.deepEqual(barrage(2, 'armor', [6, 6], -1), { loss: 0, pinned: false })
  assert.deepEqual(barrage(12, 'gun', [4, 1], -2), { loss: 1, pinned: false })
  assert.deepEqual(barrage(12, 'gun', [3, 6], -2), { loss: 0, pinned: false })
  assert.deepEqual(barrage(9, 'truck', [6, 4], -2), { loss: 2, pinned: false })
  assert.deepEqual(barrage(30, 'infantry', [5, 6]), { loss: 2, pinned: true })
  assert.deepEqual(barrage(30, 'infantry', [5, 6], -1), { loss: 1, pinned: true })
})

test('§14.6 damage totals and one-row phasing penalty, including rollover', () => {
  const sums = Array.from({ length: 17 }, (_, strength) =>
    sum(rolls.map(dice => antiArmor(strength, dice, false))))
  assert.deepEqual(sums, [14, 60, 104, 152, 206, 260, 318, 376, 434, 492, 552, 614, 676, 748, 812, 878, 952])
  for (let strength = 0; strength <= 16; strength++) {
    for (const [i, dice] of rolls.entries()) {
      const previous = rolls[Math.max(i - 2, 0)]
      assert.equal(antiArmor(strength, dice, true), antiArmor(strength, previous, false))
    }
  }
  assert.equal(antiArmor(5, [3, 5], false), 7)
  assert.equal(antiArmor(1, [6, 6], false, -2), 2)
  assert.equal(antiArmor(23, [6, 6], false, -1), 30)
})

test('§§15.4–5 combined arms, two-to-one superiority and organizational size', () => {
  assert.deepEqual([0, 1, 3, 4, 10, 20].map(combinedArms), [0, 1, 1, 2, 4, 4])
  assert.equal(actual(4 * 7) - combinedArms(4), 1)
  assert.equal(superiority(24, 12), 2)
  assert.equal(superiority(12, 24), -2)
  assert.equal(superiority(23, 12), 0)
  assert.equal(superiority(0, 0), 0)
  assert.deepEqual([0, 1, 2, 3, 5].map(size => sizeShift(5, size)), [8, 4, 2, 1, 0])
  assert.deepEqual([0, 1, 2, 3, 5].map(size => sizeShift(size, 3)), [-4, -2, 0, 0, 1])
  assert.equal(sizeShift(0, 1), -2)
})

test('§15.73 uses sequence for loss and sum for capture, engagement and retreat', () => {
  assert.deepEqual(assault(3, [3, 4], [1, 2]), {
    differential: 3, attacker: 5, defender: 20, attackerCaptured: false,
    defenderCaptured: true, retreat: 0, engaged: false, overrun: false,
  })
  assert.equal(assault(3, [4, 3], [1, 2]).attacker, 0)
  assert.equal(assault(3, [4, 4], [1, 2]).engaged, true)
  const priority = assault(3, [4, 4], [3, 4])
  assert.equal(priority.retreat, 1)
  assert.equal(priority.engaged, false)
  assert.equal(assault(3, [3, 4], [5, 6]).retreat, 2)
  assert.equal(assault(14, [1, 1], [6, 6]).retreat, 3)
})

test('§15.79 shifts move between bands, including the first overrun and endpoints', () => {
  const low: Roll = [1, 1]
  const shifted = (d: number, shift: number) => assault(d, low, low, shift)
  assert.equal(shifted(-10, 1).differential, -6)
  assert.equal(shifted(-5, 1).differential, -3)
  assert.equal(shifted(6, 1).differential, 7)
  assert.equal(shifted(10, 1).overrun, true)
  assert.equal(shifted(11, -1).overrun, false)
  assert.equal(shifted(40, -1).differential, 14)
  assert.equal(shifted(-40, 1).differential, -8)
  assert.equal(shifted(1, -20).differential, -11)
  assert.equal(shifted(1, 20).differential, 17)
})

test('§15.79 corrected +4 defender interval and the +2 gap', () => {
  const defense = (d: number, dice: Roll) => assault(d, [1, 1], dice).defender
  assert.equal(defense(4, [3, 3]), 15)
  assert.equal(defense(4, [3, 4]), 10)
  assert.equal(defense(4, [4, 5]), 10)
  assert.equal(defense(4, [4, 6]), 5)
  for (const die of [4, 5, 6]) assert.equal(defense(2, [3, die]), 10)
  assert.equal(defense(2, [4, 1]), 5)
})

test('§15.79 aggregate losses and extra effects across all 23,328 paired outcomes', () => {
  const totals = bands.map(d => {
    const results = rolls.flatMap(a => rolls.map(b => assault(d, a, b)))
    assert.ok(results.every(r => r.differential === d && !(r.engaged && r.retreat)))
    return {
      attacker: sum(results.map(r => r.attacker)) / 36,
      defender: sum(results.map(r => r.defender)) / 36,
      aCapt: results.filter(r => r.attackerCaptured).length / 36,
      dCapt: results.filter(r => r.defenderCaptured).length / 36,
      engagement: results.filter(r => r.engaged).length,
      retreat: results.filter(r => r.retreat).length / 36,
      retreatHexes: sum(results.map(r => r.retreat)) / 36,
    }
  })
  assert.deepEqual(totals.map(t => t.attacker), [930, 795, 700, 555, 460, 365, 310, 280, 250, 220, 200, 185, 140, 120, 100, 90, 50, 40])
  assert.deepEqual(totals.map(t => t.defender), [35, 50, 75, 95, 145, 175, 215, 250, 255, 285, 320, 380, 460, 575, 695, 770, 980, 1060])
  assert.deepEqual(totals.map(t => t.aCapt), [21, 15, 10, 6, 3, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
  assert.deepEqual(totals.map(t => t.dCapt), [0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 3, 3, 6, 6, 10, 15, 21, 26])
  assert.deepEqual(totals.map(t => t.retreatHexes), [0, 0, 0, 0, 3, 4, 5, 9, 12, 15, 22, 24, 23, 24, 29, 33, 41, 41])
  const engagedCounts = [6, 5, 3, 1, 3, 5, 6, 8, 9, 10, 13, 12, 8, 6, 9, 0, 0, 0]
  for (const [i, total] of totals.entries()) assert.equal(total.engagement, engagedCounts[i] * (36 - total.retreat))
})

test('§§15.83, 15.89 round raw casualties separately from prisoners', () => {
  assert.equal(rawLoss(63, 5, true), 4)
  assert.equal(rawLoss(70, 15, false), 10)
  assert.equal(rawLoss(70, 15, true), 11)
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(die => prisoners(10, die)), [1, 3, 4, 5, 5, 8])
  assert.equal(prisoners(100, 3), 33)
})

test('§17.4 all morale rolls and the missing roll 56 at −4 cohesion', () => {
  const outcomes = Array.from({ length: 26 }, (_, row) => rolls.map(dice => moraleModifier(8 - row, dice)))
  assert.deepEqual(outcomes.map(row => sum(row.map(m => m === 'surrender' ? 0 : m))), [
    107, 90, 67, 58, 47, 32, 20, 12, 0, -9, -18, -28, -44, -61, -80, -85, -86, -84, -85, -77, -75, -64, -54, -47, -28, 0,
  ])
  assert.deepEqual(outcomes.map(row => row.filter(m => m === 'surrender').length), [
    ...Array(15).fill(0), 3, 5, 7, 9, 12, 14, 18, 21, 24, 29, 36,
  ])
  assert.equal(moraleModifier(-4, [5, 6]), -2)
  assert.equal(moraleModifier(-4, [6, 1]), -3)
})

test('§§17.22–28 morale caps, surrender exceptions and Rommel', () => {
  assert.equal(adjustedMorale(1, -4, [4, 2]), -1)
  assert.equal(adjustedMorale(1, -7, [6, 6]), -3)
  assert.equal(adjustedMorale(1, -7, [6, 6], true), 'surrender')
  assert.equal(adjustedMorale(1, -11, [6, 6]), 'surrender')
  assert.equal(adjustedMorale(-2, -19, [1, 1]), 'surrender')
  assert.equal(adjustedMorale(3, 10, [1, 1], false, true), 4)
  assert.equal(adjustedMorale(-3, -4, [5, 6]), -3)
})

test('chart lookups refuse invalid dice, strengths and non-column shifts', () => {
  assert.throws(() => assault(2, [1, 0], [1, 1]))
  assert.throws(() => antiArmor(1, [7, 3], false))
  assert.throws(() => barrage(5, 'infantry', [1, NaN]))
  assert.throws(() => prisoners(5, 1.5))
  assert.throws(() => actual(-1))
  assert.throws(() => assault(3, [1, 2], [1, 2], 0.5))
  assert.throws(() => sizeShift(4, 1))
})
