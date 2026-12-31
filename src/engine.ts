import { allMaps, catalog, finalStage, fixedInitiative, isCampaign, monthSlots, partialMonth, ratings, same, stormSections, weatherResult } from './calendar.ts'
import { eventSchema, optionsSchema, type Control, type Event, type Options } from './events.ts'
import { graph, route, segments } from './graph.ts'
import { other, type Actor, type Game, type Phase, type Side } from './model.ts'
import { entering, issue, leaving, registers } from './registry.ts'
import { actors, check } from './rules.ts'
import { patrolActor, rommelPenalty } from './rules/recon.ts'
import { endStage } from './units.ts'
import { exampleFacts, score } from './victory.ts'

export function createGame(options: Options = {}): Game {
  const config = optionsSchema.parse(options)
  const start = catalog[config.scenario].start
  const s: Game = {
    ...config, ...start, air: config.mode === 'air' || config.mode === 'full',
    logistics: config.mode === 'logistics' || config.mode === 'full',
    phase: 'setup', first: null, initiative: null, phasing: null, repeat: false,
    weather: allMaps('normal'), storm: null, pending: [], confirmed: [], railClosure: null,
    fought: { axis: false, cw: false }, bombarded: [], occupied: 0,
    german: start.turn >= 26, rommel: start.turn >= 26 ? 'present' : 'off-map',
    units: {}, depots: {}, registers: registers(), result: null,
  }
  entering(s)
  return s
}

export function initiativeRatings(s: Game) { return ratings(s, rommelPenalty(s)) }

export function completionRole(s: Game) {
  if (s.scenario === 'brevity' && s.phase === 'arrivals') return 'axis'
  // R-032. While the Commonwealth assigns naval support the Axis may plot
  // a strike. Both sides lock orders before the result is determined.
  if (s.world && (s.phase === 'fleetAssignment' || s.phase === 'fleetRepair')) return 'both'
  return graph[s.phase].role
}

function confirmations(s: Game): Control[] {
  return actors(s, completionRole(s)).map((actor): Control =>
    actor !== 'referee' && s.confirmed.includes(actor)
      ? { type: 'revise', actor, phase: s.phase }
      : { type: 'done', actor, phase: s.phase }
  ).sort((a, b) => Number(a.type === 'revise') - Number(b.type === 'revise'))
}

/**
 * Legal control shapes, with editable examples for dice and map facts.
 * The first example walks an empty table forward deterministically. A pack
 * may block completion until a mandatory order has been resolved.
 */
export function controls(s: Game): Control[] {
  switch (s.phase) {
    case 'finished': return []
    case 'railPlan': {
      const slots: Control[] = monthSlots(s).map(m => ({ type: 'railPlan', actor: 'cw', ...m }))
      if (partialMonth(s)) slots.push({ type: 'railOutside', actor: 'cw' })
      return slots
    }
    case 'rommel': return [{ type: 'rommel', actor: 'axis', dice: [1, 1] }]
    case 'initiative': return s.initiative ? confirmations(s) : [{ type: 'initiative', actor: 'referee', axis: 6, cw: 1 }]
    case 'declaration': return [s.initiative!, other(s.initiative!)].map(first => ({ type: 'declare', actor: s.initiative!, first }))
    case 'weather': return [{ type: 'weather', actor: s.initiative!, dice: [1, 1] }]
    case 'stormLocation': return [{ type: 'locate', actor: s.initiative!, die: 1 }]
    case 'organization': return s.pending.map(segment => ({ type: 'select', actor: 'referee', segment }))
    case 'movement': return [...confirmations(s), { type: 'react', actor: s.phasing! }]
    case 'release': return [false, true].map(repeat => ({ type: 'release', actor: s.phasing!, repeat }))
    case 'stageEnd': return [{
      type: 'endStage', actor: 'referee',
      ...(isCampaign(s) ? { heldCities: false, ...(s.turn >= 35 ? { axisTrace: true } : {}) } : {}),
    }]
    case 'victory': return [{ type: 'score', actor: 'referee', facts: exampleFacts(s.scenario) }]
    default: return confirmations(s)
  }
}

function assertControl(s: Game, e: Control) {
  const choices = controls(s)
  check(choices.some(c => c.type === e.type && c.actor === e.actor),
    'Cannot ' + e.type + ' as ' + e.actor + ' during ' + s.phase + ' (§' + graph[s.phase].rule + ')')
  switch (e.type) {
    case 'done':
    case 'revise':
      check(e.phase === s.phase, 'Expected confirmation for ' + s.phase + ', received ' + e.phase)
      return
    case 'select':
      check(s.pending.includes(e.segment), 'Organization segment already completed or unavailable')
      return
    case 'railPlan':
      check(choices.some(c => c.type === 'railPlan' && same(c, e)), '§54.34 Choose a stage of the current month')
      return
    case 'endStage':
      check(isCampaign(s) === (e.heldCities !== undefined), '§64.71 Confirm whether both cities were supplied and held throughout this stage')
      check((isCampaign(s) && s.turn >= 35) === (e.axisTrace !== undefined), '§64.72 Supply trace required only during a campaign from GT 35')
  }
}

function switchPhase(s: Game, next: Phase) {
  const from = s.phase
  s.phase = next
  s.confirmed = []
  if (next === 'initiative') s.initiative = fixedInitiative(s)
  if (next === 'organization' && (from === 'weather' || from === 'stormLocation')) s.pending = segments(s)
  if (next === 'reserve') {
    if (s.scenario === 'brevity') s.first = s.initiative = 'cw'
    s.phasing = s.phasing === null ? s.first : other(s.phasing)
    s.repeat = false
  }
  // A reaction suspends movement. It must not open a fresh movement segment.
  if (from !== 'reaction' || next !== 'movement') entering(s)
}

function checkCampaign(s: Game, e: Extract<Control, { type: 'endStage' }>) {
  if (!isCampaign(s)) return
  s.occupied = e.heldCities ? s.occupied + 1 : 0
  if (s.occupied === 3) s.result = { winner: 'axis', level: 'automatic', rule: '64.71' }
  else if (e.axisTrace === false) s.result = { winner: 'cw', level: 'automatic', rule: '64.72' }
}

function advanceClock(s: Game, next: Phase) {
  if (s.phase === 'stageEnd') {
    endStage(s)
    if (next === 'initiative' || next === 'declaration' || next === 'arrivals') s.stage = s.stage === 1 ? 2 : 3
  } else if (s.phase === 'turnEnd' && !finalStage(s)) {
    s.turn++
    s.stage = 1
    s.initiative = null
    s.occupied = 0
    if (s.rommel === 'away') s.rommel = 'present'
    if (next === 'railPlan') s.railClosure = null
  }
}

export function dispatchControl(s: Game, e: Control) {
  assertControl(s, e)
  if (e.type === 'revise') {
    s.confirmed = s.confirmed.filter(a => a !== e.actor)
    return
  }
  if (e.type === 'done' && completionRole(s) === 'both' && !s.confirmed.length) {
    s.confirmed.push(e.actor as Side)
    return
  }
  if (e.type === 'react') {
    switchPhase(s, route(s, 'react'))
    return
  }

  let via: Parameters<typeof route>[1] = 'next'
  switch (e.type) {
    case 'railPlan': s.railClosure = { turn: e.turn, stage: e.stage }; break
    case 'railOutside': s.railClosure = null; break
    case 'rommel': s.rommel = e.dice[0] + e.dice[1] === 12 ? 'away' : 'present'; break
    case 'initiative': {
      const bonus = initiativeRatings(s)
      const diff = (e.axis + bonus.axis) - (e.cw + bonus.cw)
      if (!diff) via = 'tie'
      else s.initiative = diff > 0 ? 'axis' : 'cw'
      break
    }
    case 'declare': s.first = e.first; break
    case 'weather': {
      const weather = weatherResult(s.turn, ...e.dice)
      s.storm = weather === 'rain' || weather === 'sand' ? weather : null
      s.weather = allMaps(weather === 'hot' ? 'hot' : 'normal')
      break
    }
    case 'locate':
      for (const map of stormSections(e.die)) s.weather[map] = s.storm!
      s.storm = null
      break
    case 'select': via = e.segment; break
    case 'release': if (e.repeat) via = 'repeat'; break
    case 'endStage':
      checkCampaign(s, e)
      if (s.result) via = 'win'
      break
    case 'score': s.result = score(s.scenario, e.facts); break
  }

  leaving(s)
  if (e.type === 'release') s.repeat = e.repeat
  if (e.type === 'select') s.pending = s.pending.filter(segment => segment !== e.segment)
  const next = route(s, via)
  advanceClock(s, next)
  switchPhase(s, next)
}

/** Validate before changing a private draft. Errors never mutate either input. */
export function transition(current: Game, input: unknown): Game {
  check(current.phase !== 'finished', 'The game is over')
  const e: Event = eventSchema.parse(input)
  const draft = structuredClone(current)
  if (e.type === 'order') issue(draft, e.name, e.actor, e.data)
  else dispatchControl(draft, e)
  return draft
}

/** Only disclose protocol state. Arbitrary packs can hold hidden orders and units. */
export function publicState(s: Game) {
  const { scenario, mode, turn, stage, phase, initiative, first, phasing, repeat, weather, confirmed, pending, railClosure, result } = s
  return structuredClone({ scenario, mode, turn, stage, phase, initiative, first, phasing, repeat, weather, confirmed, pending, railClosure, result })
}

export function waitingFor(s: Game): Actor[] {
  const scout = patrolActor(s)
  if (scout) return [scout]
  return [...new Set(controls(s).filter(c => c.type !== 'revise').map(c => c.actor))]
}
