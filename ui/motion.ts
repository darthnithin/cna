import { bound } from './archive.ts'
import { yawOffset, type BoardOrder, type Piece } from './board.ts'
import { ease, mix } from './camera.ts'
import { center } from './geo.ts'
import { elevation } from './terrain/layout.ts'

export type Placement = Piece & { rise?: number; size?: number; yaw?: number }

/** Interpolate the explicit path of a single recorded move. A changing
 * representation within a stack should never animate as a second move.
 * Keep the reported hex at the final position for hit testing. */
export function movingPieces(pieces: Piece[], { event, route }: BoardOrder, progress: number): Placement[] {
  if (progress >= 1 || !event?.unit || !Array.isArray(event.data.path) || route.length < 2) return pieces
  const moving = pieces.find(p => p.hex === event.to && p.unit?.id === event.unit)
  if (!moving) return pieces
  const t = progress * (route.length - 1),
    i = Math.floor(t),
    u = t - i
  const a = center(route[i]),
    b = i + 2 === route.length ? moving : center(route[i + 1])
  const x = mix(a.x, b.x, u),
    z = mix(a.z, b.z, u)
  const heading = Math.atan2(a.z - b.z, b.x - a.x)
  const angle = (moving.side === 'axis' ? 0 : Math.PI) + yawOffset(moving.hex)
  const rise = mix(elevation(route[i]), elevation(route[i + 1]), u) + 0.127 * Math.sin(u * Math.PI)
  const pos: Placement = {
    ...moving,
    x,
    z,
    rise,
    yaw: angle + Math.atan2(Math.sin(heading - angle), Math.cos(heading - angle)) * ease(Math.min(1, (1 - progress) * 6)),
  }
  const placements: Placement[] = []
  for (const piece of pieces) {
    if (piece === moving) continue
    const d = Math.hypot(x - piece.x, z - piece.z)
    if (d > 1.28 || (piece.split && piece.hex === moving.hex)) placements.push(piece)
    else if (d > 0.7) placements.push({ ...piece, size: ease(bound((d - 0.7) / 0.58, 0, 1)) })
  }
  placements.push(pos)
  return placements
}
