import { transaction, type Db } from '../db.ts'
import { hideNames } from '../ai/access.ts'
import { checkedBy, KeptPrivate } from '../ai/model-fetch.ts'
import { startTrace } from '../tracing.ts'
import { Fatal, type Embedder } from './client.ts'
import type { EmbedConfig } from './config.ts'

/** Most models and hosts take this much at once. OpenRouter counts the whole batch against the model's context, 8K for some. */
const BATCH = { texts: 64, tokens: 6_000 }

const MAX_FAILED_BATCHES = 4

type Space = Pick<EmbedConfig, 'model' | 'dimensions'>
type Waiting = { id: number; hash: string; tokens: number; scope: string | null }

/** Takes ?1 model and ?2 dimensions. Vectors of another model or length are as good as none. */
const EMBEDDED = 'EXISTS (SELECT 1 FROM vectors v WHERE v.document_id = d.id AND v.model = ?1 AND (?2 IS NULL OR v.dimensions = ?2))'
const args = (space: Space | null) => [space?.model ?? null, space?.dimensions ?? null]

/** Documents without a vector, newest first within each source, so that a request is about one source only. */
const waiting = (db: Db, space: Space, source: string | null = null) =>
  db.prepare(`SELECT id, hash, tokens, scope FROM ai_documents d WHERE NOT ${EMBEDDED} AND (?3 IS NULL OR scope = ?3) ORDER BY scope, last_at DESC, id`).all(...args(space), source) as Waiting[]

export type DocumentCount = { scope: string | null; documents: number; vectors: number; tokens: number; waitingTokens: number }

/** Per source. Without a configured model, no document has a vector we can use. */
export const countDocuments = (db: Db, space: Space | null) =>
  db
    .prepare(
      `SELECT scope, count(*) AS documents, sum(done) AS vectors, sum(tokens) AS tokens, sum(CASE WHEN done THEN 0 ELSE tokens END) AS waitingTokens
       FROM (SELECT scope, tokens, ${EMBEDDED} AS done FROM documents d) GROUP BY scope ORDER BY documents DESC`,
    )
    .all(...args(space)) as DocumentCount[]

function batches(rows: Waiting[]) {
  const out: Waiting[][] = []
  let tokens = 0
  for (const row of rows) {
    const batch = out.at(-1)
    if (!batch || batch[0].scope !== row.scope || batch.length >= BATCH.texts || tokens + row.tokens > BATCH.tokens) {
      out.push([row])
      tokens = row.tokens
    } else {
      batch.push(row)
      tokens += row.tokens
    }
  }
  return out
}

export type EmbedOptions = { /** Only documents from this one */ source?: string; limit?: number; concurrency?: number; onProgress?: (done: number, total: number) => void }

/** Embeds what is new or changed. Every batch is saved as it arrives, so stopping halfway loses nothing. */
export async function embedDocuments(db: Db, embedder: Embedder, options: EmbedOptions = {}) {
  const { source, limit = Infinity, concurrency = 4, onProgress } = options
  const { model } = embedder
  const queue = waiting(db, embedder, source).slice(0, limit)
  const todo = batches(queue)
  const result = { saved: 0, failed: 0, skipped: 0, tokens: 0, cost: 0, error: '' }
  // Without a fixed length, new vectors have to match the ones that are there.
  const known = db.prepare('SELECT dimensions FROM vectors WHERE model = ? LIMIT 1').get(model) as { dimensions: number } | undefined
  let dimensions = embedder.dimensions ?? known?.dimensions

  const read = db.prepare('SELECT body FROM ai_documents WHERE id = ? AND hash = ?')
  // Only if the text is still the one we sent. A note may have become private in the meantime.
  const save = db.prepare(`
    INSERT INTO vectors (document_id, model, dimensions, vector) SELECT id, ?3, ?4, ?5 FROM ai_documents WHERE id = ?1 AND hash = ?2
    ON CONFLICT (document_id) DO UPDATE SET model = excluded.model, dimensions = excluded.dimensions, vector = excluded.vector`)

  let next = 0
  let stop = false
  let failedInARow = 0
  const fail = (err: unknown, count: number) => {
    result.failed += count
    result.error ||= err instanceof Error ? err.message : String(err)
    if (err instanceof Fatal) stop = true
  }
  const worker = async () => {
    while (!stop && next < todo.length) {
      const batch = todo[next++]
      const hide = hideNames(db)
      // Read just before sending, for the same reason.
      const texts = batch.flatMap((d) => {
        const row = read.get(d.id, d.hash) as { body: string } | undefined
        return row ? [{ ...d, body: hide(row.body) }] : []
      })
      result.skipped += batch.length - texts.length
      if (texts.length === 0) continue
      const trace = startTrace('embedder', { stage: 'embed', source: batch[0].scope ?? 'none' })
      // The ids are enough: the texts are in this database, and a copy in every trace would be a lot.
      const call = trace.call({ model, input: { documents: texts.map((t) => t.id) } })
      try {
        // Also before a retry, which can be a minute later.
        const check = () => {
          if (texts.some((t) => !read.get(t.id, t.hash))) throw new KeptPrivate()
        }
        const { vectors, tokens, cost } = await checkedBy(check, () => embedder.embed(texts.map((t) => t.body)))
        call.done({ inputTokens: tokens, cost })
        result.tokens += tokens
        result.cost += cost
        const lengths = vectors.flatMap((v) => (v instanceof Error ? [] : v.length))
        dimensions ??= lengths[0]
        const odd = lengths.find((n) => n !== dimensions)
        if (odd) throw new Fatal(`${model} gave ${odd} dimensions, but the others have ${dimensions}. To change that, set EMBED_DIMENSIONS.`)
        transaction(db, () => {
          vectors.forEach((v, i) => {
            if (v instanceof Error) return
            const { changes } = save.run(texts[i].id, texts[i].hash, model, v.length, new Uint8Array(v.buffer, v.byteOffset, v.byteLength))
            if (changes) result.saved++
            else result.skipped++
          })
        })
        const refused = vectors.filter((v) => v instanceof Error)
        if (refused.length) fail(refused[0], refused.length)
        failedInARow = lengths.length ? 0 : failedInARow + 1
      } catch (err) {
        call.fail(err)
        if (err instanceof KeptPrivate) {
          // The others in this batch still want their vector.
          todo.push(texts)
          continue
        }
        fail(err, texts.length)
        failedInARow++
      } finally {
        trace.end()
      }
      // The service is down or wants something else. The rest can wait for the next run.
      if (failedInARow >= MAX_FAILED_BATCHES) stop = true
      onProgress?.(result.saved + result.failed + result.skipped, queue.length)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, todo.length) }, worker))
  return { ...result, remaining: waiting(db, embedder, source).length }
}
