import type { ReactNode } from 'react'
import { RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { Query } from '@/lib/query'
import { kindColor } from '@/lib/signals'
import { cn } from '@/lib/utils'
import { useBrain } from '@/store'

export const CARD = 'rounded-2xl border border-white/[0.07] bg-card'
/** Rows and list items you can open */
export const ROW =
  'rounded-xl transition-colors hover:bg-white/5 focus-visible:bg-white/5 focus-visible:outline-2 focus-visible:outline-ring'
export const LINK = 'rounded-sm underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring'

export function Panel({ title, action, children, className }: { title: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn(CARD, 'flex min-w-0 flex-col gap-3 p-4 md:p-5', className)}>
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
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      <p className="max-w-3xl text-sm text-pretty text-muted-foreground">{children}</p>
    </header>
  )
}

export const Note = ({ children }: { children: ReactNode }) => <p className="text-sm text-pretty text-muted-foreground">{children}</p>

export const Command = ({ children }: { children: string }) => (
  <code className="w-fit max-w-full rounded-lg bg-white/5 px-3 py-2 font-mono text-xs break-words">{children}</code>
)

export function Dot({ kind }: { kind: string }) {
  const color = kindColor(kind)
  return (
    <span
      aria-hidden
      className="inline-block size-2 shrink-0 rounded-full"
      style={{ background: color, boxShadow: `0 0 10px 1px ${color}66` }}
    />
  )
}

/** Shows a query's answer, a placeholder until the first one, or what went wrong. */
export function Answer<T>({ query, children, className }: { query: Query<T>; children: (data: T) => ReactNode; className?: string }) {
  const retry = useBrain((s) => s.retry)
  if (query.data)
    return (
      // A quick answer never dims: the delay outlasts it.
      <div aria-busy={query.stale} className={cn('transition-opacity', query.stale && 'opacity-50 delay-200', className)}>
        {children(query.data)}
      </div>
    )
  if (query.error)
    return (
      <div role="alert" className="flex flex-col items-start gap-3 rounded-xl border border-destructive/30 p-4 text-sm">
        <p>This didn't load. {query.error}</p>
        <Button variant="outline" size="sm" onClick={retry}>
          <RotateCw /> Try again
        </Button>
      </div>
    )
  return (
    <div role="status" className="flex flex-col gap-2">
      <span className="sr-only">Loading</span>
      {[90, 70, 80, 60].map((width) => (
        <div key={width} className="h-9 rounded-lg bg-white/[0.04] motion-safe:animate-pulse" style={{ width: `${width}%` }} />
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
        'inline-flex h-8 shrink-0 items-center gap-2 rounded-full border border-white/10 px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-white/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring',
        on && 'border-[#4aa3ff]/60 bg-[#4aa3ff]/15 text-foreground hover:bg-[#4aa3ff]/20',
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
    <div role="meter" aria-label={label} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className={cn('h-1.5 overflow-hidden rounded-full bg-[#4aa3ff]/20', className)}>
      <div className="h-full rounded-full bg-[#4aa3ff]" style={{ width: `${percent}%` }} />
    </div>
  )
}
