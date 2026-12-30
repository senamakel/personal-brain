// @vitest-environment node
import { createSchema, createYoga } from 'graphql-yoga'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { claim, finish, markTraced } from './agents/queue.ts'
import { openDb, type Db } from './db.ts'
import { switchOn } from './ai/fixtures.ts'
import { untraced, usageResolvers, usageTypes } from './usage.ts'

let db: Db
let server: Server
let env: NodeJS.ProcessEnv
let status: number
/** Every request the fake Langfuse got: the metrics query, or the filter for observations. */
let asked: any[]
let calls: any[]

beforeEach(async () => {
  db = switchOn(openDb(':memory:'))
  db.exec(`
    INSERT INTO people (id, name, source) VALUES (2, 'Ada', 'linkedin'), (3, 'Ben', 'telegram');
    INSERT INTO jobs (id, kind, person_id, status, run_at, tokens, cost) VALUES (1, 'matchmaker', 2, 'done', 0, 1000, 0.5), (2, 'follow-up', 3, 'queued', 0, 0, 0);
    INSERT INTO messages (person_id, channel, body, sent_at, extracted_at) VALUES
      (2, 'linkedin', 'x', '2026-01-01', '2026-01-01 10:00:00'), (3, 'telegram', 'x', '2026-01-01', '2026-03-01 10:00:00'), (3, 'telegram', 'x', '2026-01-01', NULL);
    INSERT INTO facts (person_id, kind, value, origin) VALUES (2, 'need', 'x', 'some/model');
    INSERT INTO insights (person_id, title, body, created_by, created_at) VALUES
      (2, 'before tracing', '', 'matchmaker', '2026-01-05 10:00:00'), (2, 'found', '', 'matchmaker', '2026-02-05 10:00:00'), (3, 'mine', '', 'agent', '2026-02-05 10:00:00');`)
  status = 200
  asked = []
  const usage = { sum_inputTokens: 90, sum_outputTokens: 10, sum_totalCost: 0.2 }
  const tags = ['source:linkedin', 'stage:agents']
  calls = [{ id: 'o1', traceId: 't1', projectId: 'brain', name: 'critic', model: 'm', level: 'ERROR', statusMessage: 'boom', startTime: '2026-02-05T10:00:00.000Z', endTime: '2026-02-05T10:00:01.500Z', metadata: { source: 'linkedin', personId: 2 }, totalUsage: 100, totalCost: 0.2 }]
  const answer = (url: URL) => {
    if (url.pathname.endsWith('/observations')) {
      asked.push(JSON.parse(url.searchParams.get('filter')!))
      return calls
    }
    const query = JSON.parse(url.searchParams.get('query')!)
    asked.push(query.filters)
    if (query.timeDimension) return [{ time_dimension: '2026-02-01T00:00:00Z', count_count: 1, ...usage }]
    if (query.dimensions?.[0].field === 'id') return [{ id: 'o1', sum_totalCost: 0.2 }]
    if (query.dimensions)
      return ['DEFAULT', 'ERROR'].map((level) => ({ name: 'critic', providedModelName: 'm', tags, level, count_count: 2, ...usage }))
    return [{ p50_latency: 100, p95_latency: 900, count_count: 0 }]
  }
  server = createServer((req, res) => void res.writeHead(status).end(JSON.stringify({ data: status === 200 ? answer(new URL(req.url!, 'http://x')) : [] })))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  env = { BRAIN_LANGFUSE_PUBLIC_KEY: 'pk-lf-x', BRAIN_LANGFUSE_SECRET_KEY: 'sk-lf-x', BRAIN_LANGFUSE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }
})
afterEach(() => {
  server.closeAllConnections()
  server.close()
})

const QUERY = `query ($scope: String) { usage(range: ALL, scope: $scope) {
  status problem untraced { jobs tokens cost messages }
  traced { url since medianLatency p95Latency unpriced insights groups { stage agent model source calls errors inputTokens outputTokens cost }
    series { at cost } last { at error } costliest { id url person { name } latency } failed { error person { name } } } } }`
function api(of = env) {
  const schema = createSchema({ typeDefs: ['type Person { name: String! } type Query { ok: Boolean }', usageTypes], resolvers: usageResolvers(db, of) })
  const yoga = createYoga({ schema, logging: false })
  return async (scope?: string) => {
    const res = await yoga.fetch('http://test/graphql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: QUERY, variables: { scope } }) })
    const text = await res.text()
    // The browser must never get the keys.
    expect(text).not.toContain('lf-x')
    const { data, errors } = JSON.parse(text)
    expect(errors).toBeUndefined()
    return data.usage
  }
}

test('totals, breakdowns and links come from Langfuse', async () => {
  const { status, traced } = await api()()
  expect(status).toBe('ready')
  // Failed calls are part of the calls.
  expect(traced.groups).toEqual([{ stage: 'agents', agent: 'critic', model: 'm', source: 'linkedin', calls: 4, errors: 2, inputTokens: 180, outputTokens: 20, cost: 0.4 }])
  expect(traced).toMatchObject({ since: '2026-02-01T00:00:00Z', medianLatency: 100, p95Latency: 900, unpriced: 0 })
  expect(traced.costliest).toEqual([{ id: 'o1', url: 'http://localhost:3300/project/brain/traces/t1?observation=o1', person: { name: 'Ada' }, latency: 1500 }])
  expect(traced.last).toEqual({ at: '2026-02-05T10:00:00.000Z', error: 'boom' })
  expect(traced.failed).toEqual([{ error: 'boom', person: { name: 'Ada' } }])
  // Only what an agent found since tracing started, or the cost per insight would look too low.
  expect(traced.insights).toBe(1)
})

test('the scope reaches every question but the one by id', async () => {
  await api()('linkedin')
  const byId = (filters: any[]) => filters.some((f) => f.column === 'id')
  expect(asked.filter((f) => !byId(f)).length).toBeGreaterThan(5)
  for (const filters of asked.filter((f) => !byId(f))) expect(filters).toContainEqual(expect.objectContaining({ operator: 'any of', value: ['source:linkedin'] }))
})

test('answers are reused for a moment, but failures are not', async () => {
  const usage = api()
  await usage()
  const { length } = asked
  await usage()
  expect(asked).toHaveLength(length)

  status = 500
  expect((await usage('telegram')).status).toBe('down')
  status = 200
  expect((await usage('telegram')).status).toBe('ready')
})

test('the page is told apart what is wrong', async () => {
  expect(await api({})()).toMatchObject({ status: 'off', traced: null, untraced: { jobs: 1, messages: 2 } })
  status = 401
  expect(await api()()).toMatchObject({ status: 'refused', problem: expect.stringContaining('keys') })
  expect(await api({ ...env, BRAIN_LANGFUSE_URL: 'https://cloud.langfuse.com' })()).toMatchObject({ status: 'refused', problem: expect.stringContaining('private chats') })
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
  // Without Langfuse nobody knows which messages came before tracing.
  expect(await api()()).toMatchObject({ status: 'down', traced: null, untraced: { jobs: 1, tokens: 1000, messages: 0 } })
})

test('only the part of a job that is not in Langfuse is listed as untraced', () => {
  expect(untraced(db, null, null)).toMatchObject({ jobs: 1, tokens: 1000, cost: 0.5 })
  // The same rows are used again when there is something new to look at.
  db.exec("UPDATE jobs SET status = 'queued' WHERE id = 1")
  for (let i = 0; i < 2; i++) {
    const job = claim(db)!
    finish(db, job, { tokens: 300, cost: 0.1 }, () => {})
    markTraced(db, [{ jobId: job.id, tokens: 300, cost: 0.1 }])
  }
  const left = untraced(db, null, null)
  expect(left).toMatchObject({ jobs: 1, tokens: 1000 })
  expect(left.cost).toBeCloseTo(0.5)
  expect(untraced(db, 'telegram', null)).toMatchObject({ jobs: 0, tokens: 0, cost: 0 })
})

test('messages read before tracing are counted, without a made-up cost', () => {
  expect(untraced(db, null, '2026-02-01T00:00:00Z').messages).toBe(1)
  expect(untraced(db, 'telegram', '2026-02-01T00:00:00Z').messages).toBe(0)
  // Nothing in the demo network was read by a model.
  db.exec("UPDATE facts SET origin = 'demo'")
  expect(untraced(db, null, null).messages).toBe(0)
})
