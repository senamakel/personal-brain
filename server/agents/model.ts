import './no-tracing.ts'
import { ChatOpenAI } from '@langchain/openai'
import { llmConfig } from '../llm-config.ts'

const MAX_OUTPUT_TOKENS = 3_000

/** The chat model the agents use, or null if no key is configured. */
export function createModel(env = process.env, use: 'AGENT' | 'CHAT' = 'AGENT') {
  const config = llmConfig(env, use)
  if (!config) return null
  const { baseUrl, model, headers, extraBody } = config
  return new ChatOpenAI({
    model,
    temperature: 0,
    maxTokens: MAX_OUTPUT_TOKENS,
    maxRetries: 2,
    timeout: 90_000,
    streaming: use === 'CHAT',
    useResponsesApi: false,
    modelKwargs: extraBody,
    apiKey: 'unused', // or it would pick up OPENAI_API_KEY and send that
    configuration: {
      baseURL: baseUrl,
      // Replaces the SDK's own headers, which describe your machine and OpenAI account.
      fetch: (url, init) => fetch(url, { ...init, headers }),
    },
  })
}
