import { Group, Mesh, MeshStandardMaterial, type BufferGeometry } from 'three'
import { fighter, ship } from './miniatures/craft.ts'
import { infantry } from './miniatures/infantry.ts'
import { paint, Sculpt } from './miniatures/parts.ts'
import { depot, hq } from './miniatures/sites.ts'
import { artillery, tank, truck } from './miniatures/vehicles.ts'

const sculptors = { tank, truck, artillery, infantry, fighter, ship, depot, hq }
export type MiniatureKind = keyof typeof sculptors

const geometry = new Map<string, BufferGeometry>()
const enamel = new MeshStandardMaterial({ vertexColors: true, metalness: .12, roughness: .72 })
enamel.name = 'Painted metal'

/**
 * A fresh placement node with one solid, identity-transform mesh. Geometries
 * and enamel are shared for the viewer's lifetime and can be instanced.
 * Heading +X, feet on Y=0, centered on X/Z, longest horizontal extent one.
 */
export function miniature(kind: MiniatureKind, side: 'cw' | 'axis'): Group {
  const key = side + '/' + kind
  let shape = geometry.get(key)
  if (!shape) {
    const model = new Sculpt()
    sculptors[kind](model, paint(side))
    shape = model.geometry()
    shape.name = key
    geometry.set(key, shape)
  }
  const figure = new Group()
  figure.name = key
  const mesh = new Mesh(shape, enamel)
  mesh.name = key
  mesh.castShadow = mesh.receiveShadow = true
  figure.add(mesh)
  return figure
}
