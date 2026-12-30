import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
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
    expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 4 })
    expect(db.prepare('SELECT * FROM insight_people').all()).toEqual([{ insight_id: 1, person_id: 1 }])
    expect(db.prepare('SELECT * FROM insight_messages').all()).toEqual([{ insight_id: 1, message_id: 1 }])
    expect(db.prepare('SELECT count(*) AS n FROM jobs').get()).toEqual({ n: 0 })
    db.close()
  } finally {
    rmSync(dir, { recursive: true })
  }
})
