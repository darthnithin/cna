import { z } from 'zod'
import { hex } from '../rules.ts'
import {
  assertOpeningWorks, openingFort, openingMines, openingWorkshop, placeForts, placeMines, placeWorkshop,
} from '../setup/ground.ts'
import { play, type PlayPack } from './types.ts'

/** These are complete replacements of a commander's discretionary works.
 * The scenario's scripted choices remain in effect until overridden. */
export const openingGround: PlayPack = {
  plays: [
    play('setup.fortifications', 'setup', 'both', '61.6, 63.75',
      z.strictObject({ hexes: z.array(hex).max(4) }),
      (s, actor, d) => placeForts(s, actor, d.hexes),
      (s, actor) => !!s.world && !!openingFort(s, actor)),
    play('setup.minefields', 'setup', 'both', '63.76–77',
      z.strictObject({ real: z.array(hex).max(18), dummy: z.array(hex).max(7) }),
      (s, actor, d) => placeMines(s, actor, d.real, d.dummy),
      (s, actor) => !!s.world && !!openingMines(s, actor).length),
    play('setup.workshop', 'setup', 'both', '62.5',
      z.strictObject({ hex: hex.nullable() }),
      (s, actor, d) => placeWorkshop(s, actor, d.hex),
      (s, actor) => !!s.world && openingWorkshop(s, actor)),
  ],
  auto(s) {
    if (!s.world || s.phase !== 'setup') return
    assertOpeningWorks(s)
    delete s.world.openingOwners
  },
}
