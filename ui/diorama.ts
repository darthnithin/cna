import * as THREE from 'three'
import { bound } from './archive.ts'
import { type BoardOrder, type Layer, type Piece, yawOffset } from './board.ts'
import { Camera, mix } from './camera.ts'
import { center } from './geo.ts'
import { miniature, type MiniatureKind } from './miniatures.ts'
import type { Side } from './reel.ts'
import { elevation, terrain } from './terrain.ts'

const sizes: Record<MiniatureKind, number> = {
  tank: 1.16, infantry: .76, truck: 1.08, artillery: 1.18, fighter: 1.26, ship: 1.38, hq: .94, depot: .96,
}
const tau = Math.PI * 2
const baseY = .026, cap = .095
const palette = {
  cw: [0x173250, 0x255385, 0x387ab3, 0x62b2de, 0xf2dfaf],
  axis: [0x67241d, 0x9a3424, 0xc24b32, 0xeb6740, 0xffdfab],
}

function plinth(side: Side) {
  const colors: number[] = [], points: number[] = [], indices: number[] = []
  const bands = [...palette[side], 0xb69564].map(c => new THREE.Color(c))
  const profile = [
    [.52, 0, 0], [.567, .014, 0], [.581, .027, 1], [.581, .062, 2], [.559, .084, 3],
    [.524, cap, 2], [.509, cap, 4], [.468, cap, 2], [0, cap, 5],
  ]
  const n = 56
  for (let i = 1; i < profile.length; i++) {
    const a = profile[i - 1], b = profile[i]
    for (let j = 0; j < n; j++) {
      const t = tau * j / n, u = tau * (j + 1) / n
      const k = points.length / 3
      for (const [p, phi] of [[a, t], [a, u], [b, u], [b, t]] as const) {
        points.push(Math.sin(phi) * p[0], p[1], Math.cos(phi) * p[0])
        const pigment = bands[b[2]]
        colors.push(pigment.r, pigment.g, pigment.b)
      }
      indices.push(k, k + 1, k + 2)
      if (b[0]) indices.push(k, k + 2, k + 3)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  g.setIndex(indices)
  g.computeVertexNormals()
  return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .58, metalness: .15 }))
}

function contactShadow(vehicle = false) {
  const size = 96, data = new Uint8Array(size * size * 4)
  for (let i = 0; i < size * size; i++) {
    const d = Math.hypot((i % size + .5) / size - .5, (Math.floor(i / size) + .5) / size - .5)
    data[i * 4 + 3] = Math.round((vehicle?135:116) * (1 - bound((d - .249) / .208, 0, 1)) ** 2)
  }
  const map = new THREE.DataTexture(data, size, size)
  map.magFilter = THREE.LinearFilter
  map.needsUpdate = true
  return new THREE.Mesh(new THREE.PlaneGeometry(vehicle ? 1.21 : 1.96, vehicle ? .654 : 1.96).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false }))
}

/** Each geometry is allocated once, shared by every visible instance and
 * reused between orders. No per-hex objects are parented to the scene. */
class Figures {
  readonly group = new THREE.Group()
  readonly #batches = new Map<string, THREE.InstancedMesh>()
  readonly #transform = new THREE.Object3D()

  #add(key: string, model: () => THREE.Mesh, x: number, y: number, z: number, yaw: number, size: number) {
    let batch = this.#batches.get(key)
    if (!batch) {
      const mesh = model()
      batch = new THREE.InstancedMesh(mesh.geometry, mesh.material, 128)
      batch.name = key
      batch.count = 0
      batch.frustumCulled = false
      batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      batch.castShadow = batch.receiveShadow = !key.startsWith('ao')
      this.#batches.set(key, batch)
      this.group.add(batch)
    }
    if (batch.count === batch.instanceMatrix.count) {
      const next = new THREE.InstancedBufferAttribute(new Float32Array(batch.count * 32), 16)
      next.array.set(batch.instanceMatrix.array)
      batch.instanceMatrix = next.setUsage(THREE.DynamicDrawUsage)
    }
    const obj = this.#transform
    obj.position.set(x, y, z)
    obj.rotation.y = yaw
    obj.scale.setScalar(size)
    obj.updateMatrix()
    batch.setMatrixAt(batch.count++, obj.matrix)
  }
  draw(pieces: Piece[], camera: Camera, order: BoardOrder, progress: number) {
    for (const m of this.#batches.values()) m.count = 0
    const event = order.event
    for (const piece of pieces) {
      const { kind, side, hex } = piece
      let { x, z } = piece
      let y = elevation(hex), heading = (side === 'axis' ? 0 : Math.PI) + yawOffset(hex)
      if (progress < 1 && event?.to === hex && piece.unit?.id === event.unit && order.route.length > 1) {
        const t = progress * (order.route.length - 1), i = Math.floor(t)
        const a = center(order.route[i]), b = center(order.route[i + 1])
        x = mix(a.x, b.x, t - i)
        z = mix(a.z, b.z, t - i)
        y = mix(elevation(order.route[i]), elevation(order.route[i + 1]), t - i) + .12 * Math.sin((t - i) * Math.PI)
        const angle = Math.atan2(a.z - b.z, b.x - a.x)
        heading += Math.atan2(Math.sin(angle - heading), Math.cos(angle - heading)) * Math.min(1, (1 - progress) * 6)
      }
      const p = camera.project(x, y, z)
      if (!camera.visible(p, p.scale * 1.8) || camera.pixels < 13) continue
      const s = (piece.split ? .59 : 1) * bound(1.24 - p.scale / 260, 1, 1.17)
      this.#add('ao', contactShadow, x + .03 * s, y + .022, z + .035 * s, 0, s)
      this.#add(side, () => plinth(side), x, y + baseY, z, 0, s)
      const { variant, nation } = piece
      const size = variant === 'cv-33-l3-35' ? .847 : sizes[kind]
      if ((kind==='tank' || kind==='truck' || kind==='artillery') && p.scale>32) {
        this.#add('ao-contact', () => contactShadow(true), x, y + baseY + (cap + .003) * s, z, heading,Math.min(1,size) * s)
      }
      this.#add(nation + '/' + kind + '/' + variant, () => miniature(kind, side, variant, nation).children[0] as THREE.Mesh,
        x, y + baseY + cap * s, z, heading, size * s)
    }
    for (const m of this.#batches.values()) {
      m.visible = m.count !== 0
      if (m.count) m.instanceMatrix.needsUpdate = true
    }
  }
}

export class Diorama {
  readonly renderer: THREE.WebGLRenderer
  readonly scene = new THREE.Scene()
  readonly #land = terrain()
  readonly #figures = new Figures()
  #last?: Piece[]
  readonly #sun = new THREE.DirectionalLight(0xffe9c9, 2.36)
  readonly #selection = new THREE.Mesh(
    new THREE.RingGeometry(.884,.906,6,1,Math.PI/2).rotateX(-Math.PI/2),
    new THREE.MeshBasicMaterial({ color:0xffedb9,transparent:true,depthWrite:false,opacity:.91 }))
  readonly #control = new THREE.InstancedMesh(
    new THREE.CircleGeometry(.93, 6, Math.PI / 2).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, opacity: .24 }), 7000)

  constructor(canvas: HTMLCanvasElement, context: WebGL2RenderingContext) {
    this.renderer = new THREE.WebGLRenderer({ canvas, context, antialias: true })
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.scene.background = new THREE.Color(0x1c4850)
    const sky = new THREE.HemisphereLight(0xe8efff, 0xccbbc4, 1.56)
    const sun = this.#sun
    sun.castShadow = true
    sun.shadow.mapSize.setScalar(1536)
    sun.shadow.normalBias = .006
    sun.shadow.bias = -.00018
    sun.shadow.radius = 2.5
    sun.shadow.camera.near = 1
    sun.shadow.camera.far = 155
    this.#control.count = 0
    this.#control.frustumCulled = false
    const bounce = new THREE.DirectionalLight(0xffefd8,.57)
    bounce.position.set(24,12,37)
    this.scene.add(sky, sun, sun.target, bounce, this.#land.group, this.#figures.group, this.#control, this.#selection)
  }
  control(ownership: Record<string, Side>) {
    const hexes = this.#control
    hexes.count = 0
    const transform = new THREE.Matrix4(), colors = { axis: new THREE.Color(0xcd3c24), cw: new THREE.Color(0x1164bb) }
    for (const [hex, side] of Object.entries(ownership)) {
      const { x, z } = center(hex)
      hexes.setMatrixAt(hexes.count, transform.makeTranslation(x, elevation(hex) + .035, z))
      hexes.setColorAt(hexes.count++, colors[side])
    }
    hexes.instanceMatrix.needsUpdate = true
    if (hexes.instanceColor) hexes.instanceColor.needsUpdate = true
  }
  resize(camera: Camera, dpi: number) {
    this.renderer.setPixelRatio(dpi)
    this.renderer.setSize(camera.width, camera.height, false)
  }
  draw(camera: Camera, pieces: Piece[], layers: Record<Layer, boolean>, order: BoardOrder, progress: number, selection?:string) {
    if (pieces !== this.#last) {
      this.#land.clearBases(pieces.map(p=>p.hex))
      this.#last=pieces
    }
    const { x, z, span } = camera.pose
    const size = bound(span * Math.max(1, camera.width / camera.height) * .65, 4, 74)
    const sun = this.#sun
    sun.position.set(x - 42, 34, z - 22)
    sun.target.position.set(x, 0, z)
    const c = sun.shadow.camera
    c.left = c.bottom = -size
    c.top = c.right = size
    c.updateProjectionMatrix()
    this.#figures.draw(pieces, camera, order, progress)
    this.#land.grid.visible = layers.grid
    this.#land.routes.visible = layers.routes
    this.#control.visible = layers.control
    this.#selection.visible=!!selection && camera.pixels>=13
    if (selection) {
      const p=center(selection)
      this.#selection.position.set(p.x,elevation(selection)+.036,p.z)
    }
    this.renderer.render(this.scene, camera.eye)
  }
}
