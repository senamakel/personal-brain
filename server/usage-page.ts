import type { Db } from './db.ts'
import { foundBetween } from './usage.ts'

/** What the Usage page shows. All of it comes from model_calls, so that every part of the page adds up to the same. See usage-log.ts. */
export const usagePageTypes = /* GraphQL */ `
  "Which calls to count. Null is all of them."
  input CallFilter {
    "extract, embed, search, agents or chat"
    stage: String
    agent: String
    model: String
    "openrouter, local (on this computer) or remote"
    place: String
    source: String
  }
  enum CallSort { NEWEST COST TOKENS SLOWEST }
  "What the models were used for, counted on this computer"
  type ModelUsage {
    "When counting began, whatever the filter. Null if nothing was counted yet."
    since: String
    total: UsageSum!
    "The same length of time before. Null for ALL, or if counting began later."
    previous: UsageSum
    "One row per combination. Add them up for totals."
    groups: [ModelUsageGroup!]!
    "Pieces of work, which can take many calls"
    work: [UsageWork!]!
    "Without gaps, oldest first. Hours, or UTC days for ALL."
    series: [ModelUsagePoint!]!
    "In milliseconds, of calls that worked"
    medianMs: Float
    p95Ms: Float
    "The people it was used for most, by cost and then tokens"
    people: [PersonUsage!]!
    reasons: [NameCount!]!
    "Found by the agents in this time"
    insights: Int!
    "From before counting began. Only its total is known, so it is in no other number."
    before: EarlierUsage
  }
  type UsageSum {
    calls: Int!
    failed: Int!
    "Stopped on purpose"
    stopped: Int!
    inputTokens: Float!
    outputTokens: Float!
    cost: Float!
    "Calls to a service that didn't say what they cost. They count as 0. Models on this computer are free and not in here."
    unpriced: Int!
  }
  type ModelUsageGroup {
    stage: String!
    agent: String!
    model: String!
    place: String!
    source: String!
    calls: Int!
    failed: Int!
    stopped: Int!
    inputTokens: Float!
    outputTokens: Float!
    cost: Float!
    unpriced: Int!
    "All of it together, in milliseconds"
    ms: Float!
    lastAt: String!
  }
  type UsageWork {
    stage: String!
    "Questions answered, people looked at, searches"
    runs: Int!
    "Messages read, or texts made searchable"
    items: Float!
  }
  type ModelUsagePoint { at: String! calls: Int! inputTokens: Float! outputTokens: Float! cost: Float! }
  type PersonUsage { person: Person! calls: Int! tokens: Float! cost: Float! }
  type EarlierUsage {
    tokens: Float!
    cost: Float!
    "People looked at by an agent"
    jobs: Int!
    answers: Int!
    "Read for facts. What that cost is unknown, and not in the cost here."
    messages: Int!
  }
  type CallsPage { "On all pages together" total: Int! calls: [CountedCall!]! }
  "One request to a model"
  type CountedCall {
    id: ID!
    at: String!
    stage: String!
    agent: String!
    model: String!
    place: String!
    source: String!
    person: Person
    items: Int!
    inputTokens: Float!
    outputTokens: Float!
    "Null if nobody said"
    cost: Float
    ms: Float!
    "done, failed or stopped"
    status: String!
    "key, money, model, refused, busy, slow, service, unreachable or unusable"
    reason: String
  }
  extend type Query {
    modelUsage(range: UsageRange = MONTH, filter: CallFilter): ModelUsage!
    modelCalls(range: UsageRange = MONTH, filter: CallFilter, sort: CallSort = NEWEST, failed: Boolean = false, offset: Int = 0, limit: Int = 25): CallsPage!
  }
`

type Row = Record<string, any>
export type UsageRange = 'DAY' | 'WEEK' | 'MONTH' | 'ALL'
export type CallFilter = { stage?: string | null; agent?: string | null; model?: string | null; place?: string | null; source?: string | null }

const HOUR = 3_600_000
const DAY = 24 * HOUR
const HOURS = { DAY: 24, WEEK: 7 * 24, MONTH: 30 * 24 }
const iso = (ms: number) => new Date(ms).toISOString()

/** Takes the time from, the time to, and the filter, in this order. */
const WHERE = `at >= ?1 AND at < ?2 AND (?3 IS NULL OR stage = ?3) AND (?4 IS NULL OR agent = ?4) AND (?5 IS NULL OR model = ?5) AND (?6 IS NULL OR place = ?6) AND (?7 IS NULL OR source = ?7)`
const SUMS = `count(*) AS calls, coalesce(sum(status = 'failed'), 0) AS failed, coalesce(sum(status = 'stopped'), 0) AS stopped, coalesce(sum(input_tokens), 0) AS inputTokens,
  coalesce(sum(output_tokens), 0) AS outputTokens, total(cost) AS cost, coalesce(sum(cost IS NULL AND place <> 'local' AND status = 'done'), 0) AS unpriced`
const ORDER = { NEWEST: 'at DESC, id DESC', COST: 'cost DESC, input_tokens + output_tokens DESC, id DESC', TOKENS: 'input_tokens + output_tokens DESC, id DESC', SLOWEST: 'ms DESC, id DESC' }
const END = '9999'

/** Whole hours, so that the first column of a chart isn't cut off. */
const startOf = (range: UsageRange, now: number) => (range === 'ALL' ? '' : iso(Math.floor(now / HOUR - HOURS[range] + 1) * HOUR))
const values = (filter: CallFilter | null | undefined, from: string, to = END) => [from, to, filter?.stage ?? null, filter?.agent ?? null, filter?.model ?? null, filter?.place ?? null, filter?.source ?? null] as const

export function readUsage(db: Db, range: UsageRange, filter?: CallFilter | null, now = Date.now()) {
  const from = startOf(range, now)
  const args = values(filter, from)
  const { since } = db.prepare('SELECT min(at) AS since FROM model_calls').get() as { since: string | null }
  const sum = (args: ReturnType<typeof values>) => db.prepare(`SELECT ${SUMS} FROM model_calls WHERE ${WHERE}`).get(...args) as Row

  const length = range === 'ALL' ? 0 : HOURS[range] * HOUR
  const earlier = length ? iso(Date.parse(from) - length) : null
  const worked = db.prepare(`SELECT ms FROM model_calls WHERE ${WHERE} AND status = 'done' ORDER BY ms`).all(...args).map((r) => r.ms as number)
  const at = (share: number) => (worked.length ? worked[Math.min(Math.ceil(worked.length * share) - 1, worked.length - 1)] : null)
  return {
    since,
    total: sum(args),
    // Half a time to compare with would only look like a rise.
    previous: earlier && since && since <= earlier ? sum(values(filter, earlier, from)) : null,
    groups: db.prepare(`SELECT stage, agent, model, place, source, ${SUMS}, sum(ms) AS ms, max(at) AS lastAt FROM model_calls WHERE ${WHERE} GROUP BY 1, 2, 3, 4, 5`).all(...args) as Row[],
    work: db.prepare(`SELECT stage, count(DISTINCT run) AS runs, sum(items) AS items FROM model_calls WHERE ${WHERE} AND status = 'done' GROUP BY 1`).all(...args) as Row[],
    series: series(db, range, args, since, now),
    medianMs: at(0.5),
    p95Ms: at(0.95),
    people: db.prepare(`
      SELECT person_id AS personId, count(*) AS calls, sum(input_tokens + output_tokens) AS tokens, total(cost) AS cost FROM model_calls
      WHERE ${WHERE} AND person_id IN (SELECT id FROM people) GROUP BY 1 ORDER BY cost DESC, tokens DESC, 1 LIMIT 10`).all(...args) as Row[],
    reasons: db.prepare(`SELECT reason AS name, count(*) AS count FROM model_calls WHERE ${WHERE} AND status = 'failed' GROUP BY 1 ORDER BY 2 DESC, 1`).all(...args) as Row[],
    insights: since ? foundBetween(db, since > from ? since : from, filter?.source ?? null) : 0,
    before: before(db, filter),
  }
}

/** Every hour or day, also those without a call, or a chart would hide the quiet ones. */
function series(db: Db, range: UsageRange, args: ReturnType<typeof values>, since: string | null, now: number) {
  if (!since) return []
  const days = range === 'ALL'
  const [step, length, rest] = days ? [DAY, 10, 'T00:00:00.000Z'] : [HOUR, 13, ':00:00.000Z']
  const rows = db.prepare(`
    SELECT substr(at, 1, ${length}) AS slot, count(*) AS calls, sum(input_tokens) AS inputTokens, sum(output_tokens) AS outputTokens, total(cost) AS cost
    FROM model_calls WHERE ${WHERE} GROUP BY 1 ORDER BY 1`).all(...args) as Row[]
  const known = new Map(rows.map(({ slot, ...r }) => [`${slot}${rest}`, r]))
  const start = Math.floor(Date.parse(days ? since : args[0]) / step) * step
  // A clock that was wrong once must not make a chart of a million days.
  const last = Math.max(now, start)
  const out: { at: string; calls: number; inputTokens: number; outputTokens: number; cost: number }[] = []
  for (let t = Math.max(start, last - 20 * 366 * DAY); t <= last; t += step) out.push({ at: iso(t), calls: 0, inputTokens: 0, outputTokens: 0, cost: 0, ...known.get(iso(t)) })
  return out
}

/** What was used before counting began. Nobody knows with which model, so with a filter for one it is left out. */
function before(db: Db, filter?: CallFilter | null) {
  if (filter?.stage || filter?.agent || filter?.model || filter?.place) return null
  const all = db.prepare('SELECT count(*) AS n, total(jobs) AS jobs, total(answers) AS answers, total(messages) AS messages, total(tokens) AS tokens, total(cost) AS cost FROM usage_before WHERE ?1 IS NULL OR source = ?1').get(filter?.source ?? null) as Row
  return all.n ? all : null
}

const MOST_CALLS = 100
type CallsArgs = { range?: UsageRange; filter?: CallFilter | null; sort?: keyof typeof ORDER; failed?: boolean; offset?: number; limit?: number }
export function readCalls(db: Db, { range = 'MONTH', filter, sort = 'NEWEST', failed = false, offset = 0, limit = 25 }: CallsArgs, now = Date.now()) {
  const args = values(filter, startOf(range, now))
  const where = `${WHERE}${failed ? " AND status = 'failed'" : ''}`
  const { total } = db.prepare(`SELECT count(*) AS total FROM model_calls WHERE ${where}`).get(...args) as { total: number }
  const calls = db.prepare(`
    SELECT id, at, stage, agent, model, place, source, person_id AS personId, items, input_tokens AS inputTokens, output_tokens AS outputTokens, cost, ms, status, reason
    FROM model_calls WHERE ${where} ORDER BY ${ORDER[sort]} LIMIT ?8 OFFSET ?9`).all(...args, Math.min(Math.max(limit, 0), MOST_CALLS), Math.max(offset, 0)) as Row[]
  return { total, calls }
}

export function usagePageResolvers(db: Db) {
  // On the connection for models this finds nobody who is kept private.
  const person = ({ personId }: Row) => (personId ? db.prepare('SELECT * FROM people WHERE id = ?').get(personId) : null)
  return {
    Query: {
      modelUsage: (_: unknown, { range, filter }: { range?: UsageRange; filter?: CallFilter | null }) => readUsage(db, range ?? 'MONTH', filter),
      modelCalls: (_: unknown, args: CallsArgs) => readCalls(db, args),
    },
    CountedCall: { person },
    PersonUsage: { person },
  }
}
