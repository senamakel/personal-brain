import type { SQLInputValue } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'
import { whenFree } from './busy.ts'
import { transaction, type Db } from './db.ts'
import { langfuseConfig } from './langfuse.ts'
import { Down, tracedCalls } from './usage.ts'
import { placeOf, reasonOf } from './usage-log.ts'

// Counting began with the Usage page. Whoever had Langfuse running before that has every earlier call in there, so they are copied
// over once, and the page shows them by day and model instead of as one total. Like model_calls, this takes numbers and names of models only.

const STAGES = ['extract', 'embed', 'search', 'agents', 'chat']
type Sums = { tokens: number; cost: number; messages: number; jobs: Set<number>; answers: Set<number> }

/** How many calls were copied, or null if there was nothing to do: no Langfuse, or it was done before. Throws if Langfuse can't be read. */
export async function restoreUsage(db: Db, env = process.env, now = new Date().toISOString()): Promise<number | null> {
  const config = langfuseConfig(env)
  if (!config || db.prepare('SELECT 1 FROM usage_restored').get()) return null
  const firstCounted = () => (db.prepare('SELECT min(at) AS at FROM model_calls').get() as { at: string | null }).at
  const rows: { source: string; personId: number | null; stage: string; at: string; values: SQLInputValue[] }[] = []
  const before = new Map<string, Sums>()
  const sums = (source: string) => {
    if (!before.has(source)) before.set(source, { tokens: 0, cost: 0, messages: 0, jobs: new Set(), answers: new Set() })
    return before.get(source)!
  }
  for await (const page of tracedCalls(config, firstCounted() ?? now)) {
    for (const o of page) {
      const { stage, source = 'unknown', costReported, personId, jobId, chatUsageId } = o.metadata ?? {}
      if (!STAGES.includes(stage)) continue
      const model = o.model || 'unknown'
      const [input, output] = [Number(o.usageDetails?.input ?? 0), Number(o.usageDetails?.output ?? 0)]
      const cost = String(costReported) === 'true' ? Number(o.totalCost ?? 0) : null
      const status = o.level === 'ERROR' ? 'failed' : o.level === 'WARNING' ? 'stopped' : 'done'
      const at = new Date(o.startTime).toISOString()
      // Only OpenRouter always says what a call cost. For the others the settings of today are the best guess.
      const place = cost !== null ? 'openrouter' : placeOf(stage, model, env)
      rows.push({ source, stage, at, personId: Number(personId) || null, values: [
        at, stage, o.name ?? 'unknown', model, place, source, o.traceId, input, output, cost,
        o.endTime ? Math.max(Date.parse(o.endTime) - Date.parse(o.startTime), 0) : 0, status, status === 'failed' ? reasonOf({ message: o.statusMessage ?? '' }) : null,
      ] })
      // Only these two are in the total from before.
      if (!jobId && !chatUsageId) continue
      const sum = sums(source)
      sum.tokens += input + output
      sum.cost += cost ?? 0
      if (jobId) sum.jobs.add(Number(jobId))
      if (chatUsageId) sum.answers.add(Number(chatUsageId))
    }
  }

  return whenFree(() => transaction(db, () => {
    // Another process may have been quicker, or a call may have been counted in the meantime.
    if (db.prepare('SELECT 1 FROM usage_restored').get()) return null
    const first = firstCounted()
    const fresh = rows.filter((r) => !first || r.at < first).sort((a, b) => (a.at < b.at ? -1 : 1))
    const insert = db.prepare(`
      INSERT INTO model_calls (at, stage, agent, model, place, source, run, input_tokens, output_tokens, cost, ms, status, reason, person_id, items)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT id FROM people WHERE id = ?), ?)`)
    // Langfuse wasn't told how many messages a call read, but the messages know when they were read.
    const read = db.prepare('SELECT count(*) AS n FROM messages WHERE person_id = ? AND channel = ? AND extracted_at >= datetime(?)')
    const counted = new Set<number>()
    for (const { source, stage, at, personId, values } of fresh) {
      let items = 0
      if (stage === 'extract' && personId && !counted.has(personId)) {
        counted.add(personId)
        items = (read.get(personId, source, at) as { n: number }).n
        sums(source).messages += items
      }
      insert.run(...values, personId, items)
    }
    const less = db.prepare(`UPDATE usage_before SET tokens = max(tokens - ?, 0), cost = max(cost - ?, 0), jobs = max(jobs - ?, 0), answers = max(answers - ?, 0), messages = max(messages - ?, 0) WHERE source = ?`)
    for (const [source, s] of before) less.run(s.tokens, s.cost, s.jobs.size, s.answers.size, s.messages, source)
    db.exec('DELETE FROM usage_before WHERE tokens = 0 AND jobs = 0 AND answers = 0 AND messages = 0')
    db.prepare('INSERT INTO usage_restored VALUES (?, ?)').run(now, fresh.length)
    return fresh.length
  }))
}

const PAUSE_MS = 60_000
const TRIES = 30
/** For the server: in the background, and again while Langfuse is still starting. It never stops anything else. */
export async function keepRestoring(db: Db, env = process.env, pause = PAUSE_MS) {
  for (let i = 0; i < TRIES && db.isOpen; i++) {
    try {
      const n = await restoreUsage(db, env)
      if (n) console.log(`Copied ${n.toLocaleString('en')} earlier model calls from Langfuse for the Usage page`)
      return
    } catch (err) {
      // Refused, or something unexpected: the next start tries again.
      if (!(err instanceof Down)) return console.warn('Could not copy earlier model calls from Langfuse:', err instanceof Error ? err.message : err)
    }
    await sleep(pause, undefined, { ref: false })
  }
}
