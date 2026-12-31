import { sideName, sides, modes, type Mode } from './archive.ts'
import { layers, lenses, type Layer, type Lens } from './board.ts'
import { Emblem, Icon, Tool } from './icons.tsx'
import type { Props } from './player.ts'
import { fmt, Transport } from './transport.tsx'
import { Inspector } from './inspector.tsx'

function Signal({ p }: Props) {
  const behind = p.last - p.rev
  const retry = p.connection === 'reconnecting'
  const failed = p.connection === 'lost' || p.connection === 'failed'
  const final = !!p.archive.reel.result
  const label = retry ? 'Reconnecting' : failed ? 'Feed lost' : p.live ? 'Live' : p.streaming ? 'Go live' :
    final ? (behind ? 'See result' : 'Final') : 'Stopped'
  const title = retry ? 'Reconnecting to host' : failed ? 'Feed lost. Review the last received position.' :
    p.live ? 'Pause live view' : p.streaming ? 'Go live (End)' :
      final ? (behind ? 'Jump to result (End)' : 'View score') : 'Match stopped before scoring'
  const act = () => {
    if (p.live) p.togglePlay()
    else if (p.streaming || behind) p.goLive()
    else p.open(final ? 'ledger' : 'about')
  }
  const state = failed || retry ? 'lost' : p.live ? 'now' : p.streaming ? 'behind' : 'end'
  return <button class={'signal ' + state} title={title} aria-label={title} onClick={act}>
    {(p.streaming || failed) && <i/>}<span>{label}</span>
    {p.streaming && !retry && !!behind && <b>+{fmt(behind)}</b>}
    {!p.streaming && !failed && <Icon name="arrow" size={14}/>}
  </button>
}

function Header({ p }: Props) {
  const score = p.score?.points
  const scenario = p.archive.reel.options.scenario
  const subtitle = scenario === 'campaign' ? 'Full campaign' : scenario === 'fox' ? 'The Desert Fox' : p.title
  const count = (s: 'cw' | 'axis') => score ? score[s] : p.frame.stats[s].toe
  const value=(s:'cw'|'axis')=>p.side && p.side!==s && !score ? '—' : fmt(count(s))
  return <header>
    <div class="masthead">
      <button class="brand" onClick={() => p.navigate('home')} title="Return to starting area (R)">
        <Emblem/><span>North Africa<small>{p.seats ? subtitle : 'Campaign replay'}</small></span>
      </button>
      {p.seats && <Signal p={p}/>}
    </div>
    <button class="balance" onClick={()=>p.open('ledger')} title={score ? 'Victory points' : 'Active land strength in TOE points'}
      aria-label={'Axis '+value('axis')+' Commonwealth '+value('cw')+(score?' VP':' TOE')}>
      {sides.map(s => <span key={s} class={'force ' + s} title={p.seats?.[s]}><b class={'mark ' + s} />
        <span class="side-label">{sideName[s]}{p.seats && <small>{p.seats[s]}</small>}</span>
        <span class="abbrev">{s==='cw'?'CW':'Axis'}</span>
        <strong>{value(s)}</strong></span>)}
      <small>{score ? 'VP' : 'TOE'}</small>
    </button>
    <nav aria-label="Map tools">
      <Tool icon="search" title="Search units and places (/)" active={p.drawer === 'search'} action={()=>p.open('search')}/>
      <Tool icon="eye" title="Perspective" className="perspective" active={!!p.side || p.menu === 'side'} action={()=>p.popup('side')}>
        <span>{p.side ? sideName[p.side] : 'All sides'}</span><Icon name="down" size={13}/>
      </Tool>
      <Tool icon="layers" title="Map layers (L)" active={p.lensActive || p.menu==='lens'} action={()=>p.popup('lens')}/>
      <Tool icon="more" title="More options" active={p.menu==='more'} action={()=>p.popup('more')}/>
    </nav>
  </header>
}

function Popup({ p }: Props) {
  const menu = p.menu
  if (!menu) return null
  return <section class={'popup ' + menu} aria-label="Options">
    {menu === 'side' && <>
      <small>{p.seats ? 'Spectator perspective' : 'Postgame perspective'}</small>
      {([undefined,...sides] as const).map(s=><button key={s||'all'} onClick={()=>p.selectPerspective(s)}>
        <span>{s ? sideName[s] : 'All sides'}</span>{p.side===s&&<Icon name="check"/>}</button>)}
      <p>Side views hide opposing orders, aircraft and private stocks. {p.seats ?
        'This spectator link receives both sides. Keep it private.' : 'The complete replay stays in this file.'}</p>
    </>}
    {menu === 'lens' && <>
      <small>Show on the map</small>
      <div class="chips">{(Object.keys(lenses) as Lens[]).map(l=><button key={l} aria-pressed={l===p.lens}
        onClick={()=>p.setLens(l)}>{lenses[l]}</button>)}</div>
      <hr/>
      {(Object.keys(layers) as Layer[]).map(k=><button key={k} role="switch" aria-checked={p.layers[k]} onClick={()=>p.toggleLayer(k)}>
        <span>{layers[k]}</span><i class="switch"/></button>)}
      <p>One piece represents a stack. Zoom out for grouped markers. Select a hex to see every counter.</p>
    </>}
    {menu === 'more' && <>
      <button onClick={()=>p.open('ledger')}><Icon name="strength"/>Force balance &amp; score</button>
      <button onClick={()=>p.open('time')}><Icon name="clock"/>Go to turn or action</button>
      <button onClick={()=>p.navigate('theater')}><Icon name="map"/>Whole theater</button>
      <button onClick={()=>p.navigate('home')}><Icon name="turn"/>Opening area</button>
      <button onClick={()=>p.hideControls()}><Icon name="expand"/>Hide controls</button>
      <hr/><button onClick={()=>p.open('about')}><Icon name="info"/>Guide &amp; sources</button>
    </>}
    {menu === 'mode' && <>
      <small>{p.streaming ? 'Replay and stepping' : 'Play through'}</small>
      {p.unit && !p.unit.masked && p.sequence('track').some(n=>n>0) &&
        <button onClick={()=>p.setPlayback('track',p.speed)}>
          <span>{p.trackTitle}</span><small>{fmt(p.sequence('track').length)}</small>{p.unitMode&&<Icon name="check" size={16}/>}
        </button>}
      {(Object.keys(modes) as Mode[]).map(m=><button key={m} onClick={()=>p.setPlayback(m,p.speed)}>
        <span>{modes[m]}</span><small>{fmt(m === 'actions' ? p.last : p.sequence(m).length)}</small>{!p.unitMode&&m===p.mode&&<Icon name="check" size={16}/>}
      </button>)}
      <hr/><button role="switch" aria-checked={p.director} onClick={()=>{ p.director=!p.director; p.repaint() }}>
        <Icon name="film"/><span>Follow action</span><i class="switch"/></button>
      <p>{p.streaming ? 'Pause or step back to review orders. Go live returns to the agents. Playback speed only affects your replay.' :
        'Highlights sample recorded orders across the campaign. Use the arrow keys to step one decision at a time.'}</p>
    </>}
    {menu === 'speed' && [0.5,1,2,4,8].map(n=><button key={n} onClick={()=>p.setPlayback(p.unitMode?'track':p.mode,n)}>
      <span>{n}×</span>{p.speed===n&&<Icon name="check" size={16}/>}</button>)}
  </section>
}

function Controls({p}: Props) {
  return <aside class="map-controls" aria-label="Camera">
    <Tool title="Reset north" className="compass" action={()=>p.navigate('north')}>
      <span id="needle"><b>N</b><svg viewBox="0 0 28 28" width="28" height="28" aria-hidden="true">
        <path fill="#ffd184" d="M14 1l5 14-5-2-5 2z"/><path fill="white" d="m14 27 5-11-5-2-5 2z"/>
      </svg></span>
    </Tool>
    <div class="zoom">
      <Tool title="Zoom in (+)" icon="plus" action={()=>p.navigate('in')}/>
      <Tool title="Zoom out (−)" icon="minus" action={()=>p.navigate('out')}/>
      <Tool title="Tilt map" icon="tilt" action={()=>p.navigate('tilt')}/>
    </div>
    <Tool title="Toggle whole theater (F)" icon="map" action={()=>p.navigate('theater')} className="fit"/>
  </aside>
}

export function Viewer({ p }: Props) {
  return <div class={'stage' + (p.seats ? ' broadcast' : '') + (p.drawer ? ' has-drawer' : '') + (p.clean ? ' clean' : '')}>
    <canvas id="relief" tabIndex={0} aria-label="Interactive 3D map. Drag to pan, scroll to zoom, right drag to orbit. Use slash to search."/>
    <div class="light"/>
    <canvas id="type" aria-hidden="true"/>
    <div class="shading"/>
    <Header p={p}/>
    <Controls p={p}/>
    <Transport p={p}/>
    {!!p.drawer && <Inspector key={p.drawer + (p.focus.unit??'')} p={p}/>}
    <Popup p={p}/>
    <div id="hover-tip" hidden/>
    <span class="flat-warning">2D map · WebGL unavailable</span>
  </div>
}
