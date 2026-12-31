import { bound, sideName } from './archive.ts'
import { type BoardOrder, type Focus, type Layer, locationName, onBoard, type Piece } from './board.ts'
import { Camera, ease, type Pixel, type Pose } from './camera.ts'
import { movingPieces } from './motion.ts'
import { Diorama } from './diorama.ts'
import { Overlay, type Hit } from './overlay.ts'
import type { Frame } from './reel.ts'
import {weatherNames} from './weather.ts'

export interface View {
  frame: Frame
  pieces: Piece[]
  order: BoardOrder
  focus: Focus
  layers: Record<Layer, boolean>
  reduced: boolean
}

type Pointer = Pixel & { id: number }
type Gesture = { start: Pixel, rotate: boolean, moved: boolean }

export class Field {
  readonly camera = new Camera()
  readonly overlay: Overlay
  readonly world?: Diorama
  readonly #root: HTMLElement
  readonly #canvas: HTMLCanvasElement
  readonly #tip: HTMLElement
  readonly #needle: HTMLElement
  readonly #contacts = new Map<number, Pointer>()
  readonly #abort = new AbortController()
  readonly #resize: ResizeObserver
  #view: View
  #scenario: string
  #gesture?: Gesture
  #hover: string | null = null
  #home = true
  #beforeAtlas?: { home: boolean, pose: Pose }
  #macro?: string
  #busy = 0
  #dirty = false
  #transition?: { start: number, duration: number }
  #manual: () => void
  #pick: (hit: Hit | null) => void

  constructor(root: HTMLElement, initial: View, scenario: string, pick: (h: Hit | null) => void, manual: () => void) {
    this.#root = root
    this.#scenario = scenario
    this.#view = initial
    this.#manual = manual
    this.#pick = pick
    const canvas = root.querySelector<HTMLCanvasElement>('#relief')!
    this.#canvas = canvas
    this.#tip = root.querySelector('#hover-tip')!
    this.#needle = root.querySelector('#needle')!
    this.overlay = new Overlay(this.camera, root.querySelector('#type')!, root.querySelector('#locator')!)
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: true, powerPreference: 'high-performance' })
    if (gl) {
      this.world = new Diorama(canvas, gl)
      canvas.addEventListener('webglcontextrestored', () => this.request(), { signal: this.#abort.signal })
    } else root.classList.add('flat')
    this.#bind()
    this.resize()
    this.#resize = new ResizeObserver(() => this.resize())
    this.#resize.observe(root)
    if (initial.layers.control) this.world?.control(initial.frame.control)
    cancelAnimationFrame(this.#busy)
    this.#draw(performance.now())
    document.fonts.ready.then(() => this.request(false))
  }
  dispose() {
    this.#abort.abort()
    this.#resize.disconnect()
    cancelAnimationFrame(this.#busy)
    this.world?.dispose()
  }
  resize() {
    const width = this.#root.clientWidth, height = this.#root.clientHeight
    const clean = !!this.#root.querySelector('.stage.clean')
    const panel = !clean && this.#root.querySelector<HTMLElement>('#drawer')
    const mobile = width < 760 && height > 500
    const header = clean ? 0 : this.#root.querySelector('header')!.clientHeight
    const bottom = clean ? 0 : this.#root.querySelector('footer')!.clientHeight
    const occupied = mobile && panel ? height - panel.offsetTop : bottom
    const inset = !mobile && panel ? panel.offsetWidth + 20 : 0
    const cam = this.camera
    const origin=this.#root.getBoundingClientRect()
    this.overlay.controls=[]
    for(const node of this.#root.querySelectorAll<HTMLElement>('.map-controls,.inset,.balance,.headline')){
      const rect=node.getBoundingClientRect()
      if(!rect.width || getComputedStyle(node).visibility==='hidden')continue
      this.overlay.controls.push({x:rect.left-origin.left+rect.width/2,y:rect.top-origin.top+rect.height/2,
        w:rect.width+16,h:rect.height+14})
    }
    if (width === cam.width && height === cam.height && header === cam.top && inset === cam.left && occupied === cam.bottom) return
    cam.resize(width, height, inset, header, occupied)
    if (this.#home) cam.set(cam.home(this.#scenario))
    else if (this.#beforeAtlas) cam.set(cam.theater())
    else if (this.#macro && this.#macro===this.#view.focus.hex && !cam.flight)
      cam.set(this.#portrait(this.#macro))
    else if (!cam.flight) cam.set(cam.pose)
    const dpi = Math.min(devicePixelRatio, 2.5)
    this.overlay.resize(dpi)
    this.world?.resize(cam, Math.min(dpi, 2, Math.sqrt(3280000 / (width * height))))
    this.request()
  }

  sync(view: View) {
    const old = this.#view
    this.#view = view
    this.resize()
    if (view.layers.control && (!old.layers.control || old.frame !== view.frame)) this.world?.control(view.frame.control)
    if (view.frame !== old.frame) {
      this.#transition = undefined
      this.#clearHover()
    }
    if (view.pieces !== old.pieces || view.layers !== old.layers || view.order !== old.order ||
      view.focus.hex !== old.focus.hex || view.focus.unit !== old.focus.unit) this.request()
  }
  request(geometry = true) {
    this.#dirty ||= geometry
    if (!this.#busy) this.#busy = requestAnimationFrame(this.#draw)
  }
  #draw = (now: number) => {
    this.#busy = 0
    const cam = this.camera, { pieces, frame, layers, focus, order } = this.#view
    const moved = cam.tick(now)
    let progress = 1
    if (this.#transition) {
      progress = ease(bound((now - this.#transition.start) / this.#transition.duration, 0, 1))
      if (progress === 1) this.#transition = undefined
      this.#dirty = true
    }
    const placed=movingPieces(pieces,order,progress)
    if (moved || this.#dirty) {
      this.#needle.style.transform = 'rotate(' + cam.pose.bearing + 'deg)'
      this.world?.draw(cam, placed, layers, order, progress, frame.weather,focus.hex)
      this.#dirty = false
    }
    this.overlay.draw(placed, layers, order, focus, this.#hover, progress, frame.weather, this.world ? undefined : frame.control)
    if (cam.flight || this.#transition) this.request()
  }

  fly(to: Partial<Pose>, duration = 700) {
    this.#leaveAtlas()
    this.#home = false
    this.#macro=undefined
    this.camera.fly(to, this.#view.reduced ? 0 : duration)
    this.#clearHover()
    this.request()
  }
  home() {
    this.fly(this.camera.home(this.#scenario), 780)
    this.#home = true
  }
  theater() {
    if (this.#beforeAtlas) return
    const saved = { home: this.#home, pose: this.camera.flight?.to ?? this.camera.pose }
    this.fly(this.camera.theater(), 920)
    this.#beforeAtlas = saved
    this.#root.classList.add('atlas')
    this.resize()
  }
  #leaveAtlas() {
    if (!this.#beforeAtlas) return
    this.#beforeAtlas = undefined
    this.#root.classList.remove('atlas')
    this.resize()
  }
  #portrait(hex: string) {
    const {focus,pieces}=this.#view
    const subject=pieces.find(p=>p.hex===hex && (!focus.unit || p.unit?.id===focus.unit))
    return subject?this.camera.portrait(subject,pieces):this.camera.focus(hex)
  }
  inspect(hex: string, macro: boolean) {
    if (!onBoard(hex)) return
    const next = macro ? this.#portrait(hex) : this.camera.focus(hex, false)
    this.fly(next, macro ? 850 : 660)
    if(macro)this.#macro=hex
  }
  locate(hex: string) {
    if (onBoard(hex)) this.fly({ ...this.camera.focus(hex, false), span: 16 })
  }
  direct(path: string[], speed: number, animate = true) {
    if (!path.length) return
    const ms = Math.min(850, 890 / speed)
    const { event } = this.#view.order
    const truck = path.length===1 && this.#view.pieces.find(p=>p.unit?.id===event?.unit && p.kind==='truck')
    const cam=this.camera
    const shot = truck ? { ...cam.portrait(truck,this.#view.pieces),span:Math.max(3.4/cam.usable,4.34/cam.ratio) }
      : { ...cam.frame(path), bearing:this.#view.focus.unit?cam.pose.bearing:-13 }
    this.fly(shot, ms)
    if (animate && !this.#view.reduced) {
      this.#transition = { start: performance.now() + ms * .59, duration: Math.min(980, 1050 / speed) }
    }
  }
  navigate(direction: string) {
    const c = this.camera, to = c.flight?.to ?? c.pose
    if (direction === 'home') return this.home()
    if (direction === 'theater') {
      if (!this.#beforeAtlas) return this.theater()
      const { home, pose } = this.#beforeAtlas
      return home ? this.home() : this.fly(pose, 920)
    }
    if (direction === 'north') return this.fly({ bearing: 0 }, 430)
    const zoom = direction === 'in' || direction === 'out'
    if (zoom) this.fly({ ...to, span: to.span * (direction === 'in' ? .65 : 1.54) }, 330)
    else if (direction === 'tilt') this.fly({ ...to, pitch: to.pitch > 63 ? 34 : 81 }, 480)
    else if (direction === 'left' || direction === 'right')
      this.fly({ ...to, bearing: to.bearing + (direction === 'left' ? 25 : -25) }, 355)
  }
  #take() {
    this.#leaveAtlas()
    this.#home = false
    this.#macro=undefined
    this.#manual()
    this.camera.flight = undefined
    this.#clearHover()
  }
  #clearHover() {
    this.#tip.hidden = true
    this.#canvas.classList.remove('over')
    if (this.#hover) { this.#hover = null; this.request(false) }
  }
  #tooltip(p: Pixel, hit: Hit | null) {
    if (!hit || this.camera.flight) return this.#clearHover()
    const { piece, hex, sheet } = hit, name = locationName(hex)
    const tip = this.#tip
    this.#hover = hex
    const who = piece?.name ?? (piece ? piece.kind === 'depot' ? 'Supply' :
      piece.kind === 'fighter' ? 'Aircraft' : piece.kind === 'ship' ? 'Fleet' : 'Ground' : '')
    tip.replaceChildren()
    const badge = document.createElement('strong')
    badge.textContent = sheet ? 'Explore sheet '+sheet : piece ? who : name
    if (piece) badge.className = piece.side
    tip.append(badge)
    const rest = document.createElement('span')
    rest.textContent = sheet?weatherNames[this.#view.frame.weather[sheet]] : [piece ? sideName[piece.side] : '', name !== hex ? hex : '', piece ? name : '',
      piece && piece.count > 1 ? piece.count + (piece.kind === 'fighter' ? ' aircraft' : piece.kind === 'ship' ? ' ships' : ' in stack') : '',
      !piece && this.#view.frame.control[hex] ? sideName[this.#view.frame.control[hex]] + ' control' : ''].filter(Boolean).join(' · ')
    if (rest.textContent) tip.append(rest)
    tip.hidden = false
    tip.style.left = bound(p.x + 16, 9, this.camera.width - tip.offsetWidth - 9) + 'px'
    tip.style.top = bound(p.y - tip.offsetHeight - 15, 7, this.camera.height - tip.offsetHeight - 7) + 'px'
    this.#canvas.classList.toggle('over', !!piece || !!sheet)
    this.request(false)
  }
  #bind() {
    const canvas = this.#canvas, cam = this.camera, refs = this.#contacts
    const options = { signal: this.#abort.signal }
    function local(e: MouseEvent, node: HTMLElement): Pixel {
      const r = node.getBoundingClientRect()
      return { x: e.clientX - r.x, y: e.clientY - r.y }
    }
    canvas.addEventListener('contextmenu', e => e.preventDefault(), options)
    canvas.addEventListener('wheel', e => {
      e.preventDefault()
      this.#take()
      const delta = e.deltaY * (e.deltaMode === 1 ? 18 : 1)
      cam.zoom(Math.exp(bound(delta * (e.ctrlKey ? .012 : .0022), -.53, .53)), local(e, canvas))
      this.request()
    }, { ...options, passive: false })
    canvas.addEventListener('pointerdown', e => {
      const p = local(e, canvas)
      if (refs.size === 0) this.#gesture = { start: p, rotate: e.button !== 0 || e.altKey || e.shiftKey, moved: false }
      else if (this.#gesture) this.#gesture.moved = true
      refs.set(e.pointerId, { ...p, id: e.pointerId })
      this.#clearHover()
      canvas.setPointerCapture(e.pointerId)
    }, options)
    canvas.addEventListener('pointermove', e => {
      const p = local(e, canvas), last = refs.get(e.pointerId), g = this.#gesture
      if (!g || !last) {
        if (e.pointerType !== 'touch') this.#tooltip(p, this.overlay.pick(p))
        return
      }
      if (!g.moved && Math.hypot(g.start.x - p.x, g.start.y - p.y) < 4) return
      if (!g.moved || refs.size > 1 && !canvas.classList.contains('dragging')) this.#take()
      g.moved = true
      canvas.classList.add('dragging')
      const other = [...refs.values()].find(q => q.id !== e.pointerId)
      if (other) {
        const old = Math.hypot(last.x - other.x, last.y - other.y)
        const now = Math.hypot(p.x - other.x, p.y - other.y)
        const a = Math.atan2(last.y - other.y, last.x - other.x) - Math.atan2(p.y - other.y, p.x - other.x)
        const delta = Math.atan2(Math.sin(a), Math.cos(a)) * 180 / Math.PI
        if (now > 15 && old > 15) {
          cam.zoom(old / now, { x: (other.x + p.x) / 2, y: (other.y + p.y) / 2 })
          cam.set({ bearing: cam.pose.bearing - delta, pitch: cam.pose.pitch + (p.y - last.y) * .121 })
        }
      } else if (g.rotate) {
        cam.set({ bearing: cam.pose.bearing - (p.x - last.x) * .31, pitch: cam.pose.pitch + (p.y - last.y) * .256 })
      } else cam.pan(last, p)
      refs.set(e.pointerId, { ...p, id: e.pointerId })
      this.request()
    }, options)
    const done = (e: PointerEvent) => {
      const g = this.#gesture
      if (!refs.delete(e.pointerId) || refs.size) return
      canvas.classList.remove('dragging')
      this.#gesture = undefined
      if (!g?.moved && !g?.rotate && e.type === 'pointerup') this.#pick(this.overlay.pick(local(e, canvas)))
    }
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) canvas.addEventListener(name, done, options)
    canvas.addEventListener('pointerleave', () => this.#clearHover(), options)
    const inset = this.overlay.navigator.canvas
    const jump = (e: PointerEvent) => {
      const p = local(e, inset)
      const target = this.overlay.navigator.point(p.x, p.y)
      this.fly({ ...target, span: bound(cam.pose.span, 11, 60), pitch: 52 }, e.type === 'pointerdown' ? 560 : 90)
    }
    inset.addEventListener('pointerdown', e => {
      this.#take()
      inset.setPointerCapture(e.pointerId)
      jump(e)
    }, options)
    inset.addEventListener('pointermove', e => { if (inset.hasPointerCapture(e.pointerId)) jump(e) }, options)
  }
}
