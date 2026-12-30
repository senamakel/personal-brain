import type { Db } from '../db.ts'
import type { EmbedConfig } from './config.ts'

type Space = Pick<EmbedConfig, 'model' | 'dimensions'>
/** All vectors of one model, one after the other. */
type Index = { model: string; dimensions: number; version: number; ids: Int32Array; vectors: Float32Array }

const cache = new WeakMap<Db, Index>()

/** The stored vectors, kept in memory until this or another program changes them. Null if there are none for this model. */
function loadIndex(db: Db, space: Space): Index | null {
  const { n: version } = db.prepare('SELECT n FROM vectors_version').get() as { n: number }
  const dimensions = space.dimensions ?? (db.prepare('SELECT dimensions FROM vectors WHERE model = ? LIMIT 1').get(space.model) as { dimensions: number } | undefined)?.dimensions
  if (!dimensions) return null
  const cached = cache.get(db)
  if (cached?.version === version && cached.model === space.model && cached.dimensions === dimensions) return cached.ids.length ? cached : null

  const rows = db.prepare('SELECT document_id AS id, vector FROM vectors WHERE model = ? AND dimensions = ?').all(space.model, dimensions) as { id: number; vector: Uint8Array }[]
  const vectors = new Float32Array(rows.length * dimensions)
  const bytes = new Uint8Array(vectors.buffer)
  rows.forEach((r, i) => bytes.set(r.vector, i * dimensions * 4))
  const index = { model: space.model, dimensions, version, ids: Int32Array.from(rows, (r) => r.id), vectors }
  cache.set(db, index)
  return rows.length ? index : null
}

export const hasVectors = (db: Db, space: Space) =>
  db.prepare('SELECT 1 FROM vectors WHERE model = ?1 AND (?2 IS NULL OR dimensions = ?2) LIMIT 1').get(space.model, space.dimensions ?? null) !== undefined

/** The ids of the documents closest in meaning, best first. Compares all of them: with 20,000 that takes about 10 ms. */
export function nearest(db: Db, space: Space, query: Float32Array, limit: number, only: Set<number> | null = null) {
  const index = loadIndex(db, space)
  if (!index || index.dimensions !== query.length) return []
  const { ids, vectors, dimensions } = index
  const best: { id: number; score: number }[] = []
  for (let i = 0, at = 0; i < ids.length; i++, at += dimensions) {
    if (only && !only.has(ids[i])) continue
    let score = 0
    for (let d = 0; d < dimensions; d++) score += vectors[at + d] * query[d]
    if (best.length === limit && score <= best[limit - 1].score) continue
    if (best.length === limit) best.pop()
    const place = best.findIndex((b) => b.score < score)
    best.splice(place < 0 ? best.length : place, 0, { id: ids[i], score })
  }
  return best.map((b) => b.id)
}
