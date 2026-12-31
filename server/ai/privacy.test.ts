// @vitest-environment node
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createYoga } from 'graphql-yoga'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { runJob } from '../agents/agents.ts'
import { createModel } from '../agents/model.ts'
import { claim, countJobs, enqueueExisting, enqueueFor, finish } from '../agents/queue.ts'
import { problemWith } from '../agents/insights.ts'
import { readInsights, readMessages as agentMessages, readPerson, scopeOf, searchByMeaning, searchFacts, searchMessages } from '../agents/read.ts'
import { answer } from '../chat/agent.ts'
import { findNotes } from '../chat/look.ts'
import { propose } from '../chat/changes.ts'
import { readMessages, saveAnswer, startAnswer } from '../chat/store.ts'
import { openDb, transaction, type Db } from '../db.ts'
import { openGroup } from '../groups.ts'
import { contactDetails, readPerson as readForChat } from '../chat/look.ts'
import { mergePeople } from '../ingest/people.ts'
import { buildDocuments, profiles } from '../documents/build.ts'
import { createEmbedder } from '../documents/client.ts'
import { embedConfig } from '../documents/config.ts'
import { embedDocuments } from '../documents/embed.ts'
import { personMarkdown } from '../documents/person.ts'
import { search } from '../documents/search.ts'
import { createExtractor } from '../ingest/llm.ts'
import { estimateLlm, importBatch, runLlm, runRules } from '../ingest/pipeline.ts'
import { withSources } from '../mcp/ask.ts'
import { createKey } from '../mcp/keys.ts'
import { setOn } from '../mcp/switch.ts'
import { mcpServer } from '../mcp/tools.ts'
import { isPrivate, setProps, type Props } from '../props.ts'
import { buildSchema } from '../schema.ts'
import { flushTraces, startTrace, startTracing } from '../tracing.ts'
import { forAi, hideNames, restrictions, sameElsewhere, setPrivate, setSource, skippedLines, withheld } from './access.ts'
import { estimateSource } from './estimate.ts'
import { switchOn } from './fixtures.ts'
import { runSql } from '../chat/sql.ts'
import { KeptPrivate } from './model-fetch.ts'

const TODAY = new Date('2026-03-01T12:00:00Z')
const [ADA, BEN, ZOE, WALTER] = [2, 3, 4, 5]
/** In everything about Zoe, who is kept private, about Walter, whose source is switched off, in a group that is private, and in the notes and meetings of apps that are switched off. */
const MARKERS = /zebrafish|walrus|narwhal|okapi|capybara|1987-06-05|1999-07-06|2999-01-02|3\.14159/i
/** In the title of a meeting marked private, and in private notes from other apps: not for any model, whatever is switched on. */
const NEVER = /aardvark|pangolin/i
/** In a reminder and in the title of a call that anybody may read, also after hide(). */
const NOTE = /quokka design/i
const TITLE = /quokka call/i
/** When Ada was last called, and that stays visible. */
const CALLED = '1989-08-07'
/** OpenRouter's own addresses, so that its privacy settings are tested too. Nothing leaves: fetch is replaced below. */
const ENV = { OPENROUTER_API_KEY: 'k', EMBED_DIMENSIONS: '3' }

let dir: string
let db: Db
let langfuse: Server
/** Everything any model was sent, and every trace. */
let sent: { url: string; body: string }[]
let traced: string
/** Runs while the request is on its way. An answer from it is used instead of the usual one. */
let onRequest: (n: number) => Response | void

const models = () => sent.map((r) => r.body).join('\n')
const usage = { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10, cost: 0.001 }

/** What each tool is asked. All of it would also find something about Zoe or Walter. */
const ARGS: Record<string, object> = {
  search_facts: { words: 'designer design', about: 'design' },
  search_messages: { words: 'designer design', any_of: ['designer', 'design'] },
  search_by_meaning: { query: 'somebody who designs' },
  read_person: { person_id: ZOE },
  search_people: { about: 'design' },
  search_groups: { words: 'design' },
  list_insights: { status: 'any' },
  read_world_notes: {},
  search_notes: { about: 'design' },
  read_note: { note_id: 52 },
  statistics: {},
  query_database: { sql: "SELECT (SELECT group_concat(name) FROM people), (SELECT group_concat(value) FROM facts), (SELECT group_concat(tag) FROM tags), (SELECT group_concat(title || body) FROM insights), (SELECT group_concat(topic) FROM people), (SELECT group_concat(source) FROM messages), (SELECT group_concat(group_name) FROM group_messages), (SELECT group_concat(at || title) FROM meetings_and_calls), (SELECT group_concat(title) FROM notes), (SELECT count(*) FROM note_people), (SELECT group_concat(strength) FROM connections)", purpose: 'x' },
  pipeline_status: {},
  usage_and_cost: { range: 'ALL' },
  contact_details: { person_ids: [ADA, ZOE, WALTER] },
  suggest_insight_status: { insight_id: 1, status: 'done' },
}

function toolCalls({ messages, tools = [] }: any) {
  const did = new Set(messages.flatMap((m: any) => (m.tool_calls ?? []).map((c: any) => c.function.name)))
  const has = (name: string) => tools.some((t: any) => t.function.name === name)
  const next = tools.map((t: any) => t.function.name).filter((name: string) => ARGS[name] && !did.has(name)).map((name: string) => [name, ARGS[name]])
  if (next.length) {
    // Also what the tables hold in total, under another name.
    if (next.some(([name]: [string]) => name === 'read_person')) next.push(['read_person', { person_id: WALTER }], ['read_person', { person_id: BEN }], ['read_person', { person_id: ADA }])
    if (next.some(([name]: [string]) => name === 'read_note')) next.push(...[50, 51, 53, 54, 55, 56].map((note_id) => ['read_note', { note_id }] as [string, object]))
    return next
  }
  if (has('decide') && !did.has('decide')) return [['decide', { reason: 'because', finding: 'open_need_meets_open_offer', score: 0.8 }]]
  if (has('propose_insight') && has('read_person') && !did.has('propose_insight')) return [['propose_insight', { other_person_id: BEN, message_ids: [1, 2], title: 'Introduce Ada to Ben', body: 'She needs one.' }]]
  return []
}

function reply(url: string, body: any): Response {
  if (url.endsWith('/embeddings')) return Response.json({ data: body.input.map((_: string, index: number) => ({ index, embedding: [1, index % 7, 1] })), usage })
  if (body.response_format) return Response.json({ choices: [{ message: { content: '{"facts":[{"kind":"need","value":"a new fact","line":1}]}' } }], usage })
  const tool_calls = toolCalls(body).map(([name, args]: [string, object], index: number) => ({ index, id: `c${sent.length}-${index}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }))
  const message = { role: 'assistant', content: tool_calls.length ? '' : 'Nothing more.', ...(tool_calls.length && { tool_calls }) }
  const finish_reason = tool_calls.length ? 'tool_calls' : 'stop'
  if (!body.stream) return Response.json({ choices: [{ index: 0, message, finish_reason }], usage })
  const lines = [{ choices: [{ index: 0, delta: message, finish_reason: null }] }, { choices: [{ index: 0, delta: {}, finish_reason }] }, { choices: [], usage }]
  return new Response([...lines.map((l) => JSON.stringify({ id: 'x', object: 'chat.completion.chunk', model: 'm', ...l })), '[DONE]'].map((l) => `data: ${l}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } })
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'brain-ai-'))
  db = switchOn(openDb(join(dir, 'brain.db')), 't', 'walrus-app', 'calendar', 'calls', 'reminders', 'apple-notes', 'notion')
  db.exec(`
    INSERT INTO people (id, name, source, external_id, role, company, email) VALUES (1, 'Me', 'manual', 'me', NULL, NULL, NULL), (2, 'Ada Berg', 't', 'a', NULL, NULL, 'ada@x.example'), (3, 'Ben Okoye', 't', 'b', NULL, NULL, NULL),
      (4, 'Zoe Zebrafish', 't', 'z', 'Designer of zebrafish tanks', 'Zebrafish Ltd', 'zoe@zebrafish.example'), (5, 'Walter Walrus', 'walrus-app', 'w', 'Walrus designer', NULL, NULL);
    INSERT INTO messages (id, person_id, channel, from_me, body, clean_body, sent_at) VALUES
      (1, 2, 't', 0, 'x', 'I need a designer, maybe ZOE  zebrafish can help me out here', '2026-02-20T10:00:00Z'),
      (2, 3, 't', 0, 'x', 'I have time for design work and I know Zoe Zebrafish well', '2026-02-21T10:00:00Z'),
      (3, 3, 't', 1, 'x', 'Good to know that you do design', '2026-02-22T10:00:00Z'),
      (4, 4, 't', 0, 'x', 'I need a designer for my zebrafish tanks at home', '2026-02-23T10:00:00Z'),
      (5, 4, 't', 1, 'x', 'I love your zebrafish design, more of that please', '2026-02-23T11:00:00Z'),
      (6, 5, 'walrus-app', 0, 'x', 'My walrus offers design work for everybody', '2026-02-24T10:00:00Z'),
      (7, 5, 'walrus-app', 1, 'x', 'I would like to see the walrus design', '2026-02-24T11:00:00Z'),
      (8, 2, 't', 1, 'x', 'Hello there, how have you been lately', '2026-02-19T10:00:00Z');
    INSERT INTO groups (id, source, external_id, name, members) VALUES (1, 't', 'g1', 'Design club of Zoe Zebrafish', 9), (2, 't', 'g2', 'Narwhal family', 4);
    INSERT INTO group_members VALUES (1, 2), (1, 4), (2, 2);
    INSERT INTO messages (id, person_id, channel, from_me, group_id, body, clean_body, sent_at) VALUES
      (9, 4, 't', 0, 1, 'x', 'I told the whole group that my zebrafish design is ready', '2026-02-10T10:00:00Z'),
      (10, 2, 't', 0, 1, 'x', 'Does anybody in the club know good books about design', '2026-02-10T11:00:00Z'),
      (11, 2, 't', 0, 2, 'x', 'The narwhal design for the family is a secret between us', '2026-02-11T10:00:00Z');
    INSERT INTO facts (person_id, message_id, kind, value, origin) VALUES (2, 1, 'need', 'a designer like Zoe Zebrafish', 'm'), (3, 2, 'offer', 'design work', 'm'),
      (4, 4, 'offer', 'zebrafish design', 'm'), (4, 4, 'offer', 'design with zebrafish, found by a rule', 'rule'), (4, NULL, 'email', 'zoe@zebrafish.example', 'rule'), (5, 6, 'offer', 'walrus design', 'm'), (2, 11, 'need', 'a narwhal design', 'm'), (4, 9, 'offer', 'zebrafish design in a group', 'm');
    INSERT INTO insights (id, person_id, title, body, score, created_by) VALUES (1, 2, 'Introduce Ada to a zebrafish designer', 'zebrafish', 0.9, 'matchmaker'), (2, 3, 'About Ben', 'He cites a zebrafish message', 0.8, 'matchmaker'),
      (3, 5, 'Ask Walter', 'walrus', 0.8, 'follow-up'), (4, 2, 'About Ada', 'She met Zoe Zebrafish', 0.7, 'matchmaker');
    INSERT INTO insight_people VALUES (1, 4);
    INSERT INTO insight_messages VALUES (2, 4);
    INSERT INTO connections (source_id, target_id, strength) VALUES (2, 4, 1), (1, 2, 3.14159);
    INSERT INTO notes (kind, title, body) VALUES ('goal', 'Find a designer', 'Ask Zoe Zebrafish first');
    -- The calendar is switched off below, the calls stay on.
    INSERT INTO events (id, source, external_id, uid, kind, title, starts_at, people, private) VALUES (1, 'calendar', 'okapi-1', 'okapi-1', 'meeting', 'Okapi lunch', '1999-07-06T10:00:00.000Z', 1, 0),
      (2, 'calendar', 'okapi-2', 'okapi-2', 'meeting', 'Aardvark dinner', '2999-01-02T10:00:00.000Z', 1, 1), (3, 'calls', 'okapi-3', NULL, 'call', 'Okapi call', '1987-06-05T10:00:00.000Z', 1, 0), (4, 'calls', 'okapi-4', 'okapi-4', 'call', 'Quokka call with Zoe Zebrafish', '${CALLED}T10:00:00.000Z', 1, 0);
    INSERT INTO event_people VALUES (1, 2, 1), (2, 2, 1), (3, 4, 1), (4, 2, 1);
    INSERT INTO notes (id, scope, kind, title, body) VALUES (50, 'apple-notes', 'note', 'Capybara design', 'A capybara'), (51, 'reminders', 'task', 'Quokka design for Zoe Zebrafish', 'Buy a quokka design with Zoe Zebrafish');
    INSERT INTO notes (id, scope, kind, title, body, props) VALUES (52, 'notion', 'note', 'Capybara plan', 'Capybara design with Ada Berg and Zoe Zebrafish', '{"imported_id":"capybara","url":"https://www.notion.so/capybara","path":"Capybaras"}');
    INSERT INTO notes (id, scope, kind, title, body, props) VALUES (53, 'notion', 'note', 'Pangolin design', 'Pangolin', '{"imported_id":"p","tags":["private"]}'), (54, 'apple-notes', 'note', 'Pangolin design', 'Pangolin, so #Private.', '{}'),
      (55, 'reminders', 'task', 'Pangolin design', 'Pangolin', '{"kept_private":"unchecked"}'), (56, 'reminders', 'note', 'Pangolin design', 'Pangolin', '{"kept_private":"app"}');
    INSERT INTO note_people VALUES (51, 2), (52, 2), (52, 4), (53, 2), (54, 2), (55, 2), (56, 2);`)
  db.exec('UPDATE messages SET body = clean_body')
  setProps(db, 'PERSON', ZOE, { tags: ['zebrafish-friends'], hobby: 'zebrafish' })
  setProps(db, 'PERSON', WALTER, { tags: ['walrus-friends'] })
  sent = []
  traced = ''
  onRequest = () => {}
  langfuse = createServer(async (req, res) => {
    for await (const chunk of req) traced += chunk
    res.end('{}')
  })
  await new Promise<void>((resolve) => langfuse.listen(0, '127.0.0.1', resolve))
  startTracing({}, { BRAIN_LANGFUSE_PUBLIC_KEY: 'pk', BRAIN_LANGFUSE_SECRET_KEY: 'sk', BRAIN_LANGFUSE_URL: `http://127.0.0.1:${(langfuse.address() as AddressInfo).port}` })
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    init.signal?.throwIfAborted()
    sent.push({ url: String(url), body: String(init.body) })
    return onRequest(sent.length) ?? reply(String(url), JSON.parse(String(init.body)))
  })
})
afterEach(async () => {
  vi.unstubAllGlobals()
  await flushTraces(100)
  langfuse.closeAllConnections()
  langfuse.close()
  forAi(db).close()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const embedder = () => createEmbedder(embedConfig(ENV)!)
const hide = () => transaction(db, () => (setPrivate(db, [ZOE], true), setSource(db, 'walrus-app', false), setSource(db, 'calendar', false), setSource(db, 'notion', false), setSource(db, 'apple-notes', false), setProps(db, 'GROUP', 2, { tags: ['private'] })))
const count = (sql: string) => (db.prepare(`SELECT count(*) AS n FROM ${sql}`).get() as { n: number }).n

async function ask(text: string, chatId: number | null = null) {
  const history = chatId === null ? [] : readMessages(db, chatId)
  const ids = startAnswer(db, { chatId, text, replaceFrom: null, model: 'm' })
  const trace = startTrace('chat', { stage: 'chat', source: 'all' })
  const result = await answer({ db, model: createModel(ENV, 'CHAT')!, text, history, source: null, answerId: ids.answerId, signal: new AbortController().signal, emit: () => {}, trace, today: TODAY })
  trace.end()
  saveAnswer(db, ids, result)
  return { ...result, ...ids }
}
const work = (kind: 'matchmaker' | 'follow-up', personId: number, trace = startTrace(kind, { stage: 'agents', source: 't' })) =>
  runJob({ db, model: createModel(ENV)!, today: TODAY, usage: { tokens: 0, cost: 0 }, embedder: embedder(), trace }, { kind, personId }).finally(() => trace.end())

const EVERYTHING = `{ people { name role company email notes tags props facts { value } messages { body } insights { title body } } facts { value person { name } } insights { title body people { name } messageIds }
  scopes { name } searchMessages(query: "zebrafish") { body } more: searchMessages(query: "walrus") { body } notes { title body } tags { name } z: person(id: 4) { name markdown } w: person(id: 5) { name markdown } ada: person(id: 2) { markdown }
  stats { people } chats { title } groups { groups { name messageCount members { name } messages { body } } } p: people { displayName groups { name } groupMessages { body } groupMessageCount meetingCount callCount lastContactAt nextMeetingAt events { title at people { name } } }
  events { id title at source invited people { name } } importedNotes { total sources { name count } notes { title body } } n: note(id: 50) { title body } r: note(id: 51) { title } page: note(id: 52) { title body excerpt props people { name } } hidden: note(id: 53) { title body } text: note(id: 54) { title body } later: note(id: 55) { title body } app: note(id: 56) { title body }
  mentions: people { mentionedIn { title body excerpt props people { name } } } own: notes { excerpt people { name } } byId: messagesById(ids: [1, 2, 4, 6, 9, 10, 11]) { body person { name } group { name } } graph { connections { strength } people { lastContactAt meetingCount } } }`
async function askApi(query: string) {
  const yoga = createYoga({ schema: buildSchema(forAi(db)), logging: false })
  const body = await (await yoga.fetch('http://x/graphql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query }) })).json()
  return hideNames(db)(JSON.stringify(body))
}

/** What an assistant gets from the MCP server's tools, asked as in ARGS and for every person and note. */
async function askMcp(calls: [name: string, args: object][]) {
  const { id } = createKey(db, 'Test', true)
  const [near, far] = InMemoryTransport.createLinkedPair()
  setOn(db, true)
  const server = mcpServer({ db, key: { id, name: 'Test', mayAsk: true }, closed: new AbortController().signal, running: { calls: 0, asks: 0 }, model: () => createModel(ENV, 'CHAT') })
  await server.connect(far)
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(near)
  const out: unknown[] = [client.getInstructions(), await client.listTools()]
  for (const [name, args] of calls) out.push(await client.callTool({ name, arguments: args as Record<string, unknown> }))
  await client.close()
  return JSON.stringify(out)
}
const MCP_READS: [string, object][] = [
  ...['search_people', 'search_messages', 'search_by_meaning', 'search_facts', 'list_insights', 'read_world_notes', 'search_notes', 'statistics'].map((name) => [name, ARGS[name]] as [string, object]),
  ...[ADA, BEN, ZOE, WALTER].map((person_id) => ['read_person', { person_id }] as [string, object]), ...[50, 51, 52, 53, 54, 55, 56].map((note_id) => ['read_note', { note_id }] as [string, object]),
]

/** The ways that tell when you met or called somebody. */
const MET = ['matchmaker', 'follow-up', 'second look', 'chat', 'the API for coding agents', 'pnpm person', 'the tools of the MCP server', 'a question through the MCP server']

/** The ways that read notes from other apps. */
const READS_NOTES = ['embedding documents', ...MET]

/** Every way to a model. Each returns what went out in another way than by a request. */
const PATHS: Record<string, () => Promise<string | void>> = {
  'fact extraction': async () => void (await runLlm(db, createExtractor(ENV)!)),
  'embedding documents': async () => {
    buildDocuments(db)
    await embedDocuments(db, embedder())
  },
  'embedding a question': async () => void (await search(db, { query: 'who is like Zoe Zebrafish' }, embedder())),
  matchmaker: async () => {
    expect((await work('matchmaker', ADA)).approved).toHaveLength(1)
  },
  'follow-up': async () => void (await work('follow-up', ADA)),
  'second look': async () => {
    db.exec('DELETE FROM messages WHERE id = 8')
    await work('follow-up', ADA)
  },
  chat: async () => {
    const { chatId } = await ask('Is Zoe Zebrafish a designer?')
    await ask('And who else?', chatId)
  },
  'the API for coding agents': () => askApi(EVERYTHING),
  'the tools of the MCP server': () => askMcp(MCP_READS),
  'a question through the MCP server': async () => {
    expect(await askMcp([['ask', { question: 'Is Zoe Zebrafish a designer?' }]])).toContain('Nothing more.')
  },
  'pnpm person': async () => [ADA, ZOE, WALTER].map((id) => personMarkdown(db, id)).join('\n'),
}

for (const [path, run] of Object.entries(PATHS)) {
  // Without this, the next test could pass because nothing was asked for.
  test(`${path}: would show Zoe and Walter if the user allowed it`, async () => {
    buildDocuments(db)
    await embedDocuments(db, embedder())
    if (path === 'embedding documents') db.exec('DELETE FROM documents')
    sent = []
    const out = (await run()) ?? models()
    expect(out).toMatch(/zebrafish/i)
    // These three are about Ada, and see only her source.
    if (!['embedding a question', 'matchmaker', 'follow-up', 'second look'].includes(path)) expect(out).toMatch(/walrus/i)
    // The others never read when you met somebody.
    if (MET.includes(path)) expect(out).toMatch(/1999-07-06[^]*2999-01-02|2999-01-02[^]*1999-07-06/)
    if (['chat', 'the API for coding agents', 'a question through the MCP server'].includes(path)) expect(out).toMatch(/1987-06-05[^]*3\.14159|3\.14159[^]*1987-06-05/)
    if (MET.includes(path)) expect(out).toMatch(/okapi lunch[^]*quokka call|quokka call[^]*okapi lunch/i)
    if (READS_NOTES.includes(path)) for (const words of [/capybara plan/i, /capybara design with Ada/i, NOTE]) expect(out).toMatch(words)
    if (['embedding documents', 'chat', 'the API for coding agents', 'the tools of the MCP server', 'a question through the MCP server'].includes(path)) expect(out).toMatch(/a capybara/i)
    expect(out).not.toMatch(NEVER)
  })

  test(`${path}: nothing of a private person, or of a source that is off`, async () => {
    buildDocuments(db)
    await embedDocuments(db, embedder())
    hide()
    await flushTraces()
    if (path === 'embedding documents') db.exec('DELETE FROM documents')
    sent = []
    traced = ''
    startTracing({}, { BRAIN_LANGFUSE_PUBLIC_KEY: 'pk', BRAIN_LANGFUSE_SECRET_KEY: 'sk', BRAIN_LANGFUSE_URL: `http://127.0.0.1:${(langfuse.address() as AddressInfo).port}` })
    const out = await run()
    await flushTraces()
    if (out === undefined) {
      expect(sent.length).toBeGreaterThan(0)
      expect(traced).toContain('langfuse')
    } else expect(sent).toEqual([])
    expect((out ?? '') + models()).toMatch(/design|who is like/i)
    expect((out ?? '') + models()).toContain('[private]')
    // The name of a source is not a person, and the chat may say that it is off, but only if it is a well-known one.
    expect(models()).not.toMatch(MARKERS)
    expect(out ?? '').not.toMatch(MARKERS)
    expect(traced).not.toMatch(MARKERS)
    expect((out ?? '') + models() + traced).not.toMatch(NEVER)
    if (MET.includes(path)) for (const words of [new RegExp(CALLED), TITLE]) expect((out ?? '') + models()).toMatch(words)
    if (READS_NOTES.includes(path)) expect((out ?? '') + models()).toMatch(NOTE)
    // Zero data retention, on every single request.
    for (const { url, body } of sent) {
      expect(url).toMatch(/^https:\/\/openrouter\.ai\//)
      expect(JSON.parse(body).provider).toMatchObject({ zdr: true, data_collection: 'deny' })
    }
  })
}

test('models learn which of your accounts a message came through by what you call it, never by its address or number', async () => {
  db.exec(`INSERT INTO accounts (id, source, handle, name) VALUES (1, 't', 'okapi@me.example', 'Work'), (2, 't', '491510000000', NULL), (3, 't', 'quoll@me.example', 'My quoll@me.example mail'), (4, 'walrus-app', 'w', 'Walrus account'), (5, 'walrus-app', 'v', NULL),
      (6, 'gmail', 'okapi@me.example', NULL), (7, 'gmail', 'quoll@me.example', NULL);
    INSERT INTO people (id, name, source, external_id) VALUES (9, 'Gwen Gmail', 'gmail', 'gwen@x.example');
    INSERT INTO messages (person_id, channel, body, clean_body, sent_at, account_id) VALUES (9, 'gmail', 'x', 'My design', '2026-02-01', 6);
    INSERT INTO person_accounts VALUES (2, 1), (2, 2), (4, 1), (9, 6);
    UPDATE messages SET account_id = 1 WHERE channel = 't'; UPDATE messages SET account_id = 2 WHERE id = 8; UPDATE messages SET account_id = 3 WHERE id = 3; UPDATE messages SET account_id = 4 WHERE channel = 'walrus-app'`)
  setSource(db, 'gmail', true)
  hide()
  const api = await askApi(`{ accounts { source label handle name people messages } people { openIn { url } accounts { label handle } messages { body account { label name handle } openIn { url } } }
    pipelines { accounts { label handle } } sources { accounts { label handle } imports { accountId } } }`)
  expect(JSON.parse(api).data.accounts.slice(0, 3)).toEqual([
    { source: 't', label: 'Work', handle: null, name: 'Work', people: 1, messages: 3 }, { source: 't', label: 'Account 2', handle: null, name: null, people: 1, messages: 1 }, { source: 't', label: 'Account 3', handle: null, name: null, people: 0, messages: 1 },
  ])
  expect(api).toContain('mail.google.com')
  sent = []
  await PATHS.chat()
  const chat = models()
  sent = []
  await PATHS.matchmaker()
  await PATHS['follow-up']()
  const agents = models()
  for (const seen of [chat, agents]) expect(seen).toMatch(/through_account[^]{1,8}Work/)
  expect(chat).toMatch(/known_through_accounts[^]{1,12}Work[^]{1,8}account 2/)
  for (const seen of [api, chat, agents]) expect(seen).not.toMatch(/me\.example|491510000000|Walrus account|authuser/)
  // What an assistant gets over MCP has links in it.
  const linked = withSources(db, 'See [her](person:9).')
  expect(linked).toContain('mail.google.com')
  expect(linked).not.toMatch(/me\.example|authuser/)
  expect(await runSql(db, 'SELECT account, count(*) FROM messages GROUP BY 1 ORDER BY 1')).toMatchObject({ rows: [['Work', 2], ['account 1', 1], ['account 2', 1], ['account 3', 1]] })
})

test('the sources below an answer for an assistant name nobody who is private', () => {
  // As if the model had cited them, or somebody was made private while it was writing.
  const text = 'See [her](person:4), [him](person:5), [this](message:4), [that](message:6), [the club](message:10), [the family](message:11) and [Ada](person:2).'
  expect(withSources(db, text)).toMatch(/Zoe Zebrafish, on [^]*Walter Walrus, on [^]*Design club of Zoe Zebrafish[^]*Narwhal family/)
  hide()
  const out = withSources(db, text)
  expect(out).not.toMatch(MARKERS)
  expect(out).toMatch(/^See her, him, this, that, the club \[1\], the family and Ada \[2\]\.\n\nSources:\n\[1\] .*Design club of \[private\].*\n\[2\] Ada Berg/)
})

test('marking takes effect at once: documents, vectors, jobs and what a model wrote are gone, what the rules found stays', async () => {
  buildDocuments(db)
  await embedDocuments(db, embedder())
  enqueueExisting(db)
  db.exec("UPDATE messages SET extracted_at = '2026-02-25'")
  db.exec(`UPDATE jobs SET status = 'failed', tokens = 5 WHERE person_id = ${ZOE} AND kind = 'follow-up'`)
  expect(count(`documents WHERE person_id = ${ZOE}`)).toBeGreaterThan(0)
  expect(() => transaction(db, () => { hide(); throw new Error('no') })).toThrow()
  setPrivate(db, [ZOE], true)
  expect(count(`documents WHERE person_id = ${ZOE} OR insight_id IN (1, 2)`)).toBe(0)
  setSource(db, 'walrus-app', false)
  const gone = `documents WHERE person_id IN (${ZOE}, ${WALTER}) OR insight_id IN (1, 2, 3)`
  expect(count(gone)).toBe(0)
  buildDocuments(db)
  expect(count(gone)).toBe(0)
  expect(count('vectors WHERE document_id NOT IN (SELECT id FROM documents)')).toBe(0)
  expect(count('documents WHERE insight_id = 4')).toBe(1)
  expect(db.prepare('SELECT kind, status, tokens FROM jobs WHERE person_id = ?').all(ZOE)).toEqual([{ kind: 'follow-up', status: 'done', tokens: 5 }])
  // His wait, hidden, until his source is on again.
  expect(count(`jobs WHERE person_id = ${WALTER} AND status <> 'queued'`)).toBe(0)
  expect(count(`ai_jobs WHERE person_id = ${WALTER}`)).toBe(0)
  expect(db.prepare('SELECT DISTINCT origin FROM facts WHERE person_id = ?').all(ZOE)).toEqual([{ origin: 'rule' }])
  expect(count(`facts WHERE person_id = ${WALTER}`)).toBe(1)
  expect(count(`messages WHERE person_id = ${ZOE}`)).toBe(3)
  // The user still finds them.
  const yoga = createYoga({ schema: buildSchema(db), logging: false })
  const res = await yoga.fetch('http://x/graphql?query={searchMessages(query:"zebrafish"){body} people{name}}')
  expect(JSON.stringify(await res.json())).toMatch(/zebrafish tanks.*Walter Walrus/s)
})

// Several of these are also stopped elsewhere, so the tests above would not notice if one of them was missing.
test('each reader leaves private people out by itself', async () => {
  const proposal = { agent: 'matchmaker' as const, personIds: [BEN, ZOE], messageIds: [2, 4], title: 'Something new', body: 'b' }
  expect(problemWith(db, proposal)).toBeFalsy()
  hide()
  expect(problemWith(db, proposal)).toBeTruthy()
  expect(readPerson(db, TODAY, ZOE)).toBeNull()
  expect(scopeOf(db, ZOE)).toBeUndefined()
  // Others may mention her name here, which is hidden where it is sent.
  expect(hideNames(db)(JSON.stringify([['t', 'walrus-app'].map((scope) => searchFacts(db, TODAY, { words: 'design', scope })), searchMessages(db, TODAY, { words: 'design' }), readInsights(db, [ADA, BEN], 'matchmaker'), agentMessages(db, TODAY, [4, 6])]))).not.toMatch(MARKERS)
  expect(hideNames(db)(JSON.stringify([...profiles(db)]))).not.toMatch(MARKERS)
  // Left behind by an older program, for instance.
  db.exec("INSERT INTO documents (key, kind, scope, insight_id, title, body, hash, tokens) VALUES ('i', 'insight', 't', 1, 't', 'zebrafish', 'h', 1)")
  await embedDocuments(db, embedder())
  expect(models()).not.toMatch(MARKERS)
  buildDocuments(db)
  await embedDocuments(db, embedder())
  sent = []
  await searchByMeaning(db, TODAY, embedder(), { query: 'friends of Zoe Zebrafish', scope: 't' })
  expect(sent).toHaveLength(1)
  expect(models()).toContain('[private]')
  // A question that can only be about what no model may read is not sent at all.
  sent = []
  await search(db, { query: 'anything', person: ZOE }, embedder())
  await search(db, { query: 'anything', scope: 'walrus-app' }, embedder())
  expect(sent).toEqual([])
})

test('groups: what a private person wrote in one is gone, the rest of it comes back without them', async () => {
  buildDocuments(db)
  await embedDocuments(db, embedder())
  const club = () => db.prepare('SELECT body FROM documents WHERE group_id = 1').all().map((d) => d.body).join()
  expect(club()).toMatch(/zebrafish design is ready[^]*good books/)
  setPrivate(db, [ZOE], true)
  expect(club()).toBe('')
  buildDocuments(db)
  expect(club()).toContain('good books')
  expect(club()).not.toContain('zebrafish design')
  // Marked while the request with everybody's messages is on its way: nothing is stored, and the others are read again without her.
  setPrivate(db, [ZOE], false)
  db.exec("UPDATE messages SET extracted_at = '2026-02-25' WHERE group_id IS NOT 1")
  sent = []
  onRequest = (n) => void (n === 1 && (expect(models()).toMatch(/zebrafish design/), setPrivate(db, [ZOE], true)))
  expect(await runLlm(db, createExtractor(ENV)!, { concurrency: 1 })).toMatchObject({ dropped: 0, failed: 0, remaining: 0, facts: 1 })
  expect(sent).toHaveLength(2)
  expect(sent[1].body).not.toMatch(MARKERS)
  expect(db.prepare("SELECT person_id AS p, message_id AS m FROM facts WHERE value = 'a new fact'").all()).toEqual([{ p: ADA, m: 10 }])
})

test('the views and openGroup agree about which groups are private', () => {
  const tags = [['private'], ['private/family'], ['private.x'], ['private-ish'], ['privateer'], ['x', 'private'], ['family'], []]
  tags.forEach((t, i) => db.prepare("INSERT INTO groups (id, source, external_id, name, props) VALUES (?, 't', ?, 'g', ?)").run(100 + i, `t${i}`, JSON.stringify({ tags: t })))
  const ids = (sql: string) => db.prepare(sql).all().map((r) => r.id)
  const open = ids(`SELECT id FROM groups WHERE id >= 100 AND ${openGroup('id')}`)
  expect(open).toEqual([103, 104, 106, 107])
  expect(ids('SELECT id FROM ai_groups WHERE id >= 100')).toEqual(open)
})

test('a group that becomes private stops what is under way, and nothing that cites it is left', async () => {
  db.exec("INSERT INTO insights (id, person_id, title, body) VALUES (9, 2, 'Ada and the narwhal', 'x'); INSERT INTO insight_messages VALUES (9, 11)")
  buildDocuments(db)
  const cites = 'documents WHERE insight_id = 9 OR group_id = 2'
  expect(count(cites)).toBe(2)
  onRequest = () => void setProps(db, 'GROUP', 2, { tags: ['private'] })
  expect((await ask('What about the family?')).status).toBe('failed')
  expect(sent).toHaveLength(1)
  expect(count(cites)).toBe(0)
  // Left behind by an older program, with one message of someone private in it.
  setPrivate(db, [ZOE], true)
  db.exec(`DELETE FROM documents; INSERT INTO documents (id, key, kind, scope, group_id, title, body, hash, tokens) VALUES (1, 'g', 'conversation', 't', 1, 't', 'x', 'h', 1);
    INSERT INTO document_messages (document_id, message_id) VALUES (1, 10)`)
  expect(count('ai_documents')).toBe(1)
  db.exec('INSERT INTO document_messages (document_id, message_id) VALUES (1, 9)')
  expect(count('ai_documents')).toBe(0)
})

test('two entries of one person that are brought together stay private if one of them was', () => {
  for (const [from, into] of [[ZOE, BEN], [ADA, ZOE]]) {
    setPrivate(db, [ADA, BEN], false)
    transaction(db, () => (setPrivate(db, [ZOE], true), mergePeople(db, from, into)))
    expect(count(`people WHERE id = ${into} AND ai_private`)).toBe(1)
    expect(count(`facts WHERE person_id = ${into} AND origin <> 'rule'`)).toBe(0)
    db.exec("INSERT OR IGNORE INTO people (id, name, source, external_id) VALUES (4, 'Zoe Zebrafish', 't', 'z')")
  }
})

test('the chat sees no property, contact or phone number of someone private, and no contact details among the properties of others', async () => {
  setProps(db, 'PERSON', ADA, { landline: 'call +49 30 1234567', mail: 'ada@secret.example' })
  db.exec(`UPDATE people SET name_source = 'none', external_id = '+4917012345678' WHERE id = ${BEN}`)
  hide()
  const ai = forAi(db)
  expect(readForChat(ai, TODAY, ZOE)).toBeNull()
  expect(JSON.stringify(readForChat(ai, TODAY, ADA))).not.toMatch(/1234567|secret\.example/)
  expect(contactDetails(ai, [ZOE, WALTER, ADA]).people.map((p) => (p as unknown as { person_id: number }).person_id)).toEqual([ADA])
  // Somebody without a name is shown to you with their number, never to a model.
  expect(await askApi('{ people { displayName } }')).not.toContain('12345678')
})

test('unmarking makes everything eligible again', async () => {
  db.exec("UPDATE messages SET extracted_at = '2026-02-25'")
  hide()
  setProps(db, 'PERSON', ZOE, { tags: ['private', 'x'] })
  buildDocuments(db)
  expect(estimateLlm(db).messages).toBe(0)
  transaction(db, () => (setPrivate(db, [ZOE], false), setSource(db, 'walrus-app', true)))
  buildDocuments(db)
  expect(count(`documents WHERE person_id = ${ZOE}`)).toBeGreaterThan(1)
  expect(count(`documents WHERE person_id = ${WALTER}`)).toBeGreaterThan(1)
  // Two direct ones, and what Zoe wrote in the group.
  expect(estimateLlm(db).messages).toBe(3)
  // The tag means the same, so it goes too.
  expect(db.prepare("SELECT props ->> '$.tags' AS tags FROM people WHERE id = ?").get(ZOE)).toEqual({ tags: '["x"]' })
  enqueueFor(db, ZOE, 'need')
  expect(countJobs(db).queued).toBeGreaterThan(0)
})

/** As the dashboard asks it. */
async function askDashboard(query: string, variables: object = {}) {
  const yoga = createYoga({ schema: buildSchema(db, { dashboard: true }), logging: false })
  return (await yoga.fetch('http://x/graphql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query, variables }) })).json()
}
const SET = 'mutation ($people: [ID!]!, $on: Boolean!, $tags: [PersonTagsInput!]) { setAiPrivate(people: $people, private: $on, tags: $tags) { changed people { id } tags { person tags } } }'
async function setInDashboard(people: number[], on: boolean, tags?: object[]) {
  const { data, errors } = await askDashboard(SET, { people, on, tags })
  expect(errors).toBeUndefined()
  return { ...data.setAiPrivate, people: data.setAiPrivate.people.map((p: { id: string }) => Number(p.id)) } as { changed: number; people: number[]; tags: { person: string; tags: string[] }[] }
}
const whoIsPrivate = () => db.prepare('SELECT id, ai_private AS private, props ->> \'$.tags\' AS tags FROM people ORDER BY id').all()

test('undoing "Keep away from AI" leaves those alone who were private before', async () => {
  setProps(db, 'PERSON', ZOE, { tags: ['private', 'x'] })
  const before = whoIsPrivate()
  const done = await setInDashboard([ADA, BEN, ZOE], true)
  expect(done).toEqual({ changed: 2, people: [ADA, BEN], tags: [] })
  await setInDashboard(done.people, false, done.tags)
  expect(whoIsPrivate()).toEqual(before)
})

test('undoing "Let AI read" makes only those private again who were, with their tags in the same order', async () => {
  setProps(db, 'PERSON', ZOE, { tags: ['a', 'private', 'private/family', 'x'] })
  setPrivate(db, [WALTER], true)
  const before = whoIsPrivate()
  const done = await setInDashboard([ADA, ZOE, WALTER], false)
  expect(done.people).toEqual([WALTER, ZOE])
  expect(done.tags).toEqual([{ person: String(ZOE), tags: ['a', 'private', 'private/family', 'x'] }])
  expect(count('people WHERE ai_private')).toBe(0)
  await setInDashboard(done.people, true, done.tags)
  expect(whoIsPrivate()).toEqual(before)
})

test('an undo keeps what the user did in between', async () => {
  const kept = await setInDashboard([ADA, BEN], true)
  // Tagged by hand after it, which is a decision of its own.
  setProps(db, 'PERSON', BEN, { tags: ['private'] })
  await setInDashboard(kept.people, false, kept.tags)
  expect(db.prepare('SELECT id FROM people WHERE ai_private').all()).toEqual([{ id: BEN }])

  const opened = await setInDashboard([BEN], false)
  setProps(db, 'PERSON', BEN, { tags: ['new'] })
  await setInDashboard(opened.people, true, opened.tags)
  expect(whoIsPrivate()).toContainEqual({ id: BEN, private: 1, tags: '["new","private"]' })
})

test('tags to put back can not be used to change anybody else, or to open somebody', async () => {
  setPrivate(db, [ZOE], true)
  await setInDashboard([ADA], true, [{ person: BEN, tags: ['private', 'planted'] }, { person: ADA, tags: ['private'] }])
  expect(whoIsPrivate()).toEqual([
    { id: 1, private: 0, tags: null }, { id: ADA, private: 1, tags: '["private"]' }, { id: BEN, private: 0, tags: null },
    { id: ZOE, private: 1, tags: '["zebrafish-friends"]' }, { id: WALTER, private: 0, tags: '["walrus-friends"]' },
  ])
})

test('messages can be asked for by id, oldest first, also those from groups', async () => {
  const { data } = await askDashboard('{ messagesById(ids: [10, 3, 1, 1, 999]) { id fromMe person { name } group { name } } }')
  expect(data.messagesById).toEqual([
    { id: '10', fromMe: false, person: { name: 'Ada Berg' }, group: { name: 'Design club of Zoe Zebrafish' } },
    { id: '1', fromMe: false, person: { name: 'Ada Berg' }, group: null },
    { id: '3', fromMe: true, person: { name: 'Ben Okoye' }, group: null },
  ])
  hide()
  expect(JSON.parse(await askApi('{ messagesById(ids: [1, 4, 6, 9, 10, 11]) { id } }')).data.messagesById).toEqual([{ id: '10' }, { id: '1' }])
})

test('a note that was found says which one it is', async () => {
  buildDocuments(db)
  const { data } = await askDashboard('{ search(query: "quokka", kinds: [NOTE]) { scope noteId } }')
  expect(data.search).toEqual([{ scope: 'reminders', noteId: '51' }])
})

test('the tag #private does the same as the switch, and nobody can hide the user from themselves', () => {
  setProps(db, 'PERSON', ZOE, { tags: ['Private/family'] })
  expect(count(`people WHERE ai_private AND id = ${ZOE}`)).toBe(1)
  setProps(db, 'PERSON', 1, { tags: ['private'] })
  expect(setPrivate(db, [1], true)).toBe(0)
  expect(count('ai_people WHERE id = 1')).toBe(1)
})

test('extraction: someone marked while their messages are on their way gets no facts', async () => {
  db.exec(`DELETE FROM facts WHERE person_id = ${ZOE}`)
  onRequest = () => void (models().includes('tanks') && setPrivate(db, [ZOE], true))
  const result = await runLlm(db, createExtractor(ENV)!, { concurrency: 1 })
  expect(result).toMatchObject({ dropped: 1, failed: 0, remaining: 0 })
  expect(count(`facts WHERE person_id = ${ZOE}`)).toBe(0)
  expect(count(`messages WHERE person_id = ${ZOE} AND extracted_at IS NOT NULL`)).toBe(0)
  expect(count(`facts WHERE value = 'a new fact' AND person_id = ${ADA}`)).toBe(1)
})

test('extraction: someone marked during a run is not sent, not even by a retry', async () => {
  onRequest = (n) => {
    if (n > 1) return
    // Walter's are the latest messages, so they go first. This answer makes the client try again.
    expect(models()).toMatch(/walrus/)
    hide()
    return new Response('busy', { status: 503 })
  }
  const result = await runLlm(db, createExtractor(ENV)!, { concurrency: 1 })
  expect(sent.slice(1).map((r) => r.body).join()).not.toMatch(MARKERS)
  // Walter, Zoe and the family group. The design club is read without Zoe.
  expect(result).toMatchObject({ dropped: 3, failed: 0, requests: 6 })
  expect(sent).toHaveLength(4)
  expect(models()).toContain('good books about design')
})

test('a program that started before the change can not store what it got', () => {
  hide()
  db.exec(`INSERT INTO facts (person_id, kind, value, origin) VALUES (${ZOE}, 'need', 'late', 'm'), (${WALTER}, 'need', 'late', 'm'), (${ADA}, 'need', 'late', 'm');
    UPDATE messages SET extracted_at = '2026-02-26';
    INSERT INTO documents (key, kind, person_id, title, body, hash, tokens) VALUES ('k', 'profile', ${ZOE}, 't', 'late', 'h', 1)`)
  expect(db.prepare("SELECT person_id FROM facts WHERE value = 'late'").all()).toEqual([{ person_id: ADA }])
  expect(count(`messages WHERE person_id IN (${ZOE}, ${WALTER}) AND extracted_at IS NOT NULL`)).toBe(0)
  expect(count(`documents WHERE person_id = ${ZOE}`)).toBe(0)
})

test('embedding: a batch on its way stores no vector of someone marked meanwhile, and a retry leaves them out', async () => {
  for (const status of [200, 503]) {
    setPrivate(db, [ZOE], false)
    setSource(db, 'walrus-app', true)
    db.exec('DELETE FROM documents')
    buildDocuments(db)
    sent = []
    onRequest = (n) => {
      if (n > 1) return
      expect(models()).toMatch(MARKERS)
      hide()
      if (status !== 200) return new Response('{}', { status, headers: { 'retry-after': '0' } })
    }
    const result = await embedDocuments(db, embedder(), { concurrency: 1 })
    expect(result.remaining).toBe(0)
    expect(count('documents')).toBeGreaterThan(3)
    expect(count('vectors')).toBe(count('documents'))
    expect(count(`vectors v JOIN documents d ON d.id = document_id WHERE person_id IN (${ZOE}, ${WALTER})`)).toBe(0)
    expect(sent.slice(1).map((r) => r.body).join()).not.toMatch(MARKERS)
    if (status !== 200) expect(sent.length).toBeGreaterThan(1)
  }
}, 20_000)

test('agents: a job stops before its next request, and its lease is gone', async () => {
  enqueueFor(db, ZOE, 'need')
  const job = claim(db)!
  onRequest = () => void hide()
  await expect(work(job.kind, job.personId)).rejects.toThrow(KeptPrivate)
  expect(sent).toHaveLength(1)
  let saved = false
  finish(db, job, { tokens: 1, cost: 1 }, () => void (saved = true))
  expect(saved).toBe(false)
  // Also a job about somebody else, whose search results could hold the private person.
  setPrivate(db, [ZOE], false)
  sent = []
  await expect(work('matchmaker', ADA)).rejects.toThrow(KeptPrivate)
  expect(sent).toHaveLength(1)
  // And one whose last answer is the one on its way, as nothing after it would notice.
  setPrivate(db, [ZOE], false)
  sent = []
  onRequest = () => (setPrivate(db, [ZOE], true), Response.json({ choices: [{ index: 0, message: { role: 'assistant', content: 'none' }, finish_reason: 'stop' }], usage }))
  await expect(work('matchmaker', ADA)).rejects.toThrow(KeptPrivate)
})

test('agents: the client itself does not try again with what was taken away', async () => {
  onRequest = () => (hide(), new Response('{}', { status: 503 }))
  await expect(work('matchmaker', ADA)).rejects.toThrow(KeptPrivate)
  expect(sent).toHaveLength(1)
}, 20_000)

test('waiting jobs are dropped or put on hold, and none are added for someone private', () => {
  enqueueExisting(db)
  hide()
  enqueueFor(db, ZOE, 'need')
  enqueueFor(db, WALTER, 'need')
  enqueueExisting(db)
  // However it got there.
  db.exec(`INSERT INTO jobs (kind, person_id, run_at) VALUES ('matchmaker', ${ZOE}, 0)`)
  expect(count(`jobs WHERE person_id = ${WALTER} AND kind = 'matchmaker' AND status = 'queued'`)).toBe(1)
  const people = new Set<number>()
  for (let job; (job = claim(db)); ) {
    people.add(job.personId)
    finish(db, job, { tokens: 0, cost: 0 }, () => {})
  }
  expect([...people].sort()).toEqual([ADA, BEN])
  expect(countJobs(db).queued).toBe(0)
})

test('chat: stops at once, and earlier answers are left out of the next question', async () => {
  const first = await ask('Who has a zebrafish?')
  expect(models()).toMatch(/zebrafish design/)
  sent = []
  onRequest = () => void hide()
  const second = await ask('Tell me about Zoe Zebrafish')
  expect(second).toMatchObject({ status: 'failed', note: expect.stringContaining('Ask again') })
  expect(sent).toHaveLength(1)
  onRequest = () => {}
  sent = []
  expect((await ask('Is there anyone you can not see?', first.chatId)).status).toBe('done')
  // The user's own earlier question "Who has a zebrafish?" names an animal, not her.
  expect(models().replaceAll('Who has a zebrafish?', '')).not.toMatch(MARKERS)
  expect(models()).toContain('This earlier answer is left out')
  expect(models()).toMatch(/people_kept_private\W+1/)
})

test('the chat can not change who is private, or suggest it', () => {
  const { answerId } = startAnswer(db, { chatId: null, text: 'x', replaceFrom: null, model: 'm' })
  expect(() => propose(db, answerId, { kind: 'tag_people', args: { person_ids: [ADA], tags: ['Private'] } }, forAi(db))).toThrow('only for the user')
  hide()
  expect(() => propose(db, answerId, { kind: 'tag_people', args: { person_ids: [ZOE], tags: ['x'] } }, forAi(db))).toThrow()
  expect(() => propose(db, answerId, { kind: 'set_insight_status', args: { insight_id: 1, status: 'done' } }, forAi(db))).toThrow()
})

test('the API for coding agents can not change anything', async () => {
  hide()
  for (const mutation of ['setAiPrivate(people: [4], private: false) { changed }', 'setAiSource(source: "walrus-app", on: true) { on }', 'setProps(on: PERSON, id: 2, props: {a: 1})', 'addNote(input: {title: "x"}) { id }'])
    expect(JSON.parse(await askApi(`mutation { ${mutation} }`)).errors).toBeTruthy()
  expect(count('people WHERE ai_private')).toBe(1)
  expect(count("ai_sources WHERE source = 'walrus-app' AND allowed")).toBe(0)
  expect(count("notes WHERE title = 'x'")).toBe(0)
})

test('a new source is off until it is switched on, and a run says why it sends nothing', async () => {
  const line = 'We are looking for somebody who can build a garden shed'
  importBatch(db, { people: [{ source: 'signal', id: 's', name: 'Sam Shed' }], messages: [{ source: 'signal', id: 'm', personId: 's', fromMe: false, body: line, sentAt: '2026-02-01T00:00:00Z' }], skipped: {} })
  runRules(db)
  enqueueExisting(db)
  buildDocuments(db)
  await runLlm(db, createExtractor(ENV)!, { source: 'signal' })
  await embedDocuments(db, embedder(), { source: 'signal' })
  expect(sent).toEqual([])
  expect(claim(db, undefined, 'signal')).toBeUndefined()
  const cost = estimateSource(db, 'signal', ENV as never)
  expect(cost).toMatchObject({ people: 1, messages: 1, unread: 1, jobs: 1 })
  expect(cost.cost).toBeGreaterThan(0)
  db.exec("INSERT INTO jobs (kind, person_id, run_at, status, tokens) SELECT 'follow-up', id, 0, 'done', 5 FROM people WHERE source = 'signal'")
  expect(estimateSource(db, 'signal', ENV as never).jobs).toBe(0)
  expect(estimateSource(db, 'signal', { ...ENV, LLM_MODEL: 'other/model' } as never).cost).toBeNull()
  setSource(db, 'signal', true)
  await runLlm(db, createExtractor(ENV)!, { source: 'signal' })
  expect(sent).toHaveLength(1)
  expect(models()).toContain(line)
})

test.each(['gmail', 'google-contacts', 'google-chat', 'apple-mail', 'notion'])('%s is off for every model until you switch it on, and on its own', async (source) => {
  // As in a new database. Notion is switched on above, for its notes.
  db.prepare('DELETE FROM ai_sources WHERE source = ?').run(source)
  const line = 'We are looking for somebody who can build a garden shed'
  const other = source === 'gmail' ? 'apple-mail' : 'gmail'
  const batch = (source: string, text: string) => ({ people: [{ source, id: 'sam@shed.example', name: 'Sam Shed', role: 'Builder' }], messages: [{ source, id: 'm', personId: 'sam@shed.example', fromMe: false, body: text, sentAt: '2026-02-01T00:00:00Z' }], skipped: {} })
  importBatch(db, batch(source, line))
  importBatch(db, batch(other, 'The other one is about a greenhouse'))
  const run = async () => {
    runRules(db)
    enqueueExisting(db)
    buildDocuments(db)
    await runLlm(db, createExtractor(ENV)!, { source })
    await embedDocuments(db, embedder(), { source })
  }
  await run()
  expect(sent).toEqual([])
  expect(claim(db, undefined, source)).toBeUndefined()
  for (const view of ['ai_people WHERE source', 'ai_messages WHERE channel']) expect(db.prepare(`SELECT count(*) AS n FROM ${view} = ?`).get(source)).toEqual({ n: 0 })
  setSource(db, source, true)
  await run()
  expect(models()).toContain(line)
  expect(models()).not.toContain('greenhouse')
})

test('--source reads only that one', async () => {
  await runLlm(db, createExtractor(ENV)!, { source: 'walrus-app' })
  buildDocuments(db)
  await embedDocuments(db, embedder(), { source: 'walrus-app' })
  expect(models()).toMatch(/walrus/i)
  expect(models()).not.toMatch(/zebrafish/i)
})

test('someone private stays private when they come in again from another source', () => {
  setPrivate(db, [ZOE], true)
  setSource(db, 'new', true)
  importBatch(db, { people: [{ source: 'new', id: '1', name: 'zoe zebrafish' }, { source: 'new', id: '2', name: 'Z', email: 'ZOE@zebrafish.example' }, { source: 'new', id: '3', name: 'Zoe' }], messages: [], skipped: {} })
  expect(db.prepare("SELECT name, ai_private AS p FROM people WHERE source = 'new' ORDER BY id").all()).toEqual([{ name: 'zoe zebrafish', p: 1 }, { name: 'Z', p: 1 }, { name: 'Zoe', p: 0 }])
  // One who was there before is only pointed out.
  setPrivate(db, [count('people')], false)
  expect(sameElsewhere(db, [ZOE])).toEqual([])
})

test('names are hidden in any spelling, but not inside other words or names', () => {
  db.exec("INSERT INTO people (name, source, ai_private) VALUES ('Will', 't', 1), ('Ada Berg', 'z', 1), ('José Müller-Lüdenscheidt', 't', 1), ('A+ (work)', 't', 1), ('Xi', 't', 1)")
  setPrivate(db, [ZOE], true)
  const hide = hideNames(db)
  expect(hide('ZOE zebrafish, Zoe-Zebrafish and Zebrafish, Will')).toBe('[private], [private] and Zebrafish, [private]')
  expect(hide('I will ask Willa about Zoe Zebrafishes')).toBe('I will ask Willa about Zoe Zebrafishes')
  expect(hide('josé müller-lüdenscheidt!')).toBe('[private]!')
  // Somebody the models may read has the same name.
  expect(hide('Ada Berg')).toBe('Ada Berg')
})

test('counts say how much is left out, never who', () => {
  hide()
  expect(withheld(db)).toEqual([
    { source: 't', off: false, people: 3, messages: 9, privatePeople: 1, privateMessages: 4, events: 0, notes: 0, privateNotes: 0, uncheckedNotes: 0 },
    { source: 'walrus-app', off: true, people: 1, messages: 2, privatePeople: 0, privateMessages: 0, events: 0, notes: 0, privateNotes: 0, uncheckedNotes: 0 },
    { source: 'apple-notes', off: true, people: 0, messages: 0, privatePeople: 0, privateMessages: 0, events: 0, notes: 2, privateNotes: 1, uncheckedNotes: 0 },
    { source: 'calendar', off: true, people: 0, messages: 0, privatePeople: 0, privateMessages: 0, events: 2, notes: 0, privateNotes: 0, uncheckedNotes: 0 },
    { source: 'calls', off: false, people: 0, messages: 0, privatePeople: 0, privateMessages: 0, events: 2, notes: 0, privateNotes: 0, uncheckedNotes: 0 },
    { source: 'notion', off: true, people: 0, messages: 0, privatePeople: 0, privateMessages: 0, events: 0, notes: 2, privateNotes: 1, uncheckedNotes: 0 },
    { source: 'reminders', off: false, people: 0, messages: 0, privatePeople: 0, privateMessages: 0, events: 0, notes: 3, privateNotes: 2, uncheckedNotes: 1 },
  ])
})

test('meetings and calls: no title of a private one, no event with only private people, and the tie to you does not give away how many', () => {
  const ai = forAi(db)
  const ids = (from: Db, sql: string) => from.prepare(sql).all().map((r) => Object.values(r)[0])
  db.exec(`INSERT INTO events (id, source, external_id, kind, title, starts_at) VALUES (5, 'calls', 'both', 'call', 'x', '2001-01-01T00:00:00.000Z'), (6, 'calls', 'nobody', 'call', 'x', '2001-01-01T00:00:00.000Z');
    INSERT INTO event_people VALUES (5, ${ADA}, 1), (5, ${ZOE}, 1)`)
  expect(ids(ai, 'SELECT id FROM events ORDER BY id')).toEqual([1, 2, 3, 4, 5])
  hide()
  expect(ids(ai, 'SELECT id FROM events ORDER BY id')).toEqual([4, 5])
  expect(ai.prepare('SELECT DISTINCT uid, external_id FROM events').all()).toEqual([{ uid: null, external_id: null }])
  expect(ids(ai, 'SELECT title FROM events ORDER BY id')).toEqual(['Quokka call with Zoe Zebrafish', 'x'])
  expect(ids(ai, 'SELECT DISTINCT person_id FROM event_people')).toEqual([ADA])
  expect(ids(ai, 'SELECT event_id FROM contacts ORDER BY 1')).toEqual([4, 5])
  // Two messages outside of groups and two calls. The meetings are left out.
  expect(ids(ai, `SELECT strength FROM connections WHERE target_id = ${ADA}`)).toEqual([1 + Math.log10(1 + 2 + 2)])
  // Somebody without any of that keeps the number, which you may have set yourself.
  setSource(db, 'calendar', true)
  expect(ids(ai, `SELECT strength FROM connections WHERE target_id = ${ADA}`)).toEqual([3.14159])
  // Private is private in every copy and on every date of it, and #private in the title says the same.
  const titles = () => ids(ai, "SELECT title FROM events WHERE source = 'calendar' ORDER BY id")
  expect(titles()).toEqual(['Okapi lunch', null])
  db.exec(`INSERT INTO events (id, source, external_id, uid, kind, title, starts_at) VALUES (7, 'calendar', 'moved', 'okapi-2', 'meeting', 'Aardvark dinner, moved', '2001-01-01T00:00:00.000Z'), (8, 'calendar', 'tag', 'tag', 'meeting', 'Aardvark #Private', '2001-01-01T00:00:00.000Z');
    INSERT INTO event_people VALUES (7, ${ADA}, 1), (8, ${ADA}, 1)`)
  expect(titles()).toEqual(['Okapi lunch', null, null, null])
  // You still see everything.
  expect(count('events')).toBe(8)
  expect(count("events WHERE title = 'Okapi lunch'")).toBe(1)
})

test('the calendar, the calls and each app with notes have a switch of their own', async () => {
  const yoga = createYoga({ schema: buildSchema(db), logging: false })
  const mutate = async (source: string, on: boolean) => JSON.stringify(await (await yoga.fetch('http://x/graphql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: `mutation { setAiSource(source: "${source}", on: ${on}) { on events notes } }` }) })).json())
  for (const source of ['calendar', 'calls']) {
    const [met, before] = [readPerson(db, TODAY, ADA), restrictions(db).n]
    expect(await mutate(source, false)).toContain('"on":false,"events":2')
    expect(restrictions(db).n).toBe(before + 1)
    expect(readPerson(db, TODAY, ADA)).not.toEqual(met)
  }
  expect(readPerson(db, TODAY, ADA)).not.toHaveProperty('meetings_and_calls')
  expect(estimateSource(db, 'calendar', ENV as never)).toMatchObject({ events: 2, tokens: 0, cost: 0 })
  setPrivate(db, [ZOE], true)
  expect(estimateSource(db, 'calls', ENV as never).events).toBe(1)
  expect(await mutate('calls', true)).toContain('"on":true')
  expect(readPerson(db, TODAY, ADA)).toHaveProperty('meetings_and_calls')
  expect(skippedLines(db).join()).toMatch(/1 note from Apple Notes, because they are private[^]*Calendar \(2 meetings\)/)
  buildDocuments(db)
  const documents = "documents WHERE scope = 'reminders'"
  expect(count(documents)).toBe(1)
  const before = restrictions(db).n
  expect(await mutate('reminders', false)).toContain('"on":false,"events":0,"notes":3')
  expect(restrictions(db).n).toBe(before + 1)
  expect(count(documents)).toBe(0)
  buildDocuments(db)
  expect(count(documents)).toBe(0)
  expect(skippedLines(db).join()).toContain('Reminders (3 notes), because this source is switched off')
  expect(estimateSource(db, 'reminders', ENV as never)).toMatchObject({ notes: 1, messages: 0, people: 0, readTokens: 0, jobs: 0, tokens: expect.any(Number) })
  expect(estimateSource(db, 'reminders', ENV as never).tokens).toBeGreaterThan(20)
  expect(await mutate('reminders', true)).toContain('"on":true')
  buildDocuments(db)
  expect(count(documents)).toBe(1)
})

test.each(['google-keep', 'google-drive'])('notes from %s start switched off, are read once they are on, and never if they are private', async (source) => {
  const note = (id: string, title: string, more = {}) => ({ source, id, title, body: `${title} for Ada Berg`, createdAt: '2026-01-01T00:00:00Z', ...more })
  const secret = source === 'google-keep' ? note('l', 'Pangolin label', { path: 'Archive / Ideas, Private' }) : note('l', 'Pangolin text', { path: 'Work / #private' })
  importBatch(db, { people: [], messages: [], skipped: {}, notes: [note('k', 'Wombat plan'), secret, note('t', 'Pangolin tag'), note('w', 'Pangolin #private')] })
  setProps(db, 'NOTE', Number(db.prepare("SELECT id FROM notes WHERE title = 'Pangolin tag'").get()!.id), { tags: ['private'] })
  const query = `{ importedNotes(scope: "${source}") { total notes { title body } } }`
  const all = async () => {
    sent = []
    buildDocuments(db)
    await embedDocuments(db, embedder(), {})
    return JSON.stringify([await askApi(query), db.prepare('SELECT title, body FROM documents').all(), findNotes(forAi(db), {}, 30)]) + models()
  }
  expect(await all()).not.toMatch(/wombat|pangolin/i)
  setSource(db, source, true)
  const on = await all()
  expect(models()).toMatch(/wombat plan for ada/i)
  expect(on).not.toMatch(NEVER)
  setSource(db, source, false)
  expect(await all()).not.toMatch(/wombat|pangolin/i)
  const res = await createYoga({ schema: buildSchema(db), logging: false }).fetch(`http://x/graphql?query=${encodeURIComponent(query)}`)
  expect((await res.json()).data.importedNotes.total).toBe(4)
})

test('pages from Notion: models get what is open while it is switched on, and you see all of it', async () => {
  const query = '{ importedNotes(scope: "notion") { total sources { name } notes { title } } note(id: 52) { title people { name } } closed: note(id: 53) { title } people { name mentionedIn { title } } }'
  const mine = async () => {
    const yoga = createYoga({ schema: buildSchema(db), logging: false })
    return (await (await yoga.fetch(`http://x/graphql?query=${encodeURIComponent(query)}`)).json()).data
  }
  const mentions = (data: any, name: string) => data.people.find((p: any) => p.name === name)?.mentionedIn.map((n: any) => n.title)
  setPrivate(db, [ZOE], true)
  const read = async () => JSON.parse(await askApi(query))
  const on = await read()
  expect(on.errors).toBeUndefined()
  expect(on.data).toMatchObject({ importedNotes: { total: 1, notes: [{ title: 'Capybara plan' }] }, note: { title: 'Capybara plan', people: [{ name: 'Ada Berg' }] }, closed: null })
  expect(new Set(mentions(on.data, 'Ada Berg'))).toEqual(new Set(['Capybara plan', 'Quokka design for [private]']))
  expect(count('ai_note_people')).toBe(2)
  setSource(db, 'notion', false)
  const off = await read()
  expect(off.errors).toBeUndefined()
  expect(off.data).toMatchObject({ importedNotes: { total: 0, notes: [] }, note: null, closed: null })
  expect(mentions(off.data, 'Ada Berg')).toEqual(['Quokka design for [private]'])
  const own = await mine()
  expect(own.note.people.map((p: any) => p.name)).toEqual(['Ada Berg', 'Zoe Zebrafish'])
  expect(own.closed.title).toBe('Pangolin design')
  expect(mentions(own, 'Zoe Zebrafish')).toEqual(['Capybara plan'])
  // A copy in My world has no source, so sharing that is a choice of its own.
  await createYoga({ schema: buildSchema(db), logging: false }).fetch('http://x/graphql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: 'mutation { copyNote(id: 52, shared: true) { id } }' }) })
  const copy = JSON.parse(await askApi('{ notes { title excerpt people { name } } }')).data.notes.find((n: any) => n.title === 'Capybara plan')
  expect(copy).toEqual({ title: 'Capybara plan', excerpt: 'Capybara design with Ada Berg and [private]', people: [] })
})

test('a note that you make private is gone at once, and stops what is under way', async () => {
  buildDocuments(db)
  await embedDocuments(db, embedder())
  const documents = 'documents WHERE note_id = 52'
  expect(count(documents)).toBe(1)
  sent = []
  onRequest = () => void setProps(db, 'NOTE', 52, { tags: ['x', 'private'] })
  expect((await ask('What is the plan?')).status).toBe('failed')
  expect(sent).toHaveLength(1)
  expect(count(documents)).toBe(0)
  onRequest = () => {}
  buildDocuments(db)
  expect(count(documents)).toBe(0)
  expect(forAi(db).prepare('SELECT count(*) AS n FROM notes WHERE id = 52').get()).toEqual({ n: 0 })
  // Whatever wrote it, there is no document of a private note, nor one that is left behind.
  db.exec("INSERT INTO documents (key, kind, scope, note_id, title, body, hash, tokens) VALUES ('late', 'note', 'notion', 52, 't', 'b', 'h', 1)")
  expect(count(documents)).toBe(0)
  setProps(db, 'NOTE', 52, { tags: ['x'] })
  buildDocuments(db)
  expect(count(documents)).toBe(1)
  // On its way to be embedded, which must not store a vector either.
  onRequest = () => void db.exec("UPDATE notes SET body = body || ' #private' WHERE id = 52")
  await embedDocuments(db, embedder(), { source: 'notion' })
  expect(count("vectors v JOIN documents d ON d.id = v.document_id WHERE d.scope = 'notion'")).toBe(0)
})

test('one note is kept away by hand and opened again, except what is private in its app', async () => {
  const yoga = createYoga({ schema: buildSchema(db), logging: false })
  const set = async (id: number, on: boolean) => (await (await yoga.fetch('http://x/graphql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: `mutation { setNotePrivate(id: ${id}, on: ${on}) { private privateBecause aiReads } }` }) })).json()).data?.setNotePrivate
  const open = { private: false, privateBecause: null, aiReads: true }
  expect(await set(52, true)).toEqual({ private: true, privateBecause: 'TAG', aiReads: false })
  expect(count('documents WHERE note_id = 52')).toBe(0)
  expect(await set(52, false)).toEqual(open)
  expect(count('documents WHERE note_id = 52')).toBe(1)
  // Waits for the next import, which you can decide earlier.
  expect(await set(55, false)).toEqual(open)
  expect(await set(56, false)).toEqual({ private: true, privateBecause: 'APP', aiReads: false })
  expect(await set(54, false)).toEqual({ private: true, privateBecause: 'TEXT', aiReads: false })
  // Notes in My world have their tags.
  expect(await set(Number(db.prepare("SELECT id FROM notes WHERE scope = 'world'").get()!.id), false)).toBeUndefined()
  expect(await askApi('mutation { setNotePrivate(id: 53, on: false) { id } }')).toContain('errors')
  expect(count('notes WHERE id = 53 AND ai_private')).toBe(1)
})

test('notes from an app start switched off', () => {
  importBatch(db, { people: [], messages: [], skipped: {}, notes: [{ source: 'journal', id: '1', title: 'Shed', body: 'Plans for a shed', createdAt: '2026-01-01T00:00:00Z' }] })
  buildDocuments(db)
  const seen = () => [count("ai_notes WHERE scope = 'journal'"), count("documents WHERE scope = 'journal'")]
  expect(seen()).toEqual([0, 0])
  setSource(db, 'journal', true)
  buildDocuments(db)
  expect(seen()).toEqual([1, 1])
})

test('the database and isPrivate agree about which notes are private', () => {
  const add = db.prepare('INSERT INTO notes (id, scope, title, body, props) VALUES (?, ?, ?, ?, ?)')
  const cases: [string, string, object][] = [
    ['a', '', { tags: ['private'] }], ['a', '', { tags: ['#Private'] }], ['a', '', { tags: 'Private' }], ['a', '', { tags: ['x', 'private/health'] }], ['a #PRIVATE', '', {}], ['a', 'x\n(#private)', {}],
    ['a', '#private', {}], ['a', 'x #private.', {}], ['a', '', { path: 'Home / #private / Diary' }], ['a', '', { kept_private: 'app' }], ['a', '', { kept_private: 'unchecked' }],
    ['a', '', { tags: ['private-equity'] }], ['a', '', { tags: ['privately', 'x'] }], ['a', 'private', {}], ['a', '#private-equity #privateer #private_x', {}], ['a', '', { path: 'Private' }], ['a', '', { tags: [] }], ['a', '', {}],
  ]
  cases.forEach(([title, body, props], i) => add.run(100 + i, i % 2 ? 'world' : 'notion', title, body, JSON.stringify(props)))
  const expected = cases.map(([title, body, props]) => Number(isPrivate({ title, body, props: props as Props })))
  expect(expected.join('')).toBe('111111111110000000')
  const stored = () => db.prepare('SELECT ai_private AS p FROM notes WHERE id >= 100 ORDER BY id').all().map((r) => r.p)
  expect(stored()).toEqual(expected)
  // And after a change, in either direction.
  cases.forEach(([title, body, props], i) => db.prepare('UPDATE notes SET title = ?, body = ?, props = ? WHERE id = ?').run(title, body, JSON.stringify(props), 100 + cases.length - 1 - i))
  expect(stored()).toEqual(expected.toReversed())
})

test('an answer that is on its way stops when the calendar is switched off', async () => {
  onRequest = () => void setSource(db, 'calendar', false)
  expect((await ask('When did I last meet Ada?')).status).toBe('failed')
  expect(sent).toHaveLength(1)
})

test('somebody private who comes in again with a meeting stays private', () => {
  setPrivate(db, [ZOE], true)
  importBatch(db, { people: [], messages: [], skipped: {}, events: [{ source: 'calendar', id: 'new', kind: 'meeting', startsAt: '2026-01-01T00:00:00.000Z', others: 1, people: [{ handle: 'zoe@other.example', name: 'Zoe Zebrafish', counts: true }] }] })
  expect(db.prepare("SELECT ai_private AS p FROM people WHERE source = 'calendar'").all()).toEqual([{ p: 1 }])
})

const MIGRATIONS = new URL('../migrations/', import.meta.url)
/** A database from before the other migrations came. */
function oldDb(path: string, has: (file: string) => boolean, data: string) {
  const old = new DatabaseSync(path)
  const files = readdirSync(MIGRATIONS).filter(has).sort()
  for (const file of files) old.exec(readFileSync(new URL(file, MIGRATIONS), 'utf8'))
  old.exec('CREATE TABLE migrations (name TEXT PRIMARY KEY) WITHOUT ROWID')
  for (const file of files) old.prepare('INSERT INTO migrations VALUES (?)').run(file)
  old.exec(`PRAGMA user_version = ${files.length}; ${data}`)
  old.close()
}

test('the migrations end in the same place, from nothing and from a database that already has groups', () => {
  const path = join(dir, 'groups.db')
  // 011, 012 and 015 come after 013 there.
  oldDb(path, (f) => f < '009' || f.startsWith('013'), `
    INSERT INTO people (id, name, source, external_id, props) VALUES (1, 'Me', 'manual', 'me', '{}'), (2, 'A', 'whatsapp', 'a', '{}'), (3, 'B', 'imessage', 'b', '{"tags":["private"]}'), (4, 'C', 'contacts', 'c', '{}');
    INSERT INTO groups (id, source, external_id, name, props) VALUES (1, 'whatsapp', 'g', 'Open', '{}'), (2, 'whatsapp', 'h', 'Closed', '{"tags":["private"]}');
    INSERT INTO messages (id, person_id, channel, body, clean_body, sent_at, group_id) VALUES (1, 2, 'whatsapp', 'x', 'x', '2026-01-01', NULL), (2, 2, 'whatsapp', 'x', 'x', '2026-01-01', 1), (3, 2, 'whatsapp', 'x', 'x', '2026-01-01', 2);
    INSERT INTO notes (scope, kind, title) VALUES ('reminders', 'task', 'x')`)
  const db = openDb(path)
  const fresh = openDb(join(dir, 'fresh.db'))
  const shape = (d: Db) => (d.prepare("SELECT type, name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY 1, 2").all() as { type: string; name: string }[]).map(({ type, name }) => {
    // The order of the columns depends on which migration came first.
    const columns = type === 'table' || type === 'view' ? d.prepare('SELECT name FROM pragma_table_info(?) ORDER BY 1').all(name).map((c) => c.name) : d.prepare('SELECT sql FROM sqlite_schema WHERE name = ?').get(name)?.sql
    return [type, name, columns]
  })
  expect(shape(db)).toEqual(shape(fresh))
  expect(shape(db).filter(([type]) => type === 'view').map(([, name]) => name)).toEqual(expect.arrayContaining(['ai_events', 'ai_event_people', 'ai_contacts', 'ai_groups', 'contacts']))
  const all = (sql: string) => db.prepare(sql).all().map((r) => Object.values(r)[0])
  for (const d of [db, fresh]) expect(d.prepare('SELECT name FROM migrations ORDER BY 1').all().map((r) => r.name)).toEqual(readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort())
  expect(all('SELECT source FROM ai_sources WHERE allowed ORDER BY 1')).toEqual(['contacts', 'imessage', 'manual', 'whatsapp'])
  expect(all('SELECT id FROM ai_people ORDER BY 1')).toEqual([1, 2, 4])
  expect(all('SELECT id FROM ai_messages ORDER BY 1')).toEqual([1, 2])
  expect(fresh.prepare('SELECT source FROM ai_sources').all()).toEqual([{ source: 'manual' }])
  // What comes in from now on is off.
  importBatch(db, { people: [], messages: [], skipped: {}, events: [{ source: 'calendar', id: 'm', kind: 'meeting', startsAt: '2026-01-01T00:00:00.000Z', others: 1, people: [{ handle: 'n@x.example', name: 'New Person', counts: true }] }] })
  expect(all('SELECT count(*) FROM events')).toEqual([1])
  expect(all('SELECT count(*) FROM ai_events')).toEqual([0])
  expect(db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' })
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  db.close()
  fresh.close()
})

/** What 018 adds or replaces, which the tests of older migrations leave out. */
const IN_018 = ['ai_notes', 'ai_note_people', 'ai_documents', 'ai_events', 'note_privacy', 'documents_ai_notes_bi', 'notes_private_ai', 'notes_private_au', 'notes_ai_private_on']

/** What 020 adds or replaces. Its own tests are in ingest/accounts.test.ts. */
const IN_020 = ['ai_accounts', 'ai_person_accounts', 'notes_au']
/** The same for 024, tested in agents/queue.test.ts. */
const IN_024 = ['ai_sources_off', 'extract_failures_edited']
const olderThan18 = (s: Record<string, unknown>) => ![...IN_018, ...IN_020, ...IN_024].includes(String(s.name))
const withoutAccount = ({ account_id: _, ...row }: Record<string, unknown>) => row
// And what 025 adds, tested in usage-page.test.ts.
IN_020.push('ai_model_calls', 'ai_usage_before')

test('the migration for Notion runs on a database that has all the others, and leaves every view, trigger and choice as it was', () => {
  const path = join(dir, 'live.db')
  oldDb(path, (f) => f < '009' || ['011', '012', '013', '015'].includes(f.slice(0, 3)), `
    INSERT INTO people (id, name, source, external_id, ai_private) VALUES (1, 'Me', 'manual', 'me', 0), (2, 'A', 'gmail', 'a', 0), (3, 'B', 'gmail', 'b', 1), (4, 'C', 'calendar', 'c', 0);
    INSERT INTO ai_sources VALUES ('gmail', 1), ('calendar', 0);
    UPDATE ai_restrictions SET n = 7, at = 8;
    INSERT INTO notes (scope, kind, title, props) VALUES ('apple-notes', 'note', 'x', '{"imported_id":"1","tags":["private"]}')`)
  const read = () => {
    const d = new DatabaseSync(path)
    const all = (sql: string) => d.prepare(sql).all()
    const state = {
      schema: all("SELECT type, name, sql FROM sqlite_schema WHERE type IN ('view', 'trigger') OR name GLOB 'ai_*' ORDER BY 1, 2").filter(olderThan18),
      rows: ['ai_sources', 'ai_restrictions', 'ai_people', 'people'].map((t) => all(`SELECT * FROM ${t}`)),
    }
    const migrations = all('SELECT name FROM migrations ORDER BY 1').map((r) => r.name)
    d.close()
    return { ...state, migrations }
  }
  const before = read()
  expect(before.schema.length).toBeGreaterThan(20)
  openDb(path).close()
  const after = read()
  expect(after.migrations.filter((m) => !before.migrations.includes(m))).toEqual(['016_threads.sql', '017_note_people.sql', '018_ai_notes.sql', ...readdirSync(MIGRATIONS).filter((f) => f >= '019' && f.endsWith('.sql')).sort()])
  expect(after.schema).toEqual(before.schema)
  expect(after.rows).toEqual(before.rows)
  // And once more changes nothing.
  openDb(path).close()
  expect(read()).toEqual(after)
})

test('the migration for Slack runs after all the others too, and the views show its column with their conditions as they were', () => {
  const path = join(dir, 'live.db')
  oldDb(path, (f) => f < '009' || ['011', '012', '013', '015', '017'].includes(f.slice(0, 3)), `
    INSERT INTO people (id, name, source, external_id, ai_private) VALUES (1, 'Me', 'manual', 'me', 0), (2, 'A', 'slack', 'a', 0), (3, 'B', 'slack', 'b', 1), (4, 'C', 'whatsapp', 'c', 0);
    INSERT INTO ai_sources VALUES ('slack', 1), ('whatsapp', 0);
    INSERT INTO groups (id, source, external_id, name, props) VALUES (1, 'slack', 'g', 'Open', '{}'), (2, 'slack', 'h', 'Closed', '{"tags":["private"]}');
    INSERT INTO messages (id, person_id, channel, body, clean_body, sent_at, group_id) VALUES (1, 2, 'slack', 'x', 'x', '2026-01-01', NULL), (2, 2, 'slack', 'x', 'x', '2026-01-01', 1),
      (3, 2, 'slack', 'x', 'x', '2026-01-01', 2), (4, 3, 'slack', 'x', 'x', '2026-01-01', 1), (5, 4, 'whatsapp', 'x', 'x', '2026-01-01', NULL)`)
  const schema = (d: Db) => d.prepare("SELECT type, name, sql FROM sqlite_schema WHERE type IN ('view', 'trigger') OR name GLOB 'ai_*' ORDER BY 1, 2").all().filter(olderThan18)
  const old = new DatabaseSync(path)
  const before = schema(old)
  old.close()
  const db = openDb(path)
  expect(db.prepare("SELECT name FROM migrations WHERE name GLOB '016*'").all()).toEqual([{ name: '016_threads.sql' }])
  expect(schema(db)).toEqual(before)
  db.exec("UPDATE messages SET thread_at = '2025-12-31'")
  expect(db.prepare('SELECT id, thread_at AS at FROM ai_messages ORDER BY id').all()).toEqual([{ id: 1, at: '2025-12-31' }, { id: 2, at: '2025-12-31' }])
  expect(db.prepare('SELECT id, thread_at AS at FROM ai_direct_messages').all()).toEqual([{ id: 1, at: '2025-12-31' }])
  db.close()
  openDb(path).close()
})

test('the migration for notes runs on the live state, opens only what the importer tagged, and changes nothing else', () => {
  const path = join(dir, 'live.db')
  const auto = (more = {}) => JSON.stringify({ tags: ['private'], imported_id: 'i', ...more })
  const notes: [id: number, scope: string, title: string, body: string, props: string][] = [
    // Opened: only the importer can have written this, and the page has its tags in the text.
    [1, 'notion', 'Plan', '- **Tags:** work, home\n\nA private matter', auto({ edited: '2026-01-01', path: 'Private' })], [2, 'notion', 'Plan', '', auto({ copy_id: 9 })],
    // Kept: marked in the app, or another tag next to it, or put there later.
    [3, 'notion', 'Plan #Private', '', auto()], [4, 'notion', 'Plan', 'x\n#private', auto()], [5, 'notion', 'Plan', '- **Status:** Done\n- **Tags:** work, Private\n\nText', auto()], [6, 'notion', 'Plan', '', auto({ path: 'A / #private' })],
    [7, 'notion', 'Plan', '', '{"tags":["private","health"],"imported_id":"i"}'], [8, 'notion', 'Plan', '', '{"imported_id":"i","tags":["private"]}'],
    // Waits for the next import, because the tags in these apps were never read.
    [9, 'apple-notes', 'Plan', '', auto()], [10, 'reminders', 'Plan', '', auto({ due: '2026-01-01' })], [11, 'journal', 'Plan', '', auto()],
    // Written here.
    [12, 'world', 'Plan', '', '{"tags":["private"]}'], [13, 'world', 'Plan', '', '{}'], [14, 'journal', 'Plan', '', '{"tags":["private"]}'],
    // You had taken it off.
    [15, 'apple-notes', 'Plan', '', '{"tags":[],"imported_id":"i"}'],
    // The labels of a note in Keep are in its path. A file in Drive has none, and the name of a folder is not a tag.
    [16, 'google-keep', 'Plan', '', auto({ path: 'Archive / Travel, privately' })], [17, 'google-keep', 'Plan', '', auto({ path: 'Archive / Travel, Private' })], [18, 'google-keep', 'Plan', '', auto({ path: 'private/health' })],
    [19, 'google-keep', 'Plan', '', '{"tags":["private","x"],"imported_id":"i"}'], [20, 'google-drive', 'Plan', '', auto({ path: 'Private / Plans' })], [21, 'google-drive', 'Plan', 'x #private', auto()],
  ]
  oldDb(path, (f) => f < '018', `
    INSERT INTO people (id, name, source, external_id, ai_private) VALUES (1, 'Me', 'manual', 'me', 0), (2, 'A', 'notion', 'a', 0), (3, 'B', 'gmail', 'b', 1);
    INSERT INTO ai_sources VALUES ('gmail', 1), ('calendar', 0);
    UPDATE ai_restrictions SET n = 7, at = 8;
    INSERT INTO notes (id, scope, title, body, props) VALUES ${notes.map(([id, ...n]) => `(${id}, ${n.map((v) => `'${v}'`).join(', ')})`).join(', ')};
    INSERT INTO note_people VALUES (1, 2), (3, 2);
    INSERT INTO events (id, source, external_id, uid, kind, title, starts_at, private) VALUES (1, 'calendar', 'e', 'e', 'meeting', 'Lunch', '2026-01-01T00:00:00.000Z', 0), (2, 'calendar', 'f', 'f', 'meeting', 'Dinner', '2026-01-01T00:00:00.000Z', 1);
    INSERT INTO event_people VALUES (1, 2, 1), (2, 2, 1);
    INSERT INTO documents (key, kind, scope, note_id, title, body, hash, tokens) VALUES ('note:13', 'note', 'world', 13, 't', 'b', 'h', 1), ('note:12', 'note', 'world', 12, 't', 'b', 'h', 1)`)
  const read = () => {
    const d = new DatabaseSync(path)
    const all = (sql: string) => d.prepare(sql).all()
    const state = {
      schema: all("SELECT type, name, sql FROM sqlite_schema WHERE type IN ('view', 'trigger') OR name GLOB 'ai_*' ORDER BY 1, 2").filter(olderThan18),
      rows: ['ai_sources', 'ai_restrictions', 'ai_people', 'people', 'note_people', 'events'].map((t) => all(`SELECT * FROM ${t}`).map(withoutAccount)), notes: all('SELECT id, title, body, done, created_at FROM notes'),
    }
    d.close()
    return state
  }
  const before = read()
  const live = openDb(path)
  // 022 counts notes of My world that were private already as taken away, because earlier answers can quote them.
  const after = read()
  expect(after.rows.splice(1, 1)[0]).toMatchObject([{ n: 8 }])
  before.rows.splice(1, 1)
  expect(after).toEqual(before)
  expect(live.prepare("SELECT count(*) AS n FROM migrations WHERE name = '018_ai_notes.sql'").get()).toEqual({ n: 1 })
  const ids = (sql: string) => live.prepare(sql).all().map((r) => Object.values(r)[0])
  expect(ids('SELECT id FROM notes WHERE NOT ai_private ORDER BY id')).toEqual([1, 2, 13, 15, 16, 20])
  expect(ids("SELECT id FROM notes WHERE props ->> '$.kept_private' = 'unchecked' ORDER BY id")).toEqual([9, 10, 11])
  expect(ids("SELECT id FROM notes WHERE EXISTS (SELECT 1 FROM json_each(props, '$.tags') WHERE value = 'private') ORDER BY id")).toEqual([3, 4, 5, 6, 7, 8, 12, 14, 17, 18, 19, 21])
  expect(ids('SELECT props FROM notes WHERE id = 1')).toEqual(['{"imported_id":"i","edited":"2026-01-01","path":"Private"}'])
  expect(withheld(live).filter((w) => w.notes).map((w) => [w.source, w.off, w.notes, w.privateNotes, w.uncheckedNotes])).toEqual([['apple-notes', true, 2, 1, 1], ['google-drive', true, 2, 1, 0], ['google-keep', true, 4, 3, 0], ['journal', true, 2, 2, 1], ['notion', true, 8, 6, 0], ['reminders', true, 1, 1, 1]])
  // Nothing is open until you say so.
  expect(ids('SELECT id FROM ai_notes')).toEqual([13])
  expect(ids('SELECT key FROM ai_documents')).toEqual(['note:13'])
  expect(ids('SELECT * FROM ai_note_people')).toEqual([])
  expect(ids('SELECT title FROM ai_events')).toEqual([])
  for (const source of ['notion', 'apple-notes', 'reminders', 'journal', 'calendar', 'google-keep', 'google-drive']) setSource(live, source, true)
  expect(ids('SELECT id FROM ai_notes ORDER BY id')).toEqual([1, 2, 13, 15, 16, 20])
  expect(live.prepare('SELECT * FROM ai_note_people').all()).toEqual([{ note_id: 1, person_id: 2 }])
  expect(live.prepare('SELECT id, title FROM ai_events ORDER BY id').all()).toEqual([{ id: 1, title: 'Lunch' }, { id: 2, title: null }])
  expect(live.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' })
  live.close()
  openDb(path).close()
})

test('Slack starts switched off, and its channels follow the same rules as any group', async () => {
  const [CHANNEL, CLOSED] = ['#general (Orbit)', '#salaries (Orbit)']
  const at = (minute: number) => `2026-02-01T10:0${minute}:00.000Z`
  const write = (id: string, personId: string, body: string, minute: number, groupId?: string, threadAt?: string) => ({ source: 'slack', id, personId, fromMe: false, body, sentAt: at(minute), ...(groupId && { groupId }), ...(threadAt && { threadAt }) })
  importBatch(db, {
    skipped: {},
    people: [{ source: 'slack', id: 'T1:U1', name: 'Olga Oven' }, { source: 'slack', id: 'T1:U2', name: 'Pia Pepper' }],
    groups: [{ source: 'slack', id: 'T1:C1', name: CHANNEL, people: ['T1:U1', 'T1:U2'] }, { source: 'slack', id: 'T1:C2', name: CLOSED, people: ['T1:U1'] }],
    messages: [
      write('1', 'T1:U1', 'A direct word about sourdough bread', 0), write('2', 'T1:U1', 'Who can bake rye bread for the whole office', 1, 'T1:C1'), write('3', 'T1:U1', 'Lunch today is potato soup for everybody', 2, 'T1:C1'),
      write('4', 'T1:U1', 'Then the rye bread is settled, thank you', 3, 'T1:C1', at(1)), write('5', 'T1:U2', 'I would bring some paprika buns too', 4, 'T1:C1', at(1)), write('6', 'T1:U1', 'The pickled salaries of all colleagues', 5, 'T1:C2'),
    ],
  })
  runRules(db)
  const run = async () => {
    sent = []
    db.exec("UPDATE messages SET extracted_at = NULL WHERE channel = 'slack'")
    await runLlm(db, createExtractor(ENV)!, { source: 'slack', concurrency: 1 })
    buildDocuments(db)
    await embedDocuments(db, embedder(), { source: 'slack' })
    return models() + (await askApi('{ groups { groups { name messages { body } } } people { name messages { body } groupMessages { body } } }'))
  }
  expect(await run()).not.toMatch(/bread|soup|paprika|pickled|Olga|Pepper|general|salaries/)
  expect(sent).toEqual([])

  setSource(db, 'slack', true)
  const everything = await run()
  for (const word of ['sourdough', 'soup', 'paprika', 'pickled']) expect(everything).toContain(word)
  // Replies come right after their message, in what is extracted and in the documents.
  const threads = sent.map((r) => r.body).filter((b) => b.includes('Who can bake') && b.includes('potato soup'))
  expect(threads.length).toBeGreaterThanOrEqual(2)
  for (const b of threads) expect(b).toMatch(/Who can bake[^]*is settled[^]*paprika[^]*potato soup/)

  const closed = db.prepare('SELECT id FROM groups WHERE name = ?').get(CLOSED) as { id: number }
  setProps(db, 'GROUP', closed.id, { tags: ['private'] })
  setPrivate(db, [(db.prepare("SELECT id FROM people WHERE name = 'Pia Pepper'").get() as { id: number }).id], true)
  const rest = await run()
  expect(rest).toMatch(/sourdough[^]*soup|soup[^]*sourdough/)
  expect(rest).not.toMatch(/pickled|salaries|paprika|Pepper/)

  setSource(db, 'slack', false)
  expect(await run()).not.toMatch(/bread|soup/)
  expect(sent).toEqual([])
})

test('calendar, calls and reminders are off in an existing database, even if a model has read some of them', () => {
  const path = join(dir, 'calendar.db')
  oldDb(path, (f) => f < '012', `INSERT INTO people (id, name, source) VALUES (1, 'A', 'calendar'), (2, 'B', 'other');
    INSERT INTO facts (person_id, kind, value, origin) VALUES (1, 'need', 'x', 'm'), (2, 'need', 'x', 'm');
    INSERT INTO documents (id, key, kind, scope, person_id, title, body, hash, tokens) VALUES (1, 'a', 'profile', 'calendar', 1, 't', 'b', 'h', 1);
    INSERT INTO vectors VALUES (1, 'm', 1, x'00000000')`)
  const db = openDb(path)
  expect(db.prepare('SELECT source FROM ai_sources WHERE allowed ORDER BY 1').all().map((r) => r.source)).toEqual(['manual', 'other'])
  expect(db.prepare('SELECT * FROM documents').all()).toEqual([])
  db.close()
})

test('an existing database: what the user approved stays on, anything else is off, and people tagged private are private', () => {
  const path = join(dir, 'old.db')
  oldDb(path, (f) => f < '012', `
    INSERT INTO people (id, name, source, props) VALUES (1, 'A', 'linkedin', '{}'), (2, 'B', 'whatsapp', '{"tags":["#Private"]}'), (3, 'C', 'imessage', '{}'), (4, 'D', 'contacts', '{}'), (5, 'E', 'unread', '{}'), (6, 'F', 'read-before', '{}');
    INSERT INTO messages (id, person_id, channel, body, clean_body, sent_at, extracted_at) VALUES (1, 5, 'unread', 'x', 'x', '2026-01-01', NULL), (2, 2, 'whatsapp', 'x', 'x', '2026-01-01', '2026-01-02'), (3, 6, 'read-before', 'x', 'x', '2026-01-01', '2026-01-02');
    INSERT INTO facts (person_id, message_id, kind, value, origin) VALUES (2, 2, 'need', 'kept', 'm'), (6, 3, 'need', 'y', 'm'), (5, 1, 'link', 'z', 'rule');
    INSERT INTO jobs (kind, person_id, run_at) VALUES ('matchmaker', 2, 0), ('matchmaker', 5, 0), ('matchmaker', 6, 0);
    INSERT INTO documents (key, kind, scope, person_id, title, body, hash, tokens) VALUES ('p2', 'profile', 'whatsapp', 2, 't', 'b', 'h', 1), ('p5', 'profile', 'unread', 5, 't', 'b', 'h', 1), ('p6', 'profile', 'read-before', 6, 't', 'b', 'h', 1)`)
  openDb(path).close()
  const db = openDb(path)
  expect(db.prepare('SELECT source FROM ai_sources WHERE allowed ORDER BY 1').all().map((r) => r.source)).toEqual(['contacts', 'imessage', 'linkedin', 'manual', 'read-before', 'whatsapp'])
  expect(db.prepare('SELECT id FROM ai_people ORDER BY id').all().map((r) => r.id)).toEqual([1, 3, 4, 6])
  expect(db.prepare('SELECT key FROM documents').all()).toEqual([{ key: 'p6' }])
  expect(claim(db)?.personId).toBe(6)
  expect(claim(db)).toBeUndefined()
  // An upgrade is not a decision to delete anything.
  expect(db.prepare('SELECT count(*) AS n FROM facts').get()).toEqual({ n: 3 })
  db.close()
})
