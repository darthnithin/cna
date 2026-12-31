import { useState } from 'preact/hooks'
import { cells } from '../../src/world/map.ts'
import { commodities, kindName, nextIndex, sideName, signed, sides, titleAction, type Change } from '../archive.ts'
import { aircraftCount, human, locationName, modelKind, nationOf, onBoard, placeName, terrainName, transportOrigin } from '../board.ts'
import { Icon, Tool } from '../icons.tsx'
import { shipClass } from '../miniatures/craft.ts'
import type { Props } from '../player.ts'
import type { ReelUnit } from '../reel.ts'
import { fmt, stamp } from '../transport.tsx'
import { Delta, Entry, IconBadge, Pages, Position, Rows, StockGrid, symbols, UnitEntry } from './common.tsx'
import { UnitHistory } from './history.tsx'

function UnitLog({ p }: Props) {
  const { track, orders, archive, rev } = p
  const [all, show] = useState(false)
  const entries = all || !orders.length ? track : orders
  const seq = p.sequence('track')
  const item = (c: Change) => {
    const a = archive.action(c.revision, p.side)
    const when = archive.clock(c.revision)
    return <Entry key={c.revision} active={rev===c.revision} title={a ? titleAction(a) : c.revision ? 'Automatic effects' : 'Deployment'}
      icon={<span class="record-stamp">{stamp(a ?? when)}<br/>#{c.revision}</span>}
      sub={c.note} action={()=>p.seek(c.revision,{direct:true})}/>
  }
  return <Rows title="Record" extra={<span class="faint">{fmt(orders.length)} {orders.length===1?'order':'orders'} · {fmt(track.length)} {track.length===1?'entry':'entries'}</span>}>
    <UnitHistory p={p}/>
    {seq.some(n=>n>0) && <div class="traverse">
      <Tool icon="prev" title="Previous unit order" disabled={nextIndex(seq,rev,-1)===undefined} size={17} action={()=>p.step(-1,'track')}/>
      {orders.length ? <div class="chips">
        <button aria-pressed={!all} onClick={()=>show(false)}>Orders</button>
        <button aria-pressed={all} onClick={()=>show(true)}>All changes</button>
      </div> : <span class="faint">All changes</span>}
      <Tool icon="next" title="Next unit order" disabled={nextIndex(seq,rev,1)===undefined} size={17} action={()=>p.step(1,'track')}/>
    </div>}
    <Pages key={Number(all)} list={entries} at={c=>c.revision} current={rev} render={item} size={6}/>
  </Rows>
}
function Affiliation({ p, u }: Props & { u: ReelUnit }) {
  const friend = (id: string | null) => id && p.frame.units.find(a=>a.id===id && !a.masked)
  const parent = friend(u.attached), host = friend(u.host)
  const group = p.frame.units.filter(a => a.side===u.side && !a.masked && a.id!==u.id &&
    (a.attached===u.id || a.host===u.id || u.formation && a.formation===u.formation && a.id!==u.attached && a.id!==u.host))
  if (!group.length && !parent && !host) return null
  return <Rows title="Formation">
    {parent && <UnitEntry p={p} u={parent} note={'Attached to · ' + locationName(parent.hex)}/>}
    {host && host!==parent && <UnitEntry p={p} u={host} note={'Host · ' + locationName(host.hex)}/>}
    {!!group.length && <details><summary>{group.length} related {group.length===1?'unit':'units'}</summary>
      <Pages list={group} render={v=><UnitEntry key={v.id} p={p} u={v}/>}/>
    </details>}
  </Rows>
}
function Equipment({p,u}: Props & {u:ReelUnit}) {
  const scout=modelKind(u,p.model)==='scout'
  if (!u.equipment.length && !scout) return null
  const selected = p.model ?? u.equipment[0]?.weapon
  return <Rows title="Equipment" extra={<span class="faint">TOE points</span>}>
    {u.equipment.map(e=><Entry key={e.weapon} title={e.name} sub={human(e.type)}
      active={selected === e.weapon}
      icon={<IconBadge side={u.side} icon={e.type === 'tank' ? 'armor' : e.type === 'recce' ? 'eye' : 'gun'}/>}
      value={<span class="amount">{e.points}</span>}
      tooltip={'Show ' + e.name + ' on map'}
      action={()=>{ p.model=e.weapon; p.repaint(true); p.centerSelection() }}/>)}
    {u.equipment.length>1 && <p class="note">Select equipment to change the representative miniature.</p>}
    {scout && <p class="note">Representative scout · {({it:'AB 41',de:'Sd.Kfz. 222',cw:'Rolls-Royce'})[nationOf(u.side,u)]} silhouette.
      The record does not specify the chassis.</p>}
  </Rows>
}
export function Unit({p}: Props) {
  const u = p.unit!
  const before = p.before.units.find(v => v.id===u.id && !v.masked)
  const statuses = [u.status!=='active' && human(u.status), u.pinned && 'Pinned', u.engaged && 'Engaged',
    u.airPinned && 'Air pinned', u.embarked && 'Embarked', u.work && human(u.work), u.railUsed && 'Rail',
    !!u.reserve && 'Reserve ' + u.reserve, u.hidden && 'Hidden'].filter(Boolean)
  const count = p.groups.find(g=>g.side===u.side && g.hex===u.hex)?.units.length ?? 0
  const prior = before?.status==='active' ? before : undefined
  const strength = u.status==='active' ? u.toe : 0
  const current = p.track.find(c=>c.revision===p.rev)
  return <div class={u.side}>
    <div class="identity">
      <IconBadge side={u.side} icon={symbols[u.kind]}/>
      <div><small>{sideName[u.side]} · {kindName[u.kind]}</small><h2>{u.name}</h2></div>
    </div>
    {(u.formation || u.truckOrigin) && <p class="formation-name">
      {[u.formation, transportOrigin(u)].filter(Boolean).join(' · ')}
    </p>}
    <div class="pin-row"><Position p={p} hex={u.hex} detail/>
      {count>1 && <button class="inline" onClick={()=>p.selectHex(u.hex)}>{count} in hex<Icon name="right" size={12}/></button>}
    </div>
    {u.masked ? <p class="note">Enemy contact. Strength, equipment and supply records are hidden in this perspective.</p> : <>
      {!!statuses.length && <div class="tags">{statuses.map(s=><span key={String(s)}>{s}</span>)}</div>}
      {p.rev>0 && current && <div class="dispatch">
        <small>#{fmt(p.rev)} · {p.event ? titleAction(p.event) : 'Effects'}</small>
        {current.note}
      </div>}
      <Rows title="Strength" extra={<span class="faint">{u.motorized ? 'Motorized' : 'Ground'}</span>}>
        <div class="vitals">
          <div><strong>{strength}<em> / {u.maxToe}</em></strong><span>TOE<Delta value={before && strength - (prior?.toe ?? 0)}/></span></div>
          <div><strong>{u.cp}<em> / {u.cpa}</em></strong><span>CP spent<Delta value={prior && u.cp-prior.cp}/></span></div>
          <div><strong>{signed(u.cohesion)}</strong><span>Cohesion</span></div>
          <div><strong>{signed(u.morale)}</strong><span>Morale</span></div>
        </div>
        {u.maxToe>0 && <div class="meter"><i style={{width:Math.min(100,100*strength/u.maxToe)+'%'}}/></div>}
      </Rows>
      <Rows title="On board">
        <StockGrid after={u.stock} before={prior?.stock}/>
        {(u.kind==='truck' || commodities.some(k=>u.cargo[k] || prior?.cargo[k])) && <>
          <div class="subhead"><small>Cargo</small></div>
          <StockGrid after={u.cargo} before={prior?.cargo}/>
        </>}
        {!!u.guns && <p class="note">Auxiliary guns · {u.guns}</p>}
      </Rows>
      <Equipment p={p} u={u}/>
      <UnitLog p={p}/>
      <Affiliation p={p} u={u}/>
      <div class="identifier">{u.id}</div>
    </>}
  </div>
}

export function Hex({p}: Props) {
  const hex = p.focus.hex!, cell = cells.get(hex), groups = p.groups.filter(g=>g.hex===hex)
  const domain = p.focus.domain
  const air = groups.flatMap(g=>g.air).find(a=>a.model===p.model)
  const ship = groups.flatMap(g=>g.fleet).find(a=>a.id===p.model)
  const control = p.frame.control[hex]
  const notes = [cell?.country && human(cell.country), cell && terrainName[cell.terrain], cell?.port && 'Port',
    cell?.coastal && 'Coast', cell?.settlement && cell.terrain!=='city' && human(cell.settlement)]
  return <>
    {air || ship ? <div class={'identity '+(air??ship)!.side}>
      <IconBadge side={(air??ship)!.side} icon={air?'air':'fleet'}/>
      <div><small>{air?air.count+' · '+human(air.kind):shipClass(ship!.name)}</small>
        <h2>{air?.designation ?? ship?.name}</h2></div>
    </div> : <h2>{locationName(hex)}</h2>}
    {(air||ship) && <p>{locationName(hex)}</p>}
    <p class="formation-name">{[placeName(hex) && hex, ...notes].filter(Boolean).join(' · ')}</p>
    {control && <p class="pin-row"><span class={'mark '+control}/>{sideName[control]} control</p>}
    {!groups.length && <Rows><p class="note">No forces visible here.</p></Rows>}
    {sides.map(side=>{
      const g=groups.find(v=>v.side===side)
      if (!g) return null
      const { units, air, fleet, depots } = g
      const detail = p.side && side!==p.side
      return <div class={'stack-group '+side} key={side}>
        {!!units.length && <Rows title={sideName[side]+' · '+units.length+' on land'}
          extra={!detail && <span class="faint">{fmt(units.reduce((n,u)=>n+u.toe,0))} TOE</span>}>
          <Pages list={units} render={u=><UnitEntry p={p} u={u} key={u.id}/>} size={8}/>
        </Rows>}
        {depots.map(d=><Rows key={d.id} className={domain==='supply'?'first':''} title={sideName[side]+' · '+human(d.kind)} extra={<Icon name="supply" size={15}/>}>
          {d.masked ? <p class="note">Contents hidden</p> : <StockGrid after={d.stock} before={p.before.depots.find(o=>o.id===d.id)?.stock}/>}
        </Rows>)}
        {!!air.length && <Rows className={domain==='air'?'first':''} title={sideName[side]+' · '+aircraftCount(air)+' aircraft'}>
          {air.map(a=><Entry title={a.designation} sub={human(a.kind)+(a.airborne?' · On mission':' · Based here')}
            value={<span class="amount">{a.count}</span>} icon={<IconBadge side={side} icon="air"/>}
            active={p.model===a.model && domain==='air'} action={()=>p.showAt('air',a.model)}/>)}
        </Rows>}
        {!!fleet.length && <Rows className={domain==='fleet'?'first':''} title={sideName[side]+' · '+fleet.length+' ships'}>
          {fleet.map(v=><Entry key={v.id} title={v.name} sub={shipClass(v.name)} icon={<IconBadge side={side} icon="fleet"/>}
            active={p.model===v.id && domain==='fleet'} action={()=>p.showAt('fleet',v.id)}/>)}
        </Rows>}
      </div>
    })}
    {onBoard(hex) && <button class="plain" onClick={()=>p.field?.locate(hex)}><Icon name="map" size={15}/>View surroundings</button>}
  </>
}
