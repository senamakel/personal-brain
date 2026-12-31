// @vitest-environment node
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { openDb, type Db } from '../db.ts'
import { switchOn } from '../ai/fixtures.ts'
import { createEmbedder } from './client.ts'
import { embedConfig } from './config.ts'
import { countDocuments, embedDocuments } from './embed.ts'
import { nearest } from './index-cache.ts'
import { meaningSearch, search, searchDocuments, snippetOf } from './search.ts'

let db: Db
/** What the fake service answers. Texts about money point one way, everything else another. */
let answer: (input: string[], body: any) => Response | Promise<Response>
let requests: { url: string; headers: Record<string, string>; body: any }[]
const vectorOf = (text: string) => (/fund|money|invest/i.test(text) ? [3, 0.1 * (text.length % 7), 0] : [0, 1, text.length % 5])
const reply = (input: string[]) => Response.json({ data: input.map((t, index) => ({ index, embedding: vectorOf(t) })), usage: { total_tokens: input.length, cost: 0.001 } })

beforeEach(() => {
  db = switchOn(openDb(':memory:'))
  requests = []
  answer = reply
  vi.stubGlobal('fetch', async (url: string, init: any) => {
    const body = JSON.parse(init.body)
    requests.push({ url, headers: init.headers, body })
    return answer(body.input, body)
  })
  // No waiting between attempts.
  vi.spyOn(Math, 'random').mockReturnValue(-0.499)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

const LOCAL = { EMBED_BASE_URL: 'http://local/v1', EMBED_MODEL: 'fake' }
const embedder = (env: object = LOCAL) => createEmbedder(embedConfig(env as NodeJS.ProcessEnv)!)
const add = (body: string, { db: to = db, tokens = 10, scope = 't', kind = 'conversation' } = {}) =>
  Number(to.prepare('INSERT INTO documents (key, kind, scope, title, body, hash, tokens) VALUES (?1, ?2, ?3, ?1, ?1, ?1, ?4)').run(body, kind, scope, tokens).lastInsertRowid)
const vectors = () => db.prepare('SELECT document_id AS id, model, dimensions FROM vectors ORDER BY 1').all()

test('keys, privacy settings and where texts go', async () => {
  await embedder({ OPENROUTER_API_KEY: 'k' }).embed(['x']).catch(() => {})
  await embedder({ OPENROUTER_API_KEY: 'k', ...LOCAL }).embed(['x'])
  await embedder({ OPENROUTER_API_KEY: 'k', LLM_API_KEY: 'llm', LLM_BASE_URL: 'http://mine/v1/' }).embed(['x']).catch(() => {})
  await embedder({ OPENROUTER_API_KEY: 'k', LLM_API_KEY: 'llm', LLM_BASE_URL: 'http://mine/v1', ...LOCAL }).embed(['x'])
  const [open, local, sameAsLlm, other] = requests
  expect(open.url).toBe('https://openrouter.ai/api/v1/embeddings')
  expect(open.headers).toEqual({ 'content-type': 'application/json', authorization: 'Bearer k' })
  expect(open.body).toMatchObject({ model: 'qwen/qwen3-embedding-8b', dimensions: 1024, provider: { data_collection: 'deny', zdr: true, require_parameters: true } })
  expect(local).toMatchObject({ url: 'http://local/v1/embeddings', headers: { 'content-type': 'application/json' } })
  expect(local.headers).not.toHaveProperty('authorization')
  expect(Object.keys(local.body).sort()).toEqual(['input', 'model'])
  // Whoever moved the LLM to their own server gets that one, not OpenRouter.
  expect(sameAsLlm).toMatchObject({ url: 'http://mine/v1/embeddings', headers: { authorization: 'Bearer llm' } })
  expect(other.headers).not.toHaveProperty('authorization')
  expect(embedConfig({})).toBeNull()
  expect(() => embedConfig({ ...LOCAL, EMBED_DIMENSIONS: 'many' })).toThrow('EMBED_DIMENSIONS')
})

test('batches are limited by count and by tokens, and stay within one source', async () => {
  for (let i = 0; i < 70; i++) add(`small ${i}`)
  for (let i = 0; i < 3; i++) add(`large ${i}`, { tokens: 2_500, scope: 'u' })
  expect(await embedDocuments(db, embedder())).toMatchObject({ saved: 73, failed: 0, remaining: 0, tokens: 73 })
  expect(requests.map((r) => r.body.input.length).sort((a, b) => a - b)).toEqual([1, 2, 6, 64])
})

test('answers out of order end up with the right text', async () => {
  const [money, other] = [add('money'), add('sailing')]
  answer = async (input) => {
    const body = (await reply(input).json()) as any
    return Response.json({ ...body, data: body.data.reverse() })
  }
  await embedDocuments(db, embedder())
  expect(nearest(db, embedder(), Float32Array.from([1, 0, 0]), 1)).toEqual([money])
  expect(nearest(db, embedder(), Float32Array.from([0, 1, 0]), 1)).toEqual([other])
})

test('wrong counts, indexes and lengths are never saved', async () => {
  const wrong: ((data: any[]) => any)[] = [
    (d) => d.slice(1),
    (d) => d.map((x) => ({ ...x, index: 0 })),
    (d) => d.map(({ embedding }) => ({ embedding })),
    (d) => d.map((x, i) => ({ ...x, embedding: i ? [1, 2] : x.embedding })),
    (d) => d.map((x) => ({ ...x, embedding: [0, 0, 0] })),
    (d) => d.map((x) => ({ ...x, embedding: [1, null, 0] })),
    () => undefined,
  ]
  add('one')
  add('two')
  for (const change of wrong) {
    answer = async (input) => Response.json({ data: change(((await reply(input).json()) as any).data) })
    expect(await embedDocuments(db, embedder())).toMatchObject({ saved: 0, failed: 2, remaining: 2 })
    expect(vectors()).toEqual([])
  }
})

test('429 and 5xx are tried again, a bad key stops everything', async () => {
  for (let i = 0; i < 200; i++) add(`text ${i}`)
  const problems = [429, 503]
  answer = (input) => (problems.length ? new Response('{}', { status: problems.shift() }) : reply(input))
  expect(await embedDocuments(db, embedder(), { limit: 64, concurrency: 1 })).toMatchObject({ saved: 64, failed: 0, remaining: 136 })
  expect(requests).toHaveLength(3)

  requests = []
  answer = () => Response.json({ error: { message: 'bad key' } }, { status: 401 })
  expect(await embedDocuments(db, embedder(), { concurrency: 1 })).toMatchObject({ saved: 0, error: expect.stringContaining('bad key') })
  expect(requests).toHaveLength(1)
})

test('one bad text does not take the others down', async () => {
  for (let i = 0; i < 20; i++) add(i === 7 ? 'BAD' : `text ${i}`)
  answer = (input) => (input.includes('BAD') ? Response.json({ error: { message: 'cannot read this' } }, { status: 400 }) : reply(input))
  expect(await embedDocuments(db, embedder())).toMatchObject({ saved: 19, failed: 1, remaining: 1, error: expect.stringContaining('cannot read this') })
  expect(requests.length).toBeLessThan(12)
})

test('only new and changed documents are sent, and another model starts over', async () => {
  const [a, b] = [add('one'), add('two')]
  await embedDocuments(db, embedder())
  await embedDocuments(db, embedder())
  expect(requests).toHaveLength(1)
  db.prepare("UPDATE documents SET body = 'three', hash = 'three' WHERE id = ?").run(b)
  expect(vectors()).toEqual([{ id: a, model: 'fake', dimensions: 3 }])
  await embedDocuments(db, embedder())
  expect(requests[1].body.input).toEqual(['three'])

  const other = embedder({ ...LOCAL, EMBED_MODEL: 'other' })
  expect(nearest(db, other, Float32Array.from([1, 0, 0]), 5)).toEqual([])
  expect(countDocuments(db, other)).toMatchObject([{ documents: 2, vectors: 0 }])
  await embedDocuments(db, other, { limit: 1 })
  // Half done: each model only sees its own.
  expect(nearest(db, other, Float32Array.from([1, 0, 0]), 5)).toHaveLength(1)
  expect(nearest(db, embedder(), Float32Array.from([1, 0, 0]), 5)).toHaveLength(1)
  await embedDocuments(db, other)
  expect(vectors()).toMatchObject([{ model: 'other' }, { model: 'other' }])
})

test('a document removed while it was on its way does not come back', async () => {
  add('a note about to become private')
  answer = (input) => {
    db.exec("DELETE FROM documents; INSERT INTO documents (id, key, kind, title, body, hash, tokens) VALUES (1, 'x', 'note', 'x', 'x', 'x', 1)")
    return reply(input)
  }
  expect(await embedDocuments(db, embedder())).toMatchObject({ saved: 0, skipped: 1 })
  expect(vectors()).toEqual([])
})

test('the copy in memory follows changes by another connection', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brain-'))
  try {
    const [here, there] = [switchOn(openDb(join(dir, 'b.db'))), switchOn(openDb(join(dir, 'b.db')))]
    const id = add('money', { db: here })
    await embedDocuments(here, embedder())
    const find = () => nearest(here, embedder(), Float32Array.from([1, 0, 0]), 5)
    expect(find()).toEqual([id])
    const second = add('fund', { db: there })
    await embedDocuments(there, embedder())
    expect(find().sort()).toEqual([id, second])
    there.prepare('DELETE FROM documents WHERE id = ?').run(id)
    expect(find()).toEqual([second])
    here.close()
    there.close()
  } finally {
    rmSync(dir, { recursive: true })
  }
})

test('search finds by meaning what words miss, and names by words', async () => {
  const [fund, zelda] = [add('Looking to invest this year'), add('Zelda went sailing')]
  for (let i = 0; i < 40; i++) add(`we need some money talk ${i}`)
  await embedDocuments(db, embedder())
  const hits = await search(db, { query: 'who has capital, money', limit: 50 }, embedder())
  expect(hits.find((h) => h.id === fund)).toMatchObject({ byMeaning: true, byWords: false })
  expect((await search(db, { query: 'Zelda' }, embedder()))[0]).toMatchObject({ id: zelda, byWords: true, byMeaning: true, score: 1 })
  expect((await search(db, { query: 'invested', scope: 'other' }, embedder()))).toEqual([])
  expect((await search(db, { query: 'invested', kinds: ['note'] }, embedder()))).toEqual([])
})

test('without vectors, a key or an answer, words alone are used', async () => {
  const id = add('Looking to invest this year')
  expect(meaningSearch(db, { OPENROUTER_API_KEY: 'k' })).toBeNull()
  vi.stubEnv('OPENROUTER_API_KEY', 'k')
  // Nothing was ever embedded, so the query stays here.
  expect(await search(db, { query: 'investing "OR (' })).toMatchObject([{ id, byWords: true, byMeaning: false }])
  expect(requests).toHaveLength(0)

  await embedDocuments(db, embedder())
  expect(meaningSearch(db, LOCAL as any)).not.toBeNull()
  expect(meaningSearch(db, {})).toBeNull()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  answer = () => new Response('down', { status: 503 })
  requests = []
  expect(await search(db, { query: 'investors' }, embedder())).toMatchObject([{ id, byWords: true, byMeaning: false }])
  expect(requests).toHaveLength(1)
})

test('a query is sent once, as a query, and without contact details', async () => {
  add('money')
  await embedDocuments(db, embedder())
  const qwen = embedder({ ...LOCAL, EMBED_MODEL: 'qwen3-embedding:8b' })
  requests = []
  for (let i = 0; i < 2; i++) await search(db, { query: 'Did ada@secret.example call from +49 170 1234567 about money?' }, qwen)
  await search(db, { query: 'ada@secret.example' }, qwen)
  expect(requests).toHaveLength(1)
  expect(requests[0].body.input[0]).toMatch(/^Instruct: .*\nQuery: Did \[email\] call from \[phone\] about money\?$/)
})

test('snippets show the part that fits', () => {
  const body = `# Chat with Ada\n\n**Ada** 2026-01-01\n> Hello there\n\n**Me** 2026-01-02\n> ${'filler '.repeat(60)}we need designers now`
  expect(snippetOf(body, ['designer'])).toMatch(/^….*we need designers now$/)
  expect(snippetOf(body, ['hello'])).toBe('Ada: Hello there')
  // A greeting says less than what comes after it.
  expect(snippetOf(body, ['nothing'])).toMatch(/^Me: filler/)
  expect(searchDocuments(db, { query: '  ' })).toEqual([])
})

test('pnpm embed: a dry run sends nothing, then it embeds and can be continued', async () => {
  vi.unstubAllGlobals()
  const dir = mkdtempSync(join(tmpdir(), 'brain-'))
  let asked = 0
  const server = createServer(async (req, res) => {
    let text = ''
    for await (const chunk of req) text += chunk
    asked++
    res.end(await reply(JSON.parse(text).input).text())
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const run = (...args: string[]) =>
    new Promise<{ code: number | null; output: string }>((resolve) => {
      const env = { PATH: process.env.PATH, BRAIN_DB: join(dir, 'brain.db'), SUPERBRAIN_CONFIG: join(dir, 'config.json'), EMBED_MODEL: 'fake', EMBED_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1` }
      const child = spawn(process.execPath, [fileURLToPath(new URL('./cli.ts', import.meta.url)), ...args], { env })
      let output = ''
      child.stdout.on('data', (d) => (output += d))
      child.stderr.on('data', (d) => (output += d))
      child.on('exit', (code) => resolve({ code, output }))
    })
  try {
    const file = switchOn(openDb(join(dir, 'brain.db')))
    file.exec(`INSERT INTO people (id, name, source, role) VALUES (1, 'Ada', 't', 'Founder'), (2, 'Ben', 't', 'Designer');
      INSERT INTO messages (person_id, channel, body, sent_at) VALUES (1, 't', '<p>We are raising money for a lab</p>', '2026-01-01')`)
    expect(await run('--dry-run')).toMatchObject({ code: 0, output: expect.stringContaining('Would send 3 documents') })
    expect(asked).toBe(0)
    expect((await run('--limit', '1')).output).toContain('2 still waiting')
    expect((await run()).output).toContain('Embedded 2 documents with fake')
    expect(await run()).toMatchObject({ code: 0, output: expect.stringContaining('Everything is embedded') })
    expect(asked).toBe(2)
    file.close()
  } finally {
    server.close()
    rmSync(dir, { recursive: true })
  }
}, 20_000)

const refuse = (status: number, message: string, metadata?: object) => Response.json({ error: { message, metadata } }, { status })

test('a flagged text only loses its own vector, a spent budget or unknown model stops everything', async () => {
  for (let i = 0; i < 9; i++) add(`text ${i}`)
  const bad = add('flagged text')
  answer = (input) => (input.some((t) => t.includes('flagged')) ? refuse(403, 'Your input was flagged', { reasons: ['x'] }) : reply(input))
  expect(await embedDocuments(db, embedder())).toMatchObject({ saved: 9, failed: 1, remaining: 1 })
  expect(vectors().map((v) => v.id)).not.toContain(bad)
  for (const [status, message] of [[403, 'Budget limit exceeded'], [400, 'x is not a valid model ID'], [404, 'Nobody has it']] as const) {
    requests = []
    answer = () => refuse(status, message)
    for (let i = 0; i < 200; i++) add(`${message} ${i}`)
    expect((await embedDocuments(db, embedder(), { concurrency: 1 })).saved).toBe(0)
    expect(requests).toHaveLength(1)
  }
})

test('vectors that arrive while something else writes are saved, not paid for again', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brain-'))
  const file = switchOn(openDb(join(dir, 'brain.db')))
  const other = openDb(join(dir, 'brain.db'))
  try {
    add('one', { db: file })
    switchOn(file)
    file.exec('PRAGMA busy_timeout = 0')
    answer = (input) => {
      other.exec('BEGIN IMMEDIATE')
      setTimeout(() => other.exec('COMMIT'), 400)
      return reply(input)
    }
    expect(await embedDocuments(file, embedder())).toMatchObject({ saved: 1, failed: 0, skipped: 0, remaining: 0 })
    expect(requests).toHaveLength(1)
  } finally {
    file.close()
    other.close()
    rmSync(dir, { recursive: true })
  }
})

test('a word nobody ever wrote does not hide the others', () => {
  const id = add('Marisol knows about pottery')
  for (let i = 0; i < 40; i++) add(`filler text ${i}`)
  const found = (query: string) => searchDocuments(db, { query }, embedder(), new Float32Array([1, 0, 0])).map((h) => h.id)
  expect(found('Marisol kubernetes')).toEqual([id])
  expect(found('kubernetes')).toEqual([])
})
