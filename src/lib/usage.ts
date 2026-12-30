/** What a group of calls used, and how the Usage page adds it up. */
export type Amounts = { calls: number; errors: number; inputTokens: number; outputTokens: number; cost: number }
export type Group = Amounts & { stage: string; agent: string; model: string; source: string }
export type Point = { at: string; inputTokens: number; outputTokens: number; cost: number }

export const RANGES = { DAY: '24 hours', WEEK: '7 days', MONTH: '30 days', ALL: 'All time' } as const
export type Range = keyof typeof RANGES
export const isRange = (range: string | null): range is Range => range !== null && Object.hasOwn(RANGES, range)

const NOTHING: Amounts = { calls: 0, errors: 0, inputTokens: 0, outputTokens: 0, cost: 0 }
const add = (a: Amounts, b: Amounts): Amounts => ({
  calls: a.calls + b.calls,
  errors: a.errors + b.errors,
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
  cost: a.cost + b.cost,
})
export const totalOf = (groups: Amounts[]) => groups.reduce(add, NOTHING)
export const tokensOf = (a: Pick<Amounts, 'inputTokens' | 'outputTokens'>) => a.inputTokens + a.outputTokens

/** Most expensive first, then most tokens, because a local model costs nothing. */
export function groupBy(groups: Group[], key: 'stage' | 'agent' | 'model' | 'source') {
  const totals = new Map<string, Amounts>()
  for (const g of groups) totals.set(g[key], add(totals.get(g[key]) ?? NOTHING, g))
  return [...totals].map(([name, amounts]) => ({ name, ...amounts })).sort((a, b) => b.cost - a.cost || tokensOf(b) - tokensOf(a))
}

export type Bucket = Omit<Point, 'at'> & { label: string }

/** Adds points up into columns. Hours become days in your own time zone; the days of "All time" are UTC. */
export function groupPoints(points: Point[], range: Range, most: number): { unit: string; buckets: Bucket[] } {
  const timeZone = range === 'ALL' ? 'UTC' : undefined
  const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone })
  const hour = new Intl.DateTimeFormat('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit', timeZone })
  const month = new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric', timeZone })
  const [unit, format] = range === 'DAY' ? (['hour', hour] as const) : points.length > most && range === 'ALL' ? (['month', month] as const) : (['day', day] as const)
  const buckets: Bucket[] = []
  for (const { at, ...amounts } of points) {
    const label = format.format(new Date(at))
    const last = buckets.at(-1)
    if (last?.label === label) {
      last.inputTokens += amounts.inputTokens
      last.outputTokens += amounts.outputTokens
      last.cost += amounts.cost
    } else buckets.push({ label, ...amounts })
  }
  return { unit, buckets }
}
