import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { Activity, NameCount } from '@/lib/api'
import { groupActivity } from '@/lib/activity'
import { dollars, short } from '@/lib/format'
import { hrefTo } from '@/lib/router'
import { kindColor, kindName } from '@/lib/signals'
import { KindIcon } from '@/components/kind-icon'
import { ROW } from '@/components/panel'
import { cn } from '@/lib/utils'

/** What you wrote stands out; what you got is context. */
export const SENT = '#4d8dff'
export const RECEIVED = 'var(--received)'
export const COST = '#b04dff'

const HEIGHT = 200
const LEFT = 44
const BOTTOM = 24
const TOP = 8
/** Narrower columns than this are hard to tell apart, so they get grouped instead. */
const MIN_SLOT = 7

/** Round steps that end at or above the largest value. */
function ticksFor(max: number, whole: boolean) {
  const top = whole ? Math.max(max, 1) : max || 1
  const rough = top / 3
  const power = 10 ** Math.floor(Math.log10(rough))
  const nice = [1, 2, 5, 10].map((n) => n * power).find((n) => n >= rough)!
  const step = whole ? Math.max(1, nice) : nice
  return Array.from({ length: Math.ceil(top / step - 1e-9) + 1 }, (_, i) => i * step)
}

const Key = ({ color, name }: { color: string; name: string }) => (
  <span className="flex items-center gap-1.5">
    <span aria-hidden className="size-2.5" style={{ background: color }} />
    {name}
  </span>
)

/** `values` in the order of the series, which are stacked from the bottom up. */
export type Column = { label: string; values: number[] }
export type Series = { name: string; legend?: string; color: string }
type ColumnChartProps = {
  /** What is counted, for people who can't see the chart. */
  title: string
  series: Series[]
  /** Groups the data into at most this many columns. */
  group: (most: number) => { unit: string; columns: Column[] }
  /** Dollars instead of whole numbers. */
  money?: boolean
}

export function ColumnChart({ title, series, group, money = false }: ColumnChartProps) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [table, setTable] = useState(false)
  const [active, setActive] = useState<number | null>(null)

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [])

  const full = money ? dollars : (n: number) => n.toLocaleString('en')
  const { unit, columns } = group((width - LEFT) / MIN_SLOT)
  const ticks = ticksFor(Math.max(...columns.map((c) => c.values.reduce((a, b) => a + b, 0))), !money)
  const tick = (n: number) => (money ? `$${n.toLocaleString('en', { maximumSignificantDigits: 2 })}` : short(n))
  // Small amounts of money are long.
  const left = Math.max(LEFT, 14 + 6.5 * Math.max(...ticks.map((t) => tick(t).length)))
  const plot = Math.max(width - left, 0)
  const y = (n: number) => TOP + (HEIGHT - TOP - BOTTOM) * (1 - n / ticks.at(-1)!)
  // A few columns sit together at the start instead of drifting far apart.
  const slot = Math.min(plot / columns.length, 72)
  const bar = Math.min(24, slot - Math.max(2, slot * 0.25))
  const every = Math.ceil(76 / slot)
  // The columns can change while one is pointed at.
  const shown = active === null ? undefined : columns[active]

  const onPointerMove = (e: PointerEvent) => {
    const i = Math.floor((e.clientX - box.current!.getBoundingClientRect().left - left) / slot)
    setActive(i >= 0 && i < columns.length ? i : null)
  }
  const onKeyDown = (e: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
    if (!step) return
    e.preventDefault()
    setActive((i) => Math.min(Math.max((i ?? (step > 0 ? -1 : columns.length)) + step, 0), columns.length - 1))
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="mr-auto">Per {unit}</span>
        {series.length > 1 && series.map((s) => <Key key={s.name} color={s.color} name={s.legend ?? s.name} />)}
        <button type="button" aria-pressed={table} onClick={() => setTable(!table)} className="underline underline-offset-4 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
          {table ? 'Show chart' : 'Show table'}
        </button>
      </div>
      <div ref={box} style={{ height: HEIGHT }}>
        {table ? (
          <ColumnTable title={`${title} per ${unit}`} unit={unit} columns={columns} series={series} format={full} />
        ) : (
          width > 0 && (
            <div
              className="relative outline-none focus-visible:ring-2 focus-visible:ring-ring"
              tabIndex={0}
              role="group"
              aria-label={`${title} per ${unit}, ${columns[0].label} to ${columns.at(-1)!.label}. Use the arrow keys to read it, or show the table.`}
              onPointerMove={onPointerMove}
              onPointerLeave={() => setActive(null)}
              onBlur={() => setActive(null)}
              onKeyDown={onKeyDown}
            >
              <svg width={width} height={HEIGHT} aria-hidden className="block text-[11px]">
                {ticks.map((t) => (
                  <g key={t}>
                    <line x1={left} x2={width} y1={y(t)} y2={y(t)} className="stroke-border" />
                    <text x={left - 10} y={y(t)} dy="0.35em" textAnchor="end" className="fill-muted-foreground tabular-nums">
                      {tick(t)}
                    </text>
                  </g>
                ))}
                {shown && <rect x={left + active! * slot} y={TOP} width={slot} height={HEIGHT - TOP - BOTTOM} fill="#fff" opacity={0.05} />}
                {columns.map((c, i) => {
                  let top = y(0)
                  return (
                    <g key={c.label}>
                      {c.values.map((value, n) => {
                        if (value <= 0) return null
                        // The gap comes off the upper part, and only where there is something to keep apart.
                        const gap = top < y(0) ? 2 : 0
                        const height = Math.max(y(0) - y(value) - gap, 1.5)
                        top -= gap + height
                        return <rect key={series[n].name} x={left + i * slot + (slot - bar) / 2} y={top} width={bar} height={height} fill={series[n].color} />
                      })}
                      {i % every === 0 && left + i * slot + 56 < width && (
                        <text x={left + i * slot + 2} y={HEIGHT - 6} className="fill-muted-foreground">
                          {c.label}
                        </text>
                      )}
                    </g>
                  )
                })}
              </svg>
              <div
                role="status"
                className={cn('pointer-events-none absolute top-1 z-10 w-36 rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-xl', !shown && 'hidden')}
                style={{ left: Math.min(Math.max(left + (active ?? 0) * slot + slot + 6, 0), Math.max(width - 146, 0)) }}
              >
                {shown && (
                  <>
                    <p className="mb-1 text-muted-foreground">{shown.label}</p>
                    {/* The same order as the stack. */}
                    {series.map((s, n) => ({ ...s, value: shown.values[n] })).reverse().map(({ name, color, value }) => (
                      <p key={name} className="flex items-center gap-2">
                        <span aria-hidden className="h-0.5 w-3" style={{ background: color }} />
                        <strong className="font-semibold tabular-nums">{full(value)}</strong>
                        <span className="text-muted-foreground">{name}</span>
                      </p>
                    ))}
                  </>
                )}
              </div>
            </div>
          )
        )}
      </div>
    </div>
  )
}

type ColumnTableProps = { title: string; unit: string; columns: Column[]; series: Series[]; format: (n: number) => string }
const ColumnTable = ({ title, unit, columns, series, format }: ColumnTableProps) => (
  <div className="h-full overflow-y-auto [scrollbar-width:thin]" tabIndex={0} role="region" aria-label={title}>
    <table className="w-full text-sm">
      <thead className="sticky top-0 bg-card text-left text-xs text-muted-foreground">
        <tr>
          <th className="py-1.5 font-medium capitalize">{unit}</th>
          {series.toReversed().map((s) => (
            <th key={s.name} className="py-1.5 pr-2 text-right font-medium capitalize">{s.name}</th>
          ))}
        </tr>
      </thead>
      <tbody className="tabular-nums">
        {columns.toReversed().map((c) => (
          <tr key={c.label} className="border-t border-border">
            <td className="py-1.5">{c.label}</td>
            {c.values.toReversed().map((value, n) => (
              <td key={n} className="py-1.5 pr-2 text-right">{format(value)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
)

const ACTIVITY: Series[] = [
  { name: 'received', legend: 'You received', color: RECEIVED },
  { name: 'sent', legend: 'You sent', color: SENT },
]
export const ActivityChart = ({ months }: { months: Activity[] }) => (
  <ColumnChart
    title="Messages"
    series={ACTIVITY}
    group={(most) => {
      const { unit, buckets } = groupActivity(months, most)
      return { unit, columns: buckets.map((b) => ({ label: b.label, values: [b.received, b.sent] })) }
    }}
  />
)

/** Ranked bars, each a way into the facts it counts. */
export function KindBars({ kinds }: { kinds: NameCount[] }) {
  const most = Math.max(...kinds.map((k) => k.count))
  return (
    <ul className="-mx-2 flex flex-col">
      {kinds.map(({ name, count }) => (
        <li key={name}>
          <a href={hrefTo('signals', { kind: name, all: 1 })} className={cn(ROW, 'grid grid-cols-[8rem_1fr_3rem] items-center gap-2 px-2 py-1.5 text-sm')}>
            <span className="flex min-w-0 items-center gap-2"><KindIcon kind={name} /><span className="truncate">{kindName(name)}</span></span>
            <span className="h-2 " style={{ width: `${(count / most) * 100}%`, minWidth: 2, background: kindColor(name) }} />
            <span className="text-right text-muted-foreground tabular-nums">{short(count)}</span>
          </a>
        </li>
      ))}
    </ul>
  )
}
