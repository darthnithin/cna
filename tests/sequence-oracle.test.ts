import assert from 'node:assert/strict'
import test from 'node:test'
import { controls, createGame, transition } from '../src/engine.ts'
import type { Control } from '../src/events.ts'
import type { Phase, Segment, Side } from '../src/model.ts'

// Independent transcription of the weekly sequence in §§5.2, 33 and 48.
// Never derive the expected steps, module flags or actors from the graph.
const variants = [
  { mode: 'land', air: false, logistics: false },
  { mode: 'air', air: true, logistics: false },
  { mode: 'logistics', air: false, logistics: true },
  { mode: 'full', air: true, logistics: true },
] as const
const both = ['axis', 'cw'] as const

for (const { mode, air, logistics } of variants) {
  test(mode + ' | opening week, both player turns and complete movement repeats', () => {
    let game = createGame({ scenario: 'graziani', mode })
    const play = (event: Control) => { game = transition(game, event) }

    function at(phase: Phase) {
      assert.equal(game.phase, phase, 'GT ' + game.turn + '.' + game.stage + ' expected ' + phase + ', got ' + game.phase)
    }

    // Joint steps must block after either first confirmation. Deliberately
    // alternate the first signer, independently of whose turn it is.
    function done(phase: Phase, who: Side | 'referee' | 'both' = 'both') {
      at(phase)
      const choices = controls(game).filter(c => c.type === 'done').map(c => c.actor).sort()
      assert.deepEqual(choices, who === 'both' ? both : [who], phase + ' completion actors')
      if (who !== 'both') {
        play({ type: 'done', actor: who, phase })
        return
      }
      const [first, second] = game.stage === 2 ? both : [both[1], both[0]]
      play({ type: 'done', actor: first, phase })
      at(phase)
      assert.deepEqual(controls(game).filter(c => c.type === 'done').map(c => c.actor), [second])
      play({ type: 'done', actor: second, phase })
    }

    // §8.2 repeats every segment through reserve release. A declined
    // reaction must resume the movement already in progress.
    function cycle(active: Side, opponent: Side, repeating: boolean, again: boolean) {
      at('movement')
      assert.equal(game.repeat, repeating)
      assert.equal(game.phasing, active)
      if (again) {
        play({ type: 'react', actor: active })
        done('reaction', opponent)
        at('movement')
        assert.equal(game.phasing, active)
      }
      done('movement', active)
      done('breakdown')
      done('position')
      done('barragePlan')
      done('barrage')
      done('retreat', opponent)
      done('forcePlan')
      done('antiArmor')
      done('assault', active)
      at('release')
      play({ type: 'release', actor: active, repeat: again })
    }

    function playerTurn(active: Side, extraCycle: boolean) {
      const opponent = active === 'axis' ? 'cw' : 'axis'
      assert.equal(game.phasing, active)
      done('reserve', active)
      cycle(active, opponent, false, extraCycle)
      if (extraCycle) cycle(active, opponent, true, false)
      done('trucks', active)
      if (active === 'cw' && !(logistics && game.stage === 2)) done('rail', 'cw')
      done('towing', active)
      done('repair', active)
      done('patrol', active)
    }

    done('setup')
    if (logistics) {
      at('railPlan')
      play({ type: 'railPlan', actor: 'cw', turn: 1, stage: 2 }) // §54.34
    }
    assert.equal(game.initiative, 'axis') // §60.6
    done('initiative', 'referee')
    if (air) {
      done('airDesignation')
      done('maltaAllocation', 'axis')
      done('strategicAssignment')
      done('maltaRaid')
    }
    done('convoySchedule')
    if (air) {
      done('convoyRecon', 'cw')
      done('convoyLanes')
      done('convoyBattle')
    }
    if (!logistics && !air) done('tacticalPlan', 'both')
    if (logistics) done('stores')

    for (const stage of [1, 2, 3]) {
      assert.equal(game.turn, 1)
      assert.equal(game.stage, stage)
      assert.equal(game.initiative, 'axis')
      const first = stage === 2 ? 'cw' : 'axis' // §7.12 allows consecutive player turns
      at('declaration')
      play({ type: 'declare', actor: 'axis', first })
      at('weather')
      play({ type: 'weather', actor: 'axis', dice: [1, 1] })

      // §§5.2 III.C, 33 IV.C, 48 V.C permit any permutation. Completion
      // still precedes initiation within construction and training.
      const pending: Segment[] = ['reorganization', 'constructionComplete', 'trainingComplete']
      if (air || logistics) pending.push('distribution', 'shipping')
      if (logistics) pending.push('water', 'attrition')
      if (stage === 2) pending.reverse()
      while (pending.length) {
        at('organization')
        const offered = controls(game).filter(c => c.type === 'select').map(c => c.segment)
        assert.deepEqual(offered.sort(), [...pending].sort())
        const segment = pending.shift()!
        play({ type: 'select', actor: 'referee', segment })
        done(segment)
        if (segment === 'constructionComplete') done('construction')
        if (segment === 'trainingComplete') done('training')
      }
      if (!air) done('convoyAttack', 'cw') // §§32.63, 58.1
      done('arrivals')
      done('fleetAssignment', 'cw')
      done('fleetRepair', 'cw')
      if (air) {
        done('airAssignment')
        done('airDeployment')
        done('airCombat')
        done('suppression') // §46.23
        done('flak')
        done('airMission')
        done('airReturn')
        if (stage !== 1) done('airMaintenance') // §59.36
      }
      playerTurn(first, stage === 1)
      playerTurn(first === 'axis' ? 'cw' : 'axis', stage === 3)
      at('stageEnd')
      play({ type: 'endStage', actor: 'referee' })
    }

    if (air) {
      done('strategicReturn')
      done('strategicMaintenance')
    }
    done('turnEnd', 'referee')
    assert.equal(game.turn, 2)
    assert.equal(game.stage, 1)
    at('initiative')
    assert.equal(game.initiative, null)
    // 3 + 1 vs 1 + 3, then 2 + 1 vs 3 + 3. Ties restart only §7.14.
    play({ type: 'initiative', actor: 'referee', axis: 3, cw: 1 })
    at('initiative')
    assert.equal(game.initiative, null)
    play({ type: 'initiative', actor: 'referee', axis: 2, cw: 3 })
    assert.equal(game.initiative, 'cw')
    at(air ? 'airDesignation' : 'convoySchedule')
  })
}

// §§62.2, 62.7 override the usual week-long initiative. A late opening
// also tests that the §59.36 ban follows the scenario, not stage number 1.
test('Crusader | a partial first turn then per-stage initiative without replaying weekly business', () => {
  let game = createGame({ scenario: 'crusader', mode: 'air' })
  const trace: string[] = []
  const observe = ['rommel', 'initiative', 'airDesignation', 'convoySchedule', 'declaration',
    'airReturn', 'airMaintenance', 'strategicReturn', 'strategicMaintenance', 'turnEnd']
  for (let i = 0; i < 400; i++) {
    if (!game.confirmed.length && observe.includes(game.phase)) {
      const owner = game.phase === 'declaration' ? ' ' + game.initiative : ''
      trace.push(game.turn + '.' + game.stage + ' ' + game.phase + owner)
    }
    if (game.turn === 58 && game.stage === 3 && game.phase === 'declaration') break
    const event = controls(game)[0]
    if (event.type === 'initiative') {
      event.axis = game.stage === 2 ? 6 : 1
      event.cw = game.stage === 2 ? 1 : 6
    }
    game = transition(game, event)
  }
  assert.deepEqual(trace, [
    '57.3 initiative', '57.3 declaration cw', '57.3 airReturn', '57.3 turnEnd',
    '58.1 rommel', '58.1 initiative', '58.1 airDesignation', '58.1 convoySchedule',
    '58.1 declaration cw', '58.1 airReturn', '58.1 airMaintenance',
    '58.2 initiative', '58.2 declaration axis', '58.2 airReturn', '58.2 airMaintenance',
    '58.3 initiative', '58.3 declaration cw',
  ])
})
