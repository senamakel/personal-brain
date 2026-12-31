import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { CircleAlert, RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { Query } from '@/lib/query'
import { kindColor } from '@/lib/signals'
import { cn } from '@/lib/utils'
import { useBrain } from '@/store'

export const CARD = ' border border-white/[0.07] bg-card'
/** Rows and list items you can open */
export const ROW =
  ' transition-colors hover:bg-white/5 focus-visible:bg-white/5 focus-visible:outline-2 focus-visible:outline-ring'
export const LINK = ' underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring'

/** Passes the height that is left on to a `Scroll` inside. Everything between the page and its `Scroll` needs it. */
export const FIT = ' fit:flex fit:min-h-0 fit:flex-col'
/** A table's head, which stays while its rows scroll */
export const HEAD = 'border-b border-white/[0.07] text-xs text-muted-foreground fit:sticky fit:top-0 fit:z-20 fit:bg-card fit:shadow-[0_1px_0_rgb(255_255_255/0.07)]'

/** The part of a page that scrolls while the rest stays. Goes back to its top when `about` changes, because it then shows something else. */
export function Scroll({ about, className, children }: { about?: string; className?: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => void box.current?.scrollTo({ top: 0 }), [about])
  return <div ref={box} className={cn('relative fit:min-h-0 fit:overflow-y-auto [scrollbar-width:thin]', className)}>{children}</div>
}

export function Panel({ title, action, children, className }: { title: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn(CARD, 'flex min-w-0 flex-col gap-2 p-4', className)}>
      <header className="flex min-h-7 items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">{title}</h2>
        {action && <div className="flex items-center gap-2 text-sm text-muted-foreground">{action}</div>}
      </header>
      {children}
    </section>
  )
}

export function PageHeader({ title, children }: { title: string; children: ReactNode }) {
  return (
    <header className="flex flex-col gap-1">
      <h1 className="text-lg font-semibold">{title}</h1>
      <p className="max-w-3xl text-sm text-pretty text-muted-foreground">{children}</p>
    </header>
  )
}

export const Note = ({ children }: { children: ReactNode }) => <p className="text-sm text-pretty text-muted-foreground">{children}</p>

export const Command = ({ children }: { children: string }) => (
  <code className="w-fit max-w-full bg-white/5 px-3 py-2 font-mono text-xs break-words">{children}</code>
)

export function Dot({ kind }: { kind: string }) {
  const color = kindColor(kind)
  return (
    <span
      aria-hidden
      className="inline-block size-2 shrink-0"
      style={{ background: color }}
    />
  )
}

function Failed({ children }: { children: ReactNode }) {
  const retry = useBrain((s) => s.retry)
  return (
    <div role="alert" className="flex flex-col items-start gap-3 border border-destructive/30 p-4 text-sm">
      <p>{children}</p>
      <Button variant="outline" size="sm" onClick={retry}>
        <RotateCw className="text-again" /> Try again
      </Button>
    </div>
  )
}

/** Shows a query's answer, a placeholder until the first one, or what went wrong. If only a refresh failed, both. */
export function Answer<T>({ query, children, className }: { query: Query<T>; children: (data: T) => ReactNode; className?: string }) {
  if (query.data)
    return (
      // A quick answer never dims: the delay outlasts it.
      <div aria-busy={query.stale} className={cn('transition-opacity', query.stale && 'opacity-50 delay-200', className)}>
        {query.error && <Failed>This may be out of date, because the last refresh failed. {query.error}</Failed>}
        {children(query.data)}
      </div>
    )
  if (query.error) return <Failed>This didn't load. {query.error}</Failed>
  return (
    <div role="status" className="flex flex-col gap-2">
      <span className="sr-only">Loading</span>
      {[90, 70, 80, 60].map((width) => (
        <div key={width} className="h-9 bg-white/[0.04] motion-safe:animate-pulse" style={{ width: `${width}%` }} />
      ))}
    </div>
  )
}

/** One of a few choices, or an on/off filter. */
export function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        'inline-flex h-8 shrink-0 items-center gap-2 border border-white/10 px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-white/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring',
        on && 'border-foreground/60 bg-foreground/15 text-foreground hover:bg-foreground/20',
      )}
    >
      {children}
    </button>
  )
}

/** A share of a whole, drawn as a thin bar. */
export function Meter({ value, label, className }: { value: number; label: string; className?: string }) {
  const percent = Math.round(Math.min(Math.max(value, 0), 1) * 100)
  return (
    <div role="meter" aria-label={label} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className={cn('h-1 overflow-hidden bg-foreground/20', className)}>
      <div className="h-full bg-foreground" style={{ width: `${percent}%` }} />
    </div>
  )
}

/** One headline number, inside a <dl>. */
export const Total = ({ name, value, extra, alert, className }: { name: string; value: string; extra?: string; alert?: boolean; className?: string }) => (
  <div className={className}>
    <dt className="text-xs text-muted-foreground">{name}</dt>
    <dd className="mt-0.5 flex items-center gap-2 text-xl font-semibold">
      {alert && <CircleAlert aria-hidden className="size-4 text-destructive" />}
      {value}
      {extra && <span className="text-xs font-normal text-muted-foreground">{extra}</span>}
    </dd>
  </div>
)
