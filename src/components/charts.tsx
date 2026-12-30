import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { Activity, NameCount } from '@/lib/api'
import { groupActivity, type Bucket } from '@/lib/activity'
import { short } from '@/lib/format'
import { hrefTo } from '@/lib/router'
import { kindColor, kindName } from '@/lib/signals'
import { ROW } from '@/components/panel'
import { cn } from '@/lib/utils'

/** What you wrote stands out; what you got is context. Message bubbles use the same pair. */
export const SENT = '#4aa3ff'
export const RECEIVED = '#5b7489'

const HEIGHT = 200
const LEFT = 44
const BOTTOM = 24
const TOP = 8
/** Narrower columns than this are hard to tell apart, so months get grouped instead. */
const MIN_SLOT = 7

/** Round steps that end at or above the largest value. */
function ticksFor(max: number) {
  const rough = Math.max(max, 1) / 3
  const power = 10 ** Math.floor(Math.log10(rough))
  const step = Math.max(1, [1, 2, 5, 10].map((n) => n * power).find((n) => n >= rough)!)
  return Array.from({ length: Math.ceil(Math.max(max, 1) / step) + 1 }, (_, i) => i * step)
}

/** A column with only its top corners rounded. */
const column = (x: number, y: number, w: number, h: number, round: boolean) => {
  const r = round ? Math.min(4, w / 2, h) : 0
  return `M${x},${y + h}V${y + r}q0,${-r} ${r},${-r}h${w - 2 * r}q${r},0 ${r},${r}V${y + h}Z`
}

const Key = ({ color, name }: { color: string; name: string }) => (
  <span className="flex items-center gap-1.5">
    <span aria-hidden className="size-2.5 rounded-[3px]" style={{ background: color }} />
    {name}
  </span>
)

export function ActivityChart({ months }: { months: Activity[] }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [table, setTable] = useState(false)
  const [active, setActive] = useState<number | null>(null)

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [])

  const plot = Math.max(width - LEFT, 0)
  const { unit, buckets } = groupActivity(months, plot / MIN_SLOT)
  const ticks = ticksFor(Math.max(...buckets.map((b) => b.sent + b.received)))
  const y = (n: number) => TOP + (HEIGHT - TOP - BOTTOM) * (1 - n / ticks.at(-1)!)
  // A few months sit together at the start instead of drifting far apart.
  const slot = Math.min(plot / buckets.length, 72)
  const bar = Math.min(24, slot - Math.max(2, slot * 0.25))
  const every = Math.ceil(76 / slot)
  const shown = active === null ? null : buckets[active]

  const onPointerMove = (e: PointerEvent) => {
    const i = Math.floor((e.clientX - box.current!.getBoundingClientRect().left - LEFT) / slot)
    setActive(i >= 0 && i < buckets.length ? i : null)
  }
  const onKeyDown = (e: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
    if (!step) return
    e.preventDefault()
    setActive((i) => Math.min(Math.max((i ?? (step > 0 ? -1 : buckets.length)) + step, 0), buckets.length - 1))
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="mr-auto">Per {unit}</span>
        <Key color={SENT} name="You sent" />
        <Key color={RECEIVED} name="You received" />
        <button type="button" aria-pressed={table} onClick={() => setTable(!table)} className="rounded-sm underline underline-offset-4 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
          {table ? 'Show chart' : 'Show table'}
        </button>
      </div>
      <div ref={box} style={{ height: HEIGHT }}>
        {table ? (
          <ActivityTable unit={unit} buckets={buckets} />
        ) : (
          width > 0 && (
            <div
              className="relative rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
              tabIndex={0}
              role="group"
              aria-label={`Messages per ${unit}, ${buckets[0].label} to ${buckets.at(-1)!.label}. Use the arrow keys to read it, or show the table.`}
              onPointerMove={onPointerMove}
              onPointerLeave={() => setActive(null)}
              onBlur={() => setActive(null)}
              onKeyDown={onKeyDown}
            >
              <svg width={width} height={HEIGHT} aria-hidden className="block text-[11px]">
                {ticks.map((t) => (
                  <g key={t}>
                    <line x1={LEFT} x2={width} y1={y(t)} y2={y(t)} stroke="#1a2734" />
                    <text x={LEFT - 10} y={y(t)} dy="0.35em" textAnchor="end" className="fill-muted-foreground tabular-nums">
                      {short(t)}
                    </text>
                  </g>
                ))}
                {active !== null && <rect x={LEFT + active * slot} y={TOP} width={slot} height={HEIGHT - TOP - BOTTOM} fill="#fff" opacity={0.05} rx={4} />}
                {buckets.map((b, i) => {
                  const x = LEFT + i * slot + (slot - bar) / 2
                  const base = y(0)
                  const received = base - y(b.received)
                  // The gap comes off the upper part, and only where there is something to keep apart.
                  const gap = b.received > 0 ? 2 : 0
                  const sent = b.sent > 0 ? Math.max(base - y(b.sent) - gap, 1.5) : 0
                  return (
                    <g key={b.label}>
                      {b.received > 0 && <path d={column(x, base - received, bar, received, !b.sent)} fill={RECEIVED} />}
                      {b.sent > 0 && <path d={column(x, base - received - gap - sent, bar, sent, true)} fill={SENT} />}
                      {i % every === 0 && LEFT + i * slot + 56 < width && (
                        <text x={LEFT + i * slot + 2} y={HEIGHT - 6} className="fill-muted-foreground">
                          {b.label}
                        </text>
                      )}
                    </g>
                  )
                })}
              </svg>
              <div
                role="status"
                className={cn('pointer-events-none absolute top-1 z-10 w-36 rounded-lg border border-white/10 bg-popover px-3 py-2 text-xs shadow-xl', !shown && 'hidden')}
                style={{ left: Math.min(Math.max(LEFT + (active ?? 0) * slot + slot + 6, 0), Math.max(width - 146, 0)) }}
              >
                {shown && (
                  <>
                    <p className="mb-1 text-muted-foreground">{shown.label}</p>
                    {[
                      ['sent', shown.sent, SENT] as const,
                      ['received', shown.received, RECEIVED] as const,
                    ].map(([name, n, color]) => (
                      <p key={name} className="flex items-center gap-2">
                        <span aria-hidden className="h-0.5 w-3 rounded" style={{ background: color }} />
                        <strong className="font-semibold tabular-nums">{n.toLocaleString('en')}</strong>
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

const ActivityTable = ({ unit, buckets }: { unit: string; buckets: Bucket[] }) => (
  <div className="h-full overflow-y-auto [scrollbar-width:thin]" tabIndex={0} role="region" aria-label={`Messages per ${unit}`}>
    <table className="w-full text-sm">
      <thead className="sticky top-0 bg-card text-left text-xs text-muted-foreground">
        <tr>
          <th className="py-1.5 font-medium capitalize">{unit}</th>
          <th className="py-1.5 text-right font-medium">Sent</th>
          <th className="py-1.5 pr-2 text-right font-medium">Received</th>
        </tr>
      </thead>
      <tbody className="tabular-nums">
        {buckets.toReversed().map((b) => (
          <tr key={b.label} className="border-t border-white/5">
            <td className="py-1.5">{b.label}</td>
            <td className="py-1.5 text-right">{b.sent.toLocaleString('en')}</td>
            <td className="py-1.5 pr-2 text-right">{b.received.toLocaleString('en')}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
)

/** Ranked bars, each a way into the facts it counts. */
export function KindBars({ kinds }: { kinds: NameCount[] }) {
  const most = Math.max(...kinds.map((k) => k.count))
  return (
    <ul className="-mx-2 flex flex-col">
      {kinds.map(({ name, count }) => (
        <li key={name}>
          <a href={hrefTo('signals', { kind: name, all: 1 })} className={cn(ROW, 'grid grid-cols-[6.5rem_1fr_3rem] items-center gap-2 rounded-lg px-2 py-1.5 text-sm')}>
            <span className="truncate">{kindName(name)}</span>
            <span className="h-2 rounded-r-[4px]" style={{ width: `${(count / most) * 100}%`, minWidth: 2, background: kindColor(name) }} />
            <span className="text-right text-muted-foreground tabular-nums">{short(count)}</span>
          </a>
        </li>
      ))}
    </ul>
  )
}
