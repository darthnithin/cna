import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { bound, category, commodities, modes, nextIndex, sideName, signed, stockName, titleAction } from './archive.ts'
import { locationName } from './board.ts'
import { Icon, Tool } from './icons.tsx'
import type { Player, Props } from './player.ts'
import type { ReelAction } from './reel.ts'
import { weatherNames as weather } from './weather.ts'
export const fmt = (n: number) => n.toLocaleString('en-US')
export const stamp = (m: { turn: number, stage: number }) => 'T' + String(m.turn).padStart(2, '0') + '.' + m.stage
export const resultName = (p: Player) => !p.score ? '' : p.score.winner === 'draw' ? 'Draw' : sideName[p.score.winner] + ' victory'
export function orderText(p: Player, event?: ReelAction) {
  if (!event) return ''
  const { unit, from, target, to } = event
  const name = event.airframe?.designation ?? (unit && p.archive.names.get(unit))
  const hexes = [from, to ?? target].filter((x, i, arr): x is string => !!x && arr.indexOf(x) === i)
  const places = hexes.map(locationName)
  // A city can span several hexes. Keep the endpoints distinguishable.
  const route = places.length === 2 && places[0] === places[1] ? places[0] + ' · ' + hexes.join(' → ') : places.join(' → ')
  return [name, route].filter(Boolean).join(' · ')
}
function Impact({p}:Props){
  const {event:a,before,frame}=p
  if(!a || p.score)return null
  const then=a.unit && before.units.find(u=>u.id===a.unit && !u.masked)
  const now=a.unit && frame.units.find(u=>u.id===a.unit && !u.masked)
  const effects=[]
  if(then && now){
    for(const k of commodities) {
      const amount=now.stock[k]+now.cargo[k]-then.stock[k]-then.cargo[k]
      if(!amount)continue
      const label=stockName[k]+' '+signed(amount)
      effects.push(<span key={k} title={label} aria-label={label}><Icon name={k} size={14}/>{signed(amount)}</span>)
    }
  }
  if(category(a)==='combat'){
    for(const s of ['axis','cw'] as const){
      if(p.side && s!==p.side)continue
      const reduction=frame.stats[s].reduced-before.stats[s].reduced
      if(reduction>0)effects.push(<span key={s} title={sideName[s]+' · Gross reduction'}>
        <b class={'mark '+s}/>{signed(-reduction)} TOE</span>)
    }
    if(!effects.length && a.dice.length)effects.push(<span>{a.dice.length} {a.dice.length===1?'roll':'rolls'}</span>)
  }
  if(!effects.length)return null
  return <div class="impact">{effects}</div>
}
function Headline({ p }: Props) {
  const { frame, score, archive, rev, event } = p
  const local = p.focus.hex ?? p.view.order.route.at(-1)
  const area = local?.[0] as keyof FrameWeather
  const sheets = Object.entries(frame.weather)
  const storm = sheets.find(([, state]) => state !== 'normal')?.[1]
  const state = frame.weather[area] ?? storm ?? 'normal'
  type FrameWeather = typeof frame.weather
  const info = sheets.map(([sheet, w]) => sheet + ' ' + weather[w]).join(' · ')
  const title = score ? resultName(p) : !rev ? 'Opening positions' : event ? titleAction(event) : 'Opposing decision'
  const detail = score?.points ? fmt(score.points.axis) + ' – ' + fmt(score.points.cw) + ' VP' :
    event ? orderText(p, event) || (event.name==='pass' ? sideName[event.actor]+' · Pass' : '') :
      !rev && p.archive.reel.options.scenario !== 'campaign' ? p.title : ''
  return <div class="headline">
    <div class="dateline">
      <button onClick={() => p.open('time')} title="Jump to turn, stage or action (T)">
        <strong>{archive.date(frame)}</strong><i />Turn {frame.turn}<span class="dot">·</span>Stage {frame.stage}<Icon name="down" size={13} />
      </button>
      <span class="weather" title={info}><Icon name={state} size={15}/>{weather[state]}{storm && !local ? ' · ' +
        sheets.filter(([, w]) => w === state).map(([id]) => id).join(' ') : ''}</span>
      {p.live && p.connection==='connected' && frame.actor &&
        <span class={'to-act ' + frame.actor}>{sideName[frame.actor]} to act</span>}
    </div>
    <button class="headline-title" onClick={() => p.open(score ? 'ledger' : 'event')} title={score ? 'Final result' : 'Inspect this position'}>
      {!!rev && event && !score && <span class={'mark ' + event.actor} />}
      <span>{title}</span><Icon name="arrow" size={19}/>
    </button>
    {(detail||event) && <div class="order-line">
      {detail && <div class="event-detail">{detail}</div>}
      <Impact p={p}/>
    </div>}
  </div>
}
function Scrubber({ p }: Props) {
  const ref = useRef<HTMLCanvasElement>(null)
  const dragging = useRef(false)
  const [hint,setHint] = useState<number | null>(null)
  const { archive, last, rev, side } = p
  const timeline = useMemo(() => archive.sequence('orders',side), [archive,side,last])
  const scale = Math.max(last, 1)
  const scrub = (x: number, width: number) => Math.round(bound(x / width, 0, 1) * last)
  const caption = (n: number) => archive.date(archive.clock(n)) + ' · ' + stamp(archive.clock(n)) + ' · #' + fmt(n)
  useEffect(() => {
    const canvas = ref.current!
    function paint() {
      const width = canvas.clientWidth, height = canvas.clientHeight
      if (!width || !height) return
      const dpi = Math.min(2, devicePixelRatio)
      canvas.width = width * dpi
      canvas.height = height * dpi
      const c = canvas.getContext('2d')!
      c.setTransform(dpi, 0, 0, dpi, 0, 0)
      const bins = Math.max(1, Math.floor(width / 4))
      const axis = new Uint16Array(bins), cw = new Uint16Array(bins)
      let max = 1
      for (const t of timeline) {
        const at = Math.min(bins - 1, Math.floor(t * bins / scale))
        if (archive.reel.actions[t-1].actor === 'axis') axis[at]++
        else cw[at]++
        max = Math.max(max,axis[at] + cw[at])
      }
      const y = height - 17
      for (let k=0;k<bins;k++) {
        const active = k / bins < rev / scale, x = k * width / bins
        const depth = (axis[k] + cw[k]) / max
        const h = depth ? 5 + Math.sqrt(depth) * (height - 27) : k % 5 === 0 ? 5 : 3
        c.fillStyle = active ? '#f7cf80' : depth ? axis[k] > cw[k] ? '#ca8068' : cw[k] > axis[k] ? '#6c9fc3' : '#d7d0b9' : '#657478'
        c.fillRect(Math.round(x), y - h, 2.2, h)
      }
      const labels = archive.turns.length > 1 ? archive.turns : archive.reel.stages.map(s => s.revision)
      const gap = Math.min(140, Math.max(60, width * .116))
      c.font = '500 9px "IBM Plex Mono",monospace'
      c.fillStyle = '#b5c2c4'
      let lastX = -200
      for (const n of labels) {
        const x = n * width / scale, t = archive.clock(n)
        if (x-lastX<gap || x>width-53) continue
        if (archive.turns.length > 20 && n && !archive.date(t).includes(' I ')) continue
        lastX = x
        const label = archive.turns.length > 1 ? archive.date(t).replace(/ [IV]+ /, ' ’').replace('’19', '’') : 'STAGE ' + t.stage
        c.fillText(label.toUpperCase(), x, height - 2)
      }
      if (width-lastX>gap && last) {
        c.textAlign = 'right'
        c.fillText(archive.reel.result ? 'END' : '#' + fmt(last), width, height - 2)
      }
      const cursor = rev * width / scale
      c.fillStyle = '#ffd17b'
      c.fillRect(bound(cursor - 1, 0, width - 2), 4, 2, y)
    }
    const observer = new ResizeObserver(paint)
    observer.observe(canvas)
    paint()
    return () => observer.disconnect()
  },[timeline,rev,archive,scale,last])
  return <div class="scrubber">
    <canvas ref={ref} aria-hidden="true" />
    <i class="time-visor" style={{left:100 * rev / scale + '%'}}/>
    {hint !== null && <strong class="time-hint" style={{left:'clamp(108px,' + (100 * hint/scale) + '%,100% - 108px)'}}>{caption(hint)}</strong>}
    <input type="range" min={0} max={last} value={rev} step={1} aria-label="Campaign timeline" aria-valuetext={caption(rev)}
      disabled={!last} onInput={e=>p.seek(+e.currentTarget.value,{quiet:dragging.current,direct:p.director})}
      onPointerDown={e=>{dragging.current=true;e.currentTarget.setPointerCapture(e.pointerId);if(p.running){p.stop();p.repaint()}}}
      onPointerMove={e => {const r=e.currentTarget.getBoundingClientRect();setHint(scrub(e.clientX-r.left,r.width))}}
      onPointerLeave={()=>setHint(null)}
      onLostPointerCapture={()=>{dragging.current=false; setHint(null);p.settle(p.director)}} />
  </div>
}
export function Transport({ p }: Props) {
  const mode=p.unitMode?p.trackTitle:modes[p.mode]
  const track=p.unitMode?p.sequence('track'):null
  return <>
    <div class="caption-row">
      <Headline p={p}/>
      <div class="inset">
        <canvas id="locator" aria-label="Pan across North Africa" />
        <button title="Show whole theater (F)" aria-label="Show whole theater" onClick={() => p.navigate('theater')}>
          <Icon name="expand" size={15}/>
        </button>
      </div>
    </div>
    <footer>
      <div class="deck">
        <Tool icon="prev" title={'Previous · ' + mode} disabled={track?nextIndex(track,p.rev,-1)===undefined:!p.rev} action={() => p.step(-1)} size={19}/>
        <Tool className="play" icon={p.running ? 'pause' : 'play'} title={p.running ? 'Pause' :
          p.streaming && p.rev===p.last ? 'Resume live view' : 'Play replay'} size={22}
          action={() => p.togglePlay()} disabled={!p.last && !p.streaming} />
        <Tool icon="next" title={'Next · ' + mode} disabled={track?nextIndex(track,p.rev,1)===undefined:p.rev===p.last} action={() => p.step(1)} size={19}/>
      </div>
      <Scrubber p={p}/>
      <div class="playback">
        <div>
          <Tool title="Playback mode" active={p.menu==='mode' || p.unitMode} className="mode" action={()=>p.popup('mode')}>
            {mode}<Icon name="down" size={13}/>
          </Tool>
          <button class="counter" title="Go to action (T)" onClick={() => p.open('time')}>#{fmt(p.rev)} {!p.live && <span>/ {fmt(p.last)}</span>}</button>
        </div>
        {p.live ? <Tool title="Follow action with camera" active={p.director} className="speed" icon="film"
          action={()=>{p.director=!p.director;p.repaint();if(p.director)p.settle(true)}}/> :
          <Tool title="Playback speed" active={p.menu==='speed'} className="speed" action={()=>p.popup('speed')}>{p.speed}×</Tool>}
        <Tool icon="log" title="Action log (J)" active={p.drawer==='journal'} size={21} action={()=>p.open('journal')}/>
      </div>
    </footer>
  </>
}
