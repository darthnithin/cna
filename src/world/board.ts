// Live land board. Geography is immutable, but every order can change
// occupiers, organizations, supplies or engineering work on the same draft.
import { other, type Game, type Side, type Unit } from '../model.ts'
import { check } from '../rules.ts'
import { replacementStack } from '../rules/breakdown.ts'
import { airSite, railAt, roadAt } from '../rules/engineering.ts'
import { effectiveLevel, stacking } from '../rules/forces.ts'
import { routePrice, type Step } from '../rules/movement.ts'
import { freeSupply } from '../rules/recon.ts'
import { unlimitedBase } from '../rules/supply.ts'
import { counterBlocks, weaponBlock } from '../setup/oa.ts'
import { gunLots } from '../auxiliary.ts'
import { adjacent, cell, cells, edge, isLand, neighbors, type Edge } from './map.ts'

declare module '../model.ts' {
  interface World {
    /** §54.41 remembers the last combat unit, even after a convoy passes. */
    railControl?: Record<string, Side>
  }
}

export type RouteStep = Pick<Step, 'to' | 'terrain' | 'via' | 'edge'>
export type Zone = { hex: string, battalions: number }

function crossing(e: Edge, to: string): Step['edge'] {
  if (e.features.includes('escarpment')) return e.up === to ? 'upEscarpment' : 'downEscarpment'
  if (e.features.includes('slope')) return e.up === to ? 'upSlope' : 'downSlope'
  if (e.features.includes('ridge')) return 'ridge'
  if (e.features.includes('major-river')) return 'majorRiver'
  if (e.features.includes('minor-river')) return 'minorRiver'
  if (e.features.includes('wadi')) return 'wadi'
  return 'none'
}

/** All connected ground routes, in normal preference order. The movement
 * calculator separately applies the unit profile, weather, mines and CP. */
export function routeSteps(s: Game, from: string, to: string): RouteStep[] {
  if (s.scenario === 'brevity' && (from[0] !== 'C' || to[0] !== 'C')) return []
  const origin = cells.get(from), destination = cells.get(to)
  if (!origin || !destination || origin.sheet === 'M' || origin.terrain === 'sea' ||
    destination.terrain === 'sea' || !adjacent(from, to)) return []
  const e = edge(from, to), f = e.features
  if (f.includes('lake') || f.includes('sea')) return []
  const terrain = destination.terrain
  const side = crossing(e, to)
  const result: RouteStep[] = []
  const add = (via: Step['via']) => result.push({ to, terrain, via, edge: side })
  let track = f.includes('track')
  // §24.52. A built and an unbuilt line can meet. An unfinished spur
  // never downgrades the printed main road through the same junction.
  if (f.includes('road') || f.includes('unfinished-road')) {
    const a = roadAt(s, from), b = roadAt(s, to)
    if (a !== 'destroyed' && b !== 'destroyed' &&
      (f.includes('road') || (a === 'built' && b === 'built'))) add('road')
    else track = true
  }
  const open = terrain !== 'swamp' && !f.includes('coast')
  if (track && terrain !== 'swamp') add('track')
  // §8.71. The Soluch–Benghazi–Barce railway is decorative.
  if (origin.sheet !== 'A' && origin.sheet !== 'B' && (f.includes('railroad') || f.includes('unfinished-railroad'))) {
    const a = railAt(s, from), b = railAt(s, to)
    if (a !== 'destroyed' && b !== 'destroyed' &&
      a !== 'unfinished' && b !== 'unfinished' &&
      (f.includes('railroad') || (a === 'built' && b === 'built'))) add('railroad')
  }
  if (open) add('open')
  return result
}

export function tryRouteStep(s: Game, from: string, to: string, via?: string): RouteStep | null {
  const routes = routeSteps(s, from, to)
  return (via === undefined ? routes[0] : routes.find(step => step.via === via)) ?? null
}

export function routeStep(s: Game, from: string, to: string, via?: string): RouteStep {
  const step = tryRouteStep(s, from, to, via)
  check(step, '§§8.13, 8.33 No connected ' + (via ?? 'land') + ' route from ' + from + ' to ' + to)
  return step
}

function present(s: Game, u: Unit): boolean {
  return u.status === 'active' && u.kind !== 'raider' && u.id !== s.registers.recon.escort?.sas
}

function fightingCounter(s: Game, u: Unit): boolean {
  if (s.registers.forces.guns[u.id]?.quantity > 0) return true // §§19.8–19.9
  if (u.toe <= 0) return false
  if (u.kind === 'hq') return counterBlocks(s, u).some(b =>
    b.type === 'artillery' || b.type === 'anti-tank' || b.type === 'anti-air') // §3.34
  return u.kind === 'infantry' || u.kind === 'armor' || u.kind === 'gun' || u.kind === 'recce'
}

function commandsTroops(s: Game, u: Unit): boolean {
  const links = s.registers.forces.attached
  for (const key in links) {
    const c = s.units[key]
    if (!c || c.hex !== u.hex || c.side !== u.side || !present(s, c) || !fightingCounter(s, c)) continue
    for (let parent = links[key]; parent; parent = links[parent]) {
      if (parent === u.id) return true
      const p = s.units[parent]
      if (!p || p.hex !== u.hex || p.side !== u.side || !present(s, p)) break
    }
  }
  return false
}

/** §§3.23, 3.31, R-164. Assigned units elsewhere do not make an HQ a fighter. */
export function isCombat(s: Game, u: Unit): boolean {
  return present(s, u) && (fightingCounter(s, u) || (u.kind === 'hq' && commandsTroops(s, u)))
}

export function occupied(s: Game, at: string, side?: Side): Unit[] {
  return Object.values(s.units).filter(u => u.hex === at && (!side || u.side === side) && present(s, u))
}

/** Ordinary terrain limit. §9.33 road space is a separate moving limit. */
export function stackLimit(at: string): number {
  const terrain = cell(at).terrain
  return terrain === 'city' ? 8 : terrain === 'mountain' ? 3 : terrain === 'sea' ? 0 : 6
}

/** The caller may include incoming units still located in the previous hex.
 * Pass null for counters alone, without §9.4 replacement lots (e.g. ZOC). */
export function stackLoad(s: Game, at: string, occupants: Unit[], side: Side | null = occupants[0]?.side ?? null):
  { points: number, companies: number } {
  const city = cells.get(at)?.terrain === 'city'
  const field = airSite(s, at)
  const freeFlak = field?.kind === 'airfield' ? 3 : field ? 1 : 0
  const aa: number[] = []
  let points = side ? replacementStack(s, side, at) : 0, companies = 0, aaCompanies = 0
  for (const u of occupants) {
    if (!present(s, u) || u.kind === 'truck' || u.kind === 'sgsu' || u.kind === 'recovery') continue
    const f = s.registers.forces
    const profile = f.profiles[u.id], marker = s.registers.movement.profiles[u.id]
    if (profile?.garrison === at || marker?.garrison === at || s.units[f.attached[u.id]]?.status === 'active') continue
    if (u.kind === 'gun' && !u.motorized && !u.cpa) continue // §9.16c, unmounted 0+
    // A gun-armed HQ can fight even when it has no attached combat units.
    // The extra guns themselves occupy no additional space (§19.87).
    if (u.kind === 'hq' && !commandsTroops(s, u)) continue
    const sp = stacking(s, u.hex === at ? u : { ...u, hex: at })
    const company = !sp && u.kind !== 'hq' && effectiveLevel(s, u) === 'company'
    if (u.kind === 'gun' && (marker?.flak || profile?.specialty === 'antiAir' ||
      s.registers.combat.profiles[u.id]?.flak)) {
      if (city) continue
      if (company) aaCompanies++
      else if (sp) aa.push(sp)
      continue
    }
    points += sp
    if (company) companies++
  }
  // If the company cap would be exceeded, use enough slots for batteries
  // to satisfy it. The remaining slots release the greatest possible SP.
  const needed = Math.min(freeFlak, aaCompanies, Math.max(0, companies + aaCompanies - 5))
  aa.sort((a, b) => b - a)
  for (let i = freeFlak - needed; i < aa.length; i++) points += aa[i]
  companies += Math.max(0, aaCompanies - Math.max(needed, freeFlak - aa.length))
  return { points, companies }
}

export function stackValue(s: Game, at: string, side: Side): number {
  return stackLoad(s, at, occupied(s, at, side), side).points
}

function localAmmo(s: Game, at: string, side: Side, here: Unit[]): boolean {
  if (s.scenario === 'brevity') return true
  if (unlimitedBase(s, side, at)) return true
  if (here.some(u => {
    if (u.kind !== 'truck') return u.stock.ammo > 0
    const t = s.registers.transport.trucks[u.id]
    return t?.host && t.duty === 'cargo' && t.cargo.ammo > 0
  })) return true
  return Object.values(s.depots).some(d => d.side === side && d.hex === at && d.kind !== 'dummy' && d.stock.ammo > 0)
}

/** §50.12, R-191. An empty unit can still use ammunition in its hex. */
export function hexHasAmmo(s: Game, at: string, side: Side): boolean {
  return localAmmo(s, at, side, occupied(s, at, side))
}

function owner(s: Game, at: string, here: Unit[], rail: boolean): Side | undefined {
  if (rail && !railHex(at)) return undefined
  const current = rail ? here.find(u => isCombat(s, u)) : here[0]
  return current?.side ?? (rail ? s.world?.railControl?.[at] : s.world?.control[at])
}

/** §§30.56, 54.41. Last occupation is distinct from projecting a ZOC. */
export function controlled(s: Game, at: string, by: Side): boolean {
  return owner(s, at, occupied(s, at), false) === by
}

export function railControlled(s: Game, at: string, by: Side): boolean {
  return owner(s, at, occupied(s, at), true) === by
}

// Only the printed network is cached. Damage, completion and control remain
// live properties of the game. An unbuilt rail hex can change hands too.
const railCells = new Map<string, boolean>()
function railHex(at: string): boolean {
  if (!isLand(at) || !/^[CDE]/.test(at)) return false
  const known = railCells.get(at)
  if (known !== undefined) return known
  const onLine = neighbors(at).some(to => {
    const f = edge(at, to).features
    return f.includes('railroad') || f.includes('unfinished-railroad')
  })
  railCells.set(at, onLine)
  return onLine
}

/** Movement also calls this for each intermediate hex of a march. */
export function recordOccupation(s: Game, at: string, side: Side, combat: boolean): void {
  if (!s.world || !isLand(at) || at[0] === 'M') return
  s.world.control[at] = side
  if (combat && railHex(at)) (s.world.railControl ??= {})[at] = side
}

export function updateControl(s: Game): void {
  if (!s.world) return
  for (const u of Object.values(s.units)) {
    if (!present(s, u) || !isLand(u.hex)) continue
    // Attached combat counters are stored individually, so a separate HQ
    // pass would add nothing to rail ownership.
    recordOccupation(s, u.hex, u.side, railHex(u.hex) && fightingCounter(s, u))
  }
}

/** E-001, §§10.15, 12.16, 15.17. Count weapon points before converting
 * to actual strength. The anti-tank blocks always count as forward. */
function defense(s: Game, u: Unit): { ordinary: number, secondary: number } {
  if (s.registers.prisoners.guards[u.id]) return { ordinary: u.toe, secondary: 0 }
  let ordinary = 0, secondary = 0
  const back = s.registers.combat.positions[u.id] === 'back'
  function add(points: number, rating: number, auxiliary: boolean, antiTank: boolean) {
    if (back && !antiTank) return
    if (auxiliary) secondary += points * rating
    else ordinary += points * rating
  }
  if (s.registers.oa?.[u.id]) {
    const blocks = counterBlocks(s, u)
    const guns = s.registers.forces.guns[u.id]
    if (guns?.quantity) for (const {model,points} of gunLots(guns)) blocks.push(weaponBlock(s, u, model, points))
    for (const b of blocks) {
      if (u.kind === 'hq' && b.type === 'tank') continue // §3.35
      add(b.points, b.defense, b.parenthesized, b.type === 'anti-tank')
    }
  } else {
    const p = s.registers.combat.profiles[u.id]
    if (p) add(u.toe, p.defense, p.parenthesized, s.registers.forces.profiles[u.id]?.specialty === 'antiTank')
  }
  return { ordinary, secondary }
}

type Projector = (to: string) => Zone | null
const noZone: Projector = () => null

/** Build the potential source once, then test actual routes in each direction.
 * Local attachment links prevent absent or disorganized subordinates from
 * qualifying their HQ. No change is made to the recorded organization. */
function projector(s: Game, hex: string, side: Side, here: Unit[]): Projector {
  if (!here.length) return noZone
  const armed = !s.logistics || localAmmo(s, hex, side, here)
  const ready = here.filter(u => u.cohesion > -26 && (armed || freeSupply(s, u)))
  const ids = new Set(ready.map(u => u.id))
  const attached: Record<string, string> = {}
  for (const u of ready) {
    const parent = s.registers.forces.attached[u.id]
    if (ids.has(parent)) attached[u.id] = parent
  }
  const view = { ...s, registers: { ...s.registers, forces: { ...s.registers.forces, attached } } }
  const fighters = ready.filter(u => isCombat(view, u))
  if (!fighters.length || stackLoad(view, hex, fighters, null).points <= 1) return noZone
  const strengths = new Map(fighters.map(u => [u, defense(s, u)]))
  function enough(group: Unit[]) {
    let raw = 0, secondary = 0
    for (const u of group) {
      const d = strengths.get(u)!
      raw += d.ordinary
      secondary += d.secondary
    }
    return (raw || secondary) >= 10
  }
  // R-004. A formation must be able to use one route as a whole. An
  // independent battalion in its hex may use a different route.
  const formations = new Map<string, { members: Unit[], fighters: Unit[] }>()
  for (const u of ready) {
    let id = s.registers.transport.trucks[u.id]?.host ?? u.id
    while (attached[id]) id = attached[id]
    let group = formations.get(id)
    if (!group) formations.set(id, group = { members: [], fighters: [] })
    group.members.push(u)
    if (strengths.has(u)) group.fighters.push(u)
  }
  const groups = [...formations.values()].filter(g => g.fighters.length)
  const full = enough(fighters)
  if (!full && groups.length === 1) return noZone
  // §10.34 counts the individual battalions in the source hex, not the
  // formation's compressed stacking value or just those able to cross.
  const battalions = here.filter(u => u.kind !== 'hq' && u.kind !== 'gun' && fightingCounter(s, u) &&
    u.stacking >= 1 && effectiveLevel(view, u) !== 'company').length
  return to => {
    const routes = routeSteps(s, hex, to)
    if (!routes.length || ['majorRiver', 'upEscarpment', 'downEscarpment'].includes(routes[0].edge)) return null
    const able = groups.filter(g => routes.some(step =>
      g.members.every(u => routePrice(s, u, hex, step) !== null)))
    if (able.length === groups.length) return full ? { hex, battalions } : null
    const part = able.flatMap(g => g.fighters)
    return enough(part) && stackLoad(view, hex, part, null).points > 1 ? { hex, battalions } : null
  }
}

/** Query-local index. Rebuild after each mutation, including a reaction,
 * loss, attachment change or supply draw. Nothing is stored on the game. */
export function boardIndex(s: Game) {
  const byHex = new Map<string, Unit[]>()
  for (const u of Object.values(s.units)) {
    if (!present(s, u)) continue
    const occupants = byHex.get(u.hex)
    if (occupants) occupants.push(u)
    else byHex.set(u.hex, [u])
  }
  const here = (at: string, side?: Side) => (byHex.get(at) ?? []).filter(u => !side || u.side === side)
  const sources = { axis: new Map<string, Projector>(), cw: new Map<string, Projector>() }
  const cache = { axis: new Map<string, Zone[]>(), cw: new Map<string, Zone[]>() }
  function zones(at: string, by: Side): Zone[] {
    const known = cache[by].get(at)
    if (known) return known
    const result: Zone[] = []
    for (const from of neighbors(at)) {
      if (!byHex.has(from)) continue
      let source = sources[by].get(from)
      if (!source) {
        source = projector(s, from, by, here(from, by))
        sources[by].set(from, source)
      }
      const zone = source(at)
      if (zone) result.push(zone)
    }
    cache[by].set(at, result)
    return result
  }
  return {
    occupied: here,
    zocs: zones,
    controlled: (at: string, by: Side) => owner(s, at, here(at), false) === by,
    railControlled: (at: string, by: Side) => owner(s, at, here(at), true) === by,
    stackValue: (at: string, side: Side) => stackLoad(s, at, here(at, side), side).points,
    hostileZone: (at: string, side: Side) =>
      !!zones(at, other(side)).length && !here(at, side).some(u => isCombat(s, u)),
  }
}

/** §§10.26–27. Combat and contact need the raw projections, even when
 * friendly troops cancel their effect on movement and supply. */
export function zocs(s: Game, at: string, by: Side): Zone[] {
  return boardIndex(s).zocs(at, by)
}

export function hostileZone(s: Game, at: string, side: Side): boolean {
  return boardIndex(s).hostileZone(at, side)
}
