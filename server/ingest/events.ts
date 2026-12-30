import type { Db } from '../db.ts'
import type { Batch } from './sources/types.ts'

type Counts = {
  /** New ones */
  events: number
  /** People who were here already and are now linked to a meeting or call */
  linked: number
  /** Calls with a number nobody here has. Not stored. */
  strangers: number
  /** People you met who are not here and have no name to add them with */
  nameless: number
  /** Everybody who is linked, for the tie to you */
  touched: Set<number>
}

/**
 * Who has this exact email address or phone number: one person from each source at most, because nobody is merged.
 * Only what an import says about somebody counts. An address that was found in a message can be anyone's.
 */
function byHandle(db: Db) {
  const found = new Map<string, Map<string, Set<number>>>()
  const rows = db
    .prepare(
      `SELECT id, source, lower(handle) AS handle FROM (
         SELECT id, source, email AS handle FROM people WHERE email IS NOT NULL
         UNION SELECT p.id, p.source, f.value FROM facts f JOIN people p ON p.id = f.person_id WHERE f.kind IN ('email', 'phone') AND f.message_id IS NULL AND f.origin = 'rule')
       WHERE NOT (source = 'manual' AND id IN (SELECT id FROM people WHERE external_id = 'me')) ORDER BY id`,
    )
    .all() as { id: number; source: string; handle: string }[]
  const add = ({ id, source, handle }: (typeof rows)[number]) => {
    if (!found.has(handle)) found.set(handle, new Map())
    const sources = found.get(handle)!
    sources.set(source, (sources.get(source) ?? new Set()).add(id))
  }
  rows.forEach(add)
  return {
    add,
    // A family's phone on two cards says nothing about who called.
    find: (handle: string) => [...(found.get(handle.toLowerCase())?.values() ?? [])].flatMap((ids) => (ids.size === 1 ? [...ids] : [])),
    has: (handle: string) => found.has(handle.toLowerCase()),
  }
}

/** Stores meetings and calls and links the people in them. Importing them again updates them in place. */
export function importEvents(db: Db, { events = [], complete = [] }: Batch): Counts {
  const result: Counts = { events: 0, linked: 0, strangers: 0, nameless: 0, touched: new Set() }
  if (events.length === 0 && complete.length === 0) return result
  const people = byHandle(db)
  const find = db.prepare('SELECT id FROM events WHERE source = ? AND external_id = ?')
  const save = db.prepare(`
    INSERT INTO events (source, external_id, uid, kind, title, starts_at, ends_at, all_day, repeats, last_at, next_at, people, from_me, missed, private)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (source, external_id) DO UPDATE SET uid = excluded.uid, title = excluded.title, starts_at = excluded.starts_at, ends_at = excluded.ends_at, all_day = excluded.all_day,
      repeats = excluded.repeats, last_at = excluded.last_at, next_at = excluded.next_at, people = excluded.people, from_me = excluded.from_me, missed = excluded.missed, private = max(private, excluded.private)
    RETURNING id`)
  const addPerson = db.prepare('INSERT INTO people (source, external_id, name, email) VALUES (?, ?, ?, ?) RETURNING id')
  const addEmail = db.prepare("INSERT INTO facts (person_id, kind, value, origin) VALUES (?, 'email', ?, 'rule') ON CONFLICT DO NOTHING")
  const link = db.prepare('INSERT INTO event_people VALUES (?, ?, ?) ON CONFLICT (event_id, person_id) DO UPDATE SET counts = max(counts, excluded.counts)')
  const unlink = db.prepare('DELETE FROM event_people WHERE event_id = ?')
  const known = new Set<number>()
  const nameless = new Set<string>()
  const seen = new Map<string, Set<string>>()

  for (const e of events) {
    // Before anybody is stored: a stranger's number is not kept at all.
    if (e.kind === 'call' && !e.people.some((p) => people.find(p.handle).length)) {
      result.strangers++
      continue
    }
    const isNew = !find.get(e.source, e.id)
    const { id } = save.get(
      e.source, e.id, e.uid ?? null, e.kind, e.title ?? null, e.startsAt, e.endsAt ?? null, Number(e.allDay ?? false), e.repeats ?? null, e.lastAt ?? null, e.nextAt ?? null,
      e.others, Number(e.fromMe ?? false), Number(e.missed ?? false), Number(e.private ?? false),
    ) as { id: number }
    if (isNew) result.events++
    if (!seen.has(e.source)) seen.set(e.source, new Set())
    seen.get(e.source)!.add(e.id)

    unlink.run(id)
    for (const p of e.people) {
      let ids = people.find(p.handle)
      for (const person of ids) known.add(person)
      if (!ids.length && !people.has(p.handle) && p.counts && e.kind === 'meeting') {
        if (!p.name || !p.handle.includes('@')) {
          nameless.add(p.handle)
          continue
        }
        const added = (addPerson.get(e.source, p.handle, p.name, p.handle) as { id: number }).id
        addEmail.run(added, p.handle)
        people.add({ id: added, source: e.source, handle: p.handle.toLowerCase() })
        ids = [added]
        result.touched.add(added)
      }
      for (const person of ids) {
        link.run(id, person, Number(p.counts))
        result.touched.add(person)
      }
    }
  }
  result.nameless = nameless.size
  // Without those that were only just added, who also turn up in later meetings.
  const before = db.prepare('SELECT count(*) AS n FROM people WHERE id IN (SELECT value FROM json_each(?)) AND source NOT IN (SELECT value FROM json_each(?))')
  result.linked = (before.get(JSON.stringify([...known]), JSON.stringify([...seen.keys()])) as { n: number }).n

  // What was called off since the last time. What has already happened stays, as with everything else you delete in an app.
  for (const { source, from } of complete) {
    const here = JSON.stringify([...(seen.get(source) ?? [])])
    db.prepare('DELETE FROM events WHERE source = ?1 AND repeats IS NULL AND starts_at >= ?2 AND external_id NOT IN (SELECT value FROM json_each(?3))').run(source, from, here)
    db.prepare('DELETE FROM events WHERE source = ?1 AND repeats IS NOT NULL AND last_at IS NULL AND next_at >= ?2 AND external_id NOT IN (SELECT value FROM json_each(?3))').run(source, from, here)
    db.prepare('UPDATE events SET next_at = NULL WHERE source = ?1 AND next_at >= ?2 AND external_id NOT IN (SELECT value FROM json_each(?3))').run(source, from, here)
  }
  return result
}
