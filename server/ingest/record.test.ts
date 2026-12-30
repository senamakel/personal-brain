import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { openDb, type Db } from '../db.ts'
import { switchOn } from '../ai/fixtures.ts'
import { importFile } from './record.ts'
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

const person = (source: string, id: string) => ({ type: 'person', source, id, name: id })
const message = (source: string, id: string, personId: string) => ({ type: 'message', source, id, personId, body: 'hi', sentAt: '2026-01-01T00:00:00Z' })
function load(name: string, rows: object[] | string) {
  const path = join(dir, name)
  writeFileSync(path, typeof rows === 'string' ? rows : rows.map((r) => JSON.stringify(r)).join('\n'))
  return importFile(db, detectSource(path), path)
}
const recorded = () => db.prepare('SELECT source, file, people, messages, error, ended_at IS NOT NULL AS ended FROM imports ORDER BY id').all()
const row = (source: string | null, file: string, people = 0, messages = 0, error: string | null = null) => ({ source, file, people, messages, error, ended: 1 })
const stored = () => db.prepare('SELECT (SELECT count(*) FROM people) AS people, (SELECT count(*) FROM messages) AS messages').get()

test('records what each source in a file added, and importing it again adds nothing', () => {
  const rows = [person('whatsapp', 'a'), person('whatsapp', 'b'), person('signal', 'c'), message('whatsapp', '1', 'a'), message('signal', '1', 'c'), message('signal', '2', 'c')]
  load('chats.jsonl', rows)
  load('chats.jsonl', [...rows, message('signal', '3', 'c')])
  expect(recorded()).toEqual([
    row('whatsapp', 'chats.jsonl', 2, 1), row('signal', 'chats.jsonl', 1, 2),
    row('whatsapp', 'chats.jsonl'), row('signal', 'chats.jsonl', 0, 1),
  ])
})

test('an import that fails halfway stores nothing and is recorded as failed', () => {
  expect(() => load('chats.jsonl', [person('whatsapp', 'a'), message('whatsapp', '1', 'a'), message('whatsapp', '2', 'nobody')])).toThrow('unknown whatsapp person')
  expect(recorded()).toEqual([row('whatsapp', 'chats.jsonl', 0, 0, 'Message 2 refers to unknown whatsapp person nobody')])
  expect(stored()).toEqual({ people: 0, messages: 0 })
})

test('a file that cannot be read is recorded without its folder', () => {
  expect(() => load('chats.jsonl', '{"type":"person"}')).toThrow(dir)
  // The reader for LinkedIn knows the source before it reads anything.
  writeFileSync(join(dir, 'messages.csv'), 'not an export')
  expect(() => importFile(db, detectSource(dir), dir)).toThrow('LinkedIn export')
  const rows = recorded() as { source: string | null; file: string; error: string }[]
  expect(rows.map((r) => r.source)).toEqual([null, 'linkedin'])
  expect(rows[0].error).toBe('chats.jsonl:1: "source" must be a non-empty string')
  expect(JSON.stringify(rows)).not.toContain(tmpdir())
})

test('an import that never finishes is on record from the start', () => {
  const during = { name: 'telegram', detect: () => true, read: () => { throw Object.assign(new Error('x'), { seen: db.prepare('SELECT source, ended_at FROM imports').all() }) } }
  try {
    importFile(db, during, 'result.json')
  } catch (err) {
    expect((err as any).seen).toEqual([{ source: 'telegram', ended_at: null }])
  }
  expect.assertions(1)
})

test('notes count too, even from a reader whose source is not in the catalog', () => {
  // As an importer for notes would do it: in the same transaction as the rest of its data.
  db.exec("CREATE TEMP TRIGGER note AFTER INSERT ON main.messages BEGIN INSERT INTO notes (title, scope) VALUES ('x', 'journal'); END")
  load('a.jsonl', [person('whatsapp', 'a'), message('whatsapp', '1', 'a')])
  expect(db.prepare('SELECT source, people, messages, notes FROM imports ORDER BY id').all()).toEqual([
    { source: 'whatsapp', people: 1, messages: 1, notes: 0 }, { source: 'journal', people: 0, messages: 0, notes: 1 },
  ])
})

test('imports are added whether or not the migrations before them are there', () => {
  const path = join(dir, 'brain.db')
  const folder = new URL('../migrations/', import.meta.url)
  const old = new DatabaseSync(path)
  for (const file of readdirSync(folder).filter((f) => f < '006').sort()) old.exec(readFileSync(new URL(file, folder), 'utf8'))
  old.exec("PRAGMA user_version = 5; INSERT INTO people (name, source, external_id) VALUES ('Ada', 'telegram', 'a')")
  old.close()
  openDb(path).close()
  const upgraded = switchOn(openDb(path))
  expect(upgraded.prepare('SELECT name FROM migrations ORDER BY name').all().map((m) => m.name)).toEqual(readdirSync(folder).sort())
  expect(upgraded.prepare('SELECT (SELECT count(*) FROM imports) AS imports, (SELECT count(*) FROM people) AS people').get()).toEqual({ imports: 0, people: 1 })
  upgraded.close()
})
