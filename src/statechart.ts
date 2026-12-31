import { graph, groups } from './graph.ts'
import { phases, type Phase } from './model.ts'
import { commands } from './play/registry.ts'
import { intakeOrder } from './play/prisoners.ts'

const automatic = new Set<Phase>(['rommel','initiative','weather','stormLocation','stageEnd','turnEnd','victory','finished'])

/** A machine-readable projection of the actual transition table. Guards are
 * evaluated in array order. Locked players and registers refine admission. */
export function statechart() {
  // A window changes the commander and admissible orders while retaining
  // the suspended phase and its existing commitments. Priority matches
  // interrupt() in gameplay.ts. Passing here resolves only the window.
  const interrupts = [
    { kind: 'fallback', role: 'defender', rule: '15.82, 27.77', orders: ['combat.fallback'] },
    { kind: 'prisoners', role: 'captor', rule: '28.12', orders: [...commands.keys()].filter(intakeOrder) },
    { kind: 'intercept', role: 'raider', rule: '27', orders: ['recon.intercept'] },
  ].map(i => ({ ...i, phases: [...new Set(i.orders.flatMap(n => commands.get(n)!.phases))].filter(p => p !== 'convoyAttack') }))
  const nodes = phases.filter(p => p !== 'convoyAttack').map(id => {
    const n = graph[id]
    const role = automatic.has(id) ? 'engine' : id === 'organization' ? 'initiative' :
      id === 'fleetAssignment' || id === 'fleetRepair' ? 'both' : n.role
    const orders = role === 'engine' ? [] : [...commands.values()].filter(p => p.phases.includes(id)).map(p => p.name)
    return {
      id, title: n.title, group: n.group, role, rule: n.rule, instructions: n.instructions, orders,
      routes: n.routes.filter(r => r.to !== 'convoyAttack').map(r => ({ ...r })),
    }
  })
  return { initial: 'setup', terminal: 'finished', groups: { ...groups }, nodes, interrupts }
}

export function dot() {
  const s = statechart(), lines = ['digraph CNA {', '  rankdir=LR']
  for (const n of s.nodes) {
    lines.push('  "' + n.id + '" [label=' + JSON.stringify(n.title + '\n§' + n.rule) +
      ',shape=' + (n.id === s.terminal ? 'doublecircle' : n.role === 'engine' ? 'ellipse' : 'box') + ']')
    for (const { to, via, when } of n.routes) {
      const label = [via === 'next' ? '' : via, when].filter(Boolean).join(' / ')
      lines.push('  "' + n.id + '" -> "' + to + '" [label=' + JSON.stringify(label) + ']')
    }
  }
  return [...lines, '}'].join('\n')
}
