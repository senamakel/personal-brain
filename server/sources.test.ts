// @vitest-environment node
import { createYoga } from 'graphql-yoga'
import { beforeEach, expect, test } from 'vitest'
import { openDb, type Db } from './db.ts'
import { switchOn } from './ai/fixtures.ts'
import { buildSchema } from './schema.ts'

let db: Db
beforeEach(() => void (db = switchOn(openDb(':memory:'))))

async function ask() {
  const query = `{
    sources { source label status command people received sent notes facts signals insights openInsights firstMessageAt lastMessageAt read lastImportAt
      imports { id source file startedAt endedAt people messages notes error } unrecorded { people firstAt lastAt } }
    strayImports { file source error }
  }`
  const res = await createYoga({ schema: buildSchema(db), logging: false }).fetch(`http://test/graphql?query=${encodeURIComponent(query)}`)
  const { data, errors } = (await res.json()) as any
  if (errors) throw new Error(errors[0].message)
  return data
}

test('each source has its own numbers, and what you added yourself is not a source', async () => {
  db.exec(`
    INSERT INTO people (id, name, source, external_id, created_at) VALUES
      (1, 'Me', 'manual', 'me', '2026-01-01 00:00:00'), (2, 'Friend', 'manual', NULL, '2026-01-01 00:00:00'),
      (3, 'Ada', 'telegram', 'a', '2026-01-02 00:00:00'), (4, 'Ben', 'telegram', 'b', '2026-01-05 00:00:00'),
      (5, 'Cat', 'linkedin', 'c', '2026-01-03 00:00:00'), (6, 'Dan', 'email', NULL, '2026-01-03 00:00:00');
    INSERT INTO messages (id, person_id, channel, from_me, body, extracted_at, sent_at) VALUES
      (1, 3, 'telegram', 0, 'x', '2026-01-06', '2024-03-01T10:00:00Z'), (2, 3, 'telegram', 1, 'x', '2026-01-06', '2025-01-01T10:00:00Z'),
      (3, 4, 'telegram', 0, 'x', NULL, '2025-06-01T10:00:00Z'), (4, 4, 'telegram', 0, 'x', NULL, 'yesterday'), (5, 4, 'telegram', 0, 'x', NULL, '12'),
      (6, 2, 'manual', 0, 'x', NULL, '2020-01-01T10:00:00Z');
    INSERT INTO facts (person_id, message_id, kind, value, origin) VALUES
      (3, 1, 'need', 'a', 'model'), (3, 1, 'email', 'b', 'rule'), (4, 3, 'plan', 'c', 'model'), (5, NULL, 'role', 'd', 'model'), (2, 6, 'need', 'e', 'model');
    INSERT INTO insights (id, person_id, title, body, props) VALUES
      (1, 3, 'match', '', '{}'), (2, 4, 'done', '', '{"status":"done"}'), (3, 2, 'mine', '', '{}'), (4, 3, 'reopened', '', '{"status":"open"}');
    INSERT INTO insight_people VALUES (1, 4);
    INSERT INTO notes (title) VALUES ('Raise a round');`)

  const { sources } = await ask()
  expect(sources.map((s: any) => [s.source, s.status])).toEqual([
    ['telegram', 'active'], ['linkedin', 'active'], ['email', 'active'], ['whatsapp', 'ready'], ['imessage', 'ready'], ['contacts', 'ready'], ['apple-mail', 'ready'], ['apple-notes', 'ready'], ['calendar', 'ready'], ['reminders', 'ready'], ['calls', 'ready'], ['notion', 'ready'], ['gmail', 'ready'], ['google-contacts', 'ready'], ['google-chat', 'ready'], ['google-keep', 'ready'], ['google-drive', 'ready'], ['slack', 'ready'], ['twitter', 'planned'],
  ])
  const [telegram, linkedin, email] = sources
  // The match has two people from here, and counts once. Broken dates count as messages, not as a period.
  expect(telegram).toEqual({
    source: 'telegram', label: 'Telegram', status: 'active', command: 'pnpm ingest path/to/result.json',
    people: 2, received: 4, sent: 1, notes: 0, facts: 3, signals: 2, insights: 3, openInsights: 2,
    firstMessageAt: '2024-03-01T10:00:00Z', lastMessageAt: '2025-06-01T10:00:00Z', read: 2,
    lastImportAt: null, imports: [], unrecorded: { people: 2, firstAt: '2026-01-02 00:00:00', lastAt: '2026-01-05 00:00:00' },
  })
  expect(linkedin).toMatchObject({ people: 1, received: 0, sent: 0, facts: 1, signals: 0, insights: 0, firstMessageAt: null, lastMessageAt: null, read: 0 })
  // Added through the API, so no import is missing from the records.
  expect(email).toMatchObject({ people: 1, lastImportAt: null, unrecorded: null })
})

test('recorded imports take over from what the data says', async () => {
  db.exec(`
    INSERT INTO people (name, source, external_id, created_at) VALUES
      ('Ada', 'telegram', 'a', '2026-01-01 00:00:00'), ('Ben', 'telegram', 'b', '2026-02-01 10:00:00'), ('Cat', 'telegram', 'c', '2026-03-01 10:00:05');
    INSERT INTO imports (id, source, file, started_at, ended_at, people, messages, error) VALUES
      (1, 'telegram', 'result.json', '2026-02-01 10:00:00', '2026-02-01 10:00:09', 1, 5, NULL),
      (2, 'telegram', 'result.json', '2026-03-01 10:00:00', '2026-03-01 10:00:09', 1, 0, NULL),
      (3, 'telegram', 'broken.json', '2026-04-01 10:00:00', '2026-04-01 10:00:01', 0, 0, 'broken'),
      (4, 'telegram', 'killed.json', '2026-05-01 10:00:00', NULL, 0, 0, NULL);`)
  const [telegram] = (await ask()).sources
  // Neither a failed import nor one that never finished makes a source fresher.
  expect(telegram.lastImportAt).toBe('2026-03-01 10:00:09')
  expect(telegram.imports.map((i: any) => i.file)).toEqual(['killed.json', 'broken.json', 'result.json', 'result.json'])
  expect(telegram.unrecorded).toEqual({ people: 1, firstAt: '2026-01-01 00:00:00', lastAt: '2026-01-01 00:00:00' })
})

test('failed imports without a source stay visible until the same file goes in', async () => {
  db.exec(`
    INSERT INTO people (name, source, external_id) VALUES ('Ada', 'whatsapp', 'a');
    INSERT INTO imports (source, file, ended_at, error) VALUES
      (NULL, 'chats.jsonl', '2026-01-01', 'bad line'), (NULL, 'other.jsonl', '2026-01-01', 'bad line'), ('linkedin', 'export', '2026-01-01', 'who are you'),
      ('whatsapp', 'chats.jsonl', '2026-01-02', NULL);`)
  expect((await ask()).strayImports).toEqual([
    { file: 'export', source: 'linkedin', error: 'who are you' },
    { file: 'other.jsonl', source: null, error: 'bad line' },
  ])
})

test('a source can have nothing but notes, or only people', async () => {
  db.exec(`
    INSERT INTO notes (title, scope) VALUES ('mine', 'world'), ('a', 'journal'), ('b', 'journal'), ('c', 'google');
    INSERT INTO people (name, source, external_id) VALUES ('Ada', 'contacts', 'a');
    INSERT INTO imports (source, file, ended_at, notes) VALUES ('journal', 'notes.db', '2026-01-02 00:00:00', 2);`)
  const { sources, strayImports } = await ask()
  expect(sources.map((s: any) => [s.label, s.status, s.people, s.notes])).toEqual([
    ['Contacts', 'active', 1, 0], ['Google', 'active', 0, 1], ['Journal', 'active', 0, 2],
    ['LinkedIn', 'ready', 0, 0], ['Telegram', 'ready', 0, 0], ['WhatsApp', 'ready', 0, 0], ['Messages', 'ready', 0, 0], ['Apple Mail', 'ready', 0, 0], ['Apple Notes', 'ready', 0, 0], ['Calendar', 'ready', 0, 0], ['Reminders', 'ready', 0, 0], ['Calls', 'ready', 0, 0], ['Notion', 'ready', 0, 0], ['Gmail', 'ready', 0, 0], ['Google Contacts', 'ready', 0, 0], ['Google Chat', 'ready', 0, 0], ['Google Keep', 'ready', 0, 0], ['Google Drive', 'ready', 0, 0], ['Slack', 'ready', 0, 0], ['Twitter / X', 'planned', 0, 0],
  ])
  expect(sources[2]).toMatchObject({ lastImportAt: '2026-01-02 00:00:00', imports: [{ notes: 2 }] })
  expect(strayImports).toEqual([])
})

test('a new brain has nothing but what it could import', async () => {
  const { sources, strayImports } = await ask()
  expect(sources.every((s: any) => s.status !== 'active' && s.people === 0 && s.imports.length === 0 && s.unrecorded === null)).toBe(true)
  expect(strayImports).toEqual([])
})
