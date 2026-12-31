import type { Db } from './db.ts'
import { basicAuth, langfuseConfig, type LangfuseConfig } from './langfuse.ts'

export const usageTypes = /* GraphQL */ `
  enum UsageRange { DAY WEEK MONTH ALL }
  "What the models cost. Everything but 'untraced' comes from the local Langfuse."
  type Usage {
    "ready, off (never set up), down (doesn't answer) or refused (wrong keys, or not on this computer)"
    status: String!
    "What went wrong, if refused"
    problem: String
    "Null unless ready"
    traced: TracedUsage
    untraced: UntracedUsage!
  }
  type TracedUsage {
    url: String!
    "When the first call was traced, to the minute. Null if there are none."
    since: String
    "In milliseconds, null without calls"
    medianLatency: Float
    p95Latency: Float
    "Calls whose provider didn't say what they cost. They count as 0."
    unpriced: Int!
    "Found by the agents in this time, since tracing started"
    insights: Int!
    "One row per combination. Add them up for totals."
    groups: [UsageGroup!]!
    "Without gaps, oldest first. Hours, or UTC days for ALL."
    series: [UsagePoint!]!
    "The newest call of all, whatever the time range"
    last: ModelCall
    costliest: [ModelCall!]!
    "Newest first"
    failed: [ModelCall!]!
  }
  type UsageGroup {
    "extract, embed, search, agents or chat"
    stage: String!
    agent: String!
    model: String!
    source: String!
    calls: Int!
    errors: Int!
    inputTokens: Int!
    outputTokens: Int!
    cost: Float!
  }
  type UsagePoint { at: String! inputTokens: Int! outputTokens: Int! cost: Float! }
  type ModelCall {
    id: ID!
    "The trace in Langfuse"
    url: String!
    agent: String!
    model: String!
    source: String!
    person: Person
    at: String!
    "In milliseconds"
    latency: Float!
    tokens: Int!
    cost: Float!
    error: String
  }
  "Work from before tracing, or while Langfuse was down. Nobody knows when it was, and it is in no other number."
  type UntracedUsage {
    jobs: Int!
    tokens: Int!
    cost: Float!
    "Messages a model read before tracing started. What that cost was never stored."
    messages: Int!
    "Chat answers, which belong to no source"
    answers: Int!
    answersCost: Float!
  }
  extend type Query {
    usage(range: UsageRange = MONTH, scope: String): Usage!
  }
`

type Range = 'DAY' | 'WEEK' | 'MONTH' | 'ALL'
type Row = Record<string, any>
type Traced = Awaited<ReturnType<typeof readTraced>>

const HOUR = 3_600_000
const HOURS: Record<Exclude<Range, 'ALL'>, number> = { DAY: 24, WEEK: 7 * 24, MONTH: 30 * 24 }
const EPOCH = '2020-01-01T00:00:00.000Z'
const CACHE_MS = 10_000
/** Langfuse returns at most this many rows. */
const MAX_ROWS = 1000

/** Langfuse can't be reached, as opposed to refusing us. */
export class Down extends Error {}

const ask = async (config: LangfuseConfig, path: string, params: Record<string, string>) => (await askPage(config, path, params)).data
async function askPage(config: LangfuseConfig, path: string, params: Record<string, string>): Promise<{ data: Row[]; meta?: { cursor?: string | null } }> {
  const url = `${config.url}/api/public/v2/${path}?${new URLSearchParams(params)}`
  const res = await fetch(url, { headers: { authorization: basicAuth(config) }, signal: AbortSignal.timeout(8_000) }).catch(() => {
    throw new Down()
  })
  if (res.status >= 500) throw new Down()
  if (res.status === 401 || res.status === 403) throw new Error('Langfuse does not accept the keys in .env.langfuse.local.')
  if (!res.ok) throw new Error(`Langfuse answered with HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`)
  return (await res.json()) as { data: Row[]; meta?: { cursor?: string | null } }
}

/** Every model call that began before `before`, page by page and without its texts. */
export async function* tracedCalls(config: LangfuseConfig, before: string): AsyncGenerator<Row[]> {
  let cursor: string | null | undefined
  do {
    const { data, meta }: Awaited<ReturnType<typeof askPage>> = await askPage(config, 'observations', {
      fromStartTime: EPOCH, toStartTime: before, limit: String(MAX_ROWS), fields: 'core,basic,time,model,usage,metadata',
      filter: JSON.stringify([{ column: 'type', operator: '=', value: 'GENERATION', type: 'string' }]), ...(cursor && { cursor }),
    })
    yield data
    cursor = data.length > 0 ? meta?.cursor : null
  } while (cursor)
}

const tag = (tags: string[], name: string) => tags.find((t) => t.startsWith(`${name}:`))?.slice(name.length + 1) ?? 'unknown'

async function readTraced(config: LangfuseConfig, range: Range, scope: string | null, now = Date.now()) {
  const to = new Date(now + 60_000).toISOString()
  const calls = [
    { column: 'type', operator: '=', value: 'GENERATION', type: 'string' },
    ...(scope ? [{ column: 'tags', operator: 'any of', value: [`source:${scope}`], type: 'arrayOptions' }] : []),
  ]
  const metrics = (from: string, names: string[], more: Row = {}) => {
    const query = {
      view: 'observations',
      fromTimestamp: from,
      toTimestamp: to,
      metrics: names.map((name) => ({ aggregation: name.split('_')[0], measure: name.split('_')[1] })),
      ...more,
      filters: [...calls, ...(more.filters ?? [])],
    }
    return ask(config, 'metrics', { query: JSON.stringify(query) })
  }

  const [first] = await metrics(EPOCH, ['count_count'], {
    timeDimension: { granularity: 'minute' }, orderBy: [{ field: 'time_dimension', direction: 'asc' }], config: { row_limit: 1 },
  })
  const since: string | null = first?.time_dimension ?? null
  // Whole hours, so that the first column of the chart isn't cut off.
  const from = range === 'ALL' ? (since ?? EPOCH) : new Date(Math.floor(now / HOUR - HOURS[range] + 1) * HOUR).toISOString()
  const base = { url: config.publicUrl, since, from }
  if (!since) return { ...base, medianLatency: null, p95Latency: null, unpriced: 0, groups: [], series: [], last: null, costliest: [], failed: [] }

  const sums = ['sum_inputTokens', 'sum_outputTokens', 'sum_totalCost']
  const usage = (row: Row) => ({ inputTokens: Number(row.sum_inputTokens ?? 0), outputTokens: Number(row.sum_outputTokens ?? 0), cost: Number(row.sum_totalCost ?? 0) })
  const observations = (filters: Row[], limit: number, start = from) =>
    ask(config, 'observations', {
      fromStartTime: start, toStartTime: to, limit: String(limit), fields: 'core,basic,model,usage,metadata', filter: JSON.stringify(filters),
    })
  // The observations API has its own names for the same columns.
  const inScope = scope ? [{ column: 'traceTags', operator: 'any of', value: [`source:${scope}`], type: 'arrayOptions' }] : []

  const [[latency], [unpriced], groups, series, top, failed, [last]] = await Promise.all([
    metrics(from, ['p50_latency', 'p95_latency']),
    metrics(from, ['count_count'], { filters: [{ column: 'metadata', key: 'costReported', operator: '=', value: 'false', type: 'stringObject' }, { column: 'level', operator: '=', value: 'DEFAULT', type: 'string' }] }),
    metrics(from, ['count_count', ...sums], {
      dimensions: ['name', 'providedModelName', 'tags', 'level'].map((field) => ({ field })), config: { row_limit: MAX_ROWS },
    }),
    metrics(from, sums, { timeDimension: { granularity: range === 'ALL' ? 'day' : 'hour' }, config: { row_limit: MAX_ROWS } }),
    metrics(from, ['sum_totalCost'], { dimensions: [{ field: 'id' }], orderBy: [{ field: 'sum_totalCost', direction: 'desc' }], config: { row_limit: 8 } }),
    observations([{ column: 'type', operator: '=', value: 'GENERATION', type: 'string' }, { column: 'level', operator: '=', value: 'ERROR', type: 'string' }, ...inScope], 20),
    observations([{ column: 'type', operator: '=', value: 'GENERATION', type: 'string' }, ...inScope], 1, since),
  ])
  const ids = top.filter((t) => Number(t.sum_totalCost) > 0).map((t) => t.id)
  const costliest = ids.length ? await observations([{ column: 'id', operator: 'any of', value: ids, type: 'stringOptions' }], ids.length) : []

  const call = (o: Row) => ({
    id: o.id,
    url: `${config.publicUrl}/project/${o.projectId}/traces/${o.traceId}?observation=${o.id}`,
    agent: o.name ?? 'unknown',
    model: o.model || 'unknown',
    source: String(o.metadata?.source ?? 'unknown'),
    personId: Number(o.metadata?.personId) || null,
    at: o.startTime,
    latency: o.endTime ? Date.parse(o.endTime) - Date.parse(o.startTime) : 0,
    tokens: o.totalUsage ?? 0,
    cost: o.totalCost ?? 0,
    error: o.level === 'ERROR' ? o.statusMessage || 'Failed' : null,
  })
  return {
    ...base,
    medianLatency: latency?.p50_latency ?? null,
    p95Latency: latency?.p95_latency ?? null,
    unpriced: Number(unpriced?.count_count ?? 0),
    groups: mergeLevels(groups.map((g) => ({
      stage: tag(g.tags ?? [], 'stage'), agent: g.name ?? 'unknown', model: g.providedModelName ?? 'unknown', source: tag(g.tags ?? [], 'source'),
      calls: Number(g.count_count), errors: g.level === 'ERROR' ? Number(g.count_count) : 0, ...usage(g),
    }))),
    // Days come as "2026-12-30".
    series: series.map((s) => ({ at: new Date(s.time_dimension).toISOString(), ...usage(s) })),
    last: last ? call(last) : null,
    costliest: costliest.map(call).sort((a, b) => b.cost - a.cost),
    failed: failed.map(call),
  }
}

type Group = { stage: string; agent: string; model: string; source: string; calls: number; errors: number; inputTokens: number; outputTokens: number; cost: number }

/** Failed calls arrive as rows of their own. */
function mergeLevels(rows: Group[]) {
  const groups = new Map<string, Group>()
  for (const row of rows) {
    const key = JSON.stringify([row.stage, row.agent, row.model, row.source])
    const known = groups.get(key)
    if (!known) groups.set(key, { ...row })
    else for (const field of ['calls', 'errors', 'inputTokens', 'outputTokens', 'cost'] as const) known[field] += row[field]
  }
  return [...groups.values()]
}

/** What jobs used beyond the part that is in Langfuse, see markTraced in agents/queue.ts. */
export function untraced(db: Db, scope: string | null, since: string | null) {
  const jobs = db
    .prepare(
      `SELECT count(*) AS jobs, coalesce(sum(tokens - traced_tokens), 0) AS tokens, coalesce(sum(max(cost - traced_cost, 0)), 0) AS cost
       FROM jobs JOIN people p ON p.id = person_id WHERE tokens > traced_tokens AND (?1 IS NULL OR p.source = ?1)`,
    )
    .get(scope) as { jobs: number; tokens: number; cost: number }
  // The demo network is marked as read, but no model ever saw it.
  const { n } = db
    .prepare(
      `SELECT count(*) AS n FROM messages WHERE extracted_at IS NOT NULL AND (?1 IS NULL OR channel = ?1) AND (?2 IS NULL OR extracted_at < datetime(?2))
       AND EXISTS (SELECT 1 FROM facts WHERE origin NOT IN ('rule', 'demo'))`,
    )
    .get(scope, since) as { n: number }
  const chat = db
    .prepare(
      `SELECT count(*) AS answers, coalesce(sum(max(cost - traced_cost, 0)), 0) AS answersCost
       FROM chat_usage WHERE tokens > traced_tokens AND ?1 IS NULL`,
    )
    .get(scope) as { answers: number; answersCost: number }
  return { ...jobs, messages: n, ...chat }
}

export const foundBetween = (db: Db, from: string, scope: string | null) =>
  (db
    .prepare(
      `SELECT count(*) AS n FROM insights WHERE created_by IN ('matchmaker', 'follow-up', 'second-look') AND created_at >= datetime(?1)
       AND (?2 IS NULL OR id IN (SELECT insight_id FROM insight_people JOIN people p ON p.id = person_id WHERE p.source = ?2))`,
    )
    .get(from, scope) as { n: number }).n

export function usageResolvers(db: Db, env = process.env) {
  const cache = new Map<string, { until: number; traced: Promise<Traced> }>()
  const cached = (config: LangfuseConfig, range: Range, scope: string | null) => {
    const key = `${range} ${scope ?? ''}`
    const known = cache.get(key)
    if (known && known.until > Date.now()) return known.traced
    const traced = readTraced(config, range, scope)
    cache.set(key, { until: Date.now() + CACHE_MS, traced })
    // So that the page recovers as soon as Langfuse does.
    traced.catch(() => cache.delete(key))
    return traced
  }

  return {
    Query: {
      usage: async (_: unknown, { range, scope }: { range?: Range; scope?: string }) => {
        const only = scope ?? null
        // Only Langfuse knows when tracing started, so without it nobody can say what came before.
        const without = (status: string, problem?: string) => ({ status, problem, traced: null, untraced: { ...untraced(db, only, null), messages: 0 } })
        try {
          const config = langfuseConfig(env)
          if (!config) return { status: 'off', traced: null, untraced: untraced(db, only, null) }
          const traced = await cached(config, range ?? 'MONTH', only)
          const { since, from } = traced
          const insights = since ? foundBetween(db, since > from ? since : from, only) : 0
          return { status: 'ready', traced: { ...traced, insights }, untraced: untraced(db, only, since) }
        } catch (err) {
          return err instanceof Down ? without('down') : without('refused', (err as Error).message)
        }
      },
    },
    ModelCall: { person: (c: { personId: number | null }) => c.personId && db.prepare('SELECT * FROM people WHERE id = ?').get(c.personId) },
  }
}
