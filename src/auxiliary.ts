import { check } from './rules.ts'

/** §§19.86, 19.94. An Axis battery is homogeneous. A Commonwealth 10+
 * battalion can hold just two points, which may come from distinct lots.
 * Retain the original single-model representation for homogeneous units. */
export interface AuxiliaryGuns {
  quantity: number
  model: string
  secondModel?: string
  baseCpa: number
}

export function gunLots(guns: AuxiliaryGuns) {
  if (!guns.secondModel) return [{ model: guns.model, points: guns.quantity }]
  check(guns.quantity === 2 && guns.model !== guns.secondModel, '§19.94 Invalid mixed battery')
  return [{ model: guns.model, points: 1 }, { model: guns.secondModel, points: 1 }]
}
