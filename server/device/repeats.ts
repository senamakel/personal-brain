/** What a calendar says about a repeating event, read from Apple's compact form of an iCalendar rule. */
export type Rule = { unit: Unit; every: number; until?: number; count?: number; specifier?: string | null }
export type Unit = 'daily' | 'weekly' | 'monthly' | 'yearly'

const DAY_MS = 86_400_000
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
/** Longer than any calendar app goes back or ahead, so that a broken rule can't keep us busy. */
const MAX_DAYS = 80 * 366

const formats = new Map<string, Intl.DateTimeFormat>()
/** The clock on the wall in a time zone, written as if it were UTC. */
export function wallClock(at: number, zone: string) {
  let format = formats.get(zone)
  if (!format) {
    try {
      format = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
    } catch {
      return at // A zone nobody knows: Exchange has some of its own.
    }
    formats.set(zone, format)
  }
  const p = Object.fromEntries(format.formatToParts(at).map(({ type, value }) => [type, Number(value)]))
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
}
/** The moment at which the clock on the wall shows this. */
export function fromWallClock(wall: number, zone: string) {
  const guess = wall - (wallClock(wall, zone) - wall)
  // Once more, because the guess can be on the other side of a clock change.
  return guess + (wall - wallClock(guess, zone))
}

type Parsed = { days?: { nth: number; weekday: number }[]; months?: number[] }
/** "D=0MO,0WE" is every Monday and Wednesday, "D=+3TH;O=11" the third Thursday of November. Undefined if there is more to it. */
function parse(specifier?: string | null): Parsed | undefined {
  const found: Parsed = {}
  for (const part of (specifier ?? '').split(';').filter(Boolean)) {
    const [key, value = ''] = part.split('=')
    const values = value.split(',')
    if (key === 'D') {
      const days = values.map((v) => v.match(/^([+-]?\d+)([A-Z]{2})$/))
      if (!days.every((d) => d && WEEKDAYS.includes(d[2]))) return undefined
      found.days = days.map((d) => ({ nth: Number(d![1]), weekday: WEEKDAYS.indexOf(d![2]) }))
    } else if (key === 'O' && values.every((v) => /^\d+$/.test(v))) found.months = values.map(Number)
    else return undefined
  }
  return found
}

/**
 * The latest time a series has happened and the next time it will. Undefined for a rule we can't follow.
 * It counts in days on the wall clock, so that a meeting at ten stays at ten when the clocks change.
 */
export function around(start: number, zone: string, rule: Rule, without: number[] = [], now = Date.now()): { last?: number; next?: number } | undefined {
  const parsed = parse(rule.specifier)
  if (!parsed || !(rule.every >= 1)) return undefined
  const { days, months } = parsed
  const wall = wallClock(start, zone)
  const first = Math.floor(wall / DAY_MS)
  const time = wall - first * DAY_MS
  const dayOf = (at: number) => Math.floor(wallClock(at, zone) / DAY_MS)
  const skipped = new Set(without.map(dayOf))
  const began = new Date(first * DAY_MS)
  // Weeks start on Monday. Day 0, in 1970, was a Thursday.
  const weekOf = (day: number) => Math.floor((day + 3) / 7)

  const happens = (day: number) => {
    const date = new Date(day * DAY_MS)
    const [year, month, monthday, weekday] = [date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), date.getUTCDay()]
    const onWeekday = !days || days.some((d) => {
      if (d.weekday !== weekday) return false
      if (d.nth === 0) return true
      const length = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
      return d.nth > 0 ? Math.ceil(monthday / 7) === d.nth : Math.ceil((length - monthday + 1) / 7) === -d.nth
    })
    const inMonth = !months || months.includes(month + 1)
    switch (rule.unit) {
      case 'daily': return (day - first) % rule.every === 0 && onWeekday && inMonth
      case 'weekly': return (weekOf(day) - weekOf(first)) % rule.every === 0 && inMonth && (days ? onWeekday : weekday === began.getUTCDay())
      case 'monthly':
        return ((year - began.getUTCFullYear()) * 12 + month - began.getUTCMonth()) % rule.every === 0 && inMonth && (days ? onWeekday : monthday === began.getUTCDate())
      case 'yearly':
        return (year - began.getUTCFullYear()) % rule.every === 0 && (months ? inMonth : month === began.getUTCMonth()) && (days ? onWeekday : monthday === began.getUTCDate())
    }
  }

  let last: number | undefined
  let times = 0
  for (let day = first; day < first + MAX_DAYS; day++) {
    // The first time always happens, even if the rule itself says otherwise.
    if (day !== first && !happens(day)) continue
    const at = fromWallClock(day * DAY_MS + time, zone)
    if (rule.until !== undefined && at > rule.until) break
    if (rule.count && ++times > rule.count) break
    if (skipped.has(day)) continue
    if (at > now) return { last, next: at }
    last = at
  }
  return { last }
}
