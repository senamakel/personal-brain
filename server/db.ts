import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { lockDb } from './db-lock.ts'

const DEFAULT_PATH = fileURLToPath(new URL('../data/brain.db', import.meta.url))
const MIGRATIONS = new URL('./migrations/', import.meta.url)

export type Db = DatabaseSync

/** Opens the database (creating it if needed) and applies any new migrations. */
export function openDb(path = process.env.BRAIN_DB ?? DEFAULT_PATH): Db {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true })
    lockDb(path)
  }
  const db = new DatabaseSync(path)
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')
  migrate(db)
  return db
}

/** Runs `fn` in a transaction. It must be synchronous. */
export function transaction<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

/** Applies migrations/NNN_*.sql in order; user_version records how many have run. */
function migrate(db: Db) {
  const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()
  const version = () => (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
  if (version() >= files.length) return
  transaction(db, () => {
    // Re-read inside the lock: the server and the CLI may start at the same time.
    for (let i = version(); i < files.length; i++) {
      db.exec(readFileSync(new URL(files[i], MIGRATIONS), 'utf8'))
      db.exec(`PRAGMA user_version = ${i + 1}`)
    }
  })
}
