export const OPENROUTER = 'https://openrouter.ai/api/v1'

/** Whose settings to use, best first. */
const INHERITS = { LLM: ['LLM'], AGENT: ['AGENT', 'LLM'], CHAT: ['CHAT', 'AGENT', 'LLM'] } as const
/** The chat plans its own searches, which the small default model is not good at. See docs/chat.md. */
const CHAT_DEFAULT = 'qwen/qwen4-35b-a3b'

export type LlmConfig = {
  baseUrl: string
  model: string
  /** The only headers to send: nothing that identifies you or this app. */
  headers: Record<string, string>
  /** Extra request fields for this provider. */
  extraBody: Record<string, unknown>
}

/** Where to send LLM requests, or null if no key is configured. Works with any OpenAI-compatible API. */
export function llmConfig(env = process.env, use: 'LLM' | 'AGENT' | 'CHAT' = 'LLM'): LlmConfig | null {
  const baseUrl = (env.LLM_BASE_URL || OPENROUTER).replace(/\/+$/, '')
  const isOpenRouter = baseUrl === OPENROUTER
  // Never send the OpenRouter key to some other endpoint. An empty line in .env, such as LLM_API_KEY=, is the same as none.
  const key = env.LLM_API_KEY || (isOpenRouter ? env.OPENROUTER_API_KEY : undefined)
  if (isOpenRouter && !key) return null
  // The first one with a model decides. Hosts belong to a model, so they are never inherited without it.
  const from = INHERITS[use].find((name) => env[`${name}_MODEL`])
  const model = from && env[`${from}_MODEL`]
  const ownDefault = use === 'CHAT' && isOpenRouter
  const hosts = env[`${from ?? (ownDefault ? 'CHAT' : 'LLM')}_PROVIDER`]?.split(',').map((h) => h.trim()).filter(Boolean)
  return {
    baseUrl,
    model: model || (ownDefault ? CHAT_DEFAULT : 'openai/gpt-oss-20b'),
    headers: { 'content-type': 'application/json', ...(key && { authorization: `Bearer ${key}` }) },
    // ai/model-fetch.ts adds that only hosts may be used that neither retain nor train on prompts.
    extraBody: isOpenRouter
      ? {
          reasoning: { effort: 'low' },
          provider: { require_parameters: true, ...(hosts?.length && { only: hosts }) },
        }
      : {},
  }
}
