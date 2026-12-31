import type { Person } from '@/lib/api'

export { sourceName } from '@/components/source-icon'

export const jobOf = (p: Pick<Person, 'role' | 'company'>) => [p.role, p.company].filter(Boolean).join(', ')

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })
/** 1,284 in full, 12,900 as 12.9K. */
export const short = (n: number) => (Math.abs(n) < 10_000 ? n.toLocaleString('en') : compact.format(n))

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`

/** One call can cost a small part of a cent, so small amounts keep two digits that mean something. */
export const dollars = (n: number) =>
  `$${n.toLocaleString('en', n > 0 && n < 0.01 ? { maximumSignificantDigits: 2 } : { minimumFractionDigits: n > 0 && n < 1 ? 4 : 2, maximumFractionDigits: n < 1 ? 4 : 2 })}`

export const duration = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 60_000)} min`)

/** SQLite writes UTC as "2026-12-30 10:00:00", which browsers would read as local time. */
export const toDate = (at: string) => new Date(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(at) ? `${at.replace(' ', 'T')}Z` : at)

const isDate = (at: string) => !Number.isNaN(toDate(at).getTime())
/** Shown for text that is no date. Anything can be written through the API. */
export const NO_DATE = 'no date'
/** For a <time>. Undefined if it is no date, which toISOString() would throw on. */
export const isoOf = (at: string) => (isDate(at) ? toDate(at).toISOString() : undefined)

const isDay = (at: string) => /^\d{4}-\d\d-\d\d$/.test(at)

/** "1 May 2026", or "1 May" this year. A day without a time is that day everywhere. */
export function dayName(at: string) {
  if (!isDate(at)) return NO_DATE
  const onlyDay = isDay(at)
  const date = toDate(at)
  const year = onlyDay ? date.getUTCFullYear() : date.getFullYear()
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(year !== new Date().getFullYear() && { year: 'numeric' }), ...(onlyDay && { timeZone: 'UTC' }) })
}
export const timeOf = (at: string) => !isDate(at) ? NO_DATE : toDate(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
export const dateOf = (at: string) => !isDate(at) ? NO_DATE : toDate(at).toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric' })

/** "May 2026" */
export const monthOf = (at: string) => !isDate(at) ? NO_DATE : toDate(at).toLocaleDateString('en', { month: 'short', year: 'numeric' })

/** How many midnights ago it was. Yesterday evening is one, although it is only some hours. A day without a time is that day everywhere. */
function midnightsSince(at: string) {
  const [then, now] = [toDate(at), new Date()]
  const day = isDay(at) ? then.getTime() : Date.UTC(then.getFullYear(), then.getMonth(), then.getDate())
  return Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - day) / 86_400_000)
}

/** Counts days for longer than ago() does, because for a need the difference between 20 and 50 days matters. */
export function daysAgo(at: string) {
  const days = midnightsSince(at)
  return days >= 1 && days < 100 ? (days === 1 ? 'yesterday' : `${days} days ago`) : days === 0 ? 'today' : ago(at)
}

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })
const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 31_557_600],
  ['month', 2_629_800],
  ['week', 604_800],
  ['day', 86_400],
  ['hour', 3600],
  ['minute', 60],
]
export function ago(at: string) {
  const seconds = (toDate(at).getTime() - Date.now()) / 1000
  if (Number.isNaN(seconds)) return NO_DATE
  const [unit, size] = UNITS.find(([, s]) => Math.abs(seconds) >= s) ?? ['second', 0]
  if (!size) return 'just now'
  return relative.format(unit === 'day' ? -midnightsSince(at) : Math.trunc(seconds / size), unit)
}
