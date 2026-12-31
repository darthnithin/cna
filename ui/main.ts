import { h, render } from 'preact'
import { Archive, type Recording } from './archive.ts'
import { Field } from './field.ts'
import { Player } from './player.ts'
import { Viewer } from './viewer.tsx'

async function start() {
  const root = document.querySelector<HTMLElement>('#viewer')!
  const resize = () => {
    const h = window === window.top ? innerHeight : innerWidth < 600 ? 670 : 720
    root.style.height = Math.max(315, h) + 'px'
  }
  resize()
  window.addEventListener('resize', resize)
  const recording = document.querySelector('#recording')!
  const bytes = Uint8Array.from(atob(recording.textContent!.trim()), c => c.charCodeAt(0))
  recording.remove()
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  const archive = new Archive(await new Response(stream).json() as Recording)
  document.title = archive.reel.title + ' · Replay'
  const p = new Player(archive)
  p.refresh = () => render(h(Viewer, { p }), root)
  const boot = document.querySelector('#boot')!
  boot.remove()
  p.refresh()
  p.field = new Field(root, p.view, archive.reel.options.scenario, h => p.pick(h), () => p.manual())
  window.addEventListener('keydown', e => p.key(e))
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && p.playing) { p.stop(); p.repaint() }
  })
}
start().catch(error => {
  const message = document.createElement('div')
  message.id = 'boot'
  message.textContent = 'Unable to open the replay. ' + error.message
  document.querySelector('#viewer')!.replaceChildren(message)
  console.error(error)
})
