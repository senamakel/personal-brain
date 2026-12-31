import { setTimeout as sleep } from 'node:timers/promises'
import { parentPort, workerData } from 'node:worker_threads'
import { KeptPrivate } from '../ai/model-fetch.ts'
import { refusalOf } from '../ai/refusals.ts'
import { isBusy, whenFree } from '../busy.ts'
import { openDb } from '../db.ts'
import { llmConfig } from '../llm-config.ts'
import { flushTraces, startTrace, startTracing } from '../tracing.ts'
import { recordUsage } from '../usage-log.ts'
import { runJob } from './agents.ts'
import { saveInsight } from './insights.ts'
import { createModel } from './model.ts'
import { scopeOf } from './read.ts'
import { claim, countJobs, fail, finish, LEASE_MS, markTraced, release, renew, type Job, type JobKind, type Usage } from './queue.ts'

export type ThreadOptions = {
  /** Leave once nothing is waiting or running. */
  once: boolean
  /** Jobs the whole pool may still start. */
  budget: Int32Array
  /** Only jobs about people from this one */
  source?: string
  /** Looking again at everyone: insights from before this time may be found again. See counts. */
  before?: string
}
export type Report = {
  kind: JobKind
  personId: number
  insights: number
  rejected: string[]
  usage: Usage
  /** We were told to stop, and it went back in the queue. */
  stopped?: boolean
  error?: string
  /** This will fail for every job, so the pool should stop. */
  fatal?: boolean
  /** The service said no to this one. If it does so for everybody, the pool should stop too. */
  refused?: boolean
}

const POLL_MS = 1_000
const { once, budget, source, before } = workerData as ThreadOptions
const port = parentPort!
const stop = new AbortController()
port.once('message', () => stop.abort())

const pause = (ms: number) => sleep(ms, undefined, { signal: stop.signal }).catch(() => {})

const db = await whenFree(() => openDb())

let using = { config: '', model: null as ReturnType<typeof createModel> }
/** As set now: the main thread follows the Settings page, and shares its environment with us. */
function currentModel() {
  const config = JSON.stringify(llmConfig(process.env, 'AGENT'))
  if (config !== using.config) using = { config, model: createModel() }
  // Not a 401 of its own, but it means the same.
  if (!using.model) throw Object.assign(new Error('Set OPENROUTER_API_KEY, or LLM_BASE_URL for a local model'), { status: 401 })
  return using.model
}
/** Not saved yet, which has to happen before the database is closed */
let marking: Promise<unknown> = Promise.resolve()
// The main thread already said it if tracing is refused.
startTracing({ quiet: true, onArrived: (usage) => {
  marking = Promise.all([marking, whenFree(() => markTraced(db, usage)).catch((err) => console.warn('Could not record that a trace arrived:', err.message))])
} })

async function work(job: Job) {
  const usage: Usage = { tokens: 0, cost: 0 }
  const report: Report = { kind: job.kind, personId: job.personId, insights: 0, rejected: [], usage }
  const trace = startTrace(job.kind, { stage: 'agents', source: scopeOf(db, job.personId) ?? 'unknown', personId: job.personId, jobId: job.id })
  const heartbeat = setInterval(() => {
    try {
      renew(db, job)
    } catch (err) {
      // The next one is long before the lease ends.
      if (!isBusy(err)) console.warn('Could not renew a job:', err instanceof Error ? err.message : err)
    }
  }, LEASE_MS / 4)
  try {
    const { approved, rejected } = await runJob({ db, model: currentModel(), usage, trace, before, signal: stop.signal }, job)
    trace.end()
    await whenFree(() => finish(db, job, usage, () => {
      report.insights = approved.filter((proposal) => saveInsight(db, proposal, before)).length
    }))
    report.rejected = rejected.map(({ proposal, reason }) => `${proposal.title}: ${reason}`)
  } catch (err) {
    trace.end(stop.signal.aborted || err instanceof KeptPrivate ? undefined : err)
    // Without its lease, a job about someone who was just made private does not come back.
    if (stop.signal.aborted || err instanceof KeptPrivate) {
      report.stopped = true
      await whenFree(() => release(db, job, usage))
    } else {
      report.error = err instanceof Error ? err.message : String(err)
      // Bad key, no credit or unknown model: not this job's fault. A filter that doesn't like what somebody wrote is about this one only.
      const { status, error } = err as { status?: number; error?: unknown }
      const refusal = refusalOf(status ?? 0, { error: error ?? report.error })
      report.fatal = refusal === 'everything'
      report.refused = refusal === 'input'
      const { error: why } = report
      await whenFree(() => (report.fatal ? release(db, job, usage) : fail(db, job, usage, why)))
    }
  } finally {
    clearInterval(heartbeat)
  }
  port.postMessage(report)
}

recordUsage(db)
while (!stop.signal.aborted) {
  if (Atomics.sub(budget, 0, 1) <= 0) {
    Atomics.add(budget, 0, 1)
    break
  }
  const job = await whenFree(() => claim(db, undefined, source))
  if (job) {
    await work(job)
    continue
  }
  Atomics.add(budget, 0, 1)
  const { queued, running } = await whenFree(() => countJobs(db, source))
  if (once && queued + running === 0) break
  await pause(POLL_MS)
}
await flushTraces()
await marking
db.close()
port.close()
