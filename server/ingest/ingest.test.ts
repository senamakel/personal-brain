import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { openDb, type Db } from '../db.ts'
import { switchOn } from '../ai/fixtures.ts'
import { compact, toMarkdown } from './clean.ts'
import { llmConfig } from '../llm-config.ts'
import { createExtractor, parseFacts, type ChatLine, type Extractor } from './llm.ts'
import { importBatch, runLlm, runRules } from './pipeline.ts'
import { extractRules } from './rules.ts'
import { detectSource } from './sources/index.ts'

let dir: string
let db: Db
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brain-'))
  db = switchOn(openDb(':memory:'))
})
afterEach(() => {
  vi.unstubAllGlobals()
  db.close()
  rmSync(dir, { recursive: true })
})
const file = (name: string, content: string) => {
  writeFileSync(join(dir, name), content)
  return join(dir, name)
}
const read = (path: string, me?: string) => detectSource(path).read(path, { me })

const MESSAGES_CSV = `CONVERSATION ID,CONVERSATION TITLE,FROM,SENDER PROFILE URL,TO,RECIPIENT PROFILE URLS,DATE,SUBJECT,CONTENT,FOLDER
c1,,Ada Example,https://www.linkedin.com/in/Ada-Example,Test User,https://www.linkedin.com/in/test-user,2026-05-03 17:21:46 UTC,,"Hi, we are
hiring",INBOX
c1,,Test User,https://www.linkedin.com/in/test-user,Ada Example,https://www.linkedin.com/in/ada-example,2026-05-03 18:00:00 UTC,,Cool,INBOX
c2,,Test User,https://www.linkedin.com/in/test-user,"A, B","https://www.linkedin.com/in/a,https://www.linkedin.com/in/b",2026-05-04 18:00:00 UTC,,Hi all,INBOX
c3,,LinkedIn Member,,Test User,https://www.linkedin.com/in/test-user,2026-05-04 18:00:00 UTC,,Buy this,INBOX
c4,,Spam Sender,https://www.linkedin.com/in/spam-sender,Test User,https://www.linkedin.com/in/test-user,2026-05-04 18:00:00 UTC,,Win a prize,SPAM
`
function linkedinExport() {
  file('Connections.csv', `Notes:
"When exporting your connection data, you may notice some emails missing"

First Name,Last Name,URL,Email Address,Company,Position,Connected On
Ada,Example,https://www.linkedin.com/in/ada-example,,"Orbit, Inc",Founder,03 May 2026
`)
  file('messages.csv', MESSAGES_CSV)
  file('Profile.csv', 'First Name,Last Name\nTest,User\n')
  return dir
}

test('linkedin: joins connections with messages', () => {
  const batch = read(linkedinExport())
  expect(batch.people).toEqual([
    { source: 'linkedin', id: 'ada-example', name: 'Ada Example', company: 'Orbit, Inc', role: 'Founder', email: undefined },
  ])
  expect(batch.messages.map(({ id, ...m }) => m)).toEqual([
    { source: 'linkedin', personId: 'ada-example', fromMe: false, body: 'Hi, we are\nhiring', sentAt: '2026-05-03T17:21:46.000Z' },
    { source: 'linkedin', personId: 'ada-example', fromMe: true, body: 'Cool', sentAt: '2026-05-03T18:00:00.000Z' },
  ])
  expect(batch.skipped).toEqual({ 'my message to a group': 1, 'no profile (ads, deleted accounts)': 1, 'in the spam folder': 1 })
})

test('linkedin and telegram say whose export it is', () => {
  expect(read(linkedinExport()).accounts).toEqual([{ source: 'linkedin', handle: 'test-user', name: 'Test User' }])
  const chats = { list: [] }
  expect(read(file('result.json', JSON.stringify({ personal_information: { user_id: 100, first_name: 'Test', last_name: '', username: '@test' }, chats }))).accounts).toEqual([{ source: 'telegram', handle: '100', name: 'Test' }])
  expect(read(file('result.json', JSON.stringify({ chats }))).accounts).toBeUndefined()
})

test('linkedin: asks who I am rather than guessing', () => {
  file('messages.csv', MESSAGES_CSV)
  expect(() => read(dir)).toThrow('--me')
  expect(() => read(dir, 'Somebody Else')).toThrow('not in messages.csv')
  expect(read(dir, 'test user').messages).toHaveLength(2)
})

test('telegram: reads personal chats and fences code', () => {
  const batch = read(file('result.json', JSON.stringify({
    chats: { list: [
      { id: 7, type: 'personal_chat', name: 'Chen', messages: [
        { id: 1, type: 'message', date: '2026-01-01T00:00:00', date_unixtime: '1767225600', from_id: 'user7', text: ['try ', { type: 'pre', text: 'x = 1' }] },
        { id: 2, type: 'message', date: '2026-01-01T00:01:00', date_unixtime: '1767225660', from_id: 'user1', text: 'thanks' },
        { id: 3, type: 'message', date: '2026-01-01T00:02:00', date_unixtime: '1767225720', from_id: 'user7', text: '' },
      ] },
      { id: 8, type: 'private_group', name: 'Group', messages: [{ id: 1 }, { id: 2 }] },
    ] },
  })))
  expect(batch.people).toEqual([{ source: 'telegram', id: 'user7', name: 'Chen' }])
  expect(batch.messages.map((m) => [m.id, m.fromMe, m.body, m.sentAt])).toEqual([
    ['7:1', false, 'try \n```\nx = 1\n```', '2026-01-01T00:00:00.000Z'],
    ['7:2', true, 'thanks', '2026-01-01T00:01:00.000Z'],
  ])
  expect(batch.skipped).toEqual({ 'no text (media, calls)': 1, 'in a private group': 2 })
})

test('jsonl: points at the bad line', () => {
  const path = file('x.jsonl', '{"type":"person","source":"x","id":"1","name":"A"}\n{"type":"person","source":"x","id":"2"}\n')
  expect(() => read(path)).toThrow(/x\.jsonl:2: "name"/)
})

test('toMarkdown removes code but keeps prose', () => {
  expect(compact(toMarkdown('Look:\n```js\nconst a = 1\n```\nnice?'))).toBe('Look:\n[code]\nnice?')
  expect(compact(toMarkdown('It broke\nimport os\ndef main():\nfoo();\nany idea?'))).toBe('It broke\n[code]\nany idea?')
  expect(compact(toMarkdown('Error\n    at foo (a.js:1:2)\n    at bar (b.js:3:4)\n    at baz (c.js:5:6)'))).toBe('Error\n[code]')
  expect(compact(toMarkdown('<p class="x">Hi &amp; bye</p>'))).toBe('Hi & bye')
  const prose = 'I love you <3\nif you are free: call me\nlet me know;'
  expect(compact(toMarkdown(prose))).toBe(prose)
})

test('compact hides secrets, tracking and blobs', () => {
  expect(compact(`key sk-${'a1'.repeat(12)} ok`)).toBe('key [secret] ok')
  expect(compact('see https://x.com/a?token=1#b now')).toBe('see https://x.com/a now')
  expect(compact('A'.repeat(300))).toBe('[blob]')
})

test('extractRules finds contact details', () => {
  expect(extractRules('Mail Ada@Example.com, +1 (415) 555-0100 or https://x.dev/p?id=2&utm_source=li. In 2026-01-01.')).toEqual([
    { kind: 'link', value: 'https://x.dev/p?id=2' },
    { kind: 'email', value: 'ada@example.com' },
    { kind: 'phone', value: '+14155550100' },
  ])
})

test('parseFacts drops facts without valid evidence', () => {
  const facts = [
    { kind: 'need', value: ' funding ', line: 2 },
    { kind: 'need', value: 'no such line', line: 3 },
    { kind: 'made-up', value: 'x', line: 1 },
    { kind: 'plan', value: '', line: 1 },
  ]
  expect(parseFacts(JSON.stringify({ facts }), 2)).toEqual([{ kind: 'need', value: 'funding', line: 1 }])
})

test('the OpenRouter key is never sent to another endpoint', async () => {
  const fetch = vi.fn(async (..._: any[]) => Response.json({ choices: [{ message: { content: '{"facts":[]}' } }] }))
  vi.stubGlobal('fetch', fetch)
  await createExtractor({ OPENROUTER_API_KEY: 'k', LLM_BASE_URL: 'http://local/v1' })!.extract([])
  expect(fetch.mock.calls[0][0]).toBe('http://local/v1/chat/completions')
  expect(fetch.mock.calls[0][1].headers).not.toHaveProperty('authorization')
  expect(createExtractor({})).toBeNull()
})

const fake = (extract: (lines: ChatLine[]) => any): Extractor => ({
  model: 'fake',
  extract: async (lines) => ({ facts: extract(lines), tokens: 1, cost: 0 }),
})
const counts = () => db.prepare(`SELECT (SELECT count(*) FROM people) AS people, (SELECT count(*) FROM messages) AS messages,
  (SELECT count(*) FROM connections) AS connections, (SELECT count(*) FROM facts) AS facts`).get()
const batch = (bodies: string[], person = 'p') => ({
  people: [{ source: 't', id: person, name: person }],
  messages: bodies.map((body, i) => ({ source: 't', id: `${person}${i}`, personId: person, fromMe: false, body, sentAt: `2026-01-0${i + 1}T00:00:00Z` })),
  skipped: {},
})

test('pipeline links facts to their message and is idempotent', async () => {
  const extractor = fake((lines) => [{ kind: 'need', value: 'hiring', line: lines.length - 1 }])
  for (let i = 0; i < 2; i++) {
    importBatch(db, batch(['write me at a@b.co please', 'we are hiring engineers']))
    runRules(db)
    expect(await runLlm(db, extractor)).toMatchObject({ requests: i === 0 ? 1 : 0, remaining: 0 })
    expect(counts()).toEqual({ people: 2, messages: 2, connections: 1, facts: 2 })
  }
  expect(db.prepare('SELECT m.body FROM facts f JOIN messages m ON m.id = f.message_id WHERE f.kind = ?').get('need'))
    .toEqual({ body: 'we are hiring engineers' })
})

test('re-importing a bare person keeps known details', () => {
  const people = [{ source: 't', id: 'p', name: 'P', company: 'Orbit' }]
  importBatch(db, { people, messages: [], skipped: {} })
  importBatch(db, batch([]))
  expect(db.prepare("SELECT company FROM people WHERE external_id = 'p'").get()).toEqual({ company: 'Orbit' })
})

test('re-importing keeps tags and properties', () => {
  importBatch(db, batch(['hi']))
  db.exec(`UPDATE people SET props = '{"tags":["seed"],"city":"Rome"}' WHERE external_id = 'p'`)
  importBatch(db, batch(['hi', 'something new']))
  expect(db.prepare("SELECT props FROM people WHERE external_id = 'p'").get()).toEqual({ props: '{"tags":["seed"],"city":"Rome"}' })
})

test('failed chunks stay pending and are retried on the next run', async () => {
  importBatch(db, batch(['this one is going to work'], 'good'))
  importBatch(db, batch(['this one is going to fail'], 'bad'))
  runRules(db)
  const flaky = fake((lines) => {
    if (lines[0].text.includes('fail')) throw new Error('boom')
    return []
  })
  expect(await runLlm(db, flaky)).toMatchObject({ requests: 2, failed: 1, remaining: 1, error: 'boom' })
  expect(await runLlm(db, fake(() => []))).toMatchObject({ requests: 1, failed: 0, remaining: 0 })
})

test('chunks never mix people, and chatter is not sent', async () => {
  importBatch(db, batch(['x'.repeat(150) + ' ' + 'word '.repeat(1500), 'word '.repeat(1500), 'word '.repeat(1500), 'word '.repeat(1500)], 'a'))
  importBatch(db, batch(['a perfectly normal sentence'], 'b'))
  importBatch(db, batch(['ok', '👍'], 'c'))
  runRules(db)
  const seen: number[] = []
  const result = await runLlm(db, fake((lines) => (seen.push(lines.length), [])))
  expect(seen).toEqual([3, 1, 1])
  expect(result.remaining).toBe(0)
})

// That no setting can loosen the privacy settings is tested in ai/exits.test.ts.
test('requests can be pinned to a host', () => {
  const env = { OPENROUTER_API_KEY: 'k', LLM_MODEL: 'a', LLM_PROVIDER: 'wafer, other' }
  const pinned = { require_parameters: true, only: ['wafer', 'other'] }
  expect(llmConfig(env)).toMatchObject({ model: 'a', extraBody: { provider: pinned } })
  expect(llmConfig(env, 'AGENT')).toMatchObject({ model: 'a', extraBody: { provider: pinned } })
  // Another model may not exist on that host.
  const agent = llmConfig({ ...env, AGENT_MODEL: 'b' }, 'AGENT')!
  expect(agent.model).toBe('b')
  expect(agent.extraBody.provider).not.toHaveProperty('only')
  expect(llmConfig({ OPENROUTER_API_KEY: 'k' })!.extraBody.provider).not.toHaveProperty('only')
})

test('the latest conversations are read first', async () => {
  const at = (person: string, day: string) => ({ ...batch(['a perfectly normal sentence'], person).messages[0], sentAt: `2026-01-${day}T00:00:00Z` })
  for (const [person, day] of [['old', '01'], ['new', '20'], ['mid', '10']])
    importBatch(db, { ...batch([], person), messages: [at(person, day)] })
  runRules(db)
  const seen: string[] = []
  await runLlm(db, fake((lines) => (seen.push(lines[0].sentAt.slice(8, 10)), [])), { concurrency: 1 })
  expect(seen).toEqual(['20', '10', '01'])
})
