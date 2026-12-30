// @vitest-environment node
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { graphql } from 'graphql'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { countJobs } from '../agents/queue.ts'
import { readPerson, readWorld } from '../agents/read.ts'
import { readNotes, readPerson as lookAt } from '../chat/look.ts'
import { runSql } from '../chat/sql.ts'
import { openDb, type Db } from '../db.ts'
import { buildDocuments } from '../documents/build.ts'
import { personMarkdown } from '../documents/person.ts'
import { importBatch, runRules } from '../ingest/pipeline.ts'
import { importFile } from '../ingest/record.ts'
import { detectSource } from '../ingest/sources/index.ts'
import { setProps } from '../props.ts'
import { buildSchema } from '../schema.ts'
import { main } from './cli.ts'
import * as fixture from './fixtures.ts'
import { addressBook, nameFromEmail } from './people.ts'
import { around } from './repeats.ts'
import { calendar } from './sources/calendar.ts'
import { calls } from './sources/calls.ts'
import { contacts, readContacts } from './sources/contacts.ts'
import { reminders } from './sources/reminders.ts'
import { switchOn } from '../ai/fixtures.ts'

// Vitest loads a second copy of graphql for our own files, and the schema has to be from the same one.
vi.mock('graphql', () => createRequire(import.meta.url)('graphql'))

const { ME } = fixture
const NOW = Date.parse('2026-06-15T12:00:00Z')
let home: string
let dir: string
let db: Db
let printed: string[]
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'brain-events-'))
  dir = join(home, 'device')
  // A real file, because the chat's SQL tool opens it a second time.
  db = openDb(join(home, 'brain.db'))
  printed = []
  vi.spyOn(console, 'log').mockImplementation((line) => void printed.push(String(line)))
  fixture.makeContacts(home)
})
afterEach(() => {
  vi.restoreAllMocks()
  db.close()
  rmSync(home, { recursive: true, force: true })
})
const options = (more = {}) => ({ home, dir, now: NOW, zone: 'Europe/Berlin', book: addressBook(readContacts({ home, dir }).contacts), ...more })
const read = (more = {}) => calendar.read(options(more))
const all = (sql: string) => db.prepare(sql).all() as any[]
const ask = async (query: string, variables?: Record<string, unknown>) => {
  const { data, errors } = await graphql({ schema: buildSchema(db), source: query, variableValues: variables })
  if (errors) throw errors[0]
  return data as any
}
const change = (path: string, sql: string) => { const app = new DatabaseSync(path); app.exec(sql); app.close() }

// Repeats

test('repeats: a weekly meeting stays at ten when the clocks change', () => {
  // Berlin goes to summer time on 29 March 2026.
  const start = Date.parse('2026-03-16T09:00:00Z')
  const { last, next } = around(start, 'Europe/Berlin', { unit: 'weekly', every: 1 }, [], Date.parse('2026-03-25T00:00:00Z'))!
  expect([new Date(last!).toISOString(), new Date(next!).toISOString()]).toEqual(['2026-03-23T09:00:00.000Z', '2026-03-30T08:00:00.000Z'])
})

test.each([
  ['every other week on two days', '2026-06-01', { unit: 'weekly', every: 2, specifier: 'D=0MO,0WE' }, '2026-06-15', '2026-06-17'],
  ['the last Friday of the month', '2026-01-30', { unit: 'monthly', every: 1, specifier: 'D=-1FR' }, '2026-05-29', '2026-06-26'],
  ['the 31st, which not every month has', '2026-01-31', { unit: 'monthly', every: 1 }, '2026-05-31', '2026-07-31'],
  ['the third Thursday of November', '2020-11-19', { unit: 'yearly', every: 1, specifier: 'D=+3TH;O=11' }, '2025-11-20', '2026-11-19'],
  ['weekdays', '2026-06-01', { unit: 'weekly', every: 1, specifier: 'D=0MO,0TU,0WE,0TH,0FR' }, '2026-06-15', '2026-06-16'],
  ['only three times', '2026-06-01', { unit: 'daily', every: 1, count: 3 }, '2026-06-03', undefined],
  ['until a day', '2026-06-01', { unit: 'daily', every: 2, until: Date.parse('2026-06-06') }, '2026-06-05', undefined],
] as const)('repeats: %s', (_, start, rule, last, next) => {
  const found = around(Date.parse(start), 'UTC', rule, [], NOW)!
  expect([found.last, found.next].map((t) => t && new Date(t).toISOString().slice(0, 10))).toEqual([last, next])
})

test('repeats: a date that was called off is passed over, and an unknown rule is no guess', () => {
  const daily = { unit: 'daily', every: 1 } as const
  const found = around(Date.parse('2026-06-01'), 'UTC', daily, ['2026-06-15', '2026-06-16'].map(Date.parse), NOW)!
  expect([found.last, found.next]).toEqual(['2026-06-14', '2026-06-17'].map(Date.parse))
  expect(around(0, 'UTC', { ...daily, specifier: 'S=1' }, [], NOW)).toBeUndefined()
})

// Calendar

test('calendar: what is left out, and why', () => {
  const at = '2026-05-04T08:00:00Z'
  const guests: [string][] = [['ada@home.example']]
  fixture.makeCalendar(home, {
    1: { at, guests },
    2: { at, guests, more: { status: 3 } },
    3: { at, guests: [['ada@home.example'], [ME, 2]] },
    4: { at },
    5: { at, guests: [['room@resource.calendar.google.com'], ['somewhere@work.example', 1, { type: 2 }], ['no-reply@app.example'], ['notes@fireflies.ai']] },
    6: { at, guests, calendar: 3 },
    7: { at, guests, calendar: 4 },
    8: { at, guests, more: { hidden: 1 } },
  })
  const batch = read()
  expect(batch.events!.map((e) => e.id)).toEqual(['U1'])
  expect(batch.skipped).toEqual({ cancelled: 1, 'you declined': 1, 'nobody else invited': 2, 'in a birthday, holiday or other subscribed calendar': 2, hidden: 1 })
})

test("calendar: somebody else's calendar only counts where you were invited too", () => {
  const at = '2026-05-04T08:00:00Z'
  // The app says "self" for the owner of the calendar here, not for you.
  const self = { more: { self_attendee_id: 1 } }
  const tables = fixture.calendarTables({
    1: { at, calendar: 2, guests: [['boss@work.example'], ['ada@home.example']], ...self },
    2: { at, calendar: 2, guests: [['boss@work.example'], ['ada@home.example']] },
    3: { at, guests: [['boss@work.example']], more: { unique_identifier: 'SAME' } },
    4: { at, calendar: 2, guests: [['boss@work.example']], more: { unique_identifier: 'SAME' } },
  })
  tables.Participant = tables.Participant.filter((p) => !(p.owner_id === 1 && p.email === ME))
  fixture.makeDb(fixture.calendarPath(home), tables)
  const batch = read()
  expect(batch.events!.map((e) => e.id).sort()).toEqual(['SAME', 'U2'])
  expect(batch.events!.find((e) => e.id === 'U2')!.people.map((p) => p.handle)).toEqual(['boss@work.example', 'ada@home.example'])
  expect(batch.skipped).toEqual({ "in somebody else's calendar, without you": 1, 'the same event in another calendar': 1 })
})

test('calendar: contact needs a yes from both, a time and a small group', () => {
  const at = '2026-05-04T08:00:00Z'
  const crowd = (n: number): [string][] => Array.from({ length: n }, (_, i) => [`p${i}@big.example`])
  fixture.makeCalendar(home, {
    1: { at, guests: [['ada@home.example'], ['cy@demo.example', 0], ['no@demo.example', 2]] },
    2: { at, guests: [['ada@home.example'], [ME, 0]] },
    3: { at: '2026-05-04T00:00:00Z', zone: '_float', guests: [['ada@home.example']], more: { all_day: 1 } },
    4: { at, guests: crowd(8) },
    5: { at, guests: crowd(21) },
    6: { at, organizer: ME, guests: [['ada@home.example', 3]] },
    7: { at, organizer: 'ada@home.example', guests: [] },
  })
  const { events } = read()
  expect(events!.map((e) => [e.id, e.others, e.people.length, e.people.filter((p) => p.counts).map((p) => p.handle)])).toEqual([
    ['U1', 3, 2, ['ada@home.example']], ['U2', 1, 1, []], ['U3', 1, 1, []], ['U4', 8, 8, []], ['U5', 21, 0, []], ['U6', 1, 1, []], ['U7', 1, 1, ['ada@home.example']],
  ])
  expect(events![5].fromMe).toBe(true)
})

test('calendar: days stay days, floating times are local, and nothing private leaves the file', () => {
  fixture.makeCalendar(home, {
    1: { title: 'Fair', at: '2026-05-04T00:00:00Z', end: '2026-05-04T23:59:59Z', zone: '_float', guests: [['ada@home.example']], more: { all_day: 1 } },
    2: { at: '2026-05-04T10:00:00Z', zone: '_float', guests: [['ada@home.example']] },
    3: { at: '2026-05-04T10:00:00Z', zone: 'America/New_York', guests: [['ada@home.example']], more: { privacy_level: 1 } },
  })
  const batch = read()
  expect(batch.events!.map((e) => [e.startsAt, e.allDay, e.private])).toEqual([['2026-05-04', true, false], ['2026-05-04T08:00:00.000Z', false, false], ['2026-05-04T10:00:00.000Z', false, true]])
  expect(batch.events![0].endsAt).toBe('2026-05-04')
  expect(JSON.stringify(batch)).not.toContain('SECRET')
})

test('calendar: a series is one event, and a moved date one of its own', () => {
  fixture.makeCalendar(home, {
    1: { title: 'Weekly', at: '2026-01-05T09:00:00Z', guests: [['ada@home.example']], repeat: { specifier: 'D=0MO' }, without: ['2026-06-08T08:00:00Z'] },
    2: { title: 'Weekly, later', at: '2026-06-16T08:00:00Z', guests: [['ada@home.example']], of: 1, instead: '2026-06-15T08:00:00Z', more: { unique_identifier: 'U1/RID=1' } },
  })
  const { events } = read()
  expect(events).toMatchObject([
    { id: 'U1', uid: 'U1', repeats: 'weekly', startsAt: '2026-01-05T09:00:00.000Z', lastAt: '2026-06-01T08:00:00.000Z', nextAt: '2026-06-22T08:00:00.000Z' },
    { id: 'U1/2026-06-15T08:00:00.000Z', uid: 'U1', startsAt: '2026-06-16T08:00:00.000Z' },
  ])
  // An old series that still goes on is not old.
  expect(read({ since: '2026-06-01' }).events).toHaveLength(2)
})

test('an update that changed the tables stops the import', () => {
  fixture.makeCalendar(home, { 1: { at: '2026-05-04T08:00:00Z', guests: [['ada@home.example']] } })
  fixture.makeCalls(home)
  fixture.makeReminders(home)
  change(fixture.calendarPath(home), 'ALTER TABLE Participant RENAME COLUMN status TO state')
  change(join(home, calls.paths[0]), 'ALTER TABLE ZCALLRECORD DROP COLUMN ZANSWERED')
  change(fixture.remindersPath(home), 'ALTER TABLE ZREMCDREMINDER RENAME TO ZREMCDTASK')
  expect(() => read()).toThrow("Calendar's table Participant has no column status")
  expect(() => calls.read(options())).toThrow("Calls's table ZCALLRECORD has no column ZANSWERED")
  expect(() => reminders.read(options())).toThrow('Reminders')
  expect(readdirSync(dir)).toEqual([])
})

test('a name can come from an address, but not from that of a team', () => {
  expect(['ada.example@x.example', 'jo_van-dam2@x.example', 'grace@x.example', 'info@x.example', 'sales.eu@x.example', 'x1y2z3@x.example', 'a.b@x.example'].map(nameFromEmail)).toEqual([
    'Ada Example', 'Jo Van Dam', 'Grace', undefined, undefined, undefined, undefined,
  ])
})

// Import

/** Ada is in the contacts with this address, "new.person" is nowhere, and was met twice. */
const twoMeetings = () =>
  fixture.makeCalendar(home, {
    1: { title: 'SECRETTITLE one', at: '2026-05-04T08:00:00Z', guests: [['Ada@Home.example'], ['new.person@orbit.example'], ['once@orbit.example']] },
    2: { title: 'SECRETTITLE two', at: '2026-05-11T08:00:00Z', guests: [['new.person@orbit.example'], ['cy@demo.example', 0]] },
  })

test('meetings link people of any source by their exact address, and importing twice changes nothing', () => {
  importBatch(db, contacts.read(options()))
  twoMeetings()
  const people = all('SELECT count(*) AS n FROM people')[0].n
  // "once" was only met once, and nobody knows a name.
  expect(importBatch(db, read())).toMatchObject({ people: 1, events: 2, linked: 2, nameless: 1 })
  const state = () => ({
    links: all('SELECT p.name, p.source, e.external_id AS event, counts FROM event_people JOIN people p ON p.id = person_id JOIN events e ON e.id = event_id ORDER BY event, name'),
    events: all('SELECT * FROM events ORDER BY id'), contacts: all('SELECT * FROM contacts ORDER BY person_id, event_id'), people: all('SELECT id, name, email FROM people ORDER BY id'),
  })
  const before = state()
  expect(before.links).toEqual([
    { name: 'Ada Example', source: 'contacts', event: 'U1', counts: 1 }, { name: 'New Person', source: 'calendar', event: 'U1', counts: 1 },
    { name: 'Cy Demo', source: 'contacts', event: 'U2', counts: 0 }, { name: 'New Person', source: 'calendar', event: 'U2', counts: 1 },
  ])
  expect(before.people).toHaveLength(people + 1)
  expect(importBatch(db, read())).toMatchObject({ people: 0, events: 0 })
  expect(state()).toEqual(before)
  expect(all('SELECT count(*) AS n FROM messages')).toEqual([{ n: 0 }])
})

test('one import is enough, whatever the order of the events and wherever the name is', () => {
  const event = (id: string, name: string | undefined, counts: boolean) => ({ source: 'calendar', id, kind: 'meeting' as const, startsAt: `2026-05-0${id}T08:00:00.000Z`, others: 1, people: [{ handle: 'new@orbit.example', name, counts }] })
  const batch = { people: [], messages: [], skipped: {}, events: [event('1', undefined, false), event('2', undefined, true), event('3', 'New Person', false)] }
  const links = () => all('SELECT * FROM event_people ORDER BY event_id')
  expect(importBatch(db, batch)).toMatchObject({ events: 3, nameless: 0 })
  expect(all("SELECT name FROM people WHERE source = 'calendar'")).toEqual([{ name: 'New Person' }])
  expect(links()).toHaveLength(3)
  const before = links()
  importBatch(db, batch)
  expect(links()).toEqual(before)
})

test('an address that two people share, or that was only found in a message, links nobody', () => {
  db.exec(`INSERT INTO people (id, name, source, external_id, email) VALUES (10, 'A', 't', 'a', 'ada@home.example'), (11, 'B', 't', 'b', 'ada@home.example'), (12, 'C', 't', 'c', NULL);
    INSERT INTO messages (id, person_id, channel, from_me, body, sent_at) VALUES (1, 12, 't', 0, 'x', '2026-01-01T00:00:00Z');
    INSERT INTO facts (person_id, message_id, kind, value, origin) VALUES (12, 1, 'email', 'once@orbit.example', 'rule')`)
  twoMeetings()
  importBatch(db, read())
  expect(all('SELECT person_id FROM event_people WHERE person_id IN (10, 11, 12)')).toEqual([])
  // Nor is there a third Ada now.
  expect(all("SELECT name FROM people WHERE source = 'calendar'")).toEqual([{ name: 'New Person' }])
})

test('a coming meeting that was called off goes, and a past one stays', () => {
  fixture.makeCalendar(home, {
    1: { at: '2026-05-04T08:00:00Z', guests: [['ada@home.example']] },
    2: { at: '2026-07-04T08:00:00Z', guests: [['ada@home.example']] },
    3: { at: '2026-05-04T09:00:00Z', guests: [['ada@home.example']], repeat: {} },
    4: { at: '2026-08-04T08:00:00Z', guests: [['ada@home.example']] },
  })
  importBatch(db, read())
  change(fixture.calendarPath(home), 'DELETE FROM CalendarItem WHERE ROWID IN (1, 2, 3)')
  importBatch(db, read())
  expect(all('SELECT external_id AS id, next_at IS NULL AS over FROM events ORDER BY id')).toEqual([{ id: 'U1', over: 1 }, { id: 'U3', over: 1 }, { id: 'U4', over: 1 }])
  expect(all('SELECT last_at FROM events WHERE repeats IS NOT NULL')).toEqual([{ last_at: '2026-06-15T09:00:00.000Z' }])
})

test('calls: only with people you know, and a missed one is no contact', () => {
  importBatch(db, contacts.read(options()))
  fixture.makeCalls(home)
  const batch = calls.read(options())
  expect(batch.skipped).toEqual({ 'hidden, short or unreadable number': 1, 'call with several people': 1 })
  expect(importBatch(db, batch)).toMatchObject({ people: 0, events: 4, strangers: 1 })
  expect(importBatch(db, batch)).toMatchObject({ events: 0, strangers: 1 })
  expect(all('SELECT events.external_id AS id, from_me, missed, name, (julianday(ends_at) - julianday(starts_at)) * 86400 AS seconds FROM events JOIN event_people ON event_id = events.id JOIN people p ON p.id = person_id ORDER BY 1').map((r) => ({ ...r, seconds: Math.round(r.seconds) }))).toEqual([
    { id: 'C1', from_me: 0, missed: 0, name: 'Ada Example', seconds: 125 }, { id: 'C2', from_me: 1, missed: 0, name: 'Cy Demo', seconds: 60 },
    { id: 'C3', from_me: 0, missed: 1, name: 'Ada Example', seconds: 0 }, { id: 'C4', from_me: 1, missed: 1, name: 'Cy Demo', seconds: 0 },
  ])
  expect(all('SELECT event_id FROM contacts')).toHaveLength(2)
  // The stranger's number is nowhere, also not in the history.
  expect(JSON.stringify(['events', 'people', 'facts', 'imports'].map((t) => all(`SELECT * FROM ${t}`)))).not.toContain('5550999')
})

test('reminders: open ones become tasks, and finishing one is noticed', () => {
  fixture.makeReminders(home)
  const load = (more = {}) => importBatch(db, reminders.read(options(more)))
  expect(load()).toMatchObject({ notes: 2 })
  const rows = () => all("SELECT scope, kind, title, body, done, props ->> '$.tags' AS tags, props ->> '$.due' AS due FROM notes ORDER BY id")
  const first = { scope: 'reminders', kind: 'task', title: 'Reminder 1', body: 'By the door', done: 0, tags: null, due: '2026-03-02' }
  const second = { ...first, title: 'Reminder 2', body: '', due: '2026-03-01' }
  expect(rows()).toEqual([first, second])
  // Finished here: the app doesn't know, and must not open it again.
  db.exec('UPDATE notes SET done = 1 WHERE id = 1')
  change(fixture.remindersPath(home), "UPDATE ZREMCDREMINDER SET ZCOMPLETED = 1 WHERE Z_PK = 2; UPDATE ZREMCDREMINDER SET ZDUEDATE = NULL, ZTITLE = 'Renamed' WHERE Z_PK = 1")
  expect(load()).toMatchObject({ notes: 0 })
  expect(rows()).toEqual([{ ...first, title: 'Renamed', done: 1, due: null }, { ...second, done: 1 }])
  expect(load({ completed: true })).toMatchObject({ notes: 1 })
  expect(reminders.read(options()).skipped).toEqual({ 'finished (see --completed)': 2, 'deleted reminder': 1, 'in a list shared with other people': 1, 'without a title': 1 })
})

test('reminders: a tag #private in the app keeps one private', () => {
  fixture.makeReminders(home, [[1, 'Private'], [2, 'privately']])
  importBatch(db, reminders.read(options()))
  const kept = () => all("SELECT title, props ->> '$.kept_private' AS kept, ai_private AS private FROM notes ORDER BY id")
  expect(kept()).toEqual([{ title: 'Reminder 1', kept: 'app', private: 1 }, { title: 'Reminder 2', kept: null, private: 0 }])
  // A version that stores them in another way: nobody can tell, so a new one waits, and a known one stays as it is.
  change(fixture.remindersPath(home), 'ALTER TABLE ZREMCDOBJECT RENAME COLUMN ZHASHTAGLABEL TO ZOTHER; DELETE FROM ZREMCDOBJECT')
  db.exec('DELETE FROM notes WHERE id = 2')
  importBatch(db, reminders.read(options()))
  expect(kept()).toEqual([{ title: 'Reminder 1', kept: 'app', private: 1 }, { title: 'Reminder 2', kept: 'unchecked', private: 1 }])
})

// What others get to see

test('models get meetings, titles and reminders of what is switched on, and no title of a private meeting', async () => {
  importBatch(db, contacts.read(options()))
  twoMeetings()
  fixture.makeCalls(home)
  fixture.makeNotes(home)
  fixture.makeReminders(home)
  for (const source of [calendar, calls, reminders]) importBatch(db, source.read(options()))
  runRules(db)
  const [{ id }] = all("SELECT id FROM people WHERE name = 'Ada Example'")
  const today = new Date('2026-06-15T12:00:00Z')
  // Everything new is off at first. Reading about her is not enough to read when you met.
  expect(readPerson(db, today, id)).toBeNull()
  switchOn(db, 'contacts')
  expect(readPerson(db, today, id)).not.toHaveProperty('meetings_and_calls')
  switchOn(db, 'calendar', 'calls', 'reminders', 'apple-notes')
  // Whatever its title says, a private one has only a date.
  db.exec("UPDATE events SET private = 1 WHERE title LIKE '%SECRET%'")
  buildDocuments(db)
  const agent = readPerson(db, today, id)
  expect(agent).toMatchObject({ meetings_and_calls: { meetings: 1, calls: 1, last_date: '2026-05-04', days_ago: 42 } })
  expect(readPerson(db, today, all("SELECT id FROM people WHERE name = 'Bo Sample'")[0].id)).not.toHaveProperty('meetings_and_calls')
  const chat = lookAt(db, today, id, {})
  expect(chat).toMatchObject({ meetings_and_calls: { meetings: 1, calls: 1, last: '2026-05-04' } })
  const markdown = personMarkdown(db, id, 100)!
  expect(markdown).toContain('Besides messages: 1 meeting, 1 call, last on 2026-05-04')
  const seen = JSON.stringify([agent, chat, markdown, readWorld(db), readNotes(db, true), all('SELECT * FROM documents'), await runSql(db, 'SELECT * FROM people')])
  expect(seen).not.toMatch(/SECRET/)
  expect(seen).toMatch(/Reminder \d[^]*By the door/)
  for (const table of ['events', 'event_people', 'contacts']) await expect(runSql(db, `SELECT * FROM ${table}`)).rejects.toThrow(table)
  // Meetings alone are no reason to ask a model anything.
  expect(countJobs(db)).toMatchObject({ queued: 0 })
})

test('last contact is the latest of messages, meetings and calls, and not what is still to come', async () => {
  db.exec(`INSERT INTO people (id, name, source, external_id) VALUES (10, 'Written', 't', '1'), (11, 'Met', 't', '2'), (12, 'Both', 't', '3'), (13, 'Invited', 't', '4'), (14, 'Heard', 't', '5');
    INSERT INTO messages (person_id, channel, from_me, body, sent_at) VALUES (10, 't', 1, 'x', '2026-03-01T00:00:00.000Z'), (12, 't', 1, 'x', '2026-01-01T00:00:00.000Z'), (14, 't', 0, 'x', '2026-02-15T00:00:00.000Z');
    INSERT INTO events (id, source, external_id, kind, title, starts_at, last_at, next_at, repeats, missed) VALUES
      (1, 'calendar', 'a', 'meeting', 'Lunch in Lisbon', '2026-02-01T00:00:00.000Z', NULL, NULL, NULL, 0), (2, 'calls', 'b', 'call', NULL, '2026-04-01T00:00:00.000Z', NULL, NULL, NULL, 0),
      (3, 'calendar', 'c', 'meeting', 'Far away', '2999-01-01T00:00:00.000Z', NULL, NULL, NULL, 0), (4, 'calendar', 'd', 'meeting', 'Weekly', '2020-01-01T00:00:00.000Z', '2026-01-15T00:00:00.000Z', '2998-01-01T00:00:00.000Z', 'weekly', 0),
      (5, 'calls', 'e', 'call', NULL, '2026-05-01T00:00:00.000Z', NULL, NULL, NULL, 1);
    INSERT INTO event_people VALUES (1, 11, 1), (2, 12, 1), (3, 13, 1), (3, 11, 1), (4, 11, 1), (5, 14, 1);`)
  const { people } = await ask('{ people: peoplePage(sort: RECENT, limit: 9) { people { name talkedTo lastMessageAt lastContactAt lastContactKind meetingCount callCount nextMeetingAt } } }')
  expect(people.people.filter((p: any) => p.name !== 'Me').map((p: any) => [p.name, p.lastContactAt?.slice(0, 10) ?? null, p.lastContactKind, p.meetingCount, p.callCount, p.nextMeetingAt?.slice(0, 4) ?? null, p.talkedTo])).toEqual([
    ['Both', '2026-04-01', 'call', 0, 1, null, true], ['Written', '2026-03-01', 'message', 0, 0, null, true], ['Heard', '2026-02-15', 'message', 0, 0, null, false],
    ['Met', '2026-02-01', 'meeting', 2, 0, '2998', false], ['Invited', null, null, 0, 0, '2999', false],
  ])
  const { graph } = await ask('{ graph { people { name lastContactAt meetingCount } } }')
  expect(graph.people.find((p: any) => p.name === 'Met')).toEqual({ name: 'Met', lastContactAt: '2026-02-01T00:00:00.000Z', meetingCount: 2 })
  const { coming, found, person } = await ask('{ coming: events(upcoming: true) { title } found: events(search: "lisbon LUNCH") { title people { name } } person(id: 11) { events { title upcoming } } }')
  expect(coming).toEqual([{ title: 'Weekly' }, { title: 'Far away' }])
  expect(found).toEqual([{ title: 'Lunch in Lisbon', people: [{ name: 'Met' }] }])
  expect(person.events).toEqual([{ title: 'Weekly', upcoming: true }, { title: 'Far away', upcoming: true }, { title: 'Lunch in Lisbon', upcoming: false }])
})

test('the notes page lists what came from other apps, and a copy is private unless you say so', async () => {
  fixture.makeNotes(home)
  fixture.makeReminders(home)
  const { notes } = await import('./sources/notes.ts')
  for (const source of [notes, reminders]) importBatch(db, source.read(options()))
  db.exec("INSERT INTO notes (kind, title) VALUES ('goal', 'Mine')")
  const list = async (args: string) => (await ask(`{ importedNotes(${args}) { total sources { name count } notes { id title private copyId } } }`)).importedNotes
  expect(await list('limit: 1')).toMatchObject({ total: 3, sources: [{ name: 'reminders', count: 2 }, { name: 'apple-notes', count: 1 }], notes: [{ copyId: null }] })
  expect((await list('search: "BANK ask"')).notes).toMatchObject([{ title: 'Plan 10' }])
  expect((await list('scope: "reminders", search: "door"')).total).toBe(1)

  const [{ id }] = (await list('search: "door"')).notes
  const copy = 'mutation ($id: ID!, $shared: Boolean) { copyNote(id: $id, shared: $shared) { id kind title private props } }'
  const { copyNote } = await ask(copy, { id })
  expect(copyNote).toMatchObject({ kind: 'task', title: 'Reminder 1', private: true, props: { tags: ['private'], due: '2026-03-02' } })
  expect(readWorld(db).map((n) => n.title)).toEqual(['Mine'])
  expect((await ask('query ($id: ID!) { note(id: $id) { copyId private } }', { id })).note).toEqual({ copyId: copyNote.id, private: false })
  await expect(ask(copy, { id: copyNote.id })).rejects.toThrow('already in My world')

  const [plan] = (await list('search: "bank"')).notes
  expect((await ask(copy, { id: plan.id, shared: true })).copyNote.private).toBe(false)
  expect(readWorld(db).map((n) => n.title)).toContain('Plan 10')
  // The original has not become readable by that: its source is off.
  expect((await ask('query ($id: ID!) { note(id: $id) { private aiReads } }', { id: plan.id })).note).toEqual({ private: false, aiReads: false })
  buildDocuments(db)
  expect(all("SELECT count(*) AS n FROM documents WHERE body LIKE '%door%'")).toEqual([{ n: 0 }])
})

// The command

test('a dry run prints no titles, names, numbers or addresses, and the export imports with history', () => {
  twoMeetings()
  fixture.makeCalls(home)
  fixture.makeReminders(home)
  main(['calendar', 'reminders', 'calls', '--dry-run'], home, dir)
  main(['--list'], home, dir)
  expect(readdirSync(dir)).toEqual([])
  expect(printed.join('\n')).toContain('2 meetings, 0 of them repeating')
  expect(printed.join('\n')).not.toMatch(/SECRET|Ada|Cy D|Person|415|@|Reminder \d|door/)

  main(['contacts', 'calendar', 'reminders', 'calls'], home, dir)
  for (const f of ['contacts', 'calendar', 'reminders', 'calls'].map((s) => join(dir, `${s}.jsonl`))) {
    expect(statSync(f).mode & 0o777).toBe(0o600)
    expect(readFileSync(f, 'utf8')).not.toMatch(/SECRETPLACE|SECRETLINK|SECRETTEXT/)
    importFile(db, detectSource(f), f)
    importFile(db, detectSource(f), f)
  }
  expect(all('SELECT source, people, messages, notes, events FROM imports ORDER BY id')).toEqual([
    { source: 'contacts', people: expect.any(Number), messages: 0, notes: 0, events: 0 }, { source: 'contacts', people: 0, messages: 0, notes: 0, events: 0 },
    { source: 'calendar', people: 1, messages: 0, notes: 0, events: 2 }, { source: 'calendar', people: 0, messages: 0, notes: 0, events: 0 },
    { source: 'reminders', people: 0, messages: 0, notes: 2, events: 0 }, { source: 'reminders', people: 0, messages: 0, notes: 0, events: 0 },
    { source: 'calls', people: 0, messages: 0, notes: 0, events: 4 }, { source: 'calls', people: 0, messages: 0, notes: 0, events: 0 },
  ])
  expect(existsSync(join(dir, 'calls.jsonl'))).toBe(true)
})
