import { Archive, bound, category, nextIndex, type Broadcast, type Mode } from './archive.ts'
import {
  layerDefault,
  onBoard,
  orderPath,
  pieces,
  stacks,
  trails,
  type Focus,
  type Layer,
  type Lens,
  type Stack,
} from './board.ts'
import type { Field, View } from './field.ts'
import type { Hit } from './overlay.ts'
import type { Frame, ReelUnit, ReelUpdate, Side } from './reel.ts'
import { sheetCenter } from './weather.ts'

export type Drawer = 'ledger' | 'journal' | 'event' | 'time' | 'stack' | 'unit' | 'search' | 'about'
export type Menu = 'lens' | 'side' | 'speed' | 'mode' | 'more'
export interface Props {
  p: Player
}
type Step = Mode | 'turns' | 'track'
type Connection = 'connected' | 'reconnecting' | 'ended' | 'lost' | 'failed'

export class Player {
  readonly archive: Archive
  readonly reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? true
  frame: Frame
  before: Frame
  groups: Stack[]
  view: View
  field?: Field
  refresh: () => void = () => {}
  side?: Side
  mode: Mode = 'highlights'
  speed = 1
  playing = false
  readonly seats?: Broadcast['seats']
  connection?: Connection
  live = false
  director = true
  layers = layerDefault
  lens: Lens = 'all'
  drawer?: Drawer
  menu?: Menu
  focus: Focus = {}
  model?: string
  expanded = false
  clean = false
  lastQuery = ''
  following = true
  unitMode = false
  routeMode = false
  #timer?: ReturnType<typeof setTimeout>
  #back?: Drawer
  constructor(archive: Archive, seats?: Broadcast['seats']) {
    this.archive = archive
    this.seats = seats
    this.mode = seats ? 'orders' : archive.sequence('orders').length ? 'highlights' : 'stages'
    if (seats) {
      this.live = !archive.reel.result
      this.connection = this.live ? 'connected' : 'ended'
    }
    const n = seats ? archive.last : 0
    this.frame = archive.reel.frame(n)
    this.before = n ? archive.reel.frame(n - 1) : this.frame
    this.groups = stacks(this.frame)
    this.view = this.#scene()
  }
  get rev() {
    return this.frame.revision
  }
  get last() {
    return this.archive.last
  }
  get streaming() {
    return this.connection === 'connected' || this.connection === 'reconnecting'
  }
  get running() {
    return this.live || this.playing
  }

  /** Always buffer accepted decisions, including when inspecting an old
   * frame. No transport control in this class can reach a commander. */
  receive(update: ReelUpdate, ended: boolean) {
    this.archive.append(update)
    const advance = this.live && this.rev !== this.last
    this.connection = ended ? 'ended' : 'connected'
    if (ended) this.live = false
    if (!advance) return this.refresh()
    this.#read(this.last)
    this.repaint(true)
    this.settle(this.director)
  }
  connectionChanged(state: Connection) {
    this.connection = state
    if (!this.streaming) this.live = false
    this.refresh()
  }
  goLive() {
    this.stop()
    this.#clear()
    this.live = this.streaming
    this.#read(this.last)
    this.repaint(true)
    this.settle(this.director)
  }
  get event() {
    return this.archive.action(this.rev, this.side)
  }
  get unit() {
    return this.focus.unit ? this.frame.units.find(u => u.id === this.focus.unit) : undefined
  }
  get track() {
    return this.focus.unit && !this.unit?.masked ? this.archive.track(this.focus.unit, this.side) : []
  }
  get orders() {
    return this.track.filter(c => c.order)
  }
  get trackTitle() {
    return this.orders.length ? 'Unit orders' : 'Unit changes'
  }
  get score() {
    return this.frame.result
  }
  get title() {
    return this.archive.reel.title
  }
  get lensActive() {
    return this.lens !== 'all' || Object.entries(this.layers).some(([k, v]) => v !== layerDefault[k as Layer])
  }

  #scene(): View {
    const id = this.focus.unit
    const event = this.routeMode || (id && !this.track.some(c => c.revision === this.rev)) ? undefined : this.event
    const history =
      id && this.layers.trails
        ? trails(this.track, this.routeMode ? this.last + 1 : this.rev, n => this.archive.action(n, this.side), id)
        : []
    const route = orderPath(event)
    if (event && !route.length && category(event) === 'combat') {
      const before = new Map(this.before.units.map(u => [u.id, u]))
      const loss = this.frame.units.find(u => !u.masked && (before.get(u.id)?.toe ?? 0) > u.toe && onBoard(u.hex))
      if (loss) route.push(loss.hex)
    }
    const flight =
      !this.focus.hex &&
      event?.airframe &&
      onBoard(event.from) &&
      (this.lens === 'air' || this.lens === 'all') &&
      this.frame.air.some(a => a.model === event.airframe!.model && a.hex === event.from)
    const figures = flight
      ? pieces(this.groups, this.lens, undefined, event.airframe!.model, { hex: event.from!, domain: 'air' })
      : pieces(this.groups, this.lens, id ?? event?.unit, this.model, this.focus)
    return {
      frame: this.frame,
      layers: this.layers,
      focus: this.focus,
      pieces: figures,
      order: { event, route, history },
      reduced: this.reduced,
    }
  }
  repaint(scene = false) {
    if (scene) this.view = this.#scene()
    this.refresh()
    this.field?.sync(this.view)
  }
  stop() {
    clearTimeout(this.#timer)
    this.playing = false
    this.live = false
  }
  #clear() {
    if (this.unitMode) this.stop()
    this.focus = {}
    this.model = undefined
    this.drawer = this.menu = this.#back = undefined
    this.expanded = false
    this.unitMode = false
    this.routeMode = false
  }
  close() {
    if (this.menu) this.menu = undefined
    else if (this.clean) this.clean = false
    else this.#clear()
    this.repaint(true)
  }
  open(drawer: Drawer) {
    this.stop()
    this.clean = false
    const same = this.drawer === drawer
    this.#clear()
    if (!same) {
      this.drawer = drawer
      this.expanded = ['ledger', 'about', 'search', 'time', 'journal'].includes(drawer)
    }
    this.repaint(true)
  }
  popup(menu: Menu) {
    this.clean = false
    this.menu = this.menu === menu ? undefined : menu
    this.repaint()
  }
  hideControls() {
    this.menu = undefined
    this.clean = !this.clean
    this.repaint()
  }
  selectPerspective(side?: Side) {
    if (!this.live) this.stop()
    this.#clear()
    this.side = side
    this.lastQuery = ''
    this.#read(this.rev)
    this.repaint(true)
  }
  toggleLayer(layer: Layer) {
    this.layers = { ...this.layers, [layer]: !this.layers[layer] }
    this.repaint(true)
  }
  setLens(lens: Lens) {
    this.lens = lens
    this.#clear()
    if (!this.live) this.stop()
    this.repaint(true)
    if (lens !== 'all' && lens !== 'ground') this.field?.theater()
  }
  showAt(lens: 'air' | 'fleet', model: string) {
    this.expanded = false
    this.focus = { ...this.focus, domain: lens }
    this.model = model
    this.repaint(true)
    if (this.focus.hex) this.field?.inspect(this.focus.hex, true)
  }
  manual() {
    if (this.running) this.director = false
    if (this.drawer === 'unit') this.following = false
    this.menu = undefined
    this.repaint()
  }
  navigate(direction: string) {
    if (direction === 'theater' || direction === 'home') {
      if (this.live) this.director = false
      else this.stop()
      this.#clear()
      this.repaint(true)
    } else this.manual()
    this.field?.navigate(direction)
  }
  pick(hit: Hit | null) {
    if (this.menu) {
      this.close()
      return
    }
    if (this.clean) {
      this.clean = false
      this.repaint()
      return
    }
    if (!hit) {
      this.close()
      return
    }
    if (hit.sheet) {
      this.stop()
      this.#clear()
      this.repaint(true)
      if (this.field) {
        const c = this.field.camera
        this.field.fly(
          {
            x: sheetCenter(hit.sheet),
            z: { A: 0, B: -19, C: -12, D: -6, E: 0 }[hit.sheet],
            y: 0.38,
            pitch: 51,
            bearing: 0,
            span: Math.max(32 / c.usable, 57 / c.ratio),
          },
          800
        )
      }
      return
    }
    if (hit.piece?.unit) this.selectUnit(hit.piece.unit)
    else if (hit.piece?.kind === 'fighter' || hit.piece?.kind === 'ship') {
      this.selectHex(hit.hex)
      this.showAt(hit.piece.kind === 'fighter' ? 'air' : 'fleet', hit.piece.model!)
    } else this.selectHex(hit.hex)
  }
  selectHex(hex: string) {
    if (!onBoard(hex)) return
    this.stop()
    this.#clear()
    this.drawer = 'stack'
    this.focus = {
      hex,
      domain: this.lens === 'air' || this.lens === 'fleet' || this.lens === 'supply' ? this.lens : undefined,
    }
    this.repaint(true)
    this.field?.inspect(hex, false)
  }
  selectUnit(unit: ReelUnit) {
    this.stop()
    const back = this.drawer
    this.#clear()
    this.drawer = 'unit'
    this.#back = back === 'search' || back === 'event' || back === 'journal' ? back : 'stack'
    this.focus = { unit: unit.id, hex: onBoard(unit.hex) ? unit.hex : undefined }
    this.lens = 'all'
    this.following = true
    this.repaint(true)
    this.field?.inspect(unit.hex, true)
  }
  back() {
    if (this.drawer === 'unit' && this.#back === 'stack' && this.unit) {
      if (onBoard(this.unit.hex)) this.selectHex(this.unit.hex)
      else this.close()
    } else if (this.drawer === 'unit' && this.#back) this.open(this.#back)
    else if (this.drawer === 'event') this.open('journal')
    else this.close()
  }
  centerSelection() {
    this.expanded = false
    this.following = true
    this.routeMode = false
    this.repaint(true)
    if (this.focus.hex) this.field?.inspect(this.focus.hex, !!this.focus.unit || !!this.model)
    else this.field?.direct(this.view.order.route, 1, false)
  }
  followRoute() {
    if (this.routeMode) return this.centerSelection()
    this.expanded = false
    this.stop()
    this.following = false
    this.routeMode = true
    this.layers = { ...this.layers, trails: true }
    this.repaint(true)
    const path = [...new Set(this.view.order.history.flat())]
    if (this.focus.hex) path.push(this.focus.hex)
    if (path.length && this.field) this.field.fly({ ...this.field.camera.frame(path), pitch: 62, bearing: 0 })
  }
  #read(n: number) {
    const old = this.frame
    this.before = n === old.revision + 1 ? old : this.archive.reel.frame(Math.max(0, n - 1), this.side)
    this.frame = this.archive.reel.frame(n, this.side)
    this.groups = stacks(this.frame)
    if (this.focus.unit) {
      const unit = this.unit
      if (!unit || (unit.masked && unit.side !== this.side)) {
        this.#clear()
        this.stop()
      } else {
        this.focus = { unit: unit.id, hex: onBoard(unit.hex) ? unit.hex : undefined }
        if (this.model && !unit.equipment.some(e => e.weapon === this.model)) this.model = undefined
      }
    }
  }
  seek(rev: number, options: { play?: boolean; direct?: boolean; details?: boolean; quiet?: boolean } = {}) {
    if (!Number.isFinite(rev)) return
    const n = bound(Math.round(rev), 0, this.last)
    if (!options.play) this.stop()
    this.menu = undefined
    if (options.details || this.drawer === 'time') {
      this.#clear()
      if (options.details) this.drawer = 'event'
    }
    this.#read(n)
    if (this.rev === this.last) {
      const caughtUp = options.play && !this.unitMode && this.streaming && !this.drawer
      this.stop()
      if (caughtUp) this.live = true
    }
    this.repaint(true)
    if (!options.quiet) this.settle(options.direct)
  }
  /** Defer the flight until a drag ends. A long scrub may cross hundreds
   * of orders in a second, each with a different destination. */
  settle(direct = false) {
    if (this.focus.unit && this.following && this.focus.hex) {
      if (this.event?.unit === this.focus.unit && this.view.order.route.length > 1 && direct) {
        this.field?.direct(this.view.order.route, this.speed)
      } else this.field?.inspect(this.focus.hex, true)
    } else if (direct && !this.focus.hex && this.view.order.route.length) {
      this.field?.direct(this.view.order.route, this.speed)
    }
  }
  sequence(mode: Step) {
    if (mode === 'track') {
      const orders = this.orders
      return (orders.length ? orders : this.track).map(c => c.revision)
    }
    if (mode === 'turns') return this.archive.turns
    return this.archive.sequence(mode, this.side)
  }
  step(dir: -1 | 1, mode: Step = this.unitMode ? 'track' : this.mode, auto = false) {
    let next = nextIndex(this.sequence(mode), this.rev, dir)
    if (next === undefined) {
      if (mode === 'track') {
        this.stop()
        this.repaint()
        return
      }
      next = dir === 1 ? this.last : 0
    }
    this.seek(next, { play: auto, direct: mode === 'track' || (this.director && mode !== 'stages' && mode !== 'turns') })
    if (mode === 'track' && this.playing && nextIndex(this.sequence('track'), this.rev, 1) === undefined) {
      this.stop()
      this.repaint()
    }
    if (this.playing) this.#schedule()
  }
  #schedule() {
    clearTimeout(this.#timer)
    const mode = this.unitMode ? 'track' : this.mode
    const delay = mode === 'actions' ? 430 : mode === 'stages' ? 1350 : mode === 'orders' ? 1850 : 2980
    this.#timer = setTimeout(() => this.step(1, mode, true), delay / this.speed)
  }
  togglePlay(track = this.unitMode) {
    this.menu = undefined
    if (this.running) {
      this.stop()
      if (track === this.unitMode) {
        this.repaint()
        return
      }
    }
    if (!track && this.rev === this.last && this.streaming) return this.goLive()
    if (!this.last) return
    if (!track && this.drawer && !['event', 'ledger', 'unit'].includes(this.drawer)) this.#clear()
    let replayStart: number | undefined
    if (track) {
      const entries = this.sequence('track')
      if (!entries.length) return
      this.following = true
      this.expanded = false
      this.routeMode = false
      // Go to the first recorded entry directly. A late-arriving unit does
      // not exist at first-1, which would lose the selected counter.
      if (nextIndex(entries, this.rev, 1) === undefined) replayStart = entries[0]
    } else if (this.rev === this.last) this.seek(0, { quiet: true })
    this.unitMode = track
    this.playing = true
    if (replayStart !== undefined) {
      this.seek(replayStart, { play: true, direct: true })
      if (nextIndex(this.sequence('track'), this.rev, 1) === undefined) {
        this.stop()
        this.repaint()
      } else if (this.playing) this.#schedule()
    } else this.step(1, track ? 'track' : this.mode, true)
  }
  setPlayback(mode: Mode | 'track', speed: number) {
    this.unitMode = mode === 'track' && !!this.focus.unit
    if (mode !== 'track') this.mode = mode
    this.speed = speed
    this.menu = undefined
    if (this.playing) this.#schedule()
    this.repaint()
  }

  key(e: KeyboardEvent) {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    if (e.key === 'Escape') {
      this.close()
      return
    }
    if (
      (e.target instanceof HTMLInputElement && e.target.type !== 'range') ||
      e.target instanceof HTMLTextAreaElement ||
      e.target instanceof HTMLSelectElement
    )
      return
    if (
      e.target instanceof HTMLInputElement &&
      !(this.seats && e.key === 'End') &&
      ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)
    )
      return
    if (e.key === ' ' && e.target instanceof HTMLButtonElement && e.target.matches(':focus-visible')) return
    switch (e.key.toLowerCase()) {
      case ' ':
        this.togglePlay()
        break
      case 'arrowright':
      case 'arrowleft':
        this.step(e.key === 'ArrowRight' ? 1 : -1, e.shiftKey ? 'stages' : 'actions')
        break
      case '[':
      case ']':
      case '{':
      case '}':
        this.step(e.key === ']' || e.key === '}' ? 1 : -1, e.shiftKey ? 'turns' : 'orders')
        break
      case 'home':
        this.seek(0)
        break
      case 'end':
        if (this.seats) this.goLive()
        else this.seek(this.last)
        break
      case 'f':
        this.navigate('theater')
        break
      case 'r':
        this.navigate('home')
        break
      case 'g':
        this.toggleLayer('grid')
        break
      case 'l':
        this.popup('lens')
        break
      case '+':
      case '=':
        this.navigate('in')
        break
      case '-':
        this.navigate('out')
        break
      case 'q':
        this.navigate('left')
        break
      case 'e':
        this.navigate('right')
        break
      case 't':
        this.open('time')
        break
      case 'j':
        this.open('journal')
        break
      case '/':
        this.open('search')
        break
      case '?':
        this.open('about')
        break
      case 'h':
        this.hideControls()
        break
      default:
        return
    }
    e.preventDefault()
  }
}
