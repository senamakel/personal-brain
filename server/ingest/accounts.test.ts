import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { accountsOf, nameAccount, renameAccount } from '../accounts.ts'
import { switchOn } from '../ai/fixtures.ts'
import { openDb, type Db } from '../db.ts'
import { buildDocuments } from '../documents/build.ts'
import { mailId } from '../mail/mailbox.ts'
import { Mail } from '../mail/mime.ts'
import { SOURCES } from './catalog.ts'
import { importBatch, runRules } from './pipeline.ts'
import { importFile } from './record.ts'
import type { Batch } from './sources/types.ts'
import { detectSource } from './sources/index.ts'

let dir: string
let db: Db
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brain-'))
  db = switchOn(openDb(':memory:'))
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true })
})

type Line = [id: number, text: string, minute?: number]
/** A Telegram export of one of your accounts, with one chat with Chen (user 7). Without `me` it is one that doesn't say whose it is. */
function telegramExport(path: string, me: number | null, lines: Line[], chat = { id: 7, name: 'Chen' }) {
  writeFileSync(path, JSON.stringify({
    ...(me !== null && { personal_information: { user_id: me, first_name: 'Test', last_name: `User ${me}`, phone_number: '+49 151 0000000' } }),
    chats: { list: [{ ...chat, type: 'personal_chat', messages: lines.map(([id, text, minute = id]) => ({ id, type: 'message', date: 'x', date_unixtime: String(1767225600 + minute * 60), from_id: `user${chat.id}`, text })) }] },
  }))
  return path
}
const load = (path: string, options = {}) => importFile(db, detectSource(path), path, options)
const bodies = () => db.prepare('SELECT body FROM messages ORDER BY body').all().map((m) => m.body)

test('two Telegram accounts can have the same message id for different messages', () => {
  load(telegramExport(join(dir, 'a.json'), 100, [[1, 'to the first'], [2, 'and again']]))
  load(telegramExport(join(dir, 'b.json'), 200, [[1, 'to the second', 50]]))
  expect(bodies()).toEqual(['and again', 'to the first', 'to the second'])
})

const HANDLES: Record<string, string> = { telegram: '100', whatsapp: '+491510000000', slack: 'TORBIT:UME', notion: 'space-1', linkedin: 'test-user' }
const at = '2026-01-01T10:00:00.000Z'
/** What each source brings, with ids as its reader makes them. `more` is what a newer export adds. */
function batchOf(source: string, more = false): Batch {
  const mail = (id: string) => mailId(new Mail(Buffer.from(`Message-ID: <${id}@orbit.example>\r\n\r\nHi`)))
  const [person, message] = ({
    telegram: ['user7', (n: number) => `7:${n}`], slack: ['TORBIT:UADA', (n: number) => `TORBIT:DADA:170000000${n}.000100`], gmail: ['ada@orbit.example', (n: number) => mail(`m${n}`)], 'apple-mail': ['ada@orbit.example', (n: number) => mail(`a${n}`)],
  } as Record<string, [string, (n: number) => string]>)[source] ?? ['ada', (n: number) => `message-${n}`]
  const numbers = more ? [1, 2] : [1]
  const batch: Batch = { people: [], messages: [], skipped: {} }
  if (['apple-notes', 'google-keep', 'google-drive', 'notion', 'reminders'].includes(source)) {
    batch.notes = numbers.map((n) => ({ source, id: source === 'google-drive' ? `Drive/Plan ${n}.docx` : `note-${n}`, title: `Plan ${n}`, body: 'Open the studio in spring.', createdAt: at, ...(source === 'reminders' && { kind: 'task' as const }) }))
  } else if (['calendar', 'calls'].includes(source)) {
    batch.events = numbers.map((n) => ({ source, id: `event-${n}`, kind: source === 'calls' ? 'call' : 'meeting', startsAt: `2026-01-0${n}T10:00:00.000Z`, others: 1, people: [{ handle: 'ada@orbit.example', name: 'Ada Example', counts: true }] }))
    if (source === 'calls') batch.people = [{ source, id: 'ada', name: 'Ada Example', emails: ['ada@orbit.example'] }]
  } else {
    batch.people = [{ source, id: person, name: 'Ada Example' }]
    if (!source.endsWith('contacts')) {
      batch.groups = [{ source, id: source === 'slack' ? 'TORBIT:CGEN' : 'group', name: 'Studio', people: [person] }]
      batch.messages = numbers.flatMap((n) => [
        { source, id: message(n), personId: person, fromMe: false, body: `We are looking for a studio, number ${n}.`, sentAt: `2026-01-0${n}T10:00:00.000Z` },
        { source, id: `${message(n)}g`, groupId: batch.groups![0].id, personId: person, fromMe: false, body: `Who knows a carpenter, number ${n}?`, sentAt: `2026-01-0${n}T11:00:00.000Z` },
      ])
    } else if (more) batch.people.push({ source, id: 'ben', name: 'Ben Example' })
  }
  return batch
}
const says = (batch: Batch, source: string, handle = HANDLES[source] ?? 'me@orbit.example'): Batch => ({ ...batch, accounts: [{ source, handle }] })

/** A database as it was before 020, with everything read, embedded and looked at by the agents. */
function oldDb(path: string, source: string) {
  const folder = new URL('../migrations/', import.meta.url)
  const db = new DatabaseSync(path)
  db.exec('PRAGMA foreign_keys = ON; CREATE TABLE migrations (name TEXT PRIMARY KEY) WITHOUT ROWID')
  for (const f of readdirSync(folder).filter((f) => f < '019').sort()) {
    db.exec(readFileSync(new URL(f, folder), 'utf8'))
    db.prepare('INSERT INTO migrations VALUES (?)').run(f)
  }
  const { people, messages, groups = [], notes = [], events = [] } = batchOf(source)
  db.exec("INSERT INTO people (name, source, external_id) VALUES ('Me', 'manual', 'me')")
  db.prepare('INSERT INTO ai_sources VALUES (?, 1)').run(source)
  for (const p of people) db.prepare('INSERT INTO people (name, source, external_id, email) VALUES (?, ?, ?, ?)').run(p.name, source, p.id, p.emails?.[0] ?? null)
  if (source === 'calendar') db.exec("INSERT INTO people (name, source, external_id, email) VALUES ('Ada Example', 'calendar', 'ada@orbit.example', 'ada@orbit.example')")
  if (source === 'calls') db.exec("INSERT INTO facts (person_id, kind, value, origin) VALUES (2, 'email', 'ada@orbit.example', 'rule')")
  for (const g of groups) db.prepare('INSERT INTO groups (source, external_id, name) VALUES (?, ?, ?)').run(source, g.id, g.name)
  for (const m of messages) db.prepare('INSERT INTO messages (person_id, channel, external_id, from_me, body, sent_at, group_id) VALUES (2, ?, ?, 0, ?, ?, ?)').run(source, m.id, m.body, m.sentAt, m.groupId ? 1 : null)
  for (const n of notes) db.prepare('INSERT INTO notes (scope, kind, title, body, props, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(source, n.kind ?? 'note', n.title, n.body, JSON.stringify({ imported_id: n.id }), n.createdAt)
  for (const e of events) db.prepare('INSERT INTO events (source, external_id, kind, starts_at) VALUES (?, ?, ?, ?)').run(source, e.id, e.kind, e.startsAt)
  if (events.length) db.exec('INSERT INTO event_people VALUES (1, 2, 1)')
  runRules(db)
  db.exec("UPDATE messages SET extracted_at = '2026-01-03'")
  if (people.length) db.exec("INSERT INTO facts (person_id, message_id, kind, value, origin) SELECT 2, min(id), 'need', 'A studio', 'model' FROM messages; INSERT INTO jobs (person_id, kind, status, run_at) VALUES (2, 'matchmaker', 'done', 0)")
  buildDocuments(db)
  db.exec("INSERT INTO vectors SELECT id, 'm', 1, x'0000803f' FROM documents")
  db.prepare("INSERT INTO imports (source, file, ended_at, people) VALUES (?, 'old', '2026-01-02', 1)").run(source)
  return db
}
/** Everything that would cost money to make again. */
const paid = (db: Db) => ({
  messages: db.prepare('SELECT id, external_id, body, clean_body, clean_version, extracted_at FROM messages WHERE extracted_at IS NOT NULL').all(),
  ...Object.fromEntries(['facts', 'jobs', 'vectors'].map((t) => [t, db.prepare(`SELECT * FROM ${t}`).all()])),
  documents: db.prepare('SELECT id, key, hash FROM documents WHERE id IN (SELECT document_id FROM vectors)').all(),
})
const counts = (db: Db) => db.prepare("SELECT (SELECT count(*) FROM people WHERE source <> 'manual') AS people, (SELECT count(*) FROM messages) AS messages, (SELECT count(*) FROM groups) AS groups, (SELECT count(*) FROM notes) AS notes, (SELECT count(*) FROM events) AS events").get() as Record<string, number>
const accountIds = (db: Db) => db.prepare('SELECT account_id AS id FROM messages UNION SELECT account_id FROM groups UNION SELECT account_id FROM notes UNION SELECT account_id FROM events UNION SELECT account_id FROM person_accounts UNION SELECT account_id FROM imports').all().map((r) => r.id)

const ALL = [...Object.keys(SOURCES).filter((s) => s !== 'twitter'), 'signal']
const NAMED = ['telegram', 'gmail', 'google-contacts', 'google-chat', 'google-keep', 'google-drive', 'linkedin', 'whatsapp', 'signal']
const SILENT = ['contacts', 'apple-notes', 'reminders', 'calendar', 'calls', 'imessage']
test.each(ALL)('%s: what an older version imported gets one account, finds itself again, and is not read or paid for twice', (source) => {
  const path = join(dir, 'old.db')
  const old = oldDb(path, source)
  const before = paid(old)
  const had = counts(old)
  const embedded = (old.prepare('SELECT count(*) AS n FROM vectors').get() as { n: number }).n
  old.close()
  const live = openDb(path)
  try {
    if (source !== 'calendar' && source !== 'calls' && !source.endsWith('contacts')) expect(embedded).toBeGreaterThan(0)
    expect(accountsOf(live)).toMatchObject([{ id: 1, source, handle: null, name: null }])
    expect(accountIds(live)).toEqual([1])
    expect([paid(live), counts(live)]).toEqual([before, had])

    const file = batchOf(source, true)
    if (NAMED.includes(source)) {
      expect(() => importBatch(live, says(file, source))).toThrow('--name-account')
      expect([paid(live), counts(live), accountsOf(live).length]).toEqual([before, had, 1])
      nameAccount(live, source, HANDLES[source] ?? 'me@orbit.example')
    }
    const added = importBatch(live, SILENT.includes(source) ? file : says(file, source))
    const now = counts(live)
    const grew = Object.fromEntries(Object.entries(now).map(([k, n]) => [k, n - had[k]]).filter(([, n]) => n))
    expect(grew).toEqual(file.notes ? { notes: 1 } : file.events ? { events: 1 } : source.endsWith('contacts') ? { people: 1 } : { messages: 2 })
    expect(added.byAccount).toMatchObject([{ source, account: 1, ...grew }])
    expect(accountsOf(live)).toHaveLength(1)
    expect(accountIds(live)).toEqual([1])
    expect(paid(live)).toEqual(before)
    // The third time brings nothing at all.
    importBatch(live, SILENT.includes(source) ? file : says(file, source))
    expect([paid(live), counts(live)]).toEqual([before, now])
    // And building the documents again keeps those of the notes and people that did not change. A chat with new messages has a new end.
    buildDocuments(live)
    if (!file.messages.length) expect(paid(live)).toEqual(before)
    expect(live.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  } finally {
    live.close()
  }
})

test.each(ALL)('%s: a second account keeps what is its own, and what is the same in both is there once', (source) => {
  const second = ({ telegram: '200', whatsapp: '+491520000000', slack: 'TCOMET:UME', notion: 'space-2' } as Record<string, string>)[source] ?? 'work@comet.example'
  importBatch(db, says(batchOf(source), source))
  const before = counts(db)
  const other = batchOf(source)
  for (const m of other.messages) Object.assign(m, { body: `${m.body} In the other account.`, sentAt: '2026-02-01T10:00:00.000Z' })
  for (const n of other.notes ?? []) Object.assign(n, { body: 'Another text', createdAt: '2026-02-01T10:00:00.000Z' })
  for (const e of other.events ?? []) e.startsAt = '2026-02-01T10:00:00.000Z'
  importBatch(db, says(other, source, second))
  importBatch(db, says(other, source, second))
  const own = ['telegram', 'google-keep', 'google-drive', 'google-chat', 'signal'].includes(source)
  const now = counts(db)
  expect([now.people, now.messages, now.notes, now.events]).toEqual([before.people, before.messages * (own ? 2 : 1), before.notes * (own ? 2 : 1), before.events])
  // One person, whom both accounts know.
  if (now.people && source !== 'calendar') expect(db.prepare("SELECT count(*) AS n FROM person_accounts").get()).toEqual({ n: 2 })
})

test('each account has its own numbers, and a newer export adds to its own only', () => {
  const [a, b] = [join(dir, 'a.json'), join(dir, 'b.json')]
  load(telegramExport(a, 100, [[1, 'one'], [2, 'two']]))
  load(telegramExport(b, 200, [[1, 'uno', 50]]), { accountName: 'Work' })
  load(telegramExport(b, 200, [[1, 'uno', 50], [2, 'dos', 51]]))
  expect(db.prepare('SELECT a.handle, a.name, body, external_id AS id FROM messages m JOIN accounts a ON a.id = account_id ORDER BY m.id').all().map((r) => Object.values(r))).toEqual([
    ['100', 'Test User 100', 'one', '7:1'], ['100', 'Test User 100', 'two', '7:2'], ['200', 'Work', 'uno', '7:1#2'], ['200', 'Work', 'dos', '7:2#2'],
  ])
  expect(db.prepare('SELECT account_id AS account, people, messages FROM imports ORDER BY id').all().map((r) => Object.values(r))).toEqual([[1, 1, 2], [2, 0, 1], [2, 0, 1]])
  expect(db.prepare("SELECT count(*) AS n FROM people WHERE source = 'telegram'").get()).toEqual({ n: 1 })
})

test('a file that does not say whose it is asks as soon as that is not clear', () => {
  const one = telegramExport(join(dir, 'a.json'), null, [[1, 'one']])
  load(one)
  // The only account so far, but this source has several often enough.
  expect(() => load(one)).toThrow(/doesn't say which account.*Telegram[^]*--name-account telegram/)
  nameAccount(db, 'telegram', 'user100')
  expect(() => load(one)).toThrow('--account')
  load(one, { account: '100' })
  expect(bodies()).toEqual(['one'])
  load(one, { account: '200', accountName: 'Second' })
  expect(bodies()).toEqual(['one', 'one'])
  // And what goes wrong is on record, without a handle.
  expect(db.prepare('SELECT count(*) AS n FROM imports WHERE error IS NOT NULL').get()).toEqual({ n: 2 })
  expect(() => load(one, { account: 'me@orbit.example' })).toThrow('user id')
})

test('a wrong handle is noticed instead of storing everything twice or losing half of it', () => {
  const [a, b] = [telegramExport(join(dir, 'a.json'), 100, [[1, 'one'], [2, 'two']]), telegramExport(join(dir, 'b.json'), 200, [[1, 'uno', 50], [2, 'dos', 51]])]
  load(a, { account: '999' })
  expect(() => load(a)).toThrow(/same data[^]*--name-account telegram/)
  nameAccount(db, 'telegram', '100', '999')
  load(a)
  expect(bodies()).toEqual(['one', 'two'])
  expect(() => load(b, { account: '100' })).toThrow('from another account')
  load(b)
  expect(bodies()).toHaveLength(4)
})

test('a name is only given once, and only a possible one', () => {
  expect(() => nameAccount(db, 'gmail', 'me@orbit.example')).toThrow('Nothing from Gmail')
  importBatch(db, batchOf('gmail'))
  expect(() => nameAccount(db, 'gmail', 'orbit')).toThrow('email address')
  expect(nameAccount(db, 'gmail', ' Me.Test@Gmail.com ')).toMatchObject({ handle: 'me.test@gmail.com' })
  expect(() => nameAccount(db, 'gmail', 'other@orbit.example')).toThrow('handle already')
  // Google doesn't care about the dots, so neither do we.
  importBatch(db, says(batchOf('gmail'), 'gmail', 'metest@gmail.com'))
  importBatch(db, says(batchOf('gmail'), 'gmail', 'work@comet.example'))
  expect(accountsOf(db, 'gmail')).toHaveLength(2)
  expect(() => nameAccount(db, 'gmail', 'work@comet.example', 'me.test@gmail.com')).toThrow('already has an account')
  expect(renameAccount(db, 1, '  My   mail ')).toMatchObject({ name: 'My mail' })
  expect(renameAccount(db, 1, ' ')).toMatchObject({ name: null })
})

test('Slack and Notion sort out by themselves what came in before there were accounts', () => {
  const row = (team: string, n: string) => ({ source: 'slack', id: `${team}:D:${n}`, personId: `${team}:UADA`, fromMe: false, body: n, sentAt: at })
  const people = ['TORBIT', 'TCOMET'].map((team) => ({ source: 'slack', id: `${team}:UADA`, name: 'Ada' }))
  importBatch(db, { people, messages: [row('TORBIT', '1'), row('TORBIT', '2'), row('TCOMET', '1')], skipped: {} })
  const accounts = [{ source: 'slack', handle: 'TORBIT:UME', name: 'Orbit' }, { source: 'slack', handle: 'TCOMET:UYOU', name: 'Comet' }]
  // A short export: the rest of the old ones are sorted all the same.
  importBatch(db, { accounts, people: people.map((p, i) => ({ ...p, account: accounts[i].handle })), messages: [], skipped: {} })
  const rows = () => db.prepare('SELECT a.name, count(*) AS n FROM messages JOIN accounts a ON a.id = account_id GROUP BY 1 ORDER BY 1').all()
  expect(rows()).toEqual([{ name: 'Comet', n: 1 }, { name: 'Orbit', n: 2 }])
  expect(db.prepare('SELECT count(*) AS n FROM person_accounts').get()).toEqual({ n: 2 })
  expect(() => nameAccount(db, 'slack', 'orbit')).toThrow('finds its own account')

  const page = (id: string, account?: string) => ({ source: 'notion', id, title: id, body: 'x', createdAt: at, ...(account && { account }) })
  importBatch(db, { people: [], messages: [], notes: [page('a'), page('b'), page('c')], skipped: {} })
  importBatch(db, { people: [], messages: [], notes: [page('a', 'space-1'), page('b', 'space-1')], skipped: {} })
  importBatch(db, { people: [], messages: [], notes: [page('c', 'space-2')], skipped: {} })
  expect(db.prepare("SELECT title, a.handle FROM notes JOIN accounts a ON a.id = account_id ORDER BY 1").all().map((r) => r.handle)).toEqual(['space-1', 'space-1', 'space-2'])
})

test('Mail finds its accounts in what one account held before', () => {
  const mail = (id: string, account?: string) => ({ source: 'apple-mail', id, personId: id[0], fromMe: false, body: id, sentAt: at, ...(account && { account }) })
  const people = ['a', 'b'].map((id) => ({ source: 'apple-mail', id, name: id }))
  importBatch(db, { people, messages: [mail('a1'), mail('a2'), mail('b1')], skipped: {} })
  importBatch(db, { people, messages: [mail('a1', 'me@orbit.example'), mail('a2', 'me@orbit.example'), mail('b1', 'me@comet.example')], skipped: {} })
  expect(db.prepare('SELECT external_id AS id, handle FROM messages JOIN accounts a ON a.id = account_id ORDER BY 1').all().map((r) => r.handle)).toEqual(['me@orbit.example', 'me@orbit.example', 'me@comet.example'])
  // Whoever is only in the other one has left the first.
  expect(db.prepare('SELECT name, account_id AS account FROM person_accounts JOIN people ON id = person_id ORDER BY 1').all().map((r) => Object.values(r))).toEqual([['a', 1], ['b', 2]])
})

test('what is over in one account says nothing about another', () => {
  const event = (id: string) => ({ source: 'planner', id, kind: 'meeting' as const, startsAt: '2099-01-01T10:00:00.000Z', others: 1, people: [] })
  const group = (people: string[]) => [{ source: 'planner', id: 'g', name: 'Club', people }]
  const person = (id: string) => ({ source: 'planner', id, name: id })
  const complete = [{ source: 'planner', from: '2026-01-01T00:00:00.000Z' }]
  importBatch(db, says({ people: [person('a')], groups: group(['a']), messages: [], events: [event('1'), event('2')], complete, skipped: {} }, 'planner', 'one'))
  importBatch(db, says({ people: [person('b')], groups: group(['b']), messages: [], events: [event('3')], complete, skipped: {} }, 'planner', 'two'))
  expect(db.prepare('SELECT external_id AS id FROM events ORDER BY 1').all().map((r) => r.id)).toEqual(['1', '2', '3'])
  expect(db.prepare('SELECT count(*) AS n FROM group_members').get()).toEqual({ n: 2 })
  importBatch(db, says({ people: [], messages: [], events: [event('1')], complete, skipped: {} }, 'planner', 'one'))
  expect(db.prepare('SELECT external_id AS id FROM events ORDER BY 1').all().map((r) => r.id)).toEqual(['1', '3'])
})

test('a .jsonl file can say whose it is, for the whole file or for each line', () => {
  const path = join(dir, 'x.jsonl')
  const write = (...rows: object[]) => writeFileSync(path, rows.map((r) => JSON.stringify(r)).join('\n'))
  const person = { type: 'person', source: 'signal', id: 'p', name: 'Ada' }
  const message = (id: string, more = {}) => ({ type: 'message', source: 'signal', id, personId: 'p', body: id, sentAt: at, ...more })
  const account = (handle: string) => ({ type: 'account', source: 'signal', handle })
  write(account('One'), person, message('1'))
  load(path)
  write(account('one'), account('two'), person, message('2', { account: 'two' }), message('3', { account: 'one' }))
  load(path)
  expect(db.prepare('SELECT body, handle FROM messages m JOIN accounts a ON a.id = account_id ORDER BY 1').all().map((r) => r.handle)).toEqual(['one', 'two', 'one'])
  write(account('one'), account('two'), person, message('4'))
  expect(() => load(path)).toThrow("doesn't say which one")
  write({ type: 'account', source: 'signal' })
  expect(() => load(path)).toThrow('"handle"')
})

test('019 can come before or after', () => {
  const old = oldDb(join(dir, 'old.db'), 'gmail')
  // As if another branch had been first, and as if it were still missing.
  old.exec("CREATE TABLE keys (id INTEGER PRIMARY KEY); INSERT INTO migrations VALUES ('019_keys.sql')")
  old.close()
  const live = openDb(join(dir, 'old.db'))
  expect(accountsOf(live)).toHaveLength(1)
  live.close()
})

test('the command names an account and prints no address', () => {
  const path = join(dir, 'brain.db')
  const live = openDb(path)
  for (const source of ['gmail', 'google-keep', 'telegram']) importBatch(live, batchOf(source))
  live.close()
  const run = (...args: string[]) => {
    const { stdout, stderr, status } = spawnSync(process.execPath, [new URL('./cli.ts', import.meta.url).pathname, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, BRAIN_DB: path } })
    return { text: stdout + stderr, status }
  }
  const named = run('--name-account', 'google', 'me@orbit.example', '--account-name', 'Private')
  expect(named).toMatchObject({ status: 0 })
  expect(named.text).toContain('gmail, google-keep')
  expect(named.text).not.toContain('@')
  expect(run('--name-account', 'telegram').status).toBe(1)
  expect(run('--account', 'x').text).toContain('need a path')
  const after = openDb(path)
  expect(accountsOf(after).map((a) => [a.source, a.handle, a.name])).toEqual([['gmail', 'me@orbit.example', 'Private'], ['google-keep', 'me@orbit.example', 'Private'], ['telegram', null, null]])
  after.close()
})
