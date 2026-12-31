// Deterministic land combat lookups. The caller supplies dice in large, small
// order. Signed shifts count printed columns, including at the broad end bands.
import { check } from './rules.ts'

export type Roll = readonly [number, number]
export type Target = 'infantry' | 'armor' | 'gun' | 'truck'

function d6(value: number) {
  check(Number.isInteger(value) && value >= 1 && value <= 6, 'Expected a die from 1 to 6')
  return value
}

function d66(dice: Roll) {
  check(Array.isArray(dice) && dice.length === 2, 'Expected two dice in large, small order')
  return 10 * d6(dice[0]) + d6(dice[1])
}

function points(value: number) {
  check(Number.isSafeInteger(value) && value >= 0, 'Expected a nonnegative whole point total')
  return value
}

function shifted(column: number, shift: number, last: number) {
  check(Number.isSafeInteger(shift), 'Expected a whole column shift')
  return Math.min(Math.min(column, last) + shift, last)
}

/** §§11.32–34. Total raw points before doing this once per attack. */
export function actual(raw: number) {
  return Math.round(points(raw) / 10)
}

// §12.6. Each tuple records the first d66 that pins, kills one, or kills
// two. A missing effect has a threshold above every possible roll.
type Limits = readonly [pin: number, one: number, two: number]
const never = 67
const barrageLimits: Record<Target, readonly Limits[]> = {
  infantry: [
    [54, never, never], [45, never, never], [42, 66, never],
    [35, 65, never], [25, 62, never], [21, 45, never],
    [11, 36, 65], [11, 33, 61], [11, 32, 56],
  ],
  armor: [
    [63, never, never], [55, never, never], [46, never, never],
    [41, never, never], [32, never, never], [23, never, never],
    [15, 64, never], [11, 63, never], [11, 55, never],
  ],
  gun: [
    [never, 62, never], [never, 55, never], [never, 51, never],
    [never, 41, never], [never, 31, never], [never, 23, 65],
    [never, 13, 61], [never, 11, 55], [never, 11, 41],
  ],
  truck: [
    [never, never, never], [never, 65, never], [never, 63, never],
    [never, 61, never], [never, 56, 64], [never, 54, 64],
    [never, 51, 62], [never, 43, 62], [never, 33, 62],
  ],
}

/** §§12.34, 12.46. Roll separately for trucks, which ignore terrain. */
export function barrage(strength: number, target: Target, dice: Roll, shift = 0) {
  check(Object.hasOwn(barrageLimits, target), '§12.6 Unknown barrage target class')
  const roll = d66(dice)
  const base = Math.ceil(points(strength) / 2) - 1
  const column = shifted(base, target === 'truck' ? 0 : shift, 8)
  if (column < 0 || strength === 0) return { loss: 0, pinned: false }
  const [pin, one, two] = barrageLimits[target][column]
  return { loss: roll >= two ? 2 : roll >= one ? 1 : 0, pinned: roll >= pin }
}

// §14.6. For each strength, start at minimum damage and add one at
// every breakpoint reached. Repeated thresholds add two damage points.
const damage: readonly (readonly [minimum: number, ...increases: number[]])[] = [
  [0, 51, 65],
  [0, 31, 41, 51, 61],
  [0, 15, 25, 35, 45, 55, 63],
  [1, 21, 25, 35, 43, 51, 55, 63],
  [2, 13, 21, 31, 41, 45, 53, 63],
  [3, 13, 21, 25, 33, 43, 51, 55, 63],
  [4, 13, 21, 25, 31, 35, 43, 51, 55, 63],
  [6, 15, 21, 25, 33, 41, 45, 53, 61, 65],
  [8, 15, 23, 31, 35, 43, 51, 55, 63, 65],
  [10, 21, 25, 33, 41, 45, 53, 61, 63, 65],
  [11, 15, 23, 31, 35, 43, 51, 55, 55, 63, 63],
  [12, 13, 21, 25, 33, 41, 45, 51, 53, 55, 61, 65],
  [14, 13, 21, 25, 33, 41, 45, 53, 55, 61, 63],
  [16, 13, 21, 25, 33, 41, 45, 53, 55, 61, 63],
  [18, 13, 21, 31, 35, 43, 51, 53, 55, 61, 63],
  [20, 15, 23, 31, 35, 43, 51, 53, 55, 61, 65],
  [22, 15, 23, 31, 35, 43, 51, 53, 55, 61, 63],
]

/** §14.6. Zero actual points means 1–4 raw. With no fire, do not roll.
 * R-015 limits terrain shifts to the phasing side's fire. */
export function antiArmor(strength: number, dice: Roll, phasing: boolean, shift = 0) {
  const column = Math.max(0, shifted(points(strength), phasing ? shift : 0, 16))
  // Each printed row contains a pair of sequential rolls, e.g. 21/22.
  // The phasing penalty moves up a whole row, wrapping from 21 to 15.
  const roll = d66(dice)
  const adjusted = !phasing ? roll : Math.max(11, roll - (dice[1] <= 2 ? 6 : 2))
  const [minimum, ...increases] = damage[column]
  return increases.reduce((total, threshold) => total + Number(adjusted >= threshold), minimum)
}

/** §15.4. Deduct this from actual strength, after checking support by hex. */
export function combinedArms(unsupportedTanks: number) {
  return Math.min(4, Math.ceil(points(unsupportedTanks) / 3))
}

/** §15.51. Apply the special cases for zero-rated or pinned forces separately. */
export function superiority(attackerRaw: number, defenderRaw: number) {
  points(attackerRaw)
  points(defenderRaw)
  if (attackerRaw === defenderRaw) return 0
  if (attackerRaw >= 2 * defenderRaw) return 2
  if (defenderRaw >= 2 * attackerRaw) return -2
  return 0
}

/** §15.53. Use the largest participating size equivalent on each side. */
export function sizeShift(attackerSP: number, defenderSP: number) {
  const larger = Math.max(attackerSP, defenderSP)
  const smaller = Math.min(attackerSP, defenderSP)
  const sizes = [0, 1, 2, 3, 5]
  check(sizes.includes(attackerSP) && sizes.includes(defenderSP), '§15.53 Invalid size equivalent')
  if (larger === smaller || (larger === 3 && smaller === 2)) return 0
  const columns = larger === 5 ? [8, 4, 2, 1][smaller] : larger === 1 || smaller === 1 ? 2 : 4
  return attackerSP > defenderSP ? columns : -columns
}

// §15.79. Within each differential band use the last d66 giving at
// least the specified loss. The sum tests below reuse those same dice.
const bands = [-11, -8, -6, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 7, 9, 11, 14, 17]
const lossRates = [50, 40, 30, 25, 20, 15, 10, 5]
type LossLimits = readonly [number, number, number, number, number, number, number, number]
const attacking: readonly LossLimits[] = [
  [15, 24, 33, 36, 46, 56, 63, 66],
  [12, 16, 26, 34, 43, 53, 62, 65],
  [11, 14, 23, 32, 41, 51, 56, 63],
  [0, 11, 15, 23, 33, 44, 53, 61],
  [0, 0, 12, 16, 26, 36, 46, 56],
  [0, 0, 0, 12, 16, 33, 44, 54],
  [0, 0, 0, 11, 13, 26, 42, 52],
  [0, 0, 0, 11, 12, 24, 36, 51],
  [0, 0, 0, 11, 12, 22, 33, 46],
  [0, 0, 0, 11, 12, 16, 31, 44],
  [0, 0, 0, 0, 12, 16, 26, 42],
  [0, 0, 0, 0, 12, 15, 25, 41],
  [0, 0, 0, 0, 11, 13, 21, 35],
  [0, 0, 0, 0, 0, 12, 21, 33],
  [0, 0, 0, 0, 0, 11, 16, 31],
  [0, 0, 0, 0, 0, 0, 16, 26],
  [0, 0, 0, 0, 0, 0, 13, 21],
  [0, 0, 0, 0, 0, 0, 12, 16],
]
const defending: readonly LossLimits[] = [
  [0, 0, 0, 0, 0, 0, 11, 16],
  [0, 0, 0, 0, 0, 0, 11, 23],
  [0, 0, 0, 0, 0, 0, 13, 26],
  [0, 0, 0, 0, 0, 11, 15, 31],
  [0, 0, 0, 0, 0, 13, 21, 41],
  [0, 0, 0, 0, 11, 13, 23, 44],
  [0, 0, 0, 0, 11, 16, 26, 46],
  [0, 0, 0, 0, 12, 23, 32, 51],
  [0, 0, 0, 0, 13, 22, 33, 51],
  [0, 0, 0, 11, 13, 23, 33, 52], // R-023 gives 5% on 34–36 at +2
  [0, 0, 0, 11, 14, 25, 42, 54],
  [0, 0, 0, 12, 16, 33, 45, 56], // E-008 corrects +4 to 10% on 34–45
  [0, 0, 11, 14, 23, 36, 54, 62],
  [0, 11, 14, 22, 31, 45, 61, 64],
  [0, 12, 16, 26, 41, 56, 63, 65],
  [0, 13, 22, 33, 46, 62, 64, 65],
  [13, 25, 33, 43, 55, 63, 64, 66],
  [16, 26, 36, 46, 56, 63, 65, 66],
]

const engagement = [
  [10, 11, 12], [10, 11], [11, 12], [12], [11, 12], [10, 11], [10, 11, 12],
  [9, 10, 12], [9, 10, 11], [9, 10, 11, 12], [8, 9, 10, 12], [8, 9, 10],
  [9, 10, 12], [10, 11, 12], [9, 10, 11], [], [], [],
]
const attackerCaptureMax = [7, 6, 5, 4, 3, 2]
const defenderCaptureMax = [0, 0, 0, 0, 0, 0, 0, 2, 2, 2, 3, 3, 4, 4, 5, 6, 7, 8]
const retreatOne = [
  [], [], [], [], [10], [9], [8], [5, 6], [4, 5, 6], [5, 6, 7], [4, 5, 6, 7],
  [3, 4, 5, 6, 7], [7, 8, 9], [7, 8, 9, 12], [4, 5, 6, 7, 12],
  [3, 4, 6, 7, 8, 9], [2, 5, 6, 7, 9, 11], [2, 3, 4, 5, 6, 7, 8, 9, 11],
]
const retreatTwo = [[], [], [], [], [], [], [], [], [], [], [11], [11], [5], [5], [8], [12], [8, 10], [10]]

function retreatDistance(column: number, sum: number) {
  if (retreatOne[column].includes(sum)) return 1
  if (retreatTwo[column].includes(sum)) return 2
  if ((column === 15 && sum === 11) || (column >= 16 && sum === 12)) return 3
  return 0
}

function lossRate(limits: LossLimits, roll: number) {
  const i = limits.findIndex(stop => roll <= stop)
  return i === -1 ? 0 : lossRates[i]
}

/** §§15.27, 15.73–79. Percentages precede retreat choices and probe exceptions.
 * The returned differential is the closest-to-zero value in the adjusted band. */
export function assault(differential: number, attackerDice: Roll, defenderDice: Roll, shift = 0) {
  check(Number.isSafeInteger(differential), '§15.27 Expected a whole differential')
  const base = differential < 0
    ? bands.findIndex(band => band >= differential)
    : bands.findLastIndex(band => band <= differential)
  const column = Math.max(0, shifted(base, shift, bands.length - 1))
  const attacker = lossRate(attacking[column], d66(attackerDice))
  const defender = lossRate(defending[column], d66(defenderDice))
  const attackSum = attackerDice[0] + attackerDice[1]
  const defenseSum = defenderDice[0] + defenderDice[1]
  const retreat = retreatDistance(column, defenseSum)
  return {
    differential: bands[column], attacker, defender,
    attackerCaptured: attackSum <= (attackerCaptureMax[column] ?? 0),
    defenderCaptured: defenseSum <= defenderCaptureMax[column],
    engaged: retreat === 0 && engagement[column].includes(attackSum),
    retreat, overrun: bands[column] >= 11,
  }
}

/** §§15.77, 15.83. Round up for attackers and overrun defenders. */
export function rawLoss(raw: number, percentage: number, roundUp: boolean) {
  const numerator = points(raw) * points(percentage)
  check(percentage <= 100 && Number.isSafeInteger(numerator), '§15.83 Invalid loss calculation')
  return (roundUp ? Math.ceil : Math.floor)(numerator / 100)
}

/** §§15.85–89. Input and result use raw assault points. */
export function prisoners(losses: number, die: number) {
  const percentage = [10, 25, 33, 50, 50, 75][d6(die) - 1]
  return rawLoss(losses, percentage, true)
}

// §17.4. Starting at cohesion +8, each band gives the strongest modifier
// and the last roll before each one-step reduction. Below −4 is surrender.
const moraleBands: readonly (readonly [best: number, ...limits: number[]])[] = [
  [4, 26, 46, 65], [4, 16, 36, 56], [4, 12, 25, 36], [4, 11, 21, 33, 65],
  [3, 14, 31, 56], [3, 13, 21, 44], [2, 12, 36], [1, 26],
  [1, 11, 65], [0, 54, 65], [0, 46, 56], [0, 42, 46],
  [0, 33, 41, 56], // R-024 includes 56 in the −2 modifier at −4 cohesion
  [0, 23, 32, 46], [0, 12, 25, 36, 63], [0, 11, 16, 33, 51, 63],
  [-1, 13, 31, 44, 61], [-1, 11, 26, 41, 55], [-2, 21, 34, 53], [-2, 14, 33, 46],
  [-2, 11, 26, 44], [-2, 11, 21, 36], [-3, 16, 33], [-3, 11, 26], [-4, 21], [-5],
]

export function moraleModifier(cohesion: number, dice: Roll): number | 'surrender' {
  check(Number.isSafeInteger(cohesion), '§17.4 Expected a whole cohesion level')
  const row = 8 - Math.max(-17, Math.min(8, cohesion))
  const roll = d66(dice)
  const [best, ...limits] = moraleBands[row]
  const modifier = limits.reduce((value, stop) => value - Number(roll > stop), best)
  return modifier < -4 ? 'surrender' : modifier
}

/** §§17.23–28. Check surrender before applying the commander's bonus. */
export function adjustedMorale(base: number, cohesion: number, dice: Roll,
  enemyTriple = false, rommel = false): number | 'surrender' {
  check(Number.isInteger(base) && Math.abs(base) <= 3, '§17.1 Basic morale must be between −3 and +3')
  const modifier = moraleModifier(cohesion, dice)
  if (modifier === 'surrender' && (base < 1 || cohesion <= -11 || enemyTriple)) return 'surrender'
  const adjusted = base + (modifier === 'surrender' ? -4 : modifier)
  return Math.max(-3, Math.min(3, adjusted)) + Number(rommel)
}
