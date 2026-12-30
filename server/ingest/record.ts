import { basename, resolve } from 'node:path'
import type { Db } from '../db.ts'
import { SOURCES } from './catalog.ts'
import { importBatch } from './pipeline.ts'
import type { ReadOptions, Source } from './sources/types.ts'

const MAX_ERROR = 300
const NONE = { people: 0, messages: 0, notes: 0, events: 0 }

/** Reads a file and imports it, and records how that went. One file can hold several sources. */
export function importFile(db: Db, reader: Source, path: string, options: ReadOptions = {}) {
  const file = basename(resolve(path))
  // A .jsonl file only says what it holds once it has been read.
  let sources: (string | null)[] = [Object.hasOwn(SOURCES, reader.name) ? reader.name : null]
  // Before the work starts, so that an import that gets killed leaves a trace.
  const { id, startedAt } = db
    .prepare('INSERT INTO imports (source, file) VALUES (?, ?) RETURNING id, started_at AS startedAt')
    .get(sources[0], file) as { id: number; startedAt: string }
  const finish = (countOf: (source: string | null) => typeof NONE | undefined, error: string | null = null) => {
    const save = db.prepare(`
      INSERT INTO imports (id, source, file, started_at, ended_at, people, messages, notes, events, error) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, ?, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET source = excluded.source, ended_at = excluded.ended_at, people = excluded.people,
        messages = excluded.messages, notes = excluded.notes, events = excluded.events, error = excluded.error`)
    sources.forEach((source, i) => {
      const { people, messages, notes, events } = countOf(source) ?? NONE
      save.run(i === 0 ? id : null, source, file, startedAt, people, messages, notes, events, error)
    })
  }

  let done
  try {
    const batch = reader.read(path, options)
    const found = new Set([...batch.people, ...batch.messages, ...(batch.groups ?? []), ...(batch.notes ?? []), ...(batch.events ?? [])].map((row) => row.source))
    if (found.size) sources = [...found]
    const added = importBatch(db, batch)
    // Adding you, the first time, is not a source. Neither is a source nothing came in from, unless it is in the file.
    for (const [source, { people, messages, notes, events }] of added.bySource) if (source !== 'manual' && people + messages + notes + events > 0) found.add(source)
    if (found.size) sources = [...found]
    done = { added, skipped: batch.skipped }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    finish(() => undefined, message.replaceAll(path, file).slice(0, MAX_ERROR))
    throw err
  }
  finish((source) => done.added.bySource.get(source!))
  return done
}
