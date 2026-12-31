import { cells, type Terrain } from '../src/world/map.ts'
import { bound, category } from './archive.ts'
import { type BoardOrder, type Focus, landmarks, type Layer, type Piece, type Point } from './board.ts'
import { Camera, type Pixel, type Projection } from './camera.ts'
import { atPoint, center } from './geo.ts'
import { elevation } from './terrain.ts'
import type { Placement } from './motion.ts'
import type { Frame, Side } from './reel.ts'
import { sheetCenter, sheets, sheetWidth, weatherNames, type Sheet } from './weather.ts'

type Brush = CanvasRenderingContext2D
const color = { axis: '#cd4f35', cw: '#2266a3' }
const light = { axis: '#ff9474', cw: '#8ad2ff' }
const tones: Record<Terrain, string> = {
  clear: '#d8bf94', gravel: '#c7a779', marsh: '#bebc9b', vegetation: '#a0a672',
  rough: '#b38d5f', mountain: '#926949', delta: '#98ae78', desert: '#d7a266', city: '#e7c692', swamp: '#90aca0', sea: '#236671',
} as Record<Terrain, string>
const tau = Math.PI * 2
const land = [...cells.values()].filter(c => c.terrain !== 'sea')
const ring = (p: Pixel, r: number, ctx: Brush) => {
  ctx.beginPath()
  ctx.arc(p.x, p.y, r, 0, tau)
}
const border = '#ffdea1'
const mono = '"IBM Plex Mono",monospace'
const display = '"Barlow Condensed",sans-serif'
const family = '"Karla",sans-serif'

function size(canvas: HTMLCanvasElement, width: number, height: number, ratio: number) {
  canvas.width = Math.round(width * ratio)
  canvas.height = Math.round(height * ratio)
  const ctx = canvas.getContext('2d')!
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  return ctx
}

export type Hit = { hex: string, piece?: Piece, sheet?:Sheet }
interface Target extends Hit, Pixel { w: number, h: number }
interface Box extends Pixel { w: number, h: number }
const overlaps = (a: Box, b: Box) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.y - b.y) < (a.h + b.h) / 2

function hexagon(c: Brush, camera: Camera, hex: string, radius: number, lift: number) {
  const { x, z } = center(hex)
  const y = elevation(hex) + lift
  c.beginPath()
  for (let i = 0; i < 6; i++) {
    const t = i * tau / 6
    const p = camera.project(x + radius * Math.sin(t), y, z + radius * Math.cos(t))
    c.lineTo(p.x, p.y)
  }
  c.closePath()
}

/** Screen-space lettering stays sharp as the relief tilts. Reserve space
 * for miniatures, then place important labels before minor settlements. */
export class Overlay {
  readonly canvas: HTMLCanvasElement
  readonly camera: Camera
  readonly navigator: Navigator
  brush!: Brush
  hits: Target[] = []
  controls: Box[] = []
  #reserved: Box[] = []
  constructor(camera: Camera, canvas: HTMLCanvasElement, inset: HTMLCanvasElement) {
    this.camera = camera
    this.canvas = canvas
    this.navigator = new Navigator(camera, inset)
  }
  resize(dpi: number) {
    this.brush = size(this.canvas, this.camera.width, this.camera.height, dpi)
    this.navigator.resize(dpi)
  }
  pick(p: Pixel): Hit | null {
    const hit = this.hits.find(t => Math.abs(t.x - p.x) <= t.w / 2 && Math.abs(t.y - p.y) <= t.h / 2)
    const hex = hit?.hex ?? this.camera.hit(p.x, p.y)
    return hit ?? (hex ? { hex } : null)
  }
  draw(pieces: Placement[], layers: Record<Layer, boolean>, order: BoardOrder, focus: Focus, hover: string | null,
    progress: number, weather: Frame['weather'], fallback?: Record<string, Side>) {
    const c = this.brush, camera = this.camera
    c.clearRect(0, 0, camera.width, camera.height)
    c.lineJoin = 'round'
    c.lineCap = 'round'
    this.hits = []
    this.#reserved = [...this.controls]
    if (fallback) this.#flat(fallback, layers)
    const physical=!fallback && camera.pixels>=13
    if (layers.trails) {
      if (!physical) for (const path of order.history) this.#trace(path, '#fff2c1b5', 2.5, true)
      if (order.event && order.route.length) this.#order(order, progress, physical)
    }
    const final = focus.hex
    const near=physical
    if (final && !near) this.#halo(final, true)
    if (hover && hover !== final && (!near || camera.pixels < 110)) this.#halo(hover, false)
    const onscreen = pieces.map(piece => {
      const p = camera.project(piece.x, (piece.rise ?? elevation(piece.hex)) + .14, piece.z)
      return { piece, p }
    }).filter(({ p }) => camera.visible(p, p.scale * 1.5)).sort((a, b) => b.p.y - a.p.y)
    if (near) {
      for (const { p, piece } of onscreen) {
        const k = (piece.size??1)*(piece.split ? .59 : 1)
        const h = Math.max(20, p.scale * k * (piece.kind === 'infantry' ? 1.28 : 1.1))
        const box = { x: p.x, y: p.y - h * .19, w: Math.max(19, p.scale * k * 1.22), h }
        this.hits.push({ ...box, piece, hex: piece.hex })
        this.#reserved.push(box)
      }
    } else {
      this.#markers(onscreen, focus)
    }
    if (layers.labels) { this.#atlas(weather); this.#names(); this.#regions() }
    this.navigator.draw(pieces, final)
  }
  #atlas(weather:Frame['weather']) {
    const c=this.brush, cam=this.camera
    if (cam.pose.span<115 || cam.pose.pitch<60 || Math.abs(Math.sin(cam.pose.bearing*Math.PI/180))>.12) return
    const tint = { normal:'#bad0cc', hot:'#ffd98c', rain:'#9dd8ff', sand:'#ffb977' }
    c.save()
    c.textAlign='center'
    c.textBaseline='middle'
    c.font='500 11px '+mono
    c.letterSpacing='.6px'
    // Keep all five tabs aligned. A tall phone has room south of the
    // desert, while the camera controls can obscure eastern Egypt above.
    const row = (above: boolean) => sheets.map(sheet => {
      const p = cam.project(sheetCenter(sheet), 0, above ? -64 : 48)
      const span = sheetWidth * p.scale
      const label = sheet + ' · ' + weatherNames[weather[sheet]].toUpperCase()
      const text = c.measureText(label).width + 33 < span ? label : sheet
      const width = c.measureText(text).width + 21
      const y = Math.round(p.y) + (above ? -8 : 22)
      const box = { x: p.x, y, w: width, h: 34 }
      if (span < 43 || p.x - width / 2 < cam.left || p.x + width / 2 > cam.width ||
          y < cam.top + 13 || y > cam.height - cam.bottom - 15 ||
          this.#reserved.some(q => overlaps(q, box))) return
      return { sheet, p, span, text, width, y, box, direction: above ? 1 : -1 }
    }).filter(entry => entry !== undefined)
    const north = row(true)
    const south = north.length < sheets.length ? row(false) : []
    for (const { sheet, p, span, text, width, y, box, direction } of south.length > north.length ? south : north) {
      c.beginPath()
      c.roundRect(p.x-width/2,y-12,width,24,12)
      c.fillStyle='#102c3485'
      c.fill()
      c.strokeStyle='#d0e0cd47'
      c.lineWidth=1
      c.stroke()
      c.fillStyle=tint[weather[sheet]]
      c.fillText(text,p.x,y)
      if(span>width+20) {
        c.beginPath()
        for(const side of [-1,1]){
          const x=p.x+side*(span/2-2)
          c.moveTo(p.x+side*(width/2+5),y)
          c.lineTo(x,y)
          c.lineTo(x,y+5*direction)
        }
        c.stroke()
      }
      this.#reserved.push(box)
      this.hits.push({...box,w:Math.max(width,40),hex:'',sheet})
    }
    c.restore()
  }
  // Readable overview when individual sculpts would be smaller than a fingertip.
  #markers(visible: { p: Projection, piece: Piece }[], focus: Focus) {
    const c = this.brush, cam = this.camera
    const radius = bound(cam.pixels * .64, 4, 8)
    const groups: { x: number, y: number, piece: Piece, size: number }[] = []
    for (const { piece, p } of visible.sort((a, b) =>
      Number(b.piece.hex === focus.hex) - Number(a.piece.hex === focus.hex) || b.piece.count - a.piece.count)) {
      const close = groups.find(g => g.piece.side === piece.side && Math.hypot(g.x - p.x, g.y - p.y) < radius * 2.1)
      if (close) close.size++
      else groups.push({ x: p.x, y: p.y, piece, size: 1 })
    }
    this.hits.push(...groups.map(g => ({ ...g, hex: g.piece.hex, w: radius * 2 + 5, h: radius * 2 + 5 })))
    for (const g of groups.reverse()) {
      const r = radius + Math.min(4, Math.log2(g.size)), { side, hex } = g.piece
      this.#reserved.push({ ...g, w: 2 * r + 5, h: 2 * r + 5 })
      c.save()
      c.translate(g.x, g.y)
      if (side === 'axis') c.rotate(Math.PI / 4)
      c.beginPath()
      if (side === 'axis') c.roundRect(-r * .828, -r * .828, r * 1.656, r * 1.656, .9)
      else c.arc(0, 0, r, 0, tau)
      c.fillStyle = color[side]
      c.lineWidth = hex === focus.hex ? 2.8 : 1.2
      c.strokeStyle = hex === focus.hex ? '#ffd370' : '#fff2d9'
      c.shadowColor = '#261f17a8'
      c.shadowBlur = 3
      c.shadowOffsetY = 1
      c.fill()
      c.shadowColor = 'transparent'
      c.stroke()
      if (g.size > 1) {
        c.fillStyle = '#ffefc0'
        c.fillRect(-1.35, -1.35, 2.7, 2.7)
      }
      c.restore()
    }
  }
  #halo(hex: string, active: boolean) {
    const c = this.brush
    hexagon(c, this.camera, hex, .92, .052)
    c.fillStyle = active ? '#ffedab08' : '#fff9dd16'
    c.strokeStyle = active ? '#ffefb4' : '#ffffffbd'
    c.lineWidth = active ? 2 : 1.45
    c.shadowColor = '#543a1d'
    c.shadowBlur = 3
    c.fill()
    c.stroke()
    c.shadowBlur = 0
  }
  #trace(ids: string[], ink: string, width: number, dotted = false) {
    const c = this.brush
    c.beginPath()
    for (const id of ids) {
      const p = this.camera.projectHex(id, .124)
      if (p.scale < 0) return
      c.lineTo(p.x, p.y)
    }
    c.lineWidth = width + 2.5
    c.strokeStyle = '#171c2587'
    c.stroke()
    c.lineWidth = width
    c.strokeStyle = ink
    if (dotted) c.setLineDash([5, 6])
    c.stroke()
    c.setLineDash([])
  }
  #order({ event, route }: BoardOrder, progress: number, physical:boolean) {
    if (!event) return
    const c = this.brush, cam = this.camera, kind = category(event)
    const target = cam.projectHex(route.at(-1)!, .145)
    const origin = cam.projectHex(route[0], .145)
    if (target.scale < 0 || origin.scale < 0) return
    const ink = light[event.actor]
    const airborne = kind === 'air' || kind === 'combat'
    if (physical && !airborne) return
    if (route.length > 1) {
      if (airborne) {
        const arc = Math.min(122, Math.hypot(target.x - origin.x, target.y - origin.y) * .38)
        const mx = (origin.x + target.x) / 2, my = (origin.y + target.y) / 2 - arc
        c.beginPath()
        c.moveTo(origin.x, origin.y)
        c.quadraticCurveTo(mx, my, target.x, target.y)
        c.strokeStyle = '#20252e80'
        c.lineWidth = 4.5
        c.stroke()
        c.setLineDash([5, 6])
        c.lineWidth = 2.5
        c.strokeStyle = '#fff0bc'
        c.stroke()
        c.setLineDash([])
        const u = 1 - progress
        ring({ x: u * u * origin.x + 2 * u * progress * mx + progress * progress * target.x,
          y: u * u * origin.y + 2 * u * progress * my + progress * progress * target.y }, 4, c)
        c.fillStyle = '#ffe08b'
        c.fill()
      } else {
        this.#trace(route, ink, 4)
        for (const hex of route.slice(0, -1)) {
          const p = cam.projectHex(hex, .142)
          ring(p, 4.5, c)
          c.lineWidth = 2
          c.strokeStyle = '#fff3c9'
          c.fillStyle = color[event.actor]
          c.fill()
          c.stroke()
        }
      }
    }
    if (physical || !cam.visible(target, target.scale * 1.7)) return
    const r = bound(target.scale * .764, 13, 204)
    c.save()
    c.translate(target.x, target.y)
    c.scale(1, Math.sin(cam.pose.pitch * Math.PI / 180))
    c.beginPath()
    c.arc(0, 0, r, 0, tau)
    c.strokeStyle = '#20242880'
    c.lineWidth = 4
    c.stroke()
    c.strokeStyle = kind === 'combat' ? '#ffb08c' : border
    c.lineWidth = 2
    c.stroke()
    if (progress < 1) {
      c.globalAlpha = (1 - progress) * .85
      c.beginPath()
      c.arc(0, 0, r * (1.01 + progress * .6), 0, tau)
      c.stroke()
    }
    c.restore()
  }
  #regions() {
    const c = this.brush, cam = this.camera, px = cam.pixels
    const write = (name: string, x: number, z: number, ink: string, size: number, spacing: number, angle: number) => {
      const p = cam.project(x, .1, z)
      if (!cam.visible(p, 90) || p.y < 75 || p.y > cam.height - 122) return
      const id = atPoint(x, z)
      if (ink === '#ddffff91' && id && cells.get(id)?.terrain !== 'sea') return
      c.save()
      c.translate(p.x, p.y)
      c.rotate(angle)
      c.fillStyle = ink
      if (ink==='#ddffff91') {
        c.shadowBlur=4
        c.shadowColor='#0d3a42'
        c.fillStyle='#eaffffc7'
      }
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      c.font = 'italic ' + size + 'px "Source Serif 4",serif'
      c.letterSpacing = spacing + 'px'
      const box = {...p,w:c.measureText(name).width+8,h:size+12}
      if (box.x-box.w/2>=cam.left && box.x+box.w/2<cam.width &&
          !this.#reserved.some(r=>overlaps(r,box))) {
        c.fillText(name, 0, 0)
        this.#reserved.push(box)
      }
      c.restore()
    }
    if (px < 24) {
      const f = bound(px * 2, 13, 22)
      write('L I B Y A', -57, 16, '#62452f8f', f, 3, 0)
      write('E G Y P T', 81, 23, '#62452f8f', f, 3, 0)
      write('Mediterranean Sea', 12, -39, '#ddffff91', f, 3.2, 0)
    } else if (px < 100) {
      const x = cam.pose.x, z = cam.pose.z
      if (x > -83 && x < 136 && z < 8) {
        const sea = cam.ground(cam.centerX + (cam.width - cam.left) * (cam.width<620 ? 0.034:.142),
          cam.top + (cam.height - cam.top - cam.bottom) * .103)
        if (sea.z < z && sea.z < -8 && Math.abs(cam.pose.bearing % 360) < 61)
          write('Mediterranean Sea', sea.x, sea.z, '#ddffff91', cam.width < 620 ? 13 : 17, 2.2, -.035)
      }
    }
  }
  #names() {
    const c = this.brush, cam = this.camera, written = new Set<string>()
    const small = cam.width < 620
    const safeTop = cam.top + 9, safeBottom = cam.height - cam.bottom - 14
    for (const { hex, name, rank, key } of landmarks) {
      if (written.has(name) || key === 'alexandria-east') continue
      const p = cam.projectHex(hex)
      if (!cam.visible(p) || p.scale < [0, 45, 23, 8.8, 0][rank]) continue
      if (p.x < cam.left || p.y < safeTop || p.y > safeBottom + 30) continue
      const large = rank >= 3, str = large ? name.toUpperCase() : name
      const em = (small ? 11 : 12) + (large ? rank === 4 ? 5 : 2 : 0) + (cam.pixels > 98 ? 2 : 0)
      c.font = large ? '600 ' + em + 'px ' + display : '750 ' + em + 'px ' + family
      c.letterSpacing = large ? '1.35px' : '.12px'
      c.textBaseline = 'middle'
      c.textAlign = 'center'
      const w = c.measureText(str).width + 10, h = em + 7
      const radius = this.hits.some(hit => hit.hex === hex) ? Math.min(121, Math.max(10, p.scale * .76)) : 5
      const y = radius + h * .52 + 5, x = (radius + w * .5) + 6
      const offsets = cells.get(hex)!.coastal ? [[0, -y], [x, -y * .65], [-x, -y * .65], [x, 0], [-x, 0], [0, y]]
        : [[0, y], [x, 0], [-x, 0], [0, -y], [-x, y * .72], [x, y * .72]]
      let box: Box | undefined
      for (const [dx, dy] of offsets) {
        const candidate = { x: p.x + dx, y: p.y + dy, w, h }
        if (candidate.x - w * .5 < cam.left + 8 || candidate.x + w * .5 > cam.width - 8 ||
          candidate.y < safeTop || candidate.y > safeBottom) continue
        if (this.#reserved.every(b => !overlaps(b, candidate))) { box = candidate; break }
      }
      if (!box) continue
      const behind = cam.ground(box.x, box.y)
      const id = atPoint(behind.x, behind.z)
      const onSea = (!id && behind.z < 0) || id && cells.get(id)?.terrain === 'sea'
      const ink = onSea ? '#fff5d8' : '#392d20', edge = onSea ? '#173742b0' : '#f2dcb5cf'
      c.fillStyle = ink
      if (radius === 5) {
        ring(p, large ? 3.5 : 2, c)
        c.fill()
        c.strokeStyle = edge
        c.lineWidth = 1
        c.stroke()
      } else if (large && Math.hypot(box.x - p.x, box.y - p.y) > radius + 16) {
        const t = Math.atan2(box.y - p.y, box.x - p.x)
        c.beginPath()
        c.moveTo(p.x + Math.cos(t) * radius, p.y + Math.sin(t) * radius * .82)
        c.lineTo(box.x - Math.cos(t) * Math.min(w * .49, h * .48 / Math.max(.01, Math.abs(Math.sin(t)))),
          box.y - Math.sin(t) * Math.min(w * .49, h * .48 / Math.max(.01, Math.abs(Math.sin(t)))))
        c.strokeStyle = onSea ? '#ffeec088' : '#63462eac'
        c.lineWidth = 1
        c.stroke()
      }
      c.lineWidth = large ? 3.2 : 2.8
      c.strokeStyle = edge
      c.strokeText(str, box.x, box.y)
      c.fillText(str, box.x, box.y)
      this.#reserved.push({ ...box, w: w + 8, h: h + 5 })
      this.hits.push({ ...box, hex })
      written.add(name)
    }
    c.letterSpacing = '0px'
    if (cam.pixels > 103) {
      const limit = Math.ceil(cam.width / cam.pixels) + 3
      c.font = '500 10px ' + mono
      c.textBaseline = 'middle'
      c.textAlign = 'center'
      c.fillStyle = '#553b2785'
      for (const cell of land) {
        const { x, z } = center(cell.id)
        if (Math.abs(x - cam.pose.x) > limit * 2 || Math.abs(z - cam.pose.z) > limit * 3) continue
        const p = cam.project(x, elevation(cell.id), z + .705)
        if (cam.visible(p) && p.scale > 94 && !this.#reserved.some(r => overlaps(r, { ...p, w: 36, h: 12 })))
          c.fillText(cell.id, p.x, p.y)
      }
    }
  }
  #flat(owners: Record<string, Side>, layers: Record<Layer, boolean>) {
    const c = this.brush, cam = this.camera
    c.fillStyle = '#204f58'
    c.fillRect(0, 0, cam.width, cam.height)
    for (const v of land) {
      const p = cam.projectHex(v.id)
      if (!cam.visible(p, p.scale * 1.5)) continue
      hexagon(c, cam, v.id, 1.02, 0)
      c.fillStyle = tones[v.terrain]
      c.fill()
      if (layers.grid) { c.strokeStyle = '#6441323a'; c.lineWidth = .65; c.stroke() }
      if (layers.control && owners[v.id]) { c.fillStyle = color[owners[v.id]] + '45'; c.fill() }
    }
  }
}

class Navigator {
  readonly camera: Camera
  readonly canvas: HTMLCanvasElement
  readonly base = document.createElement('canvas')
  #ctx!: Brush
  #w = 0
  #h = 0
  #ratio = 1
  constructor(camera: Camera, canvas: HTMLCanvasElement) {
    this.camera = camera
    this.canvas = canvas
  }
  resize(ratio: number) {
    this.#w = this.canvas.clientWidth
    this.#h = this.canvas.clientHeight
    if (!this.#w || !this.#h) return
    this.#ctx = size(this.canvas, this.#w, this.#h, ratio)
    const c = size(this.base, this.#w, this.#h, ratio)
    this.#ratio = Math.min((this.#w - 10) / 288, (this.#h - 6) / 104)
    c.fillStyle = '#cfbc98'
    for (const cell of land) {
      const p = this.#project(center(cell.id))
      c.fillRect(p.x - this.#ratio, p.y - this.#ratio, 2.3 * this.#ratio, 2.14 * this.#ratio)
    }
  }
  #project({ x, z }: Point) {
    return { x: this.#w / 2 + x * this.#ratio, y: this.#h / 2 + (z + 5) * this.#ratio }
  }
  point(x: number, y: number) {
    return { x: (x - this.#w / 2) / this.#ratio, z: (y - this.#h / 2) / this.#ratio - 5 }
  }
  draw(pieces: Piece[], hex?: string) {
    const c = this.#ctx, cam = this.camera
    if (!c || !this.#w || !this.#h) return
    c.clearRect(0, 0, this.#w, this.#h)
    c.drawImage(this.base, 0, 0, this.#w, this.#h)
    for (const p of pieces) {
      const pos = this.#project(p)
      c.fillStyle = p.hex === hex ? '#fff6dc' : p.side === 'cw' ? '#3f9cda' : '#e36841'
      ring(pos, 1.5, c)
      c.fill()
    }
    const x = cam.width, y = cam.height - cam.bottom
    c.beginPath()
    for (const [a, b] of [[cam.left, cam.top], [x, cam.top], [x, y], [cam.left, y]]) {
      const p = this.#project(cam.ground(a, b))
      c.lineTo(p.x, p.y)
    }
    c.closePath()
    c.fillStyle = '#ffe8a131'
    c.lineWidth = 1.35
    c.strokeStyle = '#fff3c8'
    c.fill()
    c.stroke()
    const m = this.#project(cam.pose)
    c.fillStyle = '#ffffff'
    c.fillRect(m.x - 1, m.y - 1, 2, 2)
  }
}
