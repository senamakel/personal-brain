import { hideNames } from '../ai/access.ts'
import type { Db } from '../db.ts'
import { cleaned, label } from './text.ts'

// Notes from other apps, as a model may see them: from the ai_ views, without contact details, and names of private people
// hidden before anything is cut, or half a name could stay. Your own notes in My world are read elsewhere.

export type NoteRow = { id: number; scope: string; kind: string; title: string; body: string; done: number; at: string; path: string | null; due: string | null }
/** For the ai_ views only. `at` is when it was last edited, or else made. */
export const AI_NOTES = `SELECT id, scope, kind, title, body, done, coalesce(props ->> '$.edited', created_at) AS at, props ->> '$.path' AS path, props ->> '$.due' AS due FROM ai_notes WHERE scope <> 'world'`

/** What to show of a note before its text. */
export const headOf = (n: NoteRow, hide: (text: string) => string) => ({
  note_id: n.id, title: hide(label(n.title)), app: n.scope, date: n.at.slice(0, 10), ...(n.path && { path: hide(label(n.path)) }), ...(n.due && { due: n.due }), ...(n.done && { done: true }),
})
export const textOf = (n: NoteRow, hide: (text: string) => string) => hide(cleaned(n.body))

/** The latest notes that mention somebody by their email address, with the start of each. */
export function notesAbout(db: Db, person: number, limit: number, chars: number) {
  const hide = hideNames(db)
  const rows = db.prepare(`${AI_NOTES} AND id IN (SELECT note_id FROM ai_note_people WHERE person_id = ?) ORDER BY at DESC, id DESC LIMIT ?`).all(person, limit) as NoteRow[]
  return rows.map((n) => {
    const text = textOf(n, hide)
    return { ...headOf(n, hide), text: text.length > chars ? `${text.slice(0, chars)}…` : text }
  })
}
