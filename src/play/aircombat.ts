// §§39–46. Commanders choose targets and patrol doctrine. A phase closes
// with the same deterministic resolver whether one, both, or neither gave orders.
import { rosterValues } from '../rosters.ts'
import { z } from 'zod'
import { other, sides, type Game, type Phase, type Side, type Unit } from '../model.ts'
import { roll, pair } from '../random.ts'
import { issue } from '../registry.ts'
import { check, count, hex, id, positive, unit } from '../rules.ts'
import { badWeather, capacity, flying, grounded, type Plane } from '../rules/air.ts'
import {
  airframe, atSite, cap, hostile, lowAttack, onSortie, outstanding, personnel, projected, reconnaissance,
  reconnaissanceTargets, strafeShift, strafing, strike, targetGroup, type Objective,
} from '../rules/aircombat.ts'
import { canDamageSite, fortLevel, railAt } from '../rules/engineering.ts'
import { sanGiorgioReady, shipAA } from '../rules/fleet.ts'
import { pipelineAt } from '../rules/rations.ts'
import { convoyAA, portId, portInfo } from '../rules/shipping.ts'
import { ammoCost, availableStock, draw, drawAt } from '../rules/supply.ts'
import { firstLine } from '../rules/transport.ts'
import { counterBlocks, counterProfile } from '../setup/oa.ts'
import type Printed from '../../data/tables/printed-flak.json'
import { table } from '../setup/scenario.ts'
import { adjacent, cells } from '../world/map.ts'
import { getFlightPath } from './air.ts'
import { play, type PlayPack } from './types.ts'

const printed = table('printed-flak') as typeof Printed

type Report = {
  kind: string, at: string, rolls: number[], result: number,
  models?: string[], pilots?: number[], points?: number,
}
type Tactics = { engage: boolean, pursue: boolean, focus: boolean, cover?: string }
type Orders = {
  intercept: Record<string, string>, patrol: Record<string, Tactics>, targets: Record<string, string | number>,
  drop: Record<string, ('bombs' | 'tanks')[]>, battery: Record<string, number>, estimates: Record<string, number>,
  neutralized: Record<string, Record<string, number>>,
  reports: Record<Side, Report[]>,
}
declare module '../model.ts' { interface World { aircombat?: Orders } }

const records = (s: Game) => s.registers.aircombat
const command = (s: Game): Orders => s.world!.aircombat ??= {
  intercept: {}, patrol: {}, targets: {}, drop: {}, battery: {}, estimates: {}, neutralized: {}, reports: { axis: [], cw: [] },
}
const air = (s: Game) => !!s.world && s.air
const sequential = (s: Game) => { const [a, b] = pair(s); return 10 * a + b }
const planeId = (p: Plane) => p.id
const role = (p: Plane) => p.flight!.mission
const active = (p: Plane) => p.flight!.status === 'flying' && !p.damage
const target = (p: Plane) => p.flight!.target
const delta = (at: string) => cells.get(at)?.terrain === 'delta'
const priority = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
const byId = (a: { id: string }, b: { id: string }) => priority(a.id, b.id)
const planning: Phase[] = ['airCombat', 'maltaRaid', 'convoyBattle']
const selecting: Phase[] = ['airAssignment', 'strategicAssignment']
const withdrawal: Phase[] = ['airCombat', 'airReturn']
function mission(s: Game, actor: Side, key: string) {
  const own = selecting.includes(s.phase) ? assigned(s, actor) : onSortie(s).filter(p => p.side === actor)
  const id = own.some(p => p.flight!.id === key) ? key : actor + ':' + key
  const group = own.filter(p => p.flight!.id === id)
  check(group.length, '§39 This side has no such flight in the current theatre')
  return group
}

function assigned(s: Game, actor: Side) {
  const theater = s.phase === 'airAssignment' ? 'support' : 'malta'
  return rosterValues(s.registers.air.planes).filter(p => p.side === actor &&
    p.flight?.theater === theater && p.flight.status === 'assigned')
}

// Records are deliberately smaller than the engagement state. They never name
// enemy airframe IDs, casualty allocations, cargoes, or unrevealed strengths.
function report(s: Game, item: Report, recipients: readonly Side[] = sides) {
  for (const side of recipients) command(s).reports[side].push(item)
}

const patrol = play('aircombat.patrol', planning, 'both', '40.23–26, 45.14, 45.31–33',
  z.strictObject({ flight: id, engage: z.boolean().default(true), pursue: z.boolean().default(true),
    focus: z.boolean().default(false), cover: hex.optional() }), (s, actor, d) => {
    const group = mission(s, actor, d.flight)
    check(group.every(cap), '§40.2 Select a CAP flight')
    check(d.engage || group.every(p => role(p) === 'capD'), '§45.14 Offensive CAP cannot decline')
    if (d.cover) {
      const p = group[0]
      check(s.phase === 'airCombat' && role(p) === 'capO' && !p.flight!.night && adjacent(target(p), d.cover)
        && atSite(s, target(p), false).filter(q => q.side === actor && role(q) === 'capO').length >= 3,
      '§40.23 Only an adjacent hex in the patrol zone can be preferred')
    }
    const { flight, ...orders } = d
    command(s).patrol[group[0].flight!.id] = orders
  }, (s, actor) => air(s) && flying(s).some(p => p.side === actor && cap(p)))

// Name a patrol and a hex to watch. Only an actual crossing on a recorded
// route can trigger the attack. An empty watch reveals no route information.
const intercept = play('aircombat.intercept', withdrawal, 'both', '40.27, 41.22',
  z.strictObject({ flight: id, at: hex }), (s, actor, d) => {
    const hunters = mission(s, actor, d.flight)
    const from = target(hunters[0])
    check(cells.has(d.at) && !badWeather(s, d.at, delta(d.at)) && hunters.every(p => role(p) === 'capO'
      && !p.flight!.night && !p.flight!.engaged && !records(s).intercepted.includes(p.id)),
    '§40.27 Need unused daylight offensive CAP')
    check(from === d.at || (adjacent(from, d.at) && atSite(s, from, false)
      .filter(p => p.side === actor && role(p) === 'capO').length >= 3), '§40.23 Outside the patrol zone')
    command(s).intercept[hunters[0].flight!.id] = d.at
  }, (s, actor) => air(s) && onSortie(s).some(p => p.side === actor && role(p) === 'capO' && !p.flight!.night))

const jettison = play('aircombat.jettison', [...planning, 'airReturn'], 'both', '45.7',
  z.strictObject({ plane: id, load: z.enum(['bombs', 'tanks']) }), (s, actor, d) => {
    const p = onSortie(s).find(x => x.side === actor && x.id === d.plane)
    check(p && (d.load === 'tanks' ? p.flight!.tanks && !p.flight!.jettisoned
      : p.kind === 'fighterBomber' && role(p) === 'bombing' && active(p) && p.loaded), '§45.7 Load unavailable')
    const loads = command(s).drop[p.id] ??= []
    check(!loads.includes(d.load), '§45.7 Load already selected for jettison')
    loads.push(d.load)
  }, (s, actor) => air(s) && onSortie(s).some(p => p.side === actor && (p.flight!.tanks || p.kind === 'fighterBomber')))

const reallocate = play('aircombat.maltaAA', 'reorganization', 'cw', '44.18',
  z.strictObject({ allocations: z.array(z.strictObject({ base: id, light: count, heavy: count.default(0) })).min(1) }),
  (s, actor, d) => issue(s, 'aircombat.maltaAA', actor, d), air)
const divert = play('aircombat.divert', 'reorganization', 'cw', '44.18',
  z.strictObject({ base: id, pool: id, weight: z.enum(['heavy', 'light']) }),
  (s, actor, d) => issue(s, 'aircombat.divert', actor, d), air)

function resolveFight(s: Game) {
  // Match every defender before allocating second attackers, lock the wave,
  // then let the rules remove the outstanding pairs for any destroyed target.
  const state = records(s), orders = command(s)
  const get = (key: string) => s.registers.air.planes[key]
  while (state.engagement) {
    const wave = state.engagement
    if (!wave.line.length) {
      const attackers = wave.attackers.map(get).filter(p => !wave.optional || orders.patrol[p.flight!.id]?.pursue !== false)
      const defenders = wave.defenders.map(get).sort(byId)
      const count = wave.wave === 'cap' ? attackers.length : Math.min(attackers.length, wave.excess)
      const pairs = attackers.slice(0, count).map((p, i) => {
        const focus = orders.patrol[p.flight!.id]?.focus && (wave.wave === 'screen' || i >= defenders.length)
        return { attacker: p.id, defender: defenders[focus ? 0 : i % defenders.length].id }
      })
      issue(s, 'aircombat.match', wave.side, { pairs })
      for (const id of new Set(pairs.flatMap(p => [p.attacker, p.defender]))) {
        for (const load of orders.drop[id] ?? []) issue(s, 'aircombat.jettison', get(id).side, { plane: id, load })
        delete orders.drop[id]
      }
      continue
    }
    const { attacker, defender } = wave.line[0]
    const a = get(attacker), b = get(defender)
    const models = [a.model, b.model], pilots = [a.pilot, b.pilot]
    issue(s, 'aircombat.fire', 'referee', {})
    const { rolls, amount } = state.last!
    report(s, { kind: 'airCombat', at: wave.at, rolls: rolls!, models, pilots, result: amount })
  }
}

function crossings(s: Game) {
  const watches = command(s).intercept
  const plans = Object.entries(watches).sort(([a], [b]) => priority(a, b))
  for (const [flight, at] of plans) {
    const all = onSortie(s)
    const p = all.find(q => q.flight!.id === flight)
    if (!p || p.flight!.engaged || records(s).intercepted.includes(p.id)) continue
    const from = target(p)
    const origin = atSite(s, from, false)
    const guards = origin.filter(q => q.side === p.side && role(q) === 'capO' && !q.flight!.engaged)
    if (origin.some(q => q.side !== p.side) || (from !== at && guards.length < 3)) continue
    // A patrol whose very hex contains a hostile mission has a more pressing
    // obligation. Do not consume that mission's contact as an interception.
    const site = atSite(s, at, false)
    if (site.some(q => q.side !== p.side || q.flight!.engaged)) continue
    const met = (q: Plane) => records(s).met.includes(q.id + ':' + at)
    if (site.some(met)) continue
    const traveler = all.find(q => q.side !== p.side && !q.flight!.night && target(q) !== at &&
      getFlightPath(s, q).includes(at) && !all.some(x => x.side === q.side &&
        (x.flight!.id === q.flight!.id || (target(x) === target(q) && role(x) === 'capD')) && met(x)))
    if (!traveler) continue
    issue(s, 'aircombat.encounter', 'referee', { at, delta: delta(at), adjacent: from === at ? [] : guards.map(planeId),
      intercept: { side: p.side, mission: traveler.flight!.id } })
    resolveFight(s)
  }
  command(s).intercept = {}
}

function dogfights(s: Game) {
  if (s.phase === 'airCombat' || s.phase === 'airReturn') crossings(s)
  if (s.phase === 'airReturn') return
  const tactics = command(s).patrol
  for (const night of [false, true]) {
    // Each encounter exhausts at least one pending direct or projected CAP.
    for (let p = outstanding(s, night); p; p = outstanding(s, night)) {
      const zones = night ? [] : projected(s)
      const preferred = zones.map(z => {
        const wanted = z.members.map(m => tactics[m.flight!.id]?.cover).find(h => h && z.options.has(h))
        return { ...z, at: wanted ?? [...z.options].sort()[0] }
      })
      const at = preferred.find(z => z.members.includes(p))?.at ?? target(p)
      const joining = preferred.filter(z => z.at === at).flatMap(z => z.members)
      const group = [...atSite(s, at, night), ...joining]
      const guards = group.filter(cap)
      const search: Record<string, number> = {}
      if (night) for (const q of guards) {
        if (role(q) !== 'capD' || !group.some(x => x.side === q.side && !cap(x))) search[q.squadron] ??= roll(s)
      }
      const initiate = guards.some(p => role(p) !== 'capD') ? [] :
        sides.filter(side => guards.some(q => q.side === side && tactics[q.flight!.id]?.engage !== false))
      issue(s, 'aircombat.encounter', 'referee', { at, night, delta: delta(at), adjacent: joining.map(planeId), search, initiate })
      resolveFight(s)
    }
  }
}

function suppress(s: Game) {
  for (const p of flying(s)) if (active(p) && role(p) === 'suppression') {
    issue(s, 'aircombat.suppress', p.side, { at: target(p) })
    if (s.phase === 'suppression') divertLightFire(s, other(p.side), target(p), records(s).last!.amount)
    report(s, { kind: 'suppression', at: target(p), rolls: [], result: records(s).last!.amount })
  }
}

// §46.0 assigns casualties at random within the target group. Draw an
// unbiased index with base-six rejection so very large raids remain uniform.
function shuffle(s: Game, planes: Plane[]) {
  const order = planes.map(planeId)
  for (let n = order.length; n > 1; n--) {
    let span = 6
    while (span < n) span *= 6
    let pick: number
    do {
      pick = 0
      for (let power = 1; power < span; power *= 6) pick = pick * 6 + roll(s) - 1
    } while (pick >= span - span % n)
    const i = pick % n
    ;[order[i], order[n - 1]] = [order[n - 1], order[i]]
  }
  return order
}

const aaBlocks = (s: Game, u: Unit) => counterBlocks(s, u).filter(b => b.antiAir > 0 && b.points > 0)
const restricted = (u: Unit) => ['armor', 'infantry', 'recce'].includes(u.kind)
const heavyAA = (model: string) => /^weapon:[^:]+:(?:i-)?heavy(?:-|$)/.test(model)

function suppliedPoints(s: Game, u: Unit, requested: number) {
  const cost = ammoCost(s, u, 'flak', requested)
  const available = cost ? availableStock(s, u, 'ammo') : 0
  return cost <= available ? requested : s.logistics ? Math.floor(available / 2) : 0
}

// §40.75. Even a lone suppression flight draws ammunition. Spend it once
// on the diverted crews. Keep them out of later volleys on other groups.
function divertLightFire(s: Game, who: Side, at: string, amount: number) {
  if (!amount) return
  const defenders = Object.values(s.units).filter(u => u.side === who && u.hex === at && u.status === 'active')
  for (const u of defenders.sort((a, b) => Number(restricted(a)) - Number(restricted(b)))) {
    let total = 0
    const light = aaBlocks(s, u).filter(b => !heavyAA(b.model))
    let crews = suppliedPoints(s, u, light.reduce((n, b) => n + b.points, 0))
    for (const b of light) {
      if (!amount || !crews) break
      const n = Math.min(b.points, crews, Math.ceil(amount / b.antiAir))
      const used = command(s).neutralized[u.id] ??= {}
      used[b.model] = n
      amount = Math.max(0, amount - n * b.antiAir)
      total += n
      crews -= n
    }
    if (total) draw(s, u, 'ammo', ammoCost(s, u, 'flak', total))
    if (!amount) break
  }
}

const battery = play('aircombat.battery', 'flak', 'both', '46.11, 46.26–27',
  z.strictObject({ unit: id, limit: count }), (s, actor, d) => {
    const u = unit(s, d.unit, actor)
    const strength = aaBlocks(s, u).reduce((n, b) => n + b.points, 0)
    check(strength && d.limit <= strength, '§46.11 Select a number of the unit’s current AA strength points')
    command(s).battery[u.id] = d.limit
  }, (s, actor) => air(s) && flying(s).some(p => p.side !== actor))

// An owner may choose a legal discrepancy for a unit before finding out
// whether the opposing scouts will actually reveal it.
const estimate = play('aircombat.estimate', 'airMission', 'both', '42.24',
  z.strictObject({ unit: id, offset: z.int().min(-2).max(2) }), (s, actor, d) => {
    const u = unit(s, d.unit, actor)
    check(u.toe + d.offset >= 0, '§42.24 Reported strength cannot be negative')
    command(s).estimates[u.id] = d.offset
  }, (s, actor) => air(s) && flying(s).some(p => p.side !== actor))

function groundFire(s: Game, who: Side, at: string, low: boolean, night: boolean) {
  let light = 0, heavy = 0
  const boxes = printed.rows.find(r => r.side === who && r.box === at.toLowerCase())
  if (boxes) {
    // §§41.85, 46, 50.2. Box AA is fixed heavy AA, but a box has finite
    // ammunition. Count each printed point as one crew in full logistics.
    const ammo = Object.values(s.depots).filter(d => d.hex === at && d.side === who && !['dummy', 'depot'].includes(d.kind))
      .reduce((sum, d) => sum + d.stock.ammo, 0)
    heavy = s.logistics ? Math.min(boxes.aa_points, Math.floor(ammo / 2)) : ammo >= 1 ? boxes.aa_points : 0
    if (heavy) drawAt(s, who, at, 'ammo', s.logistics ? 2 * heavy : 1)
  }
  for (const base of Object.values(s.registers.air.bases)) {
    if (low && base.side === who && base.hex === at && base.region === 'map' && capacity(s, base) > 0) light++
  }
  for (const u of Object.values(s.units)) {
    if (u.side !== who || u.status !== 'active' || u.hex !== at || (restricted(u) && !low)) continue
    const blocks = aaBlocks(s, u).map(b => {
      // The underlying flak chart deducts the total suppression itself.
      // Include the crews' nominal strength there without billing them twice.
      const used = night ? 0 : command(s).neutralized[u.id]?.[b.model] ?? 0
      light += used * b.antiAir
      return { ...b, points: b.points - used }
    })
    if (!blocks.length) continue
    const points = Math.min(command(s).battery[u.id] ?? u.toe, blocks.reduce((n, b) => n + b.points, 0))
    let portion = suppliedPoints(s, u, points)
    if (!portion) continue
    draw(s, u, 'ammo', ammoCost(s, u, 'flak', portion))
    // Mixed TOE strengths use their own AA ratings. Spend once per firing
    // counter in abstract supply, once per participating TOE in full supply.
    for (const block of blocks.sort((a, b) => b.antiAir - a.antiAir)) {
      const n = Math.min(portion, block.points)
      if (heavyAA(block.model)) heavy += n * block.antiAir
      else light += n * block.antiAir
      portion -= n
    }
  }
  return { light, heavy }
}

function observedRaid(s: Game, p: Plane) {
  const at = target(p)
  return atSite(s, at, p.flight!.night).some(q => q.side !== p.side && cap(q)) ||
    hostile(s, p.side, at).some(u => u.kind === 'sgsu' || aaBlocks(s, u).length)
}

function flak(s: Game) {
  const groups = new Map<string, Plane[]>()
  for (const p of flying(s)) {
    if (role(p) === 'suppression') continue
    if (s.phase === 'convoyBattle' && p.side !== 'cw') continue
    if (s.phase === 'maltaRaid' && p.side !== 'axis') continue
    const key = targetGroup(p)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(p)
  }
  const ordered = [...groups.values()].sort((a, b) => Number(a[0].flight!.night) - Number(b[0].flight!.night))
  for (const group of ordered) {
    const p = group[0]
    if (records(s).fired.includes(targetGroup(p))) continue
    const at = target(p), who = other(p.side)
    const ships: string[] = []
    let fixedLight = 0, fixedHeavy = 0, points = 0
    if (s.phase === 'convoyBattle') points = convoyAA(s, Number(at))
    else {
      if (s.phase === 'maltaRaid') {
        const b = records(s).malta.batteries[at]
        points = b ? b.light + b.heavy : 0
      } else {
        const ammo = groundFire(s, who, at, lowAttack(p), p.flight!.night)
        fixedLight = ammo.light
        fixedHeavy = ammo.heavy
        points = fixedLight + fixedHeavy
      }
      if (who === 'cw') {
        for (const ship of Object.values(s.registers.fleet.ships)) {
          if (ship.hex === at && !ship.crossing && ship.guns > 0 && ship.aa > 0) ships.push(ship.name)
        }
      } else if (at === 'C4807' && sanGiorgioReady(s)) ships.push('San Giorgio')
      for (const ship of ships) points += shipAA(s, ship)
    }
    if (!points) continue
    const rolls = [sequential(s)]
    if (!cap(p) && !lowAttack(p)) rolls.push(sequential(s))
    const visible = s.phase !== 'flak' || ships.length > 0 || fixedHeavy > 0 || observedRaid(s, p)
    issue(s, 'aircombat.flak', who, {
      against: p.id, fixedLight, fixedHeavy, ships, priority: shuffle(s, group), kill: rolls[0], abort: rolls[1],
    })
    const info = { kind: 'flak', at, rolls, points, result: records(s).last!.amount }
    report(s, { ...info, models: group.map(q => q.model) }, visible ? sides : [p.side])
    if (!visible) report(s, info, [who])
  }
}

function scouts(s: Game) {
  for (const p of flying(s)) {
    if (!active(p) || role(p) !== 'recon') continue
    const at = target(p), who = p.side
    const naval = s.phase === 'convoyRecon'
    const die = naval ? sequential(s) : roll(s)
    const reports: ({ unit: string, toe: number } | { dummy: true, toe: number })[] = []
    if (!naval) {
      const count = atSite(s, at, false).filter(q => q.side === who && role(q) === 'recon').length
      const quota = reconnaissance(count, die)
      const rank = (u: Unit) => u.kind === 'armor' ? 0 : u.kind === 'infantry' ? 1 : u.kind === 'gun' ? 2 : 3
      const enemy = reconnaissanceTargets(s, who, at, quota).sort((a, b) => rank(a) - rank(b) || byId(a, b))
      const dummy = s.registers.recon.dummies[at]
      if (dummy && dummy.side !== who) reports.push({ dummy: true, toe: 3 })
      for (const u of enemy) reports.push({ unit: u.id, toe: u.toe + (command(s).estimates[u.id] ?? 0) })
      if (quota !== 'all') reports.splice(quota)
    }
    issue(s, 'aircombat.recon', who, { at, roll: die, reports })
    report(s, { kind: naval ? 'navalRecon' : 'recon', at, rolls: [die], result: records(s).last!.amount }, [who])
  }
}

type Aim = { id: string, priority?: string[], repair?: boolean, protection?: number, dummy?: boolean }
const one = (key: string, present: boolean): Aim[] => present ? [{ id: key }] : []
const city = (s: Game, at: string) => cells.get(at)?.terrain === 'city' || !!s.registers.engineering.sites[at]?.city
const coast = (s: Game, at: string) => !!cells.get(at)?.coastal || !!s.registers.engineering.sites[at]?.coastal
const strafes = (p: Plane) => role(p) === 'strafing' || role(p) === 'dual'

function aims(s: Game, p: Plane): Aim[] {
  const f = p.flight!, at = f.target, goal = f.objective!
  const owner = other(p.side)
  const major = city(s, at)
  if (strafes(p) && (major || f.night)) return []
  if (fortLevel(s, at) >= 3 && ['personnel', 'truck', 'attachedTruck', 'flak', 'dump'].includes(goal)) return []
  if (role(p) !== 'strafing' && ['grounded', 'tank', 'pipeline'].includes(goal)) return []
  if (f.night && goal !== 'port' && !(goal === 'fort' && major) && !(['road', 'rail'].includes(goal) && coast(s, at))) return []
  if (['Tripoli', 'Gabes', 'Tripolitania', 'Tunis', 'Bizerta'].includes(at) &&
    (p.side !== 'cw' || !['port', 'airfield'].includes(goal))) return []
  const defenders = () => hostile(s, p.side, at).sort(byId)
  switch (goal) {
    case 'personnel': {
      if (major && fortLevel(s, at) > 1) return []
      const units = defenders().filter(u => personnel(s, u))
      if (strafes(p)) return units.filter(u => u.kind === 'infantry' || u.kind === 'engineer').map(u => ({id: u.id}))
      return units.map(u => ({ id: u.id, priority: [u.id] }))
    }
    case 'truck':
    case 'attachedTruck': {
      if ((major && fortLevel(s, at)) || (goal === 'attachedTruck' && role(p) !== 'strafing' && !p.capabilities.includes('dual'))) return []
      const trucks = defenders().filter(u => u.kind === 'truck' && firstLine(s, u) === (goal === 'attachedTruck'))
      if (goal === 'truck') return one(at, !!trucks.length)
      const hosts = new Set(trucks.map(u => s.registers.transport.trucks[u.id]?.host).filter((k): k is string => !!k))
      return [...hosts].map(id => ({ id }))
    }
    case 'tank': {
      if (p.side !== 'cw' || !/^hurricane(?:mk)?(?:ii|2)d/.test(airframe(p))) return []
      const options: Aim[] = []
      for (const u of defenders()) {
        const protection = counterProfile(s, u)?.protection
        if (protection && protection > 0) options.push({ id: u.id, protection })
      }
      if (s.registers.recon.dummies[at]?.side === owner) options.push({ id: at, dummy: true })
      return options
    }
    case 'flak': {
      if (s.phase === 'maltaRaid') {
        const b = records(s).malta.batteries[at]
        return one(at, !!b && b.light + b.heavy > 0)
      }
      const targets = defenders().filter(u => aaBlocks(s, u).length).map(u => u.id)
      return targets.length ? [{ id: at, priority: targets }] : []
    }
    case 'ship':
      return p.side === 'axis' ? Object.values(s.registers.fleet.ships)
        .filter(v => v.hex === at && !v.crossing && v.guns > 0).map(v => ({ id: v.name })) : []
    case 'dump':
      return Object.values(s.depots).filter(d => d.side === owner && d.hex === at).map(d => ({ id: d.id }))
    case 'airfield': case 'grounded':
      return Object.values(s.registers.air.bases).filter(b => b.side === owner && b.hex === at &&
        !['sicily', 'italy', 'crete'].includes(b.region) && (goal === 'grounded' ? b.region !== 'tripoli' : capacity(s, b) > 0))
        .map(b => ({ id: b.id }))
    case 'fort': {
      if (canDamageSite(s, at, 'fort')) return [{ id: at }]
      return canDamageSite(s, at, 'repair') ? [{ id: at, repair: true }] : []
    }
    case 'rail': case 'road': return one(at, canDamageSite(s, at, goal))
    case 'port': case 'mines':
      return portId.options.filter(key => {
        const port = portInfo(s, key)
        return port.hex === at && port.side === owner && (goal !== 'mines' || role(p) === 'mining')
      }).map(id => ({ id }))
    case 'pipeline': return one(at, role(p) === 'strafing' && pipelineAt(s, at) && railAt(s, at) !== 'built')
    case 'convoy': return one(at, s.phase === 'convoyBattle' && p.side === 'cw')
    default: return []
  }
}

// §3.62. Aircraft may choose a visible facility or ship. An attempt to
// identify a concealed counter by name would turn validation into scouting.
const select = play('aircombat.target', selecting, 'both', '3.62, 40.52–54, 41.12',
  z.strictObject({ flight: id, target: z.union([id, positive]) }), (s, actor, d) => {
    const planes = mission(s, actor, d.flight)
    const p = planes[0], goal = p.flight!.objective
    check(planes.every(strike) && goal, '§41.12 Select an active strike mission')
    if (typeof d.target === 'number') {
      check(['personnel', 'tank', 'attachedTruck', 'dump'].includes(goal), '§40.53 Choose a numbered target within the committed class')
    } else {
      const publicTarget = ['ship', 'port', 'mines'].includes(goal) ||
        (['airfield', 'grounded'].includes(goal) && cells.has(target(p)))
      check(publicTarget && aims(s, p).some(t => t.id === d.target), '§41.12 Target outside assigned mission')
    }
    command(s).targets[p.flight!.id] = d.target
  }, (s, actor) => air(s) && assigned(s, actor).some(strike))

function aim(s: Game, p: Plane): Aim | undefined {
  const specific = command(s).targets[p.flight!.id]
  const options = aims(s, p).sort(byId)
  if (typeof specific === 'number') return options[specific - 1]
  return specific ? options.find(t => t.id === specific) : options[0]
}

function exhausted(s: Game, p: Plane, reason: 'empty' | 'ineligible') {
  issue(s, 'aircombat.noTarget', p.side, { flight: p.flight!.id, reason })
  report(s, { kind: p.flight!.objective!, at: target(p), rolls: [], result: 0 }, [p.side])
}

function hit(s: Game, group: Plane[], choice: Aim, goal: Objective) {
  const p = group[0], at = target(p)
  const shots = group.filter(strafes)
  const rollBomb = goal !== 'mines' && (goal === 'port' || group.some(q => role(q) !== 'strafing'))
  const bomb = rollBomb ? sequential(s) : undefined
  const strafe = shots.length && goal !== 'port' ? sequential(s) : undefined
  const rolls: number[] = []
  if (goal === 'mines') rolls.push(roll(s))
  if (strafe && (goal === 'grounded' || goal === 'tank')) {
    const tac = shots.reduce((n, q) => n + q.tacAir, 0)
    const n = strafing(tac, strafe, strafeShift(goal, fortLevel(s, at)))
    for (let i = 0; i < n; i++) rolls.push(roll(s))
  }
  let losses = choice.priority ?? []
  if (goal === 'grounded' || goal === 'airfield') {
    losses = shuffle(s, rosterValues(s.registers.air.planes).filter(x => x.base === choice.id && grounded(x)))
  }
  const named = ['port', 'mines', 'ship', 'airfield', 'grounded', 'attachedTruck', 'dump', 'tank', 'personnel'].includes(goal)
  const defenderSees = observedRaid(s, p)
  issue(s, 'aircombat.strike', p.side, {
    planes: group.map(planeId), target: named && !choice.dummy ? choice.id : undefined,
    roll: bomb, strafe, dice: rolls, priority: losses, repair: !!choice.repair, protection: choice.protection,
    majorCity: city(s, at), coastal: coast(s, at),
  })
  const result = records(s).last!.amount
  const info = { kind: goal, at, rolls: [...(bomb ? [bomb] : []), ...(strafe ? [strafe] : []), ...rolls], result }
  report(s, { ...info, models: group.map(q => q.model) }, [p.side])
  report(s, defenderSees ? { ...info, models: group.map(q => q.model) } : info, [other(p.side)])
}

function strikes(s: Game) {
  // Group by the actual target before rolling, not by assignment name.
  // Torpedo attacks against a fleet ship have a separate weapons row.
  const raids = new Map<string, { planes: Plane[], aim: Aim, objective: Objective }>()
  const planes = flying(s).filter(strike).sort((a, b) => Number(a.flight!.night) - Number(b.flight!.night) || byId(a, b))
  for (const night of [false, true]) {
    raids.clear()
    for (const p of planes) {
      if (!active(p) || p.flight!.night !== night) continue
      const choice = aim(s, p)
      if (!choice) { exhausted(s, p, 'empty'); continue }
      const goal = p.flight!.objective!
      const separate = goal === 'ship' && role(p) === 'torpedo'
      const key = JSON.stringify([p.side, target(p), goal, choice.id, separate])
      if (!raids.has(key)) raids.set(key, { planes: [], aim: choice, objective: goal })
      raids.get(key)!.planes.push(p)
    }
    for (const { planes: raid, aim: choice, objective } of raids.values()) {
      const size = objective === 'mines' ? 6 : raid.length
      for (let i = 0; i < raid.length; i += size) {
        const group = raid.slice(i, i + size).filter(active)
        if (!group.length) continue
        // Other simultaneous raids can have eliminated the last target, or
        // AA can leave fewer than six aircraft to lay a mine.
        const current = aims(s, group[0]).find(t => t.id === choice.id)
        if (group.length < size || !current) {
          for (const p of group) if (active(p)) exhausted(s, p, 'ineligible')
        } else hit(s, group, current, objective)
      }
    }
  }
}

export const aircombat: PlayPack = {
  plays: [intercept, patrol, jettison, battery, estimate, select, reallocate, divert],
  enter(s) {
    if (!air(s)) return
    if (s.phase === 'airDesignation') delete s.world!.aircombat
    if (selecting.includes(s.phase) || s.phase === 'convoyLanes') command(s).targets = {}
    if (s.phase === 'airReturn') command(s).drop = {}
    if (planning.includes(s.phase)) {
      const r = command(s)
      r.patrol = {}
      r.drop = {}
      r.battery = {}
      r.estimates = {}
      r.neutralized = {}
      r.intercept = {}
    }
  },
  auto(s) {
    if (!air(s)) return
    switch (s.phase) {
      case 'maltaRaid': case 'convoyBattle':
        dogfights(s)
        suppress(s)
        flak(s)
        strikes(s)
        break
      case 'convoyRecon': scouts(s); break
      case 'airCombat': case 'airReturn': dogfights(s); break
      case 'suppression': suppress(s); break
      case 'flak': flak(s); break
      case 'airMission': scouts(s); strikes(s); break
    }
  },
}
