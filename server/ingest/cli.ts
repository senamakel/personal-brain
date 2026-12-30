import { parseArgs } from 'node:util'
import { countJobs } from '../agents/queue.ts'
import { openDb } from '../db.ts'
import { updateDocuments } from '../documents/update.ts'
import { flushOnSignal, flushTraces, startTracing, tracingProblem } from '../tracing.ts'
import { createExtractor } from './llm.ts'
import { runLlm, runRules } from './pipeline.ts'
import { importFile } from './record.ts'
import { detectSource } from './sources/index.ts'

const USAGE = `Usage: pnpm ingest [path] [options]

  path          Unzipped LinkedIn export folder, Telegram JSON export, or .jsonl file.
                Leave it out to continue processing what is already imported.
  --me <name>   Your name as it appears in the export (LinkedIn without Profile.csv)
  --no-llm      Import and run the rules only; nothing leaves this computer
  --limit <n>   Make at most n LLM requests`

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      me: { type: 'string' },
      'no-llm': { type: 'boolean' },
      limit: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) return console.log(USAGE)
  if (positionals.length > 1) throw new Error(`Expected one path.\n\n${USAGE}`)
  const limit = values.limit === undefined ? undefined : Number(values.limit)
  if (limit !== undefined && !(Number.isInteger(limit) && limit > 0)) throw new Error('--limit must be a positive whole number')

  const db = openDb()
  const [path] = positionals
  if (path) {
    const source = detectSource(path)
    const { added, skipped } = importFile(db, source, path, { me: values.me })
    console.log(`Import (${source.name}): ${added.people} new people, ${added.messages} new messages${added.notes ? `, ${added.notes} new notes (private)` : ''}${added.events ? `, ${added.events} new meetings and calls` : ''}`)
    if (added.strangers) console.log(`  not stored ${added.strangers}: calls with a number nobody in your brain has`)
    if (added.nameless) console.log(`  not added ${added.nameless}: people you met once, whose invitation has no name`)
    for (const [reason, n] of Object.entries(skipped)) console.log(`  skipped ${n}: ${reason}`)
  }

  const rules = runRules(db)
  console.log(`Rules: ${rules.messages} messages cleaned, ${rules.facts} facts`)

  if (values['no-llm']) return updateDocuments(db)
  const extractor = createExtractor()
  if (!extractor) {
    console.log('LLM: skipped, set OPENROUTER_API_KEY (or LLM_BASE_URL for a local model) and run "pnpm ingest"')
    return updateDocuments(db)
  }
  const untraced = await tracingProblem()
  if (untraced) console.log(untraced)
  startTracing({ quiet: true })
  flushOnSignal()
  const llm = await runLlm(db, extractor, {
    limit,
    onProgress: (done, total) => {
      if (process.stderr.isTTY) process.stderr.write(`\rLLM: ${done}/${total}${done === total ? '\n' : ''}`)
    },
  })
  await flushTraces()
  console.log(`LLM (${extractor.model}): ${llm.facts} facts from ${llm.requests} requests, ${llm.tokens} tokens, $${llm.cost.toFixed(4)}`)
  const { queued } = countJobs(db)
  updateDocuments(db)
  if (queued) console.log(`Agents: ${queued} jobs waiting, run "pnpm worker"`)
  if (llm.remaining) console.log(`  ${llm.remaining} chunks still pending, run "pnpm ingest" to continue`)
  if (llm.failed) throw new Error(`${llm.failed} LLM requests failed. First error: ${llm.error}`)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exitCode = 1
})
