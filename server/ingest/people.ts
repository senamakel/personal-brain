import { setPrivate } from '../ai/access.ts'
import type { Db } from '../db.ts'
import { parseProps, tagsOf } from '../props.ts'
import type { NameSource, PersonIn } from './sources/types.ts'

/** Which name to believe if there are several. */
const RANK: Record<NameSource | 'user', number> = { user: 9, contacts: 5, 'whatsapp-contacts': 4, business: 3, profile: 2, card: 1, none: 0 }
type Row = Record<string, any>

/**
 * Whether an import may replace a name. Never one you typed, and never a better one with a worse one: if your
 * contacts can't be read one day, nobody should go back to being called what they call themselves.
 */
function mayRename(old: Row, name: string, source?: NameSource) {
  if (old.name_source === 'user' || old.name === name && old.name_source === (source ?? null)) return false
  if (!source) return true
  const before = old.name_source as keyof typeof RANK | null
  return before === null ? source !== 'none' || old.name.startsWith('Unknown ') : RANK[source] >= RANK[before]
}

/** Stores people, or updates those already there. Their ids and what you did with them stay. */
export function peopleWriter(db: Db) {
  const find = db.prepare('SELECT * FROM people WHERE source = ? AND external_id = ?')
  const insert = db.prepare('INSERT INTO people (source, external_id, name, company, role, email, name_source) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id')
  const update = db.prepare('UPDATE people SET company = coalesce(?, company), role = coalesce(?, role), email = coalesce(?, email) WHERE id = ?')
  const rename = db.prepare('UPDATE people SET name = ?, name_source = ? WHERE id = ?')
  const move = db.prepare('UPDATE people SET external_id = ? WHERE id = ?')
  return (p: PersonIn): number => {
    for (const alias of p.aliases ?? []) {
      const old = find.get(p.source, alias) as Row | undefined
      if (!old || alias === p.id) continue
      const known = find.get(p.source, p.id) as Row | undefined
      if (known) mergePeople(db, old.id, known.id)
      else move.run(p.id, old.id)
    }
    const old = find.get(p.source, p.id) as Row | undefined
    if (!old) return (insert.get(p.source, p.id, p.name, p.company ?? null, p.role ?? null, p.email ?? null, p.nameSource ?? null) as Row).id
    update.run(p.company ?? null, p.role ?? null, p.email ?? null, old.id)
    if (mayRename(old, p.name, p.nameSource)) rename.run(p.name, p.nameSource ?? null, old.id)
    return old.id
  }
}

/**
 * Turns two people of one source who proved to be the same into one, and keeps everything either of them had.
 * Goes through every table that points at people, so one that is added later isn't forgotten. Call it in a transaction.
 */
export function mergePeople(db: Db, from: number, into: number) {
  const person = (id: number) => db.prepare('SELECT * FROM people WHERE id = ?').get(id) as Row
  const [a, b] = [person(from), person(into)]
  if (!a || !b || from === into || a.source !== b.source) throw new Error('Only two people from the same source can be merged')

  // Before anything moves: one of them private makes both private, and what a model wrote about the other is gone too.
  if (a.ai_private || b.ai_private) setPrivate(db, [from, into], true)

  // Their ties to each other would become ties to themselves.
  db.prepare('DELETE FROM connections WHERE (source_id = ?1 AND target_id = ?2) OR (source_id = ?2 AND target_id = ?1)').run(from, into)
  db.prepare(`UPDATE connections AS c SET strength = max(strength, coalesce((SELECT max(strength) FROM connections o WHERE o.kind = c.kind
    AND ((o.source_id = ?1 AND o.target_id = c.target_id) OR (o.target_id = ?1 AND o.source_id = c.source_id))), 0)) WHERE ?2 IN (source_id, target_id)`).run(from, into)
  // If both were at a meeting, it was contact if it was for either of them.
  db.prepare('UPDATE event_people AS e SET counts = 1 WHERE person_id = ?2 AND EXISTS (SELECT 1 FROM event_people o WHERE o.event_id = e.event_id AND o.person_id = ?1 AND o.counts)').run(from, into)
  // A job that still waits, or that is running with half of the messages, has to run for both.
  const waiting = db.prepare("SELECT kind FROM jobs WHERE person_id = ? AND status IN ('queued', 'running')").all(from) as { kind: string }[]
  // These are made again from the messages.
  db.prepare("DELETE FROM documents WHERE person_id = ? AND kind <> 'insight'").run(from)

  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL%'").all() as { name: string }[]
  for (const { name } of tables)
    for (const key of db.prepare('SELECT "from" AS "column" FROM pragma_foreign_key_list(?) WHERE "table" = \'people\'').all(name) as { column: string }[])
      // What is there twice stays behind and goes with the old row.
      db.prepare(`UPDATE OR IGNORE "${name}" SET "${key.column}" = ? WHERE "${key.column}" = ?`).run(into, from)

  // What they had done or cost before still counts.
  db.prepare(`UPDATE jobs AS j SET tokens = j.tokens + o.tokens, cost = j.cost + o.cost, traced_tokens = j.traced_tokens + o.traced_tokens, traced_cost = j.traced_cost + o.traced_cost
    FROM (SELECT kind AS k, tokens, cost, traced_tokens, traced_cost FROM jobs WHERE person_id = ?1) o WHERE j.person_id = ?2 AND j.kind = o.k`).run(from, into)
  for (const { kind } of waiting)
    db.prepare("UPDATE jobs SET rerun = (status = 'running'), status = CASE status WHEN 'running' THEN 'running' ELSE 'queued' END, attempts = CASE status WHEN 'running' THEN attempts ELSE 0 END WHERE person_id = ? AND kind = ?").run(into, kind)

  const [oldProps, props] = [parseProps(a.props), parseProps(b.props)]
  const tags = [...new Set([...tagsOf(props), ...tagsOf(oldProps)])]
  const best = (RANK[a.name_source as keyof typeof RANK] ?? 0) > (RANK[b.name_source as keyof typeof RANK] ?? 0) ? a : b
  const notes = [b.notes, a.notes === b.notes ? null : a.notes].filter(Boolean).join('\n\n') || null
  db.prepare(`UPDATE people SET name = ?, name_source = ?, company = coalesce(company, ?), role = coalesce(role, ?), email = coalesce(email, ?), notes = ?, props = ?,
    created_at = min(created_at, ?) WHERE id = ?`)
    .run(best.name, best.name_source, a.company, a.role, a.email, notes, JSON.stringify({ ...oldProps, ...props, ...(tags.length && { tags }) }), a.created_at, into)
  db.prepare('DELETE FROM people WHERE id = ?').run(from)
}
