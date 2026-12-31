import { GraphQLError } from 'graphql'
import { transaction, type Db } from './db.ts'
import { rebuild } from './documents/build.ts'
import { cleanProps, isPrivate, isPrivateTag, parseProps, setProps, tagsOf, type Props } from './props.ts'

// Notes and reminders from other apps. They stay in their own scope, with a switch like every source. On /graphql/ai
// `notes` has only what a model may see, see server/ai/access.ts.

export const noteTypes = /* GraphQL */ `
  extend type Note {
    "Whether you keep it from models: tagged private here or in its app, or with #private in its text. For whether they read it now, see aiReads."
    private: Boolean!
    "Why it is private: TAG is yours, from here. APP is a tag in the other app. UNCHECKED is a note imported before anyone looked for such a tag, until the next import. TEXT is #private in the note. Null if it isn't."
    privateBecause: PrivateBecause
    "Whether a model may read it now: not private, and its source is switched on"
    aiReads: Boolean!
    "The copy of it in My world, if there is one"
    copyId: ID
    "The start of its text, for a list"
    excerpt: String!
    "Whoever is mentioned in it, by exact email address"
    people: [Person!]!
  }
  enum PrivateBecause { TAG APP UNCHECKED TEXT }
  extend type Person {
    "Notes from other apps that mention them, latest first"
    mentionedIn(limit: Int = 20): [Note!]!
  }
  type NotesPage {
    "On all pages together"
    total: Int!
    "How many each app has, whatever the search"
    sources: [NameCount!]!
    notes: [Note!]!
  }
  extend type Query {
    "Notes and reminders from other apps. Open ones first, then the latest. private: true lists only those kept away from AI."
    importedNotes(search: String, scope: String, private: Boolean, offset: Int = 0, limit: Int = 50): NotesPage!
    note(id: ID!): Note
  }
  extend type Mutation {
    "Copies a note from another app to My world, where it stays private unless shared is true: then the agents read it."
    copyNote(id: ID!, shared: Boolean = false): Note!
    "Keeps a note from another app away from AI, or takes your tag off again. That also opens one that is UNCHECKED, but not one with #private in its app or text."
    setNotePrivate(id: ID!, on: Boolean!): Note!
  }
`

type Row = Record<string, any>
const NOTES = 'SELECT id, scope, kind, title, body, done, created_at AS createdAt, props FROM notes'
/** Written here, not imported. */
const LATEST = "coalesce(props ->> '$.edited', created_at) DESC, id DESC"
const OWN = "scope NOT IN ('world', 'manual')"

/**
 * Stores a note you wrote. If it is private, it is from its first moment on. Added first and tagged after, it would count as something taken
 * away from the models, which stops what they are doing and leaves earlier answers out of a chat.
 */
export function insertNote(db: Db, { scope = 'world', kind = 'note', title, body = '', done = false, props = {} }: { scope?: string; kind?: string; title: string; body?: string; done?: boolean; props?: Props }) {
  const clean = cleanProps(props)
  const { lastInsertRowid } = db
    .prepare('INSERT INTO notes (scope, kind, title, body, done, props, ai_private) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(scope, kind, title, body, Number(done), JSON.stringify(clean), Number(isPrivate({ title, body, props: clean })))
  return lastInsertRowid
}

export function noteResolvers(db: Db) {
  const byId = (id: unknown) => db.prepare(`${NOTES} WHERE id = ?`).get(id as string) as Row | undefined
  return {
    Query: {
      importedNotes: (_: unknown, { search, scope, private: kept, offset, limit }: Row) => {
        // In JavaScript, because SQLite only knows the lower case of A to Z.
        const words = (search ?? '').toLowerCase().split(/\s+/).filter(Boolean) as string[]
        const rows = db.prepare(`${NOTES} WHERE ${OWN} AND (?1 IS NULL OR scope = ?1) AND (?2 IS NULL OR ai_private = ?2) ORDER BY done, ${LATEST}`).all(scope ?? null, typeof kept === 'boolean' ? Number(kept) : null) as Row[]
        const found = words.length ? rows.filter((n) => { const text = `${n.title}\n${n.body}`.toLowerCase(); return words.every((w) => text.includes(w)) }) : rows
        const from = Math.max(offset ?? 0, 0)
        return {
          total: found.length,
          sources: db.prepare(`SELECT scope AS name, count(*) AS count FROM notes WHERE ${OWN} GROUP BY 1 ORDER BY 2 DESC, 1`).all(),
          notes: found.slice(from, from + Math.min(Math.max(limit ?? 50, 0), 200)),
        }
      },
      note: (_: unknown, { id }: Row) => byId(id),
    },
    Person: {
      mentionedIn: (p: Row, { limit }: Row) => db.prepare(`${NOTES} WHERE id IN (SELECT note_id FROM note_people WHERE person_id = ?) ORDER BY ${LATEST} LIMIT ?`).all(p.id, Math.min(Math.max(limit ?? 20, 0), 200)),
    },
    Note: {
      excerpt: (n: Row) => n.body.slice(0, 400),
      people: (n: Row) => db.prepare('SELECT * FROM people WHERE id IN (SELECT person_id FROM note_people WHERE note_id = ?) ORDER BY name COLLATE NOCASE, id').all(n.id),
      private: (n: Row) => isPrivate({ title: n.title, body: n.body, props: parseProps(n.props) }),
      privateBecause: (n: Row) => {
        const props = parseProps(n.props)
        if (!isPrivate({ title: n.title, body: n.body, props })) return null
        // What you can't undo here comes first.
        if (isPrivate({ title: n.title, body: n.body, props: { path: props.path } })) return 'TEXT'
        return props.kept_private === 'unchecked' ? 'UNCHECKED' : props.kept_private != null ? 'APP' : 'TAG'
      },
      aiReads: (n: Row) => db.prepare('SELECT 1 FROM ai_notes WHERE id = ?').get(n.id) !== undefined && !isPrivate({ title: n.title, body: n.body, props: parseProps(n.props) }),
      copyId: (n: Row) => {
        const { copy_id: id } = parseProps(n.props)
        return typeof id === 'number' && byId(id)?.scope === 'world' ? id : null
      },
    },
    Mutation: {
      setNotePrivate: (_: unknown, { id, on }: Row) =>
        transaction(db, () => {
          const note = byId(id)
          if (!note || note.scope === 'world') throw new GraphQLError(`No note from another app with id ${id}`)
          const props = parseProps(note.props)
          const tags = tagsOf(props).filter((t) => !isPrivateTag(t))
          setProps(db, 'NOTE', id, { tags: on ? [...tags, 'private'] : tags.length ? tags : null, ...(!on && props.kept_private === 'unchecked' && { kept_private: null }) })
          rebuild(db, 'NOTE', id)
          return byId(id)
        }),
      copyNote: (_: unknown, { id, shared }: Row) =>
        transaction(db, () => {
          const note = byId(id)
          if (!note) throw new GraphQLError(`No note with id ${id}`)
          if (note.scope === 'world') throw new GraphQLError('This note is already in My world')
          const { due } = parseProps(note.props)
          // The tag goes in with the text, so there is no moment without it.
          const props = { ...(shared !== true && { tags: ['private'] }), ...(typeof due === 'string' && { due }) }
          const copy = insertNote(db, { kind: note.kind, title: note.title, body: note.body, props })
          db.prepare("UPDATE notes SET props = json_set(props, '$.copy_id', ?) WHERE id = ?").run(copy, id)
          rebuild(db, 'NOTE', copy)
          return byId(copy)
        }),
    },
  }
}
