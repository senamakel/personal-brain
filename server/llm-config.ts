const OPENROUTER = 'https://openrouter.ai/api/v1'

export type LlmConfig = {
  baseUrl: string
  model: string
  /** The only headers to send: nothing that identifies you or this app. */
  headers: Record<string, string>
  /** Extra request fields for this provider. */
  extraBody: Record<string, unknown>
}

/** Where to send LLM requests, or null if no key is configured. Works with any OpenAI-compatible API. */
export function llmConfig(env = process.env): LlmConfig | null {
  const baseUrl = (env.LLM_BASE_URL ?? OPENROUTER).replace(/\/+$/, '')
  const isOpenRouter = baseUrl === OPENROUTER
  // Never send the OpenRouter key to some other endpoint.
  const key = env.LLM_API_KEY ?? (isOpenRouter ? env.OPENROUTER_API_KEY : undefined)
  if (isOpenRouter && !key) return null
  return {
    baseUrl,
    model: env.LLM_MODEL ?? 'openai/gpt-oss-20b',
    headers: { 'content-type': 'application/json', ...(key && { authorization: `Bearer ${key}` }) },
    // Private chats: only use hosts that neither retain nor train on prompts.
    extraBody: isOpenRouter
      ? {
          reasoning: { effort: 'low' },
          provider: { data_collection: 'deny', zdr: true, require_parameters: true },
        }
      : {},
  }
}
