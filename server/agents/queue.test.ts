// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { beforeEach, expect, test } from 'vitest'
import { openDb, type Db } from '../db.ts'
import { switchOn } from '../ai/fixtures.ts'
import type { Extractor } from '../ingest/llm.ts'
import { importBatch, runLlm, runRules } from '../ingest/pipeline.ts'
import { claim, countJobs, enqueueExisting, enqueueFor, fail, finish, LEASE_MS, MAX_ATTEMPTS, release, renew } from './queue.ts'

const FREE = { tokens: 0, cost: 0 }
let db: Db
beforeEach(() => {
  db = switchOn(openDb(':memory:'))
  addPeople(db, 3)
})
/** People I have written to. */
function addPeople(db: Db, n: number) {
  for (let i = 1; i <= n; i++) {
    db.prepare('INSERT INTO people (id, name) VALUES (?, ?)').run(i, `P${i}`)
    db.prepare("INSERT INTO messages (person_id, channel, from_me, body, sent_at) VALUES (?, 't', 1, 'hi', '2026-01-01')").run(i)
  }
}
const job = (id = 1) => db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as Record<string, any>

test('a new need or offer queues both agents, a plan only the follow-up, once each', () => {
  for (const kind of ['need', 'offer', 'plan']) enqueueFor(db, 1, kind)
  enqueueFor(db, 2, 'plan')
  enqueueFor(db, 3, 'hobby')
  expect(db.prepare('SELECT kind, person_id AS person FROM jobs ORDER BY id').all()).toEqual([
    { kind: 'matchmaker', person: 1 },
    { kind: 'follow-up', person: 1 },
    { kind: 'follow-up', person: 2 },
  ])
})

test('someone I never wrote to gets a second look, but no match yet', async () => {
  db = switchOn(openDb(':memory:'))
  importBatch(db, batch('pitch', [[false, 'we need partners, can I get 15 minutes of your time?']]))
  runRules(db)
  await runLlm(db, extractor)
  enqueueExisting(db)
  expect(db.prepare('SELECT kind FROM jobs').all()).toEqual([{ kind: 'follow-up' }])
})

test('worker threads never claim the same job', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brain-'))
  try {
    const path = join(dir, 'brain.db')
    const shared = switchOn(openDb(path))
    addPeople(shared, 200)
    for (let i = 1; i <= 200; i++) enqueueFor(shared, i, 'plan')
    const url = (file: string) => JSON.stringify(new URL(file, import.meta.url).href)
    const code = `
      const { parentPort } = require('node:worker_threads')
      ;(async () => {
        const { openDb } = await import(${url('../db.ts')})
        const { claim } = await import(${url('./queue.ts')})
        const db = openDb(${JSON.stringify(path)})
        const ids = []
        for (let job; (job = claim(db)); ) ids.push(job.id)
        parentPort.postMessage(ids)
      })()`
    const claims = await Promise.all(
      Array.from({ length: 4 }, () => new Promise<number[]>((resolve, reject) => {
        new Worker(code, { eval: true }).once('message', resolve).once('error', reject)
      })),
    )
    expect(claims.flat().sort((a, b) => a - b)).toEqual(Array.from({ length: 200 }, (_, i) => i + 1))
    shared.close()
  } finally {
    rmSync(dir, { recursive: true })
  }
})

test('a job whose worker died is picked up when its lease ends, and the old worker can no longer save', () => {
  enqueueFor(db, 1, 'plan', 0)
  const dead = claim(db, 0)!
  expect(claim(db, LEASE_MS - 1)).toBeUndefined()
  renew(db, dead, LEASE_MS - 1)
  expect(claim(db, LEASE_MS)).toBeUndefined()

  const next = claim(db, 2 * LEASE_MS)!
  expect(next).toMatchObject({ id: dead.id, attempts: 2 })
  let saved = 0
  expect(finish(db, dead, FREE, () => saved++)).toBe(false)
  fail(db, dead, FREE, 'too late')
  release(db, dead, FREE)
  expect(job()).toMatchObject({ status: 'running', lease: next.lease, error: null })
  expect(finish(db, next, FREE, () => saved++)).toBe(true)
  expect(saved).toBe(1)
})

test('a job that keeps killing its worker is given up', () => {
  enqueueFor(db, 1, 'plan', 0)
  for (let i = 0; i < MAX_ATTEMPTS; i++) expect(claim(db, i * LEASE_MS)).toBeDefined()
  expect(claim(db, MAX_ATTEMPTS * LEASE_MS)).toBeUndefined()
  expect(job()).toMatchObject({ status: 'failed', error: expect.stringContaining('stopped') })
})

test('failures are retried later and later, then given up with the last error', () => {
  enqueueFor(db, 1, 'plan', 0)
  let now = 0
  const waits: number[] = []
  for (let i = 1; i <= MAX_ATTEMPTS; i++) {
    const claimed = claim(db, now)!
    fail(db, claimed, { tokens: 10, cost: 0.5 }, `boom ${i}`, now)
    if (i === MAX_ATTEMPTS) break
    waits.push(job().run_at - now)
    expect(claim(db, job().run_at - 1)).toBeUndefined()
    now = job().run_at
  }
  expect(waits[1]).toBeGreaterThan(waits[0])
  expect(job()).toMatchObject({ status: 'failed', error: 'boom 3', attempts: 3, tokens: 30, cost: 1.5 })
  expect(claim(db, now + 1e9)).toBeUndefined()

  // Something new about them is worth another try.
  enqueueFor(db, 1, 'plan', 0)
  expect(job()).toMatchObject({ status: 'queued', attempts: 0 })
})

test('news during a run queues it once more, without touching the lease', () => {
  enqueueFor(db, 1, 'plan', 0)
  const running = claim(db, 0)!
  enqueueFor(db, 1, 'plan', 5)
  expect(claim(db, 5)).toBeUndefined()
  finish(db, running, FREE, () => {}, 6)
  expect(countJobs(db)).toEqual({ queued: 1, running: 0, done: 0, failed: 0 })
  finish(db, claim(db, 6)!, FREE, () => {})
  expect(countJobs(db)).toEqual({ queued: 0, running: 0, done: 1, failed: 0 })
})

test('a job stopped on purpose goes back without using up an attempt', () => {
  enqueueFor(db, 1, 'plan', 0)
  release(db, claim(db, 0)!, FREE, 0)
  expect(claim(db, 0)).toMatchObject({ attempts: 1 })
})

test('results and job status are saved together or not at all', () => {
  enqueueFor(db, 1, 'plan', 0)
  const claimed = claim(db, 0)!
  expect(() => finish(db, claimed, FREE, () => { throw new Error('disk full') })).toThrow('disk full')
  expect(job().status).toBe('running')
})

const batch = (person: string, lines: [fromMe: boolean, body: string][]) => ({
  people: [{ source: 't', id: person, name: person }],
  messages: lines.map(([fromMe, body], i) => ({ source: 't', id: `${person}${i}`, personId: person, fromMe, body, sentAt: `2026-01-0${i + 1}T00:00:00Z` })),
  skipped: {},
})
const extractor: Extractor = {
  model: 'fake',
  extract: async (lines) => ({ facts: lines.flatMap((l, line) => (l.text.includes('need') ? [{ kind: 'need', value: l.text, line }] : [])), tokens: 0, cost: 0 }),
}

test('ingesting queues jobs for new facts, and nothing when there is nothing new', async () => {
  db = switchOn(openDb(':memory:'))
  const ingest = async () => {
    importBatch(db, batch('ada', [[false, 'I need a designer for my shop'], [true, 'noted']]))
    importBatch(db, batch('ben', [[false, 'nothing interesting to say here']]))
    runRules(db)
    await runLlm(db, extractor)
    return countJobs(db)
  }
  expect(await ingest()).toMatchObject({ queued: 2 })
  expect(await ingest()).toMatchObject({ queued: 2 })
  for (let next; (next = claim(db)); ) finish(db, next, FREE, () => {})
  expect(await ingest()).toMatchObject({ queued: 0, done: 2 })
})

test('existing data is queued once, and again after new messages', async () => {
  db = switchOn(openDb(':memory:'))
  importBatch(db, batch('chatty', [[true, 'I will send you the notes'], [false, 'great, looking forward to it']]))
  importBatch(db, batch('friend', [[true, 'hello again'], [false, 'which survey tool did you use?']]))
  importBatch(db, batch('spam', [[false, 'buy my product please today']]))
  runRules(db)
  expect(enqueueExisting(db)).toBe(3)
  expect(enqueueExisting(db)).toBe(0)
  for (let next; (next = claim(db)); ) finish(db, next, FREE, () => {})
  expect(enqueueExisting(db)).toBe(0)

  // Everyone once more, and after a stop only those who are left
  const later = '2999-01-01 00:00:00'
  expect(enqueueExisting(db, undefined, null, later)).toBe(3)
  for (let next; (next = claim(db)); ) finish(db, next, FREE, () => {})
  db.exec("UPDATE jobs SET updated_at = '2999-01-02 00:00:00' WHERE id IN (SELECT id FROM jobs LIMIT 2)")
  expect(enqueueExisting(db, undefined, null, later)).toBe(1)
  for (let next; (next = claim(db)); ) finish(db, next, FREE, () => {})

  db.exec("UPDATE jobs SET updated_at = '2026-01-01 00:00:00'")
  await runLlm(db, extractor)
  expect(enqueueExisting(db)).toBe(3)
})

test('what a job used is counted, also if it may not store anything any more', () => {
  const used = { tokens: 10, cost: 0.5 }
  for (const end of [(j: ReturnType<typeof claim>) => finish(db, j!, used, () => { throw new Error('not saved') }), (j: ReturnType<typeof claim>) => fail(db, j!, used, 'x'), (j: ReturnType<typeof claim>) => release(db, j!, used)]) {
    db.exec('DELETE FROM jobs')
    enqueueFor(db, 1, 'plan', 0)
    const slow = claim(db, 0)
    const next = claim(db, LEASE_MS)!
    end(slow)
    expect(db.prepare('SELECT status, lease, tokens, cost FROM jobs').get()).toEqual({ status: 'running', lease: next.lease, ...used })
  }
})

test('news that came in while a worker died on its last try gets a new start', () => {
  enqueueFor(db, 1, 'plan', 0)
  for (let i = 0; i < MAX_ATTEMPTS; i++) claim(db, i * LEASE_MS)
  enqueueFor(db, 1, 'plan', 0)
  expect(claim(db, MAX_ATTEMPTS * LEASE_MS)).toMatchObject({ attempts: 1 })
  // The new run has read the news, so there is no other after it.
  expect(job().rerun).toBe(0)
})

const lookAt = (id: number, status: string | null = null) => db.exec(`
  INSERT INTO insights (id, person_id, title, body, created_by, props) VALUES (${id}, ${id}, 'x', 'x', 'second-look', '${JSON.stringify(status ? { status } : {})}')`)

test('a second look you dismissed does not make somebody worth introducing', () => {
  db.exec('DELETE FROM messages')
  lookAt(1)
  lookAt(2, 'dismissed')
  lookAt(3, 'done')
  for (const id of [1, 2, 3]) enqueueFor(db, id, 'need')
  expect(db.prepare("SELECT person_id AS id FROM jobs WHERE kind = 'matchmaker' ORDER BY 1").all()).toEqual([{ id: 1 }, { id: 3 }])
})

test('jobs of a source that is switched off wait, and go on when it is on again', () => {
  db.exec("UPDATE people SET source = 't'; UPDATE messages SET channel = 't'")
  switchOn(db)
  for (const id of [1, 2, 3]) enqueueFor(db, id, 'plan', 0)
  finish(db, claim(db, 0)!, { tokens: 7, cost: 0.1 }, () => {})
  const running = claim(db, 0)!
  db.exec("UPDATE ai_sources SET allowed = 0 WHERE source = 't'")
  expect(claim(db, 1e12)).toBeUndefined()
  expect(countJobs(db)).toEqual({ queued: 0, running: 0, done: 0, failed: 0 })
  // What was on its way can't be stored, but is counted.
  let saved = false
  expect(finish(db, running, { tokens: 5, cost: 0.2 }, () => (saved = true))).toBe(false)
  expect(saved).toBe(false)
  db.exec("UPDATE ai_sources SET allowed = 1 WHERE source = 't'")
  expect(countJobs(db)).toEqual({ queued: 2, running: 0, done: 1, failed: 0 })
  expect(job(2)).toMatchObject({ status: 'queued', attempts: 0, tokens: 5, lease: null })
  expect(claim(db, 1e12)).toMatchObject({ attempts: 1 })
})
