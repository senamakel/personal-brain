import { destinationOf, KeptPrivate, type Destination } from './ai/model-fetch.ts'
import { NO_BUDGET, refusalOf } from './ai/refusals.ts'
import type { SQLInputValue } from 'node:sqlite'
import type { Db } from './db.ts'
import { embedConfig } from './documents/config.ts'
import { llmConfig } from './llm-config.ts'
import { keepCalls, type FinishedCall, type TraceInfo } from './tracing.ts'

// Writes down every model call in our own database, so that the Usage page works for everybody, with or without Langfuse.
// It must never break or hold up what it counts: a call that can't be written now waits for the next one.

/** Why a call failed. The page says each in words. */
export type Reason = 'key' | 'money' | 'model' | 'refused' | 'busy' | 'slow' | 'service' | 'unreachable' | 'unusable'

/** Only what kind of problem it was: what a service says can repeat the text that it was sent. */
export function reasonOf(error: unknown): Reason {
  const { name = '', message = '', status, cause, problem, error: body } = (error ?? {}) as { name?: string; message?: string; status?: number; cause?: unknown; problem?: unknown; error?: unknown }
  const code = typeof status === 'number' ? status : Number(message.match(/\bHTTP (\d{3})\b/)?.[1] ?? 0)
  // A 400 and a 403 can be about the text, the model, the key or a spending limit.
  const refusal = problem === 'refused' ? 'input' : refusalOf(code, { error: body ?? message })
  if (code === 403 && refusal === 'everything' && ((body as { metadata?: { limit_source?: unknown } } | undefined)?.metadata?.limit_source || NO_BUDGET.test(message))) return 'money'
  if (code === 401 || (code === 403 && refusal === 'everything')) return 'key'
  if (code === 402) return 'money'
  if (code === 404) return 'model'
  if (code === 408 || code === 504) return 'slow'
  if (code === 429) return 'busy'
  if (code >= 500) return 'service'
  if (code >= 400) return refusal === 'everything' ? 'model' : 'refused'
  if (/timeout/i.test(name) || /timed out|timeout/i.test(message)) return 'slow'
  if (/fetch failed|ECONNREFUSED|ENOTFOUND|ECONNRESET|connection error|socket/i.test(`${message} ${(cause as Error | undefined)?.message ?? ''}`)) return 'unreachable'
  return 'unusable'
}
/** Stopping on purpose is no failure, and neither is that somebody was just made private. */
export const wasStopped = (error: unknown) => (error as Error)?.name === 'AbortError' || error instanceof KeptPrivate

const USES = { extract: 'LLM', agents: 'AGENT', chat: 'CHAT' } as const
/** Where a model runs, going by the settings at this moment. The agents and the chat also search by meaning, with the model for that. */
export function placeOf(stage: TraceInfo['stage'], model: string, env = process.env): Destination {
  try {
    const embed = embedConfig(env)
    const use = stage === 'embed' || stage === 'search' ? null : USES[stage]
    const url = !use || (embed?.model === model && llmConfig(env, use)?.model !== model) ? embed?.baseUrl : llmConfig(env, use)?.baseUrl
    return destinationOf(url ?? '')
  } catch {
    // Settings that can't be read don't matter here: whoever makes the call says so.
    return 'remote'
  }
}

/** Beyond this the oldest are given up, so that a database that stays locked can't fill the memory. */
const MOST_WAITING = 10_000
const RETRY_MS = 2_000

/** Starts writing down the calls of this process or thread. Returns a way to stop. */
export function recordUsage(db: Db, env = process.env) {
  // A person can be gone by the time their call is over.
  const insert = db.prepare(`
    INSERT INTO model_calls (at, stage, agent, model, place, source, run, person_id, items, input_tokens, output_tokens, cost, ms, status, reason)
    VALUES (?, ?, ?, ?, ?, ?, ?, (SELECT id FROM people WHERE id = ?), ?, ?, ?, ?, ?, ?, ?)`)
  const waiting: SQLInputValue[][] = []
  let retry: NodeJS.Timeout | undefined
  let warned = false
  const write = () => {
    clearTimeout(retry)
    retry = undefined
    try {
      while (waiting.length) {
        insert.run(...waiting[0])
        waiting.shift()
      }
    } catch (err) {
      if (!warned) console.warn('Could not write down what a model used yet:', err instanceof Error ? err.message : err)
      warned = true
      waiting.splice(0, Math.max(waiting.length - MOST_WAITING, 0))
      retry = setTimeout(write, RETRY_MS).unref()
    }
  }
  const whole = (n: number | undefined) => (Number.isFinite(n) && n! > 0 ? Math.round(n!) : 0)
  const add = ({ info, run, agent, model, startedAt, ms, result, error }: FinishedCall) => {
    const status = error === undefined ? 'done' : wasStopped(error) ? 'stopped' : 'failed'
    const place = placeOf(info.stage, model, env)
    // Only OpenRouter always says what it cost. From others, nothing and 0 both mean that nobody knows.
    const cost = Number.isFinite(result.cost) && (result.cost! > 0 || (result.cost === 0 && place === 'openrouter')) ? result.cost! : null
    waiting.push([
      new Date(startedAt).toISOString(), info.stage, agent, model, place, info.source, run, info.personId ?? null,
      whole(info.items), whole(result.inputTokens), whole(result.outputTokens), cost, whole(ms), status, status === 'failed' ? reasonOf(error) : null,
    ])
    write()
  }
  keepCalls({ add, flush: write })
  return () => {
    clearTimeout(retry)
    keepCalls(undefined)
  }
}
