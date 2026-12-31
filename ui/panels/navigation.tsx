import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { cells } from '../../src/world/map.ts'
import { bound, categories, kindName, modes, sideName, sides, titleAction, type Category, type Mode } from '../archive.ts'
import { human, locationName, onBoard, placeName, terrainName, transportOrigin } from '../board.ts'
import { Icon, Tool } from '../icons.tsx'
import type { Props } from '../player.ts'
import type { ReelUnit, Side } from '../reel.ts'
import { fmt, orderText, stamp } from '../transport.tsx'
import { Entry, IconBadge, Pages, UnitEntry } from './common.tsx'

function useTypingTarget(active: boolean) {
  const input = useRef<HTMLInputElement>(null)
  useLayoutEffect(()=>{
    if (active && input.current) {
      input.current.focus({preventScroll:true})
      input.current.select()
    }
  },[active])
  return input
}
export function Time({p}: Props) {
  const input=useTypingTarget(true)
  const {archive, frame, rev, last} = p
  const {stages} = archive.reel
  const [turn,setTurn] = useState(frame.turn)
  const [stage,setStage] = useState<number>(frame.stage)
  const [number, set] = useState(String(rev))
  const available = stages.filter(s=>s.turn===turn)
  const selected = available.find(s=>s.stage===stage) ?? available[0]
  const jump = (n: number) => p.seek(n, { direct:true, details:true })
  return <>
    <h2>Go to position</h2><p class="formation-name">{p.title}</p>
    <div class="section">
      <div class="pair">
        <label>Turn<select value={turn} onChange={e=>setTurn(+e.currentTarget.value)}>
          {archive.turns.map(n=>{const c=archive.clock(n)
            return <option key={n} value={c.turn}>{c.turn} · {archive.date(c)}</option>})}
        </select></label>
        <label>Stage<select value={selected.stage} onChange={e=>setStage(+e.currentTarget.value)}>
          {available.map(s=><option key={s.stage} value={s.stage}>{s.stage}</option>)}
        </select></label>
      </div>
      <button class="primary wide" onClick={()=>p.seek(selected.revision)}>Start of stage · #{fmt(selected.revision)}<Icon name="forward" size={16}/></button>
      <div class="traverse">
        <button class="plain" disabled={!rev} onClick={()=>p.seek(0)}>Opening</button>
        <button class="plain" disabled={rev===last && !p.streaming} onClick={()=>p.streaming ? p.goLive() : p.seek(last)}>
          {p.streaming ? 'Go live' : archive.reel.result ? 'Final result' : 'Last action'}</button>
      </div>
    </div>
    <form class="section" onSubmit={e=>{e.preventDefault();jump(+number)}}>
      <label>Action number<input ref={input} inputMode="numeric" type="number" required step={1} min={0} max={last} value={number}
        onFocus={e=>e.currentTarget.select()} onInput={e=>set(e.currentTarget.value)}/></label>
      <button class="primary wide" disabled={!number || +number>last || +number<0 || !Number.isInteger(+number)}>Inspect action<Icon name="arrow" size={16}/></button>
      <p class="note">Enter 0 for deployment or 1–{fmt(last)} to see the position immediately after that decision.</p>
    </form>
  </>
}

export function Journal({p}: Props) {
  const all = { orders:modes.orders, highlights:modes.highlights, actions:modes.actions, ...categories }
  const [filter, set] = useState<Exclude<Mode,'stages'> | Category>('orders')
  const [side, choose] = useState<Side | undefined>(p.side)
  const [query, edit] = useState('')
  const {archive, rev} = p
  const entries = useMemo(()=>archive.sequence(filter,side).filter(n=>{
    const a = archive.action(n, side)
    return !!a && (!query || [n,titleAction(a), orderText(p,a), a.unit, a.phase, a.name, a.from, a.target, a.to].join(' ').toLowerCase().includes(query.toLowerCase().trim()))
  }),[filter,side,query,archive,archive.last])
  return <>
    <h2>Action log</h2>
    <div class="pair filters">
      <select value={filter} aria-label="Filter actions" onChange={e=>set(e.currentTarget.value as typeof filter)}>
        {Object.entries(all).map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select>
      {!p.side && <select value={side ?? ''} aria-label="Filter by side" onChange={e=>choose((e.currentTarget.value||undefined) as Side|undefined)}>
        <option value="">Both sides</option>{sides.map(s=><option key={s} value={s}>{sideName[s]}</option>)}
      </select>}
    </div>
    <SearchBox value={query} set={edit} hint="Action, hex or unit"/>
    <Pages key={filter+side+query} current={rev} list={entries} at={n=>n} label="actions" size={10} render={n=>{
      const a=archive.action(n,side)!
      return <Entry key={n} icon={<IconBadge side={a.actor} icon={archive.kinds[n]}/>}
        title={titleAction(a)} sub={[stamp(a), orderText(p,a)].filter(Boolean).join(' · ')}
        value={<span class="record-stamp">#{n}</span>} active={rev===n}
        action={()=>p.seek(n,{details:true,direct:true})}/>
    }}/>
  </>
}
const norm = (text:string)=>text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]/g,'')
const places = [...cells].filter(([id])=>placeName(id)).map(([id])=>id).sort((a,b)=>locationName(a).localeCompare(locationName(b)))
function SearchBox({value,set,hint,auto=false,accept}: {
  value:string, set:(s:string)=>void, hint:string, auto?:boolean, accept?:()=>void
}) {
  const input=useTypingTarget(auto)
  return <div class="searchbox"><Icon name="search" size={17}/>
    <input ref={input} autoComplete="off" autoCapitalize="off" placeholder={hint} aria-label={hint} value={value}
      onKeyDown={e=>{if(e.key==='Enter' && !e.isComposing) accept?.()}} onInput={e=>set(e.currentTarget.value)}/>
    {!!value && <Tool icon="close" title="Clear" size={14} action={()=>{set('');input.current?.focus()}}/>}</div>
}
export function Search({ p }: Props) {
  const { archive,frame } = p
  const [query, edit] = useState(p.lastQuery)
  const [type, filter] = useState<'all'|'places'|'units'|'other'>('all')
  const q=norm(query), hex=q.toUpperCase()
  const current=useMemo(()=>new Map(frame.units.map(u=>[u.id,u])),[frame])
  const selected=useMemo(()=>{
    const result: {rank:number, name:string, sub?:string, side?:Side, u?:ReelUnit, action:()=>void}[]=[]
    const score = (...s: string[]) => s.reduce((v,t)=>{
      const x=norm(t)
      return Math.max(v,x===q ? 6 : x.startsWith(q) ? 4 : x.includes(q) ? 2 : 0)
    },0)
    if (type==='places' || type==='all') for (const id of (onBoard(hex) && !placeName(hex) ? [hex,...places] : places)) {
      const rank = q ? score(id,locationName(id)) : 1
      if (!rank) continue
      const cell=cells.get(id)!
      result.push({name:locationName(id),rank:rank+(q ? 0.1:0),sub:id+' · '+terrainName[cell.terrain],action:()=>p.selectHex(id)})
    }
    if (type==='units' || type==='all') for (const u of frame.units) {
      const n=u.masked ? 0 : archive.ordered(u.id,p.side)
      const rank=q ? score(u.hex,u.abbr,u.name,u.formation,kindName[u.kind],...u.equipment.map(e=>e.name),
        u.masked?'':u.id, u.truckOrigin ? transportOrigin(u)+' '+u.name : '') : 1
      if (!rank) continue
      result.push({name:u.name,rank:rank+bound(n,0,300)/500,u,action:()=>p.selectUnit(u)})
    }
    if ((type==='units' || type==='all') && !p.side && q) for (const [id,name] of archive.names) {
      if(current.has(id)) continue
      const rank=score(id,name)
      if(!rank) continue
      result.push({name,rank:rank-.2,sub:'Outside this position · Go to first appearance',action:()=>{
        const start=archive.track(id)[0]?.revision
        if(start!==undefined) {
          p.seek(start,{quiet:true})
          const u=p.frame.units.find(v=>v.id===id)
          if(u) p.selectUnit(u)
        }
      }})
    }
    if(type==='other' || type==='all') {
      for (const a of frame.air) {
        const rank=q ? score(a.designation,a.hex,a.kind,a.model) : 1
        if(rank) result.push({name:a.designation,rank,side:a.side,sub:a.count+' · '+human(a.kind)+' · '+locationName(a.hex),
          action:()=>{p.selectHex(a.hex);p.showAt('air',a.model)}})
      }
      for (const v of frame.fleet) {
        const rank=q ? score(v.name,v.hex,v.id) : 1
        if(rank) result.push({name:v.name,rank,side:v.side,sub:'Ship · '+locationName(v.hex),
          action:()=>{p.selectHex(v.hex);p.showAt('fleet',v.id)}})
      }
    }
    return result.sort((a,b)=>b.rank-a.rank || a.name.localeCompare(b.name))
  },[q,type,frame,archive])
  return <>
    <h2>Find on map</h2>
    <SearchBox value={query} hint="Formation, equipment, place or hex" auto set={s=>{p.lastQuery=s;edit(s)}} accept={selected[0]?.action}/>
    <div class="chips">
      {(['all','places','units','other'] as const).map(k=><button key={k} aria-pressed={type===k} onClick={()=>filter(k)}>
        {{all:'All',places:'Places',units:'Units',other:'Air & sea'}[k]}</button>)}
    </div>
    {!q && type==='all' && <p class="note">Units with the most recorded orders appear first.</p>}
    <Pages key={type+q} list={selected} size={10} label="matches" render={({u,name,sub,side,action},i)=>{
      if (!u) return <Entry key={name+i} title={name} sub={sub} action={action}
        icon={side?<span class={'mark '+side}/>:<Icon name="target" size={17}/>}/>
      const n=u.masked ? 0 : archive.ordered(u.id,p.side)
      return <UnitEntry key={u.id} p={p} u={u} note={[u.status==='active'?locationName(u.hex):human(u.status),u.formation,transportOrigin(u)].filter(Boolean).join(' · ')}
        value={n ? <span class="record-stamp">{n}<br/>{n===1?'order':'orders'}</span> : undefined}/>
    }}/>
  </>
}
