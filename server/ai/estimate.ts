import type { Db } from '../db.ts'
import { embedConfig } from '../documents/config.ts'
import { estimateLlm } from '../ingest/pipeline.ts'
import { llmConfig } from '../llm-config.ts'
import { AS_IF_ON } from './access.ts'
import { destinationOf } from './model-fetch.ts'

/** Dollars per million tokens on OpenRouter for the models used unless you choose others. From its public list, 30 December 2026. */
const PRICES: Record<string, { input: number; output: number }> = {
  'openai/gpt-oss-20b': { input: 0.03, output: 0.13 },
  'qwen/qwen3-embedding-8b': { input: 0.01, output: 0 },
}
/** Mostly the few facts found, and some reasoning. */
const ANSWER_TOKENS = 400
/** What one agent job costs with the default model, see docs/guide.md. */
const JOB_COST = 0.0003

const priceOf = (config: { baseUrl: string; model: string } | null) =>
  !config ? undefined : destinationOf(config.baseUrl) === 'local' ? { input: 0, output: 0 } : destinationOf(config.baseUrl) === 'openrouter' && Object.hasOwn(PRICES, config.model) ? PRICES[config.model] : undefined

/**
 * What the models would get from a source if it were switched on, and roughly what that costs. Counted here, from what is
 * in the database. Without what was read already and without the people you keep private.
 */
export function estimateSource(db: Db, source: string, env = process.env) {
  const extract = estimateLlm(db, source, true)
  // Making the real documents takes several seconds for a big source, so this adds up their parts: the texts, and a name and date for each message.
  const written = db
    .prepare(
      `SELECT count(*) AS messages, count(DISTINCT person_id) AS people, coalesce(sum(length(clean_body)), 0) AS chars,
         count(DISTINCT CASE WHEN from_me = 0 AND group_id IS NULL AND person_id NOT IN (SELECT person_id FROM jobs WHERE status = 'done') THEN person_id END) AS wrote
       FROM ${AS_IF_ON} WHERE channel = ? AND clean_body <> ''`,
    )
    .get(source) as { messages: number; people: number; chars: number; wrote: number }
  const { people } = db.prepare("SELECT count(*) AS people FROM people WHERE source = ? AND NOT ai_private AND external_id IS NOT 'me'").get(source) as { people: number }
  // One that is only with people of another source counts if that one is on already.
  const { events } = db
    .prepare(
      `SELECT count(*) AS events FROM events e WHERE source = ?1 AND EXISTS (SELECT 1 FROM event_people x JOIN people p ON p.id = x.person_id
         WHERE x.event_id = e.id AND NOT p.ai_private AND (p.source = ?1 OR p.id IN (SELECT id FROM ai_people)))`,
    )
    .get(source) as { events: number }
  // As in documents/build.ts: every piece of a page has a heading.
  const { notes, noteChars } = db
    .prepare("SELECT count(*) AS notes, coalesce(sum(n + 60 * (1 + n / 2000)), 0) AS noteChars FROM (SELECT length(title) + length(body) AS n FROM notes WHERE scope = ? AND scope <> 'world' AND NOT ai_private AND NOT done)")
    .get(source) as { notes: number; noteChars: number }
  const embedded = db.prepare('SELECT coalesce(sum(tokens), 0) AS tokens FROM ai_documents WHERE scope = ? AND id IN (SELECT document_id FROM vectors)').get(source) as { tokens: number }
  const embedTokens = Math.max(0, Math.ceil((written.chars + written.messages * 32 + noteChars) / 2.3 + people * 20) - embedded.tokens)

  const [llm, embed] = [llmConfig(env), embedConfig(env)]
  const [read, vector, agent] = [priceOf(llm), priceOf(embed), priceOf(llmConfig(env, 'AGENT'))]
  const agentCost = agent && (agent.input === 0 ? 0 : JOB_COST)
  const cost =
    read && vector && agentCost !== undefined
      ? (extract.tokens * read.input + extract.requests * ANSWER_TOKENS * read.output + embedTokens * vector.input) / 1e6 + written.wrote * agentCost
      : null
  return { people, messages: written.messages, events, notes, unread: extract.messages, readTokens: extract.tokens, embedTokens, tokens: extract.tokens + embedTokens, jobs: written.wrote, cost }
}

/** Where each kind of request goes, as it is set up now. */
export function destinations(env = process.env) {
  const of = (use: string, config: { baseUrl: string; model: string } | null) =>
    config ? [{ use, model: config.model, host: URL.canParse(config.baseUrl) ? new URL(config.baseUrl).host : config.baseUrl, kind: destinationOf(config.baseUrl) }] : []
  return [
    ...of('Finding facts', llmConfig(env)),
    ...of('Search by meaning', embedConfig(env)),
    ...of('Agents', llmConfig(env, 'AGENT')),
    ...of('Chat', llmConfig(env, 'CHAT')),
  ]
}
