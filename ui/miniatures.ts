import { Group, Mesh, MeshStandardMaterial, type BufferGeometry } from 'three'
import { armor, tankModels } from './miniatures/armor.ts'
import { ship, shipType } from './miniatures/craft.ts'
import { fighter } from './miniatures/aircraft.ts'
import { infantry } from './miniatures/infantry.ts'
import { paint, Sculpt, type Nation } from './miniatures/parts.ts'
import { camel, scout } from './miniatures/scouts.ts'
import { depot, hq } from './miniatures/sites.ts'
import { artillery, truck } from './miniatures/vehicles.ts'

const sculptors = { tank: armor, truck, artillery, infantry, fighter, ship, depot, hq, scout, camel }
export type MiniatureKind = keyof typeof sculptors
export type { Nation }
const geometry = new Map<string, BufferGeometry>()
const enamel = new MeshStandardMaterial({ vertexColors: true, metalness: 0.13, roughness: 0.69 })
enamel.name = 'Painted metal'

/**
 * A fresh placement node with one solid, identity-transform mesh. Geometries
 * and enamel are shared for the viewer's lifetime and can be instanced.
 * Heading +X, feet on Y=0, centered on X/Z, longest horizontal extent one.
 */
export function miniature(kind: MiniatureKind, side: 'cw' | 'axis', variant = '', country?: Nation): Group {
  const nation = country ?? (side === 'cw' ? 'cw' : 'it')
  if (kind === 'tank' && !tankModels.includes(variant)) {
    variant = nation === 'cw' ? 'a9-cruiser' : nation === 'de' ? 'pz-iii-h' : 'm-13-40'
  }
  const key = [nation, kind, variant].join('/')
  let shape = geometry.get(key)
  if (!shape) {
    const model = new Sculpt()
    const colors = paint(side, nation)
    sculptors[kind](model, colors, variant)
    shape = model.geometry()
    if (kind === 'ship') {
      const type = shipType(variant)
      shape.scale(
        1,
        type === 'BB' ? 0.789 : 0.724,
        type === 'BB' ? 0.831 : type === 'DD' ? 0.547 : type === 'coast' ? 1 : 0.624
      )
    }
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
