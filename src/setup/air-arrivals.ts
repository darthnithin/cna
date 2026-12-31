/** §§34.8, 35, 43. Routine orders for both air staffs. The clock, chart
 * cells, actual local capacity and owned squadrons determine what enters. */
import { editSquadrons, rosterValues } from '../rosters.ts'
import type { Game, Side } from '../model.ts'
import type { AirBase, Plane } from '../rules/air.ts'
import { canCommission, capacity, fighter } from '../rules/air.ts'
import { calendar, index } from '../calendar.ts'
import { issue } from '../registry.ts'
import { pair } from '../random.ts'
import { check } from '../rules.ts'
import { place } from '../world/map.ts'
import { table } from './scenario.ts'
import { aircraftCard, fixedBase } from './skies.ts'

type Nation = Plane['nation']
type Squadron = Game['registers']['air']['squadrons'][string]
type Card = ReturnType<typeof aircraftCard>
type Duty = 'cap' | 'bombing' | 'recon'
type Line = { aircraft_id: string, count: number | null, mark?: '*' | '†' }
type Return = { squadrons: number, role: Duty, mark?: '*' | '**' | '†' | '‡' }
type Period = { game_turns: { from: number, to: number }, arrivals: Line[], withdrawals?: Return[] }
type Arrival = { model: string, count: number, torpedo?: boolean }
type Awaiting = Arrival & { turn: number }
type Obligation = { turn: number, role: Duty, special?: 'heavy' | 'beaufighter' }
type PilotTable = {
  nation: 'cw' | 'it' | 'de', from: string, to: string,
  rows: { dice: number, pilots: number[] }[],
  fixed?: { game_turn: number, rating: number }[]
}
type Roster = {
  turn: number, nation: Nation, dice: [number, number], pilots: number[]
}
interface AirSchedule {
  stage: number, withdrawalTurn: number, serial: number, group: number,
  scheduled: Record<Side, number>, received: Record<Side, number>,
  waiting: Awaiting[], maltaMonth: string, maltaCount: number,
  pilots: Roster[], unassigned: { nation: Nation, rating: number, id: string }[],
  due: Obligation[], withdrawn: (Obligation & {
    removed: number, squadron: string, planes: number, pilots: number
  })[]
}
declare module '../model.ts' { interface World { airSchedule?: AirSchedule } }

const nationalities = { cw: 'cw', de: 'german', it: 'italian' } as const
const sideOf = (nation: Nation): Side => nation === 'cw' ? 'cw' : 'axis'
const monthly = (turn: number) => {
  const { year, month } = calendar(turn)
  return year + '-' + String(month).padStart(2, '0')
}
const ceilings = (turn: number, q: Squadron, b: AirBase) =>
  b.region === 'malta' ? 18 : q.nation === 'cw' && turn >= 39 ? 24 : q.nation === 'italian' ? 12 : 16
const water = (b: AirBase) => b.kind === 'basin' || b.kind === 'alighting'
const centers = new Set([...place('alexandria'), ...place('cairo')])
const medBomber = (model: string) => /^aircraft:de:(he-111|ju-88d|fw-200-c)$/.test(model)
const beaufighter = (model: string) => model.startsWith('aircraft:cw:beaufighter-')
const schedule = (side: Side) =>
  table(side === 'cw' ? 'air-reinforcement-schedule' : 'axis-air-reinforcement-schedule').rows as Period[]
const period = (side: Side, turn: number) =>
  schedule(side).find(r => r.game_turns.from <= turn && r.game_turns.to >= turn)

function ledger(s: Game): AirSchedule {
  return s.world!.airSchedule ??= {
    stage: -1, withdrawalTurn: -1, serial: 0, group: 0,
    scheduled: { cw: 0, axis: 0 }, received: { cw: 0, axis: 0 },
    waiting: [], maltaMonth: '', maltaCount: 0, pilots: [], unassigned: [],
    due: [], withdrawn: [],
  }
}

/** The printed example divides the month's *whole force* evenly. Deal
 * successive planes across the weeks, continuing across model boundaries.
 * This keeps every model and each week's total within one of its peers. */
export function airManifest(side: Side, turn: number): Arrival[] {
  const row = period(side, turn)
  if (!row) return []
  const weeks = row.game_turns.to - row.game_turns.from + 1
  const week = turn - row.game_turns.from
  const lots: Arrival[] = []
  let position = 0
  function deal(model: string, number: number, torpedo?: boolean) {
    const first = (week - position % weeks + weeks) % weeks
    const count = Math.ceil((number - first) / weeks)
    if (count > 0) lots.push({ model, count, ...(torpedo === undefined ? {} : { torpedo }) })
    position += number
  }
  for (const line of row.arrivals) {
    // The Axis chart prints the letter B for a BR.20 quantity (GT 63–66).
    if (line.count === null) continue
    if (line.mark) {
      const marked = line.mark === '*' ? 6 : 12
      check(line.count >= marked, '§34.87 More torpedo bombers than aircraft')
      deal(line.aircraft_id, marked, true)
      deal(line.aircraft_id, line.count - marked, false)
    } else deal(line.aircraft_id, line.count)
  }
  return lots
}

function members(s: Game): Map<string, Plane[]> {
  const map = new Map<string, Plane[]>()
  for (const p of rosterValues(s.registers.air.planes)) {
    if (!map.has(p.squadron)) map.set(p.squadron, [])
    map.get(p.squadron)!.push(p)
  }
  return map
}

function fulfills(p: Plane, o: Obligation) {
  if (p.temporary || p.damage !== null || p.flight) return false
  if (o.special === 'beaufighter' && !beaufighter(p.model)) return false
  if (o.special === 'heavy' && Math.max(p.bombs, ...p.loadouts?.map(x => x.bombs) ?? []) < 9) return false
  if (o.role === 'cap') return p.capabilities.includes('capD') || p.capabilities.includes('capO')
  return p.capabilities.includes(o.role)
}

/** A fighter-bomber squadron can meet more than one requirement. Find a
 * distinct squadron for every duty possible. If we need a squadron already
 * selected, look for another legal choice for its previous duty first. */
function matchWithdrawals(due: Obligation[], eligible: Squadron[], stock: Map<string, Plane[]>,
  pilots: Game['registers']['air']['pilots']) {
  const pilotCounts = new Map<string, number>()
  for (const p of Object.values(pilots)) pilotCounts.set(p.squadron, 1 + (pilotCounts.get(p.squadron) ?? 0))
  const choices = new Map<Obligation, Squadron[]>()
  for (const o of due) {
    const candidates = eligible.filter(q => {
      const list = stock.get(q.id)!
      return list.every(p => !p.flight && !p.temporary) && list.filter(p => fulfills(p, o)).length >= 12
    })
    const cost = (q: Squadron) => {
      const list = stock.get(q.id)!
      // Preserve rare specialist groups when ordinary fighters suffice.
      const specialist = !o.special && list.some(p => beaufighter(p.model))
      return Number(specialist) * 100 + list.length + (pilotCounts.get(q.id) ?? 0)
    }
    choices.set(o, candidates.sort((x, y) => cost(x) - cost(y)))
  }
  const selected = new Map<Squadron, Obligation>()
  function select(o: Obligation, seen: Set<Squadron>): boolean {
    const list = choices.get(o)!
    for (const q of list) if (!selected.has(q)) { selected.set(q, o); return true }
    for (const q of list) {
      if (seen.has(q)) continue
      seen.add(q)
      if (select(selected.get(q)!, seen)) { selected.set(q, o); return true }
    }
    return false
  }
  const ordered = [...due].sort((x, y) => Number(!!y.special) - Number(!!x.special))
  const pending = ordered.filter(o => !select(o, new Set()))
  return { selected, pending, pilotCounts }
}

function requirements(row: Period, turn: number): Obligation[] {
  return (row.withdrawals ?? []).flatMap(r => Array.from({ length: r.squadrons }, (_, i): Obligation => {
    const o: Obligation = { turn, role: r.role }
    if (r.mark === '†' || (r.mark === '*' && i === 0)) o.special = 'beaufighter'
    if ((r.mark === '**' && i < 2) || (r.mark === '‡' && i === 0)) o.special = 'heavy'
    return o
  }))
}

/** §34.85 specifically precedes that month's arrivals. The chart has a
 * separate November II, 1940 exception. Land withdrawal timing differs. */
export function airWithdrawals(s: Game): void {
  if (!s.world || !s.air || s.scenario === 'last-chance') return
  if (s.phase === 'stageEnd') { relocate(s); return }
  if (s.phase !== 'arrivals' || s.stage !== 1) return
  const l = ledger(s)
  if (s.turn <= l.withdrawalTurn) return
  const row = schedule('cw').find(r => r.game_turns.from === s.turn)
  if (row) l.due.push(...requirements(row, s.turn))
  l.withdrawalTurn = s.turn
  if (!l.due.length || (calendar(s.turn).week !== 1 && s.turn !== 8)) return
  const a = s.registers.air
  const stock = members(s)
  const eligible = rosterValues(a.squadrons).filter(q => q.side === 'cw' && q.lostOn === null &&
    a.bases[q.base].side === 'cw' && (stock.get(q.id)?.length ?? 0) >= 12)
  const { selected, pending, pilotCounts } = matchWithdrawals(l.due, eligible, stock, a.pilots)
  for (const [q, o] of selected) {
    const planes = stock.get(q.id)!.length
    issue(s, 'air.withdraw', 'cw', { squadron: q.id })
    stock.delete(q.id)
    l.withdrawn.push({ ...o, removed: s.turn, squadron: q.id, planes, pilots: pilotCounts.get(q.id) ?? 0 })
    // Virtual groups have no physical counter to retain.
    if (!s.units[q.id]) delete editSquadrons(s)[q.id]
  }
  l.due = pending
  const mobile = rosterValues(a.squadrons).filter(q => q.side === 'cw' && q.lostOn === null && s.units[q.id]?.status === 'active')
  const onMap = rosterValues(a.planes).filter(p => p.side === 'cw' && a.bases[p.base].region === 'map').length
  let excess = mobile.length - Math.ceil(onMap / 12) - 2
  for (const q of mobile) if (excess > 0 && !stock.get(q.id)?.length &&
    (selected.has(q) || !pilotCounts.has(q.id))) {
    s.units[q.id].status = 'withdrawn'
    delete editSquadrons(s)[q.id]
    excess--
  }
}

/** §§35.22, 36.5, 42.1. When all surviving members of a virtual group
 * have actually flown to Ethiopia, their old off-map berth is free. No
 * reassignment and no free ferry flight for reserves or stragglers. */
function relocate(s: Game) {
  const a = s.registers.air
  if (!a.bases.ethiopia) return
  const moved = new Set<string>(), stayed = new Set<string>()
  for (const p of rosterValues(a.planes)) if (p.side === 'cw') {
    if (p.base === 'ethiopia' && !p.flight) moved.add(p.squadron)
    else stayed.add(p.squadron)
  }
  for (const id of moved) {
    const q = a.squadrons[id]
    if (!stayed.has(id) && !s.units[id] && q.lostOn === null && a.bases[q.base].region === 'offmap') {
      q.base = 'ethiopia'
    }
  }
}

// §§36.5, 43.11–14. Crete and Ethiopia are inaccessible before June I,
// 1941. Flying boats in western holding boxes use separate water berths.
function openBases(s: Game) {
  const a = s.registers.air
  if (s.turn >= 35) for (const key of ['crete', 'ethiopia']) a.bases[key] ??= fixedBase(key)
  if (s.turn < 35) return
  const german = rosterValues(a.planes).filter(p => p.side === 'axis' && !p.temporary && medBomber(p.model))
  let need = Math.ceil(german.length / 2) - german.filter(p => a.bases[p.base].region === 'crete').length
  if (need <= 0) return
  const groups = members(s)
  for (const q of rosterValues(a.squadrons)) {
    if (need <= 0) break
    if (!['sicily', 'italy'].includes(a.bases[q.base].region) || s.units[q.id] || q.nation !== 'german') continue
    const planes = groups.get(q.id)
    if (!planes?.length || !planes.every(p => medBomber(p.model) && p.base === q.base &&
      p.fueled && !p.flight && !p.flown && !p.damage && p.available <= index(s) + 1)) continue
    q.base = 'crete'
    for (const p of planes) {
      p.base = q.base
      p.available = Math.max(p.available, index(s) + 2)
      p.fueled = p.refitted = false
      p.flown = true
    }
    need -= planes.length
  }
}

function westernBasin(s: Game) {
  const a = s.registers.air
  for (const key of ['tripoli', 'tunis', 'gabes']) {
    const b = a.bases[key]
    if (!b || b.side !== 'axis') continue
    const id = 'basin:' + key
    if (!a.bases[id]) {
      const same = Object.values(a.bases).find(x => x.hex === b.hex && water(x))
      if (same) continue
      issue(s, 'air.base', 'axis', { id, hex: b.hex, kind: 'basin', region: 'tripoli', maximum: 3 })
    }
    if (rosterValues(a.squadrons).filter(q => q.base === id && q.lostOn === null).length < a.bases[id].level) break
  }
}

function compatible(q: Squadron, c: Card, group: Plane[]) {
  if (q.nation !== c.nation || group.some(p => p.nation !== c.nation || p.temporary)) return false
  if (c.kind === 'boat' || c.kind === 'recon') return true
  if (c.kind === 'fighterBomber') return q.kind !== 'transport'
  if (c.kind === 'fighter' || c.kind === 'transport') return q.kind === c.kind
  return q.kind === 'bomber'
}
const category = (c: Card) => c.kind === 'transport' ? 'transport' :
  c.kind === 'fighter' || c.kind === 'fighterBomber' ? 'fighter' : 'bomber'

/** Build a short-lived index of the actual berths for this arrival phase.
 * Never store mutable indexes outside the serializable game state. */
function receiving(s: Game, l: AirSchedule) {
  const a = s.registers.air
  const groups = members(s)
  const sites = Object.values(a.bases)
  const local = new Map<string, Squadron[]>()
  for (const b of sites) local.set(b.id, [])
  let physical = 0
  for (const q of rosterValues(a.squadrons)) {
    if (q.lostOn !== null) {
      // A fresh serial number cannot release a recently lost counter early.
      if (q.side === 'cw' && s.units[q.id] && index(s) + 1 < q.lostOn + 3) physical++
      continue
    }
    local.get(q.base)!.push(q)
    if (q.side === 'cw' && s.units[q.id]?.status === 'active') physical++
  }
  let onMap = rosterValues(a.planes).filter(p => p.side === 'cw' && a.bases[p.base].region === 'map').length
  const month = monthly(s.turn)
  if (month !== l.maltaMonth) { l.maltaMonth = month; l.maltaCount = 0 }
  const allotment = Math.floor(schedule('cw').filter(r => monthly(r.game_turns.from) === month)
    .flatMap(r => r.arrivals).reduce((n, x) => n + (x.count ?? 0), 0) / 10)
  const futureBeaufighter = schedule('cw').some(r => r.game_turns.from > s.turn &&
    r.withdrawals?.some(d => d.mark === '*' || d.mark === '†'))
  function ports(c: Card, current: boolean): AirBase[] {
    return sites.filter(b => {
      if (b.side !== sideOf(c.nation) || water(b) !== (c.kind === 'boat') || !capacity(s, b)) return false
      if (b.side === 'cw') return b.region === 'map' ? centers.has(b.hex) :
        b.region === 'malta' ? current && l.maltaCount < allotment : b.region === 'offmap' && b.id !== 'ethiopia'
      if (medBomber(c.model)) return b.region === (s.turn < 35 ? 'sicily' : 'crete')
      return b.region === 'tripoli'
    }).sort((x, y) => {
      const rank = (b: AirBase) => b.region === 'malta' ? 3 : b.region === 'map' ? 2 :
        b.region === 'tripoli' && b.hex !== 'Tripoli' ? 1 : 0
      return rank(x) - rank(y)
    })
  }
  function berth(c: Card, current: boolean) {
    const fields = ports(c, current)
    // Keep complete homogeneous groups for typed withdrawals, then use
    // existing partial groups of the same class if all slots are occupied.
    let mixed: Squadron | undefined
    let short: Squadron | undefined
    let empty: Squadron | undefined
    let free: AirBase | undefined
    for (const b of fields) {
      const here = local.get(b.id)!
      const max = capacity(s, b)
      for (const q of here.slice(0, max)) {
        const crew = s.units[q.id]
        if (crew && (crew.status !== 'active' || crew.hex !== b.hex)) continue
        const planes = groups.get(q.id) ?? []
        if (planes.length >= ceilings(s.turn, q, b) || !compatible(q, c, planes)) continue
        // The chart requires whole Beaufighter squadrons on three dates.
        // Build twelve-plane groups before filling their reserve positions.
        if (c.nation === 'cw') {
          const specialist = planes.filter(p => beaufighter(p.model)).length
          if (specialist > 0 && specialist < 12) {
            if (beaufighter(c.model)) return q
            if (futureBeaufighter) continue
          }
          if (specialist >= 12 && beaufighter(c.model)) { mixed ??= q; continue }
        }
        if (!planes.length) { empty ??= q; continue }
        if (planes.every(p => p.model === c.model)) return q
        if (c.kind === 'fighter' && planes.length < 12 &&
          !beaufighter(c.model) && planes.every(p => fighter(p) && !beaufighter(p.model))) {
          short ??= q
        }
        mixed ??= q
      }
      if (here.length < max && (b.region !== 'map' || physical < Math.ceil(onMap / 12) + 2 && canCommission(s, 'cw'))) free ??= b
    }
    if (short) return short
    if (empty) return empty
    if (!free || (free.region === 'malta' && mixed)) return mixed
    const id = (free.region === 'map' ? 'sgsu:' : 'group:') + 'arrival:' + c.nation + ':' + (++l.group)
    issue(s, 'air.squadron', free.side, { id, nation: c.nation, base: free.id, kind: category(c) })
    if (free.region === 'map') physical++
    local.get(free.id)!.push(a.squadrons[id])
    return a.squadrons[id]
  }
  return (lot: Awaiting) => {
    const card = aircraftCard(lot.model)
    const current = monthly(lot.turn) === month
    if (lot.torpedo === false) {
      card.capabilities = card.capabilities.filter(x => x !== 'torpedo')
      delete card.torpedoPoints
    }
    while (lot.count > 0) {
      const q = berth(card, current)
      if (!q) break
      const b = a.bases[q.base]
      const set = groups.get(q.id) ?? []
      const specialists = beaufighter(card.model) ? set.filter(p => beaufighter(p.model)).length : 12
      const n = Math.min(lot.count, ceilings(s.turn, q, b) - set.length,
        b.region === 'malta' ? allotment - l.maltaCount : Infinity,
        specialists < 12 ? 12 - specialists : Infinity)
      check(n > 0, '§34.81 No room for air reinforcements')
      const ids = Array.from({ length: n }, () => 'plane:arrival:' + q.nation + ':' + (++l.serial))
      issue(s, 'air.add', q.side, { ...card, ids, squadron: q.id })
      set.push(...ids.map(id => a.planes[id]))
      groups.set(q.id, set)
      if (b.region === 'map') onMap += n
      if (b.region === 'malta') l.maltaCount += n
      lot.count -= n
      l.received[q.side] += n
    }
  }
}

function pilots(s: Game, l: AirSchedule) {
  if (s.world?.earnedAces) return
  const date = monthly(s.turn)
  const a = s.registers.air
  const chart = table('pilot-arrival') as { nations: PilotTable[], ratings: number[] }
  for (const entry of chart.nations) {
    const nation = nationalities[entry.nation]
    if (calendar(s.turn).week === 1 && date >= entry.from && date <= entry.to) {
      const dice = pair(s)
      const row = entry.rows.find(r => r.dice === dice[0] + dice[1])!
      l.pilots.push({ turn: s.turn, nation, dice, pilots: [...row.pilots] })
      row.pilots.forEach((number, i) => {
        for (let j = 1; j <= number; ++j) l.unassigned.push({
          nation, rating: chart.ratings[i],
          id: ['pilot', 'arrival', nation, s.turn, chart.ratings[i], j].join(':'),
        })
      })
    }
    for (const ace of entry.fixed ?? []) if (s.turn === ace.game_turn) {
      l.unassigned.push({ nation, rating: ace.rating, id: 'pilot:marseille' })
    }
  }
  if (!l.unassigned.length) return
  const existing = new Map<string, number>()
  const key = (p: { squadron: string, model: string }) => p.squadron + '/' + p.model
  for (const p of Object.values(a.pilots)) existing.set(key(p), (existing.get(key(p)) ?? 0) + 1)
  const fighters = rosterValues(a.planes).filter(p => fighter(p) && !p.temporary && p.damage === null &&
    a.squadrons[p.squadron].lostOn === null && a.squadrons[p.squadron].nation === p.nation)
  const rank = (p: Plane) => Number(!p.reserve) * 1000 + Number(p.refitted) * 100 + p.maneuver + p.tacAir
  fighters.sort((x, y) => rank(y) - rank(x))
  const trained = fighters.filter(p => {
    const n = existing.get(key(p)) ?? 0
    if (n > 0) existing.set(key(p), n - 1)
    return n === 0
  })
  l.unassigned = l.unassigned.sort((x, y) => y.rating - x.rating).filter(p => {
    if (calendar(s.turn).week !== 1 && !(p.rating === 6 && s.turn === 29)) return true
    const i = trained.findIndex(f => f.nation === p.nation)
    const f = i >= 0 ? trained.splice(i, 1)[0] : fighters.find(f => f.nation === p.nation)
    if (!f) return true
    issue(s, 'air.pilot', f.side, { id: p.id, rating: p.rating, model: f.model, squadron: f.squadron })
    return false
  })
}

export function airArrivals(s: Game): void {
  if (!s.world || !s.air || s.scenario === 'last-chance' || s.phase !== 'arrivals') return
  const l = ledger(s)
  if (index(s) <= l.stage) return
  l.stage = index(s)
  relocate(s)
  airWithdrawals(s)
  openBases(s)
  if (s.stage === 1) {
    for (const side of ['cw', 'axis'] as const) {
      for (const lot of airManifest(side, s.turn)) {
        l.scheduled[side] += lot.count
        l.waiting.push({ ...lot, turn: s.turn })
      }
    }
  }
  if (l.waiting.length) {
    if (l.waiting.some(lot => lot.model.startsWith('aircraft:it:cant-z-50') || lot.model === 'aircraft:de:ar-196')) westernBasin(s)
    const deliver = receiving(s, l)
    const blocked = new Set<string>()
    const month = monthly(s.turn)
    for (const lot of l.waiting) {
      const key = lot.model + (monthly(lot.turn) === month ? ':current' : '')
      if (blocked.has(key)) continue
      deliver(lot)
      if (lot.count) blocked.add(key)
    }
    l.waiting = l.waiting.filter(x => x.count > 0)
  }
  if (s.stage === 1) pilots(s, l)
}

export function airScheduleView(s: Game, side: Side) {
  const l = s.world?.airSchedule
  if (!l) return null
  return structuredClone({
    scheduled: l.scheduled[side], received: l.received[side],
    waiting: l.waiting.filter(x => x.model.startsWith('aircraft:cw:') === (side === 'cw')),
    pilots: l.pilots.filter(x => sideOf(x.nation) === side),
    unassigned: l.unassigned.filter(x => sideOf(x.nation) === side),
    ...(side === 'cw' ? { due: l.due, withdrawn: l.withdrawn, maltaCount: l.maltaCount } : {}),
  })
}
