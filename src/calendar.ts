import type { Game, Moment, ScenarioId, Section, Side, Stage, Weather } from './model.ts'
import { check, die } from './rules.ts'

export interface Scenario {
  title: string
  start: Moment
  end: Moment
  setupRule: string
  victoryRule: string
}
function scenario(title: string, from: number, first: Stage, to: number, last: Stage, setupRule: string, victoryRule: string): Scenario {
  return { title, start: { turn: from, stage: first }, end: { turn: to, stage: last }, setupRule, victoryRule }
}
export const catalog: Record<ScenarioId, Scenario> = {
  graziani: scenario('Graziani’s Offensive', 1, 1, 6, 3, '60.22', '60.81'),
  italian: scenario('The Italian Campaign', 1, 1, 20, 3, '60.23', '60.82'),
  tobruk: scenario('The Race for Tobruk', 26, 3, 38, 3, '61.2', '61.8'),
  crusader: scenario('Operation Crusader', 57, 3, 65, 1, '62.2', '62.8'),
  'last-chance': scenario('The Last Chance', 102, 1, 102, 3, '63.2', '63.91'),
  'long-retreat': scenario('The Long Retreat', 102, 1, 111, 1, '63.2', '63.92'),
  campaign: scenario('The Campaign for North Africa', 1, 1, 111, 3, '64.2 / 60', '64.7'),
  fox: scenario('The Desert Fox Campaign', 26, 3, 111, 3, '64.2 / 61', '64.7'),
  brevity: scenario('Operation Brevity', 32, 1, 32, 2, 'Brevity', 'Brevity'),
}
export const index = (d: Moment) => (d.turn - 1) * 3 + d.stage - 1
export const same = (d: Moment, other: Moment | null) => !!other && index(d) === index(other)
export const opening = (s: Game) => same(s, catalog[s.scenario].start)
export const finalStage = (s: Game) => same(s, catalog[s.scenario].end)
export const isCampaign = (s: Game) => s.scenario === 'campaign' || s.scenario === 'fox'
export const optionalInitiative = (id: ScenarioId) => ['crusader', 'last-chance', 'long-retreat'].includes(id)
export const countStages = (id: ScenarioId) => index(catalog[id].end) - index(catalog[id].start) + 1

export const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const weeks = ['I', 'II', 'III', 'IV']
export type Season = 'spring' | 'summer' | 'fall' | 'winter'

/** §29.1 and the record track. The game uses four weeks per month. */
export function calendar(turn: number) {
  check(Number.isInteger(turn) && turn >= 1 && turn <= 111, 'Game turn must be in 1–111')
  const n = turn + 33 // Sep III 1940 is week 34 counting from zero
  const year = 1940 + Math.floor(n / 48)
  const month = Math.floor(n / 4) % 12 + 1
  const week = n % 4 + 1
  const season: Season = (['fall', 'winter', 'spring', 'summer'] as const)[Math.floor(((turn - 1) % 48) / 12)]
  return { month, week, year, season, label: months[month - 1] + ' ' + weeks[week - 1] + ' ' + year }
}
export function partialMonth(s: Game): boolean {
  return monthSlots(s).length < 12
}
export function monthSlots(s: Game): Moment[] {
  const slots: Moment[] = []
  const last = Math.min(s.turn + 4 - calendar(s.turn).week, catalog[s.scenario].end.turn)
  for (let turn = s.turn; turn <= last; turn++) {
    for (const stage of [1, 2, 3] as const) {
      const date = { turn, stage }
      if (index(date) >= index(s) && index(date) <= index(catalog[s.scenario].end)) slots.push(date)
    }
  }
  return slots
}

export function fixedInitiative(s: Game): Side | null {
  if (opening(s) && optionalInitiative(s.scenario)) return s.openingRoll ? null : s.scenario === 'crusader' ? 'cw' : 'axis'
  if (s.turn === 1 || ((s.scenario === 'tobruk' || s.scenario === 'fox') && s.turn <= 27)) return 'axis'
  return null
}
export function ratings(s: Game, rommelPenalty = false): Record<Side, number> {
  return {
    cw: s.turn <= 42 ? 3 : s.turn <= 90 ? 4 : 5,
    axis: rommelPenalty || s.rommel === 'away' || s.rommel === 'lost' ? 3 : s.rommel === 'present' ? 6 : s.german ? 3 : 1,
  }
}

/** Use the printed weather bands, with seasons dated by §29.1 per the errata. */
export function weatherResult(turn: number, tens: number, ones: number): Weather {
  const roll = 10 * die.parse(tens) + die.parse(ones)
  switch (calendar(turn).season) {
    case 'spring': return roll <= 42 ? 'normal' : roll <= 55 ? 'hot' : roll <= 64 ? 'sand' : 'rain'
    case 'summer': return roll <= 23 ? 'normal' : roll <= 55 ? 'hot' : 'sand'
    case 'fall': return roll <= 35 ? 'normal' : roll <= 54 ? 'hot' : roll <= 61 ? 'sand' : 'rain'
    case 'winter': return roll <= 52 ? 'normal' : 'rain'
  }
}
export function stormSections(roll: number): Section[] {
  return [...['AB', 'CD', 'DE', 'BC', 'BD', 'BCD'][die.parse(roll) - 1]] as Section[]
}
export function allMaps(weather: 'normal' | 'hot'): Game['weather'] {
  return { A: weather, B: weather, C: weather, D: weather, E: weather }
}
