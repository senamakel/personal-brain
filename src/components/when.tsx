import { dateOf, daysAgo, toDate } from '@/lib/format'

/** The date something was said and how long ago that is. Hovering shows the time. */
export function When({ at, stale }: { at: string | null; stale?: boolean }) {
  if (!at) return <span>No date</span>
  return (
    <time dateTime={toDate(at).toISOString()} title={toDate(at).toLocaleString('en', { dateStyle: 'full', timeStyle: 'short' })}>
      {dateOf(at)}, {daysAgo(at)}
      {stale && <span className="text-again"> (may have passed)</span>}
    </time>
  )
}
