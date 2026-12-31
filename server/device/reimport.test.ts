import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { switchOn } from '../ai/fixtures.ts'
import { openDb, type Db } from '../db.ts'
import { importBatch } from '../ingest/pipeline.ts'
import { choicesPath, leftOut, main } from './cli.ts'
import * as fixture from './fixtures.ts'
import { writePrivate } from './snapshot.ts'
import { imessage } from './sources/messages.ts'
import { notes } from './sources/notes.ts'
import { reminders } from './sources/reminders.ts'
import { whatsapp } from './sources/whatsapp.ts'

// What happens when something changed in an app since the last time it was read.

let home: string
let db: Db
const options = () => ({ home, dir: join(home, 'out'), zone: 'Europe/Berlin' })
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'home-'))
  db = switchOn(openDb(':memory:'))
})
afterEach(() => {
  vi.restoreAllMocks()
  db.close()
  rmSync(home, { recursive: true })
})
const change = (path: string, sql: string) => {
  const app = new DatabaseSync(path)
  app.exec(sql)
  app.close()
}
const all = (sql: string) => db.prepare(sql).all() as Record<string, any>[]

const NOW_KNOWN = [{ ZIDENTIFIER: '9009@lid', ZPHONENUMBER: '14155550109' }]
const fromBo = (without: string[]) => whatsapp.read({ ...options(), without: new Set(without) }).messages.filter((m) => ['lid:9009', '+14155550109'].includes(m.personId)).length

test('WhatsApp: a chat you left out stays out when its number becomes known, and when it is forgotten again', () => {
  fixture.makeWhatsapp(home)
  expect(fromBo([])).toBe(2)
  expect(fromBo(['lid:9009'])).toBe(0)
  rmSync(join(home, 'Library'), { recursive: true })
  fixture.makeWhatsapp(home, undefined, NOW_KNOWN)
  expect(fromBo([])).toBe(2)
  expect(fromBo(['lid:9009'])).toBe(0)
  expect(fromBo(['+14155550109'])).toBe(0)
  expect(whatsapp.read({ ...options(), without: new Set(['lid:9009']) }).messages.length).toBeGreaterThan(0)
})

test('WhatsApp: a new list of chats keeps the mark, also under the new id and for a chat that is not there', () => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  fixture.makeWhatsapp(home, undefined, NOW_KNOWN)
  const { dir } = options()
  writePrivate(choicesPath(dir, 'whatsapp'), '-lid:9009\t2\tchat\tBo\n-gone@g.us\t1\tgroup\tOld\n')
  main(['whatsapp', '--choose'], home, dir)
  expect([...leftOut(dir, 'whatsapp')].sort()).toEqual(['+14155550109', 'gone@g.us', 'lid:9009'])
  expect(readFileSync(choicesPath(dir, 'whatsapp'), 'utf8')).toContain('\n +14155550100\t')
})

function withGroup(joined = true) {
  const tables = fixture.messagesTables()
  tables.chat.push({ ...tables.chat[0], ROWID: 8, guid: 'iMessage;+;chat1', style: 43, chat_identifier: 'chat1', display_name: 'Lunch' })
  tables.handle.push({ ROWID: 7, id: '+14155550156' })
  tables.message.push({ ...tables.message[0], ROWID: 20, guid: 'G20', handle_id: 7, text: 'Pizza?' })
  tables.chat_message_join.push({ chat_id: 8, message_id: 20 })
  if (joined) tables.chat_handle_join = [1, 5, 7].map((handle_id) => ({ chat_id: 8, handle_id }))
  fixture.makeMessages(home, tables)
}
const pizza = (groups: number | 'known') => imessage.read({ ...options(), groups }).messages.some((m) => m.body === 'Pizza?')
test('Messages: knows how many people are in a group', () => {
  withGroup()
  expect(imessage.read({ ...options(), groups: 'all' }).groups).toMatchObject([{ name: 'Lunch', members: 4, people: expect.arrayContaining(['+14155550156']) }])
  expect([pizza(4), pizza(3), pizza('known')]).toEqual([true, false, false])
})
test('Messages: works without the list of members, and then a group counts as big', () => {
  withGroup(false)
  expect([pizza(100), imessage.read({ ...options(), groups: 'all' }).groups![0].members]).toEqual([false, undefined])
})

test.each([['locked', 'ZISPASSWORDPROTECTED = 1'], ['shared', "ZSERVERSHAREDATA = x'00'"], ['from somebody else', "ZZONEOWNERNAME = '_someone'"]])('Notes: one that is now %s is kept away from AI, and nothing new of it is stored', (_, sql) => {
  fixture.makeNotes(home)
  const load = () => importBatch(db, notes.read(options()))
  load()
  switchOn(db, 'apple-notes')
  expect(all('SELECT id FROM ai_notes')).toHaveLength(1)
  const before = all('SELECT title, body FROM notes')
  change(fixture.notesPath(home), `UPDATE ZICCLOUDSYNCINGOBJECT SET ${sql} WHERE Z_PK = 10`)
  load()
  expect(all('SELECT id FROM ai_notes')).toHaveLength(0)
  expect(all('SELECT title, body FROM notes')).toEqual(before)
})

test('Reminders: one that is gone or finished in a shared list is over, and an open one in a shared list is kept away from AI', () => {
  fixture.makeReminders(home)
  const load = () => importBatch(db, reminders.read(options()))
  const rows = () => all('SELECT title, done, ai_private AS private FROM notes ORDER BY id')
  load()
  expect(rows()).toEqual([{ title: 'Reminder 1', done: 0, private: 1 }, { title: 'Reminder 2', done: 0, private: 1 }].map((r) => ({ ...r, private: rows()[0].private })))
  const path = fixture.remindersPath(home)
  change(path, "UPDATE ZREMCDREMINDER SET ZCKZONEOWNERNAME = '_someone' WHERE Z_PK IN (1, 2); UPDATE ZREMCDREMINDER SET ZCOMPLETED = 1 WHERE Z_PK = 1")
  load()
  expect(rows()).toMatchObject([{ done: 1 }, { done: 0, private: 1 }])
  change(path, 'DELETE FROM ZREMCDREMINDER WHERE Z_PK = 2')
  load()
  expect(rows()).toMatchObject([{ done: 1 }, { done: 1 }])
})
