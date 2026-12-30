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
