import { z } from 'zod'
import { catalog, index as stageIndex } from './calendar.ts'
import type { ScenarioId, Side } from './model.ts'
import { count, id, positive, RuleError, side } from './rules.ts'

type Points = Record<Side, number>
export type Verdict = { winner: Side | 'draw', level: string, rule: string, points?: Points }

// Each pair awards points to the qualifying occupant, [Axis, Commonwealth].
type Table = Record<string, readonly [number, number]>
const italian = {
  mersaMatruh: [100, 0], tobruk: [50, 25], derna: [20, 30], giarabub: [10, 10],
  siwa: [10, 10], benghazi: [10, 50], agadabia: [10, 50], mersaBrega: [0, 50],
} satisfies Table
const crusader = {
  tobruk: [6, 4], bardia: [2, 3], sollum: [2, 2], halfayaPass: [1, 1],
  fortMaddalena: [1, 2], sidiBarrani: [3, 0], giarabub: [1, 1], siwa: [2, 1], fortCapuzzo: [1, 1],
} satisfies Table
const retreat = {
  mersaMatruh: [1, 0], bardia: [3, 0], tobruk: [5, 0], derna: [2, 0],
  benghazi: [3, 0], elAgheila: [1, 0], marbleArch: [1, 0],
} satisfies Table
const campaign = {
  mersaMatruh: [100, 10], sidiBarrani: [50, 10], siwa: [20, 10], jalo: [10, 20],
  giarabub: [15, 10], bardia: [100, 50], sollum: [25, 10], tobruk: [200, 100],
  derna: [25, 50], benghazi: [75, 100],
} satisfies Table
const graziani = [
  'alexandria', 'cairo', 'mersaMatruh', 'siwa', 'sidiBarrani', 'sollum',
  'fortMaddalena', 'giarabub', 'halfayaPass', 'bardia', 'sidiOmar', 'tobruk',
] as const
const tobruk = ['tobruk', 'bardia', 'benghazi'] as const

const occupant = side.nullable().optional()
function control<K extends string>(places: readonly K[], description: string) {
  const shape = Object.fromEntries(places.map(place => [place, occupant])) as Record<K, typeof occupant>
  return z.strictObject(shape).describe(description)
}
function places<T extends Table>(table: T) {
  return Object.keys(table) as (keyof T & string)[]
}

const counts = z.strictObject({ axis: count, cw: count })
const date = z.strictObject({ turn: z.int().min(1).max(catalog.campaign.end.turn), stage: z.literal([1, 2, 3]) })
const withdrawal = z.strictObject({
  unit: id.describe('ID of one voluntarily withdrawn Commonwealth battalion or equivalent'),
  kind: z.enum(['infantry', 'armor', 'artillery', 'anti-tank']),
  city: z.enum(['alexandria', 'cairo']).describe('Unit location when the stage began'),
  toe: positive, maxToe: positive,
  out: date, returned: date.nullable().describe('First stage back, or null if still away'),
}).refine(w => w.toe <= w.maxToe && w.toe / w.maxToe >= 0.75, {
  path: ['toe'], message: '§64.75 requires 75% to 100% of maximum TOE strength',
})
type Withdrawal = z.output<typeof withdrawal>

function campaignFacts(start: Withdrawal['out']) {
  return z.strictObject({
    control: control(places(campaign), '§64.73 requires a combat unit with at least one TOE, a week of stores and water, ammo for three rounds and fuel for 20 CP.'),
    unusedReplacements: counts.describe('Eligible unused production points, excluding aircraft, trucks and Commonwealth infantry'),
    withdrawals: z.array(withdrawal).describe('Voluntary absences only, excluding scheduled withdrawals'),
  }).superRefine(({ withdrawals }, ctx) => {
    const available = new Map<string, number>()
    const ordered = withdrawals.map((w, i) => ({ ...w, i, begin: stageIndex(w.out) }))
    ordered.sort((a, b) => a.begin - b.begin)
    for (const { unit, begin, returned, i } of ordered) {
      if (begin < stageIndex(start)) {
        ctx.addIssue({ code: 'custom', path: ['withdrawals', i, 'out'], message: 'Withdrawal precedes the scenario' })
      }
      if (begin < (available.get(unit) ?? 0)) {
        ctx.addIssue({ code: 'custom', path: ['withdrawals', i, 'out'], message: '§64.75 requires a return and six months before another withdrawal' })
      }
      if (returned && stageIndex(returned) <= begin) {
        ctx.addIssue({ code: 'custom', path: ['withdrawals', i, 'returned'], message: 'Return must follow withdrawal' })
      }
      available.set(unit, returned ? stageIndex(returned) + 6 * 4 * 3 : Infinity)
    }
  })
}

const schemas = {
  graziani: z.strictObject({
    control: control(graziani, '§60.81 / R-110 / R-119. Trace Axis city objectives to map D, others to Tobruk. Trace Commonwealth objectives to Cairo or Alexandria. Only combat units block or lift control.'),
  }),
  italian: z.strictObject({
    control: control(places(italian), '§60.82 / R-186. Require a non-parenthesized close assault rating. Use the logistics supply test or the abstract route to Nofilia or Cairo.'),
    axisHasSupply: z.boolean().describe('R-185. At least one Italian combat unit on the map can trace a route to Nofilia at scenario end.'),
  }),
  tobruk: z.strictObject({
    control: control(tobruk, '§61.8 / R-101. Possession at the end of the scenario, regardless of supply.'),
    egyptianTowns: counts.describe('R-187. Count entire Egyptian villages or major cities. Either Alexandria hex counts once. Exclude oases and birs. Only the Axis needs this count.'),
  }),
  crusader: z.strictObject({
    control: control(places(crusader), '§62.8 / R-186. One month of supplies and one week of ammo, or §32.16 supply access in abstract play. Halfaya Pass requires both hexes.'),
  }),
  'last-chance': z.strictObject({
    axisBrigadeInAlexandria: z.boolean().describe('A brigade-equivalent or larger in any Alexandria hex, regardless of supply'),
    axisToeOnE: count.describe('R-183. Axis land TOE on E, including HQs and guns, excluding loose broken-down points.'),
    cwToeOnD: count.describe('R-183. Commonwealth land TOE on D, including HQs and guns, excluding loose broken-down points.'),
    cwSpecialToeOnD: count.describe('Layforce and SAS points included in cwToeOnD'),
  }).refine(f => f.cwSpecialToeOnD <= f.cwToeOnD, {
    path: ['cwSpecialToeOnD'], message: '§63.91 Layforce and SAS cannot exceed the Commonwealth total on D',
  }),
  'long-retreat': z.strictObject({
    control: control(places(retreat), '§63.92 / R-186. Each combat unit needs a week of stores, two rounds of ammo and fuel for 20 CP, or §32.16 supply access in abstract play.'),
  }),
  campaign: campaignFacts(catalog.campaign.start),
  fox: campaignFacts(catalog.fox.start),
  brevity: z.strictObject({ objectives: z.int().min(0).max(4) }),
} satisfies Record<ScenarioId, z.ZodType>

export type VictoryFacts<S extends ScenarioId> = z.output<(typeof schemas)[S]>

export function factsSchema<S extends ScenarioId>(scenario: S): (typeof schemas)[S] {
  if (!Object.hasOwn(schemas, scenario)) throw new RuleError('Unknown scoring scenario')
  return schemas[scenario]
}

/** Isolated test fixture. Game scoring computes these facts from board state. */
export function exampleFacts<S extends ScenarioId>(scenario: S): VictoryFacts<S> {
  const schema = factsSchema(scenario)
  const ballot: Record<string, unknown> = {}
  if ('control' in schema.shape) {
    ballot.control = Object.fromEntries(Object.keys(schema.shape.control.shape).map(key => [key, null]))
  }
  switch (scenario) {
    case 'brevity': ballot.objectives = 0; break
    case 'italian': ballot.axisHasSupply = true; break
    case 'tobruk': ballot.egyptianTowns = { axis: 0, cw: 0 }; break
    case 'last-chance':
      Object.assign(ballot, { axisBrigadeInAlexandria: false, axisToeOnE: 0, cwToeOnD: 0, cwSpecialToeOnD: 0 })
      break
    case 'campaign':
    case 'fox':
      ballot.unusedReplacements = { axis: 0, cw: 0 }
      ballot.withdrawals = []
  }
  return schema.parse(ballot) as VictoryFacts<S>
}

function geography(table: Table, held: Record<string, Side | null | undefined>): Points {
  const points = { axis: 0, cw: 0 }
  for (const [name, [axis, cw]] of Object.entries(table)) {
    const side = held[name]
    if (side) points[side] += side === 'axis' ? axis : cw
  }
  return points
}

function compare(rule: string, points: Points, level: string): Verdict {
  const winner = points.axis === points.cw ? 'draw' : points.axis > points.cw ? 'axis' : 'cw'
  return { winner, level: winner === 'draw' ? 'draw' : level, rule, points }
}

function scoreGraziani({ control: held }: VictoryFacts<'graziani'>): Verdict {
  const all = (side: Side, ...names: (keyof typeof held)[]) => names.every(place => held[place] === side)
  const axis = held.alexandria === 'axis' || held.cairo === 'axis' ? 3
    : all('axis', 'mersaMatruh', 'siwa') ? 2
    : all('axis', 'sidiBarrani', 'sollum', 'fortMaddalena', 'giarabub') ? 1 : 0
  const cw = held.tobruk === 'cw' ? 3
    : all('cw', 'bardia', 'fortMaddalena', 'sidiOmar', 'sollum', 'siwa') ? 2
    : all('cw', 'sollum', 'halfayaPass', 'siwa') ? 1 : 0
  if (axis === cw) return { winner: 'draw', level: 'draw', rule: '60.81' }
  const level = ['draw', 'tactical', 'decisive', 'strategic'][Math.max(axis, cw)]
  return { winner: axis > cw ? 'axis' : 'cw', level, rule: '60.81' }
}

function scoreTobruk({ control: held, egyptianTowns }: VictoryFacts<'tobruk'>): Verdict {
  // R-101 and R-187. The Egyptian objective applies only to the Axis.
  const sweep = (side: Side) => tobruk.every(place => held[place] === side)
  if (held.tobruk === 'axis') {
    const level = sweep('axis') && egyptianTowns.axis >= 2 ? 'strategic' : held.bardia === 'axis' ? 'decisive' : 'tactical'
    return { winner: 'axis', level, rule: '61.8' }
  }
  return { winner: 'cw', level: sweep('cw') ? 'smashing' : 'tactical', rule: '61.8' }
}

function withdrawalPoints(withdrawals: Withdrawal[]): number {
  const weeks = new Map<string, number>()
  let points = 0
  for (const { unit, out, returned } of withdrawals) {
    const elapsed = (returned ? stageIndex(returned) : stageIndex(catalog.campaign.end) + 1) - stageIndex(out)
    weeks.set(unit, (weeks.get(unit) ?? 0) + Math.floor(elapsed / 3))
    if (returned) points -= 2
  }
  for (const total of weeks.values()) points += Math.min(total / 2, 3)
  return points
}

function scoreCampaign(facts: VictoryFacts<'campaign'>): Verdict {
  const points = geography(campaign, facts.control)
  points.axis += facts.unusedReplacements.axis
  points.cw += facts.unusedReplacements.cw + withdrawalPoints(facts.withdrawals)
  const high = Math.max(points.axis, points.cw)
  const low = Math.min(points.axis, points.cw)
  // R-109. Only positive points can win a ratio comparison. Keep any return penalties in the report.
  if (high <= 0) return { winner: 'draw', level: 'draw', points, rule: '64.76' }
  // Closed upper bounds, including exact half points.
  const level = low <= 0 || 2 * high > 5 * low ? 'smashing' : 2 * high > 3 * low ? 'decisive' : 'marginal'
  return compare('64.76', points, level)
}

/** Score facts derived from the final board. Campaign instant victories are handled during play. */
export function score(scenario: ScenarioId, facts: unknown): Verdict {
  switch (scenario) {
    case 'brevity': {
      const { objectives } = schemas.brevity.parse(facts)
      return { winner: objectives >= 2 ? 'cw' : 'axis', rule: 'Brevity',
        level: ['victory','victory','marginal','tactical','decisive'][objectives],
        points: { axis: 4 - objectives, cw: objectives } }
    }
    case 'graziani': return scoreGraziani(schemas.graziani.parse(facts))
    case 'italian': {
      const { control, axisHasSupply } = schemas.italian.parse(facts)
      // R-185. The final cut-off test takes priority over the geographic score.
      if (!axisHasSupply) return { winner: 'cw', level: 'strategic', rule: '60.82' }
      return compare('60.82', geography(italian, control), 'tactical')
    }
    case 'tobruk': return scoreTobruk(schemas.tobruk.parse(facts))
    case 'crusader': {
      const points = geography(crusader, schemas.crusader.parse(facts).control)
      const lead = Math.abs(points.axis - points.cw)
      return compare('62.8', points, lead >= 10 ? 'strategic' : lead >= 6 ? 'decisive' : 'tactical')
    }
    case 'last-chance': {
      const f = schemas['last-chance'].parse(facts)
      if (f.axisBrigadeInAlexandria) return { winner: 'axis', level: 'strategic', rule: '63.91' }
      return compare('63.91', { axis: f.axisToeOnE, cw: f.cwToeOnD - f.cwSpecialToeOnD }, 'tactical')
    }
    case 'long-retreat': {
      const points = geography(retreat, schemas['long-retreat'].parse(facts).control)
      // R-184. This is an Axis-only tally. Zero gives the Commonwealth a tactical win.
      const level = points.axis >= 10 ? 'strategic' : points.axis >= 4 ? 'substantive' : points.axis ? 'marginal' : 'tactical'
      return { winner: points.axis ? 'axis' : 'cw', level, rule: '63.92', points }
    }
    case 'campaign':
    case 'fox': return scoreCampaign(schemas[scenario].parse(facts))
    default: throw new RuleError('Unknown scoring scenario')
  }
}
