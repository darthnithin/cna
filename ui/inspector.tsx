import { useRef } from 'preact/hooks'
import { Icon, Tool } from './icons.tsx'
import { Rows } from './panels/common.tsx'
import { Journal, Search, Time } from './panels/navigation.tsx'
import { Event, Ledger } from './panels/report.tsx'
import { Hex, Unit } from './panels/units.tsx'
import type { Drawer, Props } from './player.ts'
import { fmt } from './transport.tsx'
import { sideName } from './archive.ts'

const controls = [
  ['Play or pause','Space'],['One decision','←  →'],['One order','[  ]'],['One stage','Shift ←  →'],
  ['One turn','Shift [  ]'],['Opening or end','Home  End'],['Search','/'],['Action log','J'],['Jump to time','T'],
  ['Theater or return','F'],['Opening area','R'],['Rotate','Q  E'],['Zoom','+  −'],['Map layers','L'],['Hex grid','G'],
  ['Hide controls','H'],['Guide','?'],['Close','Esc'],
]
function Guide({p}: Props) {
  const {reel} = p.archive
  return <>
    <h2>{p.title}</h2>
    <p class="formation-name">{p.streaming ? 'Live simulation' : 'Recorded simulation'} · Seed {reel.options.seed}</p>
    {p.seats && <Rows title="Spectator view">
      <p>Axis · {p.seats.axis}<br/>Commonwealth · {p.seats.cw}</p>
      <p>Pausing or reviewing a position only changes your view. The agents keep playing. Choose Go live or press End to catch up.</p>
      {(p.connection==='lost' || p.connection==='failed') &&
        <p>The feed stopped. Positions through #{fmt(p.last)} remain available for review.</p>}
    </Rows>}
    <Rows title="Explore">
      <p>Drag to pan. Scroll or pinch to zoom. Right-drag to orbit and tilt. On a touchscreen, twist or slide two fingers.</p>
      <p>Press F for the whole theater and F again to return. Choose a sheet from A to E to fly to that region. The letters show local weather. Switch off atmospheric effects in Map layers.</p>
      <p>Select a miniature to open a unit record. One miniature represents one side’s stack. Select Stack to see the other units, or pick another weapon in Equipment to study its model.</p>
      <div class="key">{(['axis','cw'] as const).map(s=><span key={s}><b class={'mark '+s}/>{sideName[s]}</span>)}</div>
      <p>Theater markers group nearby stacks. Red and blue show sides. Bright paths show the current order. Dotted trails trace earlier moves. Flight and firing arcs only connect endpoints.</p>
    </Rows>
    <Rows title="Read the replay">
      <p>Replay orders follows one unit. Route shows where it traveled. The unit graph spaces entries evenly, with gold ticks for orders. Pick a point to see the unit at that decision.</p>
      <p>The timeline shows recorded activity. Each bar uses the color of the side with more orders in that interval. Gold marks elapsed time. Select a headline to inspect a decision.</p>
      <p>The board shows the position after each action. A decision can advance the clock. The action log keeps the original issue time.</p>
      <p>TOE means table of organization and equipment. It measures strength in game points. CP shows points spent against the printed allowance. Equipment and supplies also use game quantities.</p>
      <p>Side views filter the display. The viewer contains both sides’ records. Keep it private during play.</p>
    </Rows>
    <Rows title="Keyboard">
      <div class="shortcuts">{controls.map(([name,key])=><div key={key}><span>{name}</span><kbd>{key}</kbd></div>)}</div>
    </Rows>
    <Rows title="Recording">
      <p>{fmt(reel.stages.length)} stages · {fmt(p.last)} decisions</p>
      {reel.hash && <><small>Verified state digest</small><div class="identifier">{reel.hash}</div></>}
    </Rows>
    <Rows title="Sources">
      <p>Recorded game of Richard H. Berg’s The Campaign for North Africa. Miniatures are interpretive scale models. The orders and outcome belong to this simulation.</p>
      <p>Map and order-of-battle data adapted from memoriesadrift/cna, CC0 1.0, with engine corrections. The terrain, symbols and miniature geometry are drawn here.</p>
      <p>Three.js and Preact. Karla, Barlow Condensed, Source Serif 4 and IBM Plex Mono. License notices are embedded in the file.</p>
    </Rows>
  </>
}

const content = {unit:Unit, stack:Hex, time:Time, search:Search, event:Event, journal:Journal, ledger:Ledger, about:Guide}
const labels: Record<Drawer,string> = {
  unit:'Unit record', stack:'Hex detail', event:'Action', journal:'Replay', ledger:'Campaign', time:'Timeline', search:'Search', about:'Field guide',
}
export function Inspector({p}:Props) {
  const which = p.drawer!
  const Content = content[which]
  const drag = useRef(0)
  const expand = () => {p.expanded=!p.expanded;p.repaint()}
  const back = which==='unit' || which==='event'
  const playable=which==='unit' && !p.unit?.masked && p.sequence('track').some(n=>n>0)
  const playing=p.playing && p.unitMode
  const focus = p.focus.hex || which==='event' && !!p.view.order.route.length
  const label = labels[which] + (which==='event' || which==='unit' ? ' · #'+fmt(p.rev) : '')
  return <section id="drawer" class={p.expanded?'expanded':''} aria-label={labels[which]}>
    <div class="rail" onPointerDown={e=>{drag.current=e.clientY;e.currentTarget.setPointerCapture(e.pointerId)}}
      onPointerUp={e=>{
        const d=e.clientY-drag.current
        if(Math.abs(d)<6 || d<-20 && !p.expanded || d>20 && p.expanded) expand()
        else if(d>48 && !p.expanded) p.close()
      }}><i/></div>
    <div class="panel-tools">
      {back && <Tool icon="left" title="Go back" size={17} action={()=>p.back()}/>}
      <small>{label}</small>
      {focus && <Tool icon="target" title="Center selection" size={17} action={()=>p.centerSelection()}/>}
      <Tool className="expand-sheet" icon={p.expanded?'down':'up'} size={17} title={p.expanded?'Collapse':'Expand'} action={expand}/>
      <Tool icon="close" title="Close panel (Esc)" size={17} action={()=>p.close()}/>
    </div>
    <div class="panel-content" key={which==='event' ? p.rev : p.focus.unit ?? p.focus.hex ?? which}>
      <Content p={p}/>
    </div>
    {which==='unit' && (p.focus.hex || playable) && <div class="panel-foot">
      {p.focus.hex && <button onClick={()=>p.selectHex(p.focus.hex!)}><Icon name="layers" size={15}/>Stack</button>}
      {playable && <button class="primary" aria-label={playing ? 'Pause unit replay' : undefined} onClick={()=>p.togglePlay(true)}>
        <Icon name={playing ? 'pause' : 'play'} size={14}/>
        {playing ? 'Pause' : p.orders.length ? 'Replay orders' : 'Replay changes'}
      </button>}
      {!p.unit?.masked && p.track.some(c=>c.from && c.to && c.from!==c.to) &&
        <button title={p.routeMode?'Close-up':'Entire route'} onClick={()=>p.followRoute()}><Icon name="movement" size={15}/>{p.routeMode?'Unit':'Route'}</button>}
    </div>}
  </section>
}
