import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { lockDb, thisSide } from './db-lock.ts'

const DEFAULT_PATH = fileURLToPath(new URL('../data/brain.db', import.meta.url))
const MIGRATIONS = new URL('./migrations/', import.meta.url)

export type Db = DatabaseSync

/** Opens the database (creating it if needed) and applies any new migrations. */
export function openDb(path = process.env.BRAIN_DB ?? DEFAULT_PATH): Db {
  if (path !== ':memory:') {
    const warning = warned ? null : nodeWarning()
    if (warning) console.warn(warning)
    warned = true
    mkdirSync(dirname(path), { recursive: true })
    lockDb(path)
  }
  const db = new DatabaseSync(path)
  if (thisSide() === 'docker' && path !== ':memory:') useRollbackJournal(db)
  else db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;')
  // 64 MB. The default of 2 MB read most of the database again for every page of the dashboard.
  db.exec('PRAGMA foreign_keys = ON; PRAGMA cache_size = -65536;')
  migrate(db)
  return db
}

/**
 * WAL needs memory shared between processes, and files that Docker Desktop shares with macOS don't have it:
 * three processes in one container corrupted a test database within a second. The old rollback journal survived
 * the same test. It is slower, and a long import keeps the dashboard waiting, hence the long timeout.
 */
export function useRollbackJournal(db: Db) {
  // Exclusive first: only then does SQLite read what is left in WAL mode without that shared memory.
  db.exec('PRAGMA busy_timeout = 30000; PRAGMA locking_mode = EXCLUSIVE;')
  const { journal_mode: mode } = db.prepare('PRAGMA journal_mode = DELETE').get() as { journal_mode: string }
  if (mode !== 'delete') throw new Error(`The database is still in ${mode} mode, which is not safe in Docker. Stop everything else that uses it.`)
  // The lock is only given back by the next read.
  db.exec('PRAGMA locking_mode = NORMAL; SELECT count(*) FROM sqlite_schema;')
}

/** Runs `fn` in a transaction. It must be synchronous. */
export function transaction<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (err) {
    // SQLite may have rolled back by itself, for example on a full disk. Then this would hide what went wrong.
    if (db.isTransaction) db.exec('ROLLBACK')
    throw err
  }
}

/** Whether something else, such as a big import, was writing for longer than we wait. */
export const isBusy = (err: unknown) => [5, 6].includes(((err as { errcode?: number } | null)?.errcode ?? 0) & 0xff)

/** Runs `fn` again while the database is busy, for what must not be lost, such as an answer that was paid for. */
export async function whenFree<T>(fn: () => T, { tries = 12, pause = 1_000 } = {}): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return fn()
    } catch (err) {
      if (!isBusy(err) || i >= tries) throw err
      await new Promise((resolve) => setTimeout(resolve, pause))
    }
  }
}

const NEEDS_NODE = 26
let warned = false
/** An older Node starts, but the chat can't ask the database anything, which looks like a bug of the model. */
export function nodeWarning(version = process.versions.node) {
  return Number(version.split('.')[0]) >= NEEDS_NODE ? null : `Superbrain needs Node ${NEEDS_NODE}, and this is ${version}. Some of it won't work, such as the chat's questions to the database. With nvm: nvm install ${NEEDS_NODE}`
}

/**
 * Applies migrations/NNN_*.sql in order, each one once. They are remembered by name, because two branches
 * can add files at the same time, and 006 may only arrive after 007 has run.
 */
function migrate(db: Db) {
  const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()
  const missing = () => {
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'migrations'").get()) {
      const done = new Set(db.prepare('SELECT name FROM migrations').all().map((m) => m.name))
      return files.filter((f) => !done.has(f))
    }
    // Before that table, user_version counted how many had run.
    return files.slice((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version)
  }
  if (missing().length === 0) return
  transaction(db, () => {
    // Asked again inside the lock: the server and the CLI may start at the same time.
    const todo = missing()
    for (const file of todo) db.exec(readFileSync(new URL(file, MIGRATIONS), 'utf8'))
    db.exec('CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY) WITHOUT ROWID')
    const remember = db.prepare('INSERT OR IGNORE INTO migrations VALUES (?)')
    for (const file of files) remember.run(file)
    db.exec(`PRAGMA user_version = ${files.length}`)
  })
}
