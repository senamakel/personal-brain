import { cn } from '@/lib/utils'
import { dateOf, daysAgo, isoOf, toDate } from '@/lib/format'

/** The date something was said and how long ago that is. Hovering shows the time. */
export function When({ at, stale, stacked }: { at: string | null; stale?: boolean; /** On two lines, for a narrow column */ stacked?: boolean }) {
  const iso = at && isoOf(at)
  if (!iso) return <span>No date</span>
  return (
    <time dateTime={iso} title={toDate(at).toLocaleString('en', { dateStyle: 'full', timeStyle: 'short' })}>
      {stacked ? <span className="block text-foreground">{daysAgo(at)}</span> : `${daysAgo(at)}, `}
      {dateOf(at)}
      {stale && <span className={cn('text-again', stacked && 'block')}> May have passed</span>}
    </time>
  )
}
