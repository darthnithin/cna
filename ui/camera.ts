import { PerspectiveCamera, Vector3 } from 'three'
import { bound } from './archive.ts'
import { type Piece, type Point, yawOffset } from './board.ts'
import { atPoint, center } from './geo.ts'
import { elevation } from './terrain.ts'

const rad = Math.PI / 180
const fov = 32
const scale = 1 / (2 * Math.tan(fov * rad / 2))
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export const ease = (t: number) => t * t * (3 - 2 * t)
export interface Pose extends Point {
  /** Visible vertical span at the focal plane, in hex radii. */
  span: number
  pitch: number
  bearing: number
  y: number
}
export type Pixel = { x: number, y: number }
export type Projection = Pixel & { scale: number }
interface Flight {
  start: number
  duration: number
  from: Pose
  to: Pose
  lift: number
}

export class Camera {
  readonly eye = new PerspectiveCamera(fov, 1, .075, 2600)
  width = 1
  height = 1
  left = 0
  top = 0
  bottom = 0
  pose: Pose = { x: 5, z: -13, span: 14, pitch: 46, bearing: -14, y: .3 }
  flight?: Flight
  readonly #point = new Vector3()

  get centerX() { return (this.width + this.left) / 2 }
  get centerY() { return (this.height + this.top - this.bottom) / 2 }
  get ratio() { return (this.width - this.left) / this.height }
  get usable() { return Math.max(.22, 1 - (this.top + this.bottom) / this.height) }
  get pixels() { return this.height / this.pose.span }

  resize(width: number, height: number, left: number, top: number, bottom: number) {
    this.width = width
    this.height = height
    this.left = left
    this.top = top
    this.bottom = bottom
    this.update()
  }
  update() {
    const { bearing, span, pitch, x, y, z } = this.pose
    const b = bearing * rad, p = pitch * rad, r = Math.cos(p) * span * scale
    this.eye.position.set(x + Math.sin(b) * r, y + Math.sin(p) * span * scale, z + Math.cos(b) * r)
    this.eye.lookAt(x, y, z)
    this.eye.near = Math.max(.045, span * .02)
    this.eye.far = span * 4 + 460
    this.eye.setViewOffset(this.width, this.height, this.width / 2 - this.centerX, this.height / 2 - this.centerY, this.width, this.height)
    this.eye.updateMatrixWorld()
  }

  /** The closest ray-plane intersection. Avoid a triangle raycast through
   * the entire board when a mouse, pencil or touch moves over the relief. */
  ground(px: number, py: number, altitude = .28): Point {
    const p = this.#point.set(px * 2 / this.width - 1, 1 - py * 2 / this.height, .5)
    const eye = this.eye.position
    p.unproject(this.eye).sub(eye).normalize()
    const t = (altitude - eye.y) / Math.min(-.012, p.y)
    return { x: eye.x + t * p.x, z: eye.z + t * p.z }
  }
  hit(px: number, py: number) {
    const first = this.ground(px, py)
    const id = atPoint(first.x, first.z)
    const adjusted = this.ground(px, py, id ? elevation(id) : 0)
    return atPoint(adjusted.x, adjusted.z)
  }
  project(x: number, y: number, z: number): Projection {
    const p = this.#point.set(x, y, z).applyMatrix4(this.eye.matrixWorldInverse)
    const pixels = this.height * scale / -p.z
    return { x: this.centerX + p.x * pixels, y: this.centerY - p.y * pixels, scale: pixels }
  }
  projectHex(hex: string, rise = .03): Projection {
    const p = center(hex)
    return this.project(p.x, elevation(hex) + rise, p.z)
  }
  visible(p: Projection, pad = 20) {
    return p.scale > 0 && p.x > -pad && p.x < this.width + pad && p.y > -pad && p.y < this.height + pad
  }

  clamped(p: Pose): Pose {
    return { ...p, x: bound(p.x, -145, 145), z: bound(p.z, -58, 47), pitch: bound(p.pitch, 23, 88),
      span: bound(p.span, Math.max(1.3, 1.56 / this.ratio), Math.max(190, 336 / this.ratio, 126 / this.usable)) }
  }
  set(next: Partial<Pose>) {
    this.flight = undefined
    this.pose = this.clamped({ ...this.pose, ...next })
    this.update()
  }
  fly(next: Partial<Pose>, duration = 700) {
    if (!duration) return this.set(next)
    const from = this.pose, to = this.clamped({ ...from, ...next })
    to.bearing = from.bearing + (((to.bearing - from.bearing) % 360 + 540) % 360) - 180
    const d = Math.hypot(from.x - to.x, from.z - to.z)
    const lift = Math.max(0, d * .46 - Math.min(from.span, to.span) * .5)
    this.flight = { from, to, start: performance.now(), duration, lift }
  }
  tick(now: number) {
    if (!this.flight) return false
    const { start, duration, from, to, lift } = this.flight
    const t = ease(bound((now - start) / duration, 0, 1)), wave = 4 * t * (1 - t)
    this.pose = {
      x: mix(from.x, to.x, t), y: mix(from.y, to.y, t), z: mix(from.z, to.z, t),
      bearing: mix(from.bearing, to.bearing, t),
      pitch: mix(from.pitch, to.pitch, t) + Math.min(10, lift * .6) * wave,
      span: from.span * Math.pow(to.span / from.span, t) + wave * lift,
    }
    if (t >= 1) this.set(to)
    else this.update()
    return true
  }
  pan(a: Pixel, b: Pixel) {
    const u = this.ground(a.x, a.y), v = this.ground(b.x, b.y)
    this.set({ x: this.pose.x + u.x - v.x, z: this.pose.z + u.z - v.z })
  }
  zoom(factor: number, pixel?: Pixel) {
    const anchor = pixel && this.ground(pixel.x, pixel.y)
    const next = this.clamped({ ...this.pose, span: this.pose.span * factor })
    if (next.span > 45 && this.pose.pitch < 56) next.pitch = Math.min(56, next.pitch + Math.max(0, factor - 1) * 11)
    this.set(next)
    if (anchor && pixel) {
      const shifted = this.ground(pixel.x, pixel.y)
      this.set({ x: this.pose.x + anchor.x - shifted.x, z: this.pose.z + anchor.z - shifted.z })
    }
  }
  home(scenario: string) {
    const east = scenario === 'last-chance' || scenario === 'long-retreat'
    const west = ['tobruk', 'fox', 'crusader'].includes(scenario)
    const span = Math.max(9.3 / this.usable, 10 / this.ratio)
    return east ? { x: 84, z: 3.25, y: .45, span: span * 1.13, pitch: 49, bearing: -17 } :
      west ? { x: -16.5, z: -22, y: .4, span: span * 1.4, pitch: 49, bearing: -11 } :
        { x: 5.65, z: -13.2, y: .5, span, pitch: 37, bearing: -29 }
  }
  theater() {
    return { x: 0, z: -2.5, y: .2, span: Math.max(126 / this.usable, 308 / this.ratio), bearing: 0, pitch: 81 }
  }
  focus(hex: string, detail = true) {
    const span = Math.max((detail ? 1.94 : 7.5) / this.usable, (detail ? 2.6 : 7.5) / this.ratio)
    return { ...center(hex), y: elevation(hex) + (detail ? .38 : .25), span, pitch: detail ? 25 : 47 }
  }
  /** Keep the selected piece in three-quarter view. Lift the camera only
   * when a tall neighboring figure would obscure its base. The other
   * counters stay at their real positions throughout the move. */
  portrait(subject: Piece, pieces: Piece[]) {
    const { hex, x, z } = subject
    const heading = (subject.side==='axis'?38:-38) + yawOffset(hex)/rad
    const height = { infantry:1.1, camel:1.1, tank:.72, truck:.63, scout:.67, artillery:.67,
      hq:.91, fighter:.67, ship:.47, depot:.61 }
    const pose = this.focus(hex)
    const floor = elevation(hex)
    let best = Infinity, bearing = heading
    const neighbors = pieces.filter(q=>q!==subject && q.hex!==hex && Math.hypot(q.x-x,q.z-z)<2.3)
    for(const angle of [0,-12,12,-22,22]) {
      const b=(heading+angle)*rad
      let pitch=25
      for(const q of neighbors) {
        const dx=q.x-x, dz=q.z-z
        const across=Math.abs(Math.cos(b)*dx-Math.sin(b)*dz)
        const depth=Math.sin(b)*dx+Math.cos(b)*dz
        if (across>.96 || depth<=0) continue
        const h=height[q.kind]*(q.split ? 0.59:1)+elevation(q.hex)-floor
        const clearance=Math.atan2(h,depth-.32)/rad
        pitch=Math.max(pitch,Math.min(42,clearance)-Math.max(0,across-.59)*20)
      }
      const cost=pitch+Math.abs(angle)*.215
      if (cost<best) {
        best=cost
        pose.pitch=pitch
        bearing=heading+angle
      }
    }
    return { ...pose, x, z, bearing, y:floor+.133+height[subject.kind]*(subject.split ? 0.21:.383) }
  }
  frame(path: string[]) {
    const points = path.map(center)
    const xs = points.map(p => p.x), zs = points.map(p => p.z)
    const x = (Math.min(...xs) + Math.max(...xs)) / 2
    const z = (Math.min(...zs) + Math.max(...zs)) / 2
    const d = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs))
    const span = Math.max((6 + d * .92) / this.usable, (5 + d * 1.25) / this.ratio)
    return { x, z, span, y: .58, pitch: d > 15 ? 57 : 38 }
  }
}
