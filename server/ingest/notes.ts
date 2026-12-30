import type { Db } from '../db.ts'
import type { NoteIn } from './sources/types.ts'

/**
 * Stores notes from another app in a scope of their own, private from the first moment. Importing them again
 * updates the text and leaves tags and properties alone, so a #private you took off stays off.
 */
export function importNotes(db: Db, notes: NoteIn[]) {
  const find = db.prepare("SELECT id FROM notes WHERE scope = ? AND props ->> '$.imported_id' = ?")
  const add = db.prepare('INSERT INTO notes (scope, kind, title, body, done, props, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
  // What you finished here stays finished. The app doesn't know about it.
  const update = db.prepare('UPDATE notes SET title = ?1, body = ?2, done = max(done, ?4) WHERE id = ?3 AND (title <> ?1 OR body <> ?2 OR done < ?4)')
  const setDue = db.prepare("UPDATE notes SET props = CASE WHEN ?1 IS NULL THEN json_remove(props, '$.due') ELSE json_set(props, '$.due', ?1) END WHERE id = ?2 AND props ->> '$.due' IS NOT ?1")
  let added = 0
  for (const n of notes) {
    // The agents read the world scope.
    if (n.source === 'world') throw new Error('Imported notes can\'t go into the "world" scope')
    const known = find.get(n.source, n.id) as { id: number } | undefined
    const done = Number(n.done ?? false)
    if (known) {
      update.run(n.title, n.body, known.id, done)
      if (n.kind === 'task') setDue.run(n.due ?? null, known.id)
    } else added += Number(add.run(n.source, n.kind ?? 'note', n.title, n.body, done, JSON.stringify({ tags: ['private'], imported_id: n.id, ...(n.due && { due: n.due }) }), n.createdAt).changes)
  }
  return added
}

/** Marks tasks as done that were finished or deleted in their app. Those that were never stored stay out. */
export function finishTasks(db: Db, tasks: { source: string; id: string }[]) {
  const finish = db.prepare("UPDATE notes SET done = 1 WHERE scope = ? AND props ->> '$.imported_id' = ? AND kind = 'task' AND NOT done")
  for (const t of tasks) finish.run(t.source, t.id)
}
