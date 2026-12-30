import { enqueueFor } from '../agents/queue.ts'
import { AS_IF_ON, hideNames, inheritPrivate, unchanged } from '../ai/access.ts'
import { checkedBy, KeptPrivate } from '../ai/model-fetch.ts'
import { transaction, type Db } from '../db.ts'
import { startTrace } from '../tracing.ts'
import { CLEAN_VERSION, compact, toMarkdown } from './clean.ts'
import type { ChatLine, Extractor } from './llm.ts'
import { extractRules } from './rules.ts'
import { isSensitive } from './sensitive.ts'
import { importNotes } from './notes.ts'
import type { Batch } from './sources/types.ts'

const CHUNK_CHARS = 12_000
const MESSAGE_CHARS = 4_000
const RULES_BATCH = 1_000

const addFact = (db: Db) =>
  db.prepare('INSERT INTO facts (person_id, message_id, kind, value, origin) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING')

/** Stage 1: stores people and messages. Importing the same data again changes nothing. */
export function importBatch(db: Db, batch: Batch) {
  return transaction(db, () => {
    const count = (table: 'people' | 'messages') =>
      (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n
    const before = { people: count('people'), messages: count('messages') }
    const bySource = () => {
      const rows = db.prepare(`SELECT source, sum(kind = 'p') AS people, sum(kind = 'm') AS messages, sum(kind = 'n') AS notes FROM
        (SELECT source, 'p' AS kind FROM people UNION ALL SELECT channel, 'm' FROM messages UNION ALL SELECT scope, 'n' FROM notes) GROUP BY 1`).all()
      return new Map((rows as { source: string; people: number; messages: number; notes: number }[]).map((r) => [r.source, r]))
    }
    const old = bySource()
    const { last } = db.prepare('SELECT coalesce(max(id), 0) AS last FROM people').get() as { last: number }

    const upsertPerson = db.prepare(`
      INSERT INTO people (source, external_id, name, company, role, email) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (source, external_id) DO UPDATE SET
        name = excluded.name,
        company = coalesce(excluded.company, company),
        role = coalesce(excluded.role, role),
        email = coalesce(excluded.email, email)
      RETURNING id`)
    const findPerson = db.prepare('SELECT id FROM people WHERE source = ? AND external_id = ?')
    const insertMessage = db.prepare(`
      INSERT INTO messages (person_id, channel, external_id, from_me, body, sent_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (channel, external_id) DO NOTHING`)
    const rename = db.prepare(`
      UPDATE people SET external_id = ?1 WHERE source = ?2 AND external_id = ?3
        AND NOT EXISTS (SELECT 1 FROM people WHERE source = ?2 AND external_id = ?1)`)
    const addContact = db.prepare("INSERT INTO facts (person_id, kind, value, origin) VALUES (?, ?, ?, 'rule') ON CONFLICT DO NOTHING")
    // An edited message is cleaned and read again, and what was found in the old text goes.
    const edit = db.prepare(`
      UPDATE messages SET body = ?1, clean_body = NULL, extracted_at = NULL WHERE channel = ?2 AND external_id = ?3 AND body <> ?1 RETURNING id`)
    const forget = db.prepare('DELETE FROM facts WHERE message_id = ?')

    const me = (upsertPerson.get('manual', 'me', 'Me', null, null, null) as { id: number }).id
    const touched = new Set<number>()
    for (const p of batch.people) {
      for (const old of p.aliases ?? []) rename.run(p.id, p.source, old)
      const row = upsertPerson.get(p.source, p.id, p.name, p.company ?? null, p.role ?? null, p.email ?? null)
      const { id } = row as { id: number }
      touched.add(id)
      for (const phone of p.phones ?? []) addContact.run(id, 'phone', phone)
      for (const email of p.emails ?? []) addContact.run(id, 'email', email)
    }
    for (const m of batch.messages) {
      const person = findPerson.get(m.source, m.personId) as { id: number } | undefined
      if (!person) throw new Error(`Message ${m.id} refers to unknown ${m.source} person ${m.personId}`)
      touched.add(person.id)
      insertMessage.run(person.id, m.source, m.id, m.fromMe ? 1 : 0, m.body, m.sentAt)
      if (!m.replace) continue
      const edited = edit.get(m.body, m.source, m.id) as { id: number } | undefined
      if (edited) forget.run(edited.id)
    }
    inheritPrivate(db, last)
    const notes = importNotes(db, batch.notes ?? [])

    // Link everyone to me; more messages make a stronger tie (1 to about 5).
    const connect = db.prepare(`
      INSERT INTO connections (source_id, target_id, strength)
      SELECT ?1, ?2, 1 + log10(1 + count(*)) FROM messages WHERE person_id = ?2
      ON CONFLICT (source_id, target_id, kind) DO UPDATE SET strength = excluded.strength`)
    for (const id of touched) if (id !== me) connect.run(me, id)

    const added = [...bySource()].map(([source, now]) => {
      const { people, messages, notes } = old.get(source) ?? { people: 0, messages: 0, notes: 0 }
      return [source, { people: now.people - people, messages: now.messages - messages, notes: now.notes - notes }] as const
    })
    return { people: count('people') - before.people, messages: count('messages') - before.messages, notes, bySource: new Map(added) }
  })
}

/**
 * Stage 2: turns messages into clean Markdown and runs the rule-based extractors. Also redoes those cleaned
 * by older rules. That leaves extracted_at alone, so none of them is paid for twice.
 */
export function runRules(db: Db) {
  const pending = db.prepare('SELECT id, person_id, from_me, body FROM messages WHERE id > ? AND (clean_body IS NULL OR clean_version < ?) ORDER BY id LIMIT ?')
  const setClean = db.prepare('UPDATE messages SET clean_body = ?, clean_version = ? WHERE id = ?')
  const insertFact = addFact(db)
  // Found before the filter for one-time codes and bank messages existed.
  const forget = db.prepare('DELETE FROM facts WHERE message_id = ?')
  let messages = 0
  let facts = 0
  let last = 0
  for (;;) {
    const rows = pending.all(last, CLEAN_VERSION, RULES_BATCH) as { id: number; person_id: number; from_me: number; body: string }[]
    if (rows.length === 0) return { messages, facts }
    transaction(db, () => {
      for (const row of rows) {
        // An empty clean_body is one that no agent, chat, fact extractor or search document reads.
        const sensitive = isSensitive(row.body)
        if (sensitive) forget.run(row.id)
        const prose = sensitive ? '' : toMarkdown(row.body)
        // My own email or links say nothing about the other person.
        if (!row.from_me)
          for (const f of extractRules(prose))
            facts += Number(insertFact.run(row.person_id, row.id, f.kind, f.value, 'rule').changes)
        setClean.run(compact(prose), CLEAN_VERSION, row.id)
      }
    })
    messages += rows.length
    last = rows.at(-1)!.id
  }
}

type Pending = { id: number; personId: number; source: string; fromMe: number; sentAt: string; text: string }

/** Groups unprocessed messages into per-person chunks small enough for one request, latest conversations first. */
function pendingChunks(db: Db, source: string | null = null, asIfOn = false): Pending[][] {
  const rows = db
    .prepare(
      `SELECT id, person_id AS personId, channel AS source, from_me AS fromMe, sent_at AS sentAt, substr(clean_body, 1, ${MESSAGE_CHARS}) AS text
       FROM ${asIfOn ? AS_IF_ON : 'ai_messages'} WHERE extracted_at IS NULL AND clean_body IS NOT NULL AND (?1 IS NULL OR channel = ?1)
       ORDER BY max(sent_at) OVER (PARTITION BY person_id) DESC, person_id, sent_at, id`,
    )
    .iterate(source) as Iterable<Pending>
  const chunks: Pending[][] = []
  let size = 0
  for (const row of rows) {
    const current = chunks.at(-1)
    if (!current || current[0].personId !== row.personId || size + row.text.length > CHUNK_CHARS) {
      chunks.push([row])
      size = row.text.length
    } else {
      current.push(row)
      size += row.text.length
    }
  }
  return chunks
}

/** Whether a chunk has any real words from the other person. */
const worthReading = (chunk: Pending[]) =>
  chunk.filter((m) => !m.fromMe).map((m) => m.text.replace(/\[(?:code|blob|secret)\]|https?:\/\/\S+|[^\p{L}]/gu, '')).join('').length >= 15

/** What stage 3 would send if it ran now, or if this source were switched on. A token is about four characters. */
export function estimateLlm(db: Db, source: string | null = null, asIfOn = false) {
  const chunks = pendingChunks(db, source, asIfOn).filter(worthReading)
  const messages = chunks.flat()
  const PROMPT_CHARS = 2_000
  const LINE_CHARS = 25 // number, date and sender
  const chars = messages.reduce((sum, m) => sum + m.text.length + LINE_CHARS, 0) + chunks.length * PROMPT_CHARS
  return { requests: chunks.length, messages: messages.length, tokens: Math.ceil(chars / 4) }
}

export type ExtractOptions = {
  /** Only messages from this one */
  source?: string
  /** Most LLM requests to make. */
  limit?: number
  concurrency?: number
  onProgress?: (done: number, total: number) => void
}

/** Stage 3: asks the LLM for facts. Failed chunks stay pending, so running again resumes. */
export async function runLlm(db: Db, extractor: Extractor, options: ExtractOptions = {}) {
  const { source = null, limit = Infinity, concurrency = 6, onProgress } = options
  const insertFact = addFact(db)
  const markDone = db.prepare('UPDATE messages SET extracted_at = CURRENT_TIMESTAMP WHERE id = ?')

  const all = pendingChunks(db, source)
  const useful = all.filter(worthReading)
  transaction(db, () => {
    for (const chunk of all) if (!worthReading(chunk)) for (const m of chunk) markDone.run(m.id)
  })

  const queue = useful.slice(0, limit)
  /** The queue was read when the run started, and a big one takes hours. */
  const readable = db.prepare('SELECT count(*) AS n FROM ai_messages WHERE id IN (SELECT value FROM json_each(?))')
  const mayRead = (chunk: Pending[]) => (readable.get(JSON.stringify(chunk.map((m) => m.id))) as { n: number }).n === chunk.length
  const result = { requests: queue.length, facts: 0, failed: 0, /** Kept away from AI while this ran */ dropped: 0, remaining: 0, tokens: 0, cost: 0, error: '' }
  let next = 0
  let done = 0
  let stop = false
  const worker = async () => {
    while (!stop && next < queue.length) {
      const chunk = queue[next++]
      const check = unchanged(db)
      if (!mayRead(chunk)) {
        result.dropped++
        onProgress?.(++done, queue.length)
        continue
      }
      const hide = hideNames(db)
      const lines: ChatLine[] = chunk.map((m) => ({ fromMe: Boolean(m.fromMe), sentAt: m.sentAt, text: hide(m.text) }))
      const { source, personId } = chunk[0]
      const trace = startTrace('fact-extractor', { stage: 'extract', source, personId })
      try {
        const { facts, tokens, cost } = await checkedBy(check, () => extractor.extract(lines, trace))
        trace.end()
        result.tokens += tokens
        result.cost += cost
        transaction(db, () => {
          // It was on its way when you kept this person private. Nothing of it is stored.
          if (!mayRead(chunk)) return void result.dropped++
          for (const f of facts) {
            const { personId, id } = chunk[f.line]
            const { changes } = insertFact.run(personId, id, f.kind, f.value, extractor.model)
            result.facts += Number(changes)
            if (changes) enqueueFor(db, personId, f.kind)
          }
          for (const m of chunk) markDone.run(m.id)
        })
      } catch (err) {
        trace.end(err)
        if (err instanceof KeptPrivate) {
          // Stopped before a retry. Looks again whether it was about this chat.
          queue.push(chunk)
          continue
        }
        result.failed++
        result.error ||= err instanceof Error ? err.message : String(err)
        // A bad key or model name will fail every time, so don't work through the queue.
        if ((err as { fatal?: boolean })?.fatal) stop = true
      }
      onProgress?.(++done, queue.length)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker))
  result.remaining = pendingChunks(db, source).length
  return result
}
