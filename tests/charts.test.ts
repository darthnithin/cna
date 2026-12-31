import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { table } from '../src/setup/scenario.ts'
import {
  actual, adjustedMorale, antiArmor, assault, barrage, combinedArms, moraleModifier,
  prisoners, rawLoss, sizeShift, superiority, type Roll, type Target,
} from '../src/charts.ts'

const rolls = Array.from({ length: 36 }, (_, index): Roll => [1 + Math.floor(index / 6), 1 + index % 6])
type Interval = { from: number, to: number } | null
const reading = ([a, b]: Roll) => 10 * a + b
const includes = (range: Interval, roll: number) => range && range.from <= roll && roll <= range.to

// Interpret the printed intervals directly, independently of the compressed
// breakpoints in src/charts.ts. Only explicitly ruled gaps may be empty.
function match(entries: Record<string, Interval>, roll: number, gap?: string) {
  const found = Object.keys(entries).filter(key => includes(entries[key], roll))
  if (gap !== undefined) {
    assert.deepEqual(found, [])
    return gap
  }
  assert.equal(found.length, 1, 'Expected exactly one interval at ' + roll)
  return found[0]
}

test('§11.3 totals raw strength once and rounds halves upwards', () => {
  assert.equal(actual(4), 0)
  assert.equal(actual(5), 1)
  assert.equal(actual(65), 7)
  assert.equal(actual(27 + 81), 11)
})

test('§12.6 compares every barrage column and class against each ordered roll', () => {
  const chart = table('barrage-results')
  type Row = { class: Target, column: string, result: string, dice: Interval }
  const rows: Row[] = chart.rows
  assert.equal(chart.columns.length, 9)
  for (const target of ['infantry', 'armor', 'gun', 'truck'] as const) {
    for (const { id, min, max } of chart.columns) {
      const cells = rows.filter(row => row.class === target && row.column === id)
      for (const dice of rolls) {
        const hits = cells.filter(row => includes(row.dice, reading(dice)))
        assert.equal(hits.length, 1)
        const result = hits[0].result
        const loss = result === 'lose-2' ? 2 : result === 'lose-1' ? 1 : 0
        const pinned = result === 'pinned' || (loss > 0 && (target === 'armor' || target === 'infantry'))
        for (const n of [min, max ?? 30]) assert.deepEqual(barrage(n, target, dice), { loss, pinned })
      }
    }
  }
})

test('§12.34 shifts are by column, disappear below the chart and spare no trucks', () => {
  assert.deepEqual(barrage(2, 'armor', [6, 6], -1), { loss: 0, pinned: false })
  assert.deepEqual(barrage(12, 'gun', [4, 1], -2), { loss: 1, pinned: false })
  assert.deepEqual(barrage(12, 'gun', [3, 6], -2), { loss: 0, pinned: false })
  assert.deepEqual(barrage(9, 'truck', [6, 4], -2), { loss: 2, pinned: false })
  assert.deepEqual(barrage(30, 'infantry', [5, 6]), { loss: 2, pinned: true })
  assert.deepEqual(barrage(30, 'infantry', [5, 6], -1), { loss: 1, pinned: true })
})

test('§14.6 compares every damage cell including the row penalty and R-015 terrain shifts', () => {
  const { rows, columns } = table('anti-armour-results')
  assert.equal(rows.length, 18)
  assert.equal(columns.length, 17)
  for (const [i, dice] of rolls.entries()) {
    const row = Math.floor(i / 2)
    for (const [strength, { id }] of columns.entries()) {
      const reply = rows[row].damage[id] ?? 0
      assert.equal(antiArmor(strength, dice, false), reply)
      assert.equal(antiArmor(strength, dice, false, -2), reply)
      for (const shift of [0, -1, -2, -4]) {
        const column = columns[Math.max(0, strength + shift)].id
        const expected = rows[Math.max(0, row - 1)].damage[column] ?? 0
        assert.equal(antiArmor(strength, dice, true, shift), expected)
      }
    }
  }
  assert.equal(antiArmor(5, [3, 5], false), 7)
  assert.equal(antiArmor(1, [6, 6], true, -2), 1)
  assert.equal(antiArmor(23, [6, 6], true, -1), 29)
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
  const sizes: Record<string, number[]> = {
    division: [5], 'brigade-3': [3], 'brigade-2': [2], brigade: [2, 3], battalion: [1], company: [0],
  }
  for (const { larger, smaller, shift } of table('assault-size-shifts').rows) {
    for (const a of sizes[larger]) for (const d of sizes[smaller]) {
      assert.equal(sizeShift(a, d), shift)
      assert.equal(sizeShift(d, a), shift === 0 ? 0 : -shift)
    }
  }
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

test('§15.79 E-008 corrects +4 and R-023 resolves the +2 defender gap', () => {
  const chart = table('close-assault-results')
  assert.deepEqual(chart.losses.defender[10]['+4'], { from: 34, to: 45 })
  assert.deepEqual(chart.known_gaps, [{ side: 'defender', column: '+2', readings: [34, 35, 36] }])
  const defense = (d: number, dice: Roll) => assault(d, [1, 1], dice).defender
  assert.equal(defense(4, [3, 3]), 15)
  assert.equal(defense(4, [3, 4]), 10)
  assert.equal(defense(4, [4, 5]), 10)
  assert.equal(defense(4, [4, 6]), 5)
  assert.equal(defense(2, [3, 3]), 10)
  for (const die of [4, 5, 6]) assert.equal(defense(2, [3, die]), 5)
  assert.equal(defense(2, [4, 1]), 5)
})

test('§15.79 compares all 23,328 paired outcomes against the corrected chart', () => {
  const { columns, losses, sums } = table('close-assault-results')
  assert.equal(columns.length, 18)
  for (const { id, overrun } of columns) {
    const rates = (side: 'attacker' | 'defender') => {
      const intervals = Object.fromEntries(Object.keys(losses[side]).map(rate => [rate, losses[side][rate][id]]))
      return rolls.map(dice => {
        const roll = reading(dice)
        const gap = side === 'defender' && id === '+2' && [34, 35, 36].includes(roll)
        return Number(match(intervals, roll, gap ? '5' : undefined))
      })
    }
    const attack = rates('attacker'), defense = rates('defender')
    const has = (key: string, [a, b]: Roll) => sums[key][id]?.includes(a + b) ?? false
    for (const [i, a] of rolls.entries()) for (const [j, b] of rolls.entries()) {
      const retreat = [1, 2, 3].find(n => has('retreat_' + n, b)) ?? 0
      assert.deepEqual(assault(Number(id), a, b), {
        differential: Number(id), attacker: attack[i], defender: defense[j], overrun, retreat,
        attackerCaptured: has('capture_attacker', a), defenderCaptured: has('capture_defender', b),
        engaged: !retreat && has('engaged', a),
      }, 'Column ' + id + ', dice ' + reading(a) + ' vs ' + reading(b))
    }
  }
})

test('§§15.83, 15.89 round raw casualties separately from prisoners', () => {
  assert.equal(rawLoss(63, 5, true), 4)
  assert.equal(rawLoss(70, 15, false), 10)
  assert.equal(rawLoss(70, 15, true), 11)
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(die => prisoners(10, die)), [1, 3, 4, 5, 5, 8])
  assert.equal(prisoners(100, 3), 33)
  for (const { die, percent } of table('prisoners-captured').rows) {
    for (let value = die.from; value <= die.to; value++) assert.equal(prisoners(100, value), percent)
  }
})

test('§17.4 compares all morale rolls and fills only R-024 at −4 cohesion', () => {
  const chart = table('morale-modifier')
  assert.equal(chart.rows.length, 26)
  assert.deepEqual(chart.known_gaps, [{ level: -4, readings: [56] }])
  for (const { level, modifier } of chart.rows) {
    for (const dice of rolls) {
      const roll = reading(dice)
      const expected = match(modifier, roll, level === -4 && roll === 56 ? '-2' : undefined)
      assert.equal(moraleModifier(level, dice), expected === 'surrender' ? expected : Number(expected))
    }
  }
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
