import { calendar, catalog, finalStage, opening, same } from './calendar.ts'
import { organization, type Game, type Phase, type Segment } from './model.ts'
import { check, type Role } from './rules.ts'

export const groups = {
  start: 'Start of turn',
  strategy: 'Strategic air',
  convoy: 'Naval convoys',
  operations: 'Operations stage',
  organization: 'Organization',
  arrivals: 'Arrivals and fleet',
  tactical: 'Land support air',
  battle: 'Movement and combat',
  support: 'Transport and repair',
  end: 'Close of play',
} as const
type Group = keyof typeof groups
type Signal = 'next' | 'react' | 'repeat' | 'tie' | 'win' | Segment
type Guard = keyof typeof guards
export interface Route {
  to: Phase
  via: Signal
  when?: Guard
}
export interface Node {
  title: string
  group: Group
  role: Role
  rule: string
  instructions: string
  routes: Route[]
}

const guards = {
  'Brevity': (s: Game) => s.scenario === 'brevity',
  'Brevity second player': (s: Game) => s.scenario === 'brevity' && s.phasing === s.first,
  'plan rail': (s: Game) => s.logistics && (s.phase === 'setup' || calendar(s.turn + 1).week === 1),
  'Rommel on map': (s: Game) => (s.rommel === 'present' || s.rommel === 'away') && (s.stage === 1 || s.phase === 'turnEnd'),
  'already in operations': (s: Game) => s.stage !== 1,
  'air': (s: Game) => s.air,
  'Malta raids enabled': (s: Game) => s.scenario !== 'last-chance',
  'monthly abstract losses': (s: Game) => !s.air && !opening(s) && calendar(s.turn).week === 1,
  'logistics': (s: Game) => s.logistics,
  'localized storm': (s: Game) => s.storm !== null,
  'segments remain': (s: Game) => s.pending.length !== 0,
  'abstract air': (s: Game) => !s.air && !s.world, // World matches apply the weekly attack at scheduling (R-032).
  'after opening stage': (s: Game) => !opening(s),
  'rail available': (s: Game) => (s.phasing === 'cw' || (s.world && s.logistics)) && !same(s, s.railClosure),
  'no assault': (s: Game) => !s.fought[s.phasing!],
  'second player due': (s: Game) => s.phasing === s.first,
  'partial final turn': (s: Game) => finalStage(s) && s.stage !== 3,
  'strategic recovery': (s: Game) => s.air && s.stage === 3 && !(opening(s) && catalog[s.scenario].start.stage === 3),
  'third stage': (s: Game) => s.stage === 3,
  'Crusader': (s: Game) => s.scenario === 'crusader',
  'last turn': (s: Game) => finalStage(s),
}
const go = (to: Phase, when?: Guard, via: Signal = 'next'): Route => ({ to, via, ...(when ? { when } : {}) })
const node = (group: Group, title: string, role: Role, rule: string, instructions: string, ...routes: Route[]): Node =>
  ({ group, title, role, rule, instructions, routes })

const determine = [go('rommel', 'Rommel on map'), go('initiative')]
const week = [go('railPlan', 'plan rail'), ...determine]
const afterOrganization = [go('organization', 'segments remain'), go('convoyAttack', 'abstract air'), go('arrivals')]
const pass = [go('reserve', 'second player due'), go('stageEnd')]

/**
 * This is the executable graph and the source of the exported statechart.
 * For a given signal the first satisfied route wins. Defaults come last.
 * The turnEnd rail guard looks ahead to the incoming month.
 */
export const graph: Record<Phase, Node> = {
  setup: node('start', 'Scenario setup', 'both', '4, 59–64',
    'Check the deployed forces and starting stocks. Both sides confirm setup.', go('reserve','Brevity'), ...week),
  railPlan: node('start', 'Railway water run', 'cw', '54.34',
    'Choose the operations stage this month when the railroad will be occupied carrying water.', ...determine),
  rommel: node('start', 'Rommel availability', 'axis', '31',
    'Roll two dice. A total of 12 sends Rommel to Germany for this game-turn.', go('initiative')),
  initiative: node('start', 'Determine initiative', 'referee', '7, 31, 60–64',
    'Apply the scenario award or add each side’s die to its rating. Reroll ties.',
    go('initiative', undefined, 'tie'), go('declaration', 'already in operations'), go('airDesignation', 'air'),
    go('transportLoss', 'monthly abstract losses'), go('convoySchedule')),
  airDesignation: node('strategy', 'Designate aircraft', 'both', '33, 39, 43–44',
    'Divide aircraft between strategic missions and land support for the week.', go('maltaAllocation', 'Malta raids enabled'), go('strategicAssignment')),
  maltaAllocation: node('strategy', 'Malta availability', 'axis', '44.2, 44.4',
    'Choose an available Axis commitment level and account for its use.', go('strategicAssignment')),
  strategicAssignment: node('strategy', 'Strategic assignments', 'both', '33, 41, 44',
    'Allocate strategic forces to Malta, convoy cover, naval reconnaissance and bombing reserve.', go('maltaRaid', 'Malta raids enabled'), go('convoySchedule')),
  maltaRaid: node('strategy', 'Raid on Malta', 'both', '44',
    'Resolve attacks on air facilities, including suppression and anti-aircraft fire.', go('convoySchedule')),
  transportLoss: node('convoy', 'Monthly vehicle losses', 'both', '32.57, 58.42',
    'Apply the preceding month’s abstract air losses to motorization points or trucks.', go('convoySchedule')),
  convoySchedule: node('convoy', 'Schedule convoys', 'both', '20.63, 32.4, 47.6, 56',
    'Plan cargo, routes and arrival stages. Schedule future supplies and replacement points.',
    go('convoyRecon', 'air'), go('stores', 'logistics'), go('tacticalPlan')),
  convoyRecon: node('convoy', 'Convoy reconnaissance', 'cw', '41.6, 42.5',
    'Resolve reconnaissance and release only the information earned for each lane.', go('convoyLanes')),
  convoyLanes: node('convoy', 'Assign convoy lanes', 'both', '33, 41.6, 48',
    'Commit patrols, flak suppression and bombers to their lanes.', go('convoyBattle')),
  convoyBattle: node('convoy', 'Convoy attacks', 'both', '41.6, 47.6, 56',
    'Resolve air combat, suppression, flak and bombing. Preserve the surviving cargo’s arrival dates.', go('stores', 'logistics'), go('declaration')),
  tacticalPlan: node('convoy', 'Plan coastal shipping', 'both', '5.2 II.B, 32.3',
    'Plan short-haul transport between African ports.', go('declaration')),
  stores: node('convoy', 'Weekly stores', 'both', '48 IV, 49.3, 51–52',
    'Debit spillage and evaporation, feed prisoners first, then issue stores to troops.', go('declaration')),
  declaration: node('operations', 'Declare play order', 'initiative', '7.11–16',
    'Choose who moves first in this stage. The initiative holder may choose either side.', go('weather')),
  weather: node('operations', 'Determine weather', 'initiative', '29.1, 29.6',
    'Read the two dice in order against the current season. Hot weather affects all five map sections.', go('stormLocation', 'localized storm'), go('organization')),
  stormLocation: node('operations', 'Locate the storm', 'initiative', '29.7',
    'Roll one die to find the affected map sections. Other sections stay clear.', go('organization')),
  organization: node('organization', 'Choose a segment', 'referee', '5.2 III.C, 33 IV.C, 48 V.C',
    'Complete all applicable segments in any order. Construction and training each pair completion with new work.',
    ...organization.map(segment => go(segment, undefined, segment))),
  water: node('organization', 'Water distribution', 'both', '52',
    'Draw and distribute water, accounting for heat, vehicles, prisoners and Italian rations.', ...afterOrganization),
  reorganization: node('organization', 'Reorganize formations', 'both', '19–20',
    'Change assignments and attachments, allocate trucks and apply replacements.', ...afterOrganization),
  attrition: node('organization', 'Assess attrition', 'both', '51–52',
    'Apply shortages from stores and water as they stand when this segment runs.', ...afterOrganization),
  constructionComplete: node('organization', 'Finish construction', 'both', '23–26',
    'Resolve completed work before committing the next crews.', go('construction')),
  construction: node('organization', 'Start or continue work', 'both', '23–26, 29',
    'Check weather and supplies, then commit crews to construction or demolition.', ...afterOrganization),
  trainingComplete: node('organization', 'Finish training', 'both', '17.3, 20.4',
    'Apply completed training and any resulting morale changes.', go('training')),
  training: node('organization', 'Start or continue training', 'both', '17.3, 20.4',
    'Commit eligible units and replacements to training.', ...afterOrganization),
  distribution: node('organization', 'Redistribute supplies', 'both', '32, 47, 48, 53–54',
    'Transfer supplies among eligible units, vehicles and dumps within capacity.', ...afterOrganization),
  shipping: node('organization', 'Tactical shipping', 'both', '33, 48, 55–56',
    'Arrange coastal transport and execute eligible port transfers. Move Axis coastal ships in the truck phase.', ...afterOrganization),
  convoyAttack: node('arrivals', 'Abstract convoy attack', 'cw', '32.63–65, 58.1',
    'Check each arriving Axis convoy once. Apply the result by cargo type.', go('arrivals')),
  arrivals: node('arrivals', 'Convoy arrivals', 'both', '20, 32, 48, 56.28',
    'Unload surviving cargo and enter scheduled reinforcements and replacements where permitted.',
    go('reserve','Brevity'), go('fleetAssignment')),
  fleetAssignment: node('arrivals', 'Assign the fleet', 'cw', '30, 32.73',
    'Place Commonwealth ships for support. Plot any eligible abstract Axis attack in secret.', go('fleetRepair')),
  fleetRepair: node('arrivals', 'Fleet repairs', 'cw', '30, 32.7, 58.2',
    'Resolve any pending abstract attack and conduct eligible ship repairs.', go('airAssignment', 'air'), go('reserve')),
  airAssignment: node('tactical', 'Assign missions', 'both', '37, 39–44',
    'Commit fueled land-support aircraft to their missions.', go('airDeployment')),
  airDeployment: node('tactical', 'Deploy missions', 'both', '39, 40.3',
    'Place missions, then reveal scrambles together. Check interception and abort options.', go('airCombat')),
  airCombat: node('tactical', 'Air-to-air combat', 'both', '40, 45',
    'Resolve opposed missions, scrambles and interceptions before ground fire.', go('suppression')),
  suppression: node('tactical', 'Flak suppression', 'both', '46.23',
    'Resolve surviving suppression missions before eligible batteries fire.', go('flak')),
  flak: node('tactical', 'Anti-aircraft fire', 'both', '46',
    'Resolve remaining flak against aircraft in defended hexes.', go('airMission')),
  airMission: node('tactical', 'Complete missions', 'both', '39–44',
    'Complete or abort surviving missions. Record bombardment targets, pinning and transport.', go('airReturn')),
  airReturn: node('tactical', 'Return to base', 'both', '37, 42',
    'Land survivors at their bases or legal alternate destinations. Account for transfers.', go('airMaintenance', 'after opening stage'), go('reserve')),
  airMaintenance: node('tactical', 'Tactical maintenance', 'both', '38, 59.36',
    'Refit, refuel and rearm eligible land-support aircraft.', go('reserve')),
  reserve: node('battle', 'Designate reserves', 'active', '18.1',
    'Mark Reserve I units now. No further designations during movement and combat.', go('movement')),
  movement: node('battle', 'Movement', 'active', '6, 8–10, 18',
    'Move eligible units. Pause for enemy reactions before moving on. Combat waits until movement ends.',
    go('reaction', undefined, 'react'), go('breakdown')),
  reaction: node('battle', 'Reaction window', 'opponent', '8.5, 37.3',
    'React to the triggering move or decline. Resolve any emergency transfers before the next enemy move.', go('movement')),
  breakdown: node('battle', 'Check breakdowns', 'both', '21',
    'Check new breakdown exposures on both sides, including reaction moves.', go('position')),
  position: node('battle', 'Determine positions', 'both', '11.2',
    'Choose front and back positions for guns and armor.', go('barragePlan')),
  barragePlan: node('battle', 'Plot barrages', 'both', '12',
    'Both sides commit their fire plans before any barrage resolves.', go('barrage')),
  barrage: node('battle', 'Resolve barrages', 'both', '12',
    'Resolve all committed fire before applying simultaneous results.', go('retreat')),
  retreat: node('battle', 'Retreat before assault', 'opponent', '13',
    'Withdraw eligible non-phasing units and charge movement and breakdown costs.', go('forcePlan')),
  forcePlan: node('battle', 'Assign assault forces', 'both', '14–15',
    'Commit anti-armor and assault forces in secret. The phasing side identifies probes and withheld strength.', go('antiArmor')),
  antiArmor: node('battle', 'Anti-armor fire', 'both', '14',
    'Resolve both sides’ fire simultaneously. Assign losses and mark destroyed vehicles.', go('assault')),
  assault: node('battle', 'Close assault', 'active', '15',
    'Choose the order of assaults. Resolve each hex and reveal its probe status before the next.', go('release')),
  release: node('battle', 'Release reserves', 'active', '8.2, 18.2',
    'Release eligible reserves, then repeat the entire movement and combat sequence or finish it.',
    go('movement', undefined, 'repeat'), go('reserve', 'Brevity second player'), go('stageEnd','Brevity'), go('trucks')),
  trucks: node('support', 'Truck convoys', 'active', '28, 30.52, 53–56',
    'Move unattached transport, prisoners and guards. Handle coastal moves and activate rolling stock.', go('rail', 'rail available'), go('towing')),
  rail: node('support', 'Rail transport', 'active', '8.7, 54.3, 54.4',
    'Use each available direction within railway capacity.', go('towing')),
  towing: node('support', 'Tow vehicles', 'active', '21.6, 22',
    'Tow eligible vehicles. Keep them separate from this phase’s repair pool.', go('repair')),
  repair: node('support', 'Vehicle maintenance', 'active', '22',
    'Attempt repairs on vehicles that were not towed in this phase.', go('patrol', 'no assault'), ...pass),
  patrol: node('support', 'Patrol reconnaissance', 'active', '16',
    'Send eligible patrols to unbombarded targets and disclose only the information earned.', ...pass),
  stageEnd: node('end', 'End operations stage', 'referee', '5, 6.24, 33, 48, 64.7',
    'Check campaign supply and occupation, apply rest and clear stage-only markers.',
    go('finished', undefined, 'win'), go('victory', 'partial final turn'), go('arrivals','Brevity'), go('strategicReturn', 'strategic recovery'),
    go('turnEnd', 'third stage'), go('initiative', 'Crusader'), go('declaration')),
  strategicReturn: node('end', 'Strategic return', 'both', '33 VII, 48 VIII',
    'Recover surviving strategic aircraft from their weekly missions.', go('strategicMaintenance')),
  strategicMaintenance: node('end', 'Strategic maintenance', 'both', '38, 48 VIII',
    'Attempt to ready aircraft assigned to the strategic air stage.', go('turnEnd')),
  turnEnd: node('end', 'End game-turn', 'referee', '5, 33, 48',
    'Close the week. On the last game-turn, proceed to scenario scoring.', go('victory', 'last turn'), ...week),
  victory: node('end', 'Adjudicate victory', 'referee', '60.8, 61.8, 62.8, 63.9, 64.7',
    'Derive occupation, supply routes and losses from the final position and score this scenario.', go('finished')),
  finished: node('end', 'Game over', 'referee', '60–64',
    'Final result recorded. This state accepts no further events.'),
}

export function route(s: Game, via: Signal = 'next'): Phase {
  const edge = graph[s.phase].routes.find(e => e.via === via && (!e.when || guards[e.when](s)))
  check(edge, 'No transition from ' + s.phase + ' on ' + via)
  return edge.to
}

export function segments(s: Game): Segment[] {
  if (s.logistics) return [...organization]
  const result: Segment[] = ['reorganization', 'constructionComplete', 'trainingComplete']
  if (s.air) result.push('distribution', 'shipping')
  return result
}
