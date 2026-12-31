// @vitest-environment node
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { graphql } from 'graphql'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { readPerson, readWorld } from '../agents/read.ts'
import { findNotes, readNotes } from '../chat/look.ts'
import { runSql } from '../chat/sql.ts'
import { forAi } from '../ai/access.ts'
import { switchOn } from '../ai/fixtures.ts'
import { openDb, type Db } from '../db.ts'
import { main as device } from '../device/cli.ts'
import { notion } from '../device/sources/notion.ts'
import { buildDocuments } from '../documents/build.ts'
import { personMarkdown } from '../documents/person.ts'
import { importBatch, runRules } from '../ingest/pipeline.ts'
import { importFile } from '../ingest/record.ts'
import { detectSource } from '../ingest/sources/index.ts'
import { buildSchema } from '../schema.ts'
import { fetchPages } from './api.ts'
import { readApp } from './app.ts'
import { inline, propertyList, toMarkdown, webAddress, type Block } from './blocks.ts'
import { main, tokenOf } from './cli.ts'
import { MOST_CHARS, toBatch } from './pages.ts'
import { appPath, at, block, collection, inSpace, inTable, makeApp, ME, others } from './fixtures.ts'

// Vitest loads a second copy of graphql for our own files, and the schema has to be from the same one.
vi.mock('graphql', () => createRequire(import.meta.url)('graphql'))

let home: string
let dir: string
let db: Db
let server: Server | undefined
let printed: string[]
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'brain-notion-'))
  dir = join(home, 'device')
  // A real file, because the chat's SQL tool opens it a second time.
  db = openDb(join(home, 'brain.db'))
  printed = []
  vi.spyOn(console, 'log').mockImplementation((line) => void printed.push(String(line)))
})
afterEach(() => {
  vi.restoreAllMocks()
  db.close()
  server?.close()
  server = undefined
  rmSync(home, { recursive: true, force: true })
})
const read = (more = {}) => notion.read({ home, dir, ...more })
const all = (sql: string) => db.prepare(sql).all() as any[]
const text = (words: string): Block => ({ kind: 'text', text: words })

// Markdown

test('blocks become Markdown: lists in lists, to-dos, quotes, code, tables', () => {
  expect(toMarkdown([
    { kind: 'heading', level: 2, text: 'Plan', children: [text('Below a heading')] },
    { kind: 'number', text: 'one', children: [{ kind: 'bullet', text: 'inner', children: [text('deep')] }] }, { kind: 'number', text: 'two' },
    text('between'), { kind: 'number', text: 'again', start: 4 },
    { kind: 'todo', text: 'open', done: false }, { kind: 'todo', text: 'done', done: true },
    { kind: 'toggle', text: 'More', children: [{ kind: 'code', text: 'a\n```\nb', language: 'Plain Text' }] },
    { kind: 'quote', text: 'said', children: [text('and more')] },
    { kind: 'table', header: true, rows: [['Name', 'What'], ['a|b', 'two\nlines'], ['short']] },
    { kind: 'table', header: false, rows: [['x', 'y']] },
    { kind: 'group', children: [{ kind: 'group', children: [text('in columns')] }] }, text('  '), { kind: 'divider' },
  ])).toBe(`## Plan

Below a heading

1. one
\t- inner

\t\tdeep
2. two

between

4. again
- [ ] open
- [x] done
- More
\t\`\`\`plaintext
\ta
\t'''
\tb
\t\`\`\`

> said
>
> and more

| Name | What |
| --- | --- |
| a\\|b | two lines |
| short |  |

|  |  |
| --- | --- |
| x | y |

in columns`.replace('- inner\n\n\t\tdeep', '- inner\n\t\tdeep'))
})

test('marks never leave stray asterisks, and links only go to the web', () => {
  expect(inline([{ text: 'a ', bold: true }, { text: 'b', bold: true }, { text: ' c' }])).toBe('**a b** c')
  expect(inline([{ text: ' x \ny ', italic: true }])).toBe(' *x* \n*y* ')
  expect(inline([{ text: 'see [this]', href: 'https://a.example/x', bold: true }])).toBe('**[see (this)](https://a.example/x)**')
  expect(inline([{ text: 'x', code: true, bold: true }])).toBe('`x`')
  expect(webAddress('javascript:alert(1)')).toBeUndefined()
  expect(webAddress('/abc')).toBe('https://www.notion.so/abc')
  expect(webAddress('https://a.example/x_(y)')).toBe('https://a.example/x_%28y%29')
})

// Secrets

const cells = (...rows: string[][]): Block => ({ kind: 'table', header: true, rows })
test.each<[string, Block[], string[]]>([
  ['a column called Password', [cells(['Site', 'Password'], ['shop.example', 'plain'], ['mail.example', 'two words'])], ['plain', 'two words']],
  ['a column called **API key**', [cells(['Name', '**API key**'], ['prod', 'abcdef'])], ['abcdef']],
  ['a row called Password', [cells(['What', 'Value'], ['User', 'ada'], ['Password', 'plain'])], ['plain']],
  ['a table without a header', [{ kind: 'table', header: false, rows: [['Wifi password', 'plain'], ['Router', 'hall']] }], ['plain']],
  ['a heading with the secret below', [{ kind: 'heading', level: 2, text: 'Password' }, text('plain')], ['plain']],
  ['a toggle with the secret inside', [{ kind: 'toggle', text: 'wifi password', children: [text('Password: plain')] }], ['plain']],
  ['backup codes', [text('Backup codes'), { kind: 'bullet', text: '1234 5678' }, { kind: 'bullet', text: 'ab12-cd34' }], ['1234', 'cd34']],
  ['a label in bold', [text('**Password:** plain')], ['plain']],
  ['a code block', [{ kind: 'code', text: 'export DB_PASSWORD=plain\nTOKEN="abcdefgh1"', language: 'bash' }], ['=plain', 'abcdefgh1']],
])('hides %s', (_, blocks, secrets) => {
  const page = { id: 'p', title: 'T', path: [], createdAt: 0, editedAt: 0, mine: true, byBot: false, properties: [], blocks, partial: false, people: [] }
  importBatch(db, { people: [], messages: [], skipped: {}, notes: [{ source: 'notion', id: page.id, title: page.title, body: toMarkdown(blocks), createdAt: '2026-01-01T00:00:00Z' }] })
  const stored = all('SELECT body FROM notes')[0].body
  for (const secret of secrets) expect(stored).not.toContain(secret)
  expect(stored).toContain('[secret]')
})

test('hides what is in a property called Password, and leaves normal ones and tables alone', () => {
  expect(propertyList([{ name: 'Password', text: 'plain old words' }, { name: 'Stage', text: 'Seed' }, { name: 'Seed', text: 'closed' }])).toBe('- **Password:** [secret]\n- **Stage:** Seed\n- **Seed:** closed')
  expect(toMarkdown([cells(['Token', 'Price'], ['SOL', '20']), { kind: 'heading', level: 1, text: 'The key to pasta' }, text('salt')])).not.toContain('[secret]')
})

test('an address inside of a secret is not kept as a mention', () => {
  makeApp(home, { block: [block('a', 'page', 'space', 'Servers', { ...inSpace, content: ['b'] }), block('b', 'text', 'a', 'postgres://app:hunter2@db.orbit.example/x')] })
  expect(JSON.stringify(read().notes)).not.toContain('hunter2')
})

// The app's database

const plan = () => [
  block('home', 'page', 'space', 'Projects', { ...inSpace, content: ['plan', 'gone', 'empty', 'theirs'] }),
  block('plan', 'page', 'home', 'Plan', { content: ['t1', 't2', 't3', 't4', 't5', 't6', 't7'], last_edited_time: at('2026-03-01T10:00:00Z') }),
  block('t1', 'text', 'plan', [['Ask ', [['b']]], ['‣', [['u', 'user-ada']]], [' and '], ['‣', [['u', ME]]], [' on '], ['‣', [['d', { type: 'datetime', start_date: '2026-03-04', start_time: '10:00' }]]], [' about '], ['‣', [['p', 'theirs']]]]),
  block('t2', 'to_do', 'plan', 'Book it', { properties: { checked: [['Yes']] } }),
  block('t3', 'table', 'plan', undefined, { content: ['r1', 'r2'], format: { table_block_column_order: ['b', 'a'], table_block_column_header: true } }),
  block('r1', 'table_row', 't3', undefined, { properties: { a: [['Second']], b: [['First']] } }),
  block('r2', 'table_row', 't3', undefined, { properties: { a: [['2']], b: [['1']] } }),
  block('t4', 'code', 'plan', 'let x = 1', { properties: { language: [['JavaScript']] } }),
  block('t5', 'callout', 'plan', undefined, { format: { page_icon: '💡' }, content: ['c1'] }),
  block('c1', 'text', 't5', 'An idea'),
  block('t6', 'bookmark', 'plan', 'A site', { properties: { link: [['https://a.example/x']] } }),
  block('t7', 'text', 'plan', 'deleted line', { alive: 0 }),
  block('gone', 'page', 'home', 'Old', { content: ['g1'], alive: 0 }), block('g1', 'text', 'gone', 'x'),
  block('child', 'page', 'gone', 'Inside of the trash', { content: ['g1'] }),
  block('empty', 'page', 'home', 'Nothing'),
  block('theirs', 'page', 'home', 'By Ada', { ...others, content: ['a1'] }), block('a1', 'text', 'theirs', 'Hello', others),
]

test('app: a page with its path, link, date and text', () => {
  makeApp(home, { block: plan() })
  const batch = read()
  const note = batch.notes!.find((n) => n.id === 'plan')!
  expect(note).toMatchObject({ source: 'notion', title: 'Plan', path: 'Projects', url: 'https://www.notion.so/plan', createdAt: '2026-01-05T10:00:00.000Z', editedAt: '2026-03-01T10:00:00.000Z', mentions: ['ada@orbit.example'] })
  expect(note.partial).toBeUndefined()
  expect(note.body).toBe(`**Ask** @Ada Example and @Me Myself on 2026-03-04 10:00 about [By Ada](https://www.notion.so/theirs)

- [x] Book it

| First | Second |
| --- | --- |
| 1 | 2 |

\`\`\`javascript
let x = 1
\`\`\`

> 💡 An idea

[A site](https://a.example/x)`)
  expect(batch.notes!.map((n) => n.id)).toEqual(['home', 'plan'])
  expect(batch.skipped).toEqual({ 'page in the trash': 2, 'page with nothing but a title': 1, 'page that only others wrote in (add them with --shared)': 1 })
  expect(read({ shared: true }).notes!.map((n) => n.id)).toEqual(['home', 'plan', 'theirs'])
  expect(read({ since: '2026-02-15' }).notes!.map((n) => n.id)).toEqual(['plan'])
})

test('app: writing one line in a page of somebody else makes it yours too', () => {
  makeApp(home, { block: [block('p', 'page', 'space', 'By Ada', { ...inSpace, ...others, content: ['a', 'b'] }), block('a', 'text', 'p', 'Hers', others), block('b', 'text', 'p', 'Mine')] })
  expect(read().notes).toHaveLength(1)
})

test('app: what is not on this Mac is said, and blocks that contain themselves end', () => {
  makeApp(home, { block: [
    block('p', 'page', 'space', 'Half', { ...inSpace, content: ['a', 'missing', 's'] }), block('a', 'text', 'p', 'Here'),
    block('s', 'transclusion_reference', 'p', undefined, { format: { transclusion_reference_pointer: { id: 'o' } } }),
    block('o', 'transclusion_container', 'p', undefined, { content: ['x', 's'] }), block('x', 'text', 'o', 'Synced'),
    block('q', 'page', 'space', 'Nothing here', { ...inSpace, content: ['missing'] }),
  ] })
  const batch = read()
  expect(batch.notes).toMatchObject([{ id: 'p', partial: true, body: 'Here\n\nSynced' }])
  expect(batch.skipped).toEqual({ 'page whose text could not be read': 1 })
})

test('app: a meeting keeps its summary and leaves out what was said', () => {
  makeApp(home, { block: [
    block('p', 'page', 'space', 'Call', { ...inSpace, content: ['m'] }),
    block('m', 'transcription', 'p', 'Weekly', { content: ['s', 'w'], format: { transcription_transcript_id: 'w', transcription_summary_id: 's' } }),
    block('s', 'text', 'm', undefined, { content: ['s1'] }), block('s1', 'text', 's', 'We decided'), block('w', 'text', 'm', undefined, { content: ['w1'] }), block('w1', 'text', 'w', 'Word for word'),
  ] })
  const batch = read()
  expect(batch.notes![0].body).toBe('### Weekly\n\nWe decided')
  expect(batch.skipped).toEqual({ 'transcript of a meeting (its notes and summary are kept)': 1 })
})

const SCHEMA = { title: { name: 'Name', type: 'title' }, st: { name: 'Status', type: 'status' }, who: { name: 'Owner', type: 'person' }, pw: { name: 'Password', type: 'text' }, by: { name: 'Made', type: 'created_time' }, mail: { name: 'Mail', type: 'email' }, co: { name: 'Company', type: 'text' } }
const row = (id: string, title: string, properties: object = {}, more: object = {}) => block(id, 'page', 'db', title, { ...inTable, properties, ...more })
const base = block('dbpage', 'collection_view_page', 'home', undefined, { format: { collection_pointer: { id: 'db' } } })

test('app: rows keep their properties, and templates stay out', () => {
  makeApp(home, {
    block: [...plan(), base, row('r', 'Ship', { st: [['Doing']], who: [['‣', [['u', 'user-ada']]]], pw: [['plain']], by: [['x']] }), row('tpl', 'Template', { st: [['x']] })],
    collection: [collection('db', 'Tasks', 'dbpage', SCHEMA, ['tpl'])],
  })
  const batch = read()
  expect(batch.notes!.find((n) => n.id === 'r')).toMatchObject({ path: 'Projects / Tasks', body: '- **Status:** Doing\n- **Owner:** @Ada Example\n- **Password:** [secret]', mentions: ['ada@orbit.example'] })
  expect(batch.skipped.template).toBe(1)
})

test('app: a database that a program filled stays out, and notes moved here from another app do not', () => {
  const rows = (text: boolean) => Array.from({ length: 60 }, (_, i) => [row(`r${i}`, `Row ${i}`, { st: [['x']] }, text ? { content: [`b${i}`] } : {}), ...(text ? [block(`b${i}`, 'text', `r${i}`, 'words')] : [])]).flat()
  makeApp(home, { block: rows(false), collection: [collection('db', 'Log', 'x', SCHEMA)] })
  expect(read()).toMatchObject({ notes: [], skipped: { 'row of a database that a program filled': 60 } })
  rmSync(appPath(home))
  makeApp(home, { block: rows(true), collection: [collection('db', 'Old notes', 'x', SCHEMA)] })
  expect(read().notes).toHaveLength(60)
})

test('people: only from a clear list, only if you ask, and nobody twice', () => {
  const person = (i: number, email: string) => row(`c${i}`, `Person ${i}`, { mail: [[email]], co: [['Orbit']] })
  const tables = { block: [person(1, 'ada@orbit.example'), person(2, 'bo@orbit.example'), person(3, 'cy@orbit.example'), person(4, 'me@home.example')], collection: [collection('db', 'Friends', 'x', SCHEMA)] }
  makeApp(home, tables)
  importBatch(db, { people: [{ source: 'linkedin', id: 'ada', name: 'Ada', email: 'ADA@orbit.example' }], messages: [], skipped: {} })
  const plain = read()
  expect(plain.people).toEqual([])
  expect(plain.remarks!.join('\n')).toContain('3 contacts are in lists')
  importBatch(db, plain)
  expect(all("SELECT p.name, n.title FROM note_people JOIN people p ON p.id = person_id JOIN notes n ON n.id = note_id")).toEqual([{ name: 'Ada', title: 'Person 1' }])
  importBatch(db, read({ contacts: true }))
  importBatch(db, read({ contacts: true }))
  expect(all("SELECT name, company, email, source FROM people WHERE source <> 'manual' ORDER BY id")).toEqual([
    { name: 'Ada', company: null, email: 'ADA@orbit.example', source: 'linkedin' }, { name: 'Person 2', company: 'Orbit', email: 'bo@orbit.example', source: 'notion' }, { name: 'Person 3', company: 'Orbit', email: 'cy@orbit.example', source: 'notion' },
  ])
  rmSync(appPath(home))
  // Two addresses among many rows are no list of contacts.
  makeApp(home, { ...tables, block: [person(1, 'a@b.example'), person(2, 'b@b.example'), ...Array.from({ length: 8 }, (_, i) => row(`x${i}`, 'Task', { st: [['x']] }))] })
  expect(read({ contacts: true }).people).toEqual([])
})

test('app: a table with other columns stops with a message', () => {
  makeApp(home, { block: plan() })
  const app = new DatabaseSync(appPath(home))
  app.exec('ALTER TABLE block RENAME COLUMN content TO children')
  app.close()
  expect(() => read()).toThrow('has no column content')
})

// Importing

const note = (more = {}) => ({ source: 'notion', id: 'n', title: 'T', body: 'one', createdAt: '2026-01-01T00:00:00Z', editedAt: '2026-02-01T00:00:00.000Z', url: 'https://www.notion.so/n', path: 'A / B', ...more })
const store = (more = {}) => importBatch(db, { people: [], messages: [], skipped: {}, notes: [note(more)] }).notes
const stored = () => { const { body, props } = all('SELECT body, props FROM notes')[0]; return { body, ...JSON.parse(props) } }

test('importing again adds nothing, an edit replaces the text, and an older or shorter copy never does', () => {
  expect(store()).toBe(1)
  expect(store()).toBe(0)
  expect(stored()).toEqual({ body: 'one', imported_id: 'n', edited: '2026-02-01T00:00:00.000Z', url: 'https://www.notion.so/n', path: 'A / B' })
  store({ body: 'two', editedAt: '2026-03-01T00:00:00.000Z', path: undefined })
  expect(stored()).toMatchObject({ body: 'two', edited: '2026-03-01T00:00:00.000Z' })
  expect(stored().path).toBeUndefined()
  store({ body: 'old' })
  store({ body: 'half', editedAt: '2026-04-01T00:00:00.000Z', partial: true })
  expect(stored().body).toBe('two')
  store({ id: 'm', body: 'half', partial: true })
  store({ id: 'm', body: 'whole' })
  expect(all("SELECT body, props ->> '$.partial' AS partial FROM notes WHERE title = 'T' ORDER BY id DESC LIMIT 1")).toEqual([{ body: 'whole', partial: null }])
})

test('a file can not bring in a link that runs something', () => {
  const path = join(home, 'x.jsonl')
  writeFileSync(path, JSON.stringify({ type: 'note', ...note({ url: 'javascript:alert(1)' }) }))
  expect(() => importFile(db, detectSource(path), path)).toThrow('https://')
})

test('a page is in no model path while Notion is off, and in all of them when it is on', async () => {
  importBatch(db, { people: [{ source: 'linkedin', id: 'ada', name: 'Ada', emails: ['ada@orbit.example'] }], messages: [], skipped: {}, notes: [note({ title: 'ZEBRATITLE', body: 'ZEBRATEXT', path: 'ZEBRAPATH', mentions: ['ada@orbit.example'] })] })
  switchOn(db, 'linkedin')
  runRules(db)
  const { id } = all("SELECT id FROM people WHERE name = 'Ada'")[0]
  const read = async () => {
    buildDocuments(db)
    const paths = [all('SELECT * FROM documents'), findNotes(forAi(db), {}), readPerson(db, new Date(), id), personMarkdown(db, id), (await runSql(db, 'SELECT * FROM notes JOIN note_people ON note_id = id')).rows]
    // Never as something you wrote in My world.
    expect(JSON.stringify([readWorld(db), readNotes(db, true)])).not.toMatch(/ZEBRA/)
    return paths.map((p) => JSON.stringify(p))
  }
  for (const path of await read()) expect(path).not.toMatch(/ZEBRA/)
  switchOn(db, 'notion')
  for (const path of await read()) expect(path).toMatch(/ZEBRATITLE/)
  // One in the text is enough, and a tag in a property of the page.
  for (const body of ['ZEBRA #private', '- **Tags:** work, Private\n\nZEBRA']) {
    store({ id: 'n', title: 'ZEBRA', body, editedAt: '2026-05-01T00:00:00.000Z' })
    for (const path of await read()) expect(path).not.toMatch(/ZEBRA/)
  }
})

test('dashboard: the latest edit first, found by words, with who is in it', async () => {
  importBatch(db, {
    people: [{ source: 'linkedin', id: 'ada', name: 'Ada', emails: ['ada@orbit.example'] }], messages: [], skipped: {},
    notes: [note({ body: 'Lisbon bakery '.repeat(100), mentions: ['ada@orbit.example'] }), note({ id: 'o', title: 'Older', editedAt: '2025-01-01T00:00:00.000Z', createdAt: '2026-05-01T00:00:00Z' })],
  })
  const { data, errors } = await graphql({ schema: buildSchema(db), source: '{ all: importedNotes { notes { title } } found: importedNotes(search: "BAKERY lisbon") { total notes { excerpt private people { name mentionedIn { title } } } } }' })
  expect(errors).toBeUndefined()
  expect(data).toMatchObject({ all: { notes: [{ title: 'T' }, { title: 'Older' }] }, found: { total: 1, notes: [{ private: false, people: [{ name: 'Ada', mentionedIn: [{ title: 'T' }] }] }] } })
  expect((data as any).found.notes[0].excerpt).toHaveLength(400)
})

test('the command prints counts only, never changes the app and writes a private file', () => {
  makeApp(home, { block: plan() })
  const before = readFileSync(appPath(home))
  device(['notion', '--dry-run'], home, dir)
  device(['--list'], home, dir)
  expect(readdirSync(dir)).toEqual([])
  const out = printed.join('\n')
  expect(out).toMatch(/2 notes, 0 of them private[^]*about [\d,]+ tokens/)
  expect(out).not.toMatch(/Ada|Projects|Plan|Ask|orbit/)
  device(['notion'], home, dir)
  expect(statSync(join(dir, 'notion.jsonl')).mode & 0o777).toBe(0o600)
  expect(readFileSync(appPath(home)).equals(before)).toBe(true)
  const path = join(dir, 'notion.jsonl')
  expect(importFile(db, detectSource(path), path).added.notes).toBe(2)
  expect(importFile(db, detectSource(path), path).added.notes).toBe(0)
})

// The API, played by a server of our own

const TOKEN = 'made-up'
type Answers = Record<string, unknown | ((body: any, url: URL) => unknown)>
async function serve(answers: Answers) {
  const asked: string[] = []
  server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c)).on('end', () => {
      const url = new URL(req.url!, 'http://x')
      const key = `${req.method} ${url.pathname.replace('/v1/', '')}`
      asked.push(key)
      const reply = (status: number, value: unknown, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(value)) }
      if (req.headers.authorization !== `Bearer ${TOKEN}`) return reply(401, { message: 'SECRETMESSAGE' })
      const answer = answers[key]
      if (answer === undefined) return reply(404, { message: 'SECRETMESSAGE' })
      const value: any = typeof answer === 'function' ? answer(body ? JSON.parse(body) : undefined, url) : answer
      if (value?.status) return reply(value.status, { message: 'SECRETMESSAGE' }, value.headers)
      reply(200, Array.isArray(value) ? { results: value, has_more: false, next_cursor: null } : value)
    })
  })
  await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done))
  return { asked, options: { token: TOKEN, host: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, pause: 0 } }
}
const words = (content: string, more = {}) => [{ type: 'text', plain_text: content, annotations: {}, href: null, ...more }]
const apiPage = (id: string, title: string, more: object = {}) => ({
  object: 'page', id, created_time: '2026-01-05T10:00:00.000Z', last_edited_time: '2026-03-01T10:00:00.000Z', created_by: { id: ME }, last_edited_by: { id: ME }, in_trash: false, parent: { type: 'workspace', workspace: true },
  properties: { Name: { type: 'title', title: words(title) } }, ...more,
})
const apiBlock = (id: string, type: string, value: object, has_children = false) => ({ object: 'block', id, type, has_children, [type]: value })
const USERS = [{ object: 'user', id: ME, type: 'person', name: 'Me', person: { email: 'me@home.example' } }, { object: 'user', id: 'user-ada', type: 'person', name: 'Ada Example', person: { email: 'ada@orbit.example' } }]
const search = (pages: object[], sources: object[] = []) => (body: any) => (body.filter.value === 'page' ? pages : sources)

test('api: pages, rows and every kind of block, over several pages of results', async () => {
  const found = [
    apiPage('p', 'Plan', { parent: { type: 'page_id', page_id: 'top' } }), apiPage('top', 'Projects'),
    apiPage('row', 'Ship', {
      parent: { type: 'data_source_id', data_source_id: 'ds', database_id: 'd' },
      properties: { Name: { type: 'title', title: words('Ship') }, Status: { type: 'status', status: { name: 'Doing' } }, Owner: { type: 'people', people: [{ id: 'user-ada' }] }, Password: { type: 'rich_text', rich_text: words('plain') }, Due: { type: 'date', date: { start: '2026-03-04' } }, Empty: { type: 'select', select: null }, Part: { type: 'relation', relation: [{ id: 'p' }] }, Sum: { type: 'formula', formula: { type: 'number', number: 3 } } },
    }),
    apiPage('theirs', 'By Ada', { created_by: { id: 'user-ada' }, last_edited_by: { id: 'user-ada' } }), apiPage('trash', 'Old', { in_trash: true }),
  ]
  const { asked, options } = await serve({
    'GET users': USERS,
    'POST search': (body: any) => {
      if (body.filter.value === 'data_source') return [{ object: 'data_source', id: 'ds', title: words('Tasks'), database_parent: { type: 'page_id', page_id: 'top' } }]
      return body.start_cursor ? { results: found.slice(2), has_more: false } : { results: found.slice(0, 2), has_more: true, next_cursor: 'c2' }
    },
    'GET blocks/top/children': [], 'GET blocks/row/children': [],
    'GET blocks/p/children': (_: unknown, url: URL) => (url.searchParams.get('start_cursor')
      ? [
          apiBlock('s', 'synced_block', { synced_from: { type: 'block_id', block_id: 'origin' } }, true), apiBlock('hid', 'toggle', { rich_text: words('Not shared') }, true),
          apiBlock('m', 'meeting_notes', { title: words('Weekly'), children: { summary_block_id: 'sum', transcript_block_id: 'said' } }), apiBlock('i', 'image', { type: 'file', file: { url: 'https://files.example/SIGNED' }, caption: words('a cat') }),
        ]
      : {
          results: [
            apiBlock('1', 'heading_2', { rich_text: words('Next') }), apiBlock('2', 'paragraph', { rich_text: [...words('Ask ', { annotations: { bold: true } }), { type: 'mention', plain_text: '@Ada', mention: { type: 'user', user: { id: 'user-ada' } } }] }),
            apiBlock('3', 'bulleted_list_item', { rich_text: words('outer') }, true), apiBlock('4', 'table', { has_column_header: true }, true), apiBlock('5', 'bookmark', { url: 'https://a.example/x', caption: [] }), apiBlock('6', 'child_page', { title: 'Sub' }),
          ], has_more: true, next_cursor: 'c2',
        }),
    'GET blocks/3/children': [apiBlock('3a', 'to_do', { rich_text: words('inner'), checked: true })],
    'GET blocks/4/children': [apiBlock('4a', 'table_row', { cells: [words('A'), words('Password')] }), apiBlock('4b', 'table_row', { cells: [words('1'), words('plain')] })],
    'GET blocks/origin/children': [apiBlock('o1', 'quote', { rich_text: words('Synced') })], 'GET blocks/sum/children': [apiBlock('s1', 'paragraph', { rich_text: words('We decided') })],
  })
  await main(['--me', 'me@home.example'], { NOTION_TOKEN: TOKEN }, home, dir, options)
  const path = join(dir, 'notion.jsonl')
  const lines = readFileSync(path, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  expect(lines.find((l) => l.id === 'p')).toMatchObject({ path: 'Projects', partial: true, mentions: ['ada@orbit.example'], url: 'https://www.notion.so/p' })
  expect(lines.find((l) => l.id === 'p').body).toBe(`## Next

**Ask** @Ada Example

- outer
\t- [x] inner

| A | Password |
| --- | --- |
| 1 | [secret] |

https://a.example/x

[Sub](https://www.notion.so/6)

> Synced

- Not shared

### Weekly

We decided

[picture: a cat]`)
  expect(lines.find((l) => l.id === 'row')).toMatchObject({ path: 'Projects / Tasks', body: '- **Status:** Doing\n- **Owner:** @Ada Example\n- **Password:** [secret]\n- **Due:** 2026-03-04\n- **Part:** [Plan](https://www.notion.so/p)\n- **Sum:** 3' })
  expect(lines).toHaveLength(2)
  expect(printed.join('\n')).toContain('left out 1: page that only others wrote in')
  expect(printed.join('\n')).not.toMatch(/Ada|Plan|Weekly|SECRETMESSAGE|made-up/)
  // Nothing was asked for that is left out anyway, and only reading requests were made.
  expect(asked).not.toContain('GET blocks/theirs/children')
  expect(asked.every((a) => a.startsWith('GET ') || a === 'POST search')).toBe(true)
})

test('api: only fetches what the app on this Mac does not have', async () => {
  makeApp(home, { block: [
    block('a', 'page', 'space', 'Whole', { ...inSpace, content: ['a1'], last_edited_time: at('2026-03-01T10:00:40Z') }), block('a1', 'text', 'a', 'From the app'),
    block('b', 'page', 'space', 'Half', { ...inSpace, content: ['missing'] }), block('c', 'page', 'space', 'Edited since', { ...inSpace, content: ['c1'] }), block('c1', 'text', 'c', 'Old text'),
    block('d', 'page', 'space', 'Not shared', { ...inSpace, content: ['d1'] }), block('d1', 'text', 'd', 'Only here'),
  ] })
  const one = (content: string) => [apiBlock('x', 'paragraph', { rich_text: words(content) })]
  const { asked, options } = await serve({ 'POST search': search([apiPage('a', 'Whole'), apiPage('b', 'Half'), apiPage('c', 'Edited since')]), 'GET blocks/b/children': one('The rest'), 'GET blocks/c/children': one('New text') })
  // This token may not list users, which is no problem: the app knows who you are.
  await main([], { NOTION_TOKEN: TOKEN }, home, dir, options)
  const path = join(dir, 'notion.jsonl')
  importFile(db, detectSource(path), path)
  expect(all('SELECT title, body FROM notes ORDER BY title')).toEqual([{ title: 'Edited since', body: 'New text' }, { title: 'Half', body: 'The rest' }, { title: 'Not shared', body: 'Only here' }, { title: 'Whole', body: 'From the app' }])
  expect(asked).not.toContain('GET blocks/a/children')
})

test('api: waits when told to, and tries again', async () => {
  let times = 0
  const { options } = await serve({ 'GET users': USERS, 'POST search': search([apiPage('a', 'A')]), 'GET blocks/a/children': () => (++times === 1 ? { status: 429, headers: { 'retry-after': '0.01' } } : times === 2 ? { status: 503 } : [apiBlock('x', 'paragraph', { rich_text: words('Yes') })]) })
  const { pages } = await fetchPages(options, { email: 'me@home.example' })
  expect(pages[0].blocks).toHaveLength(1)
  expect(times).toBe(3)
})

test('api: says what is wrong in plain words, without the token or what Notion answered', async () => {
  const { options } = await serve({ 'POST search': [], 'GET users': USERS })
  const run = (args: string[], token?: string) => main(args, { NOTION_TOKEN: token }, home, dir, { ...options, ...(token && { token }) })
  await expect(run([])).rejects.toThrow('NOTION_TOKEN')
  await expect(run(['--me', 'me@home.example'], 'other')).rejects.toThrow(/^Notion does not accept the NOTION_TOKEN(?!.*SECRETMESSAGE)/)
  await expect(run([], TOKEN)).rejects.toThrow('Add --me')
  await expect(run(['--me', 'me@home.example'], TOKEN)).rejects.toThrow("can't see any page yet")
  expect(existsSync(join(dir, 'notion.jsonl'))).toBe(false)
})

test('the workspace is the account, from the app or from the token', async () => {
  makeApp(home, { block: [block('a', 'page', 'space', 'Plan', { ...inSpace, content: ['b'] }), block('b', 'text', 'a', 'Text')] })
  expect(readApp({ home, dir }).workspaces.get('space')).toBe('Home')
  device(['notion'], home, dir)
  const lines = () => readFileSync(join(dir, 'notion.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  expect(lines()).toMatchObject([{ type: 'account', source: 'notion', handle: 'space', name: 'Home' }, { type: 'note', id: 'a', account: 'space' }])
  const { options } = await serve({
    'GET users': USERS, 'GET users/me': { object: 'user', type: 'bot', bot: { workspace_id: 'other-space', workspace_name: 'Studio' } },
    'POST search': search([apiPage('p', 'Plan')]), 'GET blocks/p/children': [apiBlock('1', 'paragraph', { rich_text: words('Text') })],
  })
  await main(['--me', 'me@home.example'], { NOTION_TOKEN: TOKEN }, join(home, 'elsewhere'), dir, options)
  expect(lines()).toMatchObject([{ type: 'account', handle: 'other-space', name: 'Studio' }, { type: 'note', id: 'p', account: 'other-space' }])
})

test('with several tokens you say which workspace, and one alone needs no name', () => {
  expect(tokenOf({ NOTION_TOKEN: ' a ', NOTION_TOKEN_WORK: 'b' })).toBe('a')
  expect(tokenOf({ NOTION_TOKEN_WORK: 'b' })).toBe('b')
  expect(tokenOf({ NOTION_TOKEN_WORK: 'b', NOTION_TOKEN_HOME: 'c' }, 'home')).toBe('c')
  expect(() => tokenOf({ NOTION_TOKEN_WORK: 'b', NOTION_TOKEN_HOME: 'c' })).toThrow('--token: work, home')
  expect(() => tokenOf({ NOTION_TOKEN_WORK: 'b' }, 'home')).toThrow('no token with that name')
})

// What a title, a toggle or a heading says about what is below it

const head = (words: string, level: 1 | 2 | 3 = 2): Block => ({ kind: 'heading', level, text: words })
const toggle = (words: string, ...children: Block[]) => ({ kind: 'toggle', text: words, children }) as Block
const bullet = (words: string, ...children: Block[]) => ({ kind: 'bullet', text: words, children }) as Block
test.each<[string, Block[], RegExp, string?]>([
  ['a title', [text('hunter22')], /hunter22/, 'Wifi password'],
  ['a title with what it is for', [text('hunter22')], /hunter22/, 'Password for the wifi'],
  ['a title and columns', [cells(['Site', 'What'], ['Netflix', 'sunshine9'])], /sunshine9/, 'Passwords'],
  ['a title in another language', [text('sommer99')], /sommer99/, 'Passwörter'],
  ['a toggle', [toggle('Wifi password', text('hunter22'))], /hunter22/],
  ['a toggle in a toggle', [toggle('Passwords', toggle('Netflix', text('sunshine')))], /sunshine/],
  ['a heading', [head('Passwords'), bullet('Netflix sunshine9'), bullet('Bank thunder3')], /sunshine9|thunder3/],
  ['a heading with blocks inside', [{ ...head('Passwords'), children: [text('hunter22')] } as Block], /hunter22/],
  ['a bullet', [bullet('Backup codes', bullet('1234 5678'), bullet('ab12-cd34'))], /5678|cd34/],
  ['a line of the same block', [text('Wifi password\nhunter22')], /hunter22/],
])('hides what is under %s', (_, blocks, secret, title) => {
  const out = toMarkdown(blocks, title)
  expect(out).not.toMatch(secret)
  expect(out).toContain('[secret]')
})
test('a title or heading about passwords leaves ordinary text alone', () => {
  const prose = 'The first one costs 3 dollars a month and syncs to every phone we have.'
  expect(toMarkdown([text(prose), bullet('Free'), bullet('Open source')], 'Password manager comparison')).toBe(`${prose}\n\n- Free\n- Open source`)
  expect(toMarkdown([text(prose)], 'Passwords')).toBe(prose)
  expect(toMarkdown([head('Passwords'), bullet('Netflix sunshine9'), head('Trips'), bullet('Gate B12345')])).toContain('Gate B12345')
  expect(toMarkdown([toggle('Trips', text('Gate B12345'))])).toContain('Gate B12345')
})
test('a key at the end of a very long page is not cut in half', () => {
  const key = `sk-${'a1b2'.repeat(8)}`
  // The limit is in the middle of the key.
  const batch = toBatch([{ id: 'p', title: 'T', path: [], properties: [], people: [], blocks: [text(`${'word '.repeat((MOST_CHARS - 10) / 5)}${key}`)], createdAt: 0, editedAt: 0, mine: true, byBot: false, partial: false }], {}, new Set())
  expect(JSON.stringify(batch)).not.toContain(key.slice(0, 7))
})

// When the API can't give everything

const para = (id: string, content: string) => apiBlock(id, 'paragraph', { rich_text: words(content) })
const fetched = async (answers: Answers, local?: Parameters<typeof fetchPages>[2]) => {
  const { options } = await serve({ 'GET users': USERS, ...answers })
  return fetchPages(options, { email: 'me@home.example' }, local)
}
test('api: a page that fails is marked, and the others still come', async () => {
  const { pages, stopped } = await fetched({
    'POST search': search([apiPage('a', 'A'), apiPage('b', 'B'), apiPage('c', 'C')]), 'GET blocks/a/children': { status: 400 },
    'GET blocks/b/children': [para('1', 'Before'), apiBlock('t', 'toggle', { rich_text: words('Broken') }, true)], 'GET blocks/t/children': { status: 500 }, 'GET blocks/c/children': [para('2', 'Fine')],
  })
  expect(stopped).toBeUndefined()
  expect(pages.map((p) => [p.title, Boolean(p.partial), p.blocks.length])).toEqual([['A', true, 0], ['B', true, 2], ['C', false, 1]])
}, 20_000)
test('api: if Notion is gone it stops, and keeps what was read', async () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f']
  const { options, asked } = await serve({ 'GET users': USERS, 'POST search': search(ids.map((id) => apiPage(id, id.toUpperCase()))), 'GET blocks/a/children': [para('1', 'Fine')], ...Object.fromEntries(ids.slice(1).map((id) => [`GET blocks/${id}/children`, { status: 503 }])) })
  await main(['--me', 'me@home.example'], { NOTION_TOKEN: TOKEN }, home, dir, options)
  expect(printed.join('\n')).toMatch(/STOPPED EARLY: 3 pages were not read/)
  expect(asked.some((a) => a.includes('/e/'))).toBe(false)
  expect(readFileSync(join(dir, 'notion.jsonl'), 'utf8')).toContain('Fine')
}, 30_000)
test('api: a token that stops working ends it at once', async () => {
  await expect(fetched({ 'POST search': search([apiPage('a', 'A')]), 'GET blocks/a/children': { status: 401 } })).rejects.toThrow('does not accept')
})
test('api: says which permission is missing', async () => {
  await expect(fetched({ 'POST search': { status: 403 } })).rejects.toThrow('Read content')
})
test('api: a block only Notion can show leaves the page complete, so that it is still updated', async () => {
  const { pages } = await fetched({ 'POST search': search([apiPage('a', 'A')]), 'GET blocks/a/children': [para('1', 'Text'), apiBlock('u', 'unsupported', {})] })
  expect(pages[0].partial).toBe(false)
  expect(toMarkdown(pages[0].blocks)).toBe('Text\n\n[something that only Notion can show]')
})
test('api: a page taken out of the trash since the app looked comes back', async () => {
  const answers = { 'POST search': search([apiPage('a', 'Back'), apiPage('t', 'Template')]), 'GET blocks/a/children': [para('1', 'Here again')], 'GET blocks/t/children': [para('2', 'Fill in')] }
  const { pages, restored } = await fetched(answers, { pages: [], gone: new Set(['a', 't']), trashed: new Set(['a']) })
  expect(pages.map((p) => p.title)).toEqual(['Back'])
  expect(restored).toBe(1)
})
test('api: a property with many values gets all of them, or says that some are missing', async () => {
  const some = (more: object) => apiPage('a', 'A', { properties: { Name: { type: 'title', title: words('A') }, Team: { id: 'x%3Ay', type: 'people', people: [{ id: ME }], has_more: true, ...more } } })
  const base = { 'POST search': search([some({})]), 'GET blocks/a/children': [para('1', 'Text')] }
  const team = async (answers: Answers) => (await fetched(answers)).pages[0].properties.find((p) => p.name === 'Team')!.text
  expect(await team({ ...base, 'GET pages/a/properties/x%3Ay': [{ type: 'people', people: { id: ME } }, { type: 'people', people: { id: 'user-ada' } }] })).toMatch(/Me.*Ada Example/)
  server!.close()
  expect(await team(base)).toContain('more that is only in Notion')
})
