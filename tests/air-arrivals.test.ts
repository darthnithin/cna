import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createGame } from '../src/engine.ts'
import { entering, leaving } from '../src/registry.ts'
import type { Game, ScenarioId, Side, Stage } from '../src/model.ts'
import { airArrivals, airManifest, airScheduleView, airWithdrawals } from '../src/setup/air-arrivals.ts'
import { skies, aircraftCard } from '../src/setup/skies.ts'
import { table } from '../src/setup/scenario.ts'
import { air } from '../src/play/air.ts'

function starting(scenario: ScenarioId = 'campaign') {
  const s = createGame({ scenario, mode: 'air' })
  s.world = { seed: 1234, draws: 0, control: {} }
  skies(s)
  return s
}
function arrive(s: Game, turn: number, stage: Stage = 1) {
  s.phase = 'arrivals'
  s.turn = turn
  s.stage = stage
  airArrivals(s)
  return s.world!.airSchedule!
}

// Independent visual transcription. Each line follows one period on the
// SPI chart. The January 1942 Italian entry is a printed letter B.
const charts = {
  'axis-air-reinforcement-schedule': [
    '12×Ba65',
    '12×Ba65',
    '16×CR42',
    '40×CR42 24×G50 24×Ba65 3×Z501 2×Ro37bis 53×SM79',
    '36×CR42 12×G50 12×Ba65 12×SM79',
    '30×Bf110 15×FW200C 30×Ju87B 36×Ju88D 12×CR42 24×G50 6×Ba65 6×Z501 6×Z1007 12×Ro37bis',
    '32×Bf110 12×Hs126 15×Ju87B 36×CR42 36×G50 12×Ba65 12×BR20 6×Z501 6×Z1007 12×SM79',
    '46×Bf109E 12×Bf110 12×Ju52 15×Ju87B 12×Ju88D 6×CR42 6×C200 24×G50 6×Ba65 12×BR20 12×Ro37bis 18×SM79',
    '42×Bf109E 18×Bf110 15×He111 15×Ju52 24×Ju87B 15×Ju88D 12×CR42 12×CR42AS 12×C200 6×Ba65 12×BR20 18×Ca311 6×Z501 12×Ro37bis 12×SM79 12×SM81',
    '36×Bf109E 15×He111 12×Ju87B 15×Ju88D 12×CR42 30×C200 24×G50 6×BR20 12×Ca311 6×Z501 24×SM79',
    '40×Bf109E 15×Bf109F 6×Bf110 15×Ju52 24×CR42 48×C200 6×G50 12×Ba65 12×BR20 6×Ca311 12×SM79',
    '38×Bf109E 18×Bf109F 15×Bf110 24×Ju87B 18×Ju88D 12×CR42 24×C200 12×G50 24×BR20 12×Ca311 18×SM79',
    '42×Bf109E 32×Bf109F 28×Bf110 12×FW200C 18×He111 10×Ju87B 12×Ju87D 30×Ju88D 36×CR42 6×CR42AS 24×C200 24×G50 12×BR20 12×Ca311 12×SM79',
    '56×Bf109E 42×Bf109F 28×Bf110 12×Arado196 12×He111 18×Ju52 12×Ju87D 18×Ju88D 24×CR42 12×C200 6×G50 12×Re2001 12×BR20 6×SM79 6×SM81',
    '50×Bf109E 30×Bf109F 6×Bf110 15×Ju88C 12×Ju52 18×Ju87D 18×Ju88D 12×CR42 6×CR42AS 18×C200 60×C202 6×G50 24×Re2001 12×BR20 6×Ca311 36×SM79',
    '18×Bf109E 38×Bf109F 15×Bf110 30×Ju87D 6×Ju88D 36×CR42 48×C200 60×C202 6×Re2001 18×BR20 12×Z506B 12×SM79',
    '12×Bf109E 48×Bf109F 15×Bf110 15×Ju88C 6×He111 12×Ju52 15×Ju87D 6×Ju88D 12×CR42 40×C200 18×Re2001 B×BR20 12×SM79',
    '36×Bf109E 12×Bf109F 15×Bf110 18×Ju88C 18×He111 30×Ju87D 12×Ju88D 24×CR42 36×C200 12×C202 12×G50 12×Re2001 6×BR20 6×Ca311',
    '9×Bf109E 45×Bf109F 15×Bf110 12×Ju52 15×Ju87D 12×Ju88D 24×CR42 12×C200 24×C202 12×G50 12×Re2001 6×SM79',
    '36×Bf109F 40×Bf109G 12×Bf110 18×Ju88C 6×Arado196 6×Ju87D 12×CR42 6×CR42AS 24×C200 24×C202 24×Re2001 6×BR20 12×SM79 12×SM84',
    '30×Bf109F 36×Bf109G 12×FW200C 12×He111 18×Ju52 24×Ju87D 30×Ju88D 24×CR42 24×C200 36×C202 12×G50 6×Re2001 12×Z1007bis 6×SM79 6×SM84',
    '15×Bf109F 48×Bf109G 12×He111 15×Ju52 10×Ju87D 30×Ju88D 12×CR42 6×CR42AS 18×C200 12×C202 18×G50 6×Re2001 6×Ca311 12×Z1007bis 6×SM84',
    '20×Bf109F 18×Bf109G 12×Ju88C 12×Ju52 12×Ju87D 18×CR42 12×C200 36×C202 6×G50 18×Re2001 12×Z1007bis 6×SM79 12×SM84',
    '36×Bf109G 12×Ju87D 15×Ju88D 18×CR42 12×C200 24×C202 6×G50 6×SM79 12×SM84',
    '45×Bf109G 18×Ju52 6×Ju87D 12×Ju88D 36×CR42 6×CR42AS 6×C200 36×C202 12×G50 6×Re2001 12×Z1007bis 12×SM79',
    '12×Bf109G 12×He111 12×Ju87D 6×Ju88D 24×CR42 6×CR42AS 12×C200 48×C202 6×G50 6×SM79',
    '12×Bf109G 8×Ju87D 36×CR42 24×C202',
    '12×CR42 6×C200 12×C202',
  ],
  'air-reinforcement-schedule': [
    '3×Fulmar 2×HurricaneI',
    '30×BlenheimI 6×SkuaII',
    '4×B17D',
    '12×BlenheimIV 40×WellingtonI',
    '44×HurricaneI 12×BlenheimI 1×WellingtonI',
    '30×HurricaneI 24×BlenheimI 14×BlenheimIV 2×Maryland 2×WellingtonI',
    '14×BlenheimIVF 13×HurricaneI 2×Tomahawk 21×BlenheimI 6×Maryland 6×Lysander 16×Wellington',
    '66×HurricaneI 25×Tomahawk 18×BlenheimI 10×BlenheimIV 6×Maryland 6×LysanderI 13×WellingtonI 14×WellingtonIV',
    '16×BeaufighterIF 65×HurricaneI 21×Tomahawk 20×BlenheimI 9×BlenheimIV 7×Maryland 15×WellingtonIV',
    '5×BeaufighterIF 15×BlenheimIVF 5×GladiatorII 136×HurricaneI 41×Tomahawk 10×BlenheimI 10×BlenheimIV 6×Maryland 12×LysanderI 6×WellingtonI',
    '3×GladiatorII 32×HurricaneI 20×Tomahawk 15×Wildcat 12×Albacore 35×BlenheimI 50×BlenheimIV 12×Maryland 10×WellingtonI 16×WellingtonIV',
    '4×BeaufighterIF 2×GladiatorII 27×HurricaneI 67×Tomahawk 7×BeaufortI 22×BlenheimI 44×BlenheimIV 30×Maryland 14×WellingtonIV',
    '3×BeaufighterIF 13×BlenheimIVF 140×HurricaneI 20×HurricaneIIA 23×Tomahawk 2×BeaufortI 15×BlenheimI 10×BlenheimIV 3×Maryland 13×WellingtonIV',
    '8×BeaufighterIF 15×Fulmar 81×HurricaneI 16×Tomahawk 3×B17D 3×BeaufortI 10×BlenheimI 26×BlenheimIV 7×BostonIII 2×Maryland 15×WellingtonI',
    '1×BeaufighterIF 40×HurricaneI 20×HurricaneIIA 62×KittyhawkI 1×B17D 4×BaltimoreI 4×BeaufortI 16×BlenheimIV 1×Bombay 23×BostonIII 2×Maryland 17×WellingtonI',
    '32×BeaufighterIF 61×HurricaneI 32×HurricaneIIA 90×KittyhawkI 45×KittyhawkII 9×BaltimoreI 1×BeaufortI 40×BlenheimI 20×BlenheimIV 32×BostonIII 3×Maryland 1×TigerMothII 10×WellingtonI 9×WellingtonIV',
    '3×BeaufighterIF 15×BlenheimIVF 96×HurricaneI 54×HurricaneIIA 36×HurricaneIIB 56×KittyhawkI 45×KittyhawkII 15×KittyhawkIII 4×Tomahawk 1×Caudron 4×B17D 4×B24 15×BaltimoreI 2×BeaufortI 37×BlenheimIV 7×BostonIII 3×Hudson 3×Lysander 18×WellingtonIV',
    '21×BeaufighterIF 7×BlenheimIVF 15×HurricaneI 36×HurricaneIIA 21×HurricaneIIB 16×HurricaneIIC 30×KittyhawkII 12×KittyhawkIII 30×BaltimoreI 6×BeaufortI 4×BostonIII 2×Maryland 2×WellingtonI 30×WellingtonIV',
    '25×BeaufighterIF 18×HurricaneI 3×HurricaneIIA 38×HurricaneIIB 22×HurricaneIIC 30×KittyhawkI 48×KittyhawkII 30×KittyhawkIII 35×SpitfireVB 12×AnsonI 46×BaltimoreI 12×BeaufortI 10×BostonIII 10×Hudson 1×Sunderland 30×WellingtonI 60×WellingtonIV',
    '13×BeaufighterIF 5×BeaufighterVI 15×HurricaneIIA 60×HurricaneIIB 36×HurricaneIIC 11×KittyhawkII 61×SpitfireVB 2×Caudron 4×AnsonI 50×BaltimoreI 5×BeaufortI 2×BostonIII 13×Hudson 2×Potez 16×WellingtonI 45×WellingtonIV',
    '3×BeaufighterIF 17×BeaufighterVI 13×HurricaneIID 16×KittyhawkI 40×KittyhawkIII 96×SpitfireVB 3×Tomahawk 2×Dewoitine 22×AnsonI 25×B17D 25×B24 42×BaltimoreI 10×BeaufortI 23×BlenheimIV 42×Hudson 1×Maryland 57×WellingtonIV',
    '31×BeaufighterVI 18×HurricaneIIA 36×HurricaneIIB 50×HurricaneIIC 16×KittyhawkII 35×KittyhawkIII 59×SpitfireVB 14×SpitfireVC 26×BaltimoreI 42×BlenheimIV 4×BeaufortI 5×BostonIII 4×Hudson',
    '4×BeaufighterIF 28×BeaufighterVI 18×HurricaneIIA 30×HurricaneIIB 30×HurricaneIIC 23×KittyhawkI 22×SpitfireVB 59×SpitfireVC 4×AnsonI 2×B24 8×BaltimoreI 12×BeaufortI 136×BlenheimIV 24×HalifaxII 42×Hudson 6×WellingtonI 18×WellingtonIV',
    '49×BeaufighterVI 35×HurricaneIIA 12×HurricaneIIB 36×HurricaneIIC 36×KittyhawkII 43×KittyhawkIII 30×SpitfireVB 42×SpitfireVC 1×Dewoitine 10×AnsonI 15×B24 57×B25 19×B26 22×BeaufortI 101×BlenheimIV 2×HalifaxII 83×Hudson 1×TigerMothII 35×WellingtonIV',
    '1×BeaufighterIF 51×BeaufighterVI 20×HurricaneI 45×HurricaneIIA 40×HurricaneIIB 58×HurricaneIIC 30×KittyhawkI 67×KittyhawkII 50×KittyhawkIII 15×SpitfireVB 35×SpitfireVC 2×Caudron 12×AnsonI 1×B24 30×B26 9×BaltimoreI 11×BeaufortI 51×BlenheimIV 40×Hudson 1×Maryland 2×WellingtonI 30×WellingtonIV',
    '36×BeaufighterVI 30×HurricaneIIB 18×HurricaneIIC 15×HurricaneIID 18×KittyhawkII 40×KittyhawkIII 15×SpitfireVB 15×SpitfireVC 6×AnsonI 26×B25 3×BeaufortI 15×BlenheimIV 12×Hudson 18×WellingtonIV',
    '21×BeaufighterVI 6×HurricaneIIB 12×HurricaneIIC 15×HurricaneIID 12×KittyhawkIII 30×SpitfireVC 6×AnsonI 10×B25 18×B26 15×BlenheimIV 5×Hudson',
    '2×BeaufighterVI 24×HurricaneIIB 18×HurricaneIIC 12×KittyhawkIII 15×SpitfireVC 15×BlenheimIV 8×WellingtonIV',
  ],
}

test('§34.84 — every chart quantity and the exact distribution of each model over 110 turns', () => {
  for (const [name, counts] of Object.entries(charts)) {
    const side: Side = name.startsWith('axis') ? 'axis' : 'cw'
    const rows = table(name).rows as {
      game_turns: { from: number, to: number },
      arrivals: { count: number | null, count_as_printed?: string, aircraft: string, aircraft_id: string }[],
    }[]
    assert.deepEqual(rows.map(row => row.arrivals.map(x =>
      (x.count ?? x.count_as_printed) + '×' + x.aircraft.replaceAll(' ', '')).join(' ')), counts)
    assert.equal(counts.join(' ').split(' ').length, side === 'axis' ? 286 : 299)
    const starts = side === 'axis' ? [2] : [2, 3, 8, 11]
    const after = side === 'axis' ? 3 : 15
    assert.deepEqual(rows.map(row => row.game_turns), [
      ...starts.map(from => ({ from, to: from })),
      ...Array.from({ length: rows.length - starts.length }, (_, i) =>
        ({ from: after + 4 * i, to: after + 4 * i + 3 })),
    ])
    assert.equal(airManifest(side, 1).length, 0)
    assert.equal(airManifest(side, 111).length, 0)
    for (const { game_turns: { from, to }, arrivals } of rows) {
      const weeks = Array.from({ length: to - from + 1 }, (_, i) => airManifest(side, from + i))
      const totals = weeks.map(w => w.reduce((n, x) => n + x.count, 0))
      assert(Math.max(...totals) - Math.min(...totals) <= 1)
      for (const line of arrivals) {
        const card = aircraftCard(line.aircraft_id)
        assert.equal(card.nation === 'cw', side === 'cw')
        const allotments = weeks.map(w => w.filter(x => x.model === line.aircraft_id).reduce((n, x) => n + x.count, 0))
        assert.equal(allotments.reduce((a, b) => a + b, 0), line.count ?? 0)
        assert(Math.max(...allotments) - Math.min(...allotments) <= 1)
      }
    }
  }
})

test('§34.85–87 — printed withdrawal codes and special aircraft marks remain on their printed lines', () => {
  type CW = { game_turns: { from: number }, withdrawals: {
    role: 'cap' | 'bombing' | 'recon', squadrons: number, mark?: string
  }[] }
  type Axis = { game_turns: { from: number }, arrivals: {
    aircraft: string, count: number | null, count_as_printed?: string, mark?: string
  }[] }
  const role = { cap: 'F', bombing: 'B', recon: 'R' }
  const cw = table('air-reinforcement-schedule').rows as CW[]
  assert.deepEqual(cw.filter(r => r.withdrawals.length).map(r =>
    [r.game_turns.from, ...r.withdrawals.map(x => x.squadrons + role[x.role] + (x.mark ?? ''))]), [
    [3, '1F'], [8, '2F', '2B**'], [11, '1B'], [15, '1F', '2B**'], [19, '1F'], [23, '1B'],
    [27, '1F'], [35, '1F', '1B'], [39, '1R'], [43, '1B'], [47, '1F*'], [59, '2F', '1B'],
    [63, '4B**'], [67, '2F', '2B‡'], [79, '1F'], [91, '2F*', '1B'], [103, '2F*'],
  ])
  const axis = table('axis-air-reinforcement-schedule').rows as Axis[]
  assert.deepEqual(axis.flatMap(r => r.arrivals.filter(x => x.mark || x.count === null)
    .map(x => [r.game_turns.from, x.aircraft, x.count ?? x.count_as_printed, x.mark ?? ''])), [
    [35, 'SM79', 24, '*'], [43, 'SM79', 18, '*'], [55, 'SM79', 36, '†'], [63, 'BR20', 'B', ''],
    [71, 'SM79', 6, '*'], [75, 'SM84', 12, '†'], [79, 'SM84', 6, '*'], [95, 'SM79', 12, '†'],
  ])
})

test('§§34.83, 34.88–89 — all 132 SPI pilot table counts, dice totals and nations', () => {
  const printed = [
    '0000 0300 1001 1210 0110 2400 1300 2010 0101 2100 0010',
    '0000 3000 0111 0200 1010 2101 1000 2100 1010 0021 0320',
    '0000 3011 0301 0200 1110 2011 0211 1020 3002 0131 0011',
  ]
  const chart = table('pilot-arrival')
  assert.deepEqual(chart.ratings, [1, 2, 3, 4])
  for (const [i, code] of ['cw', 'it', 'de'].entries()) {
    assert.equal(chart.nations[i].nation, code)
    assert.deepEqual(chart.nations[i].rows, printed[i].split(' ').map((row, j) => ({
      dice: j + 2, pilots: [...row].map(Number),
    })))
  }
})

test('§§34.81–84 — disabled games, Last Chance and partial starts do not duplicate arrivals', () => {
  const land = createGame({ scenario: 'graziani', mode: 'land' })
  land.world = { seed: 0, draws: 0, control: {} }
  arrive(land, 3)
  assert.equal(land.world.airSchedule, undefined)
  const last = starting('last-chance')
  const snapshot = structuredClone(last.registers.air)
  for (const n of [1, 2, 3] as const) arrive(last, 102, n)
  assert.deepEqual(last.registers.air, snapshot)
  assert.equal(airScheduleView(last, 'axis'), null)
  const tobruk = starting('tobruk')
  const march = tobruk.world!.draws
  const entry = arrive(tobruk, 26, 3)
  assert.deepEqual(entry.scheduled, { cw: 0, axis: 0 })
  assert.equal(tobruk.world!.draws, march)
  assert.equal(Object.values(tobruk.registers.air.planes).filter(p => p.nation === 'german').length, 170)
  arrive(tobruk, 27)
  assert.deepEqual(entry.scheduled, { cw: 40, axis: 46 })
  assert.equal(tobruk.world!.draws, march + 6)
  const same = structuredClone(entry)
  arrive(tobruk, 27)
  assert.deepEqual(entry, same)
  arrive(tobruk, 27, 2)
  assert.deepEqual(entry.scheduled, same.scheduled)
  assert.equal(tobruk.world!.draws, march + 6)
})

test('§34.85 — GT8 exception, all aircraft and pilots leave the selected squadron, role restrictions bind', () => {
  const s = starting()
  const a = s.registers.air
  for (let t = 1; t <= 7; t++) arrive(s, t)
  const before = structuredClone(a)
  const l = arrive(s, 8)
  const nov = l.withdrawn.filter(o => o.removed === 8)
  assert.deepEqual(nov.map(x => x.role).sort(), ['bombing', 'bombing', 'cap', 'cap'])
  for (const o of nov) {
    const roster = Object.values(before.planes).filter(p => p.squadron === o.squadron)
    assert(roster.length >= 12)
    assert.equal(o.planes, roster.length)
    if (o.role === 'bombing') {
      assert.equal(o.special, 'heavy')
      assert(roster.filter(p => p.bombs >= 9).length >= 12)
    } else assert(roster.filter(p => p.capabilities.includes('capD')).length >= 12)
    assert(roster.every(p => !a.planes[p.id]))
    assert(Object.values(before.pilots).filter(p => p.squadron === o.squadron).every(p => !a.pilots[p.id]))
  }
  assert.equal(new Set(nov.map(x => x.squadron)).size, 4)
  for (let t = 9; t <= 15; t++) arrive(s, t)
  assert.equal(l.due.length, 0)
  assert.equal(l.withdrawn.filter(o => o.removed === 15 && o.special === 'heavy').length, 2)
  assert.equal(l.withdrawn.filter(o => o.removed === 15 && o.role === 'cap').length, 1)
  assert.equal(l.scheduled.cw, 112)
})

test('§34.85 — an impossible marked withdrawal stays due and cannot consume an ordinary bomber group', () => {
  const s = starting()
  const a = s.registers.air
  for (const p of Object.values(a.planes)) if (p.side === 'cw' && p.bombs >= 9) delete a.planes[p.id]
  const l = arrive(s, 8)
  assert.equal(l.withdrawn.filter(o => o.role === 'bombing').length, 0)
  assert.equal(l.due.filter(o => o.special === 'heavy').length, 2)
  assert.equal(l.withdrawn.filter(o => o.role === 'cap').length, 2)
})

test('§§34.81, 35.23 — damaged bases, Malta monthly limit and held arrivals obey actual room', () => {
  const s = starting()
  const a = s.registers.air
  // Only the operating Maltese bases can accept Commonwealth reinforcements.
  for (const b of Object.values(a.bases)) if (b.side === 'cw' && b.region === 'offmap') b.level = 0
  for (const b of Object.values(a.bases)) if (b.side === 'cw' && b.region === 'map') b.side = 'axis'
  const l = arrive(s, 3)
  assert.equal(l.maltaCount, 3)
  assert.equal(l.received.cw, 3)
  assert.equal(l.waiting.reduce((n, x) => n + x.count, 0), 33)
  arrive(s, 3, 2)
  assert.equal(l.received.cw, 3)
  a.bases.ismailia.level = 9
  arrive(s, 3, 3)
  assert.equal(l.received.cw, 36)
  assert.deepEqual(l.waiting, [])
  for (const q of Object.values(a.squadrons).filter(q => q.base === 'ismailia')) {
    const ps = Object.values(a.planes).filter(p => p.squadron === q.id)
    assert(ps.length <= 16)
    assert(ps.filter(p => !p.reserve).length <= 12)
  }
})

test('§§34.83, 43.11–14 — ace, new bases, German redeployment and torpedo designations', () => {
  const s = starting('tobruk')
  const a = s.registers.air
  for (let t = 27; t <= 34; t++) arrive(s, t)
  assert.equal(a.pilots['pilot:marseille'].rating, 6)
  assert(!a.bases.crete && !a.bases.ethiopia)
  const ids = Object.keys(a.planes)
  const l = arrive(s, 35)
  const bombers = Object.values(a.planes).filter(p => /:(he-111|ju-88d|fw-200-c)$/.test(p.model))
  const crete = bombers.filter(p => p.base === 'crete')
  assert(crete.length >= Math.ceil(bombers.length / 2))
  assert(crete.some(p => ids.includes(p.id)))
  assert(crete.filter(p => ids.includes(p.id)).every(p => !p.fueled && !p.refitted && p.flown && p.available === 104))
  assert(a.bases.ethiopia)
  assert(Object.values(a.planes).every(p => p.base !== 'ethiopia'))
  for (let t = 36; t <= 38; t++) arrive(s, t)
  const sm79 = Object.values(a.planes).filter(p => !ids.includes(p.id) && p.model.includes('s-m-79'))
  assert.equal(sm79.length, 24)
  assert.equal(sm79.filter(p => p.capabilities.includes('torpedo')).length, 6)
  assert.equal(Object.values(a.pilots).filter(p => p.rating === 6).length, 1)
  assert.equal(l.unassigned.length, 0)
  assert.equal(l.waiting.length, 0)
  const snapshot = structuredClone(l)
  const view = airScheduleView(s, 'cw')!
  assert(view.pilots.every(p => p.nation === 'cw'))
  view.pilots[0].pilots[0] = 99
  assert.deepEqual(l, snapshot)
  assert(!('withdrawn' in airScheduleView(s, 'axis')!))
})

test('§§34.81, 36.5, 42.1 — a successful transfer frees an off-map slot, never a partial flight', () => {
  const s = starting()
  const a = s.registers.air
  arrive(s, 8)
  arrive(s, 35)
  const fortresses = Object.values(a.planes).filter(p => p.model === 'aircraft:cw:b-17-d-flying-fortress')
  assert.equal(fortresses.length, 4)
  const q = a.squadrons[fortresses[0].squadron]
  const base = q.base
  const assign = air.plays.find(x => x.name === 'air.assign')!
  function ferry(stage: Stage, group: typeof fortresses) {
    s.stage = stage
    s.phase = 'airAssignment'
    assign.run(s, 'cw', { id: 'transfer' + stage, mission: 'transfer',
      planes: group.map(p => p.id), destination: 'ethiopia' })
    s.phase = 'airDeployment'
    entering(s)
    s.phase = 'airMission'
    leaving(s)
    s.phase = 'airReturn'
    leaving(s)
    s.phase = 'stageEnd'
    airWithdrawals(s)
    leaving(s)
  }
  ferry(1, fortresses.slice(0, 3))
  assert.equal(q.base, base)
  ferry(2, fortresses.slice(3))
  assert(fortresses.every(p => p.base === 'ethiopia'))
  assert.equal(q.base, 'ethiopia')
})

test('§34.8 — full 111-turn air ledger conserves every chart award under sustained receiving pressure', () => {
  const s = starting()
  const a = s.registers.air
  const openingPlanes = Object.keys(a.planes).length
  const openingPilots = Object.keys(a.pilots).length
  for (let t = 1; t <= 111; t++) {
    const l = arrive(s, t)
    assert.deepEqual(l.due, [], 'unpaid withdrawal on turn ' + t)
    assert(l.received.cw <= l.scheduled.cw)
    assert(l.received.axis <= l.scheduled.axis)
  }
  const l = s.world!.airSchedule!
  assert.deepEqual(l.scheduled, { cw: 6691, axis: 5061 })
  assert.equal(l.received.axis, 5061)
  assert(l.waiting.length > 0)
  assert.equal(l.waiting.reduce((sum, x) => sum + x.count, 0) + l.received.cw, 6691)
  assert.equal(l.withdrawn.length, 34)
  assert(l.withdrawn.every(o => o.removed === o.turn && o.planes >= 12))
  assert.equal(s.world!.draws, 136)
  assert.equal(l.pilots.length, 68)
  assert.equal(l.unassigned.length, 0)
  assert.equal(Object.values(a.pilots).filter(p => p.rating === 6).length, 1)
  assert.equal(Object.keys(a.pilots).length + l.withdrawn.reduce((sum, x) => sum + x.pilots, 0),
    openingPilots + l.pilots.flatMap(x => x.pilots).reduce((sum, x) => sum + x, 0) + 1)
  assert.equal(Object.keys(a.planes).length + l.withdrawn.reduce((sum, x) => sum + x.planes, 0),
    openingPlanes + l.received.cw + l.received.axis)
  for (const p of Object.values(a.planes)) {
    const b = a.bases[p.base]
    assert.equal(b.side, p.side)
    assert.equal(p.kind === 'boat', b.kind === 'basin' || b.kind === 'alighting')
    assert.equal(a.squadrons[p.squadron].base, b.id)
  }
})
