import { useEffect, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { bound, commodities, floorIndex, kindName, signed, stockName } from '../archive.ts'
import { human, locationName, onBoard } from '../board.ts'
import { Icon, Tool, type Symbol } from '../icons.tsx'
import type { Props } from '../player.ts'
import type { ReelUnit, Side, Stock, UnitKind } from '../reel.ts'
import { fmt } from '../transport.tsx'

export const symbols: Record<UnitKind, Symbol> = {
  armor: 'armor', infantry: 'army', hq: 'command', gun: 'gun', truck: 'truck',
  engineer: 'army', sgsu: 'air', raider: 'movement', recovery: 'truck', recce: 'eye', other: 'army',
}
export function IconBadge({ side, icon }: {side: Side, icon: Symbol}) {
  return <span class={'badge ' + side}><Icon name={icon}/></span>
}
export function Delta({value}: {value?: number}) {
  return value ? <b class={value > 0 ? 'up' : 'down'}>{signed(value)}</b> : null
}
export function StockGrid({ after, before, label }: { after: Stock, before?: Stock, label?: string }) {
  return <div class="stock" aria-label={label}>
    {commodities.map(k => <div key={k}>
      <span><Icon name={k} size={14}/>{stockName[k]}</span>
      <strong>{fmt(after[k])}</strong>
      <Delta value={before && after[k] - before[k]}/>
    </div>)}
  </div>
}
export function Rows({ title, extra, children, className = '' }: {
  title?: string, extra?: ComponentChildren, children: ComponentChildren, className?: string
}) {
  return <div class={'section ' + className}>
    {(title || extra) && <div class="subhead"><small>{title}</small>{extra}</div>}
    {children}
  </div>
}
export function Entry({ icon, title, sub, action, value, active, tooltip }: {
  icon?: ComponentChildren, title: ComponentChildren, sub?: ComponentChildren, action?: () => void,
  value?: ComponentChildren, active?: boolean, tooltip?: string
}) {
  const body = <>{icon}<div><div class="entry-name">{title}</div>{sub && <div class="entry-sub">{sub}</div>}</div>{value}
    {action && !value && <Icon name="right" size={15}/>}</>
  const css = active ? 'entry current' : 'entry'
  return action ? <button class={css} onClick={action} title={tooltip} aria-current={active}>{body}</button>
    : <div class={css} title={tooltip}>{body}</div>
}
export function UnitEntry({ p, u, note, value }: Props & {u: ReelUnit, note?: string, value?: ComponentChildren}) {
  return <Entry icon={<IconBadge side={u.side} icon={symbols[u.kind]}/>} title={u.name}
    sub={note || [u.status !== 'active' ? human(u.status) : kindName[u.kind], locationName(u.hex)].join(' · ')}
    value={value ?? (!u.masked && u.status === 'active' ? <span class="amount" title="Strength · TOE">{fmt(u.toe)}</span> : undefined)}
    tooltip={u.masked ? undefined : u.id} action={() => p.selectUnit(u)}/>
}
export function Position({ p, hex, detail = false }: Props & {hex: string, detail?: boolean}) {
  const title = locationName(hex)
  const value = detail && title !== hex ? title + ' · ' + hex : title
  return onBoard(hex) ? <button class="position" title={'Inspect ' + hex} onClick={()=>p.selectHex(hex)}>
    <Icon name="target" size={15}/>{value}</button> : <span>{human(hex)}</span>
}

/** Small windows around the playhead keep even the complete journal usable
 * on phones. Manual browsing stays put until the selection changes. */
export function Pages<T>({ list, render, current, at, label = 'entries', size = 12 }: {
  list: readonly T[], render: (item: T, index: number) => ComponentChildren, current?: number, at?: (item: T) => number,
  label?: string, size?: number
}) {
  const selected = at && current !== undefined ? Math.max(0, floorIndex(list, current, at)) : 0
  const page = Math.floor(selected / size)
  const [choice, choose] = useState(page)
  const count = Math.ceil(list.length / size)
  useEffect(() => choose(page), [page, list.length])
  const start = bound(choice, 0, count - 1) * size
  const change = (delta: number) => choose(bound(choice + delta, 0, count - 1))
  if (!list.length) return <p class="note">No {label} in this view.</p>
  return <>
    {count > 1 && <div class="pages">
      <Tool icon="left" size={15} title={'Previous ' + label} disabled={start === 0} action={()=>change(-1)} />
      <button title="Return to current position" onClick={()=>choose(page)}>{fmt(start + 1)}–{fmt(Math.min(start + size, list.length))} of {fmt(list.length)}</button>
      <Tool icon="right" size={15} title={'More ' + label} disabled={start + size >= list.length} action={()=>change(1)}/>
    </div>}
    {list.slice(start, start + size).map((item, i) => render(item, start+i))}
  </>
}
