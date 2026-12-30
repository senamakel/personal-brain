import type { Db } from '../db.ts'
import { byHandle } from './events.ts'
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
  // Where it is in the other app. Things you added to the properties stay.
  const place = db.prepare("UPDATE notes SET props = json_patch(props, ?1) WHERE id = ?2 AND json_patch(props, ?1) <> props")
  const stored = db.prepare("SELECT props ->> '$.edited' AS edited, props ->> '$.partial' AS partial FROM notes WHERE id = ?")
  const unlink = db.prepare('DELETE FROM note_people WHERE note_id = ?')
  const link = db.prepare('INSERT INTO note_people VALUES (?, ?) ON CONFLICT DO NOTHING')
  const people = notes.some((n) => n.mentions?.length) ? byHandle(db) : undefined
  let added = 0
  for (const n of notes) {
    // The agents read the world scope.
    if (n.source === 'world') throw new Error('Imported notes can\'t go into the "world" scope')
    const known = find.get(n.source, n.id) as { id: number } | undefined
    const done = Number(n.done ?? false)
    const more = { ...(n.editedAt && { edited: n.editedAt }), ...(n.url && { url: n.url }), ...(n.path && { path: n.path }), ...(n.partial && { partial: true }) }
    let id = known?.id
    if (known) {
      if (n.editedAt) {
        const old = stored.get(known.id) as { edited: string | null; partial: number | null }
        if ((old.edited && old.edited > n.editedAt) || (n.partial && !old.partial)) continue
        place.run(JSON.stringify({ path: null, partial: null, ...more }), known.id)
      }
      update.run(n.title, n.body, known.id, done)
      if (n.kind === 'task') setDue.run(n.due ?? null, known.id)
    } else {
      id = Number(add.run(n.source, n.kind ?? 'note', n.title, n.body, done, JSON.stringify({ tags: ['private'], imported_id: n.id, ...(n.due && { due: n.due }), ...more }), n.createdAt).lastInsertRowid)
      added++
    }
    if (n.editedAt || n.mentions) unlink.run(id!)
    for (const email of n.mentions ?? []) for (const person of people!.find(email)) link.run(id!, person)
  }
  return added
}

/** Marks tasks as done that were finished or deleted in their app. Those that were never stored stay out. */
export function finishTasks(db: Db, tasks: { source: string; id: string }[]) {
  const finish = db.prepare("UPDATE notes SET done = 1 WHERE scope = ? AND props ->> '$.imported_id' = ? AND kind = 'task' AND NOT done")
  for (const t of tasks) finish.run(t.source, t.id)
}
