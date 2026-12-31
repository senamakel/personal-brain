// @vitest-environment node
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { switchOn } from './ai/fixtures.ts'
import { openDb, type Db } from './db.ts'

// The real programs, one after another and side by side, against a model that only pretends. Whatever it was asked has to be in model_calls.

let dir: string
let db: Db
let model: Server
let env: NodeJS.ProcessEnv
let asked: { embeddings: number; completions: number }
let status: number
const TOKENS = { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 }

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'brain-programs-'))
  asked = { embeddings: 0, completions: 0 }
  status = 200
  model = createServer(async (req, res) => {
    let text = ''
    for await (const chunk of req) text += chunk
    const body = JSON.parse(text)
    const json = (value: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value))
    if (req.url!.endsWith('/embeddings')) {
      asked.embeddings++
      return json({ data: body.input.map((_: string, index: number) => ({ index, embedding: [1, index % 5, 1] })), usage: TOKENS })
    }
    asked.completions++
    if (status !== 200) return json({ error: { message: 'No model like that, said about Ada' } })
    const content = body.response_format ? '{"facts":[{"kind":"need","value":"A designer","line":1}]}' : 'Nothing more.'
    if (!body.stream) return json({ id: 'x', object: 'chat.completion', model: 'tiny', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: TOKENS })
    const chunks = [{ choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }] }, { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }, { choices: [], usage: TOKENS }]
    res.writeHead(200, { 'content-type': 'text/event-stream' }).end([...chunks.map((c) => JSON.stringify({ id: 'x', object: 'chat.completion.chunk', model: 'tiny', ...c })), '[DONE]'].map((l) => `data: ${l}\n\n`).join(''))
  })
  await new Promise<void>((resolve) => model.listen(0, '127.0.0.1', resolve))
  env = {
    PATH: process.env.PATH, HOME: dir, BRAIN_DB: join(dir, 'brain.db'), SUPERBRAIN_CONFIG: join(dir, 'config.json'), UPDATE_CHECK: 'off',
    LLM_BASE_URL: `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`, LLM_MODEL: 'tiny', EMBED_MODEL: 'tiny-embed',
  }
  db = switchOn(openDb(env.BRAIN_DB), 't')
  const person = db.prepare("INSERT INTO people (id, name, source, external_id) VALUES (?, ?, 't', ?)")
  const message = db.prepare("INSERT INTO messages (person_id, channel, from_me, body, sent_at) VALUES (?, 't', ?, ?, ?)")
  for (let id = 2; id < 12; id++) {
    person.run(id, `Person ${id}`, `p${id}`)
    for (let n = 0; n < 4; n++) message.run(id, n % 2, `I am looking for a designer for project number ${id}, do you know anyone? Part ${n}`, new Date(Date.now() - (10 - n) * 86_400_000).toISOString())
  }
})
afterEach(() => {
  db.close()
  model.closeAllConnections()
  model.close()
  rmSync(dir, { recursive: true, force: true })
})

const start = (file: string, ...args: string[]) => {
  const child = spawn(process.execPath, [fileURLToPath(new URL(file, import.meta.url)), ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => (output += chunk))
  return { child, output: () => output, done: new Promise<number | null>((resolve) => child.on('close', resolve)) }
}
async function run(file: string, ...args: string[]) {
  const program = start(file, ...args)
  const code = await program.done
  return { code, output: program.output() }
}
const rows = (where = '1') => db.prepare(`SELECT * FROM model_calls WHERE ${where} ORDER BY id`).all() as Record<string, any>[]

test('reading, indexing and looking for opportunities all arrive in the count, with several workers at once', { timeout: 90_000 }, async () => {
  const read = await run('./ingest/cli.ts')
  expect(read.code, read.output).toBe(0)
  expect(rows("stage = 'extract'").length, read.output).toBe(asked.completions)
  expect(asked.completions).toBeGreaterThan(0)
  // Every message once.
  expect(rows("stage = 'extract'").reduce((n, r) => n + r.items, 0)).toBe(db.prepare('SELECT count(*) AS n FROM messages WHERE extracted_at IS NOT NULL').get()!.n)

  const before = asked.completions
  const [embed, worker] = await Promise.all([run('./documents/cli.ts'), run('./agents/cli.ts', '--once', '--enqueue', '--concurrency', '4')])
  expect(embed.code, embed.output).toBe(0)
  expect(worker.code, worker.output).toBe(0)
  const agents = rows("stage = 'agents'")
  expect(agents.length, worker.output).toBe(asked.completions - before)
  expect(new Set(agents.map((r) => r.person_id)).size).toBeGreaterThan(1)
  expect(rows("stage IN ('embed', 'search')").length).toBe(asked.embeddings)
  expect(rows("stage = 'embed'").reduce((n, r) => n + r.items, 0)).toBe(db.prepare('SELECT count(*) AS n FROM documents').get()!.n)
  for (const row of rows()) expect(row).toMatchObject({ place: 'local', status: 'done', cost: null, input_tokens: expect.any(Number) })
  // What a job says it used is what was counted for it.
  expect(agents.reduce((n, r) => n + r.input_tokens + r.output_tokens, 0)).toBe(db.prepare('SELECT sum(tokens) AS n FROM jobs').get()!.n)
})

test('a program that fails has counted that too, without what the service said', { timeout: 60_000 }, async () => {
  status = 404
  await run('./ingest/cli.ts')
  expect(rows().length).toBe(asked.completions)
  expect(rows()[0]).toMatchObject({ status: 'failed', reason: 'model', cost: null })
  expect(JSON.stringify(rows())).not.toMatch(/Ada|said/)
})

async function freePort() {
  const probe = createServer().listen(0, '127.0.0.1')
  await new Promise((resolve) => probe.once('listening', resolve))
  const { port } = probe.address() as AddressInfo
  await new Promise((resolve) => probe.close(resolve))
  return port
}

test('a question is on the page as soon as it is answered, while another program writes too', { timeout: 60_000 }, async () => {
  const port = await freePort()
  env.PORT = String(port)
  const api = start('./index.ts')
  try {
    const url = `http://127.0.0.1:${port}`
    const post = (path: string, body: object) => fetch(`${url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const usage = async () => (await (await post('/graphql', { query: '{ modelUsage(range: DAY) { total { calls } work { stage runs } groups { stage place } before { cost } } }' })).json()).data.modelUsage
    for (let i = 0; i < 100 && !(await fetch(`${url}/graphql?query={__typename}`).catch(() => null)); i++) await new Promise((resolve) => setTimeout(resolve, 100))
    expect(await usage(), api.output()).toMatchObject({ total: { calls: 0 }, before: null })

    const [answer, read] = await Promise.all([post('/chat', { text: 'Who needs a designer?' }).then((r) => r.text()), run('./ingest/cli.ts')])
    expect(answer).toContain('Nothing more.')
    expect(read.code, read.output).toBe(0)
    const { total, work, groups } = await usage()
    expect(total.calls).toBe(asked.completions + asked.embeddings)
    expect(work).toContainEqual({ stage: 'chat', runs: 1 })
    expect(groups.map((g: { stage: string }) => g.stage).sort()).toEqual(['chat', 'extract'])
  } finally {
    api.child.kill('SIGTERM')
    await api.done
  }
})
