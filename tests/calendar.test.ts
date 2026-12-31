import { test } from 'node:test'
import assert from 'node:assert/strict'
import { calendar, countStages, stormSections, weatherResult } from '../src/calendar.ts'
import { scenarios } from '../src/model.ts'

test('Record track dates use four weeks per month starting September III', () => {
  assert.deepEqual([1, 2, 3, 14, 15, 26, 57, 65, 102, 110, 111].map(t => calendar(t).label), [
    'Sep III 1940', 'Sep IV 1940', 'Oct I 1940', 'Dec IV 1940', 'Jan I 1941', 'Mar IV 1941', 'Nov III 1941',
    'Jan III 1942', 'Oct IV 1942', 'Dec IV 1942', 'Jan I 1943',
  ])
  for (const bad of [0, 112, 1.5, NaN]) assert.throws(() => calendar(bad))
  assert.deepEqual(scenarios.map(countStages), [18, 60, 37, 23, 3, 28, 333, 256])
})

test('§29.1 season dates follow the erratum, with no omitted week', () => {
  for (let gt = 1; gt <= 111; gt++) {
    const { month, week, season } = calendar(gt)
    const n = (month - 1) * 4 + week
    const expected = n <= 10 || n > 46 ? 'winter' : n <= 22 ? 'spring' : n <= 34 ? 'summer' : 'fall'
    assert.equal(season, expected, 'GT ' + gt)
  }
})

test('All legal d66 weather cells and localized maps', () => {
  for (const [turn, counts] of [[1,[17,11,3,5]], [13,[26,0,0,10]], [25,[20,9,5,2]], [37,[9,20,7,0]]] as const) {
    const results = { normal: 0, hot: 0, sand: 0, rain: 0 }
    for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) results[weatherResult(turn,a,b)]++
    assert.deepEqual(Object.values(results), counts)
  }
  assert.equal(weatherResult(37,5,3), 'hot')
  assert.notEqual(weatherResult(1,1,6), weatherResult(1,6,1))
  assert.deepEqual([1,2,3,4,5,6].map(n => stormSections(n).join('')), ['AB','CD','DE','BC','BD','BCD'])
  assert.throws(() => weatherResult(7,0,3))
  assert.throws(() => stormSections(7))
})
