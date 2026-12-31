import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import { scenarios, type ScenarioId, type Side } from '../src/model.ts'
import { exampleFacts, factsSchema, score, type VictoryFacts } from '../src/victory.ts'

const holds = (side: Side, ...cities: string[]) => Object.fromEntries(cities.map(city => [city, side]))

test('every scenario has a fresh, serializable example and strict fact schema', () => {
  for (const scenario of scenarios) {
    const example = exampleFacts(scenario)
    const before = structuredClone(example)
    assert.deepEqual(score(scenario, example), score(scenario, JSON.parse(JSON.stringify(example))))
    assert.deepEqual(example, before)
    assert.notEqual(example, exampleFacts(scenario))
    assert.equal(z.toJSONSchema(factsSchema(scenario)).type, 'object')
    for (const invalid of [null, {}, { ...example, winner: 'cw' }, { ...example, control: { typo: 'cw' } }]) {
      assert.throws(() => score(scenario, invalid), z.ZodError)
    }
  }
  assert.throws(() => score('constructor' as ScenarioId, {}), /Unknown/)
  assert.throws(() => factsSchema('wrong' as ScenarioId), /Unknown/)
  assert.throws(() => score('crusader', { control: { bardia: 'italian' } }), z.ZodError)
})

test('§60.81 evaluates both sets of objectives separately, then compares the best outcomes', () => {
  for (const [side, level, cities] of [
    ['axis', 'tactical', ['sidiBarrani', 'sollum', 'fortMaddalena', 'giarabub']],
    ['axis', 'decisive', ['mersaMatruh', 'siwa']],
    ['axis', 'strategic', ['alexandria']],
    ['axis', 'strategic', ['cairo']],
    ['cw', 'tactical', ['sollum', 'halfayaPass', 'siwa']],
    ['cw', 'decisive', ['bardia', 'fortMaddalena', 'sidiOmar', 'sollum', 'siwa']],
    ['cw', 'strategic', ['tobruk']],
  ] as const) {
    const outcome = score('graziani', { control: holds(side, ...cities) })
    assert.deepEqual(outcome, { winner: side, level, rule: '60.81' })
    assert.equal(score('graziani', { control: holds(side, ...cities.slice(1)) }).winner, 'draw')
  }
  assert.equal(score('graziani', { control: { tobruk: 'cw', cairo: 'axis' } }).winner, 'draw')
  assert.equal(score('graziani', { control: { tobruk: 'cw', mersaMatruh: 'axis', siwa: 'axis' } }).winner, 'cw')
})

test('§60.82 uses the correct side columns and checks the Italian supply exception', () => {
  const control = { mersaMatruh: 'axis', tobruk: 'cw', derna: 'cw', benghazi: 'cw' }
  assert.deepEqual(score('italian', { control, axisHasSupply: true }), {
    winner: 'cw', level: 'victory', points: { axis: 100, cw: 105 }, rule: '60.82',
  })
  assert.deepEqual(score('italian', { control: {}, axisHasSupply: false }), { winner: 'cw', level: 'strategic', rule: '60.82' })
  assert.throws(() => score('italian', { control, axisHasSupply: false }), /unsupplied/)
})

test('§61.8 Tobruk alone wins, Bardia upgrades it, a sweep requires two Egyptian towns', () => {
  for (const side of ['axis', 'cw'] as const) {
    const ballot = exampleFacts('tobruk')
    ballot.control.tobruk = side
    assert.deepEqual(score('tobruk', ballot), { winner: side, level: 'victory', rule: '61.8' })
    ballot.control.bardia = side
    ballot.control.benghazi = side
    ballot.egyptianTowns[side] = 1
    assert.equal(score('tobruk', ballot).level, side === 'axis' ? 'decisive' : 'victory')
    ballot.egyptianTowns[side]++
    assert.equal(score('tobruk', ballot).level, side === 'axis' ? 'strategic' : 'smashing')
  }
  assert.equal(score('tobruk', exampleFacts('tobruk')).winner, 'cw')
})

test('§62.8 Crusader uses point differences and counts Bardia as three for the Commonwealth', () => {
  const result = (control: object) => score('crusader', { control })
  assert.deepEqual(result({ bardia: 'cw', sidiBarrani: 'axis' }), {
    winner: 'draw', level: 'draw', rule: '62.8', points: { axis: 3, cw: 3 },
  })
  assert.equal(result({ halfayaPass: 'cw' }).level, 'tactical')
  assert.equal(result({ tobruk: 'axis', siwa: 'cw' }).level, 'tactical')
  assert.equal(result({ tobruk: 'axis' }).level, 'decisive')
  assert.equal(result({ tobruk: 'axis', sidiBarrani: 'axis' }).level, 'decisive')
  assert.equal(result({ tobruk: 'axis', bardia: 'axis', sollum: 'axis' }).level, 'strategic')
})

test('§63.91 Last Chance excludes Layforce and SAS, and Alexandria overrides TOE totals', () => {
  const ballot = { ...exampleFacts('last-chance'), axisToeOnE: 9, cwToeOnD: 10, cwSpecialToeOnD: 2 }
  assert.deepEqual(score('last-chance', ballot), {
    winner: 'axis', level: 'tactical', rule: '63.91', points: { axis: 9, cw: 8 },
  })
  ballot.cwSpecialToeOnD = 1
  assert.equal(score('last-chance', ballot).winner, 'draw')
  ballot.cwSpecialToeOnD = 0
  assert.equal(score('last-chance', ballot).winner, 'cw')
  ballot.axisBrigadeInAlexandria = true
  assert.deepEqual(score('last-chance', ballot), { winner: 'axis', level: 'strategic', rule: '63.91' })
  for (const invalid of [-1, 2.5, 11, NaN, '0']) {
    assert.throws(() => score('last-chance', { ...ballot, cwSpecialToeOnD: invalid }), z.ZodError)
  }
})

test('§63.92 every subset of the seven Long Retreat objectives scores the correct level', () => {
  const cities = ['mersaMatruh', 'bardia', 'tobruk', 'derna', 'benghazi', 'elAgheila', 'marbleArch']
  const weights = [1, 3, 5, 2, 3, 1, 1]
  for (let subset = 0; subset < 128; subset++) {
    const inSubset = (_: unknown, i: number) => subset & (1 << i)
    const total = weights.filter(inSubset).reduce((a, b) => a + b, 0)
    const control = holds('axis', ...cities.filter(inSubset))
    const level = total === 0 ? 'victory' : total <= 3 ? 'marginal' : total <= 9 ? 'substantive' : 'strategic'
    assert.deepEqual(score('long-retreat', { control }), {
      winner: total ? 'axis' : 'cw', level, rule: '63.92', points: { axis: total, cw: 0 },
    })
  }
})

test('§64.73–76 both campaigns add eligible unused replacements and use exact ratio boundaries', () => {
  for (const scenario of ['campaign', 'fox'] as const) {
    const ballot = exampleFacts(scenario)
    ballot.control = { tobruk: 'axis', bardia: 'cw', derna: 'cw', benghazi: 'cw' }
    assert.deepEqual(score(scenario, ballot).points, { axis: 200, cw: 200 })
    ballot.control = {}
    for (const [axis, cw, level] of [
      [0, 0, 'draw'], [4, 4, 'draw'], [5, 4, 'marginal'], [4, 6, 'marginal'],
      [7, 4, 'decisive'], [4, 10, 'decisive'], [11, 4, 'smashing'], [0, 4, 'smashing'],
    ] as const) {
      ballot.unusedReplacements = { axis, cw }
      assert.deepEqual(score(scenario, ballot), {
        winner: axis === cw ? 'draw' : axis > cw ? 'axis' : 'cw', level, rule: '64.76', points: { axis, cw },
      })
    }
  }
})

type Tour = VictoryFacts<'campaign'>['withdrawals'][number]
const tour: Tour = {
  unit: '1 RTR', kind: 'armor', city: 'cairo', toe: 6, maxToe: 8,
  out: { turn: 1, stage: 1 }, returned: null,
}
const campaignWith = (...withdrawals: Tour[]) => score('campaign', { ...exampleFacts('campaign'), withdrawals })

test('§64.75 earns half a point per completed week, caps at three per unit and charges each return', () => {
  assert.equal(campaignWith(tour).points?.cw, 3)
  assert.equal(campaignWith({ ...tour, out: { turn: 111, stage: 2 } }).points?.cw, 0)
  assert.equal(campaignWith({ ...tour, out: { turn: 111, stage: 1 } }).points?.cw, 0.5)
  assert.equal(campaignWith({ ...tour, returned: { turn: 2, stage: 2 } }).points?.cw, -1.5)
  assert.equal(campaignWith({ ...tour, returned: { turn: 2, stage: 2 } }).winner, 'draw')
  const first = { ...tour, returned: { turn: 7, stage: 1 } }
  const second = { ...tour, out: { turn: 31, stage: 1 } }
  assert.equal(campaignWith(second, first).points?.cw, 1)
  assert.equal(campaignWith(first, { ...second, unit: '2 RTR' }).points?.cw, 4)
  assert.throws(() => campaignWith(first, { ...tour, out: { turn: 30, stage: 3 } }), /six months/)
})

test('§64.75 rejects illegal units, timing, duplicate withdrawals and dates outside the campaign', () => {
  for (const invalid of [
    { toe: 5 }, { toe: 9 }, { kind: 'aa' }, { city: 'tobruk' }, { unit: '' },
    { returned: tour.out }, { out: { turn: 112, stage: 1 } }, { out: { turn: 26, stage: 0 } },
  ]) assert.throws(() => score('campaign', { ...exampleFacts('campaign'), withdrawals: [{ ...tour, ...invalid }] }), z.ZodError)
  assert.throws(() => campaignWith(tour, tour), /six months/)
  const fox = exampleFacts('fox')
  fox.withdrawals.push({ ...tour, out: { turn: 26, stage: 2 } })
  assert.throws(() => score('fox', fox), /precedes/)
  fox.withdrawals[0].out.stage = 3
  assert.equal(score('fox', fox).points?.cw, 3)
})

test('all 677,997 geographic assignments give a consistent verdict with other facts at defaults', () => {
  const options = [null, 'axis', 'cw'] as const
  let checked = 0
  for (const scenario of scenarios) {
    const ballot = exampleFacts(scenario)
    if (!('control' in ballot)) continue
    const control: Record<string, Side | null | undefined> = ballot.control
    const names = Object.keys(control)
    for (let i = 0; i < 3 ** names.length; i++) {
      let assignment = i
      for (const name of names) {
        control[name] = options[assignment % 3]
        assignment = Math.floor(assignment / 3)
      }
      const { winner, level, points } = score(scenario, ballot)
      assert.equal(level === 'draw', winner === 'draw')
      if (points && scenario !== 'long-retreat') {
        const { axis, cw } = points
        assert.equal(winner, axis === cw ? 'draw' : axis > cw ? 'axis' : 'cw')
        if ((scenario === 'campaign' || scenario === 'fox') && axis !== cw) {
          const ratio = Math.max(axis, cw) / Math.min(axis, cw)
          assert.equal(level, ratio > 2.5 ? 'smashing' : ratio > 1.5 ? 'decisive' : 'marginal')
        }
      }
      checked++
    }
  }
  assert.equal(checked, 677_997)
})
