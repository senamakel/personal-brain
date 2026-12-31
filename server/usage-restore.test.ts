// @vitest-environment node
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { switchOn } from './ai/fixtures.ts'
import { openDb, type Db } from './db.ts'
import { readUsage } from './usage-page.ts'
import { keepRestoring, restoreUsage } from './usage-restore.ts'

let db: Db
let server: Server
let env: NodeJS.ProcessEnv
let status = 200
let asked: URLSearchParams[]
const call = (id: number, metadata: object, more: object = {}) => ({
  id: `o${id}`, traceId: `t${id}`, name: 'matchmaker', model: 'm', level: 'DEFAULT', startTime: `2026-02-0${id}T10:00:00.000Z`, endTime: `2026-02-0${id}T10:00:01.500Z`,
  usageDetails: { input: 90, output: 10, total: 100 }, totalCost: 0.2, metadata: { stage: 'agents', source: 'linkedin', costReported: true, ...metadata }, ...more,
})
const PAGES = [
  [call(1, { jobId: 1, personId: 2 }), call(2, { stage: 'extract', personId: 2 }, { name: 'fact-extractor' })],
  [call(3, { jobId: 1, personId: 99 }, { level: 'ERROR', statusMessage: 'HTTP 429 about Ada' }), call(4, { stage: 'chat', source: 'chat', chatUsageId: 1 }, { level: 'WARNING', statusMessage: 'Stopped' }), call(5, { stage: 'something else' })],
]

beforeEach(async () => {
  db = switchOn(openDb(':memory:'))
  db.exec(`
    INSERT INTO people (id, name, source) VALUES (2, 'Ada', 'linkedin');
    INSERT INTO messages (person_id, channel, body, sent_at, extracted_at) VALUES (2, 'linkedin', 'x', '2026-01-01', '2026-01-01 10:00:00'), (2, 'linkedin', 'x', '2026-01-01', '2026-02-02 10:00:05'), (2, 'linkedin', 'x', '2026-01-01', '2026-02-02 10:00:05');
    INSERT INTO usage_before (source, jobs, answers, tokens, cost, messages) VALUES ('linkedin', 3, 0, 1000, 5, 3), ('chat', 0, 1, 100, 0.2, 0);`)
  status = 200
  asked = []
  server = createServer((req, res) => {
    const { searchParams } = new URL(req.url!, 'http://x')
    asked.push(searchParams)
    const page = Number(searchParams.get('cursor') ?? 0)
    res.writeHead(status).end(JSON.stringify({ data: PAGES[page] ?? [], meta: { cursor: page + 1 < PAGES.length ? String(page + 1) : null } }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  env = { OPENROUTER_API_KEY: 'k', BRAIN_LANGFUSE_PUBLIC_KEY: 'pk', BRAIN_LANGFUSE_SECRET_KEY: 'sk', BRAIN_LANGFUSE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }
})
afterEach(() => {
  server.closeAllConnections()
  server.close()
  if (db.isOpen) db.close()
})

test('calls from before counting began come back by day and model, and leave the total from before', async () => {
  expect(readUsage(db, 'ALL', null).total.calls).toBe(0)
  expect(await restoreUsage(db, env)).toBe(4)
  const usage = readUsage(db, 'ALL', null)
  expect(usage.since).toBe('2026-02-01T10:00:00.000Z')
  expect(usage.total).toMatchObject({ calls: 4, failed: 1, stopped: 1, inputTokens: 360, outputTokens: 40 })
  expect(usage.total.cost).toBeCloseTo(0.8)
  expect(usage.reasons).toEqual([{ name: 'busy', count: 1 }])
  expect(usage.work.find((w) => w.stage === 'extract')).toMatchObject({ runs: 1, items: 2 })
  // Two of three jobs and 800 tokens were never traced.
  expect(usage.before).toMatchObject({ jobs: 2, answers: 0, tokens: 800, messages: 1 })
  expect(usage.before!.cost).toBeCloseTo(4.6)
  // No text of a service ends up in the table, and somebody who is gone leaves no broken reference.
  expect(JSON.stringify(db.prepare('SELECT * FROM model_calls').all())).not.toContain('Ada')
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
})

test('it happens once, and never counts a call twice', async () => {
  db.exec("INSERT INTO model_calls (at, stage, agent, model, place, source, run, ms, status) VALUES ('2026-02-03T10:00:00.000Z', 'agents', 'a', 'm', 'openrouter', 'linkedin', 'r', 1, 'done')")
  expect(await restoreUsage(db, env)).toBe(2)
  expect(asked[0].get('toStartTime')).toBe('2026-02-03T10:00:00.000Z')
  expect(await restoreUsage(db, env)).toBeNull()
  expect(readUsage(db, 'ALL', null).total.calls).toBe(3)
})

test('without Langfuse nothing happens, and while it is starting it is tried again', async () => {
  expect(await restoreUsage(db, {})).toBeNull()
  status = 503
  const trying = keepRestoring(db, env, 5)
  await expect.poll(() => asked.length).toBeGreaterThan(1)
  expect(db.prepare('SELECT * FROM usage_restored').all()).toEqual([])
  status = 200
  await trying
  expect(readUsage(db, 'ALL', null).total.calls).toBe(4)
})
