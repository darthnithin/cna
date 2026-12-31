// §§23–26. A project is ordered in construction, earns time at stageEnd,
// and changes the board in the next constructionComplete step.
import { rosterValues } from '../rosters.ts'
import { z } from 'zod'
import type { Game, Side, Unit } from '../model.ts'
import { check, count, hex, id, normalizeHex, order, positive, unit, weatherAt, type RulePack } from '../rules.ts'
import { deposit, draw } from './supply.ts'
import { pipelineBusy } from './rations.ts'
import { distance } from './movement.ts'
import { adjacent, cell, edge, isLand, neighbors } from '../world/map.ts'

const profile = z.enum(['battalion', 'company', 'hq', 'nzRail', 'saRoad', 'scorpion'])
type Profile = z.infer<typeof profile>
const surface = z.enum(['clear', 'gravel', 'rough', 'desert', 'mountain', 'marsh', 'delta', 'vegetation', 'swamp'])
const route = z.enum(['built', 'unfinished', 'destroyed'])
const airMax = { airfield: 6, strip: 1, basin: 3, alighting: 1 } as const
type AirKind = keyof typeof airMax
type AirSite = { kind: AirKind, level: number }
type Mine = { side: Side, dummy: boolean, revealed: boolean }
type Repair = { type: 'temporary' | 'major', owner: Side | null, damage: number }
export type Site = {
  registered: boolean
  terrain: z.infer<typeof surface> | null
  city: number
  village: boolean
  coastal: boolean
  fort: number
  foundation: number
  road: z.infer<typeof route> | null
  /** A bombed printed road may share a hex with a still-unbuilt branch. */
  unfinishedBranch?: boolean
  rail: z.infer<typeof route> | null
  mine: Mine | null
  repair: Repair | null
  air: AirSite | null
  boat: AirSite | null
}
export const tasks = [
  'fort', 'mine', 'dummyMine', 'clearMine', 'road', 'rail', 'railRepair', 'railCut',
  'temporary', 'repairLevel', 'dismantle', 'airfield', 'strip', 'basin', 'alighting', 'airLevel', 'boatLevel',
] as const
type Task = typeof tasks[number]
type Project = {
  id: string, side: Side, task: Task, crew: string[], sites: string[],
  state: 'working' | 'paused' | 'ready', completed: number, required: number,
}
type Works = {
  sites: Record<string, Site>
  profiles: Record<string, Profile>
  projects: Record<string, Project>
  railhead: string | null
  clearers: Record<string, string>
  reduced: string[]
  neutralized: string[]
  salvage: { side: Side, hex: string, fuel: number, stores: number }[]
}
declare module '../model.ts' {
  interface Registers { engineering: Works }
  interface World {
    /** New or upgraded runways to activate in the air system this segment. */
    completedAirfields?: { hex: string, kind: AirKind, side: Side }[]
  }
}

// Map hexes in the location summary and §§22.31, 25.12.
const cairo = ['E1730', 'E1829', 'E1830', 'E1930', 'E1931']
const alexandria = ['E3613', 'E3714']
const tobruk = 'C4807'
const repairCities = [tobruk, ...cairo, ...alexandria, 'Tripoli']
function blank(city = 0): Site {
  return {
    registered: false, terrain: null, city, village: false, coastal: false,
    fort: city, foundation: city, road: null, rail: null, mine: null, repair: null, air: null, boat: null,
  }
}
function startWorks(): Works {
  const sites: Works['sites'] = {}
  for (const key of ['C4321', 'A4827', 'E1430', tobruk]) sites[key] = blank(2)
  for (const key of [...cairo, ...alexandria]) sites[key] = blank(3)
  sites.Tripoli = blank()
  for (const key of repairCities) sites[key].repair = { type: 'major', owner: null, damage: 0 }
  return {
    sites, profiles: {}, projects: {}, railhead: null, clearers: {}, reduced: [], neutralized: [], salvage: [],
  }
}
function setupSites(s: Game) {
  const w = works(s)
  if (s.air) for (const key of cairo) w.sites[key].air = { kind: 'airfield', level: airMax.airfield } // §24.78
  const temporary = (key: string, side: Side) => {
    const site = w.sites[key] ??= blank()
    site.village = !site.city
    site.repair = { type: 'temporary', owner: side, damage: 0 }
  }
  // The scenario-specific setups supersede the general list in §22.31.
  switch (s.scenario) {
    case 'graziani': case 'italian': case 'campaign':
      temporary(tobruk, 'axis')
      temporary('A4827', 'axis')
      temporary('D3714', 'cw')
      break
    case 'tobruk': case 'fox':
      temporary(tobruk, 'cw')
      temporary('D3714', 'cw')
      break
    case 'crusader':
      temporary(tobruk, 'cw')
      temporary('B5925', 'axis')
      w.sites.A4827.repair = { type: 'major', owner: null, damage: 0 }
      break
    case 'last-chance': case 'long-retreat':
      temporary('C4321', 'axis')
      temporary('D3714', 'axis')
      break
  }
  if (!['last-chance', 'long-retreat'].includes(s.scenario)) {
    w.railhead = s.scenario === 'crusader' ? 'C3430' : 'D3714'
    const site = w.sites[w.railhead] ??= blank()
    site.rail = 'built'
  }
}
const works = (s: Game) => s.registers.engineering
const jobs = (s: Game) => Object.values(works(s).projects)
const siteAt = (s: Game, key: string) => works(s).sites[normalizeHex(key)]

/** Materialize immutable map facts on demand, preserving all changes to works. */
export function ensureSite(s: Game, key: string): Site {
  key = hex.parse(key)
  if (!s.world) return works(s).sites[key] ??= blank()
  check(isLand(key), '§24 Requires an on-map land hex')
  const place = cell(key)
  check(place.terrain !== 'sea' && place.sheet !== 'M', '§24 Requires a North African land hex')
  const city = place.terrain === 'city' ? ([...cairo, ...alexandria].includes(key) ? 3 : 2) : 0
  const site = works(s).sites[key] ??= blank(city)
  if (!site.registered) {
    site.terrain = place.terrain === 'city' ? null : place.terrain
    site.coastal = place.coastal
    site.village = place.settlement === 'village'
    site.registered = true
  }
  return site
}
const jobAt = (s: Game, key: string, task: Task) => jobs(s).some(j => j.task === task && j.sites.includes(normalizeHex(key)))
export const fortBusy = (s: Game, key: string) => jobAt(s, key, 'fort')
export const fortLevel = (s: Game, key: string): number => siteAt(s, key)?.fort ?? 0
export function terrainAt(s: Game, key: string): 'city' | Site['terrain'] {
  const site = siteAt(s, key)
  return site?.city ? 'city' : site?.terrain ?? null
}
export const roadAt = (s: Game, key: string) => siteAt(s, key)?.road ?? null
export const railAt = (s: Game, key: string) => siteAt(s, key)?.rail ?? null
export const mineAt = (s: Game, key: string): Mine | null => siteAt(s, key)?.mine ?? null
export function revealMine(s: Game, key: string): void {
  const mine = mineAt(s, key)
  if (mine) mine.revealed = true
}

export function generalEngineer(s: Game, u: Unit): 'battalion' | 'company' | 'hq' | null {
  const role = works(s).profiles[u.id]
  if (!role) return u.kind === 'engineer' ? (u.stacking === 0 ? 'company' : 'battalion') : null
  return role === 'battalion' || role === 'company' || role === 'hq' ? role : null
}
export const isConstructionBattalion = (s: Game, u: Unit) => {
  const role = works(s).profiles[u.id]
  return role === 'nzRail' || role === 'saRoad'
}
export const isScorpion = (s: Game, u: Unit) => works(s).profiles[u.id] === 'scorpion'
export function mineEngineer(s: Game, u: Unit) {
  return isScorpion(s, u) && u.toe >= 6 ? 'battalion' : generalEngineer(s, u)
}

export function repairSite(s: Game, key: string) {
  const site = siteAt(s, key)
  if (!site?.repair) return null
  const disabled = works(s).neutralized.includes(normalizeHex(key)) || jobAt(s, key, 'dismantle')
  return {
    type: disabled ? 'disabled' as const : site.repair.type,
    owner: site.repair.owner,
    city: site.city > 0, levelLoss: Math.max(site.city - site.fort, site.repair.damage),
  }
}

function isBoat(kind: AirKind) { return kind === 'basin' || kind === 'alighting' }
export function airSite(s: Game, key: string, flyingBoat = false): AirSite | null {
  const field = siteAt(s, key)?.[flyingBoat ? 'boat' : 'air']
  if (!field) return null
  // Addendum 24.79. During an upgrade the original field cannot be used.
  return jobAt(s, key, flyingBoat ? 'basin' : 'airfield') ? { ...field, level: 0 } : field
}
export function setAirSite(s: Game, key: string, kind: AirKind, level: number): void {
  check(s.air && Number.isInteger(level) && level > 0 && level <= airMax[kind], '§36 Invalid facility capacity')
  const site = ensureSite(s, key)
  const slot = isBoat(kind) ? 'boat' : 'air'
  check(!site[slot], '§24.79 Facility slot already occupied')
  site[slot] = { kind, level }
}
export function damageAirSite(s: Game, key: string, loss: number, flyingBoat = false): void {
  const slot = flyingBoat ? 'boat' : 'air'
  const site = siteAt(s, key)
  const field = site?.[slot]
  check(field && Number.isInteger(loss) && loss >= 0, '§36 Invalid air facility damage')
  field.level -= loss
  if (field.level <= 0) site[slot] = null
}

const targets = z.enum(['fort', 'road', 'rail', 'repair', 'air', 'boat'])
export function canDamageSite(s: Game, key: string, target: z.infer<typeof targets>): boolean {
  key = normalizeHex(key)
  const site = siteAt(s, key)
  if (!site) return false
  switch (target) {
    case 'fort': return site.fort > 0 && !works(s).reduced.includes(normalizeHex(key))
    case 'road': return site.road === 'built' || (!!s.world && site.road === 'unfinished' &&
      neighbors(key).some(next => edge(key, next).features.includes('road')))
    case 'rail': return site.rail === 'built'
    case 'repair': return !site.city && site.repair?.type === 'temporary'
    case 'air': return !!site.air
    case 'boat': return !!site.boat && (site.boat.kind !== 'alighting' || !['barragePlan', 'barrage'].includes(s.phase))
  }
}
export function damageSite(s: Game, key: string, target: z.infer<typeof targets>, loss = 1): void {
  key = normalizeHex(key)
  const site = siteAt(s, key)
  check(site && Number.isInteger(loss) && loss >= 0, '§12.5 Invalid facility damage')
  if (!loss) return
  switch (target) {
    case 'fort':
      check(site.fort && loss === 1 && !works(s).reduced.includes(key), '§41.37 At most one existing level per stage')
      works(s).reduced.push(key)
      site.fort--
      if (site.city && site.repair) site.repair.damage = Math.max(site.repair.damage, site.city - site.fort)
      break
    case 'road': case 'rail':
      check(canDamageSite(s, key, target), '§24.5–6 Requires an intact route')
      if (target === 'road' && site.road === 'unfinished') site.unfinishedBranch = true
      site[target] = 'destroyed'
      break
    case 'repair':
      check(!site.city && site.repair?.type === 'temporary', '§22.34 Target the city fortification instead')
      if (!works(s).neutralized.includes(key)) works(s).neutralized.push(key)
      break
    case 'air': case 'boat':
      check(s.phase !== 'barrage' || target !== 'boat' || site.boat?.kind !== 'alighting', '§36.4 Immune to barrage')
      damageAirSite(s, key, loss, target === 'boat')
  }
}

const siteSchema = z.strictObject({
  hex, terrain: surface.optional(), city: z.union([z.literal(2), z.literal(3)]).optional(),
  village: z.boolean().optional(), coastal: z.boolean().default(false),
  fort: count.max(3).optional(), foundation: count.max(3).optional(),
  road: route.optional(), rail: route.optional(), railhead: z.boolean().default(false),
  mine: z.enum(['real', 'dummy']).optional(), repair: z.enum(['major', 'temporary']).optional(),
})
// Isolated rule fixtures may exercise a local site without a scenario map.
// Live matches always derive these facts from ground setup and ensureSite.
const fixtureOnly = (s: Game) => !s.world
const printed = z.enum(['built', 'unfinished']).optional()
const survey = siteSchema.pick({ hex: true, terrain: true, coastal: true, village: true })
  .extend({ road: printed, rail: printed })
const temporaryCount = (s: Game, side: Side) =>
  Object.values(works(s).sites).filter(a => a.repair?.type === 'temporary' && a.repair.owner === side).length
  + jobs(s).filter(j => j.side === side && j.task === 'temporary').length
function register(s: Game, side: Side, d: z.output<typeof siteSchema>) {
  const w = works(s)
  const site = w.sites[d.hex] ??= blank()
  check(!site.registered, 'Site already registered')
  const city = d.city ?? site.city
  check(!site.city || site.city === city, '§25.12 Printed city level is fixed')
  const village = d.village ?? site.village
  check(!city || (!d.mine && !village), '§24.35 A city cannot contain mines or a village')
  const fort = d.fort ?? (site.city === city ? site.fort : city)
  const foundation = d.foundation ?? (city || Math.max(site.foundation, fort))
  check(fort <= foundation && foundation <= (city || 2) && (!city || foundation === city), '§25.1 Invalid fortification level')
  check(!d.rail || !/^[AB]\s?\d{4}$/.test(d.hex), '§24.6 Defunct western railroad')
  check(!d.rail || !site.rail || site.rail === d.rail, '§24.6 Railroad already recorded')
  check(!d.road || !site.road || site.road === d.road, '§24.5 Road already recorded')
  if (d.railhead) {
    check((!w.railhead || w.railhead === d.hex) && (d.rail ?? site.rail) === 'built', '§24.67 One built railhead')
    w.railhead = d.hex
  }
  if (d.mine) site.mine = { side, dummy: d.mine === 'dummy', revealed: false }
  if (d.repair && !site.repair) {
    if (d.repair === 'temporary') {
      check((city || village) && temporaryCount(s, side) < 2, '§24.85 Temporary facility location or limit')
    }
    site.repair = { type: d.repair, owner: d.repair === 'major' ? null : side, damage: city - fort }
  }
  if (site.repair) {
    check(!d.repair || (d.repair === site.repair.type && (!site.repair.owner || site.repair.owner === side)),
      '§22.31 Existing repair facility conflicts with setup')
    if (s.phase === 'setup') site.repair.damage = city - fort
  }
  Object.assign(site, {
    registered: true, city, fort, foundation, terrain: d.terrain ?? null, village,
    coastal: d.coastal, road: d.road ?? site.road, rail: d.rail ?? site.rail,
  })
}

const slotFor: Record<Task, string> = {
  fort: 'fort', mine: 'mine', dummyMine: 'mine', clearMine: 'mine', road: 'road',
  rail: 'rail', railCut: 'rail', railRepair: 'rail', temporary: 'repair', repairLevel: 'repair',
  dismantle: 'repair', airfield: 'air', strip: 'air', airLevel: 'air',
  basin: 'boat', alighting: 'boat', boatLevel: 'boat',
}
const airWork = (task: Task) => slotFor[task] === 'air' || slotFor[task] === 'boat'
export const airBusy = (s: Game, key: string) =>
  jobs(s).some(p => airWork(p.task) && p.sites.includes(normalizeHex(key)))

function qualified(s: Game, task: Task, crew: Unit[], breadth: number) {
  const roles = crew.map(u => generalEngineer(s, u))
  const engineer = roles.some(Boolean)
  const bn = roles.includes('battalion')
  const cwHQ = roles.includes('hq') && crew[0].side === 'cw'
  const infantry = crew.map(u => u.kind === 'infantry' && u.toe >= 3 && u.stacking >= 1)
  const inf = infantry.some(Boolean)
  // A dual-purpose Pioneer battalion can fill either role, never both at once.
  const team = roles.some((role, i) => role && infantry[1 - i])
  const support = crew[0].kind === 'sgsu'
  const nz = crew.every(u => works(s).profiles[u.id] === 'nzRail')
  const road = works(s).profiles[crew[0].id] === 'saRoad'
  const one = crew.length === 1
  switch (task) {
    case 'fort': return team
    case 'mine': case 'dummyMine': return one && (bn || roles[0] === 'company' || cwHQ)
    case 'clearMine': return one && !!mineEngineer(s, crew[0])
    case 'road':
      if (!one) return team
      return bn || road || (breadth === 1 && (engineer || inf))
    case 'rail': return nz
    case 'railRepair': return one && (nz || bn || roles[0] === 'company' || cwHQ)
    case 'railCut': return one && (engineer || inf)
    case 'temporary': case 'repairLevel': case 'dismantle': return one && engineer
    case 'airfield': case 'basin': return one && (bn || cwHQ || (support && crew[0].side === 'cw'))
    case 'strip': case 'alighting': case 'airLevel': case 'boatLevel':
      return one && (bn || roles[0] === 'company' || support)
  }
}

/** §24.67. The printed Matruh railhead is a terminal on a short spur.
 * Track toward Tobruk branches off at D3615, two built links inland. */
function nextRail(s: Game, from: string, to: string): boolean {
  if (from !== works(s).railhead || railAt(s, from) !== 'built') return false
  if (!s.world) return (distance(to, from) ?? 1) === 1
  if (from === 'D3714') {
    if (railAt(s, 'D3715') !== 'built' || railAt(s, 'D3615') !== 'built') return false
    from = 'D3615'
  }
  return adjacent(from, to) && edge(from, to).features.includes('unfinished-railroad')
}

type Cost = { stages: number, stores: number, fuel: number, ammo: number }
const cost = (stages: number, stores = 0, fuel = 0, ammo = 0): Cost => ({ stages, stores, fuel, ammo })
function requirement(s: Game, side: Side, task: Task, keys: string[], crew: Unit[], from?: string): Cost {
  const site = siteAt(s, keys[0])
  const slots = keys.map(k => siteAt(s, k))
  if (airWork(task)) {
    check(s.air, '§24.7 Air game required')
    check(!s.logistics || !Object.values(s.depots).some(d => d.hex === keys[0] && d.kind === 'dummy'),
      '§59.53 Remove the dummy dump before building an air facility')
  }
  switch (task) {
    case 'fort':
      check(site.fort < (site.city || 2), '§24.48 At maximum fortification')
      check(site.fort < site.foundation || (site.terrain && !['mountain', 'marsh', 'desert', 'delta'].includes(site.terrain)),
        '§24.44 Unsuitable terrain for construction')
      check(!pipelineBusy(s, keys[0]) && !rosterValues(s.units).some(u => u.hex === keys[0] && u.work === 'construction'),
        '§24.46 No other construction in fortification hex')
      return cost(3, 30)
    case 'mine': case 'dummyMine':
      check(!site.city && !site.mine && site.terrain && ['clear', 'gravel', 'rough'].includes(site.terrain),
        '§24.35 Requires unmined clear, sand/gravel or rough terrain outside a major city')
      return task === 'mine' ? cost(1, 15, 0, 15) : cost(1, 3)
    case 'clearMine':
      check(site.mine && !site.mine.dummy && works(s).clearers[crew[0].id] === keys[0],
        '§26.13 A qualified engineer must begin the stage in the real minefield')
      return cost(1)
    case 'road':
      check(slots.every(a => a?.road === 'unfinished' || a?.road === 'destroyed'), '§24.51 Requires unfinished or damaged roads')
      return cost(1, 2 * keys.length)
    case 'rail':
      check(site.rail === 'unfinished' && from && nextRail(s, from, keys[0])
        && !jobs(s).some(p => p.task === 'rail'), '§24.67 Extend west from the current railhead')
      return cost(crew.length === 2 ? 1 : 2, 1)
    case 'railRepair':
      check(slots.every(a => a?.rail === 'destroyed'), '§24.63 Requires damaged railroad')
      return cost(1, keys.length)
    case 'railCut':
      check(site.rail === 'built', '§24.66 Requires an intact railroad')
      return cost(1)
    case 'temporary':
      check(!site.repair && (site.village || site.city) && temporaryCount(s, side) < 2, '§24.85 Facility, location or limit')
      return cost(3, 250, 150)
    case 'repairLevel':
      check(site.repair && site.city && site.repair.damage > site.city - site.fort, '§24.84 Restore the city level first')
      return cost(1, 50, 30)
    case 'dismantle':
      check(site.repair?.type === 'temporary' && site.repair.owner === side, '§24.86 Requires own temporary facility')
      return cost(1)
    case 'strip': case 'airfield':
      check(site.city || (site.terrain && ['clear', 'rough', 'desert', 'gravel'].includes(site.terrain)), '§24.73 Invalid air site')
      check(!site.air || (task === 'airfield' && site.air.kind === 'strip'), '§24.79 One land air facility per hex')
      return task === 'airfield' ? cost(3, 100, 50) : cost(1, 20, 10)
    case 'alighting': case 'basin':
      check(site.coastal && (!site.boat || (task === 'basin' && site.boat.kind === 'alighting')),
        '§24.73, §24.79 One flying boat facility per coastal hex')
      return task === 'basin' ? cost(3, 50, 25) : cost(1, 10, 10)
    case 'airLevel': case 'boatLevel': {
      const field = task === 'airLevel' ? site.air : site.boat
      check(field && field.level < airMax[field.kind], '§24.76 Requires a damaged air facility')
      return cost(1, task === 'airLevel' ? 20 : 10, 10)
    }
  }
}

const workingConditions = { source: id.optional(), enemyZoc: z.boolean().default(false) }
function startStage(s: Game, p: Project, crew: Unit[], enemyZoc: boolean, source?: string, initial?: Cost) {
  const home = p.sites[0]
  const site = siteAt(s, home)
  check(crew.every(u => u.cp === 0 && u.cohesion > -26 && !u.pinned && !u.airPinned && !u.work && u.hex === home && !u.railUsed),
    '§24.12–15 Requires free, unpinned crew at the worksite with no CP expenditure')
  check(qualified(s, p.task, crew, p.sites.length), '§§23–24 Wrong units or strength for project')
  const canBuildInZoc = (p.task === 'fort' && site.fort < site.foundation)
    || ['repairLevel', 'dismantle', 'clearMine', 'railCut'].includes(p.task)
  check(!enemyZoc || canBuildInZoc, '§24.17 Enemy ZOC blocks this project')
  // The live board already checked occupation, excluding covert raiding parties.
  check(s.world || !rosterValues(s.units).some(u => u.status === 'active' && u.side !== p.side && p.sites.includes(u.hex)),
    '§24 Enemy occupation prevents work')
  const weather = p.sites.map(k => weatherAt(s, k))
  check(!weather.includes('sand') && !weather.includes('rain'), '§24.22 Work suspended in storms')
  if (s.logistics) {
    if (initial) for (const item of ['stores', 'fuel', 'ammo'] as const) {
      if (initial[item]) draw(s, crew[0], item, initial[item], source)
    }
    const hot = weather.filter(v => v === 'hot').length
    if (hot && !['dismantle', 'clearMine', 'railCut'].includes(p.task)) draw(s, crew[0], 'water', 10 * hot, source)
  }
  for (const u of crew) u.work = 'construction'
  p.state = 'working'
}

const startSchema = z.strictObject({
  id, task: z.enum(tasks), crew: z.array(id).min(1).max(2), adjacent: z.array(hex).max(2).default([]),
  from: hex.optional(), ...workingConditions,
})
function start(s: Game, side: Side, d: z.output<typeof startSchema>) {
  const crew = d.crew.map(k => unit(s, k, side))
  const keys = [crew[0].hex, ...d.adjacent]
  check(!works(s).projects[d.id] && new Set(d.crew).size === crew.length, 'Duplicate project ID or crew')
  check(new Set(keys).size === keys.length && keys.every(k => siteAt(s, k)), '§24 Requires distinct known sites')
  check(d.adjacent.every(h => s.world ? adjacent(keys[0], h) : (distance(keys[0], h) ?? 1) === 1),
    '§24.53,63 Extra work hex must be adjacent')
  check(!d.adjacent.length || d.task === 'road' || d.task === 'railRepair', '§24.53,63 Only road work and rail repairs may span adjacent hexes')
  check(!d.from || d.task === 'rail', '§24.67 Only railroad construction extends from a railhead')
  for (const p of jobs(s)) {
    check(!p.crew.some(k => d.crew.includes(k)), '§24.15 Crew already committed')
    if (p.sites.some(k => keys.includes(k))) {
      check(d.task !== 'fort' && p.task !== 'fort' && slotFor[d.task] !== slotFor[p.task],
        '§24.46 Conflicting project at site')
    }
  }
  const req = requirement(s, side, d.task, keys, crew, d.from)
  const project: Project = { id: d.id, side, task: d.task, crew: d.crew, sites: keys, state: 'working', completed: 0, required: req.stages }
  startStage(s, project, crew, d.enemyZoc, d.source, req)
  works(s).projects[d.id] = project
}

function finish(s: Game, p: Project) {
  const w = works(s)
  const key = p.sites[0]
  const site = w.sites[key]
  const task = p.task
  switch (task) {
    case 'fort':
      site.fort++
      site.foundation = Math.max(site.foundation, site.fort)
      break
    case 'mine': case 'dummyMine':
      site.mine = { side: p.side, dummy: task === 'dummyMine', revealed: false }
      break
    case 'clearMine': site.mine = null; break
    case 'road':
      for (const k of p.sites) {
        const road = w.sites[k]
        road.road = road.unfinishedBranch ? 'unfinished' : 'built'
        delete road.unfinishedBranch
      }
      break
    case 'rail':
      site.rail = 'built'
      w.railhead = key
      break
    case 'railRepair': for (const k of p.sites) w.sites[k].rail = 'built'; break
    case 'railCut': site.rail = 'destroyed'; break
    case 'temporary': site.repair = { type: 'temporary', owner: p.side, damage: site.city - site.fort }; break
    case 'repairLevel':
      if (site.repair && site.repair.damage > site.city - site.fort) site.repair.damage--
      break
    case 'dismantle':
      if (site.repair && s.logistics) w.salvage.push({ side: p.side, hex: key, fuel: 25, stores: 120 })
      site.repair = null
      break
    case 'strip': case 'airfield': case 'alighting': case 'basin':
      site[isBoat(task) ? 'boat' : 'air'] = { kind: task, level: airMax[task] }
      s.world?.completedAirfields?.push({ hex: key, kind: task, side: p.side })
      break
    case 'airLevel': case 'boatLevel': {
      // A field destroyed while undergoing repairs cannot be resurrected by the repair.
      const field = task === 'airLevel' ? site.air : site.boat
      if (field && field.level < airMax[field.kind]) field.level++
      break
    }
  }
  delete w.projects[p.id]
}

function interruption(s: Game, p: Project) {
  const crew = p.crew.map(k => s.units[k])
  const home = p.sites[0]
  const site = siteAt(s, home)
  // Leaving the site loses the job. An expense or pin in place loses this stage only.
  if (crew.some(u => !u || u.status !== 'active' || u.hex !== home) || !qualified(s, p.task, crew, p.sites.length)
    || (p.task === 'airLevel' && !site.air) || (p.task === 'boatLevel' && !site.boat)
    || ((p.task === 'dismantle' || p.task === 'repairLevel') && !site.repair)
    || (p.task === 'railCut' && site.rail !== 'built')) {
    delete works(s).projects[p.id]
  } else if (crew.some(u => u.cp !== 0 || u.pinned || u.airPinned || u.railUsed || u.work !== 'construction')) {
    p.state = 'paused'
  }
}
function stageEnd(s: Game) {
  const w = works(s)
  for (const p of jobs(s)) {
    if (p.state === 'working') {
      p.completed++
      p.state = p.completed === p.required ? 'ready' : 'paused'
    }
    if (p.task === 'clearMine') {
      if (p.state === 'ready') finish(s, p) // §23.22 applies immediately, before the next Construction Segment.
      else delete w.projects[p.id]
    }
  }
  w.reduced = []
  w.neutralized = []
  w.salvage = []
  w.clearers = {}
}

const overrun = z.strictObject({ unit: id, target: z.enum(['repair', 'air', 'boat']) })
function destroy(s: Game, side: Side, d: z.output<typeof overrun>) {
  const u = unit(s, d.unit, side)
  const site = siteAt(s, u.hex)
  if (d.target === 'repair') {
    check(site?.repair?.type === 'temporary' && site.repair.owner !== side, '§24.81 Requires enemy temporary facility')
    site.repair = null
  } else {
    check(site && ['infantry', 'armor', 'recce', 'gun'].includes(u.kind), '§36.15 Requires a combat unit at the site')
    check(site[d.target], '§36.15 No facility here')
    site[d.target] = null
  }
}

export const engineering: RulePack = {
  initial: () => ({ engineering: startWorks() }),
  orders: [
    order('engineering.site', 'setup', 'both', '22.31, 24, 25, 59', siteSchema, register, fixtureOnly),
    order('engineering.survey', 'construction', 'both', '24.35, 24.51, 24.67, 24.73', survey,
      (s, actor, d) => register(s, actor, { ...d, railhead: false }), fixtureOnly),
    order('engineering.profile', ['setup', 'arrivals'], 'both', '23.1',
      z.strictObject({ unit: id, role: profile }), (s, actor, d) => {
        const u = unit(s, d.unit, actor)
        const profiles = works(s).profiles
        check(!profiles[u.id] && !jobs(s).some(p => p.crew.includes(u.id)), '§23.1 Engineering profile already set or in use')
        const expected = d.role === 'hq' ? 'hq' : d.role === 'scorpion' ? 'armor' : 'engineer'
        check(u.kind === expected, '§23.1 Wrong type of engineer')
        if (d.role === 'nzRail' || d.role === 'saRoad' || d.role === 'scorpion') {
          const count = Object.values(profiles).filter(role => role === d.role).length
          check(actor === 'cw' && count < (d.role === 'saRoad' ? 1 : 2), '§23.13,15 Limited CW specialist')
        }
        profiles[u.id] = d.role
      }, fixtureOnly),
    order('engineering.start', 'construction', 'both', '23–26', startSchema, start),
    order('engineering.continue', 'construction', 'both', '24.1–2',
      z.strictObject({ id, ...workingConditions }), (s, actor, d) => {
        const p = works(s).projects[d.id]
        check(p?.side === actor && p.state === 'paused', '§24.11 No pending project to continue')
        startStage(s, p, p.crew.map(k => unit(s, k, actor)), d.enemyZoc, d.source)
      }, (s, actor) => jobs(s).some(p => p.side === actor && p.state === 'paused')),
    order('engineering.cancel', 'construction', 'both', '24.16', z.strictObject({ id }), (s, actor, d) => {
      const p = works(s).projects[d.id]
      check(p?.side === actor && p.state !== 'ready', '§24.16 No active project')
      // Supplies spent and this stage's work commitment stand even if work is abandoned.
      delete works(s).projects[d.id]
    }, (s, actor) => jobs(s).some(p => p.side === actor && p.state !== 'ready')),
    order('engineering.salvage', ['construction', 'distribution'], 'both', '24.86',
      z.strictObject({ depot: id, fuel: count.default(0), stores: count.default(0) }), (s, actor, d) => {
        const depot = s.depots[d.depot]
        check(depot?.side === actor, '§24.86 Requires a friendly dump')
        const assets = works(s).salvage.find(a => a.hex === depot.hex && a.side === actor)
        check(assets && d.fuel + d.stores && assets.fuel >= d.fuel && assets.stores >= d.stores,
          '§24.86 Recover only available supplies in the dismantling hex')
        for (const item of ['fuel', 'stores'] as const) {
          deposit(s, depot, item, d[item])
          assets[item] -= d[item]
        }
      }, (s, actor) => s.logistics && works(s).salvage.some(a => a.side === actor && a.fuel + a.stores > 0)),
    order('engineering.damage', ['barrage', 'airMission'], 'referee', '12.5, 25, 41.3',
      z.strictObject({ hex, target: targets, loss: positive.default(1) }),
      (s, _, d) => {
        damageSite(s, d.hex, d.target, d.loss)
        if (!s.bombarded.includes(d.hex)) s.bombarded.push(d.hex)
      }, fixtureOnly),
    order('engineering.overrun', ['movement', 'assault'], 'active', '24.81, 36.15', overrun, destroy),
  ],
  afterOrder(s) {
    // A pin or forced expenditure may cease to be visible later in the same step.
    for (const p of jobs(s)) if (p.state !== 'ready') interruption(s, p)
  },
  enter(s) {
    if (s.phase === 'setup') setupSites(s)
    if (s.phase === 'constructionComplete') {
      if (s.world) s.world.completedAirfields = []
      for (const p of jobs(s)) if (p.state === 'ready') finish(s, p)
    }
    if (s.phase === 'declaration') {
      const w = works(s)
      for (const u of rosterValues(s.units)) {
        const m = mineAt(s, u.hex)
        if (m && !m.dummy && u.status === 'active' && mineEngineer(s, u)) w.clearers[u.id] = u.hex
      }
    }
    if (s.phase === 'breakdown') {
      for (const site of Object.values(works(s).sites)) {
        if (site.mine?.dummy && site.mine.revealed) site.mine = null
      }
    }
  },
  leave(s) {
    for (const p of jobs(s)) if (p.state !== 'ready') interruption(s, p)
    if (s.phase === 'stageEnd') stageEnd(s)
  },
}
