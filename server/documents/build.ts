import { createHash } from 'node:crypto'
import { isPlanted } from '../agents/planted.ts'
import { isBusy } from '../busy.ts'
import { transaction, type Db } from '../db.ts'
import { SOURCES } from '../ingest/catalog.ts'
import { isPrivate, parseProps, tagsOf, type Props } from '../props.ts'
import { cleaned, estimateTokens, label, line, pieces, quote, safe } from './text.ts'

export type Kind = 'profile' | 'conversation' | 'insight' | 'note'
type Doc = {
  key: string
  kind: Kind
  scope: string | null
  personId?: number
  insightId?: number
  noteId?: number
  groupId?: number
  title: string
  /** Everything after the title, which becomes its heading. */
  text: string
  firstAt?: string
  lastAt?: string
  messageIds?: number[]
}

/** Long enough for a few turns of a chat, short enough to be about one thing. */
const CHUNK_CHARS = 2_000
/** A silence this long starts a new chunk, unless there is hardly anything in this one yet. */
const GAP_DAYS = 7
const MIN_CHARS = 400
/** The last message is repeated in the next chunk if it is short, so an answer keeps its question. */
const OVERLAP_CHARS = 300
const PROFILE_CHARS = 4_000
const DAY_MS = 86_400_000

export const NOT_ME = `NOT (p.source = 'manual' AND p.external_id IS 'me')`
/** The messages in a chat with somebody that the agents can read. For direct_messages m, never for groups. */
export const READABLE = `m.channel = p.source AND m.clean_body IS NOT NULL AND m.clean_body <> '' AND ${NOT_ME}`

export const sourceLabel = (source: string) => (Object.hasOwn(SOURCES, source) ? SOURCES[source].label : label(source.charAt(0).toUpperCase() + source.slice(1)))
export const day = (at: string) => at.slice(0, 10)
const period = (first: string, last: string) => (day(first) === day(last) ? day(first) : `${day(first)} to ${day(last)}`)
const hasWords = (text: string) => text.replace(/\[(?:code|blob|secret|hidden|email|phone)\]|https?:\/\/\S+|[^\p{L}]/gu, '').length >= 10

type MessageRow = { id: number; groupId: number | null; groupName: string | null; personId: number; name: string; source: string; fromMe: number; sentAt: string; text: string }
const speaker = (name: string) => `**${label(name)}** `
const chatWith = (name: string) => `Chat with ${label(name)} on `

type Piece = { id: number; key: string; at: string; words: string; block: string }

// All of these read from the ai_ views, because a document is made to be sent.

function* conversations(db: Db, id: number | null = null): Generator<Doc> {
  const rows = db
    .prepare(
      `SELECT m.id, NULL AS groupId, NULL AS groupName, p.id AS personId, p.name, p.source, m.from_me AS fromMe, m.sent_at AS sentAt, m.clean_body AS text
       FROM ai_direct_messages m JOIN ai_people p ON p.id = m.person_id WHERE (?1 IS NULL OR p.id = ?1) AND ${READABLE} ORDER BY p.id, coalesce(m.thread_at, m.sent_at), m.sent_at, m.id`,
    )
    .iterate(id) as Iterable<MessageRow>
  yield* chunks(rows)
}

/** What was said in groups. A document of its own, and never part of the chat with one of them. */
function* groupChats(db: Db, id: number | null = null): Generator<Doc> {
  const rows = db
    .prepare(
      `SELECT m.id, g.id AS groupId, g.name AS groupName, p.id AS personId, p.name, g.source, m.from_me AS fromMe, m.sent_at AS sentAt, m.clean_body AS text
       FROM ai_messages m JOIN ai_groups g ON g.id = m.group_id JOIN ai_people p ON p.id = m.person_id
       WHERE (?1 IS NULL OR g.id = ?1) AND m.clean_body <> '' ORDER BY g.id, coalesce(m.thread_at, m.sent_at), m.sent_at, m.id`,
    )
    .iterate(id) as Iterable<MessageRow>
  yield* chunks(rows)
}

/** Chats, cut where they went quiet or got long. Only the last chunk changes when new messages arrive. */
function* chunks(rows: Iterable<MessageRow>): Generator<Doc> {

  /** Any message of the chat */
  let chat: MessageRow | undefined
  let chunk: Piece[] = []
  let size = 0
  /** Whether the first piece is a repeat from the chunk before. */
  let repeats = false

  const finish = (): Doc[] => {
    if (!chat || !chunk.some((c) => hasWords(c.words))) return []
    // Replies come right after what they answer, so the last one here is not always the newest.
    const times = chunk.map((c) => c.at).sort()
    const [first, last] = [times[0], times.at(-1)!]
    const { groupId, groupName, personId, source } = chat
    const from = chunk[repeats ? 1 : 0].key
    return [{
      ...(groupId === null
        ? { key: `chat:${personId}:${from}`, personId, title: `${chatWith(chat.name)}${sourceLabel(source)}, ${period(first, last)}` }
        : { key: `group:${groupId}:${from}`, groupId, title: `Group ${label(groupName!)} on ${sourceLabel(source)}, ${period(first, last)}` }),
      kind: 'conversation', scope: source,
      text: chunk.map((c) => c.block).join('\n\n'),
      firstAt: first, lastAt: last, messageIds: [...new Set(chunk.map((c) => c.id))],
    }]
  }
  for (const row of rows) {
    if (!chat || row.groupId !== chat.groupId || (row.groupId === null && row.personId !== chat.personId)) {
      yield* finish()
      chat = row
      chunk = []
      size = 0
      repeats = false
    }
    // Checked as a whole, before cutting it could split the telling words.
    for (const [i, words] of pieces(safe(row.text), CHUNK_CHARS - 200).entries()) {
      const block = `${row.fromMe ? '**Me** ' : speaker(row.name)}${day(row.sentAt)}\n${quote(words)}`
      const piece = { id: row.id, key: i ? `${row.id}.${i}` : `${row.id}`, at: row.sentAt, words, block }
      const last = chunk.at(-1)
      const quiet = last !== undefined && Date.parse(row.sentAt) - Date.parse(last.at) > GAP_DAYS * DAY_MS
      if (last && (size + block.length > CHUNK_CHARS || (quiet && size >= MIN_CHARS))) {
        yield* finish()
        repeats = !quiet && last.block.length <= OVERLAP_CHARS
        chunk = repeats ? [last] : []
        size = repeats ? last.block.length : 0
      }
      chunk.push(piece)
      size += block.length
    }
  }
  yield* finish()
}

/** Properties that look like contact details or credentials, by name. The values are checked as well. */
const CONTACT_KEY = /mail|phone|mobile|\bcell\b|\btel\b|whatsapp|signal|address|contact|passw|secret|token|\bkey\b|\bpin\b|iban|passport/i

function propLines(props: Props) {
  return Object.entries(props).flatMap(([key, value]) => {
    if (key === 'tags' || CONTACT_KEY.test(key)) return []
    const text = Array.isArray(value) && value.every((v) => typeof v !== 'object') ? value.join(', ') : typeof value === 'object' ? JSON.stringify(value) : String(value)
    return text.trim() ? [`- ${line(key)}: ${line(text).slice(0, 300)}`] : []
  })
}

/** Who somebody is, one line per fact. Tags and properties stay out if one of them says #private. */
export function* profiles(db: Db, id: number | null = null): Generator<Doc> {
  const people = db
    .prepare(`SELECT p.id, p.name, p.source, p.role, p.company, p.props FROM ai_people p WHERE ${NOT_ME} AND (?1 IS NULL OR p.id = ?1) ORDER BY p.id`)
    .all(id) as { id: number; name: string; source: string; role: string | null; company: string | null; props: string }[]
  const facts = new Map<number, string[]>()
  const rows = db
    .prepare(
      `SELECT f.person_id AS personId, f.kind, f.value, m.sent_at AS sentAt, coalesce(m.clean_body, '') AS text
       FROM ai_facts f JOIN ai_people p ON p.id = f.person_id JOIN ai_messages m ON m.id = f.message_id AND m.channel = p.source
       WHERE f.kind NOT IN ('email', 'phone', 'link') AND (?1 IS NULL OR p.id = ?1) ORDER BY m.sent_at DESC, f.id DESC`,
    )
    .iterate(id) as Iterable<{ personId: number; kind: string; value: string; sentAt: string; text: string }>
  for (const f of rows) {
    if (isPlanted(f.text)) continue
    if (!facts.has(f.personId)) facts.set(f.personId, [])
    facts.get(f.personId)!.push(`- ${line(f.kind)}: ${line(f.value)} (${day(f.sentAt)})`)
  }

  for (const p of people) {
    const props = parseProps(p.props)
    const open = !isPrivate({ title: '', body: JSON.stringify(props), props })
    const tags = open ? tagsOf(props).map(line).filter(Boolean) : []
    const lines = [
      [p.role, p.company].flatMap((s) => line(s ?? '') || []).join(', '),
      ...(tags.length ? [`Tags: ${tags.join(', ')}`] : []),
      ...(open ? propLines(props) : []),
      ...(facts.get(p.id) ?? []),
    ].filter(Boolean)
    // Just a name is found by its name.
    if (lines.length === 0) continue
    yield {
      key: `person:${p.id}`, kind: 'profile', scope: p.source, personId: p.id,
      title: `${label(p.name)}, from ${sourceLabel(p.source)}`, text: pieces(lines.join('\n'), PROFILE_CHARS)[0],
    }
  }
}

/** What was found before, except what you dismissed. */
export function* insights(db: Db, id: number | null = null): Generator<Doc> {
  const rows = db
    .prepare(
      `SELECT i.id, i.person_id AS personId, i.title, i.body, i.created_at AS at, p.source,
         (SELECT json_group_array(q.name) FROM insight_people ip JOIN people q ON q.id = ip.person_id WHERE ip.insight_id = i.id) AS names,
         (SELECT json_group_array(message_id) FROM insight_messages WHERE insight_id = i.id) AS messageIds
       FROM ai_insights i LEFT JOIN ai_people p ON p.id = coalesce(i.person_id, (SELECT min(person_id) FROM insight_people WHERE insight_id = i.id))
       WHERE (?1 IS NULL OR i.id = ?1) AND i.props ->> '$.status' IS NOT 'dismissed' ORDER BY i.id`,
    )
    .all(id) as { id: number; personId: number | null; title: string; body: string; at: string; source: string | null; names: string; messageIds: string }[]
  for (const i of rows) {
    const about = (JSON.parse(i.names) as string[]).map(label).join(' and ')
    yield {
      key: `insight:${i.id}`, kind: 'insight', scope: i.source, personId: i.personId ?? undefined, insightId: i.id,
      title: `Insight: ${label(i.title)}`,
      text: [about && `About ${about}${i.source ? ` on ${sourceLabel(i.source)}` : ''}, ${day(i.at)}`, quote(pieces(cleaned(i.body), PROFILE_CHARS)[0] ?? '')].filter(Boolean).join('\n\n'),
      firstAt: i.at, lastAt: i.at, messageIds: JSON.parse(i.messageIds),
    }
  }
}

/** What you are working on, and what you wrote in other apps if their source is on. Only open ones, and never a private one. */
function* notes(db: Db, id: number | null = null): Generator<Doc> {
  const rows = db
    .prepare('SELECT id, scope, kind, title, body, props, created_at AS at FROM ai_notes WHERE NOT done AND (?1 IS NULL OR id = ?1) ORDER BY id')
    .all(id) as { id: number; scope: string; kind: string; title: string; body: string; props: string; at: string }[]
  for (const n of rows) {
    const props = parseProps(n.props)
    if (isPrivate({ title: n.title, body: n.body, props })) continue
    const tags = tagsOf(props).map(line).filter(Boolean)
    const mine = n.scope === 'world'
    // Of an imported one, its id and address in the app say nothing.
    const { path, due, edited } = props
    const about = [...(tags.length ? [`Tags: ${tags.join(', ')}`] : []), ...propLines(mine ? props : { ...(path != null && { path }), ...(due != null && { due }) })].join('\n')
    const texts = pieces(cleaned(n.body), CHUNK_CHARS)
    for (const [i, text] of (texts.length ? texts : ['']).entries())
      yield {
        key: i ? `note:${n.id}:${i}` : `note:${n.id}`, kind: 'note', scope: n.scope, noteId: n.id,
        title: mine ? `My ${label(n.kind)}: ${label(n.title)}` : `My ${n.kind === 'task' ? 'reminder' : 'note'} from ${sourceLabel(n.scope)}: ${label(n.title)}`, text: [about, text && quote(text)].filter(Boolean).join('\n\n'),
        firstAt: n.at, lastAt: !mine && typeof edited === 'string' ? edited : n.at,
      }
  }
}

const hashOf = (d: Doc) => createHash('sha256').update(JSON.stringify([d.kind, d.scope, d.personId ?? d.groupId, d.title, d.text, d.firstAt, d.lastAt, d.messageIds])).digest('base64url')

/** Stores what is new or different and removes what is no longer made. The rest keeps its vector. */
function store(db: Db, docs: Iterable<Doc>, existing: { key: string; hash: string }[]) {
  const old = new Map(existing.map((d) => [d.key, d.hash]))
  const upsert = db.prepare(`
    INSERT INTO documents (key, kind, scope, person_id, insight_id, note_id, title, body, hash, tokens, first_at, last_at, group_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (key) DO UPDATE SET scope = excluded.scope, person_id = excluded.person_id, title = excluded.title, body = excluded.body,
      hash = excluded.hash, tokens = excluded.tokens, first_at = excluded.first_at, last_at = excluded.last_at
    RETURNING id`)
  const unlink = db.prepare('DELETE FROM document_messages WHERE document_id = ?')
  const link = db.prepare('INSERT INTO document_messages VALUES (?, ?)')
  const remove = db.prepare('DELETE FROM documents WHERE key = ?')
  const result = { total: 0, changed: 0, removed: 0 }
  // First everything is made, then it is written, because nobody else can write from the first change on.
  const changed: { d: Doc; hash: string }[] = []
  for (const d of docs) {
    result.total++
    const hash = hashOf(d)
    if (old.get(d.key) !== hash) changed.push({ d, hash })
    old.delete(d.key)
  }
  result.changed = changed.length
  for (const { d, hash } of changed) {
    const body = d.text ? `# ${d.title}\n\n${d.text}` : `# ${d.title}`
    const stored = upsert.get(
      d.key, d.kind, d.scope, d.personId ?? null, d.insightId ?? null, d.noteId ?? null, d.title, body, hash, estimateTokens(body), d.firstAt ?? null, d.lastAt ?? null, d.groupId ?? null,
    ) as { id: number } | undefined
    // Kept away from AI a moment ago, see documents_ai_bi in migrations/012_ai_privacy.sql.
    if (!stored) continue
    const { id } = stored
    unlink.run(id)
    for (const message of d.messageIds ?? []) link.run(id, message)
  }
  for (const key of old.keys()) result.removed += Number(remove.run(key).changes)
  return result
}

/** Brings all documents up to date. Free, and nothing leaves this computer. */
export function buildDocuments(db: Db) {
  const build = () => {
    const all = function* () {
      yield* profiles(db)
      yield* conversations(db)
      yield* groupChats(db)
      yield* insights(db)
      yield* notes(db)
    }
    return store(db, all(), db.prepare('SELECT key, hash FROM documents').all() as { key: string; hash: string }[])
  }
  // With many messages this takes seconds, and mostly finds little to change. So others may write until there is something to store.
  // If they did, what was read is old, and SQLite refuses to go on.
  db.exec('BEGIN')
  try {
    const result = build()
    db.exec('COMMIT')
    return result
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK')
    if (!isBusy(err)) throw err
  }
  return transaction(db, build)
}

const ONE = { PERSON: [profiles, 'person_id', 'profile'], INSIGHT: [insights, 'insight_id', 'insight'], NOTE: [notes, 'note_id', 'note'], GROUP: [groupChats, 'group_id', 'conversation'] } as const

/** The same for one person's profile, insight, note or group, right after it changed. Call it in the same transaction as the change. */
export function rebuild(db: Db, what: keyof typeof ONE, id: number | bigint | string) {
  const [make, column, kind] = ONE[what]
  const existing = db.prepare(`SELECT key, hash FROM documents WHERE ${column} = ? AND kind = ?`).all(id, kind)
  store(db, make(db, Number(id)), existing as { key: string; hash: string }[])
  if (what === 'PERSON') renameInChats(db, Number(id))
}

/** Chats and groups have the name in them too. They are only made again if it is another one, as a long chat takes a while. */
function renameInChats(db: Db, id: number) {
  const person = db.prepare('SELECT name FROM ai_people WHERE id = ?').get(id) as { name: string } | undefined
  if (!person) return
  const chats = db.prepare("SELECT key, hash, title FROM documents WHERE person_id = ? AND kind = 'conversation'").all(id) as { key: string; hash: string; title: string }[]
  if (chats.some((c) => !c.title.startsWith(chatWith(person.name)))) store(db, conversations(db, id), chats)
  const groups = db
    .prepare(
      `SELECT DISTINCT d.group_id AS id FROM messages m JOIN document_messages x ON x.message_id = m.id JOIN documents d ON d.id = x.document_id
       WHERE m.person_id = ? AND NOT m.from_me AND m.group_id IS NOT NULL AND d.group_id IS NOT NULL AND NOT instr(d.body, ?)`,
    )
    .all(id, speaker(person.name)) as { id: number }[]
  for (const group of groups) rebuild(db, 'GROUP', group.id)
}
