import { parseArgs } from 'node:util'
import { SHARE_ENV, Worker } from 'node:worker_threads'
import { checkSource, skippedLines } from '../ai/access.ts'
import { warningAbout } from '../ai/model-fetch.ts'
import { MAX_IN_A_ROW } from '../ai/refusals.ts'
import { whenFree } from '../busy.ts'
import { openDb } from '../db.ts'
import { applySettings, followSettings } from '../settings.ts'
import { llmConfig } from '../llm-config.ts'
import { tracingProblem } from '../tracing.ts'
import { createModel } from './model.ts'
import { countJobs, enqueueExisting } from './queue.ts'
import type { Report, ThreadOptions } from './thread.ts'

const USAGE = `Usage: pnpm worker [options]

Runs the agents on the jobs "pnpm ingest" queued. Keeps waiting for more until you stop it.

  --once             Stop when the queue is empty
  --limit <n>        Start at most n jobs
  --concurrency <n>  Jobs to run at the same time (default 4)
  --source <name>    Only jobs about people from this source
  --dry-run          Show how many jobs are waiting, and what is skipped and why. Starts nothing.
  --enqueue          First queue everyone the agents haven't looked at yet
  --again <time>     Also look again at everyone the agents last looked at before this time, such as
                     2027-01-15T09:00Z, for when My world has changed. An insight they find again gets a new text and
                     score, and none is deleted. To go on after a stop, use the same time again
  --verbose          Print what the critic rejected, and why

Sources you switched off in the dashboard and people you keep private are never looked at.`

async function main() {
  const { values } = parseArgs({
    options: {
      once: { type: 'boolean', default: false },
      limit: { type: 'string', default: '2000000000' },
      concurrency: { type: 'string', default: '4' },
      enqueue: { type: 'boolean' },
      again: { type: 'string' },
      source: { type: 'string' },
      'dry-run': { type: 'boolean' },
      verbose: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) return console.log(USAGE)
  applySettings()
  const positive = (name: 'limit' | 'concurrency', max: number) => {
    const n = Number(values[name])
    if (!(Number.isInteger(n) && n > 0 && n <= max)) throw new Error(`--${name} must be a whole number from 1 to ${max}`)
    return n
  }
  const limit = positive('limit', 2_000_000_000)
  const concurrency = positive('concurrency', 32)

  const again = values.again === undefined ? undefined : new Date(values.again)
  if (again && !(again.getTime() <= Date.now())) throw new Error('--again must be a time that has passed, such as 2027-01-15T09:00Z')
  // As SQLite writes it
  const before = again?.toISOString().slice(0, 19).replace('T', ' ')

  const db = openDb()
  const source = checkSource(db, values.source)
  if (values['dry-run']) {
    console.log(`${countJobs(db, source).queued} jobs waiting${values.enqueue || again ? '. A dry run queues nothing, so --enqueue and --again may add more' : ''}. Nothing was started.`)
    for (const line of skippedLines(db, source)) console.log(line)
    return
  }
  if (values.enqueue || again) console.log(`Queued ${enqueueExisting(db, undefined, source, before)} jobs`)
  const model = createModel()
  if (!model) throw new Error('Set OPENROUTER_API_KEY, or LLM_BASE_URL for a local model')
  const warning = warningAbout(llmConfig(process.env, 'AGENT')!.baseUrl)
  if (warning) console.warn(warning)
  const untraced = await tracingProblem()
  if (untraced) console.log(untraced)
  const waiting = countJobs(db, source)
  console.log(`${waiting.queued} jobs waiting, using ${model.model}`)
  for (const line of skippedLines(db, source)) console.log(line)

  const budget = new Int32Array(new SharedArrayBuffer(4))
  budget[0] = limit
  const total = { jobs: 0, insights: 0, rejected: 0, errors: 0, tokens: 0, cost: 0 }
  let fatal = ''
  let crashed = false

  const workerData: ThreadOptions = { once: values.once, budget, source, before }
  // It can wait for work for days, so what you change on the Settings page counts from the next job on. The threads see the same environment.
  const unfollow = followSettings()
  /** People the service refused, with nobody it accepted in between */
  const refused = new Set<number>()
  const threads = Array.from({ length: Math.min(concurrency, limit) }, () => new Worker(new URL('./thread.ts', import.meta.url), { workerData, env: SHARE_ENV }))
  const stopAll = () => threads.forEach((t) => t.postMessage('stop'))
  const onSignal = () => {
    console.log('\nStopping. Unfinished jobs go back in the queue.')
    stopAll()
  }
  // Only once, so a second Ctrl-C kills it.
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)

  await Promise.all(
    threads.map(
      (thread) =>
        new Promise<void>((resolve) => {
          thread.on('message', (r: Report) => {
            total.tokens += r.usage.tokens
            total.cost += r.usage.cost
            if (r.stopped) return
            total.jobs++
            total.insights += r.insights
            total.rejected += r.rejected.length
            if (r.error) total.errors++
            console.log(`${r.kind} for person ${r.personId}: ${r.error ? `failed, ${r.error}` : `${r.insights} insights, ${r.rejected.length} rejected`}`)
            if (values.verbose) for (const reason of r.rejected) console.log(`  rejected ${reason}`)
            if (!r.error) refused.clear()
            else if (r.refused) refused.add(r.personId)
            // Then it isn't about what they wrote.
            if ((r.fatal || refused.size >= MAX_IN_A_ROW) && !fatal) {
              fatal = r.error!
              stopAll()
            }
          })
          // Its job is picked up again once the lease runs out.
          thread.on('error', (err) => {
            crashed = true
            console.error('A worker thread crashed:', err)
          })
          thread.on('exit', () => resolve())
        }),
    ),
  )

  unfollow()
  const { queued, failed } = await whenFree(() => countJobs(db, source))
  console.log(
    `Done: ${total.jobs} jobs, ${total.insights} new insights, ${total.rejected} rejected, ${total.errors} errors, ` +
      `${total.tokens} tokens, $${total.cost.toFixed(4)}. ${queued} jobs waiting, ${failed} failed.`,
  )
  if (fatal) throw new Error(`Stopped: ${fatal}`)
  // Errors that a retry fixed don't count.
  if (crashed || failed > waiting.failed) process.exitCode = 1
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exitCode = 1
})
