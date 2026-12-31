/** Authoritative player protocol. The low-level resolution events are private. */
export {
  Match, createMatch, replay, orderCatalog, orderSchema, stateHash,
  type GameLog, type LogEntry, type PlayerPort, type Decision,
} from './match.ts'
export type { Action, Config, ResolvedConfig } from './gameplay.ts'
export { viewRegisters, type Observation, type ViewRegister } from './observation.ts'
export type { Game, Unit, Depot, Mode, Phase, Side, Stage, Moment, ScenarioId, Stock, World } from './model.ts'
export { modes, phases, scenarios, playableScenarios, sides, other } from './model.ts'
export { catalog, calendar, countStages } from './calendar.ts'
export { RuleError } from './rules.ts'
export { cell, cells, adjacent, neighbors, distance, edge, place, country, isLand } from './world/map.ts'
export type { Cell, Terrain, Edge } from './world/map.ts'
export type { Verdict } from './victory.ts'
export { playBots, scriptedBot, type Bot, type Bots } from './bots.ts'
export { botFactory, botNames, commanderBot, type BotName } from './strategy/index.ts'
export { statechart, dot } from './statechart.ts'
