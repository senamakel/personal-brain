/**
 * Days until a need, offer or plan counts half as much, going by the message it came from. Needs and plans pass
 * quickly, while people keep offering the same things. Other facts, such as a skill, don't fade.
 */
export const HALF_LIFE_DAYS: Record<string, number> = { need: 90, plan: 90, offer: 365 }
/** An insight fades slower: agents already look at dates when they score it. */
const INSIGHT_HALF_LIFE_DAYS = 365
/** Below this, so after two half-lives, it is probably no longer true. */
export const STALE_BELOW = 0.25

const DAY_MS = 86_400_000

export function freshness(kind: string, sentAt: string | null, today = new Date()) {
  const age = sentAt === null ? NaN : (today.getTime() - Date.parse(sentAt)) / DAY_MS
  if (!Object.hasOwn(HALF_LIFE_DAYS, kind) || Number.isNaN(age)) return 1
  return 0.5 ** (Math.max(0, age) / HALF_LIFE_DAYS[kind])
}
export const isStale = (kind: string, sentAt: string | null, today?: Date) => freshness(kind, sentAt, today) < STALE_BELOW

const fade = (at: string, now: string, halfLife: string | number) => `pow(0.5, max(0, julianday(${now}) - julianday(${at})) / ${halfLife})`
/** The same as freshness(), in SQL. Without a date it can't be told, and nothing fades. */
export const freshnessSql = (kind: string, sentAt: string, now = "'now'") =>
  `coalesce(CASE ${kind} ${Object.entries(HALF_LIFE_DAYS).map(([k, days]) => `WHEN '${k}' THEN ${fade(sentAt, now, days)}`).join(' ')} END, 1)`
export const insightWeightSql = (score: string, at: string) => `${score} * coalesce(${fade(at, "'now'", INSIGHT_HALF_LIFE_DAYS)}, 1)`

/** This many messages from you to someone, or more, is as close as it gets. */
const CLOSE_AT = 63
/**
 * How much a fact matters now, from 0 to 1: freshness × closeness. Closeness goes from 0.5 for someone you never
 * wrote to, up to 1, and the first few messages count the most.
 */
export const weightSql = (freshness: string, myMessages: string) =>
  `(${freshness} * (0.5 + 0.5 * min(1, ln(1 + ${myMessages}) / ln(1 + ${CLOSE_AT}))))`
