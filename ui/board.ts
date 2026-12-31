import { cells, distance, type Terrain } from '../src/world/map.ts'
import places from '../data/map/places.json' with { type: 'json' }
import { center } from './geo.ts'
import type { MiniatureKind, Nation } from './miniatures.ts'
import type { AirGroup, Frame, ReelAction, ReelDepot, ReelUnit, Side, UnitKind, Vessel } from './reel.ts'
import type { Change } from './archive.ts'

export const terrainName: Record<Terrain, string> = {
  clear: 'Open ground', gravel: 'Gravel', marsh: 'Salt marsh', vegetation: 'Vegetation', rough: 'Rough ground',
  mountain: 'Mountain', delta: 'Delta', city: 'Major city', desert: 'Desert', swamp: 'Swamp', sea: 'Sea',
}
const names = new Map(places.places.map(p => [p.id, p.name]))
names.set('alexandria-west', 'Alexandria')
names.set('alexandria-east', 'Alexandria')
names.set('halfaya-pass', 'Halfaya Pass')
export const human = (id: string) => id.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_:]+/g, ' ')
  .replace(/\b[a-z]/g, c => c.toUpperCase()).replace(/\s(El|Es|Ed)\s/g, m => m.toLowerCase())
export function placeName(hex: string) {
  const id = cells.get(hex)?.placeId
  return id ? names.get(id) ?? human(id) : ''
}
export const locationName = (hex: string) => placeName(hex) || hex
export const onBoard = (id?: string | null): id is string => !!id && cells.has(id)
/** The engine also tracks control of off-board areas such as Tunis. */
export const controlledHexes = (ownership:Frame['control']) =>
  Object.entries(ownership).filter(([id])=>onBoard(id))
export const lenses = { all: 'All forces', ground: 'Ground', supply: 'Supply', air: 'Air', fleet: 'Fleet' }
export type Lens = keyof typeof lenses
export const layers = { labels: 'Place names', grid: 'Hex grid', routes: 'Roads & rail', control: 'Control', trails: 'Order paths', weather:'Weather effects' }
export type Layer = keyof typeof layers
export const layerDefault = { labels: true, grid: true, routes: true, control: false, trails: true, weather:true }
export interface Point { x: number, z: number }
export interface Stack {
  hex: string
  side: Side
  units: ReelUnit[]
  depots: ReelDepot[]
  air: AirGroup[]
  fleet: Vessel[]
}
export interface Piece extends Point {
  hex: string
  side: Side
  kind: MiniatureKind
  variant: string
  nation: Nation
  unit?: ReelUnit
  model?: string
  name?: string
  count: number
  split: boolean
}
export interface Focus {
  hex?: string
  unit?: string
  domain?: 'air' | 'fleet' | 'supply'
}
/** Tabletop headings are illustrative. Keep the portrait camera about
 * forty degrees ahead of a vehicle's broadside on either side of the line. */
export const yawOffset = (hex:string) => Math.sin(Number(hex.slice(1)) * 1.488) * .36 + .14
export type BoardOrder = { event?: ReelAction, route: string[], history: string[][] }

export function stacks(f: Frame) {
  const map = new Map<string, Stack>()
  function get(hex: string, side: Side) {
    const key = side + hex
    let s = map.get(key)
    if (!s) map.set(key, s = { hex, side, units: [], depots: [], air: [], fleet: [] })
    return s
  }
  for (const u of f.units) if (u.status === 'active' && !u.embarked) get(u.hex, u.side).units.push(u)
  for (const d of f.depots) get(d.hex, d.side).depots.push(d)
  for (const a of f.air) get(a.hex, a.side).air.push(a)
  for (const v of f.fleet) get(v.hex, v.side).fleet.push(v)
  return [...map.values()]
}
export function aircraftCount(a: AirGroup[]) { return a.reduce((n, x) => n + x.count, 0) }
const kinds: Record<UnitKind, MiniatureKind> = {
  armor: 'tank', gun: 'artillery', infantry: 'infantry', raider: 'infantry', recce: 'infantry', truck: 'truck',
  recovery: 'truck', hq: 'hq', other: 'infantry', sgsu: 'hq', engineer: 'infantry',
}
export function modelKind(u: ReelUnit, weapon?: string): MiniatureKind {
  if (!weapon && (u.kind === 'hq' || u.kind === 'sgsu')) return 'hq'
  const eq = u.equipment.find(e => e.weapon === weapon) ?? u.equipment[0]
  if (eq?.type === 'tank') return 'tank'
  if (eq?.type === 'recce' || eq?.weapon==='armoured-car') return 'scout'
  if (u.kind==='recce' && /camel/i.test(u.name)) return 'camel'
  if (eq?.type === 'anti-air' || eq?.type === 'artillery' || eq?.type === 'anti-tank') return 'artillery'
  if (u.kind==='recce' && u.motorized) return u.italian ? 'truck' : 'scout'
  return u.kind === 'armor' && !u.toe && !u.masked ? 'hq' : kinds[u.kind]
}
export function nationOf(s: Side, unit?: ReelUnit, model = ''): Nation {
  const code = model.split(':')[1]
  if (code === 'de' || code === 'it' || code === 'cw') return code
  if (unit?.truckOrigin) return unit.truckOrigin === 'cw' ? 'cw' : unit.truckOrigin === 'german' ? 'de' : 'it'
  if (s === 'cw') return 'cw'
  return unit?.id.startsWith('unit:de:') || unit && !unit.italian && !unit.masked ? 'de' : 'it'
}
/** Only give a load a visual cue if this perspective discloses the cargo. */
export function truckVariant(u?: ReelUnit) {
  if (!u || u.kind !== 'truck' || u.masked) return ''
  const size = u.name.split(' ')[0].toLowerCase()
  const { fuel, water, stores, ammo } = u.cargo
  const liquid = fuel + water, dry = ammo + stores
  if (u.guns || liquid && dry) return size
  return size + (liquid ? ':drums' : dry ? ':cases' : ':open')
}
export function transportOrigin(u: ReelUnit) {
  if (!u.truckOrigin || u.masked) return ''
  return { italian: 'Italian', german: 'German', cw: 'Commonwealth' }[u.truckOrigin]
}
const priorities: Record<UnitKind, number> = {
  armor: 9, recce: 5, gun: 4, infantry: 6, raider: 6, truck: 2, recovery: 3, hq: 4, other: 3, sgsu: 1, engineer: 3,
}
function lead(s: Stack, focus?: string | null) {
  let best: ReelUnit | undefined, value = 0
  const index = Number(s.hex.slice(1))
  const feature = (['gun', 'infantry', 'hq', 'infantry', 'armor'] as const)[index % 5]
  for (const u of s.units) {
    if (focus === u.id) return u
    const score = priorities[u.kind] + (u.kind === feature ? 3 : 0) + (u.engaged ? 2 : 0) +
      (u.kind === 'truck' ? 0 : Math.min(u.toe, 16) / 16)
    if (score > value) { value = score; best = u }
  }
  return best
}

/** One figure represents one side's stack in a hex. The inspector retains
 * every counter. Two sides occupying a hex get separate half-size figures. */
export function pieces(groups: Stack[], base: Lens, focus?: string | null, chosen?: string, selected?: Focus) {
  const visible: Piece[] = []
  const used = new Map<string, Piece>()
  for (const s of groups) {
    if (!onBoard(s.hex)) continue
    const here = selected?.hex===s.hex
    const lens=here && selected.domain ? selected.domain : base
    const { x, z } = center(s.hex)
    let kind: MiniatureKind | undefined, unit: ReelUnit | undefined, count = 0
    const rep = lead(s, focus)
    if (lens === 'all' || lens === 'ground') {
      unit = rep
      if (unit) { kind = modelKind(unit, unit.id === focus ? chosen : undefined); count = s.units.length }
    }
    if (lens === 'supply') {
      const trucks = s.units.filter(u => u.kind === 'truck')
      unit = trucks.find(t => t.id === focus) ?? (s.depots.length ? undefined : trucks[0])
      if (unit || s.depots.length) { kind = unit ? 'truck' : 'depot'; count = s.depots.length + trucks.length }
    }
    if (lens === 'air' || lens === 'all' && (!unit || unit.id !== focus && ['truck', 'sgsu'].includes(unit.kind))) {
      if (s.air.length) { kind = 'fighter'; count = aircraftCount(s.air); unit = undefined }
    }
    if (lens === 'fleet' || lens === 'all' && !kind) {
      if (s.fleet.length) { kind = 'ship'; count = s.fleet.length; unit = undefined }
    }
    if (!kind && lens === 'all' && s.depots.length) { kind = 'depot'; count = s.depots.length }
    if (!kind) continue
    const equipment = unit?.equipment.find(e => e.weapon === chosen && unit?.id === focus) ?? unit?.equipment[0]
    const flight = (here ? s.air.find(g => g.model === chosen) : undefined) ?? s.air.reduce<AirGroup | undefined>(
      (best, g) => !best || g.count > best.count ? g : best, undefined)
    const ship=(here ? s.fleet.find(v=>v.id===chosen) : undefined) ?? s.fleet[0]
    const type = kind === 'fighter' ? flight?.model : equipment?.weapon
    const variant = kind==='infantry' && /bersaglieri/i.test(unit?.name ?? '') ? 'bersaglieri' :
      kind==='infantry' && /\bSikhs?\b/i.test(unit?.name ?? '') ? 'sikh' : type?.split(':').at(-1) ??
      (kind === 'ship' ? ship?.name : kind === 'truck' ? truckVariant(unit) : '') ?? ''
    const nation = nationOf(s.side, unit, type)
    const model = kind === 'ship' ? ship?.id : type
    const name = kind === 'ship' ? ship?.name : kind === 'fighter' ? flight?.designation : unit?.name
    const p: Piece = { x, z, hex: s.hex, side: s.side, kind, variant, nation, unit, count, split: false, model, name }
    const other = used.get(s.hex)
    if (other) {
      p.split = other.split = true
      other.x += other.side === 'axis' ? -.39 : .39
      p.x += p.side === 'axis' ? -.39 : .39
    }
    visible.push(p)
    used.set(s.hex, p)
  }
  return visible
}

/** Explicit paths are exact. Flight and barrage lines connect the recorded
 * endpoints only. A transfer or reinforcement is never a guessed land path. */
export function orderPath(a?: ReelAction) {
  if (!a) return []
  const path: string[] = []
  function add(hex?: string | null) { if (onBoard(hex) && path.at(-1) !== hex) path.push(hex) }
  add(a.from)
  if (Array.isArray(a.data.path)) {
    for (const step of a.data.path) {
      if (typeof step === 'string') add(step)
      else if (step && typeof step === 'object' && 'to' in step && typeof step.to === 'string') add(step.to)
    }
  }
  add(a.to)
  add(a.target)
  return path
}
export function trails(history: Change[], at: number, event: (n: number) => ReelAction | undefined, id: string) {
  const segments: string[][] = []
  for (const change of history) {
    if (change.revision >= at) break
    const { from, to } = change
    if (!onBoard(from) || !onBoard(to) || from === to) continue
    const a = event(change.revision)
    if (a?.unit === id && a.to === to && Array.isArray(a.data.path)) {
      segments.push(orderPath(a))
    } else if (distance(from, to) === 1) segments.push([from, to])
  }
  return segments
}
export const landmarks = [...cells.values()].filter(cell => cell.placeId).map(c => {
  const key = c.placeId!, name = placeName(c.id)
  const rank = ['tobruk', 'benghazi', 'alexandria-west', 'cairo', 'bardia', 'mersa-matruh', 'el-alamein', 'derna', 'valletta'].includes(key)
    ? 4 : ['sollum', 'sidi-barrani', 'fort-capuzzo', 'agedabia', 'siwa', 'el-agheila', 'fort-maddalena', 'giarabub', 'gazala'].includes(key)
      ? 3 : c.port || c.settlement === 'major-city' || ['halfaya-pass', 'sidi-omar'].includes(key) ? 2 : 1
  return { hex: c.id, name, rank, key, ...center(c.id) }
}).sort((a, b) => b.rank - a.rank)
