import type { Db } from '../db.ts'

/** What the agents may read. Always clean_body, never the raw body, and never contact details. */
const MESSAGES = `SELECT m.id, m.person_id AS personId, p.name, m.from_me AS fromMe, m.sent_at AS sentAt, m.clean_body AS text
  FROM messages m JOIN people p ON p.id = m.person_id`
const READABLE = `m.clean_body IS NOT NULL AND m.clean_body <> '' AND NOT (p.source = 'manual' AND p.external_id IS 'me')`
const FACTS = `SELECT f.person_id AS personId, p.name, f.kind, f.value, f.message_id AS messageId, m.sent_at AS sentAt
  FROM facts f JOIN people p ON p.id = f.person_id JOIN messages m ON m.id = f.message_id
  WHERE f.kind NOT IN ('email', 'phone', 'link') AND NOT (p.source = 'manual' AND p.external_id IS 'me')`

type MessageRow = { id: number; personId: number; name: string; fromMe: number; sentAt: string; text: string }
type FactRow = { personId: number; name: string; kind: string; value: string; messageId: number; sentAt: string }

const PROFILE_MESSAGES = 40
const PROFILE_CHARS = 16_000
const DAY_MS = 86_400_000

const daysAgo = (sentAt: string, today: Date) => Math.max(0, Math.floor((today.getTime() - Date.parse(sentAt)) / DAY_MS))
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text)

const showMessage = (m: MessageRow, today: Date, maxChars = 800) => ({
  message_id: m.id,
  date: m.sentAt.slice(0, 10),
  days_ago: daysAgo(m.sentAt, today),
  chat_with: { person_id: m.personId, name: m.name },
  written_by: m.fromMe ? 'the user' : m.name,
  text: cut(m.text, maxChars),
})
const showFact = (f: FactRow, today: Date) => ({
  person_id: f.personId,
  name: f.name,
  kind: f.kind,
  value: f.value,
  message_id: f.messageId,
  days_ago: daysAgo(f.sentAt, today),
})

/** Search words with their endings cut off, so "designers" also finds "design". */
export function stems(query: string) {
  const words = query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []
  return [...new Set(words.map((w) => w.slice(0, Math.max(4, w.length - 2))))].slice(0, 20)
}

/** Facts matching any of the words, best matches first. Without words, the newest ones. */
export function searchFacts(db: Db, today: Date, options: { words: string; kinds?: string[]; not?: number; limit?: number }) {
  const { words, kinds, not, limit = 25 } = options
  const rows = db
    .prepare(
      `SELECT *, (SELECT count(*) FROM json_each(?1) WHERE instr(lower(value_), value)) AS hits
       FROM (SELECT q.*, q.value AS value_ FROM (${FACTS}) q)
       WHERE (?2 IS NULL OR kind IN (SELECT value FROM json_each(?2))) AND personId IS NOT ?3
         AND (hits > 0 OR json_array_length(?1) = 0)
       ORDER BY hits DESC, sentAt DESC LIMIT ?4`,
    )
    .all(JSON.stringify(stems(words)), kinds?.length ? JSON.stringify(kinds) : null, not ?? null, limit)
  return (rows as FactRow[]).map((f) => showFact(f, today))
}

/** Messages matching any of the words, best matches first. */
export function searchMessages(db: Db, today: Date, options: { words: string; person?: number; not?: number; limit?: number }) {
  const { words, person, not, limit = 15 } = options
  const query = stems(words).map((w) => `"${w}"*`).join(' OR ')
  if (!query) return []
  const rows = db
    .prepare(
      `${MESSAGES} JOIN messages_fts ON messages_fts.rowid = m.id
       WHERE messages_fts MATCH ?1 AND ${READABLE} AND (?2 IS NULL OR m.person_id = ?2) AND m.person_id IS NOT ?3
       ORDER BY messages_fts.rank LIMIT ?4`,
    )
    .all(query, person ?? null, not ?? null, limit)
  return (rows as MessageRow[]).map((m) => showMessage(m, today, 400))
}

export function readMessages(db: Db, today: Date, ids: number[]) {
  const rows = db.prepare(`${MESSAGES} WHERE ${READABLE} AND m.id IN (SELECT value FROM json_each(?)) ORDER BY m.sent_at, m.id`)
  return (rows.all(JSON.stringify(ids)) as MessageRow[]).map((m) => showMessage(m, today, 4_000))
}

/** Who someone is, what they need, and the latest part of the conversation, oldest message first. */
export function readPerson(db: Db, today: Date, id: number, maxMessages = PROFILE_MESSAGES) {
  const person = db
    .prepare("SELECT id AS person_id, name, role, company FROM people WHERE id = ? AND NOT (source = 'manual' AND external_id IS 'me')")
    .get(id)
  if (!person) return null
  const facts = db.prepare(`${FACTS} AND f.person_id = ? ORDER BY m.sent_at DESC LIMIT 40`).all(id) as FactRow[]
  const total = db.prepare(`SELECT count(*) AS n FROM messages m JOIN people p ON p.id = m.person_id WHERE m.person_id = ? AND ${READABLE}`).get(id) as { n: number }
  const latest = db
    .prepare(`${MESSAGES} WHERE m.person_id = ? AND ${READABLE} ORDER BY m.sent_at DESC, m.id DESC LIMIT ?`)
    .all(id, maxMessages) as MessageRow[]

  const messages = []
  let size = 0
  for (const row of latest) {
    const { chat_with: _, ...message } = showMessage(row, today)
    size += message.text.length
    if (size > PROFILE_CHARS) break
    messages.unshift(message)
  }
  return {
    ...person,
    facts: facts.map((f) => showFact(f, today)).map(({ person_id: _, name: __, ...f }) => f),
    messages_in_total: total.n,
    latest_messages: messages,
  }
}

/** Insights that already exist for any of these people. */
export const readInsights = (db: Db, personIds: number[]) =>
  db
    .prepare(
      `SELECT title, body, created_at AS created FROM insights WHERE id IN
         (SELECT insight_id FROM insight_people WHERE person_id IN (SELECT value FROM json_each(?)))
       ORDER BY id DESC LIMIT 20`,
    )
    .all(JSON.stringify(personIds))
