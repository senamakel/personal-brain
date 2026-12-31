// @vitest-environment node
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createYoga } from 'graphql-yoga'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { forAi, setSource } from './ai/access.ts'
import { costs } from './chat/look.ts'
import { openDb, type Db } from './db.ts'
import { buildSchema } from './schema.ts'
import { seedUsage } from './seed-usage.ts'
import { readCalls, readUsage } from './usage-page.ts'

const NOW = Date.parse('2026-03-31T12:34:56Z')
const HOUR = 3_600_000
const ago = (hours: number) => new Date(NOW - hours * HOUR).toISOString()

let dir: string
let db: Db
let run = 0
type Values = { at?: string; stage?: string; agent?: string; model?: string; place?: string; source?: string; run?: string; person?: number | null; items?: number; input?: number; output?: number; cost?: number | null; ms?: number; status?: string; reason?: string | null }
const call = ({ at = ago(1), stage = 'agents', agent = 'matchmaker', model = 'm', place = 'openrouter', source = 't', run: of = `r${run++}`, person = null, items = 0, input = 10, output = 5, cost = 1, ms = 100, status = 'done', reason = null }: Values = {}) =>
  db.prepare('INSERT INTO model_calls (at, stage, agent, model, place, source, run, person_id, items, input_tokens, output_tokens, cost, ms, status, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(at, stage, agent, model, place, source, of, person, items, input, output, cost, ms, status, reason)

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brain-usage-'))
  db = openDb(join(dir, 'brain.db'))
  for (const source of ['t', 'u']) setSource(db, source, true)
  db.exec("INSERT INTO people (id, name, source, ai_private) VALUES (2, 'Ada Berg', 't', 0), (3, 'Zoe Zebra', 't', 1), (4, 'Ben', 'u', 0)")
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

test('with nothing counted everything is empty, not broken', () => {
  for (const range of ['DAY', 'WEEK', 'MONTH', 'ALL'] as const)
    expect(readUsage(db, range, null, NOW)).toMatchObject({ since: null, total: { calls: 0, cost: 0, inputTokens: 0 }, previous: null, groups: [], work: [], series: [], people: [], reasons: [], medianMs: null, insights: 0, before: null })
  expect(readCalls(db, {}, NOW)).toEqual({ total: 0, calls: [] })
})

test('totals, groups and the chart all add up to the same', () => {
  seedUsage(db, (() => { let n = 7; return () => (n = (n * 48271) % 2147483647) / 2147483647 })(), NOW)
  for (const range of ['DAY', 'WEEK', 'MONTH', 'ALL'] as const) {
    const { total, groups, series } = readUsage(db, range, null, NOW)
    expect(total.calls).toBeGreaterThan(0)
    for (const key of ['calls', 'inputTokens', 'outputTokens', 'cost']) {
      const sum = (list: Record<string, any>[]) => list.reduce((n, r) => n + r[key], 0)
      expect(sum(groups), `${range} ${key}`).toBeCloseTo(total[key], 8)
      expect(sum(series), `${range} ${key}`).toBeCloseTo(total[key], 8)
    }
    expect(readCalls(db, { range }, NOW).total).toBe(total.calls)
  }
})

test('failed and stopped calls count, with what they cost', () => {
  call()
  call({ status: 'failed', reason: 'busy', cost: 0.5 })
  call({ status: 'failed', reason: 'busy' })
  call({ status: 'failed', reason: 'key' })
  call({ status: 'stopped', cost: null })
  const usage = readUsage(db, 'DAY', null, NOW)
  expect(usage.total).toMatchObject({ calls: 5, failed: 3, stopped: 1, cost: 3.5, unpriced: 0 })
  expect(usage.reasons).toEqual([{ name: 'busy', count: 2 }, { name: 'key', count: 1 }])
})

test('models on this computer are free, and others without a price are pointed out', () => {
  call({ place: 'local', cost: null })
  call({ place: 'remote', cost: null })
  call({ place: 'openrouter', cost: 0 })
  const { total, groups } = readUsage(db, 'DAY', null, NOW)
  expect(total).toMatchObject({ calls: 3, cost: 0, unpriced: 1 })
  // The same name in two places is two models.
  expect(groups.map((g) => g.place).sort()).toEqual(['local', 'openrouter', 'remote'])
})

test('a range ends where it says, to the hour', () => {
  call({ at: '2026-03-30T12:59:59.999Z' })
  call({ at: '2026-03-30T13:00:00.000Z' })
  call({ at: '2026-03-31T12:34:00.000Z' })
  const { total, series } = readUsage(db, 'DAY', null, NOW)
  expect(total.calls).toBe(2)
  expect(series).toHaveLength(24)
  expect([series[0], series.at(-1)]).toMatchObject([{ at: '2026-03-30T13:00:00.000Z', calls: 1 }, { at: '2026-03-31T12:00:00.000Z', calls: 1 }])
  expect(readUsage(db, 'WEEK', null, NOW).total.calls).toBe(3)
  expect(readUsage(db, 'WEEK', null, NOW).series).toHaveLength(7 * 24)
  expect(readUsage(db, 'ALL', null, NOW).series.map((p) => [p.at, p.calls])).toEqual([['2026-03-30T00:00:00.000Z', 2], ['2026-03-31T00:00:00.000Z', 1]])
})

test('it is compared with the time before only if all of that was counted', () => {
  call({ at: ago(30), cost: 4 })
  call({ cost: 1 })
  expect(readUsage(db, 'DAY', null, NOW).previous).toBeNull()
  call({ at: ago(80), cost: 100 })
  expect(readUsage(db, 'DAY', null, NOW).previous).toMatchObject({ calls: 1, cost: 4 })
  expect(readUsage(db, 'ALL', null, NOW).previous).toBeNull()
})

test('every filter reaches every part of the page', () => {
  const only = { stage: 'chat', agent: 'chat', model: 'big', place: 'local', source: 'u' }
  const wanted = { ...only, person: 4, input: 1, output: 1, cost: null, ms: 7 }
  call(wanted)
  call({ ...wanted, status: 'failed', reason: 'slow' })
  for (const [key, value] of Object.entries(only)) call({ ...wanted, [key]: key === 'place' ? 'remote' : `not-${value}`, status: 'failed', reason: 'key', person: 2 })
  for (const filter of [only, { ...only, stage: null }]) {
    const usage = readUsage(db, 'DAY', filter, NOW)
    expect(usage.total.calls).toBe(filter.stage ? 2 : 3)
  }
  const usage = readUsage(db, 'DAY', only, NOW)
  expect(usage.groups).toHaveLength(1)
  expect(usage.reasons).toEqual([{ name: 'slow', count: 1 }])
  expect(usage.people).toMatchObject([{ personId: 4, calls: 2 }])
  expect(usage.medianMs).toBe(7)
  expect(usage.series.reduce((n, p) => n + p.calls, 0)).toBe(2)
  expect(readCalls(db, { filter: only }, NOW).total).toBe(2)
  expect(readCalls(db, { filter: only, failed: true }, NOW).total).toBe(1)
})

test('work is counted once, however many calls it took', () => {
  for (let i = 0; i < 3; i++) call({ stage: 'chat', run: 'one question' })
  call({ stage: 'chat' })
  call({ stage: 'chat', status: 'failed' })
  call({ stage: 'extract', items: 40 })
  call({ stage: 'extract', items: 2 })
  expect(readUsage(db, 'DAY', null, NOW).work).toEqual([{ stage: 'chat', runs: 2, items: 0 }, { stage: 'extract', runs: 2, items: 42 }])
})

test('the usual time and the slowest come from calls that worked', () => {
  for (let ms = 1; ms <= 100; ms++) call({ ms })
  call({ ms: 99_999, status: 'failed' })
  expect(readUsage(db, 'DAY', null, NOW)).toMatchObject({ medianMs: 50, p95Ms: 95 })
})

test('calls can be sorted and paged, and nobody can ask for a million', () => {
  call({ at: ago(3), cost: 5, input: 1, ms: 1 })
  call({ at: ago(2), cost: null, input: 99, ms: 2 })
  call({ at: ago(1), cost: 1, input: 2, ms: 3 })
  const ids = (sort: 'NEWEST' | 'COST' | 'TOKENS' | 'SLOWEST') => readCalls(db, { sort }, NOW).calls.map((c) => c.id)
  expect(ids('NEWEST')).toEqual([3, 2, 1])
  expect(ids('COST')).toEqual([1, 3, 2])
  expect(ids('TOKENS')).toEqual([2, 3, 1])
  expect(ids('SLOWEST')).toEqual([3, 2, 1])
  expect(readCalls(db, { offset: 1, limit: 1 }, NOW)).toMatchObject({ total: 3, calls: [{ id: 2 }] })
  for (let i = 0; i < 120; i++) call()
  expect(readCalls(db, { limit: 1e6 }, NOW).calls).toHaveLength(100)
  expect(readCalls(db, { limit: -1, offset: -1 }, NOW).calls).toHaveLength(0)
})

test('a clock that was wrong once does not make an endless chart', () => {
  call({ at: '1970-01-01T00:00:00.000Z' })
  call({ at: new Date(NOW + 1000 * HOUR).toISOString() })
  const { series, total } = readUsage(db, 'ALL', null, NOW)
  expect(total.calls).toBe(2)
  expect(series.length).toBeLessThan(8000)
})

/** A database from before counting began */
function old(sql: string) {
  const path = join(dir, 'old.db')
  const migrations = new URL('./migrations/', import.meta.url)
  const files = readdirSync(migrations).filter((f) => f < '025').sort()
  const raw = new DatabaseSync(path)
  for (const file of files) raw.exec(readFileSync(new URL(file, migrations), 'utf8'))
  raw.exec('CREATE TABLE migrations (name TEXT PRIMARY KEY) WITHOUT ROWID')
  for (const file of files) raw.prepare('INSERT INTO migrations VALUES (?)').run(file)
  raw.exec(sql)
  raw.close()
  return openDb(path)
}
const OLD = `
  INSERT INTO ai_sources VALUES ('t', 1), ('u', 1);
  INSERT INTO people (id, name, source) VALUES (2, 'Ada', 't'), (3, 'Ben', 'u');
  INSERT INTO jobs (kind, person_id, status, run_at, tokens, cost) VALUES ('matchmaker', 2, 'done', 0, 1000, 0.5), ('follow-up', 2, 'done', 0, 10, 0.25), ('follow-up', 3, 'queued', 0, 0, 0);
  INSERT INTO chat_usage (model, tokens, cost) VALUES ('m', 200, 0.125), ('m', 0, 0);
  INSERT INTO messages (person_id, channel, body, sent_at, extracted_at) VALUES (2, 't', 'x', '2026-01-01', '2026-01-01'), (3, 'u', 'x', '2026-01-01', '2026-01-01'), (3, 'u', 'x', '2026-01-01', NULL);`

test('what was used before counting began is kept as a total, and never counted twice', () => {
  const live = old(`${OLD} INSERT INTO facts (person_id, kind, value, origin) VALUES (2, 'need', 'x', 'some/model')`)
  expect(readUsage(live, 'ALL').before).toMatchObject({ jobs: 2, answers: 1, tokens: 1210, cost: 0.875, messages: 2 })
  expect(readUsage(live, 'ALL', { source: 't' }).before).toMatchObject({ jobs: 2, answers: 0, cost: 0.75, messages: 1 })
  expect(readUsage(live, 'ALL', { source: 'nobody' }).before).toBeNull()
  // Nobody knows which model that was.
  expect(readUsage(live, 'ALL', { model: 'm' }).before).toBeNull()
  // The same job runs again, now counted. What came before stays what it was.
  live.exec('UPDATE jobs SET tokens = 5000, cost = 9')
  expect(readUsage(live, 'ALL').before).toMatchObject({ cost: 0.875 })
  live.close()
})

test('the demo and an empty database have nothing from before', () => {
  const live = old("INSERT INTO people (id, name, source) VALUES (2, 'Ada', 't'); INSERT INTO messages (person_id, channel, body, sent_at, extracted_at) VALUES (2, 't', 'x', '2026-01-01', '2026-01-01'); INSERT INTO facts (person_id, kind, value, origin) VALUES (2, 'need', 'x', 'demo')")
  expect(readUsage(live, 'ALL').before).toBeNull()
  live.close()
})

const QUERY = `query ($filter: CallFilter) {
  modelUsage(range: ALL, filter: $filter) { since total { calls cost unpriced } previous { calls } groups { stage agent model place source calls ms lastAt } work { stage runs items } series { at calls } medianMs p95Ms people { person { id name } calls tokens cost } reasons { name count } insights before { cost } }
  modelCalls(range: ALL, filter: $filter) { total calls { id person { id name } source cost status reason } } }`
async function ask(of: Db, options = {}, variables = {}) {
  const yoga = createYoga({ schema: buildSchema(of, options), logging: false })
  const res = await yoga.fetch('http://test/graphql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: QUERY, variables }) })
  const { data, errors } = await res.json()
  expect(errors).toBeUndefined()
  return data
}

test('the dashboard sees everyone, and a model neither who is private nor which source is off', async () => {
  call({ person: 2, cost: 1 })
  call({ person: 3, cost: 2 })
  call({ person: 4, source: 'u', cost: 4 })
  const all = await ask(db, { dashboard: true })
  expect(all.modelUsage.people.map((p: any) => p.person.name)).toEqual(['Ben', 'Zoe Zebra', 'Ada Berg'])
  expect(all.modelCalls.calls).toHaveLength(3)

  setSource(db, 'u', false)
  const ai = await ask(forAi(db))
  // The sum stays right, or it would be a wrong answer to "what did it cost".
  expect(ai.modelUsage.total).toEqual({ calls: 3, cost: 7, unpriced: 0 })
  expect(ai.modelUsage.people.map((p: any) => p.person.name)).toEqual(['Ada Berg'])
  expect(ai.modelUsage.groups.map((g: any) => g.source).sort()).toEqual(['private', 't'])
  expect(ai.modelCalls.calls.map((c: any) => c.person?.name ?? null)).toEqual([null, null, 'Ada Berg'])
  expect(JSON.stringify(ai)).not.toMatch(/Zoe|Ben|"u"/)
})

test('the chat gets the same numbers as the page', () => {
  call({ at: new Date().toISOString(), cost: 0.25, input: 90, output: 10 })
  call({ at: new Date().toISOString(), cost: null, place: 'local', model: 'small', status: 'failed', reason: 'slow' })
  expect(costs(forAi(db), 'ALL')).toMatchObject({ dollars: 0.25, calls: 2, total_known_dollars: 0.25, by_model: { m: { dollars: 0.25, tokens: 100 }, small: { dollars: 0, failed: 1 } }, by_place: { local: { calls: 1 } } })
  expect(costs(forAi(db), 'ALL')).not.toHaveProperty('unknown')
})
