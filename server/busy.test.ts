// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { isBusy, whenFree } from './busy.ts'
import { openDb, transaction, type Db } from './db.ts'

let dir: string
let db: Db
let other: Db
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brain-'))
  db = openDb(join(dir, 'brain.db'))
  other = openDb(join(dir, 'brain.db'))
  // Waiting inside SQLite would also stop the timers of these tests.
  db.exec('PRAGMA busy_timeout = 0')
})
afterEach(() => {
  db.close()
  other.close()
  rmSync(dir, { recursive: true })
})
const add = () => transaction(db, () => db.exec("INSERT INTO people (name) VALUES ('Ada')"))

test('waits for another writer, and does it exactly once', async () => {
  other.exec('BEGIN IMMEDIATE')
  expect(add).toThrow(/locked/)
  setTimeout(() => other.exec('COMMIT'), 400)
  await whenFree(add)
  expect(db.prepare('SELECT count(*) AS n FROM people').get()).toEqual({ n: 1 })
})

test('gives up in the end, and at once if it is something else', async () => {
  other.exec('BEGIN IMMEDIATE')
  await expect(whenFree(add, 300)).rejects.toThrow(/locked/)
  other.exec('ROLLBACK')
  let tries = 0
  await expect(whenFree(() => (tries++, db.exec('SELECT * FROM nothing')))).rejects.toThrow(/nothing/)
  expect(tries).toBe(1)
})

test('knows the kinds of busy from other errors', () => {
  for (const errcode of [5, 261, 517]) expect(isBusy(Object.assign(new Error(), { errcode }))).toBe(true)
  for (const err of [Object.assign(new Error(), { errcode: 19 }), new Error('database is locked'), null, undefined, 'x']) expect(isBusy(err)).toBe(false)
})
