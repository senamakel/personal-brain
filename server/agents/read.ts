import { accountLabel } from '../accounts.ts'
import type { Db } from '../db.ts'
import { contactWith } from '../events.ts'
import { freshnessSql } from '../fresh.ts'
import type { Embedder } from '../documents/client.ts'
import { notesAbout } from '../documents/notes.ts'
import { deep, hideNames, visibleElsewhere } from '../ai/access.ts'
import { embedQuery, searchDocuments } from '../documents/search.ts'
import { cleaned, hideContacts, label, safe } from '../documents/text.ts'
import { NO_TRACE, type Trace } from '../tracing.ts'
import { isPrivate, parseProps } from '../props.ts'
import { counts } from './insights.ts'
import { isPlanted } from './planted.ts'
import { iWroteTo, worthMatching, type AgentName, type Usage } from './queue.ts'

/**
 * What the agents may read: only the ai_ views, see ../ai/access.ts. Always clean_body, never the raw body. A message counts for a person only if it
 * came from that person's own source. Never contact details or planted orders: messages go through `safe`, and names, which others choose for themselves, through `label`.
 */
const MESSAGES = `SELECT m.id, m.person_id AS personId, p.name, p.source AS app, m.from_me AS fromMe, m.sent_at AS sentAt, m.clean_body AS text, g.name AS groupName, ${accountLabel('m.account_id')} AS account
  FROM ai_messages m JOIN ai_people p ON p.id = m.person_id LEFT JOIN ai_groups g ON g.id = m.group_id`
const READABLE = `m.channel = p.source AND m.clean_body IS NOT NULL AND m.clean_body <> '' AND NOT (p.source = 'manual' AND p.external_id IS 'me')`
const FACTS = `SELECT f.person_id AS personId, p.name, p.source, f.kind, f.value, f.message_id AS messageId, m.sent_at AS sentAt, m.clean_body AS text, g.name AS groupName
  FROM ai_facts f JOIN ai_people p ON p.id = f.person_id JOIN ai_messages m ON m.id = f.message_id AND m.channel = p.source LEFT JOIN ai_groups g ON g.id = m.group_id
  WHERE f.kind NOT IN ('email', 'phone', 'link') AND NOT (p.source = 'manual' AND p.external_id IS 'me')`

type MessageRow = { id: number; personId: number; name: string; app: string; fromMe: number; sentAt: string; text: string; groupName: string | null; /** Only if the source has several */ account: string | null }
type FactRow = { personId: number; name: string; source: string; kind: string; value: string; messageId: number; sentAt: string; text: string | null; groupName: string | null }

const PROFILE_MESSAGES = 40
const PROFILE_CHARS = 16_000
/** Enough to see whether something was settled there, without taking the place of the chat itself. */
const OTHER_APPS = { messages: 20, chars: 400 }
const DAY_MS = 86_400_000

const daysAgo = (sentAt: string, today: Date) => Math.max(0, Math.floor((today.getTime() - Date.parse(sentAt)) / DAY_MS))
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text)

type Shown = {
  message_id: number; date: string; days_ago: number
  chat_with?: { person_id: number; name: string }
  /** Instead of chat_with, for what was not said to the user alone */
  person_id?: number; written_to_a_group?: string
  /** Which of the user's own accounts it came through */
  through_account?: string
  written_by: string; text: string
}
const showMessage = (m: MessageRow, today: Date, maxChars = 800): Shown => ({
  message_id: m.id,
  date: m.sentAt.slice(0, 10),
  days_ago: daysAgo(m.sentAt, today),
  ...(m.groupName === null ? { chat_with: { person_id: m.personId, name: label(m.name) } } : { person_id: m.personId, written_to_a_group: label(m.groupName) }),
  ...(m.account !== null && { through_account: m.account }),
  written_by: m.fromMe ? 'the user' : label(m.name),
  text: cut(safe(m.text), maxChars),
})
const trusted = (f: FactRow) => !isPlanted(f.text ?? '')
const showFact = (f: FactRow, today: Date) => ({
  person_id: f.personId,
  name: label(f.name),
  app: f.source,
  kind: f.kind,
  value: safe(f.value),
  message_id: f.messageId,
  ...(f.groupName !== null && { said_in_a_group: label(f.groupName) }),
  days_ago: daysAgo(f.sentAt, today),
})

/** Search words with their endings cut off, so "designers" also finds "design". */
export function stems(query: string) {
  const words = query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []
  return [...new Set(words.map((w) => w.slice(0, Math.max(4, Math.floor(w.length * 0.7)))))].slice(0, 20)
}

/**
 * Facts whose value or original message contains the most of these words, then the others. Old needs, offers
 * and plans count for less. The others are there because people rarely word a need and an offer the same way.
 */
export function searchFacts(db: Db, today: Date, options: { words: string; scope?: string; kinds?: string[]; not?: number[]; limit?: number }) {
  const { words, scope, kinds, not, limit = 20 } = options
  const rows = db
    .prepare(
      `SELECT *, (SELECT count(*) FROM json_each(?1) AS word WHERE instr(haystack, word.value)) AS hits
       FROM (SELECT f.*, lower(f.value || ' ' || coalesce(f.text, '')) AS haystack FROM (${FACTS}) f)
       WHERE (?2 IS NULL OR kind IN (SELECT value FROM json_each(?2))) AND personId NOT IN (SELECT value FROM json_each(?3)) AND (?5 IS NULL OR source = ?5) AND ${worthMatching('personId')}
       ORDER BY hits * ${freshnessSql('kind', 'sentAt', '?6')} DESC, sentAt DESC LIMIT ?4`,
    )
    .all(JSON.stringify(stems(words)), kinds?.length ? JSON.stringify(kinds) : null, JSON.stringify(not ?? []), limit, scope ?? null, today.toISOString())
  return (rows as FactRow[]).filter(trusted).map((f) => ({ ...showFact(f, today), message: cut(safe(f.text ?? ''), 300) }))
}

/** Messages matching any of the words, best matches first. With a person, only the chat with them. */
export function searchMessages(db: Db, today: Date, options: { words: string; scope?: string; person?: number; not?: number[]; limit?: number }) {
  const { words, scope, person, not, limit = 15 } = options
  const query = stems(words).map((w) => `"${w}"*`).join(' OR ')
  if (!query) return []
  const rows = db
    .prepare(
      `${MESSAGES} JOIN messages_fts ON messages_fts.rowid = m.id
       WHERE messages_fts MATCH ?1 AND ${READABLE} AND (?2 IS NULL OR (m.person_id = ?2 AND m.group_id IS NULL)) AND m.person_id NOT IN (SELECT value FROM json_each(?3)) AND (?5 IS NULL OR p.source = ?5)
         AND (?2 IS NOT NULL OR ${worthMatching('p.id')})
       ORDER BY messages_fts.rank LIMIT ?4`,
    )
    .all(query, person ?? null, JSON.stringify(not ?? []), limit, scope ?? null)
  return (rows as MessageRow[]).map((m) => showMessage(m, today, 400))
}

/**
 * Parts of chats that are about the same thing, whatever words they use. The same limits as searchMessages,
 * and it shows the messages themselves, so that they can be cited.
 */
export async function searchByMeaning(
  db: Db, today: Date, embedder: Embedder, options: { query: string; scope?: string; person?: number; not?: number[]; signal?: AbortSignal; trace?: Trace; usage?: Usage },
) {
  const { query, scope, person, not, signal, usage, trace = NO_TRACE } = options
  const vector = await embedQuery(embedder, hideNames(db)(query), trace, { signal, usage })
  const where = person === undefined ? `${worthMatching('d.person_id')} AND d.person_id NOT IN (${(not ?? []).map(Number).join(', ')})` : 'true'
  const chunks = searchDocuments(db, { query, scope, person, kinds: ['conversation'], limit: 6, where }, embedder, vector)
  const shown = new Set<number>()
  return chunks.flatMap((c) => {
    // Chunks of one chat overlap a little.
    const messages = readMessages(db, today, c.messageIds.filter((id) => !shown.has(id)), 400)
    messages.forEach((m) => shown.add(m.message_id))
    const [first] = messages
    return first?.chat_with ? [{ chat_with: first.chat_with, messages: messages.map(({ chat_with: _, ...m }) => m) }] : []
  })
}

export function readMessages(db: Db, today: Date, ids: number[], maxChars = 4_000) {
  const rows = db.prepare(`${MESSAGES} WHERE ${READABLE} AND m.id IN (SELECT value FROM json_each(?)) ORDER BY m.sent_at, m.id`)
  return (rows.all(JSON.stringify(ids)) as MessageRow[]).map((m) => showMessage(m, today, maxChars))
}

/** When and about what the user was last in touch with the same person in other apps, or null. Without ids: an insight cites the chat it is about. */
function inOtherApps(db: Db, today: Date, id: number) {
  const others = visibleElsewhere(db, [id]).map((p) => p.id)
  if (!others.length) return null
  const rows = db
    .prepare(`${MESSAGES} WHERE m.person_id IN (SELECT value FROM json_each(?)) AND m.group_id IS NULL AND ${READABLE} ORDER BY m.sent_at DESC, m.id DESC LIMIT ${OTHER_APPS.messages}`)
    .all(JSON.stringify(others)) as MessageRow[]
  const met = others.flatMap((other) => contactWith(db, other, today) ?? [])
  const last = [rows[0]?.sentAt, ...met.map((m) => m.last)].flatMap((at) => at?.slice(0, 10) ?? []).sort().at(-1)
  const next = met.flatMap((m) => m.next ?? []).sort()[0]
  if (!last && !next) return null
  const sum = (kind: 'meetings' | 'calls') => met.reduce((n, m) => n + m[kind], 0)
  return {
    ...(last && { last_date: last, days_ago: daysAgo(last, today) }),
    ...(next && { next_meeting: next }),
    ...(met.length && { meetings: sum('meetings'), calls: sum('calls') }),
    messages: rows.reverse().map((m) => {
      const { date, days_ago, written_by, text } = showMessage(m, today, OTHER_APPS.chars)
      return { app: m.app, date, days_ago, written_by, text }
    }),
  }
}

/**
 * Who someone is, what they need, and the latest part of the conversation, oldest message first. What they wrote
 * in groups is never in the conversation, and only in the facts if `groups` is set.
 */
export function readPerson(db: Db, today: Date, id: number, { maxMessages = PROFILE_MESSAGES, groups = false } = {}) {
  const person = db
    .prepare("SELECT id AS person_id, name, role, company FROM ai_people WHERE id = ? AND NOT (source = 'manual' AND external_id IS 'me')")
    .get(id) as { person_id: number; name: string; role: string | null; company: string | null } | undefined
  if (!person) return null
  const facts = db.prepare(`${FACTS} AND f.person_id = ? ${groups ? '' : 'AND m.group_id IS NULL'} ORDER BY m.sent_at DESC LIMIT 40`).all(id) as FactRow[]
  const total = db.prepare(`SELECT count(*) AS n FROM ai_messages m JOIN ai_people p ON p.id = m.person_id WHERE m.person_id = ? AND m.group_id IS NULL AND ${READABLE}`).get(id) as { n: number }
  const latest = db
    .prepare(`${MESSAGES} WHERE m.person_id = ? AND m.group_id IS NULL AND ${READABLE} ORDER BY m.sent_at DESC, m.id DESC LIMIT ?`)
    .all(id, maxMessages) as MessageRow[]

  const messages = []
  let size = 0
  for (const row of latest) {
    const { chat_with: _, ...message } = showMessage(row, today)
    size += message.text.length
    if (size > PROFILE_CHARS) break
    messages.unshift(message)
  }
  const met = contactWith(db, id, today)
  const elsewhere = inOtherApps(db, today, id)
  const notes = notesAbout(db, id, 3, 500).map(({ note_id: _, ...n }) => n)
  return {
    person_id: person.person_id,
    name: label(person.name),
    role: person.role && label(person.role),
    company: person.company && label(person.company),
    facts: facts.filter(trusted).map((f) => showFact(f, today)).map(({ person_id: _, name: __, app: ___, ...f }) => f),
    // Only for those it is true of, so that everyone else reads as before.
    ...(met && { meetings_and_calls: { meetings: met.meetings, calls: met.calls, ...(met.last && { last_date: met.last, days_ago: daysAgo(met.last, today) }), ...(met.next && { next_meeting: met.next }), ...(met.titles && { titles: met.titles }) } }),
    ...(elsewhere && { in_other_apps: elsewhere }),
    ...(notes.length && { notes_mentioning_them: notes }),
    messages_in_total: total.n,
    latest_messages: messages,
  }
}

/**
 * Insights that already exist for any of these people, in whichever app. Leaves out the other agents': "tell Bo if you
 * hear of a tenant" must not make an actual tenant for Bo look like old news.
 */
export const readInsights = (db: Db, personIds: number[], agent: AgentName, before = '') =>
  (db
    .prepare(
      `SELECT title, body, substr(created_at, 1, 10) AS created FROM ai_insights AS insights WHERE id IN
         (SELECT insight_id FROM insight_people WHERE person_id IN (SELECT value FROM json_each(?1)))
         AND ((created_by = ?2 AND ${counts('insights', '?3')}) OR created_by NOT IN ('matchmaker', 'follow-up', 'second-look'))
       ORDER BY id DESC LIMIT 20`,
    )
    .all(JSON.stringify([...personIds, ...visibleElsewhere(db, personIds).map((p) => p.id)]), agent, before) as { title: string; body: string; created: string }[]).map((i) => ({ ...i, title: label(i.title), body: cleaned(i.body) }))

/** In any app: whoever I answered by mail is no stranger on LinkedIn. */
export const haveIWrittenTo = (db: Db, person: number) => {
  const wrote = db.prepare(`SELECT ${iWroteTo('?1')} AS yes`)
  return [person, ...visibleElsewhere(db, [person]).map((p) => p.id)].some((id) => (wrote.get(id) as { yes: number }).yes)
}

const WORLD_CHARS = 5_000

/**
 * What you are working on now, so the agents know what is worth your time. Notes tagged "private"
 * stay on this computer, and finished ones no longer matter. Goals and tasks come first, in case there isn't room for all.
 */
export function readWorld(db: Db) {
  const rows = db
    .prepare(
      `SELECT kind, title, body, props FROM notes WHERE scope = 'world' AND NOT done
       ORDER BY CASE kind WHEN 'goal' THEN 0 WHEN 'task' THEN 1 WHEN 'job' THEN 2 ELSE 3 END, kind, id`,
    )
    .all() as { kind: string; title: string; body: string; props: string }[]
  const world = []
  let size = 0
  for (const { kind, title, body, ...row } of rows) {
    const props = parseProps(row.props)
    if (isPrivate({ title, body, props })) continue
    // The note's own fields last, so a property called "title" can't replace them.
    // Links are for you: a model can't open them, and they would take the place of other notes.
    const told = Object.fromEntries(Object.entries(props).filter(([, value]) => !(typeof value === 'string' && /^https?:\/\/\S+$/.test(value))))
    const note = deep({ ...told, kind, title, ...(body && { body: cut(hideContacts(body), 1_000) }) }, hideContacts)
    const length = JSON.stringify(note).length
    // One huge note shouldn't push out the others.
    if (size + length > WORLD_CHARS) continue
    size += length
    world.push(note)
  }
  return world
}

/** The source a person came from */
export const scopeOf = (db: Db, person: number) =>
  (db.prepare('SELECT source FROM ai_people WHERE id = ?').get(person) as { source: string } | undefined)?.source
