import { parseArgs } from 'node:util'
import { countJobs } from '../agents/queue.ts'
import { checkSource, skippedLines } from '../ai/access.ts'
import { warningAbout } from '../ai/model-fetch.ts'
import { openDb } from '../db.ts'
import { updateDocuments } from '../documents/update.ts'
import { llmConfig } from '../llm-config.ts'
import { flushOnSignal, flushTraces, startTracing, tracingProblem } from '../tracing.ts'
import { createExtractor } from './llm.ts'
import { estimateLlm, runLlm, runRules } from './pipeline.ts'
import { importFile } from './record.ts'
import { detectSource } from './sources/index.ts'

const USAGE = `Usage: pnpm ingest [path] [options]

  path          Unzipped LinkedIn export folder, Telegram JSON export, or .jsonl file.
                Leave it out to continue processing what is already imported.
  --me <name>   Your name as it appears in the export (LinkedIn without Profile.csv)
  --no-llm      Import and run the rules only; nothing leaves this computer
  --source <s>  Only send messages from this source to the model, such as linkedin
  --limit <n>   Make at most n LLM requests
  --dry-run     Show what would be sent to the model, and what is skipped and why. Sends nothing.

The model only reads sources you switched on in the dashboard, under Sources, and nobody you keep private.
A source that comes in for the first time is off.`

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      me: { type: 'string' },
      'no-llm': { type: 'boolean' },
      limit: { type: 'string' },
      source: { type: 'string' },
      'dry-run': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) return console.log(USAGE)
  if (positionals.length > 1) throw new Error(`Expected one path.\n\n${USAGE}`)
  const limit = values.limit === undefined ? undefined : Number(values.limit)
  if (limit !== undefined && !(Number.isInteger(limit) && limit > 0)) throw new Error('--limit must be a positive whole number')

  if (values['dry-run'] && positionals.length) throw new Error('A dry run looks at what is already imported. Import first, with --no-llm to send nothing, then run it without a path.')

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

  const source = checkSource(db, values.source)
  const rules = runRules(db)
  console.log(`Rules: ${rules.messages} messages cleaned, ${rules.facts} facts`)

  if (values['no-llm']) return updateDocuments(db)
  const config = llmConfig()
  const warning = config && warningAbout(config.baseUrl)
  if (warning) console.warn(warning)
  if (values['dry-run']) {
    const { requests, messages, tokens } = estimateLlm(db, source)
    console.log(`Would send ${messages} messages in ${requests} requests, about ${tokens} tokens, to ${config ? `${config.model} at ${new URL(config.baseUrl).host}` : 'nobody: no key is set'}. Nothing was sent.`)
    for (const line of skippedLines(db, source)) console.log(line)
    return
  }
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
    source,
    limit,
    onProgress: (done, total) => {
      if (process.stderr.isTTY) process.stderr.write(`\rLLM: ${done}/${total}${done === total ? '\n' : ''}`)
    },
  })
  await flushTraces()
  console.log(`LLM (${extractor.model}): ${llm.facts} facts from ${llm.requests} requests, ${llm.tokens} tokens, $${llm.cost.toFixed(4)}`)
  for (const line of skippedLines(db, source)) console.log(line)
  if (llm.dropped) console.log(`  ${llm.dropped} requests were dropped, because you kept someone away from AI while this ran`)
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
