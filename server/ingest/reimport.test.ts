import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { switchOn } from '../ai/fixtures.ts'
import { openDb, type Db } from '../db.ts'
import { toJsonl } from '../device/cli.ts'
import { emptyDeviceBatch } from '../device/types.ts'
import { importBatch, isPartOf, runRules } from './pipeline.ts'
import { detectSource } from './sources/index.ts'
import type { Batch, NoteIn } from './sources/types.ts'

// Importing something again after it changed in the app, or after our own readers learned something.

let dir: string
let db: Db
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brain-'))
  db = switchOn(switchOn(openDb(':memory:')), 'gmail')
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true })
})
const all = (sql: string) => db.prepare(sql).all() as Record<string, any>[]
const load = (batch: Partial<Batch>) => importBatch(db, { people: [], messages: [], skipped: {}, ...batch })
/** As if a model had read everything there is. */
const paid = () => {
  runRules(db)
  db.exec("UPDATE messages SET extracted_at = '2026-01-01'")
}
const unread = () => all('SELECT count(*) AS n FROM messages WHERE extracted_at IS NULL')[0].n

describe('a mail that an older version cut too early', () => {
  const ada = { source: 'gmail', id: 'ada@orbit.example', name: 'Ada', email: 'ada@orbit.example' }
  const mail = (body: string, more = {}) => load({ accounts: [{ source: 'gmail', handle: 'me@home.example' }], people: [ada], messages: [{ source: 'gmail', id: 'm1', personId: ada.id, fromMe: false, body, sentAt: '2026-01-01T00:00:00.000Z', ...more }] })
  const body = () => all('SELECT body FROM messages')[0].body

  test('is made whole, and only then read again', () => {
    mail('Subject: Friday\n\nHi Bo,')
    paid()
    db.exec("INSERT INTO facts (person_id, message_id, kind, value, origin) SELECT person_id, id, 'need', 'old', 'm' FROM messages")
    const whole = "Subject: Friday\n\nHi Bo,\n\nThanks!\n\nI'll be there at 5."
    mail(whole, { repair: true })
    expect(body()).toBe(whole)
    expect(unread()).toBe(1)
    expect(all("SELECT 1 FROM facts WHERE kind = 'need'")).toHaveLength(0)
    paid()
    mail(whole, { repair: true })
    expect([body(), unread(), all('SELECT 1 FROM messages').length]).toEqual([whole, 0, 1])
  })
  test('gets back what was missing in the middle too', () => {
    mail('One\n\nThree')
    mail('One\n\nTwo\n\nThree', { repair: true })
    expect(body()).toBe('One\n\nTwo\n\nThree')
  })
  test.each([['another text', 'Something else'], ['more than the new one has', 'Hi Bo,\n\nSee you\n\nAda\nOrbit']])('stays if it has %s', (_, stored) => {
    mail(stored)
    paid()
    mail('Hi Bo,\n\nSee you', { repair: true })
    expect([body(), unread()]).toEqual([stored, 0])
  })
  test('stays without the mark, whatever is new in the text', () => {
    mail('Hi Bo,')
    paid()
    mail('Hi Bo,\n\nSee you')
    expect([body(), unread()]).toEqual(['Hi Bo,', 0])
  })
  test('knows a part from something else', () => {
    expect(isPartOf('a\nc', 'a\n\nb\nc')).toBe(true)
    expect(isPartOf('see https://a.test&id=5', 'see https://a.test?id=5\nbye')).toBe(true)
    for (const [stored, whole] of [['a', 'a'], ['c\na', 'a\nb\nc'], ['a\nb', 'a'], ['a', 'ab']]) expect(isPartOf(stored, whole)).toBe(false)
  })
})

test('a secret that is found only now is cut out without paying for the message again', () => {
  const message = { source: 'whatsapp', id: '1', personId: 'a', fromMe: false, body: 'the wifi: pw hunter2', sentAt: '2026-01-01T00:00:00.000Z', replace: true }
  load({ people: [{ source: 'whatsapp', id: 'a', name: 'Ada' }], messages: [message] })
  paid()
  db.exec("UPDATE messages SET body = 'the wifi: pw hunter2', clean_body = 'the wifi: pw hunter2'")
  load({ people: [{ source: 'whatsapp', id: 'a', name: 'Ada' }], messages: [message] })
  runRules(db)
  expect(all('SELECT body, clean_body FROM messages')).toEqual([{ body: 'the wifi: pw [secret]', clean_body: 'the wifi: pw [secret]' }])
  expect(unread()).toBe(0)
})

describe('LinkedIn', () => {
  type Line = { conversation?: string; title?: string; from?: [name: string, slug: string]; to?: string; urls: string[]; minute: number; text: string }
  const url = (slug: string) => `https://www.linkedin.com/in/${slug}`
  function linkedin(me: string, lines: Line[]) {
    writeFileSync(join(dir, 'Profile.csv'), `First Name,Last Name\n${me.replace(' ', ',')}\n`)
    writeFileSync(join(dir, 'messages.csv'), ['CONVERSATION ID,CONVERSATION TITLE,FROM,SENDER PROFILE URL,TO,RECIPIENT PROFILE URLS,DATE,SUBJECT,CONTENT,FOLDER', ...lines.map((l) =>
      [l.conversation ?? 'c1', l.title ?? '', l.from![0], url(l.from![1]), l.to ?? '', `"${l.urls.map(url).join(',')}"`, `2026-05-03 17:${10 + l.minute}:00 UTC`, '', l.text, 'INBOX'].join(','))].join('\n'))
    const batch = detectSource(dir).read(dir, {})
    importBatch(db, batch)
    return batch
  }
  const chat = (me: string, ada: string, more: Line[] = []): Line[] => [
    { from: [ada, 'ada'], to: me, urls: ['me'], minute: 1, text: 'We are hiring' }, { from: [me, 'me'], to: ada, urls: ['ada'], minute: 2, text: 'Cool' }, ...more,
  ]

  test('a new name, of them or of you, does not bring in every message again', () => {
    linkedin('Test User', chat('Test User', 'Ada Example'))
    paid()
    linkedin('Test User', chat('Test User', 'Ada Sample'))
    linkedin('Test Person', chat('Test Person', 'Ada Sample', [{ from: ['Ada Sample', 'ada'], to: 'Test Person', urls: ['me'], minute: 3, text: 'We are hiring' }]))
    expect(all('SELECT body FROM messages ORDER BY sent_at').map((m) => m.body)).toEqual(['We are hiring', 'Cool', 'We are hiring'])
    expect(unread()).toBe(1)
    expect(all("SELECT name FROM people WHERE source = 'linkedin'")).toEqual([{ name: 'Ada Sample' }])
  })
  test('messages from before you changed your name are still from you', () => {
    const batch = linkedin('Test Person', [...chat('Test Person', 'Ada Example'), { from: ['Test User', 'me'], to: 'Ada Example', urls: ['ada'], minute: 0, text: 'Hello' }])
    expect(batch.messages.map((m) => m.fromMe)).toEqual([false, true, true])
    expect(batch.people.map((p) => p.id)).toEqual(['ada'])
  })
  test('what others write to several people is from a group, also if it came in as a direct message before', () => {
    const group: Line = { conversation: 'c2', title: 'Founders', from: ['Bo Sample', 'bo'], to: 'Test User', urls: ['me', 'ada'], minute: 5, text: 'Hi all' }
    const batch = linkedin('Test User', chat('Test User', 'Ada Example', [group]))
    expect(batch.groups).toEqual([{ source: 'linkedin', id: 'c2', name: 'Founders', members: 3, people: ['bo'] }])
    expect(all('SELECT body FROM direct_messages ORDER BY sent_at').map((m) => m.body)).toEqual(['We are hiring', 'Cool'])
    db.exec('UPDATE messages SET group_id = NULL')
    paid()
    linkedin('Test User', chat('Test User', 'Ada Example', [group]))
    expect(all('SELECT body FROM direct_messages ORDER BY sent_at').map((m) => m.body)).toEqual(['We are hiring', 'Cool'])
    expect([all('SELECT 1 FROM messages').length, unread()]).toEqual([3, 0])
  })
})

describe('Telegram', () => {
  function telegram(name: string | null, messages: object[]) {
    const path = join(dir, 'result.json')
    writeFileSync(path, JSON.stringify({ chats: { list: [{ id: 7, type: 'personal_chat', name, messages: messages.map((m, i) => ({ id: i + 1, type: 'message', date: 'x', date_unixtime: String(1767225600 + i * 60), from_id: 'user7', text: 'Hi', ...m })) }] } }))
    importBatch(db, detectSource(path).read(path, {}), { account: '100' })
  }
  const name = () => all("SELECT name FROM people WHERE source = 'telegram'")[0].name
  test('somebody who deleted their account keeps their name', () => {
    telegram('Chen Real', [{}])
    telegram(null, [{}])
    expect(name()).toBe('Chen Real')
  })
  test('and a real name still replaces the missing one', () => {
    telegram(null, [{}])
    expect(name()).toBe('Deleted account')
    telegram('Chen Real', [{}])
    expect(name()).toBe('Chen Real')
  })
  test('an edited message is replaced, and only that one is read again', () => {
    telegram('Chen', [{ text: 'At 5' }, { text: 'Bye' }])
    paid()
    telegram('Chen', [{ text: 'At 6', edited_unixtime: '1767229200' }, { text: 'Bye' }])
    expect(all('SELECT body, extracted_at IS NULL AS unread FROM messages ORDER BY id')).toEqual([{ body: 'At 6', unread: 1 }, { body: 'Bye', unread: 0 }])
  })
})

describe('an address book', () => {
  const card = (id: string, name: string, phones: string[], emails: string[] = [], source = 'contacts') => ({ source, id, name, phones, emails, email: emails[0] })
  const facts = () => all("SELECT p.name, f.value FROM facts f JOIN people p ON p.id = person_id WHERE origin = 'rule' ORDER BY 1, 2").map((f) => `${f.name} ${f.value}`)
  const call = { source: 'calls', id: 'c1', kind: 'call' as const, startsAt: '2026-01-01T00:00:00.000Z', others: 1, people: [{ handle: '+14155550100', counts: true }] }

  test('a number that moved to another card belongs to that one only', () => {
    load({ people: [card('a', 'Ada', ['+14155550100', '+14155550101']), card('b', 'Bo', [])] })
    load({ people: [card('a', 'Ada', ['+14155550101']), card('b', 'Bo', ['+14155550100'])] })
    expect(facts()).toEqual(['Ada +14155550101', 'Bo +14155550100'])
    expect(load({ events: [call] })).toMatchObject({ events: 1, strangers: 0 })
    expect(all('SELECT name FROM event_people JOIN people ON id = person_id')).toEqual([{ name: 'Bo' }])
  })
  test('an address that is gone is also not their main one any more', () => {
    load({ people: [card('a', 'Ada', [], ['ada@old.example'])] })
    load({ people: [card('a', 'Ada', [], ['ada@new.example'])] })
    load({ people: [card('a', 'Ada', [], [])] })
    expect([facts(), all("SELECT email FROM people WHERE external_id = 'a'")]).toEqual([[], [{ email: null }]])
  })
  test('nothing goes that a card does not know about', () => {
    load({ people: [card('a', 'Ada', ['+14155550100'], [], 'whatsapp'), card('c', 'Cy', ['+14155550102'])] })
    db.exec("INSERT INTO messages (id, person_id, channel, body, sent_at) SELECT 1, id, 'contacts', 'x', '2026-01-01' FROM people WHERE external_id = 'c'; INSERT INTO facts (person_id, message_id, kind, value, origin) SELECT id, 1, 'phone', '+14155550109', 'rule' FROM people WHERE external_id = 'c'")
    // Another app that saw them under another number, a file that says nothing about numbers, and a number they wrote in a message.
    load({ people: [card('a', 'Ada', [], [], 'whatsapp'), { source: 'contacts', id: 'c', name: 'Cy' }] })
    load({ people: [card('c', 'Cy', ['+14155550102'])] })
    expect(facts()).toEqual(['Ada +14155550100', 'Cy +14155550102', 'Cy +14155550109'])
  })
  test('two of your accounts can know different numbers of one person', () => {
    const from = (account: string, phone: string) => load({ accounts: [{ source: 'google-contacts', handle: account }], people: [card('ada@orbit.example', 'Ada', [phone], ['ada@orbit.example'], 'google-contacts')] })
    from('me@home.example', '+14155550100')
    from('me@studio.example', '+14155550101')
    from('me@home.example', '+14155550100')
    expect(facts()).toHaveLength(3)
  })
})

describe('notes and tasks', () => {
  const note = (more: Partial<NoteIn> = {}): NoteIn => ({ source: 'notion', id: 'n1', title: 'Plan', body: 'Whole text', createdAt: '2026-01-01T00:00:00.000Z', editedAt: '2026-01-02T00:00:00.000Z', ...more })
  const stored = () => all('SELECT body, ai_private AS private FROM notes')[0]
  const newer = '2026-01-03T00:00:00.000Z'

  test.each([['it says so', { private: true }], ['its tags do', { body: '- **Tags:** private\n\nPart' }], ['its text does', { body: 'Part #private' }], ['its place does', { path: 'Home / #private' }]])('a page of which only a part came in becomes private if %s', (_, more) => {
    load({ notes: [note()] })
    load({ notes: [note({ partial: true, editedAt: newer, body: 'Part', ...more })] })
    expect(stored()).toEqual({ body: 'Whole text', private: 1 })
  })
  test('but a part never opens a page, and an old file changes nothing', () => {
    load({ notes: [note({ private: true })] })
    load({ notes: [note({ partial: true, editedAt: newer, body: 'Part', private: false })] })
    expect(stored().private).toBe(1)
    load({ notes: [note({ editedAt: newer, private: false })] })
    expect(stored().private).toBe(0)
    load({ notes: [note({ private: true, body: 'Old' })] })
    expect(stored()).toEqual({ body: 'Whole text', private: 0 })
  })

  test('a note that was locked or shared later is kept away from AI until it is open again', () => {
    const plan = note({ source: 'apple-notes', editedAt: undefined, private: false })
    load({ notes: [plan] })
    switchOn(db, 'apple-notes')
    expect(all('SELECT id FROM ai_notes')).toHaveLength(1)
    load({ closed: [{ source: 'apple-notes', id: 'n1' }, { source: 'apple-notes', id: 'never stored' }] })
    expect(all('SELECT id FROM ai_notes')).toHaveLength(0)
    expect(stored()).toEqual({ body: 'Whole text', private: 1 })
    load({ notes: [plan] })
    expect(all('SELECT id FROM ai_notes')).toHaveLength(1)
  })

  const task = (id: string, done = false): NoteIn => ({ source: 'reminders', id, kind: 'task', title: id, body: '', done, createdAt: '2026-01-01T00:00:00.000Z', private: false })
  const open = () => all('SELECT title FROM notes WHERE NOT done ORDER BY title').map((n) => n.title)
  test('a task that was finished in the app and opened again there is open here', () => {
    load({ notes: [task('a'), task('b')] })
    load({ notes: [task('b')], finished: [{ source: 'reminders', id: 'a' }] })
    expect(open()).toEqual(['b'])
    load({ notes: [task('a'), task('b')] })
    expect(open()).toEqual(['a', 'b'])
    load({ notes: [task('a', true)] })
    load({ notes: [task('a')] })
    expect(open()).toEqual(['a', 'b'])
  })
  test('one you finished here stays finished', () => {
    load({ notes: [task('a')] })
    db.exec('UPDATE notes SET done = 1')
    load({ notes: [task('a')] })
    load({ notes: [task('a', true)] })
    load({ notes: [task('a')] })
    expect(open()).toEqual([])
  })
  test('one that is gone from the app is over, but not if the app has nothing at all', () => {
    load({ notes: [task('a'), task('b'), note()] })
    load({ present: [{ source: 'reminders', ids: [] }] })
    expect(open()).toEqual(['Plan', 'a', 'b'])
    load({ present: [{ source: 'reminders', ids: ['b'] }] })
    expect(open()).toEqual(['Plan', 'b'])
  })
})

test('a file keeps everything a reader can say', () => {
  const batch = {
    ...emptyDeviceBatch(), finished: [{ source: 'reminders', id: 'a' }], closed: [{ source: 'reminders', id: 'b' }], present: [{ source: 'reminders', ids: ['a', 'b'] }],
    people: [{ source: 'x', id: 'p', name: 'Ada' }], messages: [{ source: 'x', id: '1', personId: 'p', fromMe: false, body: 'Hi', sentAt: '2026-01-01T00:00:00.000Z', repair: true }],
  }
  const path = join(dir, 'x.jsonl')
  writeFileSync(path, toJsonl(batch))
  expect(detectSource(path).read(path, {})).toMatchObject({ messages: batch.messages, finished: batch.finished, closed: batch.closed, present: batch.present })
  writeFileSync(path, '{"type":"present","source":"reminders","ids":"a"}')
  expect(() => detectSource(path).read(path, {})).toThrow('"ids" must be a list of strings')
})
