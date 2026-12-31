import test from 'node:test'
import assert from 'node:assert/strict'
import { createGame } from '../src/engine.ts'
import { configSchema, nextPlayer, runAction, startGame } from '../src/gameplay.ts'
import { modes, scenarios, sides, type Game, type Mode, type ScenarioId } from '../src/model.ts'
import { stacking } from '../src/rules/forces.ts'
import { arrivals } from '../src/setup/arrivals.ts'
import { deploy, deploymentHexes } from '../src/setup/deployment.ts'
import { counterAvailable, counterBlocks, oaCounters } from '../src/setup/oa.ts'
import { scenarioData } from '../src/setup/scenario.ts'
import { occupied, stackLimit, stackLoad } from '../src/world/board.ts'
import { cell, country, distance, isLand, place } from '../src/world/map.ts'

function start(scenario: ScenarioId, mode: Mode = 'full') {
  const s = createGame({ scenario, mode })
  s.world = { seed: 73, draws: 0, control: {} }
  deploy(s)
  return s
}

const key = (suffix: string) => 'unit:' + suffix
const at = (s: Game, suffix: string) => s.units[key(suffix)].hex
const assignments = (s: Game, suffix: string) => s.registers.forces.assigned[key(suffix)]
const attached = (s: Game, suffix: string) => s.registers.forces.attached[key(suffix)]
const live = (s: Game) => Object.values(s.units).filter(u => u.status === 'active')

test('§§59–64 each printed start and mode places every enabled counter once on legal ground', () => {
  for (const scenario of scenarios) for (const mode of modes) {
    const s = start(scenario, mode)
    const deployments = s.world!.deployment!
    const seen = new Set<string>()
    const free = new Set<string>()
    for (const side of sides) {
      const printed = scenarioData(s).sides[side].deployments
      assert.equal(deployments[side].length, printed.length)
      for (const [index, group] of deployments[side].entries()) {
        const eligible = new Set(deploymentHexes(s, side, index))
        assert.ok(eligible.size > 0)
        for (const hex of group.hexes) {
          assert.ok(eligible.has(hex), [scenario, mode, side, index, hex].join(' '))
          assert.ok(isLand(hex) || ['Tripoli', 'Tripolitania'].includes(hex))
          if (eligible.size > 1) free.add(hex)
        }
        for (const entry of printed[index].units) {
          const required = [entry.unit, ...entry.assigned ?? [], ...entry.attached ?? [], ...entry.consists_of ?? []]
          for (const id of required) if (id && counterAvailable(s, id)) {
            assert.ok(group.unitIds.includes(id), 'Missing ' + id + ' from ' + scenario + ' group ' + index)
          }
        }
        for (const id of group.unitIds) {
          const u = s.units[id]
          assert.ok(!seen.has(id), 'Placed twice ' + id)
          assert.ok(counterAvailable(s, id))
          assert.equal(u.status, 'active')
          assert.equal(u.side, side)
          assert.ok(group.hexes.includes(u.hex), id)
          if (isLand(u.hex) && u.kind !== 'raider') assert.equal(s.world!.control[u.hex], side)
          seen.add(id)
        }
      }
    }
    assert.deepEqual(seen, new Set(live(s).map(u => u.id)))
    assert.equal(s.world!.draws, 0)
    const f = s.registers.forces
    for (const [id, parent] of Object.entries(f.attached)) {
      assert.equal(s.units[id].hex, s.units[parent].hex, id)
      assert.equal(s.units[id].side, s.units[parent].side)
    }
    for (const [id, parent] of Object.entries(f.assigned)) {
      assert.ok(seen.has(id) && seen.has(parent))
      assert.equal(s.units[id].side, s.units[parent].side)
    }
    for (const h of new Set(live(s).map(u => u.hex).filter(isLand))) {
      const stack = occupied(s, h)
      assert.ok(new Set(stack.map(u => u.side)).size <= 1, h)
      const load = stackLoad(s, h, stack)
      if (load.points > stackLimit(h)) {
        assert.ok(!free.has(h), 'R-189 discretionary overstack ' + h)
        assert.equal(scenario, 'crusader')
        assert.equal(h, 'C4507')
        assert.equal(load.points, 7)
      }
      assert.ok(cell(h).terrain === 'city' || load.companies <= 5, h)
    }
  }
})

test('§60.31, §60.41 and September §4.44b restore the complete GT1 opening order of battle', () => {
  const s = start('graziani')
  for (const row of oaCounters.values()) if (row.arrives === 'deployed') assert.ok(s.units[row.id], row.id)
  const parent = key('cw:selby-force-the-matruh-garrison')
  for (const unit of ['cw:1-buffs', 'cw:1-hamp']) {
    assert.equal(at(s, unit), 'D3714')
    assert.equal(assignments(s, unit), parent)
    assert.equal(attached(s, unit), parent)
  }
  assert.equal(at(s, 'cw:1-fr-mtr-marine'), 'C3926')
  assert.equal(at(s, 'it:63rd-cirene-div-hq'), 'C4120')
  assert.equal(at(s, 'it:62nd-marmarica-div-hq'), 'C3918')
  assert.equal(at(s, 'it:2nd-ccnn-div-hq'), 'Tripoli')
  assert.equal(at(s, 'it:4th-fanterie-mtr-regt'), 'Tripolitania')
  assert.equal(s.units[key('it:61st-sirte-div-hq')], undefined)
  assert.equal(s.units[key('cw:1-fld')], undefined)
  assert.equal(s.units[key('cw:7-in-hq')], undefined)
  assert.equal(s.units[key('cw:7-mtr-hq')], undefined)
  assert.equal(s.world!.deployment!.axis[21].unitIds.length, 6) // R-094
  assert.equal(assignments(s, 'it:im-tank-bn'), key('it:aresca-1st-regt-hq'))
  assert.equal(attached(s, 'it:im-tank-bn'), key('it:1st-ccnn-div-hq'))
  assert.equal(assignments(s, 'cw:1-rtr'), key('cw:7th-armored-bde-hq'))
  assert.equal(attached(s, 'cw:1-rtr'), undefined)
  const garrison = s.units[key('it:mechili-garrison-bn')]
  assert.equal(stacking(s, garrison), 0)
  assert.equal(s.registers.forces.profiles[garrison.id].garrison, 'B4921')
  assert.ok(Object.values(s.registers.forces.lots).some(l => l.hex === 'C4807' &&
    l.kind === 'recce' && l.italian && l.quantity === 2 && l.ready))
  assert.equal(s.registers.command.hex, null)
  const trainee = s.units[key('cw:2-1-aus')]
  const teacher = s.units[s.registers.forces.training[trainee.id].trainer!]
  assert.equal(trainee.hex, teacher.hex)
  assert.equal(trainee.morale, -3)
  assert.equal(teacher.morale, s.registers.forces.profiles[teacher.id].basic)
  assert.equal(trainee.work, 'training')
  assert.equal(teacher.work, 'training')
})

test('§61 German and Italian separation, disabled cadres, Jalo, Layforce and corrected British refit', () => {
  const s = start('tobruk')
  const { axis, cw } = s.world!.deployment!
  const east = (h: string) => 2 * cell(h).q + cell(h).row
  for (const i of [0, 1]) for (const h of axis[i].hexes) {
    assert.ok(distance('A1816', h) <= i + 1)
    assert.ok(east(h) <= east('A1816'))
  }
  assert.ok(axis[0].hexes.includes(s.registers.command.hex!))
  assert.equal(s.units[key('de:rommel')], undefined)
  assert.equal(axis[2].hexes.length, 4)
  for (const h of axis[2].hexes) for (const other of axis[2].hexes) {
    if (other !== h) assert.ok(distance(h, other) >= 2)
  }
  assert.ok(cw[4].hexes.every(h => deploymentHexes(s, 'cw', 4).includes(h)))
  const f = s.registers.forces
  assert.equal(f.sabratha.length, 6)
  for (const id of f.sabratha) {
    assert.equal(s.units[id].status, 'eliminated')
    assert.equal(s.units[id].toe, 0)
    assert.equal(s.units[id].hex, 'Tripoli')
    assert.equal(s.units[f.former[id]].status, 'active')
  }
  assert.equal(s.units[key('it:60th-machinegun-bn')].toe, 1)
  assert.equal(s.units[key('it:42nd-artillery-regt')].toe, 1)
  assert.ok(place('alexandria').includes(at(s, 'cw:a')))
  assert.equal(at(s, 'cw:lrdg-1'), 'B0513')
  assert.equal(s.registers.recon.raiders[key('cw:lrdg-1')].hidden, false)
  assert.equal(at(s, 'cw:5-rtr'), 'A2022')
  assert.equal(at(s, 'cw:6-rtr'), 'A2022')
  assert.equal(assignments(s, 'cw:4-rtr'), key('cw:4th-armored-bde-hq'))
  assert.equal(f.held[key('cw:4-rtr')], 'tank')
  assert.equal(f.held[key('cw:6-rtr')], undefined)
  assert.equal(s.units[key('cw:2-infld')], undefined)
})

test('§62 Crusader uses complete amended rosters, early German arrivals and three Trieste groups', () => {
  const s = start('crusader')
  assert.equal(at(s, 'cw:7-sa-recce'), 'C1014')
  assert.equal(assignments(s, 'cw:7-sa-recce'), key('cw:2-sa-div-hq'))
  assert.equal(attached(s, 'cw:7-sa-recce'), undefined)
  assert.equal(assignments(s, 'cw:4th-armored-bde-hq'), undefined)
  assert.equal(assignments(s, 'cw:22-armd-bde-hq'), key('cw:7th-armored-div-hq'))
  assert.equal(assignments(s, 'cw:2-kor'), key('cw:16th-infantry-bde-hq'))
  assert.equal(assignments(s, 'cw:1-rnf'), key('cw:70th-infantry-div-hq'))
  assert.equal(attached(s, 'cw:2-15-aus'), key('cw:70th-infantry-div-hq'))
  assert.equal(s.units[key('cw:2-15-aus')].toe, 4)
  assert.ok(distance(at(s, 'it:iv-genoa-machinegun-bn'), 'C4321') <= 1)
  assert.equal(at(s, 'de:708-schwinf-koy'), 'C4216')
  assert.equal(attached(s, 'de:708-schwinf-koy'), key('de:104-schutzen-regt-hq'))
  assert.equal(attached(s, 'de:104-schutzen-regt-hq'), key('de:21-pz-div-hq'))
  assert.equal(s.units[key('de:5le-div-hq')], undefined)
  assert.equal(s.units[key('de:i-75-arty-bn')], undefined)
  assert.equal(s.units[key('de:900-pi-bn')], undefined)
  assert.equal(s.units[key('it:8th-armored-bersaglieri-bn')], undefined)
  for (const id of ['il', 'iil']) {
    assert.equal(attached(s, 'it:' + id + '-tank-bn'), key('it:ariete-132nd-div-hq'))
    assert.equal(at(s, 'it:' + id + '-tank-bn'), 'C4108')
  }
  for (const id of ['iiim', 'liim']) {
    const tank = 'it:' + id + '-tank-bn'
    assert.equal(country(at(s, tank)), 'libya')
    assert.equal(s.units[attached(s, tank)].hex, at(s, tank))
  }
  const trieste = ['B4432', 'C4303', 'C4102'].map(h => occupied(s, h, 'axis').length)
  assert.ok(Math.max(...trieste) - Math.min(...trieste) <= 1 && Math.min(...trieste) > 0)
})

test('§63 El Alamein deploys the German independents and corrects the isolated Bersaglieri', () => {
  const s = start('last-chance')
  const { axis } = s.world!.deployment!
  assert.equal(at(s, 'it:12th-bersaglieri-regt-hq'), 'D3133')
  assert.equal(occupied(s, 'E3133', 'axis').length, 0)
  assert.equal(at(s, 'cw:51-inf-div-hq'), 'D3033')
  assert.equal(at(s, 'de:104-schutzen-regt-hq'), 'D2630')
  assert.equal(assignments(s, 'de:104-schutzen-regt-hq'), key('de:21-pz-div-hq'))
  assert.equal(assignments(s, 'de:200-schutzen-regt-hq'), key('de:21-pz-div-hq'))
  assert.equal(attached(s, 'de:200-schutzen-regt-hq'), undefined)
  assert.equal(at(s, 'de:200-schutzen-regt-hq'), 'D2831')
  assert.equal(attached(s, 'de:5-pz-regt-hq'), key('de:21-pz-div-hq'))
  assert.equal(assignments(s, 'it:ivm-tank-bn'), key('it:133rd-regt-corazzata-hq'))
  assert.equal(assignments(s, 'it:liim-tank-bn'), key('it:132-regt-corazzata-hq'))
  assert.ok(axis[21].unitIds.includes(key('it:xxv-corps-artillery-regt')))
  assert.equal(axis[22].unitIds.filter(id => id.endsWith('-oasis-koy')).length, 4)
  for (const u of oaCounters.values()) if (['de:non-divisional-artillery', 'de:unassigned-anti-air'].includes(u.formation)) {
    assert.ok(axis[22].unitIds.includes(u.id), u.id)
  }
  assert.equal(s.units[key('cw:4-sa')].toe, 7)
  assert.equal(s.units[key('cw:8-hus')].maxToe, 10)
  assert.equal(counterBlocks(s, s.units[key('cw:7-mtr-hq')])[0].points, 1)
  assert.equal(s.registers.forces.profiles[key('cw:4-in-hq')].oversized, false)
  assert.equal(stackLoad(s, 'E2701', occupied(s, 'E2701')).points, 6)
  assert.equal(s.units[key('cw:14-laa')].status, 'active')
  assert.equal(start('last-chance', 'land').units[key('cw:14-laa')], undefined)
})

test('Setups are deterministic, inherit the printed base and refuse out-of-turn or duplicate setup', () => {
  for (const [base, variants] of [
    ['graziani', ['campaign', 'italian']], ['tobruk', ['fox']], ['last-chance', ['long-retreat']],
  ] as const) {
    const original = start(base)
    for (const variant of variants) {
      const other = start(variant)
      assert.deepEqual(other.world!.deployment, original.world!.deployment)
      assert.deepEqual(other.units, original.units)
      assert.deepEqual(other.registers.forces.assigned, original.registers.forces.assigned)
      assert.deepEqual(other.registers.forces.attached, original.registers.forces.attached)
    }
  }
  const s = start('crusader')
  const before = structuredClone(s)
  assert.throws(() => deploy(s), /undeployed/)
  assert.deepEqual(s, before)
  assert.throws(() => deploymentHexes(s, 'cw', 900), /Unknown deployment/)
  const old = createGame({ scenario: 'graziani' })
  assert.throws(() => deploy(old), /undeployed/)
  old.world = { seed: 1, draws: 0, control: {} }
  old.phase = 'movement'
  assert.throws(() => deploy(old), /undeployed/)
})

test('R-096 and R-189 survive complete setup including repairs, both locks and the reinforcement track', () => {
  for (const scenario of ['tobruk', 'crusader'] as const) {
    const s = startGame(configSchema.parse({ scenario, mode: 'full', seed: 12 }))
    for (const side of sides) {
      assert.equal(nextPlayer(s), side)
      runAction(s, { actor: side, name: 'pass', data: {} })
    }
    assert.notEqual(s.phase, 'setup')
    assert.deepEqual(s.world!.stackAllowance, scenario === 'crusader' ? { C4507: 7 } : {})
    if (scenario === 'tobruk') {
      const id = key('cw:4-rtr')
      assert.equal(s.units[id].toe, 0)
      assert.equal(s.units[key('cw:6-rtr')].toe, 5)
      const before = structuredClone(s.units[id])
      Object.assign(s, { turn: 29, stage: 2, phase: 'arrivals' })
      arrivals(s)
      assert.deepEqual(s.units[id], before)
      assert.equal(assignments(s, 'cw:4-rtr'), key('cw:4th-armored-bde-hq'))
    }
  }
})
