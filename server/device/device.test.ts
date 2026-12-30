import { chmodSync, constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { readPerson, readWorld, searchMessages } from '../agents/read.ts'
import { openDb, type Db } from '../db.ts'
import { buildDocuments } from '../documents/build.ts'
import { importBatch, runLlm, runRules } from '../ingest/pipeline.ts'
import { importFile } from '../ingest/record.ts'
import { detectSource } from '../ingest/sources/index.ts'
import { setProps } from '../props.ts'
import { chatList, leftOut, main, permissionHelp, rehearse } from './cli.ts'
import * as fixture from './fixtures.ts'
import { addressBook, nameFrom, toPhone } from './people.ts'
import { NoAccess, openCopy } from './snapshot.ts'
import { ME, mail } from '../google/fixtures.ts'
import { Mail } from '../mail/mime.ts'
import { mailId } from '../mail/mailbox.ts'
import { appleMail, placeOf } from './sources/apple-mail.ts'
import { contacts, readContacts } from './sources/contacts.ts'
import { imessage, textOf } from './sources/messages.ts'
import { notes } from './sources/notes.ts'
import { telegram } from './sources/telegram.ts'
import { whatsapp } from './sources/whatsapp.ts'
import type { ReadOptions } from './types.ts'

let home: string
let dir: string
let db: Db
let options: ReadOptions
let printed: string[]
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'brain-home-'))
  dir = join(home, 'device')
  options = { home, dir }
  db = openDb(':memory:')
  printed = []
  vi.spyOn(console, 'log').mockImplementation((line) => void printed.push(String(line)))
})
afterEach(() => {
  vi.restoreAllMocks()
  db.close()
  rmSync(home, { recursive: true, force: true })
})
const withBook = () => ({ ...options, book: addressBook(readContacts(options).contacts) })
const all = (sql: string) => db.prepare(sql).all()
const copiesLeft = () => (existsSync(dir) ? readdirSync(dir).filter((f) => f.startsWith('copy-')) : [])
const print = (file: string) => { const { size, mtimeMs, ino } = statSync(file); return { size, mtimeMs, ino, bytes: readFileSync(file).toString('base64') } }

// Reading the originals

test('reads what an app has only just written, without touching its files', () => {
  const app = fixture.makeWhatsapp(home, undefined, undefined, true) // still open, with everything in its log
  const path = fixture.whatsappPath(home)
  const files = ['', '-wal', '-shm'].map((end) => path + end)
  const before = files.map(print)
  const { db: copy, close } = openCopy(path, options)
  expect(copy.prepare('SELECT count(*) AS n FROM ZWAMESSAGE').get()).toEqual({ n: 15 })
  const [folder] = copiesLeft()
  expect(statSync(join(dir, folder)).mode & 0o777).toBe(0o700)
  expect(statSync(dir).mode & 0o777).toBe(0o700)
  expect(statSync(join(dir, folder, 'ChatStorage.sqlite')).mode & 0o777).toBe(0o600)
  expect(() => copy.exec('DELETE FROM ZWAMESSAGE')).toThrow('readonly')
  close()
  expect(copiesLeft()).toEqual([])
  expect(files.map(print)).toEqual(before)
  // The app was not locked out either.
  app.exec('INSERT INTO ZWAPROFILEPUSHNAME VALUES (1, 2)')
  app.close()
})

test('copies again if the app moves its log into the database halfway', () => {
  const app = fixture.makeWhatsapp(home, undefined, undefined, true)
  let copied = 0
  const copy = ((from: string, to: string, mode: number) => {
    copyFileSync(from, to, mode)
    // Between the database and its log: the worst moment.
    if (++copied === 1) app.exec("PRAGMA wal_checkpoint(TRUNCATE); INSERT INTO ZWAPROFILEPUSHNAME VALUES ('late', 'late')")
  }) as typeof copyFileSync
  const { db: found, close } = openCopy(fixture.whatsappPath(home), { dir, copy })
  expect(found.prepare('SELECT count(*) AS n FROM ZWAPROFILEPUSHNAME').get()).toEqual({ n: 2 })
  close()
  app.close()
})

test('gives up on a database that never holds still, and leaves no copy', () => {
  fixture.makeWhatsapp(home)
  const copy = ((from: string, to: string) => {
    copyFileSync(from, to, constants.COPYFILE_FICLONE)
    writeFileSync(from, 'x', { flag: 'a' })
  }) as typeof copyFileSync
  expect(() => openCopy(fixture.whatsappPath(home), { dir, copy })).toThrow('is being changed all the time')
  expect(copiesLeft()).toEqual([])
})

test('without permission it says so, names the setting and leaves nothing behind', () => {
  fixture.makeMessages(home)
  chmodSync(fixture.messagesPath(home), 0)
  expect(() => imessage.read(options)).toThrow(NoAccess)
  expect(() => main(['imessage'], home, dir)).toThrow(NoAccess)
  main(['--list'], home, dir)
  expect(printed.join('\n')).toMatch(/Messages .*no permission/)
  expect(printed.join('\n')).toContain('Full Disk Access')
  expect(copiesLeft()).toEqual([])
  expect(permissionHelp({ TERM_PROGRAM: 'ghostty', TMUX: 'x' })).toMatch(/switch on Ghostty[^]*outside tmux/)
})

test('stops when an update has changed the tables, the dates or the text', () => {
  const { ZWAMESSAGE, ...rest } = fixture.whatsappTables()
  fixture.makeWhatsapp(home, { ...rest, ZWAMESSAGE: ZWAMESSAGE.map(({ ZTEXT, ...m }) => ({ ...m, ZTEXT2: ZTEXT })) })
  expect(() => whatsapp.read(options)).toThrow('ZWAMESSAGE has no column ZTEXT')
  rmSync(fixture.whatsappPath(home))
  fixture.makeWhatsapp(join(home, 'b'), rest)
  expect(() => whatsapp.read({ ...options, home: join(home, 'b') })).toThrow('no table ZWAMESSAGE')
  // Milliseconds instead of seconds.
  fixture.makeWhatsapp(join(home, 'c'), { ...rest, ZWAMESSAGE: ZWAMESSAGE.map((m) => ({ ...m, ZMESSAGEDATE: Number(m.ZMESSAGEDATE) * 1000 })) })
  expect(() => whatsapp.read({ ...options, home: join(home, 'c') })).toThrow('make no sense')

  const tables = fixture.messagesTables()
  fixture.makeMessages(home, { ...tables, message: tables.message.map((m) => ({ ...m, text: null, attributedBody: Buffer.from('bplist00 something new') })) })
  expect(() => imessage.read(options)).toThrow('could not be read')
  const noteTables = fixture.notesTables()
  fixture.makeNotes(home, { ...noteTables, ZICNOTEDATA: noteTables.ZICNOTEDATA.map((d) => ({ ...d, ZDATA: Buffer.from('something new') })) })
  expect(() => notes.read(options)).toThrow('could not be read')
  expect(copiesLeft()).toEqual([])
})

// People

test('phone numbers only count with their country code', () => {
  expect(['+1 (415) 555-0100', '0014155550100', '\u202a+1\u00a0415\u00a0555\u20110100\u202c'].map((p) => toPhone(p))).toEqual(Array(3).fill('+14155550100'))
  expect(toPhone('030 5550123')).toBeUndefined()
  expect(toPhone('030 5550123', 'DE')).toBe('+49305550123')
  expect(toPhone('12', 'DE')).toBeUndefined()
})

test('a name never carries a number or an address', () => {
  expect(nameFrom('x', '+1 415 555 0100', 'Ada (+1 415-555-0100)')).toBe('Ada ()')
  expect(nameFrom('+14155550100', '+1 415 555 0100', 'ada@home.example')).toMatch(/^Unknown [0-9a-f]{6}$/)
})

test('contacts: one person per card, and only what is useful', () => {
  fixture.makeContacts(home)
  const batch = contacts.read(options)
  expect(batch.people).toEqual([
    { source: 'contacts', id: 'CARD-1', name: 'Ada Example', company: undefined, role: undefined, phones: ['+14155550100'], email: 'ada@home.example', emails: ['ada@home.example', 'ada@work.example'] },
    { source: 'contacts', id: 'CARD-2', name: 'Cy Demo', company: undefined, role: undefined, phones: ['+14155550104'], email: 'cy@demo.example', emails: ['cy@demo.example'] },
    { source: 'contacts', id: 'CARD-3', name: 'Bo Sample', company: undefined, role: undefined, phones: [], email: undefined, emails: [] },
    { source: 'contacts', id: 'CARD-4', name: 'Test Bakery', company: 'Test Bakery', role: undefined, phones: ['+14155550177'], email: undefined, emails: [] },
  ])
  expect(batch.skipped).toEqual({ 'same contact in another account': 1, 'phone number without a country code (see --country)': 1, 'contact without a name': 1 })
  expect(contacts.read({ ...options, country: 'DE' }).people[2].phones).toEqual(['+49305550123'])
})

test('people are matched by exact phone number, and by name only suggested', () => {
  fixture.makeContacts(home)
  fixture.makeWhatsapp(home)
  const batch = whatsapp.read(withBook())
  expect(batch.people.map((p) => [p.id, p.name, p.email])).toEqual([
    ['+14155550100', 'Ada Example', 'ada@home.example'],
    ['+14155550101', nameFrom('+14155550101'), undefined],
    ['lid:9009', 'Bo Sample', undefined],
  ])
  expect(batch.maybeSame).toEqual([{ id: 'lid:9009', contact: 'CARD-3', name: 'Bo Sample' }])
})

test('a number on two cards belongs to neither', () => {
  const card = (id: string) => ({ id, name: `Name ${id}`, phones: ['+14155550100'], emails: [] })
  expect(addressBook([card('a'), card('b')]).find('+14155550100')).toBeUndefined()
})

// Chats

test('whatsapp: direct chats with captions, and why the rest is left out', () => {
  fixture.makeWhatsapp(home)
  const batch = whatsapp.read(options)
  expect(batch.messages.map((m) => [m.id, m.personId, m.fromMe, m.body])).toEqual([
    ['S1', '+14155550100', false, 'We are hiring'], ['S2', '+14155550100', true, 'Good to know'], ['S3', '+14155550100', false, 'The new office'],
    ['S5', '+14155550101', false, 'Hello from a number'], ['S7', 'lid:9009', false, 'No number known'],
    ['B', '+14155550100', true, 'Happy new year'], ['B:lid:9009', 'lid:9009', true, 'Happy new year'],
  ])
  expect(batch.messages[0].sentAt).toBe('2026-03-01T10:01:00.000Z')
  expect(batch.skipped).toEqual({ 'no text (media, calls, reactions, deleted)': 1, 'one-time code or bank message': 1, 'in a group (see --groups)': 4, 'in a channel, status, hidden chat or bot': 2 })
})

test('from groups come only people you know', () => {
  fixture.makeContacts(home)
  fixture.makeWhatsapp(home)
  const batch = whatsapp.read({ ...withBook(), groups: true })
  expect(batch.messages.filter((m) => m.body.includes('group')).map((m) => [m.personId, m.body])).toEqual([
    ['+14155550100', 'Ada in the group'], ['+14155550104', 'A contact in the group'],
  ])
  expect(batch.skipped).toMatchObject({ 'my message to a group': 1, 'in a group, by somebody you have no chat with': 1 })
})

test('chats and dates can be left out', () => {
  fixture.makeWhatsapp(home)
  expect(whatsapp.read({ ...options, since: '2026-03-01T10:06' }).messages.map((m) => m.id)).toEqual(['S7', 'B', 'B:lid:9009'])
  const { chats } = whatsapp.read(options)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'whatsapp-chats.txt'), chatList(chats, new Set(['lid:9009'])))
  expect(leftOut(dir, 'whatsapp')).toEqual(new Set(['lid:9009']))
  const batch = whatsapp.read({ ...options, without: leftOut(dir, 'whatsapp') })
  expect(batch.people.map((p) => p.id)).toEqual(['+14155550100', '+14155550101'])
})

test('messages: text in either column, one person over iMessage and SMS, no companies or strangers', () => {
  fixture.makeContacts(home)
  fixture.makeMessages(home)
  const batch = imessage.read(withBook())
  expect(batch.messages.map((m) => [m.id, m.personId, m.fromMe, m.body.slice(0, 20)])).toEqual([
    ['G1', '+14155550100', false, 'Hi there'], ['G2', '+14155550100', false, 'Grüße 👋 long long l'], ['G4', 'cy@demo.example', false, 'By email'],
    ['G8', '+14155550155', false, 'Is this the plumber?'], ['G9', '+14155550155', true, 'Yes'],
  ])
  expect(batch.messages[1].body).toHaveLength(308)
  expect(batch.people.map((p) => p.name)).toEqual(['Ada Example', 'Cy Demo', nameFrom('+14155550155')])
  expect(batch.skipped).toEqual({ 'no text (reactions, calls, changes to a group)': 1, 'from a company or short number': 2, 'from an unknown number you never answered': 1, 'no text (media, calls)': 1 })
  expect(textOf(fixture.typedstream('x'.repeat(200)).subarray(0, 100))).toBeUndefined()
})

// Into the brain

const load = (source = whatsapp, more: Partial<ReadOptions> = {}) => {
  const added = importBatch(db, source.read({ ...options, ...more }))
  runRules(db)
  return added
}

test('running it again adds only what is new', () => {
  fixture.makeWhatsapp(home)
  expect(load()).toMatchObject({ people: 4, messages: 7 })
  expect(load()).toMatchObject({ people: 0, messages: 0 })
  const app = new DatabaseSync(fixture.whatsappPath(home))
  app.exec("INSERT INTO ZWAMESSAGE SELECT 99, ZCHATSESSION, NULL, 0, 0, ZMESSAGEDATE, 'New one', 'S99', NULL FROM ZWAMESSAGE WHERE Z_PK = 1")
  app.close()
  expect(load()).toMatchObject({ people: 0, messages: 1 })
})

test('an edited message replaces the old one and what was found in it', async () => {
  fixture.makeWhatsapp(home)
  load()
  const seen: string[][] = []
  const extractor = { model: 'fake', extract: async (lines: { text: string }[]) => (seen.push(lines.map((l) => l.text)), { facts: lines.flatMap((l, line) => (l.text.includes('hiring') ? [{ kind: 'need', value: l.text, line }] : [])), tokens: 1, cost: 0 }) }
  await runLlm(db, extractor)
  const app = new DatabaseSync(fixture.whatsappPath(home))
  app.exec("UPDATE ZWAMESSAGE SET ZTEXT = 'We are hiring a baker' WHERE Z_PK = 1")
  app.close()
  expect(load()).toMatchObject({ messages: 0 })
  seen.length = 0
  await runLlm(db, extractor)
  expect(seen).toEqual([['We are hiring a baker']])
  expect(all("SELECT value FROM facts WHERE kind = 'need'")).toEqual([{ value: 'We are hiring a baker' }])
  // Files from other sources don't say what an edit is, so they never change a message.
  importBatch(db, { people: [], messages: [{ source: 'whatsapp', id: 'S1', personId: '+14155550100', fromMe: false, body: 'Other', sentAt: '2026-03-01T10:01:00Z' }], skipped: {} })
  expect(all("SELECT body FROM messages WHERE external_id = 'S1'")).toEqual([{ body: 'We are hiring a baker' }])
})

test('somebody whose number becomes known stays the same person', () => {
  fixture.makeWhatsapp(home)
  load()
  const person = () => all("SELECT id, external_id FROM people WHERE name = 'Bo Sample'")
  const [{ id }] = person()
  rmSync(join(home, 'Library/Group Containers/group.net.whatsapp.WhatsApp.shared/LID.sqlite'))
  fixture.makeDb(join(home, 'Library/Group Containers/group.net.whatsapp.WhatsApp.shared/LID.sqlite'), { ZWAZACCOUNT: [{ ZIDENTIFIER: '9001@lid', ZPHONENUMBER: '14155550101' }, { ZIDENTIFIER: '9009@lid', ZPHONENUMBER: '14155550109' }] })
  expect(load()).toMatchObject({ people: 0 })
  expect(person()).toEqual([{ id, external_id: '+14155550109' }])
})

test('contact details are stored, and no agent sees them', () => {
  fixture.makeContacts(home)
  fixture.makeWhatsapp(home)
  load(contacts)
  load(whatsapp, withBook())
  expect(all("SELECT f.value FROM facts f JOIN people p ON p.id = f.person_id WHERE p.source = 'whatsapp' AND f.kind = 'phone' ORDER BY 1")).toEqual([{ value: '+14155550100' }, { value: '+14155550101' }])
  const today = new Date('2026-06-01')
  for (const { id } of all('SELECT id FROM people') as { id: number }[]) expect(JSON.stringify(readPerson(db, today, id))).not.toMatch(/\+?1415555|@\w+\.example/)
})

test('one-time codes that came in through another reader are stored but never sent', async () => {
  importBatch(db, {
    people: [{ source: 't', id: 'p', name: 'P' }], skipped: {},
    messages: ['Your login code is 48213', 'A perfectly normal sentence'].map((body, i) => ({ source: 't', id: `${i}`, personId: 'p', fromMe: false, body, sentAt: `2026-01-0${i + 1}T00:00:00Z` })),
  })
  runRules(db)
  const sent: string[] = []
  await runLlm(db, { model: 'fake', extract: async (lines) => (sent.push(...lines.map((l) => l.text)), { facts: [], tokens: 0, cost: 0 }) })
  expect(sent.join('\n')).toContain('normal sentence')
  expect(sent.join('\n')).not.toContain('48213')
  expect(searchMessages(db, new Date(), { words: 'login code', scope: 't' })).toEqual([])
})

// Notes

test('notes: your own open ones, private from the first moment', () => {
  fixture.makeNotes(home)
  const batch = notes.read(options)
  expect(batch.notes).toEqual([{ source: 'apple-notes', id: 'N10', title: 'Plan 10', body: `Ask the bank\nabout ${'it '.repeat(80)}`.trim(), createdAt: '2025-05-01T10:00:00.000Z' }])
  expect(batch.skipped).toEqual({ 'locked note': 1, 'deleted note': 2, 'note shared with other people': 2, 'note that is not on this Mac yet': 1 })
  expect(importBatch(db, batch)).toMatchObject({ notes: 1 })
  expect(all('SELECT scope, props FROM notes')).toEqual([{ scope: 'apple-notes', props: '{"tags":["private"],"imported_id":"N10"}' }])
  expect(readWorld(db)).toEqual([])
})

test('notes: importing again updates the text and respects your tags', () => {
  fixture.makeNotes(home)
  load(notes)
  setProps(db, 'NOTE', 1, { tags: ['ideas'] })
  const app = new DatabaseSync(fixture.notesPath(home))
  app.prepare('UPDATE ZICNOTEDATA SET ZDATA = ? WHERE Z_PK = 10').run(fixture.noteData('Plan B\nNew'))
  app.close()
  expect(load(notes)).toMatchObject({ notes: 0 })
  expect(all("SELECT title, body, props ->> '$.tags' AS tags FROM notes")).toEqual([{ title: 'Plan B', body: 'New', tags: '["ideas"]' }])
})

test('imported notes can never land in the world scope', () => {
  const path = join(home, 'x.jsonl')
  writeFileSync(path, '{"type":"note","source":"world","id":"1","title":"T","createdAt":"2026-01-01"}')
  expect(() => importFile(db, detectSource(path), path)).toThrow('world')
  expect(all('SELECT * FROM notes')).toEqual([])
})

test('imported notes never become documents for embedding, with or without the tag', () => {
  fixture.makeNotes(home)
  load(notes)
  buildDocuments(db)
  expect(all('SELECT * FROM documents')).toEqual([])
  setProps(db, 'NOTE', 1, { tags: null })
  buildDocuments(db)
  expect(all('SELECT * FROM documents')).toEqual([])
  expect(readWorld(db)).toEqual([])
})

test('one-time codes and bank messages stay out of documents, also those cleaned before the filter existed', () => {
  const bodies = ['Your login code is 48213', 'INR 1,250.00 debited from A/c XX1234. See https://bank.example/x', 'We want to hire a baker in Lisbon']
  importBatch(db, {
    people: [{ source: 't', id: 'p', name: 'P' }], skipped: {},
    messages: bodies.map((body, i) => ({ source: 't', id: `${i}`, personId: 'p', fromMe: false, body, sentAt: `2026-01-0${i + 1}T00:00:00Z` })),
  })
  db.exec(`UPDATE messages SET clean_body = body, clean_version = 1, extracted_at = '2026-01-05';
    INSERT INTO facts (person_id, message_id, kind, value, origin) VALUES (2, 2, 'plan', 'paid 1,250', 'model'), (2, 3, 'need', 'a baker', 'model')`)
  buildDocuments(db)
  runRules(db)
  buildDocuments(db)
  const text = JSON.stringify(all('SELECT * FROM documents'))
  expect(text).toContain('Lisbon')
  expect(text).not.toMatch(/48213|1,250|XX1234/)
  expect(all('SELECT value FROM facts')).toEqual([{ value: 'a baker' }])
  // And nothing is paid for twice.
  expect(all('SELECT count(*) AS n FROM messages WHERE extracted_at IS NULL')).toEqual([{ n: 0 }])
})

// Telegram and the command

test('telegram: recognises a key that only Telegram can use, and stops', () => {
  const folder = join(home, 'Library/Group Containers/6N38VWS5BX.ru.keepcoder.Telegram/appstore')
  mkdirSync(join(folder, 'account-1/postbox/db'), { recursive: true })
  writeFileSync(join(folder, 'account-1/postbox/db/db_sqlite'), 'encrypted')
  writeFileSync(join(folder, '.tempkeyEncrypted.v2'), Buffer.concat([Buffer.from('TGKEY003'), Buffer.alloc(137)]))
  expect(telegram.survey(options)).toMatchObject({ items: '1 accounts, 0 MB', remark: expect.stringContaining('only Telegram itself') })
  expect(() => telegram.read(options)).toThrow(/only gives to Telegram itself[^]*result\.json/)
})

test('a dry run writes nothing and prints no names, numbers or texts', () => {
  fixture.makeContacts(home)
  fixture.makeWhatsapp(home)
  fixture.makeMessages(home)
  fixture.makeNotes(home)
  main(['contacts', 'whatsapp', 'imessage', 'apple-notes', '--groups', '--dry-run'], home, dir)
  main(['--list'], home, dir)
  expect(readdirSync(dir)).toEqual([])
  const text = printed.join('\n')
  expect(text).toContain('1 notes, all of them tagged #private')
  expect(text).not.toMatch(/Ada|Bo S|Sample|415|hiring|Plan|lid:/)
})

test('exports a private file that imports with history, and can be deleted', () => {
  fixture.makeWhatsapp(home)
  fixture.makeNotes(home)
  main(['whatsapp', 'apple-notes'], home, dir)
  expect(readdirSync(dir).sort()).toEqual(['apple-notes.jsonl', 'whatsapp.jsonl'])
  for (const f of readdirSync(dir)) {
    expect(statSync(join(dir, f)).mode & 0o777).toBe(0o600)
    importFile(db, detectSource(join(dir, f)), join(dir, f))
  }
  expect(all('SELECT source, file, people, messages, notes FROM imports ORDER BY source')).toEqual([
    { source: 'apple-notes', file: 'apple-notes.jsonl', people: 0, messages: 0, notes: 1 }, { source: 'whatsapp', file: 'whatsapp.jsonl', people: 3, messages: 7, notes: 0 },
  ])
  main(['whatsapp', '--choose'], home, dir)
  expect(statSync(join(dir, 'whatsapp-chats.txt')).mode & 0o777).toBe(0o600)
  main(['--clean'], home, dir)
  expect(readdirSync(dir)).toEqual(['whatsapp-chats.txt'])
})

test('the estimate counts what the fact extractor would really get', async () => {
  fixture.makeWhatsapp(home)
  const batch = whatsapp.read(options)
  const { llm } = rehearse(batch)
  importBatch(db, batch)
  runRules(db)
  let requests = 0
  let lines = 0
  await runLlm(db, { model: 'fake', extract: async (l) => (requests++, (lines += l.length), { facts: [], tokens: 0, cost: 0 }) })
  expect(llm).toMatchObject({ requests, messages: lines })
})

// Mail

const ALL = 'imap://ACCOUNT/%5BGmail%5D/All%20Mail'
const SENT = 'imap://ACCOUNT/%5BGmail%5D/Sent%20Mail'
const mails = () => [
  { id: 1, urls: [ALL, SENT], bytes: mail({ From: `Me <${ME}>`, To: 'ada@orbit.example' }, 'Lunch?') },
  { id: 2, urls: [ALL], bytes: mail({ Subject: 'Re: Lunch', 'Message-ID': '<two@x>' }, 'Yes\n\nOn Tue, 3 Mar 2026 Me <me@gmail.com> wrote:\n> Lunch?'), partial: true },
  { id: 3, urls: ['imap://ACCOUNT/%5BGmail%5D/Bin'], bytes: mail({ Subject: 'Old' }) },
  { id: 4, urls: [ALL], bytes: mail({ Subject: 'Deleted' }), deleted: 1 },
  { id: 5, urls: [ALL], bytes: mail({ Subject: 'News', 'List-Unsubscribe': '<https://x.example>' }) },
  { id: 6, urls: [ALL], bytes: null },
]
test('reads what people wrote from Mail, and changes nothing there', () => {
  const folder = fixture.makeMail(home, mails())
  const index = join(folder, 'MailData/Envelope Index')
  const before = print(index)
  const batch = appleMail.read(options)
  expect(batch.messages.map((m) => [m.source, m.personId, m.fromMe, m.body])).toEqual([['apple-mail', 'ada@orbit.example', true, 'Subject: Lunch\n\nLunch?'], ['apple-mail', 'ada@orbit.example', false, 'Yes']])
  expect(batch.skipped).toEqual({ 'in the trash': 2, 'newsletter or bulk mail': 1, 'not downloaded to this Mac': 1 })
  expect(appleMail.survey(options)).toMatchObject({ messages: 6 })
  expect(print(index)).toEqual(before)
  expect(copiesLeft()).toEqual([])
})
test('leaves out mail that is in the Google export already', () => {
  fixture.makeMail(home, mails())
  mkdirSync(dir)
  writeFileSync(join(dir, 'gmail-ids.txt'), `${mailId(new Mail(mail({ 'Message-ID': '<two@x>' })))}\n`)
  const batch = appleMail.read(options)
  expect(batch.messages).toHaveLength(1)
  expect(batch.skipped).toMatchObject({ 'already in your Gmail export': 1 })
})
test('stops if Mail stores its mails in another way', () => {
  fixture.makeMail(home, mails().map((m) => ({ ...m, urls: [ALL] })))
  expect(() => appleMail.read(options)).toThrow('which address is yours')
  rmSync(join(home, 'Library/Mail'), { recursive: true })
  const folder = fixture.makeMail(home, mails())
  writeFileSync(join(folder, 'ACCOUNT/All.mbox/X/Data/1/Messages/6.emlx'), 'something else')
  expect(() => appleMail.read(options)).toThrow('could not be read')
  rmSync(folder, { recursive: true })
  expect(() => appleMail.read(options)).toThrow('no mails')
})
test('knows folders by their names in several languages', () => {
  expect(placeOf(['imap://A/Gel%C3%B6schte%20Objekte'])).toMatchObject({ leftOut: 'trash' })
  expect(placeOf(['imap://A/INBOX', 'imap://A/Gesendet'])).toEqual({ leftOut: undefined, sent: true })
  expect(placeOf(['imap://A/Spam%20research', 'imap://A/100%'])).toEqual({ leftOut: undefined, sent: false })
})
