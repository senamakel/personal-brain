import type { Db } from '../db.ts'
import type { NoteIn } from './sources/types.ts'

/**
 * Stores notes from another app in a scope of their own, private from the first moment. Importing them again
 * updates the text and leaves tags and properties alone, so a #private you took off stays off.
 */
export function importNotes(db: Db, notes: NoteIn[]) {
  const find = db.prepare("SELECT id FROM notes WHERE scope = ? AND props ->> '$.imported_id' = ?")
  const add = db.prepare("INSERT INTO notes (scope, kind, title, body, props, created_at) VALUES (?, 'note', ?, ?, ?, ?)")
  const update = db.prepare('UPDATE notes SET title = ?1, body = ?2 WHERE id = ?3 AND (title <> ?1 OR body <> ?2)')
  let added = 0
  for (const n of notes) {
    // The agents read the world scope.
    if (n.source === 'world') throw new Error('Imported notes can\'t go into the "world" scope')
    const known = find.get(n.source, n.id) as { id: number } | undefined
    if (known) update.run(n.title, n.body, known.id)
    else added += Number(add.run(n.source, n.title, n.body, JSON.stringify({ tags: ['private'], imported_id: n.id }), n.createdAt).changes)
  }
  return added
}
