import type { Verdict } from './victory.ts'

export const sides = ['axis', 'cw'] as const
export type Side = typeof sides[number]
export type Actor = Side | 'referee'
export const other = (side: Side): Side => side === 'axis' ? 'cw' : 'axis'

export const modes = ['land', 'air', 'logistics', 'full'] as const
export type Mode = typeof modes[number]
export const scenarios = ['graziani', 'italian', 'tobruk', 'crusader', 'last-chance', 'long-retreat', 'campaign', 'fox'] as const
/** The eight printed starts form the four-mode matrix. The separately
 * published training sheet uses a restricted Land Game sequence. */
export const playableScenarios = [...scenarios, 'brevity'] as const
export type ScenarioId = typeof playableScenarios[number]
export type Stage = 1 | 2 | 3
export type Moment = { turn: number, stage: Stage }
export const sections = ['A', 'B', 'C', 'D', 'E'] as const
export type Section = typeof sections[number]
export type Weather = 'normal' | 'hot' | 'rain' | 'sand'
export const organization = ['water', 'reorganization', 'attrition', 'constructionComplete', 'trainingComplete', 'distribution', 'shipping'] as const
export type Segment = typeof organization[number]

export const phases = [
  'setup', 'railPlan', 'rommel', 'initiative', 'airDesignation', 'maltaAllocation', 'strategicAssignment',
  'maltaRaid', 'transportLoss', 'convoySchedule', 'convoyRecon', 'convoyLanes',
  'convoyBattle', 'tacticalPlan', 'stores', 'declaration', 'weather', 'stormLocation',
  'organization', ...organization, 'construction', 'training', 'convoyAttack', 'arrivals',
  'fleetAssignment', 'fleetRepair', 'airAssignment', 'airDeployment', 'airCombat',
  'suppression', 'flak', 'airMission', 'airReturn', 'airMaintenance',
  'reserve', 'movement', 'reaction', 'breakdown', 'position', 'barragePlan',
  'barrage', 'retreat', 'forcePlan', 'antiArmor', 'assault', 'release',
  'trucks', 'rail', 'towing', 'repair', 'patrol', 'stageEnd',
  'strategicReturn', 'strategicMaintenance', 'turnEnd', 'victory', 'finished',
] as const
export type Phase = typeof phases[number]

export type Stock = { fuel: number, ammo: number, water: number, stores: number }
export type Supply = keyof Stock
export const supplies = ['fuel', 'ammo', 'water', 'stores'] as const
export const emptyStock = (): Stock => ({ fuel: 0, ammo: 0, water: 0, stores: 0 })
export const unitKinds = ['infantry', 'armor', 'gun', 'recce', 'truck', 'recovery', 'engineer', 'hq', 'raider', 'sgsu', 'other'] as const
export type UnitKind = typeof unitKinds[number]
export type Unit = {
  id: string, side: Side, kind: UnitKind, hex: string, toe: number, maxToe: number,
  cpa: number, cp: number, cohesion: number, morale: number, stacking: number,
  motorized: boolean, fuelRate: number, stock: Stock, italian: boolean,
  reserve: 0 | 1 | 2, released: 0 | 1 | 2, freshRelease: boolean,
  offensiveAssaults: number, railUsed: boolean, work: 'construction' | 'training' | null,
  commandSaved?: number, commandBonus?: boolean, noRest?: boolean, rationLimited?: boolean, airPinned?: boolean, airLift?: 'landed' | 'dropped' | null,
  pinned: boolean, engaged: boolean, status: 'active' | 'eliminated' | 'captured' | 'withdrawn',
}
export type Depot = {
  id: string, side: Side, hex: string, kind: 'dump' | 'regular' | 'depot' | 'dummy',
  stock: Stock,
}

// Each independent rules module augments this interface with its own serializable state.
export interface Registers {}
export interface World {
  seed: number
  draws: number
  control: Record<string, Side>
}
export interface Game extends Moment {
  world?: World
  scenario: ScenarioId
  mode: Mode
  air: boolean
  logistics: boolean
  openingRoll: boolean
  phase: Phase
  initiative: Side | null
  first: Side | null
  phasing: Side | null
  repeat: boolean
  weather: Record<Section, Weather>
  storm: 'rain' | 'sand' | null
  railClosure: Moment | null
  pending: Segment[]
  confirmed: Side[]
  fought: Record<Side, boolean>
  bombarded: string[]
  rommel: 'present' | 'away' | 'off-map' | 'lost'
  german: boolean
  occupied: number
  units: Record<string, Unit>
  depots: Record<string, Depot>
  registers: Registers
  result: Verdict | null
}
