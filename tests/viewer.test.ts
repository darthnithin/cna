import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Mesh } from 'three'
import aircraft from '../data/tables/aircraft-characteristics.json' with { type: 'json' }
import fleet from '../data/tables/cw-fleet-schedule.json' with { type: 'json' }
import weapons from '../data/tables/weapon-systems.json' with { type: 'json' }
import { calendar } from '../src/calendar.ts'
import { cells } from '../src/world/map.ts'
import { Archive, category, inventory, nextIndex } from '../ui/archive.ts'
import { controlledHexes, orderPath, pieces, stacks, trails, truckVariant, transportOrigin } from '../ui/board.ts'
import { Camera } from '../ui/camera.ts'
import { atPoint, center } from '../ui/geo.ts'
import { miniature, type MiniatureKind, type Nation } from '../ui/miniatures.ts'
import { tankModels } from '../ui/miniatures/armor.ts'
import { shipType } from '../ui/miniatures/craft.ts'
import { movingPieces } from '../ui/motion.ts'
import { Player } from '../ui/player.ts'
import { compileReel } from '../ui/reel-source.ts'

const source = JSON.parse(readFileSync(new URL('../examples/last-chance.json', import.meta.url), 'utf8'))
let loaded: Archive
function load() {
  return (loaded ??= new Archive({
    reel: compileReel(source),
    dates: Array.from({ length: 111 }, (_, i) => calendar(i + 1).label),
  }))
}

test('cell picking round trips all five sheets, the Malta inset and a tilted, offset viewport', () => {
  const c = new Camera()
  c.resize(1440, 900, 390, 80, 110)
  for (const { id } of cells.values()) {
    const { x, z } = center(id)
    assert.equal(atPoint(x, z), id)
    c.set({ x, z, span: 7, pitch: 41, bearing: -37 })
    const p = c.projectHex(id, 0)
    assert.equal(c.hit(p.x, p.y), id)
  }
  assert.equal(atPoint(-500, 500), null)
  for (const [w, h, left, bottom] of [
    [1440, 900, 380, 140],
    [728, 720, 0, 350],
    [390, 844, 0, 400],
    [740, 360, 0, 80],
  ]) {
    c.resize(w, h, left, 74, bottom)
    c.set(c.theater())
    for (const { id } of cells.values()) {
      const p = c.projectHex(id)
      assert.ok(p.x >= left && p.x <= w && p.y >= 74 && p.y <= h - bottom, 'Unreachable ' + id)
    }
  }
})

test('indexed timeline and side views agree at every entry in the verified short game', () => {
  const a = load()
  assert.equal(a.last, source.actions.length)
  assert.equal(a.reel.hash, source.stateHash)
  assert.equal(a.reel.stages.length, 3)
  const owned = a.reel.frame(0).control
  assert.ok('Tunis' in owned)
  const projected = controlledHexes(owned)
  assert.ok(projected.length && projected.every(([id]) => cells.has(id)))
  assert.equal(a.sequence('actions').length, a.last + 1)
  for (let n = 0; n <= a.last; n++) {
    const f = a.reel.frame(n)
    assert.equal(a.date(f), calendar(f.turn).label)
    assert.equal(a.clock(n).turn, f.turn)
    assert.equal(a.clock(n).stage, f.stage)
    assert.equal(a.stageIndex(n), f.stage - 1)
    assert.deepEqual(a.stats(n), f.stats)
    const event = a.action(n)
    if (event) {
      assert.equal(a.kinds[n], category(event))
      assert.equal(a.action(n, event.actor), event)
      assert.equal(a.action(n, event.actor === 'axis' ? 'cw' : 'axis'), undefined)
    }
  }
  for (const side of [undefined, 'axis', 'cw'] as const) {
    const orders = a.sequence('orders', side),
      highlights = a.sequence('highlights', side)
    assert.ok(highlights.length)
    assert.ok(highlights.every((n, i) => orders.includes(n) && (!i || highlights[i - 1] < n)))
    assert.ok(orders.every(n => a.action(n, side) && a.kinds[n] !== 'routine'))
    assert.equal(nextIndex(orders, 0, 1), orders[0])
    assert.equal(nextIndex(orders, orders[0], -1), undefined)
    assert.equal(nextIndex(orders, orders.at(-1)!, 1), undefined)
  }
})

test('unit history samples reproduce the counter, including cargo transferred into a depot', () => {
  const a = load()
  const event = a.reel.actions.find(e => e.name === 'transport.unload' && e.data.resource === 'fuel')!
  const id = event.unit!,
    n = event.revision
  const track = a.track(id)
  assert.deepEqual(a.track(id, event.actor), track)
  assert.deepEqual(a.track(id, event.actor === 'axis' ? 'cw' : 'axis'), [])
  assert.equal(track.filter(c => c.order).length, a.ordered(id))
  for (const c of track) {
    const u = a.reel.frame(c.revision).units.find(u => u.id === id)!
    assert.deepEqual(c.levels, { toe: u.status === 'active' ? u.toe : 0, stock: u.stock, cargo: u.cargo })
    assert.equal(c.to, u.hex)
  }
  const now = inventory(a.reel.frame(n), event.actor)
  const before = inventory(a.reel.frame(n - 1), event.actor)
  assert.equal(before.cargo.fuel - now.cargo.fuel, event.data.amount)
  assert.equal(now.depots.fuel - before.depots.fuel, event.data.amount)
  assert.deepEqual(orderPath(event), [event.from])
})

test('the selected piece uses its own recorded equipment, including mixed stacks and aircraft orders', () => {
  const a = load(),
    p = new Player(a)
  const panzer = p.frame.units.find(u => u.id === 'unit:de:i-8-pz-bn')!
  p.selectUnit(panzer)
  assert.ok(panzer.equipment.length > 1)
  for (const e of panzer.equipment) {
    p.model = e.weapon
    p.repaint(true)
    const m = p.view.pieces.find(q => q.unit?.id === panzer.id)!
    assert.equal(m.model, e.weapon)
    assert.equal(m.variant, e.weapon.split(':').at(-1))
    assert.equal(m.nation, 'de')
  }
  p.close()
  const flights = a.reel.actions.filter(e => e.name === 'air.assign')
  assert.ok(flights.length)
  for (const event of flights) {
    p.seek(event.revision)
    assert.ok(event.airframe)
    const figure = p.view.pieces.find(q => q.side === event.actor && q.hex === event.from)!
    assert.equal(figure.kind, 'fighter')
    assert.equal(figure.model, event.airframe.model)
    assert.equal(figure.name, event.airframe.designation)
    p.selectPerspective(event.actor === 'axis' ? 'cw' : 'axis')
    assert.equal(p.event, undefined)
    assert.equal(p.view.order.event, undefined)
    assert.deepEqual(p.view.order.route, [])
    assert.ok(!p.view.pieces.some(q => q.side === event.actor && q.kind === 'fighter'))
    p.selectPerspective()
  }
})

test('convoy cabs and loads reflect the disclosed transport register', () => {
  const p = new Player(load())
  const trucks = p.frame.units.filter(u => u.kind === 'truck')
  for (const origin of ['german', 'italian', 'cw'] as const) {
    const u = trucks.find(v => v.truckOrigin === origin && v.name === 'Medium trucks' && v.cargo.water && v.cargo.stores)!
    assert.ok(u)
    p.selectUnit(u)
    const v = p.view.pieces.find(q => q.unit?.id === u.id)!
    assert.equal(v.nation, { german: 'de', italian: 'it', cw: 'cw' }[origin])
    assert.equal(v.variant, 'medium')
    const contact = { ...u, masked: true }
    assert.equal(truckVariant(contact), '')
    assert.equal(transportOrigin(contact), '')
  }
  const water = trucks.find(u => u.cargo.water && !u.cargo.stores && !u.cargo.ammo && u.truckOrigin === 'cw')!
  assert.ok(water)
  assert.ok(truckVariant(water).endsWith(':drums'))
  const empty = trucks.find(u => Object.values(u.cargo).every(n => n === 0))!
  assert.ok(empty)
  assert.ok(truckVariant(empty).endsWith(':open'))
  assert.ok(truckVariant({ ...empty, cargo: { ...empty.cargo, ammo: 12 } }).endsWith(':cases'))
})

test('only an explicit movement order animates a model, with no guessed transport path', () => {
  const a = load()
  const event = a.reel.actions.find(e => e.name === 'movement.move')!
  const route = orderPath(event)
  assert.deepEqual(route, [event.from, ...(event.data.path as string[])])
  const figures = pieces(stacks(a.reel.frame(event.revision)), 'all', event.unit)
  const order = { event, route, history: [] }
  const start = movingPieces(figures, order, 0).find(p => p.unit?.id === event.unit)!
  assert.deepEqual({ x: start.x, z: start.z }, center(event.from!))
  assert.equal(movingPieces(figures, order, 1), figures)
  assert.equal(movingPieces(figures, { ...order, event: { ...event, data: {} } }, 0.5), figures)
  const path = trails(a.track(event.unit!), event.revision + 1, n => a.action(n), event.unit!)
  assert.ok(path.some(ids => ids.join() === route.join()))
})

test('pause, step, speed and restart keep the selected order list, including late arrivals', () => {
  const p = new Player(load())
  const unit = p.frame.units.find(u => u.id === 'unit:de:i-8-pz-bn')!
  p.selectUnit(unit)
  const seq = p.sequence('track')
  assert.ok(seq.length >= 2)
  try {
    p.togglePlay(true)
    assert.equal(p.rev, seq[0])
    p.stop()
    assert.ok(p.unitMode)
    p.setPlayback('track', 4)
    p.step(1)
    assert.equal(p.rev, seq[1])
    p.step(-1)
    assert.equal(p.rev, seq[0])
    p.close()
    assert.equal(p.unitMode, false)
    const opening = new Set(p.archive.reel.frame(0).units.map(u => u.id))
    p.seek(p.last)
    const late = p.frame.units.find(u => !opening.has(u.id) && p.archive.track(u.id).length > 1)!
    assert.ok(late)
    p.selectUnit(late)
    const start = p.sequence('track')[0]
    p.togglePlay(true)
    assert.equal(p.rev, start)
    assert.equal(p.unit?.id, late.id)
    p.stop()
    p.selectPerspective('cw')
    assert.equal(p.focus.unit, undefined)
    assert.equal(p.model, undefined)
    assert.equal(p.unitMode, false)
  } finally {
    p.stop()
  }
})

test('all aircraft, vessels and weapons produce finite, instancing-safe geometry', () => {
  const model = (kind: MiniatureKind, country: string, id: string) => {
    const side = country === 'cw' ? 'cw' : 'axis',
      nation = country as Nation
    const a = miniature(kind, side, id, nation)
    assert.equal(a.children.length, 1)
    const mesh = a.children[0]
    assert.ok(mesh instanceof Mesh)
    const g = mesh.geometry
    assert.equal((miniature(kind, side, id, nation).children[0] as Mesh).geometry, g)
    assert.ok(g.index && g.index.count > 30)
    for (const name of ['position', 'normal', 'color'])
      assert.ok(g.getAttribute(name).array.every(Number.isFinite), id + ' ' + name)
    const { min, max } = g.boundingBox!
    assert.ok(Math.abs(min.y) < 0.0001 && max.y > 0, id + ' base')
    assert.ok(Math.abs(Math.max(max.x - min.x, max.z - min.z) - 1) < 0.0001, id + ' scale')
  }
  assert.deepEqual(
    weapons.rows
      .filter(w => w.class === 'tank')
      .map(w => w.id.split(':').at(-1))
      .sort(),
    [...tankModels].sort()
  )
  for (const v of weapons.rows) model(v.class === 'tank' ? 'tank' : 'artillery', v.nation, v.id.split(':').at(-1)!)
  for (const v of aircraft.rows) model('fighter', v.nation, v.id.split(':').at(-1)!)
  for (const v of fleet.rows) {
    assert.equal(shipType(v.ship), v.type)
    model('ship', 'cw', v.ship)
  }
  for (const c of ['it', 'de', 'cw'])
    for (const k of ['infantry', 'truck', 'scout', 'camel', 'depot', 'hq'] as const) model(k, c, '')
  for (const c of ['it', 'de', 'cw'])
    for (const k of ['light', 'medium', 'heavy'])
      for (const load of ['', ':drums', ':open', ':cases']) model('truck', c, k + load)
  model('infantry', 'it', 'bersaglieri')
  model('infantry', 'cw', 'sikh')
})
