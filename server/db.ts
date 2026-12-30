import { mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const DEFAULT_PATH = fileURLToPath(new URL('../data/brain.db', import.meta.url))
const SCHEMA = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8')

export type Db = DatabaseSync

/** Opens the database (creating it if needed) and applies the schema. */
export function openDb(path = process.env.BRAIN_DB ?? DEFAULT_PATH): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
  db.exec(SCHEMA)
  return db
}
