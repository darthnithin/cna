import { useMemo } from 'preact/hooks'
import { categories, commodities, differences, inventory, sideName, sides, titleAction } from '../archive.ts'
import { aircraftCount, human, locationName, onBoard } from '../board.ts'
import { Icon } from '../icons.tsx'
import type { Props } from '../player.ts'
import type { ForceStats, ReelUnit, Side } from '../reel.ts'
import { fmt, resultName, stamp } from '../transport.tsx'
import { Entry, IconBadge, Pages, Position, Rows, StockGrid, UnitEntry } from './common.tsx'

function Dice({rolls}: {rolls: number[]}) {
  if(!rolls.length) return null
  return <details>
    <summary>{fmt(rolls.length)} recorded {rolls.length === 1 ? 'roll' : 'rolls'}</summary>
    <div class="dice">{rolls.map((r,i)=><span key={i}>{r}</span>)}</div>
  </details>
}
function Changed({p}: Props) {
  const {frame,before,archive,rev,event}=p
  const old=new Map(before.units.map(u=>[u.id,u])), now=new Map(frame.units.map(u=>[u.id,u]))
  const changes: {u:ReelUnit,note:string,missing:boolean}[]=[]
  for(const id of archive.reel.affected(rev)) {
    const a=old.get(id), b=now.get(id), u=b??a
    if(!u || u.masked || p.side && u.side!==p.side) continue
    const note=differences(a,b).join(' · ')
    changes.push({u,note:note||'Status updated',missing:!b})
  }
  changes.sort((a,b)=>Number(b.u.id===event?.unit)-Number(a.u.id===event?.unit))
  const depots=frame.depots.filter(d=>!d.masked).map(d=>({d,prev:before.depots.find(o=>o.id===d.id)}))
    .filter(({d,prev})=>!prev || prev.hex!==d.hex || commodities.some(k=>d.stock[k]!==prev.stock[k]))
  const losses=before.depots.filter(d=>!d.masked && !frame.depots.some(v=>v.id===d.id))
  const control = [...new Set([...Object.keys(frame.control),...Object.keys(before.control)])].filter(k=>frame.control[k]!==before.control[k])
  return <>
    {!!changes.length && <Rows title="Ground changes" extra={<span class="faint">{fmt(changes.length)}</span>}>
      <Pages list={changes} size={7} render={({u,note,missing})=>
        missing ? <Entry key={u.id} title={u.name} sub={note} action={()=>p.seek(rev-1,{details:true})}/>
          : <UnitEntry key={u.id} p={p} u={u} note={note}/>}/>
    </Rows>}
    {!!(depots.length+losses.length) && <Rows title="Supply sites">
      <Pages list={[...depots,...losses.map(d=>({d,prev:undefined}))]} size={4} render={({d,prev})=>
        <div key={d.id}><div class="pin-row"><span class={'mark '+d.side}/>{human(d.kind)}<Position p={p} hex={d.hex}/></div>
          {losses.includes(d) ? <p class="note">Removed</p> : <StockGrid after={d.stock} before={prev?.stock}/>}</div>}/>
    </Rows>}
    {!!control.length && <Rows title="Control changed">
      <Pages list={control} size={5} render={hex=><Entry key={hex} title={locationName(hex)}
        sub={frame.control[hex] ? sideName[frame.control[hex]] : 'Uncontrolled'} action={()=>p.selectHex(hex)}/>}/>
    </Rows>}
  </>
}

export function Event({p}: Props) {
  const {archive,rev,frame,event}=p
  const reel = archive.reel
  const unit = event?.unit && frame.units.find(u=>u.id===event.unit && !u.masked)
  const path = p.view.order.route
  const next = frame.actor && sideName[frame.actor] + ' · ' + reel.phaseTitles[frame.phase]
  if(!rev) return <>
    <h2>Opening positions</h2>
    <p class="formation-name">{p.title}</p>
    <Rows title="Deployment" extra={<span class="faint">{archive.date(frame)}</span>}>
      {sides.filter(s=>!p.side || s===p.side).map(s=><Entry key={s} title={sideName[s]} icon={<span class={'mark '+s}/>}
        sub={fmt(frame.units.filter(u=>u.side===s && u.status==='active').length)+' land counters · '+fmt(aircraftCount(frame.air.filter(a=>a.side===s)))+' aircraft'}
        value={<span class="amount">{fmt(frame.stats[s].toe)} TOE</span>}/>)}
    </Rows>
    <Rows title="Recording">
      <p>{fmt(reel.stages.length)} stages · {fmt(p.last)} decisions</p>
      <p class="note">Select a piece to inspect its strength, equipment and order history. Select a place or an open hex to inspect the stack.</p>
      {next && <p class="note">First decision · {next}</p>}
      {!p.side && <Dice rolls={reel.setupDice}/>}
    </Rows>
    <button class="primary wide" onClick={()=>p.open('journal')}><Icon name="log" size={17}/>Browse orders</button>
  </>
  if(!event) return <>
    <h2>Opposing decision</h2>
    <p class="formation-name">The order is hidden. Your own counter changes are still visible.</p>
    <Changed p={p}/>
  </>
  const {actor,phase,dice}=event
  const kind=archive.kinds[rev]
  const named=unit && !reel.affected(rev).includes(unit.id)
  return <>
    <div class={'identity '+actor}>
      <IconBadge side={actor} icon={kind}/>
      <div><small>{sideName[actor]} · {categories[kind]}</small><h2>{titleAction(event)}</h2></div>
    </div>
    <p class="formation-name">{archive.date(event)} · {stamp(event)} · {reel.phaseTitles[phase]}</p>
    {!!path.length && <div class="path">{path.map((id,i)=><span key={i}>
      {!!i && <Icon name="forward" size={13}/>}<Position p={p} hex={id}/></span>)}</div>}
    {named && <UnitEntry p={p} u={unit}/>}
    {event.airframe && event.from && frame.air.some(a=>a.model===event.airframe!.model && a.hex===event.from) &&
      <Entry title={event.airframe.designation} sub="Inspect aircraft at base"
        icon={<IconBadge side={actor} icon="air"/>}
        action={()=>{p.selectHex(event.from!);p.showAt('air',event.airframe!.model)}}/>}
    <Changed key={rev} p={p}/>
    <Rows title="Decision">
      <Dice rolls={dice}/>
      <details><summary>Order data</summary>
        <pre>{event.name}{Object.keys(event.data).length ? '\n'+JSON.stringify(event.data,null,2) : ''}</pre>
      </details>
      {next && <p class="note">Next · {next}</p>}
      {p.score && <button class="primary wide" onClick={()=>p.open('ledger')}>Final result<Icon name="arrow" size={15}/></button>}
    </Rows>
    <div class="traverse">
      <button class="plain" onClick={()=>p.step(-1,'actions')}><Icon name="left" size={14}/>Previous</button>
      <button class="plain" disabled={rev===p.last} onClick={()=>p.step(1,'actions')}>Next<Icon name="right" size={14}/></button>
    </div>
  </>
}

const rows: [keyof ForceStats,string][] = [
  ['toe','Land strength'],['reduced','Gross reductions'],['restored','Gross increases'],['arrived','New counters'],['replacements','Replacements'],
]
function Trend({ p }: Props) {
  const {archive,side,rev,last}=p
  const visible=sides.filter(s=>!side || s===side)
  const {paths,top} = useMemo(()=>{
    const dates = archive.reel.stages.map(s=>s.revision)
    if(dates.at(-1)!==last) dates.push(last)
    const top=Math.max(1,...visible.flatMap(s=>dates.map(n=>archive.stats(n)[s].toe)))
    const paths=visible.map(s=>({s,points:dates.map(n=>
      [(300*n/Math.max(1,last)).toFixed(2),(88-80*archive.stats(n)[s].toe/top).toFixed(2)].join(',')).join(' ')}))
    return {paths,top}
  },[archive,side,last])
  const x=300*rev/Math.max(last,1)
  return <div class="trend">
    <svg viewBox="-4 0 308 96" width="100%" role="img" aria-label="Active land strength in TOE points at each stage">
      <path d="M0 8H300M0 48H300M0 88H300" stroke="#e0e3d926" stroke-dasharray="3 3"/>
      {paths.map(({s,points})=><polyline key={s} class={s} points={points} fill="none" stroke="var(--side)" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>)}
      <path d={'M'+x+' 1v91'} stroke="var(--glow)" stroke-width="1.3"/>
      {visible.map(s=><circle key={s} class={s} cx={x} cy={88-80*archive.stats(rev)[s].toe/top} r="3.5" fill="var(--side)" stroke="var(--ink)"/>)}
    </svg>
    <div><span>{archive.date(archive.clock(0))}</span><span>{archive.date(archive.clock(last))}</span></div>
    <input type="range" aria-label="Compare land strength across stages" min={0} max={last} step={1} value={rev}
      onInput={e=>p.seek(+e.currentTarget.value,{quiet:true})}/>
  </div>
}
function Inputs({p}: Props) {
  const {victory}=p.frame
  if(!victory) return null
  const controls = Object.entries(victory.control??{})
  const values = Object.entries(victory).filter(([k])=>k!=='control')
  const display = (v:unknown)=>typeof v==='number' ? fmt(v) : v===true?'Yes':v===false?'No':String(v??'—')
  return <Rows title="Scoring inputs">
    {values.map(([key,v])=>{
      const label=human(key).replaceAll('Toe','TOE').replaceAll('Cw','CW')
      if(Array.isArray(v)) return v.length?<details key={key}><summary>{label} · {v.length}</summary><pre>{JSON.stringify(v,null,2)}</pre></details>:
        <Entry key={key} title={label} value="None"/>
      if(v && typeof v==='object') return <div key={key}><small>{label}</small>{Object.entries(v).map(([k,w])=>
        <Entry key={k} title={sideName[k as Side]??human(k)} value={display(w)}/>)}</div>
      return <Entry key={key} title={label} value={display(v)}/>
    })}
    {!!controls.length && <details><summary>Objective control · {controls.length}</summary>
      {controls.map(([id,s])=><Entry key={id} title={human(id)} value={s?sideName[s]:'—'}/>)}
    </details>}
  </Rows>
}

export function Ledger({p}: Props) {
  const {frame,score,side,archive}=p
  const visible=sides.filter(s=>!side || s===side)
  return <>
    <h2>{score?resultName(p):'Force balance'}</h2>
    <p class="formation-name">{score ? human(score.level)+' · §'+score.rule : archive.date(frame)+' · '+stamp(frame)}</p>
    {score?.points && <div class="victory">{sides.map(s=><div class={s} key={s}><small>{sideName[s]}</small>
      <strong>{fmt(score.points![s])}</strong> VP</div>)}</div>}
    <Inputs p={p}/>
    <Rows title="Land strength · TOE" extra={<span class="faint">By stage</span>}>
      <Trend p={p}/>
      <table><thead><tr><th>TOE</th>{visible.map(s=><th key={s} class={s}>{s==='axis'?'Axis':'CW'}</th>)}</tr></thead>
        <tbody>{rows.map(([k,label])=><tr key={k}><td>{label}</td>
          {visible.map(s=><td key={s}>{fmt(frame.stats[s][k])}</td>)}</tr>)}</tbody>
      </table>
      <p class="note">Active land forces exclude trucks, ground crews, recovery, raiders and temporary defenders. Gross changes include transfers and captures.</p>
    </Rows>
    {visible.map(s=>{
      const stores=inventory(frame,s)
      return <Rows key={s} title={sideName[s]+' supply'} className={s}>
        <div class="ledger-grid">{(['onboard','cargo','depots'] as const).map(k=><div key={k}>
          <span class="faint">{{onboard:'Units',cargo:'Cargo',depots:'Supply sites'}[k]}</span>
          <StockGrid after={stores[k]}/>
        </div>)}</div>
      </Rows>
    })}
    {!score && p.archive.reel.result && <button class="primary wide" onClick={()=>p.seek(p.last)}>Jump to result<Icon name="arrow" size={15}/></button>}
    {!score && !p.archive.reel.result && <p class="note">No final result was recorded.</p>}
  </>
}
