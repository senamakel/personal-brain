import type { Db } from '../db.ts'
import { isPrivate, isPrivateTag } from '../props.ts'
import type { Accounts } from './accounts.ts'
import { byHandle } from './events.ts'
import type { Batch, NoteIn } from './sources/types.ts'

/** They keep tags apart from the text, so a file that doesn't say whether a note is private was made before the reader looked. */
const TAGS_APART = ['apple-notes', 'reminders']
/** The property of a Notion page that holds its tags, as propertyList in notion/blocks.ts writes it. */
const TAG_PROPERTY = /^- \*\*(?:tags?|labels?):\*\* (.*)$/gim

/** What the app itself says: tagged #private there, not tagged, or nobody can tell. */
function privateInApp(n: NoteIn): 'app' | 'unchecked' | null {
  // Labels in Keep are in the path, also in a file from before the reader looked at them.
  if (n.private || (n.source === 'google-keep' && n.path?.split(/ \/ |, /).some(isPrivateTag)) || (n.source === 'notion' && [...n.body.matchAll(TAG_PROPERTY)].some(([, tags]) => tags.split(',').some(isPrivateTag)))) return 'app'
  return n.private === undefined && TAGS_APART.includes(n.source) ? 'unchecked' : null
}

/**
 * Stores notes from another app in a scope of their own, which has a switch like every source. Importing them again
 * updates the text and leaves your tags and properties alone, so a #private you added or took off here stays that way. Whether it is
 * private in the app is kept apart from your tags, in "kept_private", and follows the app.
 */
export function importNotes(db: Db, notes: NoteIn[], accounts: Accounts) {
  const find = db.prepare("SELECT id, account_id AS account FROM notes WHERE scope = ? AND props ->> '$.imported_id' = ?")
  const add = db.prepare('INSERT INTO notes (scope, kind, title, body, done, props, created_at, ai_private, account_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
  const move = db.prepare('UPDATE notes SET account_id = ? WHERE id = ?')
  // What you finished here stays finished. The app doesn't know about it. What was finished there is opened again when it is there.
  const update = db.prepare("UPDATE notes SET title = ?1, body = ?2, done = CASE WHEN ?4 THEN 1 WHEN props ->> '$.finished_in_app' THEN 0 ELSE done END WHERE id = ?3 AND (title <> ?1 OR body <> ?2 OR done < ?4 OR (NOT ?4 AND props ->> '$.finished_in_app'))")
  const setDue = db.prepare("UPDATE notes SET props = CASE WHEN ?1 IS NULL THEN json_remove(props, '$.due') ELSE json_set(props, '$.due', ?1) END WHERE id = ?2 AND props ->> '$.due' IS NOT ?1")
  const inApp = db.prepare("UPDATE notes SET props = CASE WHEN ?1 THEN json_set(props, '$.finished_in_app', json('true')) ELSE json_remove(props, '$.finished_in_app') END WHERE id = ?2 AND (props ->> '$.finished_in_app' IS NOT NULL) <> ?1 AND (NOT ?1 OR NOT done)")
  const keep = db.prepare("UPDATE notes SET props = CASE WHEN ?1 IS NULL THEN json_remove(props, '$.kept_private') ELSE json_set(props, '$.kept_private', ?1) END WHERE id = ?2 AND props ->> '$.kept_private' IS NOT ?1")
  // Where it is in the other app. Things you added to the properties stay.
  const place = db.prepare("UPDATE notes SET props = json_patch(props, ?1) WHERE id = ?2 AND json_patch(props, ?1) <> props")
  const stored = db.prepare("SELECT props ->> '$.edited' AS edited, props ->> '$.partial' AS partial FROM notes WHERE id = ?")
  const unlink = db.prepare('DELETE FROM note_people WHERE note_id = ?')
  const link = db.prepare('INSERT INTO note_people VALUES (?, ?) ON CONFLICT DO NOTHING')
  const people = notes.some((n) => n.mentions?.length) ? byHandle(db) : undefined
  let added = 0
  for (const n of notes) {
    // That one has no switch.
    if (n.source === 'world') throw new Error('Imported notes can\'t go into the "world" scope')
    const kept = privateInApp(n)
    const account = accounts.need(n)
    const externalId = accounts.idOf('notes', n, account, n.createdAt)
    const known = find.get(n.source, externalId) as { id: number; account: number | null } | undefined
    if (known && known.account !== account && (known.account === null || accounts.follows(n.source, known.account))) move.run(account, known.id)
    const done = Number(n.done ?? false)
    const more = { ...(n.editedAt && { edited: n.editedAt }), ...(n.url && { url: n.url }), ...(n.path && { path: n.path }), ...(n.partial && { partial: true }) }
    let id = known?.id
    if (known) {
      if (n.editedAt) {
        const old = stored.get(known.id) as { edited: string | null; partial: number | null }
        if ((old.edited && old.edited > n.editedAt) || (n.partial && !old.partial)) {
          // Its text is not taken over, but nothing is known better about whether a model may read it. Never the other way round.
          if (!(old.edited && old.edited > n.editedAt) && (kept === 'app' || isPrivate({ title: n.title, body: n.body, props: { path: n.path } }))) keep.run('app', known.id)
          continue
        }
        place.run(JSON.stringify({ path: null, partial: null, ...more }), known.id)
      }
      // An old file says nothing new.
      if (kept !== 'unchecked') keep.run(kept, known.id)
      if (done) inApp.run(1, known.id)
      update.run(n.title, n.body, known.id, done)
      if (!done) inApp.run(0, known.id)
      if (n.kind === 'task') setDue.run(n.due ?? null, known.id)
    } else {
      const props = { imported_id: externalId, ...(n.due && { due: n.due }), ...more, ...(kept && { kept_private: kept }), ...(done && { finished_in_app: true }) }
      id = Number(add.run(n.source, n.kind ?? 'note', n.title, n.body, done, JSON.stringify(props), n.createdAt, Number(isPrivate({ ...n, props })), account).lastInsertRowid)
      added++
    }
    if (n.editedAt || n.mentions) unlink.run(id!)
    for (const email of n.mentions ?? []) for (const person of people!.find(email)) link.run(id!, person)
  }
  return added
}

/** Marks tasks as done that were finished or deleted in their app. Those that were never stored stay out. */
export function finishTasks(db: Db, { finished = [], present = [] }: Pick<Batch, 'finished' | 'present'>, accounts: Accounts) {
  const done = "UPDATE notes SET done = 1, props = json_set(props, '$.finished_in_app', json('true')) WHERE scope = ?1 AND kind = 'task' AND NOT done"
  const finish = db.prepare(`${done} AND props ->> '$.imported_id' = ?2`)
  for (const t of finished) finish.run(t.source, accounts.idOf('notes', t, accounts.need(t)))
  const gone = db.prepare(`${done} AND account_id IS ?2 AND props ->> '$.imported_id' IS NOT NULL AND props ->> '$.imported_id' NOT IN (SELECT value FROM json_each(?3))`)
  for (const p of present) {
    const account = accounts.need(p)
    // An app without any tasks looks the same as one that could not be read.
    if (p.ids.length) gone.run(p.source, account, JSON.stringify(p.ids.map((id) => accounts.idOf('notes', { source: p.source, id }, account))))
  }
}

/** Keeps notes away from AI that were locked or shared after they came in. When they are open again, the next import says so. */
export function closeNotes(db: Db, notes: NonNullable<Batch['closed']>, accounts: Accounts) {
  const close = db.prepare("UPDATE notes SET props = json_set(props, '$.kept_private', 'app') WHERE scope = ? AND props ->> '$.imported_id' = ? AND props ->> '$.kept_private' IS NOT 'app'")
  for (const n of notes) close.run(n.source, accounts.idOf('notes', n, accounts.need(n)))
}
