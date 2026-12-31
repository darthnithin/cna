/** Operation Brevity is a separate training sheet. It supplies the initial
 * force and the exceptions to step G. Movement and combat are the same
 * commander orders and adjudicators used by the printed scenarios. */
import { z } from 'zod'
import sheet from '../../data/scenarios/operation-brevity.json' with { type: 'json' }
import { sides, type Game, type Side } from '../model.ts'
import { check, hex, id, RuleError } from '../rules.ts'
import { addCounter } from '../setup/oa.ts'
import { occupied, stackLimit, stackLoad } from '../world/board.ts'
import { cell, cells, isLand } from '../world/map.ts'
import { play, type PlayPack } from './types.ts'

const pendingAxis = sheet.sides.axis.deployments.slice(1)
const i62 = pendingAxis.find(row => row.placement.stacked_with)!.units[0].unit
const free = pendingAxis.flatMap(row => row.units.map(p => p.unit)).filter(key => key !== i62)
const allied = sheet.sides.cw.deployments.find(row => row.placement.hexes.length > 1)!
const arrivals = sheet.sides.axis.arrivals[0]
const must = sheet.sides.axis.must_occupy
const bounds = pendingAxis[0].placement.bounds!
const line = arrivals.placement.bounds
const arrivalSites = [...cells.values()].filter(c => c.sheet === line.sheet && c.column === line.min_col &&
  c.row >= line.min_row && isLand(c.id)).map(c => c.id).sort()

export function startBrevity(s: Game) {
  s.rommel = 'off-map'
  for (const at of sheet.victory.control.hexes) s.world!.control[at] = 'axis'
  for (const side of sides) for (const row of sheet.sides[side].deployments) {
    const fixed = row.placement.hexes
    if (fixed?.length === 1) for (const u of row.units) addCounter(s, u.unit, fixed[0])
  }
}

export function brevityPlacements(s: Game, side: Side) {
  if (s.scenario !== 'brevity') return []
  const units = s.phase === 'setup' ? side === 'axis' ? [...free, i62] : allied.units.map(u => u.unit)
    : s.phase === 'arrivals' && side === 'axis' ? arrivals.units : []
  return units.filter(key => !s.units[key])
}

function openPosts(s: Game) {
  return must.filter(at => !occupied(s, at, 'axis').length)
}

function place(s: Game, side: Side, unit: string, at: string) {
  const reinforcement = s.phase === 'arrivals'
  check(brevityPlacements(s, side).includes(unit), 'Brevity requires an unplaced unit of this side')
  check(isLand(at) && cell(at).sheet === 'C', 'Brevity uses map C only')
  const { row, column } = cell(at)
  const stack = occupied(s, at)
  check(stack.every(u => u.side === side), 'Brevity cannot deploy into an enemy stack')
  if (reinforcement) {
    check(row >= line.min_row && column === line.min_col, 'Brevity arrivals use column 14 from Gabr Saleh north')
  } else if (side === 'cw') {
    check(allied.placement.hexes.includes(at), 'Place the Australian anti-tank regiment with an Allied group')
  } else {
    check(row >= bounds.min_row && column <= bounds.max_col, 'Outside the Brevity Axis deployment area')
    if (unit === i62) check(stack.length, 'I/62 must share a hex with another Axis counter')
    const posts = openPosts(s).filter(h => h !== at)
    const remaining = free.filter(key => key !== unit && !s.units[key])
    check(remaining.length >= posts.length, 'Brevity requires a garrison at ' + posts.join(', '))
  }
  const u = addCounter(s, unit, at, reinforcement ? { cohesion: arrivals.cohesion, veteran: true } : {})
  const load = stackLoad(s, at, [...stack, u], side)
  check(load.points <= stackLimit(at) && (load.companies <= 5 || cell(at).terrain === 'city'),
    '§9 Brevity stack full at ' + at)
}

// Passing keeps prior choices. Fill the required posts before placing any
// optional stacks. I/62 follows an existing stack, never an empty objective.
export function finishBrevityPlacement(s: Game, side: Side) {
  for (const unit of brevityPlacements(s, side)) {
    const origins = s.phase === 'arrivals' ? arrivalSites
      : side === 'cw' ? allied.placement.hexes
      : unit === i62 ? [...must, 'C4321']
      : [...openPosts(s), 'C3821','C3920','C4120','C3819','C3918','C3818','C4019','C3720']
    let chosen = false
    for (const at of origins) {
      try {
        place(structuredClone(s), side, unit, at)
      } catch (e) {
        if (e instanceof RuleError) continue
        throw e
      }
      place(s, side, unit, at)
      chosen = true
      break
    }
    check(chosen, 'No legal default placement for ' + unit)
  }
  if (s.phase === 'setup' && side === 'axis') check(!openPosts(s).length, 'Brevity garrisons missing')
}

export const brevity: PlayPack = {
  plays: [play('brevity.place', ['setup','arrivals'], 'both', 'Brevity', z.strictObject({ unit: id, at: hex }),
    (s, side, d) => place(s, side, d.unit, d.at), (s, side) => brevityPlacements(s, side).length > 0)],
}
