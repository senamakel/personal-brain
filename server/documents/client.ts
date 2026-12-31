import { setTimeout as sleep } from 'node:timers/promises'
import { KeptPrivate, modelFetch } from '../ai/model-fetch.ts'
import { refusalOf } from '../ai/refusals.ts'
import type { EmbedConfig } from './config.ts'

export type Embedded = {
  /** In the order of the texts. A text the service refuses gets an error instead of a vector. */
  vectors: (Float32Array | Error)[]
  tokens: number
  cost: number
}
/** `use`: some models embed a question differently from the texts that answer it. */
type Options = { use?: 'document' | 'query'; attempts?: number; timeout?: number; signal?: AbortSignal }

/** The service says no to the request itself, so sending the same again is pointless. */
class Refused extends Error {
  /** For the Usage page, which gets only the error. */
  problem = 'refused' as const
}
/** This will fail for every text: a bad key, no credit, or a model nobody offers. */
export class Fatal extends Error {}

const ATTEMPTS = 5
const MAX_WAIT_MS = 60_000

/** Qwen's models expect the question in this form. It is part of the question only, so changing it needs no new vectors. */
const asQuery = (model: string, text: string) =>
  /qwen3-embedding/i.test(model) ? `Instruct: Given a search query, retrieve chat messages, people and notes that match its meaning\nQuery: ${text}` : text

/** Checks everything that could give a text the vector of another one, and scales each vector to length 1. */
function readVectors(data: unknown, count: number, dimensions?: number) {
  if (!Array.isArray(data) || data.length !== count) throw new Error(`Expected ${count} embeddings, got ${Array.isArray(data) ? data.length : 'none'}`)
  const vectors: Float32Array[] = []
  for (const { index, embedding } of data) {
    if (!Number.isInteger(index) || index < 0 || index >= count || vectors[index]) throw new Error(`Embeddings came back with a wrong index: ${index}`)
    if (!Array.isArray(embedding) || !embedding.every(Number.isFinite)) throw new Error('An embedding is not a list of numbers')
    if (embedding.length !== (dimensions ?? data[0].embedding.length))
      throw new Fatal(`Expected ${dimensions ?? data[0].embedding.length} dimensions, got ${embedding.length}. Set EMBED_DIMENSIONS to what the model gives.`)
    const length = Math.hypot(...embedding)
    if (!(length > 0)) throw new Error('An embedding is all zeros')
    vectors[index] = Float32Array.from(embedding, (x) => x / length)
  }
  return vectors
}

export function createEmbedder(config: EmbedConfig) {
  const { baseUrl, model, dimensions, isOpenRouter, headers, extraBody } = config

  async function request(texts: string[], { use = 'document', timeout = 60_000, signal }: Options): Promise<Embedded & { vectors: Float32Array[] }> {
    const limit = AbortSignal.timeout(timeout)
    const res = await modelFetch(`${baseUrl}/embeddings`, {
      method: 'POST',
      signal: signal ? AbortSignal.any([signal, limit]) : limit,
      headers,
      body: JSON.stringify({
        model,
        input: use === 'query' ? texts.map((t) => asQuery(model, t)) : texts,
        ...(dimensions && { dimensions }),
        ...(isOpenRouter && { input_type: `search_${use}` }),
        ...extraBody,
      }),
    })
    const text = await res.text()
    let body: any
    try {
      body = JSON.parse(text)
    } catch {
      body = {}
    }
    // Some errors come with a 200.
    const status = res.ok && body.error ? Number(body.error.code) || 500 : res.status
    if (status !== 200) {
      const message = `Embedding failed (HTTP ${status}): ${String(body.error?.message ?? text).slice(0, 300)}`
      const refusal = refusalOf(status, body.error ? body : text)
      if (refusal) throw refusal === 'everything' ? new Fatal(message) : new Refused(message)
      throw Object.assign(new Error(message), { wait: Number(res.headers.get('retry-after')) * 1000 || 0 })
    }
    return { vectors: readVectors(body.data, texts.length, dimensions), tokens: body.usage?.total_tokens ?? 0, cost: body.usage?.cost ?? 0 }
  }

  async function embed(texts: string[], options: Options = {}): Promise<Embedded> {
    const { attempts = ATTEMPTS, signal } = options
    for (let attempt = 1; ; attempt++) {
      try {
        return await request(texts, options)
      } catch (err) {
        if (err instanceof Fatal || err instanceof KeptPrivate || signal?.aborted) throw err
        if (err instanceof Refused) {
          if (texts.length === 1) return { vectors: [err], tokens: 0, cost: 0 }
          // One bad text fails them all, so look for it in halves.
          const half = Math.ceil(texts.length / 2)
          const [a, b] = [await embed(texts.slice(0, half), options), await embed(texts.slice(half), options)]
          return { vectors: [...a.vectors, ...b.vectors], tokens: a.tokens + b.tokens, cost: a.cost + b.cost }
        }
        if (attempt >= attempts) throw err
        const wait = Math.max((err as { wait?: number }).wait ?? 0, 1000 * 2 ** (attempt - 1) * (0.5 + Math.random()))
        await sleep(Math.min(wait, MAX_WAIT_MS), undefined, { signal })
      }
    }
  }
  return { model, dimensions, embed }
}
export type Embedder = ReturnType<typeof createEmbedder>
