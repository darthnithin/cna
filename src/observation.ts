/**
 * The agent boundary, §§3.6, 4.25. Build from explicit grants. Never send the
 * Game, the random stream, or an unfiltered world or register to a commander.
 */
import { rosterValues } from './rosters.ts'
import { copyView } from './copy.ts'
import { other, type Game, type Side, type Unit } from './model.ts'
import { check } from './rules.ts'
import { capacity } from './rules/air.ts'
import { cap } from './rules/aircombat.ts'
import { armorTargets } from './rules/combat.ts'
import { isReplacement } from './rules/forces.ts'
import { dumpRoom } from './rules/supply.ts'
import { firstLine } from './rules/transport.ts'
import { airScheduleView } from './setup/air-arrivals.ts'
import { openingAreas } from './setup/deployment.ts'
import { brevityPlacements } from './play/brevity.ts'
import { openingFacilities } from './setup/skies.ts'
import { counterBlocks } from './setup/oa.ts'
import { flightCounter } from './play/air.ts'
import { barrageTargets, fallbackWindow } from './play/combat.ts'
import { reconView } from './play/recon.ts'
import { shippingView } from './play/shipping.ts'
import { boardIndex } from './world/board.ts'
import { cells } from './world/map.ts'

function select<T>(record: Record<string, T>, include: (id: string, row: T) => boolean) {
  const result: Record<string, T> = Object.create(null)
  for (const id of Object.keys(record)) if (include(id, record[id])) result[id] = record[id]
  return result
}
function project<T, U>(record: Record<string, T>, show: (row: T, id: string) => U) {
  const result: Record<string, U> = Object.create(null)
  for (const id of Object.keys(record)) result[id] = show(record[id], id)
  return result
}
const unique = (values: string[]) => [...new Set(values)].sort()
const atSea = (s: Game) => new Set(Object.values(s.registers.fleet.ships).map(v => v.passenger).filter(Boolean))
const onMap = (at: string) => cells.has(at)
const handlesParty = (g: Game['registers']['prisoners']['parties'][string], actor: Side) =>
  g.state === 'escaped' ? g.side === actor : g.side !== actor

/** Only uncombined, exposed counters have a face on the map. Neither an
 * attachment nor a truck point inside a formation has a face (§§4.25, 53). */
function opposingMap(s: Game, actor: Side) {
  const { forces, prisoners, breakdown, transport, recon, air } = s.registers
  const embarked = atSea(s)
  const units: Pick<Unit, 'id' | 'hex' | 'side' | 'kind' | 'stacking'>[] = []
  const convoys: string[] = []
  const guards: string[] = []
  const abandoned: string[] = []
  for (const u of rosterValues(s.units)) {
    const { id, hex, kind, side, stacking } = u
    if (side === actor || !onMap(hex) || isReplacement(s, u)) continue
    if (transport.abandoned[id]) {
      abandoned.push(hex)
      continue
    }
    if (u.status !== 'active' || embarked.has(id)) continue
    if (s.units[forces.attached[id]]?.status === 'active' || recon.raiders[id]?.hidden || recon.escort?.sas === id) continue
    if (prisoners.guards[id]) guards.push(hex)
    else if (kind === 'truck') {
      if (!firstLine(s, u) && transport.trucks[id]?.duty !== 'supply') convoys.push(hex)
    } else units.push({ id, hex, side, kind, stacking })
  }
  // Locations and counter types only. A sequential ID can itself encode
  // the contents of a marker, weapon model, dummy status or truck class.
  const wrecks = Object.values(breakdown.markers).filter(m => m.side !== actor && onMap(m.hex))
  const depots = Object.values(s.depots).filter(d => d.side !== actor && onMap(d.hex))
    .map(d => d.hex).sort()
  const bases = Object.values(air.bases).filter(b => b.side !== actor && onMap(b.hex))
    .map(b => ({ id: b.id, hex: b.hex, kind: b.kind, level: capacity(s, b) }))
  // §§3.62, 20.42. A replacement marker exists even when the temporary
  // defender used for combat is absent. Do not expose its class or lot ID.
  const replacements = Object.values(forces.lots).filter(l =>
    l.side !== actor && l.state === 'landed' && l.kind !== 'truck' && l.quantity > 0 && onMap(l.hex))
  return {
    units, depots, bases, convoys: unique(convoys), guards: unique(guards), abandoned: unique(abandoned),
    replacements: unique(replacements.map(l => l.hex)),
    breakdowns: unique(wrecks.filter(m => !m.destroyed).map(m => m.hex)),
    destroyedTanks: unique(wrecks.filter(m => m.destroyed).map(m => m.hex)),
    prisoners: unique(Object.values(prisoners.parties).filter(g => !handlesParty(g, actor) && onMap(g.hex)).map(g => g.hex)),
    camps: Object.keys(prisoners.camps).filter(h => onMap(h) && prisoners.camps[h] !== actor).sort(),
  }
}

function forcesView(s: Game, actor: Side, owns: (id: string) => boolean) {
  const f = s.registers.forces
  return {
    newcomers: f.newcomers.filter(owns), changed: select(f.changed, owns), profiles: select(f.profiles, owns),
    assigned: select(f.assigned, owns), attached: select(f.attached, owns), substitutes: f.substitutes.filter(owns),
    displaced: f.displaced.filter(owns), former: select(f.former, owns), absorbed: select(f.absorbed, owns),
    cadre: select(f.cadre, owns),
    training: select(f.training, owns), held: select(f.held, owns), withdrawn: select(f.withdrawn, owns),
    forfeited: f.forfeited.filter(owns), sabratha: f.sabratha.filter(owns),
    splits: f.splits.filter(r => owns(r.first)), stopped: f.stopped.filter(owns),
    withdrawals: f.withdrawals.filter(r => owns(r.unit)), rebuild: select(f.rebuild, owns),
    upgraded: f.upgraded.filter(owns), guns: select(f.guns, owns),
    pools: select(f.pools, (_, row) => row.side === actor), lots: select(f.lots, (_, row) => row.side === actor),
    transit: select(s.world?.forces?.transit ?? {}, id => f.lots[id]?.side === actor),
    pending: s.world?.landTrack?.pending.filter(entry => entry.side === actor) ?? [],
    ...(actor === 'axis' ? { releaseTripoli: f.releaseTripoli, releaseQuota: f.releaseQuota, diverted: f.diverted }
      : { released: f.released }),
  }
}

function movementView(s: Game, actor: Side, owns: (id: string) => boolean) {
  const m = s.registers.movement
  const active = s.phasing === actor
  // §10.16 grants the answer to the ZOC question only at an occupied
  // friendly hex. Do not expose the raw defensive score or battalion count.
  const contact: Record<string, string[]> = {}
  if (active && s.phase === 'movement') {
    const index = boardIndex(s)
    const embarked = atSea(s)
    for (const u of rosterValues(s.units)) {
      if (u.side !== actor || u.status !== 'active' || u.kind === 'raider' || !onMap(u.hex) || u.hex in contact) continue
      if (m.transit[u.id] || embarked.has(u.id) || s.registers.recon.escort?.sas === u.id) continue
      contact[u.hex] = index.zocs(u.hex, other(actor)).map(z => z.hex)
    }
  }
  return {
    profiles: select(m.profiles, owns), markers: select(m.markers, owns), transit: select(m.transit, owns),
    transited: m.transited.filter(owns), eligible: m.eligible.filter(owns), advances: active ? m.advances : [],
    probes: select(m.probes, owns), contact,
    progress: project(select(m.progress, owns), p => ({
      cp: p.cp, stopped: p.stopped, near: p.near, zones: active ? p.zones.map(z => z.hex) : [],
    })),
    hold: project(select(m.hold, (_, h) => h.units.some(owns)), h => ({
      units: h.units.filter(owns), assault: h.assault?.filter(owns) ?? [], fired: h.fired,
    })),
    trigger: s.phase === 'reaction' && m.trigger ? {
      hex: s.units[m.trigger.mover]?.hex ?? null, declared: m.trigger.declared,
      adjacent: m.trigger.adjacent.filter(owns), ground: m.trigger.ground.filter(owns),
      ...(actor === 'axis' && !active ? { rommel: m.trigger.rommel } : {}),
    } : null,
  }
}

function combatView(s: Game, actor: Side, owns: (id: string) => boolean) {
  const c = s.registers.combat
  // The last defender's orders outlive its turn in the engine. Once the
  // phasing side changes, that old stand order belongs to a different side.
  const policy = ['forcePlan', 'antiArmor', 'assault'].includes(s.phase) ? s.world?.combatOrders : undefined
  return {
    profiles: select(c.profiles, owns), positions: select(c.positions, owns),
    charged: select(c.charged, owns), received: select(c.received, owns), penalized: c.penalized.filter(owns),
    debited: c.debited.filter(owns), halfAmmo: select(c.halfAmmo, k => k.startsWith(actor + ':')),
    pinned: c.pinned.filter(owns), retreated: c.retreated.filter(owns),
    // The internal target and the truck loss order point into the enemy
    // order of battle even on *our own* barrage records (R-182, R-188).
    barrages: c.barrages.filter(b => b.side === actor).map(({ at, guns, ships, raw, actual }) =>
      ({ at, guns, ships, raw, actual })),
    barrageTargets: barrageTargets(s, actor),
    forces: c.forces.filter(f => f.side === actor), submitted: !!policy?.submitted.includes(actor),
    priorities: policy?.priorities[actor] ?? [], stand: s.phasing === actor ? [] : policy?.stand ?? [],
    damage: s.phase === 'antiArmor' ? c.damage.filter(d => d.victim === actor)
      .map(d => ({ ...d, targets: armorTargets(s, d.target, actor) })) : [],
    assaultTargets: s.phase === 'assault' ? c.assaultTargets : [],
    fallback: fallbackWindow(s) === actor ? { target: c.pending!.target, hexes: c.pending!.retreat } : null,
    reports: s.world?.combatReports ?? [],
  }
}

function worksView(s: Game, actor: Side, owns: (id: string) => boolean) {
  const w = s.registers.engineering
  // ensureSite() materializes cells on first use. Exposing empty entries
  // could reveal a construction order solely because its target was read.
  const visible = select(w.sites, (hex, site) =>
    (onMap(hex) || (actor === 'axis' && hex === 'Tripoli')) && Boolean(site.fort || site.road ||
      site.rail || site.mine || site.repair || site.air || site.boat))
  // Setup creates mine sites in a secret order. A JSON object's property
  // order must not distinguish a real counter from a dummy either.
  const sites = Object.fromEntries(Object.keys(visible).sort().map(hex => [hex, visible[hex]]))
  return {
    sites: project(sites, ({ fort, road, rail, mine, repair, air, boat }) => ({
      fort, road, rail, repair, air, boat,
      mine: mine && mine.side !== actor && !mine.revealed ? { side: mine.side, revealed: false } : mine,
    })),
    profiles: select(w.profiles, owns), projects: select(w.projects, (_, p) => p.side === actor),
    railhead: w.railhead, clearers: select(w.clearers, owns),
    salvage: w.salvage.filter(lot => lot.side === actor),
  }
}

function supplyView(s: Game, actor: Side, owns: (id: string) => boolean) {
  const r = s.registers.supply
  const ownDepot = (id: string) => s.depots[id]?.side === actor
  const sites = new Set(Object.values(s.depots).filter(d => d.side === actor).map(d => d.hex))
  return {
    sites: select(r.sites, h => sites.has(h)), excess: select(r.excess, ownDepot),
    room: project(select(s.depots, ownDepot), d => ({
      fuel: dumpRoom(s, d, 'fuel'), ammo: dumpRoom(s, d, 'ammo'),
      water: dumpRoom(s, d, 'water'), stores: dumpRoom(s, d, 'stores'),
    })),
    origins: select(r.origins, owns), fuelPaid: select(r.fuelPaid, owns),
    emergencies: select(r.emergencies, (_, side) => side === actor), mustRetreat: select(r.mustRetreat, owns),
    captured: r.captured.filter(ownDepot), attempted: r.attempted.filter(ownDepot),
    received: r.received[actor], dummies: r.dummies[actor],
  }
}

function rationsView(s: Game, actor: Side, owns: (id: string) => boolean) {
  const r = s.registers.rations
  // §§52.14–16. A missing entry means no *known* adverse marker. Do not
  // publish that an undiscovered well was drawn, failed, or even looked up.
  const adverseKnown = (w: typeof r.wells[string]) => !w.secretTo || w.secretTo === actor
  const known = select(r.wells, (_, w) => (adverseKnown(w) && (w.poisoned || w.depleted)) ||
    w.drawnBy === actor || w.failedBy === actor || !!(w.sweetener && owns(w.sweetener)))
  return {
    units: select(r.units, owns), pipes: r.pipes, owners: r.owners, broken: r.broken,
    project: r.projects[actor] ?? null,
    wells: project(known, w => ({
      kind: w.kind, depleted: adverseKnown(w) && w.depleted, poisoned: adverseKnown(w) && w.poisoned,
      drawn: w.drawnBy === actor && !!w.drawn, failed: w.failedBy === actor && w.failed,
      sweetener: w.sweetener && owns(w.sweetener) ? w.sweetener : null,
    })),
  }
}

function transportView(s: Game, actor: Side, owns: (id: string) => boolean) {
  const t = s.registers.transport
  const ownLoad = (id: string) => owns(id) || s.depots[id]?.side === actor || s.registers.forces.lots[id]?.side === actor
  return {
    trucks: select(t.trucks, owns), mounts: select(t.mounts, owns), routes: select(t.routes, owns),
    stranded: t.stranded.filter(c => c.side === actor), abandoned: select(t.abandoned, owns),
    batches: t.batches.filter(b => ownLoad(b.depot)), starts: t.starts && select(t.starts, ownLoad),
    rail: t.rail[actor], carried: select(t.carried, ownLoad), airlift: t.airlift.includes(actor),
    ...(actor === 'axis' ? {
      axisTrack: t.axisTrack, railStocks: t.railStocks, rollingStock: t.rollingStock, activated: t.activated,
    } : {}),
  }
}

function breakdownView(s: Game, actor: Side, owns: (id: string) => boolean) {
  const b = s.registers.breakdown
  const markers = select(b.markers, (_, m) => m.side === actor)
  const wear = select(b.wear, (key, t) => t.component ? owns(t.component.unit) :
    t.replacement ? s.registers.forces.lots[key.slice(3)]?.side === actor : owns(key))
  return {
    profiles: select(b.profiles, owns), wear: project(wear, ({ threatened, ...record }) => record),
    markers, depleted: b.depleted.filter(owns), crews: select(b.crews, owns), towed: b.towed.filter(owns),
    resting: b.resting.filter(owns), returns: select(b.returns, owns),
    claimed: select(b.claimed, key => !!markers[key]),
    jobs: b.jobs.filter(j => j.parts.length && j.parts.every(p => markers[p.marker])),
  }
}

function prisonerView(s: Game, actor: Side, owns: (id: string) => boolean) {
  const p = s.registers.prisoners
  const privateParties = select(p.parties, (_, g) => handlesParty(g, actor))
  return {
    // R-145. A count at hand-over is public. After that only the commander
    // currently responsible for the party may see its changing strength.
    parties: project(privateParties, g => ({
      id: g.id, side: g.side, hex: g.hex, state: g.state, points: g.points, italian: g.italian,
      cp: g.cp, watered: g.watered, moved: g.moved, origin: owns(g.origin) ? g.origin : null,
    })),
    guards: select(p.guards, owns), camps: select(p.camps, (_, side) => side === actor),
    meals: p.meals[actor], transfers: s.world?.prisonerTransfers ?? [],
  }
}

function fleetView(s: Game, actor: Side, owns: (id: string) => boolean) {
  const f = s.registers.fleet
  // Both armies' land batteries share a ledger after barrage planning.
  const landGuns = f.landGuns.filter(owns)
  if (actor === 'axis') return {
    boats: f.boats, aboard: f.aboard, chariot: f.chariot, attempts: f.attempts, plotted: f.plotted,
    damage: f.damage, shore: f.shore, sanGiorgioFired: f.sanGiorgioFired, sanGiorgioTarget: f.sanGiorgioTarget,
    shoreGuns: f.shoreGuns.filter(owns), salvo: select(f.salvo, owns), landGuns,
    // §12.23. Ships are identified, but a plotted deployment is secret.
    enemyShips: s.phase === 'fleetAssignment' ? [] : Object.values(f.ships).filter(v => v.guns && !v.crossing)
      .map(({ name, hex }) => ({ name, hex })),
  }
  return {
    ships: f.ships, origins: select(f.origins, owns), ready: select(f.ready, owns),
    barrageCp: select(f.barrageCp, owns), landGuns,
    transports: f.transports, supplyRun: f.supplyRun, received: f.received,
    enemyBoats: Object.values(f.boats).filter(b => onMap(b.hex)).map(({ id, hex }) => ({ id, hex })),
  }
}

function visibleFlights(s: Game, actor: Side) {
  const { air } = s.registers
  type Contact = { target: string, night: boolean, classes: string[], raids: string[] }
  const contacts = new Map<string, Contact>()
  if (!s.air || !['airDeployment', 'airCombat', 'suppression', 'flak', 'airMission', 'airReturn'].includes(s.phase)) return []
  const defended = new Set(rosterValues(s.units).filter(u => u.side === actor && u.status === 'active' &&
    (u.kind === 'sgsu' || counterBlocks(s, u).some(b => b.antiAir > 0 && b.points > 0))).map(u => u.hex))
  const patrols = new Set<string>()
  const planes = rosterValues(air.planes)
  for (const p of planes) {
    const f = p.flight
    if (p.side === actor && f?.status === 'flying' && f.theater === 'support' && cap(p)) {
      patrols.add(f.target + ':' + f.night)
    }
  }
  function mark(target: string, night: boolean, kind: string, strike: string | null) {
    const key = target + ':' + night
    const contact: Contact = contacts.get(key) ?? { target, night, classes: [], raids: [] }
    // §3.62 grants an unprotected land target the type of raid alone.
    if (strike && !defended.has(target) && !patrols.has(key)) contact.raids.push(strike)
    else contact.classes.push(kind)
    contacts.set(key, contact)
  }
  // §§34.73–74, 37.13, 40.27. One class counter persists regardless of
  // casualties. Exact contacts belong to encounter reports, never this list.
  if (s.phase !== 'airDeployment' && s.world?.deployedClasses) {
    for (const c of s.world.deployedClasses) {
      if (c.side !== actor && onMap(c.target)) mark(c.target, c.night, c.kind, c.strike)
    }
  } else {
    for (const p of planes) {
      const f = p.flight
      if (p.side === actor || f?.theater !== 'support' || f.status !== 'flying' || !onMap(f.target)) continue
      if (s.phase === 'airDeployment' && f.mission === 'scramble') continue
      const { kind, strike } = flightCounter(p)
      mark(f.target, f.night, kind, strike)
    }
  }
  return [...contacts.values()].map(c => ({ ...c, classes: unique(c.classes), raids: unique(c.raids) }))
    .sort((a, b) => a.target < b.target ? -1 : a.target > b.target ? 1 : +a.night - +b.night)
}

function airCombatView(s: Game, actor: Side, owns: (id: string) => boolean) {
  const { air, aircombat } = s.registers
  const orders = s.world?.aircombat
  const flights = new Set(rosterValues(air.planes).filter(p => p.side === actor).map(p => p.flight?.id))
  const ownFlight = (id: string) => flights.has(id)
  return {
    patrol: select(orders?.patrol ?? {}, ownFlight), intercept: select(orders?.intercept ?? {}, ownFlight),
    targets: select(orders?.targets ?? {}, ownFlight), drop: select(orders?.drop ?? {}, id => air.planes[id]?.side === actor),
    battery: select(orders?.battery ?? {}, owns), estimates: select(orders?.estimates ?? {}, owns),
    reports: orders?.reports[actor] ?? [], recon: aircombat.recon.filter(r => r.side === actor),
    ...(actor === 'cw' ? { malta: aircombat.malta } : {}),
  }
}

function airView(s: Game, actor: Side, owns: (id: string) => boolean) {
  const a = s.registers.air
  const base = (id: string) => a.bases[id]?.side === actor
  const ownSquad = (id: string) => a.squadrons[id]?.side === actor
  const planes = select(a.planes, (_, p) => p.side === actor)
  const flights = new Set(Object.values(planes).map(p => p.flight?.id))
  return {
    schedule: airScheduleView(s, actor),
    earnedAces: !!s.world?.earnedAces,
    ...(s.phase === 'setup' ? { facilities: openingFacilities(s, actor) } : {}),
    bases: project(select(a.bases, base), b => ({
      ...b, level: capacity(s, b), departures: b.departures.filter(ownSquad),
      landings: b.landings.filter(ownSquad), providers: b.providers.filter(ownSquad),
    })),
    squadrons: select(a.squadrons, ownSquad), planes, pilots: select(a.pilots, (_, p) => p.side === actor),
    attempts: select(a.attempts, ownSquad), threats: a.threats.filter(base),
    routes: select(s.world?.airRoutes ?? {}, id => flights.has(id)),
    diversions: select(s.world?.airDiversions ?? {}, id => !!planes[id]),
    captured: project(select(a.captured, (_, c) => c.by === actor), ({ after, plane }) => ({
      after, id: plane.id, base: plane.base, model: plane.model, kind: plane.kind,
    })),
    drops: select(a.drops, owns), delivered: a.delivered.filter(d => d.side === actor),
    // A stage-opening load can subsequently be captured or destroyed.
    freight: select(a.freight, (id, d) => d.side === actor && s.depots[id]?.side === actor),
    replacements: select(a.replacements, id => s.registers.forces.lots[id]?.side === actor),
    deployment: select(a.deployment, owns),
    repairedBases: a.repairedBases.filter(base), enemyFlights: visibleFlights(s, actor),
    ...(actor === 'axis' ? { maltaUses: a.maltaUses, commitment: a.commitment } : { suez: a.suez }),
  }
}

function registerGrants(s: Game, actor: Side, owns: (id: string) => boolean) {
  const { command } = s.registers
  return {
    oa: () => project(select(s.registers.oa ?? {}, owns), (entry, id) => ({
      code: entry.code, holdings: counterBlocks(s, s.units[id]),
    })),
    forces: () => forcesView(s, actor, owns),
    movement: () => movementView(s, actor, owns),
    combat: () => combatView(s, actor, owns),
    engineering: () => worksView(s, actor, owns),
    supply: () => supplyView(s, actor, owns),
    rations: () => rationsView(s, actor, owns),
    transport: () => transportView(s, actor, owns),
    breakdown: () => breakdownView(s, actor, owns),
    prisoners: () => prisonerView(s, actor, owns),
    fleet: () => fleetView(s, actor, owns),
    command: () => actor === 'axis' ? command : {
      hex: s.rommel === 'present' && command.hex && onMap(command.hex) ? command.hex : null,
    },
    air: () => airView(s, actor, owns),
    aircombat: () => airCombatView(s, actor, owns),
    recon: () => reconView(s, actor),
    shipping: () => shippingView(s, actor),
  }
}

type Grants = ReturnType<typeof registerGrants>
export type ViewRegister = keyof Grants
/** Wire names only. The functions and the unfiltered registers remain private. */
export const viewRegisters = Object.freeze([
  'oa','forces','movement','combat','engineering','supply','rations','transport',
  'breakdown','prisoners','fleet','command','air','aircombat','recon','shipping',
] as const satisfies readonly ViewRegister[])
type Ledgers = { [P in ViewRegister]: ReturnType<Grants[P]> }
// A literal tuple guarantees its named ledgers. A dynamic list (even a
// one-element tuple containing a union) may omit any individual ledger.
type NamesKey<List, Key> = List extends readonly [infer Head, ...infer Tail]
  ? [Head] extends [Key] ? true : NamesKey<Tail, Key> : false
type Selection<List extends readonly ViewRegister[] | undefined> = List extends readonly ViewRegister[]
  ? Partial<Pick<Ledgers, List[number]>> & {
      [P in List[number] as NamesKey<List, P> extends true ? P : never]: Ledgers[P]
    }
  : Ledgers

/** Public clock and board, plus one side's ledgers. Return detached
 * data with the same value semantics as the view sent over stdin. */
export function observe<const List extends readonly ViewRegister[] | undefined = undefined>(
  s: Game, actor: Side, include?: List,
) {
  check(actor === 'axis' || actor === 'cw', 'A player view requires a side')
  check(s.world, 'A player view requires a deployed game')
  const owns = (id: string) => s.units[id]?.side === actor
  const grants = registerGrants(s, actor, owns)
  // Enumerate only the existing grants, in protocol order. Caller-supplied
  // names cannot select a private register or arbitrary game property.
  const names = Object.keys(grants) as ViewRegister[]
  const registers = Object.fromEntries(names.filter(k => !include || include.includes(k))
    .map(k => [k, grants[k]()])) as Selection<List>
  const view = {
    actor, scenario: s.scenario, mode: s.mode, air: s.air, logistics: s.logistics,
    turn: s.turn, stage: s.stage, phase: s.phase, initiative: s.initiative, first: s.first,
    phasing: s.phasing, repeat: s.repeat, weather: s.weather, railClosure: s.railClosure,
    pending: s.pending, confirmed: s.confirmed, result: s.result, rommel: s.rommel,
    control: s.world.control, railControl: s.world.railControl ?? {},
    ...(s.scenario === 'brevity' ? { unplaced: brevityPlacements(s, actor) } : {}),
    ...(s.phase === 'setup' ? {
      deployment: openingAreas(s, actor), openingSupplies: s.world.openingSupplies?.[actor] ?? [],
    } : {}),
    units: select(s.units, owns), depots: select(s.depots, (_, d) => d.side === actor),
    enemy: opposingMap(s, actor),
    registers,
  }
  return copyView(view)
}

export type Observation = ReturnType<typeof observe<undefined>>

/** Read the caller's selection before taking a committed position. Keep
 * the no-argument overload last for existing ReturnType<Port['view']> users. */
export function playerView(current: () => Game, actor: Side) {
  function view<const List extends readonly ViewRegister[] | undefined>(include: List): ReturnType<typeof observe<List>>
  function view(): Observation
  function view(include?: readonly ViewRegister[]) {
    const names = include && [...include]
    return observe(current(), actor, names)
  }
  return view
}
