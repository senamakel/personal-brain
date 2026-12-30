import { OPENROUTER } from '../llm-config.ts'

const DEFAULT_MODEL = 'qwen/qwen3-embedding-8b'
/** It gives 4096 numbers per text. The first 1024 find nearly as much in a quarter of the memory. */
const DEFAULT_DIMENSIONS = 1024

export type EmbedConfig = {
  baseUrl: string
  model: string
  /** Undefined takes whatever length the model gives. */
  dimensions?: number
  isOpenRouter: boolean
  headers: Record<string, string>
  extraBody: Record<string, unknown>
}

/** Where to send texts to be embedded, or null if no key is configured. */
export function embedConfig(env = process.env): EmbedConfig | null {
  const trim = (url: string) => url.replace(/\/+$/, '')
  const llmUrl = trim(env.LLM_BASE_URL || OPENROUTER)
  // Whoever moved the LLM to their own computer doesn't expect this to go anywhere else.
  const baseUrl = trim(env.EMBED_BASE_URL || llmUrl)
  const isOpenRouter = baseUrl === OPENROUTER
  // A key only goes to the service it is for.
  const key = env.EMBED_API_KEY || (baseUrl === llmUrl && env.LLM_API_KEY) || (isOpenRouter && env.OPENROUTER_API_KEY) || undefined
  if (isOpenRouter && !key) return null
  const model = env.EMBED_MODEL || DEFAULT_MODEL
  const dimensions = env.EMBED_DIMENSIONS ? Number(env.EMBED_DIMENSIONS) : model === DEFAULT_MODEL ? DEFAULT_DIMENSIONS : undefined
  if (dimensions !== undefined && !(Number.isInteger(dimensions) && dimensions > 0)) throw new Error('EMBED_DIMENSIONS must be a positive whole number')
  const hosts = env.EMBED_PROVIDER?.split(',').map((h) => h.trim()).filter(Boolean)
  return {
    baseUrl,
    model,
    dimensions,
    isOpenRouter,
    headers: { 'content-type': 'application/json', ...(key && { authorization: `Bearer ${key}` }) },
    // Private chats: only use hosts that neither retain nor train on them.
    extraBody: isOpenRouter ? { provider: { data_collection: 'deny', zdr: true, require_parameters: true, ...(hosts?.length && { only: hosts }) } } : {},
  }
}
