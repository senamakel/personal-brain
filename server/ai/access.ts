import { DatabaseSync } from 'node:sqlite'
import type { Db } from '../db.ts'
import { openGroup } from '../groups.ts'
import { SOURCES } from '../ingest/catalog.ts'
import { isPrivate, isPrivateTag, parseProps, setProps, tagsOf } from '../props.ts'
import { KeptPrivate } from './model-fetch.ts'

// "May a model see this?" is answered by the ai_ views in migrations/012_ai_privacy.sql, 015_ai_groups.sql and 018_ai_notes.sql. Whatever reads for a model
// uses ai_people, ai_messages, ai_facts and so on instead of the tables, or a connection from forAi, which can't see anything else.
// Here is the rest: changing the rule, noticing a change halfway, and names in what other people wrote.

const NOT_ME = "NOT (p.source = 'manual' AND p.external_id IS 'me')"

/** Everybody's messages except of people and groups kept private, as if every source were switched on. Only for estimates. */
export const AS_IF_ON = `(SELECT m.* FROM messages m JOIN people p ON p.id = m.person_id WHERE NOT p.ai_private AND ${openGroup('m.group_id')})`

export const isSourceOn = (db: Db, source: string) => db.prepare('SELECT 1 FROM ai_sources WHERE source = ? AND allowed').get(source) !== undefined
export const maySeePerson = (db: Db, id: number | string) => db.prepare('SELECT 1 FROM main.ai_people WHERE id = ?').get(id) !== undefined

/** Switching off also deletes the source's documents, vectors and waiting jobs, see the trigger. */
export function setSource(db: Db, source: string, allowed: boolean) {
  db.prepare('INSERT INTO ai_sources VALUES (?, ?) ON CONFLICT (source) DO UPDATE SET allowed = excluded.allowed').run(source, Number(allowed))
}

type Same = { id: number; name: string; source: string }
/** Who else is probably one of these people, and isn't private yet: the same phone number, email address or full name. */
export function sameElsewhere(db: Db, ids: (number | string)[]): Same[] {
  return db
    .prepare(
      `WITH these AS (SELECT * FROM people WHERE id IN (SELECT value FROM json_each(?1))),
         -- Only from an address book or profile. A number in a message can be anybody's.
         contact AS (SELECT value FROM facts WHERE person_id IN (SELECT id FROM these) AND kind IN ('phone', 'email') AND message_id IS NULL
           UNION SELECT email FROM these WHERE email <> '')
       SELECT p.id, p.name, p.source FROM people p WHERE ${NOT_ME} AND NOT p.ai_private AND p.id NOT IN (SELECT id FROM these) AND (
         p.id IN (SELECT person_id FROM facts WHERE kind IN ('phone', 'email') AND message_id IS NULL AND value IN (SELECT value COLLATE NOCASE FROM contact))
         OR p.email COLLATE NOCASE IN (SELECT value FROM contact)
         OR lower(trim(p.name)) IN (SELECT lower(trim(name)) FROM these WHERE trim(name) LIKE '% %'))
       ORDER BY p.name, p.id`,
    )
    .all(JSON.stringify(ids)) as Same[]
}

/** The same, but only whom a model may see. For the agents, which look at a person as a whole. */
export const visibleElsewhere = (db: Db, ids: (number | string)[]) => sameElsewhere(db, ids).filter((p) => maySeePerson(db, p.id))

type Tagged = { person: number; tags: string[] }
const taggedPrivate = (db: Db, ids: (number | string)[]): Tagged[] =>
  (db.prepare("SELECT id, props FROM people WHERE id IN (SELECT value FROM json_each(?)) AND props LIKE '%private%' ORDER BY id").all(JSON.stringify(ids)) as { id: number; props: string }[])
    .map(({ id, props }) => ({ person: id, tags: tagsOf(parseProps(props)) }))
    .filter(({ tags }) => tags.some(isPrivateTag))

/**
 * Keeps people away from every model, or lets them back in. Call it in a transaction. The triggers do the deleting.
 * Returns who changed, and the earlier tags of those who lost a #private: together that is what undoPrivacy needs.
 */
export function changePrivacy(db: Db, ids: (number | string)[], on: boolean) {
  const changed = db
    .prepare(`UPDATE people AS p SET ai_private = ?1 WHERE ai_private <> ?1 AND ${NOT_ME} AND id IN (SELECT value FROM json_each(?2)) RETURNING id`)
    .all(Number(on), JSON.stringify(ids))
    .map((p) => Number(p.id))
  // The tag says the same, so it can't stay on somebody the models may read.
  const tags = on ? [] : taggedPrivate(db, ids)
  for (const { person, tags: all } of tags) setProps(db, 'PERSON', person, { tags: all.filter((t) => !isPrivateTag(t)) })
  return { people: [...new Set([...changed, ...tags.map((t) => t.person)])], tags }
}
/** The same, if only the number of people matters. */
export const setPrivate = (db: Db, ids: (number | string)[], on: boolean) => changePrivacy(db, ids, on).people.length

/**
 * Takes a change of these people back: `on` is what they were before it, and `before` the tags it took off. What the user
 * did since then stays, so somebody tagged #private in between is not opened.
 */
export function undoPrivacy(db: Db, ids: (number | string)[], on: boolean, before: { person: number | string; tags: string[] }[]) {
  if (!on) {
    const since = new Set(taggedPrivate(db, ids).map((t) => t.person))
    return changePrivacy(db, ids.filter((id) => !since.has(Number(id))), false)
  }
  const result = changePrivacy(db, ids, true)
  const people = new Set(ids.map(Number))
  for (const { person, tags } of before.filter((t) => people.has(Number(t.person)))) {
    const row = db.prepare('SELECT props FROM people WHERE id = ?').get(person) as { props: string } | undefined
    if (!row) continue
    const now = tagsOf(parseProps(row.props))
    const same = JSON.stringify(now) === JSON.stringify(tags.filter((t) => !isPrivateTag(t)))
    setProps(db, 'PERSON', person, { tags: same ? tags : [...now, ...tags.filter(isPrivateTag)] })
  }
  return result
}

/** Somebody new who is probably a person you keep private is private too: from another source, or with a new id from the same one. */
export function inheritPrivate(db: Db, after: number) {
  const known = (db.prepare('SELECT id FROM people WHERE ai_private').all() as { id: number }[]).map((p) => p.id)
  if (known.length === 0) return
  const sameName = db
    .prepare('SELECT p.id FROM people p JOIN people k ON k.ai_private AND k.source = p.source AND k.name = p.name WHERE p.id > ? AND NOT p.ai_private')
    .all(after) as { id: number }[]
  setPrivate(db, [...sameElsewhere(db, known), ...sameName].map((p) => p.id).filter((id) => id > after), true)
}

/** When something was last taken away from the models. `n` goes up each time. */
export const restrictions = (db: Db) => db.prepare('SELECT n, at FROM ai_restrictions').get() as { n: number; at: number }
/** A check for checkedBy: throws if anything was taken away since this was made. Make it before reading anything. */
export function unchanged(db: Db) {
  const { n } = restrictions(db)
  return () => {
    if (restrictions(db).n !== n) throw new KeptPrivate()
  }
}

/** Shown instead of a name. The chat is told what it means. */
export const PRIVATE_NAME = '[private]'
const cache = new WeakMap<Db, { key: string; hide: (text: string) => string }>()
const escape = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')

/**
 * Hides the names of private people in what others wrote, in your notes and in your questions. Full names in any
 * spelling of capitals, a name of one word only as it is written, or "Will" would hide every "will". A name that is also
 * part of the name of someone the models may see stays: nobody could tell who is meant.
 */
export function hideNames(db: Db): (text: string) => string {
  // "main", because on a connection from forAi the plain table has no private people.
  const names = (db.prepare('SELECT DISTINCT name FROM main.people WHERE ai_private ORDER BY name').all() as { name: string }[]).map((p) => p.name)
  if (names.length === 0) return (text) => text
  const { n, last } = db.prepare('SELECT count(*) AS n, max(id) AS last FROM main.ai_people').get() as { n: number; last: number }
  const key = JSON.stringify([n, last, names])
  const known = cache.get(db)
  if (known?.key === key) return known.hide

  const others = (db.prepare('SELECT DISTINCT name FROM main.ai_people').all() as { name: string }[]).map((p) => p.name).join('\n')
  const pattern = (sources: string[], flags: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${sources.join('|')})(?![\\p{L}\\p{N}])`, flags)
  const [full, single]: [string[], string[]] = [[], []]
  // Longest first, so that "Ann Lee Smith" doesn't leave a "Smith" behind.
  for (const name of names.sort((a, b) => b.length - a.length)) {
    const words = name.match(/[\p{L}\p{M}\p{N}'’.-]*[\p{L}\p{N}][\p{M}]*/gu) ?? []
    if (words.length === 0 || (words.length === 1 && words[0].length < 3)) continue
    const source = words.map(escape).join('[\\s_,.-]+')
    if (!pattern([source], words.length > 1 ? 'iu' : 'u').test(others)) (words.length > 1 ? full : single).push(source)
  }
  const patterns = [...(full.length ? [pattern(full, 'giu')] : []), ...(single.length ? [pattern(single, 'gu')] : [])]
  const hide = (text: string) => patterns.reduce((t, p) => t.replace(p, PRIVATE_NAME), text)
  cache.set(db, { key, hide })
  return hide
}

/** Applies a change to every text in a value, whatever its shape. */
export function deep<T>(value: T, change: (text: string) => string): T {
  if (typeof value === 'string') return change(value) as T
  if (Array.isArray(value)) return value.map((v) => deep(v, change)) as T
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [change(k), deep(v, change)])) as T
}

const SHADOWED = ['people', 'messages', 'facts', 'insights', 'insight_people', 'insight_messages', 'connections', 'jobs', 'documents', 'direct_messages', 'groups', 'group_members', 'events', 'event_people', 'contacts', 'note_people', 'accounts', 'person_accounts', 'model_calls', 'usage_before']
const connections = new WeakMap<Db, Db>()

/**
 * A second connection, for code that also serves the dashboard and so asks for "people" and "messages": here these names
 * stand for what a model may see. It can't write. "main.people" still means the real table, for counting what is left out.
 */
export function forAi(db: Db): Db {
  const known = connections.get(db)
  if (known) return known
  const path = db.location()
  if (!path) throw new Error('This only works with a database file')
  const ai = new DatabaseSync(path, { readOnly: true })
  ai.exec('PRAGMA busy_timeout = 30000')
  for (const table of SHADOWED) {
    // Without name_source there is no phone number in place of a missing name, see displayName in groups.ts.
    const columns = ai.prepare('SELECT name FROM pragma_table_info(?)').all(`ai_${table}`).map(({ name }) => (table === 'people' && name === 'name_source' ? 'NULL AS name_source' : `"${name}"`))
    ai.exec(`CREATE TEMP VIEW ${table} AS SELECT ${columns.join(', ')} FROM main.ai_${table}`)
  }
  // The view already leaves private ones out. For your own notes the tag is also read here, where every script has its letters.
  ai.function('is_private_note', (title, body, props) => Number(isPrivate({ title: String(title), body: String(body), props: parseProps(String(props)) })))
  ai.exec("CREATE TEMP VIEW notes AS SELECT * FROM main.ai_notes WHERE scope <> 'world' OR NOT is_private_note(title, body, props)")
  // Earlier conversations can be about anyone, and who has a key is nobody else's business.
  for (const table of ['chats', 'chat_messages', 'chat_changes', 'mcp_keys', 'mcp_status', 'mcp_switch']) ai.exec(`CREATE TEMP VIEW ${table} AS SELECT * FROM main.${table} WHERE false`)
  connections.set(db, ai)
  return ai
}

export type Withheld = {
  source: string; off: boolean; people: number; messages: number; privatePeople: number
  /** Theirs, and those of others in groups tagged #private */
  privateMessages: number
  /** Meetings and calls */
  events: number
  /** From a notes app, all of them */
  notes: number
  /** Those of them that are private, on or off */
  privateNotes: number
  /** Those of the private ones of which nobody knows yet whether you wanted that, see 018_ai_notes.sql */
  uncheckedNotes: number
}
// "main", because on a connection from forAi the plain table has no private groups.
const IN_OPEN_GROUP = openGroup('group_id').replace('FROM groups', 'FROM main.groups')
/** Per source, what no model gets to see. Counts only, never a name. */
export const withheld = (db: Db): Withheld[] =>
  (
    db
      .prepare(
        `WITH e AS (SELECT source, count(*) AS n FROM main.events GROUP BY 1), i AS (SELECT scope AS source, count(*) AS n, sum(ai_private) AS private, sum(ai_private AND props ->> '$.kept_private' = 'unchecked') AS unchecked FROM main.notes WHERE scope NOT IN ('world', 'manual') GROUP BY 1)
         SELECT every.source, NOT coalesce(s.allowed, 0) AS off, count(p.id) AS people, coalesce(sum(m.n), 0) AS messages,
           coalesce(sum(ai_private), 0) AS privatePeople, coalesce(sum(iif(ai_private, m.n, closed)), 0) AS privateMessages, coalesce(e.n, 0) AS events, coalesce(i.n, 0) AS notes, coalesce(i.private, 0) AS privateNotes, coalesce(i.unchecked, 0) AS uncheckedNotes
         FROM (SELECT source FROM main.people p WHERE ${NOT_ME} UNION SELECT source FROM e UNION SELECT source FROM i) AS every
           LEFT JOIN main.people p ON p.source = every.source AND ${NOT_ME} LEFT JOIN (SELECT person_id, count(*) AS n, sum(NOT ${IN_OPEN_GROUP}) AS closed FROM main.messages GROUP BY 1) m ON m.person_id = p.id
           LEFT JOIN ai_sources s ON s.source = every.source LEFT JOIN e ON e.source = every.source LEFT JOIN i ON i.source = every.source
         GROUP BY every.source ORDER BY messages DESC, every.source`,
      )
      .all() as (Omit<Withheld, 'off'> & { off: number })[]
  ).map((w) => ({ ...w, off: Boolean(w.off) }))

const some = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`
const labelOf = (source: string) => (Object.hasOwn(SOURCES, source) ? SOURCES[source].label : source)

/** Lines for the terminal: what a run leaves out, and why. */
export function skippedLines(db: Db, source?: string) {
  return withheld(db).filter((w) => !source || w.source === source).flatMap((w) => {
    const what = [
      (w.people > 0 || !(w.events || w.notes)) && some(w.people, 'person', 'people'), (w.messages > 0 || !(w.events || w.notes)) && some(w.messages, 'message'),
      w.events > 0 && some(w.events, w.source === 'calls' ? 'call' : 'meeting'), w.notes > 0 && some(w.notes, 'note'),
    ].filter(Boolean).join(', ')
    if (w.off) return [`  Not read by AI: ${labelOf(w.source)} (${what}), because this source is switched off. You can change that on the Sources page.`]
    const notes = w.privateNotes ? [`  Not read by AI: ${some(w.privateNotes, 'note')} from ${labelOf(w.source)}, because they are private.${w.uncheckedNotes ? ` For ${w.uncheckedNotes.toLocaleString('en')} of them that is only until you import them again, which tells whether they are tagged #private in the app.` : ''}`] : []
    return w.privatePeople || w.privateMessages ? [...notes, `  Not read by AI: ${some(w.privateMessages, 'message')} from ${labelOf(w.source)}, because you keep ${some(w.privatePeople, 'person', 'people')} and any group tagged #private away from it.`] : notes
  })
}

/** For --source: throws if there is no such source, so that a typo doesn't look like "nothing to do". */
export function checkSource(db: Db, source: string | undefined) {
  if (source === undefined || db.prepare("SELECT 1 FROM people WHERE source = ?1 UNION ALL SELECT 1 FROM notes WHERE scope = ?1 AND scope <> 'world'").get(source)) return source
  const known = db.prepare("SELECT source FROM people WHERE source <> 'manual' UNION SELECT scope FROM notes WHERE scope NOT IN ('world', 'manual') ORDER BY 1").all().map((r) => r.source)
  throw new Error(`There is no source "${source}". ${known.length ? `There is ${known.join(', ')}.` : 'Nothing has been imported yet.'}`)
}
