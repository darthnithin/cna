import { h, render } from 'preact'
import { Archive, type Broadcast, type Recording } from './archive.ts'
import { Field } from './field.ts'
import { Player } from './player.ts'
import { Viewer } from './viewer.tsx'

const root = document.querySelector<HTMLElement>('#viewer')!

function mount(data: Recording, seats?: Broadcast['seats']) {
  const p = new Player(new Archive(data), seats)
  p.refresh = () => {
    const title = p.title + (p.streaming ? ' · Live' : ' · Replay')
    if (document.title !== title) document.title = title
    render(h(Viewer, { p }), root)
  }
  document.querySelector('#boot')!.remove()
  p.refresh()
  p.field = new Field(root, p.view, p.archive.reel.options.scenario, h => p.pick(h), () => p.manual())
  if (p.live && p.rev) p.settle(p.director)
  window.addEventListener('keydown', e => p.key(e))
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && p.playing) { p.stop(); p.repaint() }
  })
  return p
}

function failure(message: string) {
  const box = document.createElement('div')
  box.id = 'boot'
  box.textContent = message
  root.replaceChildren(box)
}

function connect() {
  // EventSource resumes at the last delivered revision. The browser sends
  // no player requests, including when jumping to older positions.
  const feed = new EventSource('events')
  let p: Player | undefined
  const unavailable = (reason: 'failed' | 'lost') => {
    feed.close()
    if (p) p.connectionChanged(reason)
    else failure('Unable to join the match. Check that the host is running and open its current link.')
  }
  feed.onopen = () => p?.connectionChanged('connected')
  feed.onerror = () => {
    if (feed.readyState === EventSource.CLOSED) return unavailable('lost')
    if (p) p.connectionChanged('reconnecting')
    else document.querySelector('#boot span')!.textContent = 'Reconnecting to the match…'
  }
  feed.addEventListener('failed', () => unavailable('failed'))
  for (const type of ['recording', 'update', 'ended']) {
    feed.addEventListener(type, event => {
      try {
        const data = JSON.parse((event as MessageEvent).data)
        if (type === 'recording') {
          const recording = data as Broadcast
          p = mount(recording, recording.seats)
        } else {
          if (type === 'ended') feed.close()
          p!.receive(data, type === 'ended')
        }
      } catch (error) {
        console.error(error)
        unavailable('failed')
      }
    })
  }
}

async function start() {
  const resize = () => {
    const h = window === window.top ? innerHeight : innerWidth < 600 ? 670 : 720
    root.style.height = Math.max(315, h) + 'px'
  }
  resize()
  window.addEventListener('resize', resize)
  const recording = document.querySelector('#recording')!
  recording.remove()
  if (recording.hasAttribute('data-live')) return connect()
  const bytes = Uint8Array.from(atob(recording.textContent!.trim()), c => c.charCodeAt(0))
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  mount(await new Response(stream).json() as Recording)
}
start().catch(error => {
  failure('Unable to open the replay. ' + error.message)
  console.error(error)
})
