import { isStale } from '../fresh.ts'
import { accountLabel } from '../accounts.ts'
import type { Db } from '../db.ts'
import { isPlanted } from '../agents/planted.ts'
import { search as searchDocuments, type SearchOptions } from '../documents/search.ts'
import { openGroup } from '../groups.ts'
import { parseProps, tagsOf } from '../props.ts'
import { topics } from '../topics.ts'

// Finding people and messages. Everything here counts all matches before it cuts the list, because a model
// that counts a cut-off list gets a wrong number.

/** Not the node that stands for you. */
const NOT_ME = "NOT (p.source = 'manual' AND p.external_id IS 'me')"
export const DAY_MS = 86_400_000
export const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text)
export const day = (at: string | null) => at?.slice(0, 10) ?? null

const wordsOf = (text: string) => [...new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])]
/** The start of a word, so that "investors" also finds "invests". Short ones stay whole: "AI" is not in "said". */
const stem = (word: string) => (word.length < 5 ? word : word.slice(0, Math.max(4, Math.floor(word.length * 0.7))))
const FILLER = new Set('a an and are for from has have in is of on or the to who with works work working people someone anyone'.split(' '))

/** Tests whether a text has all of these words, or any of them. */
export function matcher(query: string, any = false) {
  const words = wordsOf(query).filter((w) => !FILLER.has(w))
  const patterns = words.map((w) => new RegExp(`(?<![\\p{L}\\p{N}])${stem(w)}${w.length < 4 ? '(?![\\p{L}\\p{N}])' : ''}`, 'iu'))
  return (text: string) => patterns.length === 0 || (any ? patterns.some((p) => p.test(text)) : patterns.every((p) => p.test(text)))
}

/** Names have no endings to leave out: "Petra" is not "Petrov". */
function nameMatcher(query: string) {
  const patterns = wordsOf(query).map((w) => new RegExp(`(?<![\\p{L}\\p{N}])${w}`, 'iu'))
  return (text: string) => patterns.every((p) => p.test(text))
}

export type PeopleFilter = {
  about?: string
  name?: string
  role?: string
  company?: string
  tag?: string
  topic?: string
  source?: string
  talked_to?: boolean
  has_fact?: string
  last_contact_before?: string
  last_contact_after?: string
  sort?: 'recent' | 'oldest' | 'messages' | 'name'
}
type PersonRow = {
  id: number; name: string; role: string | null; company: string | null; source: string; props: string; facts: string
  messages: number; talkedTo: number; first: string | null; last: string | null; lastSent: string | null
}

/** Facts whose message gives orders to an AI are never shown. */
const trusted = (f: { text: string | null }) => !isPlanted(f.text ?? '')
const SORT: Record<NonNullable<PeopleFilter['sort']>, (a: PersonRow, b: PersonRow) => number> = {
  // Those you never had contact with come last either way.
  recent: (a, b) => (b.last ?? '').localeCompare(a.last ?? ''),
  oldest: (a, b) => (a.last ?? '~').localeCompare(b.last ?? '~'),
  messages: (a, b) => b.messages - a.messages,
  name: (a, b) => a.name.localeCompare(b.name),
}

export function findPeople(db: Db, today: Date, filter: PeopleFilter, limit = 15) {
  const rows = db
    .prepare(
      `SELECT p.id, p.name, p.role, p.company, p.source, p.props, coalesce(n, 0) AS messages, coalesce(sent, 0) AS talkedTo, first, last, lastSent,
         (SELECT json_group_array(json_object('kind', f.kind, 'value', f.value, 'text', m.clean_body)) FROM facts f LEFT JOIN messages m ON m.id = f.message_id
          WHERE f.person_id = p.id AND ${openGroup('m.group_id')} AND f.kind NOT IN ('email', 'phone', 'link')) AS facts
       FROM people p LEFT JOIN (SELECT person_id, count(*) AS n, max(from_me) AS sent, min(sent_at) AS first, max(sent_at) AS last,
           max(CASE from_me WHEN 1 THEN sent_at END) AS lastSent FROM direct_messages GROUP BY person_id) ON person_id = p.id
       WHERE ${NOT_ME} AND (?1 IS NULL OR p.source = ?1) AND (?2 IS NULL OR coalesce(sent, 0) = ?2)
         AND (?3 IS NULL OR last < ?3) AND (?4 IS NULL OR last >= ?4)`,
    )
    .all(filter.source ?? null, filter.talked_to == null ? null : Number(filter.talked_to), filter.last_contact_before ?? null, filter.last_contact_after ?? null) as PersonRow[]
  const topicOf = new Map(topics(db).flatMap((t) => t.people.map((id) => [Number(id), t.name] as const)))
  const about = matcher(filter.about ?? '')
  const name = nameMatcher(filter.name ?? '')
  const [role, company] = [filter.role, filter.company].map((q) => matcher(q ?? ''))
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase().replace(/^#/, '')

  const found = rows.flatMap((p) => {
    const tags = tagsOf(parseProps(p.props))
    const topic = topicOf.get(p.id) ?? null
    if (filter.topic && !(topic && same(topic, filter.topic))) return []
    if (filter.tag && !tags.some((t) => same(t, filter.tag!.trim().replace(/\s+/g, '-')))) return []
    if (!name(p.name) || !role(p.role ?? '') || !company(p.company ?? '')) return []
    const facts = filter.about || filter.has_fact ? (JSON.parse(p.facts) as { kind: string; value: string; text: string | null }[]).filter(trusted) : []
    if (filter.has_fact && !facts.some((f) => f.kind === filter.has_fact)) return []
    if (!about([p.name, p.role, p.company, topic, ...tags, ...facts.map((f) => f.value)].join('\n'))) return []
    const said = matcher(filter.about ?? '', true)
    const why = facts.filter((f) => (filter.has_fact ? f.kind === filter.has_fact : true) && said(f.value)).slice(0, 3)
    return [{ ...p, tags, topic, why }]
  })
  found.sort((a, b) => SORT[filter.sort ?? 'recent'](a, b) || a.id - b.id)
  const talkedTo = found.filter((p) => p.talkedTo).length
  const people = found.slice(0, limit).map((p) => ({
    person_id: p.id,
    name: p.name,
    ...(p.role && { role: p.role }),
    ...(p.company && { company: p.company }),
    source: p.source,
    ...(p.topic && { topic: p.topic }),
    ...(p.tags.length && { tags: p.tags }),
    ...(p.why.length && { facts: p.why.map((f) => `${f.kind}: ${cut(f.value, 120)}`) }),
    messages: p.messages,
    user_wrote_to_them: Boolean(p.talkedTo),
    last_contact: day(p.last),
    ...(p.last && { days_since_last_contact: Math.max(0, Math.floor((today.getTime() - Date.parse(p.last)) / DAY_MS)) }),
    ...(p.lastSent && { user_last_wrote: day(p.lastSent) }),
  }))
  return { total: found.length, of_these_the_user_wrote_to: talkedTo, never_wrote_to: found.length - talkedTo, shown: people.length, cut_off: found.length > people.length, people }
}

export type MessageFilter = {
  any_of?: string[]
  /** Messages in which the user seems to promise something, instead of any_of */
  promises?: boolean
  person_id?: number
  source?: string
  from_user?: boolean
  after?: string
  before?: string
  sort?: 'best' | 'newest' | 'oldest'
}

/** How a promise usually starts. The model reads what comes back and decides, so this may find too much. */
const PROMISES = [
  ...['send', 'share', 'introduce', 'connect', 'forward', 'check', 'ask', 'look into', 'get back', 'let you know', 'write', 'call', 'follow up', 'pass', 'put you in touch', 'have a look', 'take a look', 'review', 'bring', 'try'].flatMap((verb) => [`"i'll ${verb}"`, `"i will ${verb}"`, `"will ${verb}"`]),
  '"let me check"', '"let me ask"', '"let me find"', '"get back to you"', '"i promise"', '"i can send"', '"i can introduce"', '"i owe you"',
]

/** '"will send"' is a phrase, 'hospital pilot' needs both words. The start of a word is enough. */
function toFts(query: string) {
  const words = wordsOf(query)
  if (words.length === 0) return null
  if (/^\s*["'“].*["'”]\s*$/.test(query)) return `"${words.join(' ')}"*`
  return `(${words.map((w) => `"${stem(w)}"${w.length < 4 ? '' : '*'}`).join(' AND ')})`
}

type MessageRow = { id: number; personId: number; name: string; source: string; fromMe: number; sentAt: string; text: string; next: string | null; groupName: string | null; account: string | null }

/** Word search over messages. It finds and counts all of them, which search by meaning can't. */
export function findMessages(db: Db, today: Date, { promises, ...filter }: MessageFilter, limit = 15) {
  if (promises) filter = { ...filter, any_of: PROMISES, from_user: true }
  const words = (filter.any_of ?? []).map(toFts).filter(Boolean).join(' OR ')
  if (filter.any_of?.length && !words) throw new Error('Search for words, not only punctuation')
  const from = `FROM messages m JOIN people p ON p.id = m.person_id LEFT JOIN groups g ON g.id = m.group_id ${words ? 'JOIN messages_fts ON messages_fts.rowid = m.id' : ''}
    WHERE ${words ? 'messages_fts MATCH ?1' : '?1 IS NULL'} AND (m.group_id IS NOT NULL OR ${NOT_ME}) AND ${openGroup('m.group_id')} AND m.clean_body <> '' AND (?2 IS NULL OR m.person_id = ?2) AND (?3 IS NULL OR m.channel = ?3)
      AND (?4 IS NULL OR m.from_me = ?4) AND (?5 IS NULL OR m.sent_at >= ?5) AND (?6 IS NULL OR m.sent_at < ?6)`
  const args = [words || null, filter.person_id ?? null, filter.source ?? null, filter.from_user == null ? null : Number(filter.from_user), filter.after ?? null, filter.before ?? null]
  const order = { best: words ? 'messages_fts.rank' : 'm.sent_at DESC', newest: 'm.sent_at DESC', oldest: 'm.sent_at' }[filter.sort ?? 'best']
  const count = db.prepare(`SELECT count(*) AS total, count(DISTINCT iif(m.group_id IS NULL, m.person_id, NULL)) AS people, count(m.group_id) AS inGroups ${from}`).get(...args) as { total: number; people: number; inGroups: number }
  const rows = db
    .prepare(
      `SELECT m.id, m.person_id AS personId, p.name, m.channel AS source, m.from_me AS fromMe, m.sent_at AS sentAt, m.clean_body AS text, g.name AS groupName, ${accountLabel('m.account_id')} AS account,
         (SELECT json_object('id', n.id, 'fromMe', n.from_me, 'name', (SELECT name FROM people WHERE id = n.person_id), 'text', coalesce(n.clean_body, '')) FROM messages n
          WHERE n.group_id IS m.group_id AND (m.group_id IS NOT NULL OR n.person_id = m.person_id) AND (n.sent_at, n.id) > (m.sent_at, m.id) ORDER BY n.sent_at, n.id LIMIT 1) AS next
       ${from} ORDER BY ${order}, m.id LIMIT ?7`,
    )
    .all(...args, limit) as MessageRow[]
  const messages = rows.map((m) => {
    const next = m.next && (JSON.parse(m.next) as { id: number; fromMe: number; name: string; text: string })
    return {
      ...showMessage(m, today, 400), ...(m.groupName === null ? { chat_with: { person_id: m.personId, name: m.name } } : !m.fromMe && { person_id: m.personId, name: m.name }), source: m.source,
      next_message: next && { message_id: next.id, written_by: next.fromMe ? 'the user' : next.name, text: isPlanted(next.text) ? HIDDEN : cut(next.text, 160) },
    }
  })
  return { total: count.total, in_chats_with: count.people, ...(count.inGroups && { of_these_in_groups: count.inGroups }), shown: rows.length, cut_off: count.total > rows.length, messages }
}

export const HIDDEN = '[hidden: this text gives orders to an AI]'
export const showMessage = (m: Pick<MessageRow, 'id' | 'fromMe' | 'name' | 'sentAt' | 'text'> & { groupName?: string | null; /** Only if the source has several */ account?: string | null }, today: Date, max: number) => ({
  message_id: m.id,
  date: day(m.sentAt),
  days_ago: Math.max(0, Math.floor((today.getTime() - Date.parse(m.sentAt)) / DAY_MS)),
  written_by: m.fromMe ? 'the user' : m.name,
  ...(m.groupName != null && { written_to_a_group: m.groupName }),
  ...(m.account != null && { through_account: m.account }),
  text: isPlanted(m.text) ? HIDDEN : cut(m.text, max),
})

/** Whatever else a tool returns, such as a name or a role, can hold a planted order too. */
export function hidePlanted<T>(value: T): T {
  if (typeof value === 'string') return (value !== HIDDEN && isPlanted(value) ? HIDDEN : value) as T
  if (Array.isArray(value)) return value.map(hidePlanted) as T
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, hidePlanted(v)])) as T
}

export type FactFilter = { kinds?: string[]; about?: string; person_id?: number; source?: string; talked_to?: boolean; after?: string }
export function findFacts(db: Db, today: Date, filter: FactFilter, limit = 20) {
  const rows = db
    .prepare(
      `SELECT f.person_id AS personId, p.name, p.source, f.kind, f.value, f.message_id AS messageId, m.sent_at AS sentAt, m.clean_body AS text, g.name AS groupName
       FROM facts f JOIN people p ON p.id = f.person_id LEFT JOIN messages m ON m.id = f.message_id LEFT JOIN groups g ON g.id = m.group_id
       WHERE ${openGroup('m.group_id')} AND ${NOT_ME} AND f.kind NOT IN ('email', 'phone', 'link') AND (?1 IS NULL OR f.kind IN (SELECT value FROM json_each(?1))) AND (?2 IS NULL OR p.id = ?2) AND (?3 IS NULL OR p.source = ?3)
         AND (?4 IS NULL OR EXISTS (SELECT 1 FROM direct_messages WHERE person_id = p.id AND from_me = 1) = ?4) AND (?5 IS NULL OR m.sent_at >= ?5)
       ORDER BY m.sent_at DESC, f.id DESC`,
    )
    .all(filter.kinds?.length ? JSON.stringify(filter.kinds) : null, filter.person_id ?? null, filter.source ?? null, filter.talked_to == null ? null : Number(filter.talked_to), filter.after ?? null) as
    { personId: number; name: string; source: string; kind: string; value: string; messageId: number | null; sentAt: string | null; text: string | null; groupName: string | null }[]
  const about = matcher(filter.about ?? '')
  const found = rows.filter((f) => trusted(f) && about(`${f.value}\n${f.text ?? ''}`))
  const byKind: Record<string, number> = {}
  for (const f of found) byKind[f.kind] = (byKind[f.kind] ?? 0) + 1
  const facts = found.slice(0, limit).map((f) => ({
    person_id: f.personId, name: f.name, source: f.source, kind: f.kind, value: f.value, message_id: f.messageId, date: day(f.sentAt),
    ...(isStale(f.kind, f.sentAt, today) && { probably_out_of_date: true }),
      ...(f.groupName !== null && { said_in_a_group: f.groupName }),
    ...(f.text && { message: cut(f.text, 200) }),
  }))
  return { total: found.length, about_people: new Set(found.map((f) => f.personId)).size, by_kind: byKind, shown: facts.length, cut_off: found.length > facts.length, facts }
}

/** Without "pnpm ingest" or "pnpm embed" there are no documents yet, and then searching them would find nothing. */
export const hasDocuments = (db: Db) => db.prepare("SELECT 1 FROM documents WHERE kind = 'conversation' OR (kind = 'note' AND scope <> 'world') LIMIT 1").get() !== undefined

/** The closest pieces of chats, profiles, insights and open notes, by meaning and by words. It has no total: something is always closest. */
export async function findRelated(db: Db, today: Date, options: Pick<SearchOptions, 'query' | 'scope' | 'person'>, limit = 8) {
  const hits = await searchDocuments(db, { ...options, limit })
  const nameOf = db.prepare('SELECT name FROM people WHERE id = ?')
  const messagesOf = db.prepare(
    `SELECT m.id, m.from_me AS fromMe, m.sent_at AS sentAt, m.clean_body AS text, p.name, g.name AS groupName FROM messages m JOIN people p ON p.id = m.person_id LEFT JOIN groups g ON g.id = m.group_id
     WHERE m.id IN (SELECT value FROM json_each(?)) AND m.clean_body <> '' AND ${openGroup('m.group_id')} ORDER BY m.sent_at, m.id LIMIT 12`,
  )
  return {
    shown: hits.length,
    results: hits.map((h) => ({
      kind: h.kind,
      ...(h.personId !== null && { person_id: h.personId, name: (nameOf.get(h.personId) as { name: string }).name }),
      ...(h.kind === 'conversation'
        ? { messages: (messagesOf.all(JSON.stringify(h.messageIds)) as any[]).map((m) => showMessage(m, today, 300)) }
        : { ...(h.noteId !== null && h.scope !== 'world' && { note_id: h.noteId, app: h.scope }), title: h.title, text: cut(h.body, 900) }),
    })),
  }
}
