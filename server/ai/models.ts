import { tool } from 'langchain'
import { z } from 'zod'
import { createModel } from '../agents/model.ts'
import { createEmbedder } from '../documents/client.ts'
import { embedConfig } from '../documents/config.ts'
import { createExtractor } from '../ingest/llm.ts'
import { llmConfig, OPENROUTER } from '../llm-config.ts'

// For the Settings page: which models there are, and whether the chosen ones work. The lists are asked for without saying anything
// about you, and a test sends one made-up sentence.

export const USES = ['LLM', 'AGENT', 'CHAT', 'EMBED'] as const
export type Use = (typeof USES)[number]
export type Choice = {
  id: string
  name: string
  /** Dollars per million tokens, at the cheapest host. Null if unknown, as for a model of your own. */
  input: number | null
  output: number | null
  context: number | null
  hosts: { id: string; name: string }[]
  /** Why we suggest it */
  tip: string | null
}
type Endpoint = { model_id: string; model_name?: string; provider_name: string; tag: string; context_length?: number; supported_parameters?: string[]; pricing: { prompt: string; completion: string }; status?: number }

/** What our requests use. OpenRouter is told to refuse a host that lacks any of it, so there is no point in offering one. */
const NEEDS: Record<Use, string[]> = {
  LLM: ['temperature', 'max_tokens', 'reasoning', 'response_format'],
  AGENT: ['temperature', 'max_tokens', 'reasoning', 'tools'],
  CHAT: ['temperature', 'max_tokens', 'reasoning', 'tools'],
  EMBED: [],
}
/** Ones we have used for this ourselves, best first. See docs/chat.md for the chat. */
const TIPS: Record<Use, Record<string, string>> = {
  LLM: { 'z-ai/glm-5.3-flash': 'Good and cheap', 'openai/gpt-oss-20b': 'The default' },
  AGENT: { 'z-ai/glm-5.3-flash': 'Good and cheap' },
  CHAT: { 'qwen/qwen4-35b-a3b': 'The default, and the fastest in our test', 'deepseek/deepseek-v4.1-flash-1214': 'As good in our test, but dearer' },
  EMBED: { 'qwen/qwen3-embedding-8b': 'The default' },
}
const HOUR = 3_600_000
const TIMEOUT_MS = 15_000

async function getJson(url: string, headers: Record<string, string> = {}) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' })
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status })
  return (await res.json()) as { data?: any }
}

let zeroRetention: { at: number; list: Promise<{ hosts: Endpoint[]; embedding: Set<string> }> } | null = null
/** The hosts that keep nothing, the only ones ever used. Remembered for an hour. */
function openRouterList() {
  if (zeroRetention && Date.now() - zeroRetention.at < HOUR) return zeroRetention.list
  const list = Promise.all([getJson(`${OPENROUTER}/endpoints/zdr`), getJson(`${OPENROUTER}/embeddings/models`)]).then(([hosts, embedding]) => ({
    hosts: hosts.data as Endpoint[], embedding: new Set<string>(embedding.data.map((m: { id: string }) => m.id)),
  }))
  zeroRetention = { at: Date.now(), list }
  list.catch(() => (zeroRetention = null))
  return list
}

export function choicesFrom(endpoints: Endpoint[], embedding: Set<string>, use: Use): Choice[] {
  const found = new Map<string, Choice>()
  const perMillion = (price: string) => (Number.isFinite(Number(price)) ? Math.round(Number(price) * 1e9) / 1e3 : null)
  const least = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : Math.min(a, b))
  for (const e of endpoints) {
    if ((use === 'EMBED') !== embedding.has(e.model_id) || !NEEDS[use].every((p) => e.supported_parameters?.includes(p))) continue
    const host = { id: e.tag.split('/')[0], name: e.provider_name }
    const [input, output] = [perMillion(e.pricing.prompt), perMillion(e.pricing.completion)]
    const known = found.get(e.model_id)
    if (!known) {
      found.set(e.model_id, { id: e.model_id, name: e.model_name ?? e.model_id, input, output, context: e.context_length ?? null, hosts: [host], tip: TIPS[use][e.model_id] ?? null })
      continue
    }
    if (!known.hosts.some((h) => h.id === host.id)) known.hosts.push(host)
    Object.assign(known, { input: least(known.input, input), output: least(known.output, output), context: Math.max(known.context ?? 0, e.context_length ?? 0) || null })
  }
  const order = Object.keys(TIPS[use])
  const rank = (c: Choice) => (order.includes(c.id) ? order.indexOf(c.id) : order.length)
  return [...found.values()].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
}

/** The models to choose from for one use, at the service that is set. */
export async function listModels(use: Use, env = process.env): Promise<Choice[]> {
  const baseUrl = (use === 'EMBED' && env.EMBED_BASE_URL ? env.EMBED_BASE_URL : (env.LLM_BASE_URL ?? OPENROUTER)).replace(/\/+$/, '')
  if (baseUrl === OPENROUTER) {
    const { hosts, embedding } = await openRouterList()
    return choicesFrom(hosts, embedding, use)
  }
  const { headers } = (use === 'EMBED' ? embedConfig(env) : llmConfig(env, use)) ?? {}
  try {
    const { data } = await getJson(`${baseUrl}/models`, headers)
    return (Array.isArray(data) ? data : []).flatMap((m: { id?: unknown }) => (typeof m.id === 'string' ? [{ id: m.id, name: m.id, input: null, output: null, context: null, hosts: [], tip: null }] : []))
  } catch (err) {
    throw new Error(explain(err, baseUrl))
  }
}

/** What went wrong, for somebody who doesn't program. Never what the service said, except when nothing else is known. */
export function explain(err: unknown, baseUrl: string) {
  const { status, message = '', name } = err as { status?: number; message?: string; name?: string }
  const code = status ?? Number(/HTTP (\d{3})/.exec(message)?.[1])
  const host = URL.canParse(baseUrl) ? new URL(baseUrl).host : baseUrl
  const openRouter = baseUrl === OPENROUTER
  if (code === 403 && /budget|\blimit\b/i.test(message)) return 'The key has reached its spending limit.'
  if (code === 401 || code === 403) return 'The key was refused. Check that you copied all of it.'
  if (code === 402) return 'There is no credit left on this key.'
  if (code === 404) return openRouter ? 'No host that keeps nothing offers this model for this. Choose another one.' : `${host} doesn't have this model.`
  if (code === 429) return 'Too many requests right now. Try again in a minute.'
  if (code >= 500) return `${host} has a problem at the moment (HTTP ${code}). Try again, or choose another model.`
  if (name === 'TimeoutError' || /timed? ?out|abort/i.test(message)) return `${host} took too long to answer.`
  if (/fetch failed|connection error|ECONNREFUSED|redirect/i.test(message)) return `Nothing answers at ${host}. Is it running?`
  return message.slice(0, 200) || 'It failed, and did not say why.'
}

export type Tested = { ok: boolean; ms: number; message: string }
const TEST_MS = 60_000

/** Tries a model with the kind of request it will get. Costs a fraction of a cent. */
export async function testModel(use: Use, env = process.env): Promise<Tested> {
  const start = performance.now()
  const done = (ok: boolean, message: string) => ({ ok, ms: Math.round(performance.now() - start), message })
  const config = use === 'EMBED' ? embedConfig(env) : llmConfig(env, use)
  if (!config) return done(false, 'Add a key first.')
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('timed out')), TEST_MS)))
  try {
    return await Promise.race([late, attempt(use, env, done)])
  } catch (err) {
    return done(false, explain(err, config.baseUrl))
  } finally {
    clearTimeout(timer)
  }
}

async function attempt(use: Use, env: NodeJS.ProcessEnv, done: (ok: boolean, message: string) => Tested) {
  if (use === 'EMBED') {
    const { vectors: [vector] } = await createEmbedder(embedConfig(env)!).embed(['A made-up sentence about boats.'], { attempts: 1 })
    if (vector instanceof Error) throw vector
    return done(true, `Works. It gives ${vector.length.toLocaleString('en')} numbers for a text.`)
  }
  if (use === 'LLM') {
    const { facts } = await createExtractor(env)!.extract([{ sentAt: '2026-01-01T09:00:00Z', fromMe: false, text: 'I am looking for a designer for our new website, do you know anyone?' }])
    return facts.some((f) => f.kind === 'need') ? done(true, 'Works. It understood a made-up message.') : done(false, 'It answered, but missed what a made-up message was about. Better choose another model.')
  }
  const look = tool(async () => 'ok', { name: 'look_up_person', description: 'Looks up a person by name.', schema: z.object({ name: z.string() }) })
  const answer = await createModel(env, use)!.bindTools([look]).invoke('Look up the person called Ada.')
  return answer.tool_calls?.some((c) => c.name === 'look_up_person') ? done(true, 'Works, and it can look things up.') : done(false, "It answered, but didn't use the tool it was given, which this needs. Choose another model.")
}

/** Whether OpenRouter takes the key, and what it can still spend. */
export async function checkKey(env = process.env): Promise<Tested> {
  const start = performance.now()
  const done = (ok: boolean, message: string) => ({ ok, ms: Math.round(performance.now() - start), message })
  const key = env.OPENROUTER_API_KEY
  if (!key) return done(false, 'Add a key first.')
  const headers = { authorization: `Bearer ${key}` }
  try {
    const { data } = await getJson(`${OPENROUTER}/key`, headers)
    if (typeof data?.limit_remaining === 'number') return done(true, `The key works. It may still spend $${data.limit_remaining.toFixed(2)}.`)
    const credit = await getJson(`${OPENROUTER}/credits`, headers).then(({ data }) => Number(data.total_credits) - Number(data.total_usage), () => NaN)
    return done(true, Number.isFinite(credit) ? `The key works. There is $${credit.toFixed(2)} of credit left.` : 'The key works.')
  } catch (err) {
    return done(false, explain(err, OPENROUTER))
  }
}
