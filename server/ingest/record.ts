import { basename, resolve } from 'node:path'
import type { Db } from '../db.ts'
import { SOURCES } from './catalog.ts'
import type { AccountOptions } from './accounts.ts'
import { importBatch, type Added } from './pipeline.ts'
import type { ReadOptions, Source } from './sources/types.ts'

const MAX_ERROR = 300
const NONE = { people: 0, messages: 0, notes: 0, events: 0 }

/** Reads a file and imports it, and records how that went. One file can hold several sources, and several accounts of one. */
export function importFile(db: Db, reader: Source, path: string, options: ReadOptions & AccountOptions = {}) {
  const file = basename(resolve(path))
  // A .jsonl file only says what it holds once it has been read.
  let sources: (string | null)[] = [Object.hasOwn(SOURCES, reader.name) ? reader.name : null]
  // Before the work starts, so that an import that gets killed leaves a trace.
  const { id, startedAt } = db
    .prepare('INSERT INTO imports (source, file) VALUES (?, ?) RETURNING id, started_at AS startedAt')
    .get(sources[0], file) as { id: number; startedAt: string }
  const finish = (rows: Added[], error: string | null = null) => {
    const save = db.prepare(`
      INSERT INTO imports (id, source, account_id, file, started_at, ended_at, people, messages, notes, events, error) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET source = excluded.source, account_id = excluded.account_id, ended_at = excluded.ended_at, people = excluded.people,
        messages = excluded.messages, notes = excluded.notes, events = excluded.events, error = excluded.error`)
    rows.forEach((r, i) => save.run(i === 0 ? id : null, r.source, r.account, file, startedAt, r.people, r.messages, r.notes, r.events, error))
  }

  let done
  try {
    const batch = reader.read(path, options)
    const found = new Set([...batch.people, ...batch.messages, ...(batch.groups ?? []), ...(batch.notes ?? []), ...(batch.events ?? [])].map((row) => row.source))
    if (found.size) sources = [...found]
    done = { added: importBatch(db, batch, options), skipped: batch.skipped }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    finish(sources.map((source) => ({ ...NONE, source: source!, account: null })), message.replaceAll(path, file).slice(0, MAX_ERROR))
    throw err
  }
  // In the order of the file, and then what a reader brought in besides.
  const order = (a: Added) => (sources.includes(a.source) ? sources.indexOf(a.source) : sources.length)
  const rows = done.added.byAccount.filter((a) => a.source !== 'manual').sort((a, b) => order(a) - order(b))
  finish(rows.length ? rows : sources.map((source) => ({ ...NONE, source: source!, account: null })))
  return done
}
