import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { openDb } from './db.ts'

test('upgrades a database from before migrations existed, keeping its data', () => {
  const dir = mkdtempSync(join(tmpdir(), 'brain-'))
  try {
    const path = join(dir, 'brain.db')
    const old = new DatabaseSync(path)
    old.exec(readFileSync(new URL('./migrations/001_init.sql', import.meta.url), 'utf8'))
    old.exec("INSERT INTO people (name) VALUES ('Ada')")
    old.close()

    openDb(path).close()
    const db = openDb(path) // opening again must not re-run anything
    expect(db.prepare('SELECT name, external_id FROM people').all()).toEqual([{ name: 'Ada', external_id: null }])
    expect(db.prepare('SELECT count(*) AS n FROM facts').get()).toEqual({ n: 0 })
    db.close()
  } finally {
    rmSync(dir, { recursive: true })
  }
})

test('upgrading from version 3 keeps everything and adds empty props', () => {
  const dir = mkdtempSync(join(tmpdir(), 'brain-'))
  try {
    const path = join(dir, 'brain.db')
    const old = new DatabaseSync(path)
    for (const file of ['001_init.sql', '002_ingest.sql', '003_agents.sql'])
      old.exec(readFileSync(new URL(`./migrations/${file}`, import.meta.url), 'utf8'))
    old.exec(`PRAGMA user_version = 3;
      INSERT INTO people (name, source, external_id) VALUES ('Ada', 'telegram', 'a'), ('Ben', 'telegram', 'b');
      INSERT INTO messages (person_id, channel, body, sent_at) VALUES (1, 'telegram', 'hello', '2026-01-01');
      INSERT INTO facts (person_id, message_id, kind, value, origin) VALUES (1, 1, 'need', 'x', 'rule');
      INSERT INTO insights (person_id, message_id, title, body) VALUES (1, 1, 'a', '');
      INSERT INTO insight_people VALUES (1, 2);
      INSERT INTO jobs (kind, person_id, run_at) VALUES ('matchmaker', 1, 0)`)
    old.close()

    openDb(path).close()
    const db = openDb(path)
    expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: readdirSync(new URL('./migrations/', import.meta.url)).length })
    expect(db.prepare('SELECT name, props FROM people').all()).toEqual([{ name: 'Ada', props: '{}' }, { name: 'Ben', props: '{}' }])
    expect(db.prepare('SELECT title, props FROM insights').all()).toEqual([{ title: 'a', props: '{}' }])
    expect(db.prepare('SELECT count(*) AS n FROM insight_people').get()).toEqual({ n: 2 })
    expect(db.prepare("SELECT rowid FROM messages_fts WHERE messages_fts MATCH 'hello'").all()).toEqual([{ rowid: 1 }])
    for (const table of ['facts', 'jobs']) expect(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()).toEqual({ n: 1 })
    expect(db.prepare('SELECT count(*) AS n FROM notes').get()).toEqual({ n: 0 })
    expect(() => db.exec("UPDATE people SET props = '[]'")).toThrow('CHECK')
    db.close()
  } finally {
    rmSync(dir, { recursive: true })
  }
})

test('upgrading from version 2 links existing insights to their person and message', () => {
  const dir = mkdtempSync(join(tmpdir(), 'brain-'))
  try {
    const path = join(dir, 'brain.db')
    const old = new DatabaseSync(path)
    for (const file of ['001_init.sql', '002_ingest.sql'])
      old.exec(readFileSync(new URL(`./migrations/${file}`, import.meta.url), 'utf8'))
    old.exec(`PRAGMA user_version = 2;
      INSERT INTO people (name) VALUES ('Ada'), ('Ben');
      INSERT INTO messages (person_id, channel, body, sent_at) VALUES (1, 'email', 'hi', '2026-01-01');
      INSERT INTO insights (person_id, message_id, title, body) VALUES (1, 1, 'a', ''), (NULL, NULL, 'b', '')`)
    old.close()

    const db = openDb(path)
    expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: readdirSync(new URL('./migrations/', import.meta.url)).length })
    expect(db.prepare('SELECT * FROM insight_people').all()).toEqual([{ insight_id: 1, person_id: 1 }])
    expect(db.prepare('SELECT * FROM insight_messages').all()).toEqual([{ insight_id: 1, message_id: 1 }])
    expect(db.prepare('SELECT count(*) AS n FROM jobs').get()).toEqual({ n: 0 })
    db.close()
  } finally {
    rmSync(dir, { recursive: true })
  }
})

test('a migration that arrives after a later one has run is still applied, once', () => {
  const dir = mkdtempSync(join(tmpdir(), 'brain-'))
  try {
    const path = join(dir, 'brain.db')
    const early = openDb(path)
    // As if 005 had been merged only now.
    early.exec("DELETE FROM migrations WHERE name LIKE '005%'; ALTER TABLE jobs DROP COLUMN traced_tokens; ALTER TABLE jobs DROP COLUMN traced_cost;")
    early.close()
    openDb(path).close()
    const db = openDb(path)
    expect(db.prepare('SELECT count(traced_cost) AS n FROM jobs').get()).toEqual({ n: 0 })
    db.close()
  } finally {
    rmSync(dir, { recursive: true })
  }
})

test('imports are added whether or not the migrations before them are there', () => {
  const dir = mkdtempSync(join(tmpdir(), 'brain-'))
  try {
    const path = join(dir, 'brain.db')
    const folder = new URL('./migrations/', import.meta.url)
    const old = new DatabaseSync(path)
    for (const file of readdirSync(folder).filter((f) => f < '006').sort()) old.exec(readFileSync(new URL(file, folder), 'utf8'))
    old.exec("PRAGMA user_version = 5; INSERT INTO people (name, source, external_id) VALUES ('Ada', 'telegram', 'a')")
    old.close()
    openDb(path).close()
    const db = openDb(path)
    expect(db.prepare('SELECT name FROM migrations ORDER BY name').all().map((m) => m.name)).toEqual(readdirSync(folder).sort())
    expect(db.prepare('SELECT (SELECT count(*) FROM imports) AS imports, (SELECT count(*) FROM people) AS people').get()).toEqual({ imports: 0, people: 1 })
    db.close()
  } finally {
    rmSync(dir, { recursive: true })
  }
})
