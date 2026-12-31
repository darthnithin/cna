import type { ComponentChildren } from 'preact'

const glyphs = {
  search: 'M20.8 20.8 16 16 M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0',
  layers: 'm2 7.25 10-5 10 5-10 5z M2 12l10 5 10-5 M2 16.75l10 5 10-5',
  eye: 'M1.5 12Q12-3.75 22.5 12Q12 27.75 1.5 12z M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0',
  more: 'M5 12h.01 M12 12h.01 M19 12h.01',
  close: 'm5 5 14 14M5 19 19 5',
  expand: 'M3 9V3h6 M15 3h6v6 M21 15v6h-6 M9 21H3v-6',
  check: 'm4 12 5.5 5.5L20 6',
  next: 'M18 4v16 M5 4l11 8-11 8z',
  prev: 'M6 4v16 M19 4 8 12l11 8z',
  down: 'm6 9 6 6 6-6',
  up: 'm6 15 6-6 6 6',
  right: 'm9 5 7 7-7 7',
  left: 'm15 5-7 7 7 7',
  forward: 'M3 12h17m-7-7 7 7-7 7',
  arrow: 'M5 19 19 5M6 5h13v13',
  plus: 'M5 12h14M12 5v14',
  minus: 'M5 12h14',
  turn: 'M4 9A8.6 8.6 0 1 1 5 17M4 3v6h6',
  target: 'M12 1v5m0 12v5M1 12h5m12 0h5 M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0 M14 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
  tilt: 'M2 16 7 7h10l5 9zm5 4h10M12 4V2',
  map: 'm2 6 6.6-3 6.8 3 6.6-3v15l-6.6 3-6.8-3L2 21zm6.6-3v15m6.8 3V6',
  log: 'M8 5h13M8 12h13M8 19h13M3 5h.6M3 12h.6M3 19h.6',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M11 11h1v6m-1 0h2M12 7v.4',
  film: 'M3 6h11a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1ZM15 10l7-4v12l-7-4z',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M12 6v6l4 2',
  normal: 'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4',
  hot: 'M3 17h18M6 14a6 6 0 1 1 12 0M12 1v3M2 6l3 2m17-2-3 2M6 21h12',
  sand: 'M2 7h12a2.5 2.5 0 1 0-2.5-2.5M2 12h17a2.5 2.5 0 1 1-2.5 2.5M2 17h8a2.5 2.5 0 1 1-2.5 2.5',
  rain: 'M5 15a4 4 0 0 1 .3-8 6 6 0 0 1 11.5 0A4 4 0 1 1 18 15M8 14l-2 6m7-7-3 9m7-8-2 6',
  combat: 'm3 3 4 1 12 12-3 3L4 7zm10 16 6-6m-2 4 5 5M15 8l5-5 1 4-4 4M3 22l5-5m-3-4 6 6',
  movement: 'M2 19h6a4 4 0 0 0 4-4V9a4 4 0 0 1 4-4h5m-4-4 4 4-4 4M4 16l3 3-3 3',
  air: 'M12 2c-1 0-1.5 1-1.5 2L10 9l-8 5v2l8-2-.2 5L7 21v1l5-1 5 1v-1l-2.8-2-.2-5 8 2v-2l-8-5-.5-5c0-1-.5-2-1.5-2z',
  supply: 'm3 7 9-4 9 4v10l-9 4-9-4zm0 0 9 4 9-4m-9 4v10M7.5 5l9 4v5',
  fleet: 'M12 2v3M5 13V6h14v7M2 13l10-4 10 4-3 6M2 13l3 6m7-10v9M2 21q3-3 6 0t6 0 6 0',
  command: 'M5 22V3c4-4 10 5 15 1v10c-6 4-11-5-15-1',
  routine: 'M7 5h10M7 12h10M7 19h10',
  arrowdown: 'M12 3v18m-6-6 6 6 6-6',
  fuel: 'M4 21V4h10v17M2 21h14M4 11h10m0 3h2a2 2 0 0 1 2 2v1a2 2 0 0 0 4 0V9l-4-4m1 2v4h3',
  ammo: 'M6 20V8l2-5 2 5v12zm8 0V8l2-5 2 5v12zM6 10h4m4 0h4M6 17h4m4 0h4',
  water: 'M12 2c-1 3-7 8-7 13a7 7 0 0 0 14 0c0-5-6-10-7-13Zm-3 13q0 3 3 3',
  stores: 'M3 8h18v13H3zM2 3h20v5H2zm7 9h6',
  strength: 'M4 20V9h4v11zm6 0V4h4v16zm6 0v-7h4v7z',
  army: 'M3 5h18v14H3zm0 0 18 14M3 19 21 5',
  armor: 'M3 5h18v14H3zm4 7a5 3 0 1 0 10 0 5 3 0 1 0-10 0',
  gun: 'M3 5h18v14H3zm7 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  truck: 'M2 6h12v11H2zM14 9h5l3 4v4h-8zM8 18a2 2 0 1 1-4 0 2 2 0 0 1 4 0m12 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
}
export type Symbol = keyof typeof glyphs | 'play' | 'pause'
export function Icon({ name, size = 18 }: { name: Symbol, size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" stroke="currentColor"
    stroke-width={name === 'more' ? 3.7 : 1.8} stroke-linecap="round" stroke-linejoin="round">
    {name === 'play' || name === 'pause' ? <path fill="currentColor" stroke-width="1.2"
      d={name === 'play' ? 'M6.9 3.7q0-1.2 1.2-.6L21 11.2q1.1.8 0 1.6L8.1 20.9q-1.2.6-1.2-.6z' : 'M5 4h4v16H5zm10 0h4v16h-4z'} />
      : <path d={glyphs[name]} />}
  </svg>
}
export function Tool({ icon, title, active, action, children, size, className = '', disabled = false }: {
  icon?: Symbol, title: string, active?: boolean, action: () => void, children?: ComponentChildren,
  size?: number, className?: string, disabled?: boolean
}) {
  return <button type="button" title={title} aria-label={title} class={'tool ' + className} disabled={disabled}
    aria-pressed={active} onClick={action}>{icon && <Icon name={icon} size={size} />}{children}</button>
}
export function Emblem() {
  return <svg class="emblem" width="42" height="42" viewBox="0 0 48 48" fill="none" aria-hidden="true">
    <path d="M4.5 26a19.5 19.5 0 1 1 39 0M4.5 26C15 35 25 13 44 26M7 31c10 8 21-11 34 0M11 36c10 5 16-7 26 0M17 40c6 2 10-2 14-1" stroke="currentColor" stroke-width="2.35" stroke-linecap="round"/>
    <path d="m11.5 23.5 6.8-3.1L22 9l3.4 8.3 10-1.4-6.6 3.1-10.5 4.2z" fill="currentColor" />
  </svg>
}
