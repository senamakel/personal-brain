import { chmodSync, constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { readPerson, readWorld, searchMessages } from '../agents/read.ts'
import { openDb, type Db } from '../db.ts'
import { switchOn } from '../ai/fixtures.ts'
import { buildDocuments } from '../documents/build.ts'
import { importBatch, runLlm, runRules } from '../ingest/pipeline.ts'
import { importFile } from '../ingest/record.ts'
import { detectSource } from '../ingest/sources/index.ts'
import { setProps } from '../props.ts'
import { chatList, leftOut, main, permissionHelp, rehearse } from './cli.ts'
import * as fixture from './fixtures.ts'
import { addressBook, cleanName, nameFrom, toPhone } from './people.ts'
import { NoAccess, openCopy } from './snapshot.ts'
import { ME, mail } from '../google/fixtures.ts'
import { Mail } from '../mail/mime.ts'
import { mailId } from '../mail/mailbox.ts'
import { appleMail, placeOf } from './sources/apple-mail.ts'
import { contacts, readContacts } from './sources/contacts.ts'
import { imessage, textOf } from './sources/messages.ts'
import { notes } from './sources/notes.ts'
import { telegram } from './sources/telegram.ts'
import { whatsapp, whatsappNames } from './sources/whatsapp.ts'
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
  db = switchOn(openDb(':memory:'))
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
  expect(copy.prepare('SELECT count(*) AS n FROM ZWAMESSAGE').get()).toEqual({ n: 16 })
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

const unknown = (id: string) => nameFrom(id).name
test('a name never carries a number or an address, and says where it is from', () => {
  expect(cleanName('Ada (+1 415-555-0100)')).toBe('Ada ()')
  expect(cleanName('ada@home.example')).toBeUndefined()
  expect(nameFrom('x', { name: '+1 415 555 0100', nameSource: 'contacts' }, { name: 'Ada', nameSource: 'profile' })).toEqual({ name: 'Ada', nameSource: 'profile' })
  expect(nameFrom('+14155550100', undefined)).toEqual({ name: expect.stringMatching(/^Unknown [0-9a-f]{6}$/), nameSource: 'none' })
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
    ['+14155550101', unknown('+14155550101'), undefined],
    ['lid:9009', 'Bo Sample', undefined],
    ['+14155550104', 'Cy Demo', 'cy@demo.example'], // only from a group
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
  expect(batch.messages.filter((m) => !m.groupId).map((m) => [m.id, m.personId, m.fromMe, m.body])).toEqual([
    ['S1', '+14155550100', false, 'We are hiring'], ['S2', '+14155550100', true, 'Good to know'], ['S3', '+14155550100', false, 'The new office'],
    ['S5', '+14155550101', false, 'Hello from a number'], ['S7', 'lid:9009', false, 'No number known'],
    ['B', '+14155550100', true, 'Happy new year'], ['B:lid:9009', 'lid:9009', true, 'Happy new year'],
  ])
  expect(batch.messages[0].sentAt).toBe('2026-03-01T10:01:00.000Z')
  expect(batch.skipped).toEqual({ 'no text (media, calls, reactions, deleted)': 1, 'one-time code or bank message': 1, 'in a group, by somebody you have no chat with': 2, 'in a channel, status, hidden chat or bot': 2 })
})

test('whatsapp: says whose phone it is, if the messages have the number', () => {
  const { ZWAMESSAGE, ...rest } = fixture.whatsappTables()
  fixture.makeWhatsapp(home, { ...rest, ZWAMESSAGE })
  expect(whatsapp.read(options).accounts).toBeUndefined()
  rmSync(dirname(fixture.whatsappPath(home)), { recursive: true })
  fixture.makeWhatsapp(home, { ...rest, ZWAMESSAGE: ZWAMESSAGE.map((m) => (m.ZISFROMME ? m : { ...m, ZTOJID: '491510000000@s.whatsapp.net' })) })
  expect(whatsapp.read(options).accounts).toEqual([{ source: 'whatsapp', handle: '+491510000000' }])
})

const inGroup = (more: Partial<ReadOptions> = {}) => whatsapp.read({ ...withBook(), ...more }).messages.filter((m) => m.groupId).map((m) => [m.personId, m.fromMe, m.body])
test('from groups come people you know, with your own messages in between', () => {
  fixture.makeContacts(home)
  fixture.makeWhatsapp(home)
  const known = [
    ['+14155550100', false, 'Ada in the group'], ['+14155550104', false, 'A contact in the group'], ['', true, 'Me in the group'],
    // Numbers and ids become names. Nobody knows the last one.
    ['+14155550100', false, 'Ask @Ada Example, @someone or @me, not @someone'],
  ]
  expect(inGroup()).toEqual(known)
  const batch = whatsapp.read(withBook())
  expect(batch.groups).toEqual([{ source: 'whatsapp', id: '120363@g.us', name: 'Book club', members: 4, people: ['+14155550100', '+14155550104'] }])
  expect(batch.skipped).toMatchObject({ 'in a group, by somebody you have no chat with': 1 })
  expect(inGroup({ groups: 'none' })).toEqual([])
  expect(whatsapp.read({ ...options, groups: 'none' }).groups).toEqual([])
  const stranger = ['+14155550188', false, 'A stranger in the group']
  expect(inGroup({ groups: 3 })).toEqual(known)
  expect(inGroup({ groups: 4 })).toEqual([known[0], stranger, ...known.slice(1)])
  expect(inGroup({ groups: 'all' })).toContainEqual(stranger)
})

test('your own group messages stay out where nobody you know writes', () => {
  const { ZWAMESSAGE, ...rest } = fixture.whatsappTables()
  fixture.makeWhatsapp(home, { ...rest, ZWAMESSAGE: ZWAMESSAGE.filter((m) => m.ZGROUPMEMBER === null || m.ZGROUPMEMBER === 2) })
  const batch = whatsapp.read(options)
  expect(batch.messages.filter((m) => m.groupId)).toEqual([])
  // You can still find it.
  expect(batch.groups).toMatchObject([{ name: 'Book club', people: ['+14155550100'] }])
})

test('names: your contacts first, then WhatsApp\'s, a business, the profile and a card', () => {
  fixture.makeContacts(home)
  const jid = (n: number) => `1415555010${n}@s.whatsapp.net`
  const tables = fixture.whatsappTables()
  const chat = (n: number) => ({ Z_PK: 20 + n, ZCONTACTJID: jid(n), ZPARTNERNAME: '+1 415 555 010' + n, ZSESSIONTYPE: 0, ZHIDDEN: 0 })
  const card = (n: number) => `BEGIN:VCARD\nVERSION:3.0\nFN:Card ${'abcdefghij'[n]}\nTEL;type=CELL;waid=1415555010${n}:+1 415\nEND:VCARD\n`
  fixture.makeWhatsapp(home, {
    ...tables,
    ZWACHATSESSION: [0, 5, 6, 7, 8, 9].map(chat),
    ZWAMESSAGE: [0, 5, 6, 7, 8, 9].map((n) => ({ ...tables.ZWAMESSAGE[0], Z_PK: n + 1, ZCHATSESSION: 20 + n, ZSTANZAID: `N${n}` })),
    ZWAMEDIAITEM: [{ Z_PK: 1, ZTITLE: null, ZVCARDSTRING: [0, 5, 6, 7, 8].map(card).join('') }],
    ZWAPROFILEPUSHNAME: [0, 5, 6, 7].map((n) => ({ ZJID: jid(n), ZPUSHNAME: `Profile ${n}` })),
  })
  const from = (label: string, numbers: number[]) => numbers.map((n): [string, string] => [jid(n), `${label} ${n}`])
  fixture.makeWhatsappNames(home, { contacts: from('Phone', [0, 5]), businesses: from('Shop', [0, 5, 6]) })
  expect(whatsapp.read(withBook()).people.map((p) => [p.name, p.nameSource])).toEqual([
    ['Ada Example', 'contacts'], ['Phone 5', 'whatsapp-contacts'], ['Shop 6', 'business'], ['Profile 7', 'profile'], ['Card i', 'card'], [unknown('+14155550109'), 'none'],
  ])
  // For another app a card somebody sent is not certain enough.
  expect([...whatsappNames(options)].map(([, n]) => n.nameSource)).not.toContain('card')
  expect(whatsappNames(options).get('+14155550106')).toEqual({ name: 'Shop 6', nameSource: 'business' })
})

test('chats and dates can be left out', () => {
  fixture.makeWhatsapp(home)
  expect(whatsapp.read({ ...options, groups: 'none', since: '2026-03-01T10:06' }).messages.map((m) => m.id)).toEqual(['S7', 'B', 'B:lid:9009'])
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
  expect(batch.people.map((p) => p.name)).toEqual(['Ada Example', 'Cy Demo', unknown('+14155550155')])
  expect(batch.skipped).toEqual({ 'no text (reactions, calls, changes to a group)': 1, 'from a company or short number': 2, 'from an unknown number you never answered': 1, 'no text (media, calls)': 1 })
  expect(textOf(fixture.typedstream('x'.repeat(200)).subarray(0, 100))).toBeUndefined()
})

test('messages: names from WhatsApp for the same number', () => {
  fixture.makeWhatsapp(home)
  fixture.makeWhatsappNames(home, { contacts: [['14155550155@s.whatsapp.net', 'Pat Plumber']] })
  fixture.makeMessages(home)
  main(['imessage'], home, dir)
  const people = readFileSync(join(dir, 'imessage.jsonl'), 'utf8').split('\n').filter((l) => l.includes('"person"')).map((l) => JSON.parse(l))
  expect(people.find((p) => p.id === '+14155550155')).toMatchObject({ name: 'Pat Plumber', nameSource: 'whatsapp-contacts' })
})

// Into the brain

const load = (source = whatsapp, more: Partial<ReadOptions> = {}) => {
  const added = importBatch(db, source.read({ ...options, ...more }))
  runRules(db)
  return added
}

test('running it again adds only what is new', () => {
  fixture.makeWhatsapp(home)
  expect(load()).toMatchObject({ people: 4, messages: 10 })
  expect(load()).toMatchObject({ people: 0, messages: 0 })
  const app = new DatabaseSync(fixture.whatsappPath(home))
  app.exec("INSERT INTO ZWAMESSAGE SELECT 99, ZCHATSESSION, NULL, 0, 0, ZMESSAGEDATE, 'New one', 'S99', NULL, NULL FROM ZWAMESSAGE WHERE Z_PK = 1")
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
  expect(seen).toContainEqual(['We are hiring a baker'])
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
  expect(all("SELECT f.value FROM facts f JOIN people p ON p.id = f.person_id WHERE p.source = 'whatsapp' AND f.kind = 'phone' ORDER BY 1")).toEqual([{ value: '+14155550100' }, { value: '+14155550101' }, { value: '+14155550104' }])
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

test('notes: your own open ones, which are read by nobody at first', () => {
  fixture.makeNotes(home)
  const batch = notes.read(options)
  expect(batch.notes).toEqual([{ source: 'apple-notes', id: 'N10', title: 'Plan 10', body: `Ask the bank\nabout ${'it '.repeat(80)}`.trim(), createdAt: '2025-05-01T10:00:00.000Z', private: false }])
  expect(batch.skipped).toEqual({ 'locked note': 1, 'deleted note': 2, 'note shared with other people': 2, 'note that is not on this Mac yet': 1 })
  expect(importBatch(db, batch)).toMatchObject({ notes: 1 })
  expect(all('SELECT scope, props FROM notes')).toEqual([{ scope: 'apple-notes', props: '{"imported_id":"N10"}' }])
  expect(all('SELECT * FROM ai_notes')).toEqual([])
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

test('notes: a tag #private in the app keeps a note private, and is followed when it changes there', () => {
  const tagged = (...tags: Parameters<typeof fixture.noteTag>[]) => {
    const tables = fixture.notesTables()
    tables.ZICCLOUDSYNCINGOBJECT.push(...tags.map((t) => fixture.noteTag(...t)))
    rmSync(fixture.notesPath(home), { force: true })
    fixture.makeNotes(home, tables)
    return notes.read(options)
  }
  const kept = () => all("SELECT props ->> '$.kept_private' AS kept, ai_private AS private FROM notes")
  // A file from before the reader looked at tags can't tell.
  const old = tagged()
  importBatch(db, { ...old, notes: old.notes!.map(({ private: _, ...n }) => n) })
  expect(kept()).toEqual([{ kept: 'unchecked', private: 1 }])
  importBatch(db, tagged([30, 10, '#ideas'], [31, 10, '#private', { ZMARKEDFORDELETION: 1 }]))
  expect(kept()).toEqual([{ kept: null, private: 0 }])
  importBatch(db, tagged([30, 10, '#Private']))
  expect(kept()).toEqual([{ kept: 'app', private: 1 }])
  // An old file again changes nothing.
  importBatch(db, { ...old, notes: old.notes!.map(({ private: _, ...n }) => n) })
  expect(kept()).toEqual([{ kept: 'app', private: 1 }])
  // One of which nobody knows the note: then none is known.
  expect(tagged([30, null as never, '#private']).notes![0]).not.toHaveProperty('private')
  expect(tagged([30, 12, '#private']).notes![0].private).toBe(false)
})

test('imported notes become documents only while their source is on', () => {
  fixture.makeNotes(home)
  load(notes)
  const documents = () => (buildDocuments(db), all('SELECT kind, scope, title FROM documents'))
  expect(documents()).toEqual([])
  switchOn(db, 'apple-notes')
  expect(documents()).toEqual([{ kind: 'note', scope: 'apple-notes', title: 'My note from Apple Notes: Plan 10' }])
  setProps(db, 'NOTE', 1, { tags: ['private'] })
  expect(documents()).toEqual([])
  // They are not your notes in My world.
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
  main(['contacts', 'whatsapp', 'imessage', 'apple-notes', '--groups', 'all', '--dry-run'], home, dir)
  main(['--list'], home, dir)
  expect(readdirSync(dir)).toEqual([])
  const text = printed.join('\n')
  expect(text).toContain('1 notes, 0 of them private')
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
    { source: 'apple-notes', file: 'apple-notes.jsonl', people: 0, messages: 0, notes: 1 }, { source: 'whatsapp', file: 'whatsapp.jsonl', people: 3, messages: 10, notes: 0 },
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
test('tells the accounts in Mail apart, and names each by its address', () => {
  const work = 'imap://WORK/INBOX'
  fixture.makeMail(home, [...mails(),
    { id: 7, urls: [work], bytes: mail({ To: 'me@studio.example', 'Delivered-To': 'me@studio.example', 'Message-ID': '<seven@x>' }, 'At work') },
    { id: 8, urls: ['imap://WORK/Sent'], bytes: mail({ From: 'Me <me@studio.example>', To: 'ada@orbit.example', 'Message-ID': '<eight@x>' }, 'From work') },
    { id: 9, urls: ['local://LOCAL/Old'], bytes: mail({ 'Message-ID': '<nine@x>' }, 'Kept here') },
  ])
  const batch = appleMail.read(options)
  expect(batch.accounts).toEqual([{ source: 'apple-mail', handle: ME }, { source: 'apple-mail', handle: 'me@studio.example' }, { source: 'apple-mail', handle: 'on my mac' }])
  expect(batch.messages.map((m) => [m.body.split('\n').at(-1), m.account])).toEqual([['Lunch?', ME], ['Yes', ME], ['At work', 'me@studio.example'], ['From work', 'me@studio.example'], ['Kept here', 'on my mac']])
  importBatch(db, batch)
  expect(db.prepare('SELECT count(DISTINCT account_id) AS n FROM messages').get()).toEqual({ n: 3 })
})
test('leaves out mail that is in the Google export already', () => {
  fixture.makeMail(home, mails())
  mkdirSync(dir)
  writeFileSync(join(dir, 'gmail-ids.txt'), `${mailId(new Mail(mail({ 'Message-ID': '<two@x>' })))}\n`)
  const batch = appleMail.read(options)
  expect(batch.messages).toHaveLength(1)
  expect(batch.skipped).toMatchObject({ 'already in your Gmail export': 1 })
})
test('knows who you are when all mail you sent is in the Google export', () => {
  fixture.makeMail(home, [...mails().slice(0, 2), { id: 7, urls: [ALL], bytes: mail({ 'Message-ID': '<seven@x>', 'List-Unsubscribe': undefined, Subject: 'Offer' }, 'Unsubscribe any time') }])
  mkdirSync(dir)
  writeFileSync(join(dir, 'gmail-ids.txt'), `${mailId(new Mail(mails()[0].bytes!))}\n`)
  // Without the list of your addresses, the mail you sent still says it.
  const batch = appleMail.read(options)
  expect(batch.skipped).toMatchObject({ 'already in your Gmail export': 1 })
  expect(batch.own).toContain(ME)
  // You wrote to Ada, so what looks automatic from her is not left out.
  expect(batch.messages.map((m) => m.personId)).toEqual(['ada@orbit.example', 'ada@orbit.example'])
  rmSync(join(home, 'Library/Mail'), { recursive: true })
  fixture.makeMail(home, mails().map((m) => ({ ...m, urls: [ALL] })))
  writeFileSync(join(dir, 'my-addresses.txt'), `${ME}\n`)
  expect(appleMail.read(options).messages.length).toBeGreaterThan(0)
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
