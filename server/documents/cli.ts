import { parseArgs } from 'node:util'
import { checkSource, skippedLines } from '../ai/access.ts'
import { warningAbout } from '../ai/model-fetch.ts'
import { openDb } from '../db.ts'
import { applySettings } from '../settings.ts'
import { runRules } from '../ingest/pipeline.ts'
import { flushOnSignal, flushTraces, startTracing, tracingProblem } from '../tracing.ts'
import { recordUsage } from '../usage-log.ts'
import { buildDocuments, sourceLabel } from './build.ts'
import { createEmbedder } from './client.ts'
import { embedConfig, type EmbedConfig } from './config.ts'
import { countDocuments, embedDocuments } from './embed.ts'

const USAGE = `Usage: pnpm embed [options]

Makes your messages, people, insights, open notes and notes from other apps searchable by meaning. First turns them into short
Markdown documents on this computer, then sends the new and changed ones to an embedding model.

  --dry-run          Show how much there is to do and what it would cost. Sends nothing.
  --source <name>    Only documents from this source, or "world" for your notes
  --limit <n>        Embed at most n documents
  --concurrency <n>  Requests to make at the same time (default 4)

Sources you switched off in the dashboard, and people and notes you keep private, are never sent.`

/** Dollars per token, from OpenRouter's public price list. Asking for it says nothing about you. */
async function priceOf({ model, baseUrl, isOpenRouter }: EmbedConfig) {
  if (!isOpenRouter) return undefined
  try {
    const res = await fetch(`${baseUrl}/embeddings/models`, { signal: AbortSignal.timeout(10_000) })
    const { data } = (await res.json()) as { data: { id: string; pricing: { prompt: string } }[] }
    const price = Number(data.find((m) => m.id === model)?.pricing.prompt)
    return Number.isFinite(price) ? price : undefined
  } catch {
    return undefined
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      'dry-run': { type: 'boolean' },
      limit: { type: 'string' },
      source: { type: 'string' },
      concurrency: { type: 'string', default: '4' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) return console.log(USAGE)
  applySettings()
  const positive = (name: 'limit' | 'concurrency') => {
    const n = values[name] === undefined ? undefined : Number(values[name])
    if (n !== undefined && !(Number.isInteger(n) && n > 0)) throw new Error(`--${name} must be a positive whole number`)
    return n
  }
  const limit = positive('limit')
  const concurrency = positive('concurrency')

  const db = openDb()
  const source = values.source === 'world' ? values.source : checkSource(db, values.source)
  const config = embedConfig()
  const warning = config && warningAbout(config.baseUrl)
  if (warning) console.warn(warning)
  const cleaned = runRules(db)
  if (cleaned.messages) console.log(`Rules: ${cleaned.messages} messages cleaned`)
  const built = buildDocuments(db)
  console.log(`Documents: ${built.total}, of which ${built.changed} new or changed. ${built.removed} removed.`)

  const counts = countDocuments(db, config).filter((c) => !source || c.scope === source)
  const sum = (key: 'documents' | 'vectors' | 'waitingTokens') => counts.reduce((n, c) => n + c[key], 0)
  const waiting = sum('documents') - sum('vectors')
  for (const c of counts) console.log(`  ${c.scope ? sourceLabel(c.scope) : 'About nobody'}: ${c.documents} documents, ${c.documents - c.vectors} waiting`)
  for (const line of skippedLines(db, source)) console.log(line)
  if (values['dry-run']) {
    const tokens = sum('waitingTokens')
    const price = config && (await priceOf(config))
    const cost = price == null ? '' : `, about $${(tokens * price).toFixed(4)}`
    console.log(`Would send ${waiting} documents, roughly ${tokens} tokens${cost}, to ${config ? `${config.model} at ${new URL(config.baseUrl).host}` : 'nobody: no key is set'}. Nothing was sent.`)
    return
  }
  if (waiting === 0) return console.log('Everything is embedded.')
  if (!config) throw new Error('Set OPENROUTER_API_KEY, or EMBED_BASE_URL and EMBED_MODEL for a local model')

  const untraced = await tracingProblem()
  if (untraced) console.log(untraced)
  startTracing({ quiet: true })
  recordUsage(db)
  flushOnSignal()
  const run = await embedDocuments(db, createEmbedder(config), {
    source,
    limit,
    concurrency,
    onProgress: (done, total) => {
      if (process.stderr.isTTY) process.stderr.write(`\rEmbedding: ${done}/${total}${done === total ? '\n' : ''}`)
    },
  })
  await flushTraces()
  console.log(`Embedded ${run.saved} documents with ${config.model}, ${run.tokens} tokens, $${run.cost.toFixed(4)}`)
  if (run.remaining) console.log(`  ${run.remaining} still waiting, run "pnpm embed" to continue`)
  if (run.failed) throw new Error(`${run.failed} documents failed. First error: ${run.error}`)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exitCode = 1
})
