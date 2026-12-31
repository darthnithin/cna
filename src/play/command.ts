import { rosterValues } from '../rosters.ts'
import { z } from 'zod'
import type { Game } from '../model.ts'
import { issue } from '../registry.ts'
import { check, hex, id } from '../rules.ts'
import { canMove, commandEndpoint, mayTransfer } from '../rules/command.ts'
import { oaCounters } from '../setup/oa.ts'
import { boardIndex, isCombat, routeStep } from '../world/board.ts'
import { approaching, marker } from '../world/command.ts'
import { distance, isLand } from '../world/map.ts'
import { play, type PlayPack } from './types.ts'

// §7.2 excludes the western holding boxes. A command counter or an
// unaccompanied HQ cannot stand in for German combat troops.
function presence(s: Game) {
  if (!s.world) return
  s.german = rosterValues(s.units).some(u => u.side === 'axis' && isLand(u.hex) &&
    oaCounters.get(u.id)?.nation === 'de' && isCombat(s, u))
}

// §31 gives a return date but no alternate landing point. The remembered
// position can become enemy occupied only while Rommel is off the board.
function returnToFront(s: Game) {
  const c = s.registers.command, old = c.hex
  if (!s.world || s.rommel !== 'present' || !old || s.stage !== 1) return
  const board = boardIndex(s)
  if (!board.occupied(old, 'cw').length) return
  const german = (key: string) => oaCounters.get(key)?.nation === 'de'
  const escort = rosterValues(s.units).filter(u => u.side === 'axis' && isLand(u.hex) &&
    isCombat(s, u) && !board.occupied(u.hex, 'cw').length)
    .sort((a, b) => Number(german(b.id)) - Number(german(a.id)) ||
      distance(a.hex, old) - distance(b.hex, old) || a.hex.localeCompare(b.hex, 'en'))[0]
  c.hex = escort?.hex ?? 'Tripoli'
  if (!escort) s.rommel = 'off-map'
  delete s.registers.movement.markers[marker]
}

function available(s: Game) {
  return !!s.world && canMove(s) && s.registers.command.cp < 60 &&
    (!(s.phase === 'reaction' || s.phase === 'retreat') || !!approaching(s)) &&
    (s.phase !== 'movement' || !s.repeat || s.registers.command.eligible)
}

const leg = z.union([hex, z.strictObject({ to: hex, via: z.enum(['road', 'track', 'railroad', 'open']) })])

export const command: PlayPack = {
  plays: [
    play('command.move', ['movement', 'reaction', 'retreat'], 'axis', '8.37, 8.55, 31',
      z.strictObject({ path: z.array(leg).min(1).max(240) }), (s, side, { path }) => {
        check(available(s), '§31 No movement available for Rommel')
        let from = s.registers.command.hex!
        const steps = path.map(p => {
          const step = typeof p === 'string' ? routeStep(s, from, p) : routeStep(s, from, p.to, p.via)
          from = step.to
          return step
        })
        issue(s, 'command.move', side, { path: steps })
      }, available),
    play('command.accompany', ['movement', 'reaction', 'retreat', 'assault', 'trucks'], 'axis', '31',
      z.strictObject({ unit: id.nullable() }), (s, side, d) => {
        check(available(s), '§31 Rommel is not available to accompany a unit')
        issue(s, 'command.accompany', side, d)
      }, s => available(s) && (s.phase !== 'assault' || s.phasing === 'axis')),
    play('command.transit', 'movement', 'axis', '8.83–89, 31', z.strictObject({ to: commandEndpoint }),
      (s, side, d) => issue(s, 'command.transit', side, d), s => !!s.world && mayTransfer(s)),
  ],
  enter(s) {
    if (s.phase === 'initiative') returnToFront(s)
    if (['setup', 'rommel', 'initiative', 'declaration', 'arrivals', 'stageEnd'].includes(s.phase)) presence(s)
  },
  auto(s) {
    if (['setup', 'arrivals', 'movement', 'assault', 'turnEnd'].includes(s.phase)) presence(s)
  },
}
