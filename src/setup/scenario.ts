import { readFileSync, readdirSync } from 'node:fs'
import type { Game, ScenarioId } from '../model.ts'

const names = {
  graziani: 'grazianis-offensive', italian: 'italian-campaign', tobruk: 'rommels-arrival',
  crusader: 'operation-crusader', 'last-chance': 'the-last-chance', 'long-retreat': 'the-long-retreat',
  campaign: 'campaign-game', fox: 'desert-fox-campaign', brevity: 'operation-brevity',
} as const satisfies Record<ScenarioId, string>

const root = new URL('../../data/', import.meta.url)
function read(folder: string, name: string) {
  if (!/^[a-z0-9-]+$/i.test(name)) throw new Error('Invalid data file ' + name)
  return JSON.parse(readFileSync(new URL(folder + '/' + name + '.json', root), 'utf8'))
}
function freeze<T>(x: T): T {
  if (x && typeof x === 'object') {
    for (const entry of Object.values(x)) freeze(entry)
    Object.freeze(x)
  }
  return x
}

// Keep the transcriptions intact. The errata use ordered JSON Patch operations,
// notably list insertion (E-035) and deletion (E-012). Reject stale pointers.
type Patch = { op: 'add' | 'remove' | 'replace', path: string, value?: unknown }
type Correction = { id: string, table: string, patches: Patch[] }
const corrections: Correction[] = readdirSync(new URL('errata/', root))
  .filter(n => /^E-\d{3}\.json$/.test(n)).sort().map(n => read('errata', n.slice(0, -5)))
function patch(document: any, p: Patch, source: string) {
  const parts = p.path.split('/').slice(1).map(k => k.replaceAll('~1', '/').replaceAll('~0', '~'))
  const key = parts.pop()!
  const fail = () => { throw new Error('Invalid ' + source + ' patch at ' + p.path) }
  let obj = document
  for (const k of parts) {
    if (obj == null || !Object.hasOwn(obj, k)) fail()
    obj = obj[k]
  }
  if (!obj || typeof obj !== 'object' || (p.op !== 'add' && !Object.hasOwn(obj, key))) fail()
  if (Array.isArray(obj)) {
    const idx = key === '-' ? obj.length : Number(key)
    if (!Number.isInteger(idx) || idx < 0 || idx > obj.length) fail()
    if (p.op === 'add') obj.splice(idx, 0, p.value)
    else if (p.op === 'remove') obj.splice(idx, 1)
    else if (p.op === 'replace') obj[idx] = p.value
    else fail()
  } else if (p.op === 'remove') delete obj[key]
  else if (p.op === 'add' || p.op === 'replace') obj[key] = p.value
  else fail()
}
const tables = new Map<string, any>()
export function table(name: string): any {
  if (!tables.has(name)) {
    const data = read('tables', name)
    for (const c of corrections) if (c.table === name) for (const p of c.patches) patch(data, p, c.id)
    // SPI September 1979, §§4.44a and 4.49. Neither is a JSON overlay.
    if (name === 'weapon-systems') data.rows.find((r: any) => r.id === 'weapon:de:marder-iii-sp').cpa = 25
    if (name === 'aircraft-characteristics') data.rows.find((r: any) => r.id === 'aircraft:cw:gladiator-mk-ii').fuel = 1
    if (name === 'printed-flak') data.rows.find((r: any) => r.box === 'tripoli').aa_points = 26 // Map A, R-111
    if (name === 'reinforcement-schedule') {
      // CW p. 4 names the Free French battalion, with five medium trucks.
      // September §4.44b(3) deploys the separate company at setup. R-100.
      const row = data.rows.find((r: any) => r.side === 'cw' && r.game_turn === 65 &&
        r.opstage === 3 && r.units.includes('unit:cw:1-fr-mtr-marine'))
      if (!row || row.units.length !== 1) throw new Error('Unexpected marine reinforcement at 65.3')
      row.units = ['unit:cw:1-marine']
    }
    if (name === 'formation-organisation') {
      // §§19.31–32. Use the symbols and multiplicities on the actual sheets.
      // The two in parentheses beside a regiment is its stacking value.
      const parts = (nation: string, parent: string) =>
        data.rows.find((r: any) => r.nation === nation && r.parent === parent).components
      parts('cw', 'infantry-division')[3].unit = 'light-aa-unit'
      const antitank = parts('it', 'semi-motorised-infantry-division')[1]
      delete antitank.unit
      antitank.any_of = ['anti-tank-battalion', 'anti-tank-company']
      for (const part of parts('it', 'armoured-division').slice(0, 2)) part.count = 1
    }
    if (name === 'terrain-effects') data.footnotes['2'] =
      '§8.44 Light trucks, recce and motorcycle infantry may cross off-road. Other vehicles require a road or track. No motorized or AFV assault into a salt marsh.'
    tables.set(name, freeze(data))
  }
  return tables.get(name)
}

const starts = new Map<string, any>()
function resolve(name: string, seen = new Set<string>()): any {
  if (starts.has(name)) return starts.get(name)
  if (seen.has(name)) throw new Error('Cyclic scenario inheritance at ' + name)
  seen.add(name)
  const raw = read('scenarios', name)
  const base = raw.extends ? resolve(raw.extends.replace(/^scenario:/, ''), seen) : {}
  const merged = { ...base, ...raw }
  if (name === 'rommels-arrival') {
    // R-136, §61.4. Map A restores the omitted road through A1913.
    for (const dump of merged.sides.axis.supply.slice(0, 2)) {
      dump.placement.hexes = [...new Set([...dump.placement.hexes, 'A1913'])].sort()
    }
  }
  if (base.sides && raw.sides) {
    // §63.47 replaces reinforcements but keeps the same opening forces.
    merged.sides = {}
    for (const side of ['axis', 'cw']) {
      const inherited = base.sides[side], override = raw.sides[side]
      merged.sides[side] = { ...inherited, ...override,
        special: [...new Set([...inherited.special, ...override.special ?? []])] }
    }
  }
  if (name === 'desert-fox-campaign') {
    const short = resolve('short-campaign-game', seen)
    merged.sources = [...new Set([...raw.sources, ...short.sources])]
    merged.notes = [...raw.notes, ...short.notes]
  }
  // Both printed game-turn tracks give the endpoint missing in §63.2.
  if (name === 'the-long-retreat') merged.end = { game_turn: 111, opstage: 1 }
  const d = freeze(merged)
  starts.set(name, d)
  return d
}
export function scenarioData(s: Game | ScenarioId): any {
  const id = typeof s === 'string' ? s : s.scenario
  if (!Object.hasOwn(names, id)) throw new Error('Unknown scenario ' + id)
  return resolve(names[id])
}
