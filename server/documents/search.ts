import type { Db } from '../db.ts'
import type { Kind } from './build.ts'
import { createEmbedder, type Embedder } from './client.ts'
import { embedConfig } from './config.ts'
import { hasVectors, nearest } from './index-cache.ts'
import { hideNames, isSourceOn, maySeePerson } from '../ai/access.ts'
import { KeptPrivate } from '../ai/model-fetch.ts'
import { startTrace, type Trace } from '../tracing.ts'
import { cleaned } from './text.ts'

export type SearchOptions = {
  query: string
  scope?: string | null
  person?: number | string | null
  kinds?: Kind[] | null
  limit?: number
  /** More conditions on documents d, for the agents. Never from user input. */
  where?: string
}
export type Hit = {
  id: number
  kind: Kind
  scope: string | null
  personId: number | null
  groupId: number | null
  noteId: number | null
  title: string
  body: string
  snippet: string
  /** 1 if it is first by both words and meaning */
  score: number
  byWords: boolean
  byMeaning: boolean
  messageIds: number[]
  firstAt: string | null
  lastAt: string | null
}

/** Taken from each list before they are merged */
const CANDIDATES = 50
/** Reciprocal rank fusion with its usual constant. It needs only the order, as the two kinds of score can't be compared. */
const RANK_OFFSET = 60
/** A word in more than this share of the documents says nothing about any of them. */
const COMMON = 0.1
const SNIPPET_CHARS = 240
const QUERY_CHARS = 1_000
const QUERY_TIMEOUT_MS = 6_000

/** Two letters are enough here, for "AI" and "VC". Longer words also match with another ending. */
const wordsOf = (query: string) => [...new Set(query.toLowerCase().match(/[\p{L}\p{M}\p{N}]{2,}/gu))].slice(0, 20)
const stem = (word: string) => (word.length < 5 ? word : word.slice(0, Math.max(4, Math.floor(word.length * 0.7))))

/** The words that aren't everywhere, nor nowhere: all of them have to be in a text, so one that nobody ever wrote would hide the others. */
function telling(db: Db, terms: string[]) {
  const { n: all } = db.prepare('SELECT count(*) AS n FROM documents').get() as { n: number }
  const most = Math.max(3, all * COMMON)
  const count = db.prepare('SELECT count(*) AS n FROM documents_fts WHERE documents_fts MATCH ?')
  return terms.filter((t) => {
    const { n } = count.get(t) as { n: number }
    return n > 0 && n <= most
  })
}

/** The part of a document that has the most of the words, or else the longest, without its heading and marks. */
export function snippetOf(body: string, words: string[]) {
  const parts = body.replace(/^# .*\n*/, '').split(/\n\n(?=\*\*)/)
  const hits = (part: string) => words.filter((w) => part.toLowerCase().includes(stem(w))).length
  const best = parts.reduce((a, b) => ((hits(b) - hits(a) || b.length - a.length) > 0 ? b : a))
  const text = best.replace(/^\*\*(.*?)\*\* \d{4}-\d\d-\d\d$/m, '$1:').replace(/^> ?/gm, '').replace(/\*\*/g, '').replace(/^- /, '').replace(/\n- /g, '; ').replace(/\s+/g, ' ').trim()
  // Start near the first word, not at the top of a long message.
  const first = Math.min(...words.map((w) => text.toLowerCase().indexOf(stem(w))).filter((i) => i >= 0), text.length)
  const from = first < text.length && first > SNIPPET_CHARS * 0.7 ? text.lastIndexOf(' ', first - 60) + 1 : 0
  return `${from ? '…' : ''}${text.slice(from, from + SNIPPET_CHARS)}${text.length > from + SNIPPET_CHARS ? '…' : ''}`
}

/** Searches documents by words, and by meaning if given the query's vector. */
export function searchDocuments(db: Db, options: SearchOptions, embedder?: Pick<Embedder, 'model' | 'dimensions'>, vector?: Float32Array | null): Hit[] {
  const { query, scope = null, person = null, kinds = null, limit = 10, where = 'true' } = options
  const filter = `(?1 IS NULL OR d.scope = ?1) AND (?3 IS NULL OR d.kind IN (SELECT value FROM json_each(?3))) AND ${where}
    AND (?2 IS NULL OR d.person_id = ?2 OR d.insight_id IN (SELECT insight_id FROM insight_people WHERE person_id = ?2))`
  const args = [scope, person, kinds ? JSON.stringify(kinds) : null]
  const words = wordsOf(query)
  const terms = words.map((w) => (w.length < 5 ? `"${w}"` : `"${stem(w)}"*`))
  // On its own, any word will do and the rarest count most. Next to meaning, words are for names and exact
  // terms: a text that only shares a "who" or "need" would push out better ones.
  const fts = vector ? telling(db, terms).join(' AND ') : terms.join(' OR ')
  const ids = (sql: string, ...more: (string | number)[]) => (db.prepare(sql).all(...args, ...more) as { id: number }[]).map((r) => r.id)

  const byWords = fts
    ? ids(`SELECT d.id FROM documents_fts f JOIN ai_documents d ON d.id = f.rowid WHERE documents_fts MATCH ?4 AND ${filter} ORDER BY f.rank LIMIT ${CANDIDATES}`, fts)
    : []
  const everything = scope === null && person === null && !kinds && where === 'true'
  const byMeaning = embedder && vector
    ? nearest(db, embedder, vector, CANDIDATES, everything ? null : new Set(ids(`SELECT d.id FROM ai_documents d WHERE ${filter}`)))
    : []

  const scores = new Map<number, number>()
  for (const list of [byWords, byMeaning]) list.forEach((id, i) => scores.set(id, (scores.get(id) ?? 0) + (RANK_OFFSET + 1) / (RANK_OFFSET + 1 + i) / 2))
  const best = [...scores].sort((a, b) => b[1] - a[1]).slice(0, limit)
  const read = db.prepare(
    `SELECT id, kind, scope, person_id AS personId, group_id AS groupId, note_id AS noteId, title, body, first_at AS firstAt, last_at AS lastAt,
       (SELECT json_group_array(message_id) FROM document_messages WHERE document_id = d.id) AS messageIds FROM ai_documents d WHERE id = ?`,
  )
  const [inWords, inMeaning] = [new Set(byWords), new Set(byMeaning)]
  return best.flatMap(([id, score]) => {
    const row = read.get(id) as unknown as (Omit<Hit, 'messageIds'> & { messageIds: string }) | undefined
    return !row ? [] : { ...row, messageIds: JSON.parse(row.messageIds), snippet: snippetOf(row.body, words), score, byWords: inWords.has(id), byMeaning: inMeaning.has(id) }
  })
}

/** Search by meaning as it is set up now, or null if it isn't: no key, or "pnpm embed" never ran with this model. */
export function meaningSearch(db: Db, env = process.env) {
  const config = embedConfig(env)
  if (!config || !hasVectors(db, config)) return null
  return createEmbedder(config)
}

const asked = new Map<string, Float32Array>()
const MAX_ASKED = 200

/** The query's vector, or null if the service doesn't answer: words alone will do then. Contact details in it stay here. */
export async function embedQuery(embedder: Embedder, query: string, trace: Trace, options: { signal?: AbortSignal; usage?: { tokens: number; cost: number } } = {}) {
  const { signal, usage } = options
  const text = cleaned(query).slice(0, QUERY_CHARS)
  if (!/\p{L}{2}/u.test(text.replace(/\[\w+\]/g, ''))) return null
  const key = `${embedder.model} ${embedder.dimensions} ${text}`
  const known = asked.get(key)
  if (known) return known
  const call = trace.call({ model: embedder.model, input: text })
  try {
    const { vectors: [vector], tokens, cost } = await embedder.embed([text], { use: 'query', attempts: 1, timeout: QUERY_TIMEOUT_MS, signal })
    if (vector instanceof Error) throw vector
    call.done({ inputTokens: tokens, cost })
    if (usage) {
      usage.tokens += tokens
      usage.cost += cost
    }
    if (asked.size >= MAX_ASKED) asked.delete(asked.keys().next().value!)
    asked.set(key, vector)
    return vector
  } catch (err) {
    call.fail(err)
    if (signal?.aborted || err instanceof KeptPrivate) throw err
    console.warn('Searching by words only:', err instanceof Error ? err.message : err)
    return null
  }
}

/** Words and meaning if possible, otherwise words alone. */
export async function search(db: Db, options: SearchOptions, embedder = meaningSearch(db)) {
  const { query, scope, person } = options
  // There is nothing to find by meaning in what no model has read, so the question stays here as well.
  const closed = (scope != null && scope !== 'world' && !isSourceOn(db, scope)) || (person != null && !maySeePerson(db, person))
  if (!embedder || closed) return searchDocuments(db, options)
  const trace = startTrace('search', { stage: 'search', source: scope ?? 'all' })
  const vector = await embedQuery(embedder, hideNames(db)(query), trace).finally(() => trace.end())
  return searchDocuments(db, options, embedder, vector)
}
