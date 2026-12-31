import { graph, groups } from './graph.ts'
import { phases, type Phase } from './model.ts'
import { commands } from './play/registry.ts'

const automatic = new Set<Phase>(['rommel','initiative','weather','stormLocation','stageEnd','turnEnd','victory','finished'])

/** A machine-readable projection of the actual transition table. Guards are
 * evaluated in array order. Locked players and registers refine admission. */
export function statechart() {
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
  return { initial: 'setup', terminal: 'finished', groups: { ...groups }, nodes }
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
