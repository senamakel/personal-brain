import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { isBusy, nodeWarning, openDb, transaction, whenFree } from './db.ts'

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

test('search by meaning can be added to a database that already has later migrations', () => {
  const dir = mkdtempSync(join(tmpdir(), 'brain-'))
  try {
    const path = join(dir, 'brain.db')
    const files = readdirSync(new URL('./migrations/', import.meta.url)).filter((f) => f !== '006_vectors.sql' && f < '009').sort() // the later ones build on it
    expect(files).toContain('008_imports.sql')
    const old = new DatabaseSync(path)
    for (const file of files) old.exec(readFileSync(new URL(`./migrations/${file}`, import.meta.url), 'utf8'))
    old.exec(`CREATE TABLE migrations (name TEXT PRIMARY KEY) WITHOUT ROWID; PRAGMA user_version = ${files.length};
      INSERT INTO people (id, name, source) VALUES (1, 'Ada', 't');
      INSERT INTO messages (person_id, channel, body, clean_body, sent_at, extracted_at) VALUES (1, 't', 'hello', 'hello', '2026-01-01', '2026-01-02');
      INSERT INTO imports (file) VALUES ('export.zip')`)
    for (const file of files) old.prepare('INSERT INTO migrations VALUES (?)').run(file)
    old.close()

    openDb(path).close()
    const db = openDb(path)
    expect(db.prepare('SELECT body, extracted_at, clean_version FROM messages').all()).toEqual([{ body: 'hello', extracted_at: '2026-01-02', clean_version: 0 }])
    expect(db.prepare('SELECT count(*) AS n FROM documents').get()).toEqual({ n: 0 })
    expect(db.prepare('SELECT file FROM imports').all()).toEqual([{ file: 'export.zip' }])
    expect(db.prepare("SELECT count(*) AS n FROM migrations WHERE name = '006_vectors.sql'").get()).toEqual({ n: 1 })
    db.close()
  } finally {
    rmSync(dir, { recursive: true })
  }
})

test('waits while something else writes, and gives up on everything else at once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brain-'))
  const path = join(dir, 'brain.db')
  const db = openDb(path)
  const other = new DatabaseSync(path)
  try {
    db.exec('PRAGMA busy_timeout = 1')
    const add = () => transaction(db, () => db.exec("INSERT INTO people (name) VALUES ('Ada')"))
    other.exec('BEGIN IMMEDIATE')
    let err: unknown
    try { add() } catch (e) { err = e }
    expect(isBusy(err)).toBe(true)
    await expect(whenFree(add, { tries: 2, pause: 1 })).rejects.toThrow('locked')
    setTimeout(() => other.exec('ROLLBACK'), 30)
    await whenFree(add, { tries: 200, pause: 5 })
    expect(db.prepare('SELECT count(*) AS n FROM people').get()).toEqual({ n: 1 })

    let tries = 0
    await expect(whenFree(() => { tries++; throw new Error('broken') })).rejects.toThrow('broken')
    expect(tries).toBe(1)
    for (const no of [null, undefined, new Error('x'), { errcode: 19 }]) expect(isBusy(no)).toBe(false)
  } finally {
    other.close()
    db.close()
    rmSync(dir, { recursive: true })
  }
})

test('a transaction that SQLite already rolled back still says what went wrong', () => {
  const db = openDb(':memory:')
  expect(() => transaction(db, () => { db.exec('ROLLBACK'); throw new Error('the disk is full') })).toThrow('the disk is full')
  db.close()
})

test('an old Node is named, the right one is not', () => {
  expect(nodeWarning('22.24.0')).toContain('needs Node 26, and this is 22.24.0')
  expect([nodeWarning('26.0.0'), nodeWarning('27.1.0')]).toEqual([null, null])
})
