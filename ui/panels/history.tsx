import { useMemo, useState } from 'preact/hooks'
import { bound, commodities, floorIndex, stockName, type Change } from '../archive.ts'
import type { Props } from '../player.ts'
import { fmt, stamp } from '../transport.tsx'

type Reading = NonNullable<Change['levels']>
const scales: { label: string; value: (r: Reading) => number }[] = [
  { label: 'Strength (TOE)', value: r => r.toe },
  ...commodities.map(k => ({ label: stockName[k], value: (r: Reading) => r.stock[k] })),
  ...commodities.map(k => ({ label: 'Cargo · ' + stockName[k], value: (r: Reading) => r.cargo[k] })),
]

/** Samples are the recorded entries, evenly spaced by index. This also
 * makes a cluster of supply transfers in one stage individually seekable. */
export function UnitHistory({ p }: Props) {
  const { track, rev, archive } = p
  const [selected, select] = useState(0)
  const [hover, preview] = useState<number>()
  const { entries, series } = useMemo(() => {
    const entries = track.filter(c => c.levels)
    const series = scales
      .map(({ label, value }) => {
        const values = entries.map(c => value(c.levels!))
        return { label, values, peak: Math.max(0, ...values) }
      })
      .filter(s => s.values.some(n => n !== s.values[0]))
    return { entries, series }
  }, [track, track.length])
  if (entries.length < 2 || !series.length) return null
  const chosen = series[selected] ?? series[0]
  const end = entries.length - 1
  const index = Math.max(
    0,
    floorIndex(entries, rev, c => c.revision)
  )
  const pointer = bound(hover ?? index, 0, end)
  const entry = entries[pointer],
    amount = chosen.values[pointer]
  const describe = (i: number) =>
    'Entry ' +
    (i + 1) +
    ' of ' +
    entries.length +
    ', ' +
    stamp(archive.clock(entries[i].revision)) +
    ', action ' +
    entries[i].revision +
    ', ' +
    chosen.label +
    ' ' +
    fmt(chosen.values[i])
  const x = (i: number) => Math.round((1000 * i) / end) / 10
  const y = (i: number) => Math.round(10 * (39 - (34 * chosen.values[i]) / chosen.peak)) / 10
  const d = chosen.values.map((_, i) => (i === 0 ? 'M0 ' + y(0) : 'H' + x(i) + 'V' + y(i))).join('')
  return (
    <div class="unit-trend">
      <div class="trend-head">
        <select aria-label="Counter history metric" value={selected} onChange={e => select(+e.currentTarget.value)}>
          {series.map((s, i) => (
            <option key={s.label} value={i}>
              {s.label}
            </option>
          ))}
        </select>
        <span>
          #{fmt(entry.revision)}
          <strong>{fmt(amount)}</strong>
        </span>
      </div>
      <div class="trend-plot" title={describe(pointer)}>
        <svg viewBox="0 0 100 49" preserveAspectRatio="none" aria-hidden="true">
          <path d={d + 'V42H0Z'} fill="currentColor" opacity=".13" />
          <path d={d} stroke="currentColor" fill="none" stroke-width="1.65" vector-effect="non-scaling-stroke" />
          <path
            d={entries.map((c, i) => (c.order ? 'M' + x(i) + ' 45v4' : '')).join('')}
            fill="none"
            stroke="#f8db9a"
            stroke-width="1.6"
            vector-effect="non-scaling-stroke"
          />
        </svg>
        <b style={{ left: x(pointer) + '%', '--tip': y(pointer) + 'px' }} />
        <input
          type="range"
          min="0"
          max={end}
          step="1"
          value={index}
          aria-label="Seek counter history"
          aria-valuetext={describe(index)}
          onInput={e => p.seek(entries[+e.currentTarget.value].revision, { direct: true })}
          onPointerMove={e => {
            const r = e.currentTarget.getBoundingClientRect()
            preview(Math.round(bound((e.clientX - r.left - 7) / (r.width - 14), 0, 1) * end))
          }}
          onPointerLeave={() => preview(undefined)}
          onPointerUp={() => preview(undefined)}
        />
      </div>
      <div class="trend-caption">
        <span>{stamp(archive.clock(entries[0].revision))}</span>
        <span>
          Entry {fmt(pointer + 1)} / {fmt(entries.length)}
        </span>
        <span>{stamp(archive.clock(entries[end].revision))}</span>
      </div>
    </div>
  )
}
