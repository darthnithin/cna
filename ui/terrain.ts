import * as THREE from 'three'
import { Batch, hash, ink, lerp, offset, smooth, type Point } from './terrain/geometry.ts'
import { boardTiles, flat, visitSides, type Side, type Tile } from './terrain/layout.ts'
import { buildings, landforms } from './terrain/landforms.ts'
import { drawCrossing } from './terrain/crossings.ts'
import { paper, water } from './terrain/sea.ts'

export { elevation } from './terrain/layout.ts'

function tabletop(body: Batch, t: Tile) {
  const { p, corners, tone, across } = t
  const center = body.vertex(p, tone, 1.03)
  for (let i = 0; i < 6; i++) {
    const q = corners[i]
    const inner = lerp(p, q, flat)
    inner.y = p.y
    const contrast = hash(i, Math.round(t.random * 10000))
    body.vertex(inner, tone, 0.978 + 0.06 * contrast)
    const outer = tone.clone()
    for (const neighbor of [across[i], across[(i + 5) % 6]]) {
      if (!neighbor) continue
      if (neighbor.p.y === 0) outer.lerp(ink(0xffebc2), 0.4)
      else outer.lerp(neighbor.tone, 0.14)
    }
    body.vertex(q, outer, 0.955 + 0.07 * contrast)
  }
  for (let i = 0; i < 6; i++) {
    const a = center + 1 + 2 * i, b = center + 1 + 2 * ((i + 1) % 6)
    body.face(center, b, a)
    body.face(a, b, b + 1)
    body.face(a, b + 1, a + 1)
  }
}

function flank(body: Batch, line: Batch, side: Side) {
  const { a, b, start, end, lowStart, lowEnd, data } = side
  if (!a.p.y) return
  const cliff = data?.features.includes('escarpment')
  if (!b) {
    // Three layers along the physical cut of the model.
    const first = offset(start, 0, -0.068, 0), second = offset(end, 0, -0.068, 0)
    const foot = offset(lowStart, 0, 0.095, 0), heel = offset(lowEnd, 0, 0.095, 0)
    body.quad(start, end, second, first, ink(0xd5ac75))
    body.quad(first, second, heel, foot, ink(0x805336))
    body.quad(foot, heel, lowEnd, lowStart, ink(0x483326))
    return
  }
  const shore = b.p.y === 0
  const cut = cliff ? ink(0x9d542d) : shore ? ink(0xca9e69) : ink(0xb98351)
  if (start.y - lowStart.y > 0.00001) body.tri(start, end, lowStart, cut)
  if (end.y - lowEnd.y > 0.00001) body.tri(end, lowEnd, lowStart, cut, 0.89)
  if (shore) {
    const shifted = (p: Point, amount: number) => offset(p,
      (b.p.x - a.p.x) * amount, 0, (b.p.z - a.p.z) * amount)
    const beach = 0.018 + 0.015 * b.random
    line.strip(shifted(lowStart, beach), shifted(lowEnd, beach), 0.085, ink(0xd8dabb), 0.008)
    const i = a.random * 0.3
    line.strip(shifted(lerp(lowStart, lowEnd, i), 0.08),
      shifted(lerp(lowStart, lowEnd, i + 0.48), 0.09), 0.023, ink(0xabcdb8), 0.009, 0.32)
  }
}

function engravedGrid(xyz: number[], rgb: number[]) {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3))
  const material = new THREE.LineBasicMaterial({
    vertexColors: true, transparent: true, opacity: 0.21, depthWrite: false,
  })
  const grid = new THREE.LineSegments(g, material)
  grid.name = 'Engraved hex grid'
  grid.onBeforeRender = (_renderer, _scene, camera) => {
    const m = camera.matrixWorld.elements, p = camera.projectionMatrix.elements
    const distance = p[15] === 0 ? Math.abs(m[13]) / Math.max(0.2, Math.abs(m[9])) : 1
    const viewHeight = 2 * distance / p[5]
    material.opacity = 0.238 - 0.167 * smooth(15, 86, viewHeight)
  }
  return grid
}

/** Static geometry only. The game state, camera, labels and forces live elsewhere. */
export function terrain() {
  const group = new THREE.Group(), surface = new THREE.Group()
  group.name = 'North Africa relief'
  surface.name = 'Playable surface'
  const body = new Batch(), relief = new Batch(), line = new Batch(), transport = new Batch()
  const homes = new Batch()
  const ornaments = new Map<string, [first:number, end:number, floor:number]>()
  const xyz: number[] = [], rgb: number[] = []
  for (const t of boardTiles()) {
    if (t.p.y === 0) continue
    tabletop(body, t)
    buildings(homes, t)
    const first=relief.count
    landforms(relief, t)
    if (first!==relief.count) ornaments.set(t.cell.id, [first, relief.count, t.p.y])
  }
  visitSides(side => {
    const { a, start, end } = side
    const c = ink(a.p.y ? 0x60472e : 0xbed8cc)
    xyz.push(start.x, start.y + 0.005, start.z, end.x, end.y + 0.005, end.z)
    rgb.push(c.r, c.g, c.b, c.r, c.g, c.b)
    flank(body, line, side)
    drawCrossing(side, line, transport)
  })
  const sea = water()
  const grid = engravedGrid(xyz, rgb)
  const routes = transport.finish('Roads, tracks and railways', undefined, true)
  surface.add(body.finish('Relief and coastline', paper()), sea.surface)
  const details=relief.finish('Dunes, outcrops and cultivated land')
  const towns=homes.finish('Settlements and quays')
  towns.castShadow=true
  group.add(sea.padding, surface, line.finish('Drainage and escarpments', undefined, true), details, towns, grid, routes)

  // Lower only the ornaments under a newly occupied base. Keep the actual
  // playable surface, roads, towns and quay heights unchanged.
  const pos=details.geometry.getAttribute('position') as THREE.BufferAttribute
  const original=Float32Array.from({length:pos.count},(_,i)=>pos.getY(i))
  let occupied = new Set<string>()
  function clearBases(locations: Iterable<string>) {
    const next=new Set(locations)
    function adjust(id:string, restore:boolean) {
      const range = ornaments.get(id)
      if (!range) return
      const [first,end,y] = range
      for (let i=first;i<end;i++) pos.setY(i,restore ? original[i] : Math.min(original[i],y+.012))
      pos.addUpdateRange(first*3,(end-first)*3)
      pos.needsUpdate=true
    }
    for (const id of next) if (!occupied.has(id)) adjust(id,false)
    for (const id of occupied) if (!next.has(id)) adjust(id,true)
    occupied = next
  }
  return { group, grid, routes, surface, clearBases }
}
