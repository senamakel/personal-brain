import { setTimeout as sleep } from 'node:timers/promises'
import { parentPort, workerData } from 'node:worker_threads'
import { openDb } from '../db.ts'
import { meaningSearch } from '../documents/search.ts'
import { runJob } from './agents.ts'
import { saveInsight } from './insights.ts'
import { createModel } from './model.ts'
import { claim, countJobs, fail, finish, LEASE_MS, release, renew, type Job, type JobKind, type Usage } from './queue.ts'

export type ThreadOptions = {
  /** Leave once nothing is waiting or running. */
  once: boolean
  /** Jobs the whole pool may still start. */
  budget: Int32Array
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
}

const POLL_MS = 1_000
const { once, budget } = workerData as ThreadOptions
const port = parentPort!
const stop = new AbortController()
port.once('message', () => stop.abort())

const pause = (ms: number) => sleep(ms, undefined, { signal: stop.signal }).catch(() => {})

const db = openDb()
const model = createModel()!

async function work(job: Job) {
  const usage: Usage = { tokens: 0, cost: 0 }
  const report: Report = { kind: job.kind, personId: job.personId, insights: 0, rejected: [], usage }
  const heartbeat = setInterval(() => renew(db, job), LEASE_MS / 4)
  try {
    const { approved, rejected } = await runJob({ db, model, usage, embedder: meaningSearch(db), signal: stop.signal }, job)
    finish(db, job, usage, () => {
      for (const proposal of approved) if (saveInsight(db, proposal)) report.insights++
    })
    report.rejected = rejected.map(({ proposal, reason }) => `${proposal.title}: ${reason}`)
  } catch (err) {
    if (stop.signal.aborted) {
      report.stopped = true
      release(db, job, usage)
    } else {
      report.error = err instanceof Error ? err.message : String(err)
      // Bad key, no credit or unknown model: not this job's fault.
      report.fatal = [401, 402, 403, 404].includes((err as { status?: number })?.status ?? 0)
      if (report.fatal) release(db, job, usage)
      else fail(db, job, usage, report.error)
    }
  } finally {
    clearInterval(heartbeat)
  }
  port.postMessage(report)
}

while (!stop.signal.aborted) {
  if (Atomics.sub(budget, 0, 1) <= 0) {
    Atomics.add(budget, 0, 1)
    break
  }
  const job = claim(db)
  if (job) {
    await work(job)
    continue
  }
  Atomics.add(budget, 0, 1)
  const { queued, running } = countJobs(db)
  if (once && queued + running === 0) break
  await pause(POLL_MS)
}
db.close()
port.close()
