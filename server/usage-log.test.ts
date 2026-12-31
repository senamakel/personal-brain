// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { KeptPrivate } from './ai/model-fetch.ts'
import { openDb, type Db } from './db.ts'
import { createEmbedder } from './documents/client.ts'
import { embedConfig } from './documents/config.ts'
import { embedQuery } from './documents/search.ts'
import { createExtractor } from './ingest/llm.ts'
import { mergePeople } from './ingest/people.ts'
import { OPENROUTER } from './llm-config.ts'
import { flushTraces, keepCalls, startTrace, startTracing } from './tracing.ts'
import { placeOf, reasonOf, recordUsage } from './usage-log.ts'

const online = { OPENROUTER_API_KEY: 'k', LLM_MODEL: 'online/model' }
const local = { LLM_BASE_URL: 'http://127.0.0.1:11434/v1', LLM_MODEL: 'small', EMBED_MODEL: 'tiny' }
const info = { stage: 'agents', source: 't', personId: 2 } as const

let dir: string
let db: Db
let stop: () => void
const rows = () => db.prepare('SELECT * FROM model_calls ORDER BY id').all() as Record<string, any>[]

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brain-usage-'))
  db = openDb(join(dir, 'brain.db'))
  db.exec("INSERT INTO people (id, name, source) VALUES (2, 'Ada', 't'), (3, 'Ada B', 't')")
  stop = recordUsage(db, online)
})
afterEach(() => {
  stop()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  if (db.isOpen) db.close()
  rmSync(dir, { recursive: true, force: true })
})

test('a call is written down with everything but its texts, without Langfuse', () => {
  expect(startTracing({}, {})).toBe(false)
  const trace = startTrace('matchmaker', { ...info, items: 3 })
  const critic = trace.agent('matchmaker').agent('critic')
  critic.call({ model: 'online/model', input: 'a secret question' }).done({ output: 'a secret answer', inputTokens: 100, outputTokens: 20, cost: 0.0025 })
  trace.end()
  const [row] = rows()
  expect(row).toMatchObject({ stage: 'agents', agent: 'critic', model: 'online/model', place: 'openrouter', source: 't', person_id: 2, items: 3, input_tokens: 100, output_tokens: 20, cost: 0.0025, status: 'done', reason: null })
  expect(row.at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/)
  expect(JSON.stringify(row)).not.toContain('secret')
})

test('all calls of one piece of work belong together, and the next one is another', () => {
  for (let i = 0; i < 2; i++) {
    const trace = startTrace('matchmaker', info)
    trace.agent('matchmaker').call({ model: 'm', input: '' }).done({})
    trace.agent('critic').call({ model: 'm', input: '' }).done({})
  }
  const runs = rows().map((r) => r.run)
  expect(runs[0]).toBe(runs[1])
  expect(runs[2]).toBe(runs[3])
  expect(runs[0]).not.toBe(runs[2])
})

test('a failed call keeps its cost and the kind of problem, never what the service said', () => {
  startTrace('x', info).call({ model: 'm', input: '' }).fail(new Error('HTTP 400: could not read "Ada is ill"'), { inputTokens: 40, cost: 0.001 })
  expect(rows()[0]).toMatchObject({ status: 'failed', reason: 'refused', input_tokens: 40, cost: 0.001 })
  expect(JSON.stringify(rows())).not.toContain('ill')
})

test('stopping on purpose is not a failure', () => {
  const trace = startTrace('x', info)
  trace.call({ model: 'm', input: '' }).fail(new DOMException('Stopped', 'AbortError'))
  trace.call({ model: 'm', input: '' }).fail(new KeptPrivate())
  // Whatever is thrown, even nothing, it is counted as gone wrong.
  trace.call({ model: 'm', input: '' }).fail(undefined)
  expect(rows().map((r) => [r.status, r.reason])).toEqual([['stopped', null], ['stopped', null], ['failed', 'unusable']])
})

test.each([
  [Object.assign(new Error('x'), { status: 401 }), 'key'], [new Error('Embedding failed (HTTP 402): x'), 'money'], [new Error('LLM failed (HTTP 404)'), 'model'], [new Error('HTTP 400'), 'refused'],
  [Object.assign(new Error('403 status code'), { status: 403 }), 'key'], [new Error('Embedding failed (HTTP 403): Your input was flagged'), 'refused'], [new Error('LLM request failed (HTTP 403): Key limit exceeded'), 'money'],
  [Object.assign(new Error('403'), { status: 403, error: { message: 'No', metadata: { flagged_input: 'x' } } }), 'refused'], [Object.assign(new Error('LLM request failed (HTTP 403): No'), { problem: 'refused' }), 'refused'],
  [Object.assign(new Error('403'), { status: 403, error: { message: 'Not now', metadata: { limit_source: 'key' } } }), 'money'], [new Error('LLM request failed (HTTP 400): x/y is not a valid model ID'), 'model'],

  [Object.assign(new Error('x'), { status: 429 }), 'busy'], [new Error('HTTP 503'), 'service'], [new Error('HTTP 504'), 'slow'], [new DOMException('The operation timed out', 'TimeoutError'), 'slow'],
  [new TypeError('fetch failed', { cause: new Error('connect ECONNREFUSED 127.0.0.1:11434') }), 'unreachable'], [new SyntaxError('Unexpected token'), 'unusable'], ['text', 'unusable'], [null, 'unusable'],
])('%s is told apart as %s', (error, reason) => expect(reasonOf(error)).toBe(reason))

test('it knows a model on this computer from one on the internet', () => {
  expect(placeOf('extract', 'online/model', online)).toBe('openrouter')
  expect(placeOf('embed', 'any', online)).toBe('openrouter')
  expect(placeOf('chat', 'small', local)).toBe('local')
  expect(placeOf('search', 'tiny', local)).toBe('local')
  expect(placeOf('agents', 'x', { ...local, LLM_BASE_URL: 'https://models.example/v1' })).toBe('remote')
  // Reading here, searching there: the agents use both.
  const mixed = { ...local, EMBED_BASE_URL: OPENROUTER, OPENROUTER_API_KEY: 'k' }
  expect(placeOf('agents', 'small', mixed)).toBe('local')
  expect(placeOf('agents', 'tiny', mixed)).toBe('openrouter')
  expect(placeOf('chat', 'tiny', mixed)).toBe('openrouter')
  // Broken settings never break a call.
  expect(placeOf('embed', 'x', { ...online, EMBED_DIMENSIONS: 'many' })).toBe('remote')
})

test('no price is not the same as free', () => {
  const save = (env: NodeJS.ProcessEnv, cost?: number) => {
    stop()
    stop = recordUsage(db, env)
    startTrace('x', info).call({ model: 'm', input: '' }).done({ cost })
    return rows().at(-1)!.cost
  }
  expect(save(online, 0)).toBe(0)
  expect(save(online)).toBeNull()
  expect(save(local, 0)).toBeNull()
  // Our embedder turns a missing price into 0.
  expect(save({ ...local, LLM_BASE_URL: 'https://models.example/v1' }, 0)).toBeNull()
  expect(save({ ...local, LLM_BASE_URL: 'https://models.example/v1' }, 0.5)).toBe(0.5)
})

test('numbers that make no sense become 0 or unknown', () => {
  startTrace('x', { ...info, items: NaN }).call({ model: 'm', input: '' }).done({ inputTokens: -5, outputTokens: 1.6, cost: NaN })
  expect(rows()[0]).toMatchObject({ items: 0, input_tokens: 0, output_tokens: 2, cost: null })
})

test('an extraction is counted with its tokens and price', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ choices: [{ message: { content: '{"facts": []}' } }], usage: { prompt_tokens: 40, completion_tokens: 2, cost: 0.001 } }))
  await createExtractor(online)!.extract([1, 2].map(() => ({ fromMe: false, sentAt: '2026-01-01', text: 'Hi' })), startTrace('fact-extractor', { stage: 'extract', source: 't', personId: 2, items: 2 }))
  expect(rows()).toMatchObject([{ stage: 'extract', agent: 'fact-extractor', model: 'online/model', items: 2, input_tokens: 40, output_tokens: 2, cost: 0.001 }])
})

test('a search by meaning is counted once, as its answer is kept', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ data: [{ index: 0, embedding: [1, 0] }], usage: { total_tokens: 7, cost: 0.00001 } }))
  const embedder = createEmbedder({ ...embedConfig(online)!, dimensions: 2 })
  for (let i = 0; i < 2; i++) await embedQuery(embedder, 'somebody who counts', startTrace('search', { stage: 'search', source: 'all' }))
  expect(rows()).toMatchObject([{ stage: 'search', agent: 'search', person_id: null, input_tokens: 7, cost: 0.00001 }])
})

test('a person who is gone or merged leaves the numbers right', () => {
  const trace = startTrace('x', { ...info, personId: 99 })
  trace.call({ model: 'm', input: '' }).done({ cost: 1 })
  startTrace('x', { ...info, personId: 2 }).call({ model: 'm', input: '' }).done({ cost: 2 })
  mergePeople(db, 2, 3)
  expect(rows().map((r) => [r.person_id, r.cost])).toEqual([[null, 1], [3, 2]])
  db.exec('DELETE FROM people WHERE id = 3')
  expect(rows().map((r) => [r.person_id, r.cost])).toEqual([[null, 1], [null, 2]])
})

test('while the database is locked calls wait, and none is lost or written twice', () => {
  vi.useFakeTimers()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  db.exec('PRAGMA busy_timeout = 0')
  const other = new DatabaseSync(join(dir, 'brain.db'))
  other.exec('BEGIN IMMEDIATE')
  const trace = startTrace('x', info)
  for (let i = 0; i < 3; i++) trace.call({ model: `m${i}`, input: '' }).done({})
  expect(rows()).toHaveLength(0)
  other.exec('COMMIT')
  other.close()
  vi.advanceTimersByTime(2_100)
  expect(rows().map((r) => r.model)).toEqual(['m0', 'm1', 'm2'])
  vi.advanceTimersByTime(10_000)
  expect(rows()).toHaveLength(3)
  // Said once, not for every call.
  expect(warn).toHaveBeenCalledTimes(1)
})

test('what still waits is written before the program ends', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  db.exec('PRAGMA busy_timeout = 0')
  const other = new DatabaseSync(join(dir, 'brain.db'))
  other.exec('BEGIN IMMEDIATE')
  startTrace('x', info).call({ model: 'm', input: '' }).done({})
  other.exec('ROLLBACK')
  other.close()
  await flushTraces()
  expect(rows()).toHaveLength(1)
})

test('a counter that is broken never breaks a call', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  db.close()
  const call = startTrace('x', info).call({ model: 'm', input: '' })
  expect(() => call.done({ cost: 1 })).not.toThrow()
  const bad = () => {
    throw new Error('no')
  }
  keepCalls({ add: bad, flush: bad })
  expect(() => startTrace('x', info).call({ model: 'm', input: '' }).fail(new Error('x'))).not.toThrow()
  await expect(flushTraces()).resolves.not.toThrow()
  expect(warn).toHaveBeenCalled()
})

test('programs that write at the same time lose nothing', () => {
  const others = Array.from({ length: 3 }, () => openDb(join(dir, 'brain.db')))
  for (let i = 0; i < 90; i++) {
    stop()
    stop = recordUsage([db, ...others][i % 4], online)
    startTrace('x', info).call({ model: 'm', input: '' }).done({ inputTokens: 1 })
  }
  expect(rows()).toHaveLength(90)
  for (const other of others) other.close()
})

test('nothing is counted when nobody asked for it', () => {
  stop()
  startTrace('x', info).call({ model: 'm', input: '' }).done({})
  expect(rows()).toHaveLength(0)
})
