import { randomUUID } from 'node:crypto'
import { LangfuseSpanProcessor } from '@langfuse/otel'
import { setLangfuseTracerProvider, startObservation, type LangfuseAgent, type LangfuseChain, type LangfuseGeneration } from '@langfuse/tracing'
import { ExportResultCode } from '@opentelemetry/core'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'
import { BasicTracerProvider, type ReadableSpan, type SpanExporter } from '@opentelemetry/sdk-trace-base'
import { basicAuth, langfuseConfig } from './langfuse.ts'

// Every model call is announced here. It goes to usage-log.ts, which writes down what it used, and to the local Langfuse if
// there is one, which gets the texts too. Nothing here may break or hold up a run: spans are sent in the background.

/** What a trace is about. Ids only: no names, so that a list of traces says nothing about anyone. */
export type TraceInfo = {
  stage: 'extract' | 'embed' | 'search' | 'agents' | 'chat'
  source: string
  personId?: number
  jobId?: number
  /** The row of chat_usage that pays for it */
  chatUsageId?: number
}
export type CallResult = { output?: unknown; inputTokens?: number; outputTokens?: number; cost?: number }
export type Call = {
  done: (result: CallResult) => void
  /** Also takes what is known about the cost: an unusable answer is paid for as well. */
  fail: (error: unknown, result?: CallResult) => void
}
/** A piece of work that model calls belong to. */
export type Trace = {
  /** Work inside this one, like the critic within a job. */
  agent: (name: string) => Trace
  /** `items` is how many messages or texts it is about. */
  call: (request: { model: string; input: unknown; items?: number }) => Call
  end: (error?: unknown) => void
}
type Observation = LangfuseAgent | LangfuseChain | LangfuseGeneration
/** Model usage of one job, or one chat answer, that has safely arrived in Langfuse. */
export type Arrived = { jobId: number; tokens: number; cost: number }

/** One call when it is over, without its texts */
export type FinishedCall = { info: TraceInfo; run: string; agent: string; model: string; startedAt: number; ms: number; items?: number; result: CallResult; /** Undefined if all went well */ error?: unknown }
type Keeper = { add: (call: FinishedCall) => void; flush: () => void }
let keeper: Keeper | undefined
/** For usage-log.ts alone. */
export const keepCalls = (to: Keeper | undefined) => void (keeper = to)

const TIMEOUT_S = 5
const FLUSH_MS = 5_000

const NOTHING: Call = { done() {}, fail() {} }
export const NO_TRACE: Trace = { agent: () => NO_TRACE, call: () => NOTHING, end() {} }

let processor: LangfuseSpanProcessor | undefined
let onArrived: ((usage: Arrived[]) => void) | undefined

/** Turns tracing on if Langfuse is set up. Each worker thread needs its own. Says why if it refuses. */
export function startTracing(options: { onArrived?: typeof onArrived; quiet?: boolean } = {}, env = process.env) {
  onArrived = options.onArrived
  try {
    const config = langfuseConfig(env)
    if (!config) return false
    const headers = { authorization: basicAuth(config), 'x-langfuse-ingestion-version': '4' }
    const exporter = watched(new OTLPTraceExporter({ url: `${config.url}/api/public/otel/v1/traces`, headers, timeoutMillis: TIMEOUT_S * 1000 }))
    // Small batches: a prompt can be tens of kilobytes.
    processor = new LangfuseSpanProcessor({ ...config, baseUrl: config.url, exporter, flushAt: 20, flushInterval: 2, mediaUploadEnabled: false, environment: 'default' })
    // Not registered as the global provider, so other libraries can't send anything through it.
    setLangfuseTracerProvider(new BasicTracerProvider({ spanProcessors: [processor] }))
    return true
  } catch (err) {
    if (!options.quiet) console.warn(err instanceof Error ? err.message : err)
    return false
  }
}

/** A line to show before a run that won't be traced, or null. Waits a second at most. */
export async function tracingProblem(env = process.env) {
  try {
    const config = langfuseConfig(env)
    if (!config) return 'Not traced: Langfuse is not set up. "pnpm stack" starts it.'
    const { ok } = await fetch(`${config.url}/api/public/health`, { signal: AbortSignal.timeout(1_000) }).catch(() => ({ ok: false }))
    return ok ? null : 'Not traced: Langfuse is not running. "pnpm stack" starts it.'
  } catch (err) {
    return (err as Error).message
  }
}

/** Sends what is left, but never waits long. Call it before the process or thread ends. */
export async function flushTraces(wait = FLUSH_MS) {
  quietly(() => keeper?.flush())
  if (!processor) return
  const closing = processor.shutdown().catch(() => {})
  processor = undefined
  await Promise.race([closing, new Promise((resolve) => setTimeout(resolve, wait).unref())])
}

/** Flushes on Ctrl-C and then stops, for a program that has no clean way to stop. A second Ctrl-C kills it. */
export function flushOnSignal() {
  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]] as const) {
    process.once(signal, () => void flushTraces(2_000).finally(() => process.exit(code)))
  }
}

/** Reports each job's usage once Langfuse has it, and only then: a trace can be lost if Langfuse is down. */
function watched(exporter: SpanExporter): SpanExporter {
  return {
    export: (spans, done) =>
      exporter.export(spans, (result) => {
        if (result.code === ExportResultCode.SUCCESS) {
          const usage = spans.flatMap(jobUsage)
          try {
            if (usage.length) onArrived?.(usage)
          } catch (err) {
            console.warn('Could not record that a trace arrived:', err instanceof Error ? err.message : err)
          }
        }
        done(result)
      }),
    forceFlush: () => exporter.forceFlush?.() ?? Promise.resolve(),
    shutdown: () => exporter.shutdown(),
  }
}

function jobUsage({ attributes }: ReadableSpan): Arrived[] {
  const { 'brain.job': jobId, 'brain.tokens': tokens, 'brain.cost': cost } = attributes
  return typeof jobId === 'number' && typeof tokens === 'number' ? [{ jobId, tokens, cost: Number(cost) }] : []
}

/** Counting must never break what is counted. */
function quietly(run: () => void) {
  try {
    run()
  } catch (err) {
    console.warn('Could not count what a model used:', err instanceof Error ? err.message : err)
  }
}

/** The same trace, with every call also given to the keeper. */
function counted(trace: Trace, info: TraceInfo, agent: string, run: string): Trace {
  return {
    agent: (name) => counted(trace.agent(name), info, name, run),
    call: (request) => {
      const call = trace.call(request)
      const [startedAt, start] = [Date.now(), performance.now()]
      const over = (result: CallResult, error?: unknown) =>
        quietly(() => keeper?.add({ info, run, agent, model: request.model, startedAt, ms: performance.now() - start, items: request.items, result, error }))
      return {
        done: (result) => {
          call.done(result)
          over(result)
        },
        fail: (error, result = {}) => {
          call.fail(error, result)
          over(result, error ?? new Error('Failed'))
        },
      }
    },
    end: trace.end,
  }
}

/** Starts a trace. It groups the calls made for one job, or for one piece of a chat. */
export function startTrace(name: string, info: TraceInfo): Trace {
  const trace = processor ? spansOf(name, info) : NO_TRACE
  return keeper ? counted(trace, info, name, randomUUID()) : trace
}

function spansOf(name: string, info: TraceInfo): Trace {
  const { stage, source, personId, jobId, chatUsageId } = info
  const paidBy = jobId ?? chatUsageId
  // Langfuse filters and groups on these per call, so every observation carries them.
  const shared = { 'langfuse.trace.name': name, 'langfuse.trace.tags': [`source:${source}`, `stage:${stage}`] }
  const metadata = { stage, source, ...(personId && { personId }), ...(jobId && { jobId }), ...(chatUsageId && { chatUsageId }) }
  const mark = <T extends Observation>(o: T) => {
    o.otelSpan.setAttributes(shared)
    return o
  }

  const wrap = (parent: Observation, agent: string): Trace => ({
    agent: (name) => wrap(mark(parent.startObservation(name, { metadata }, { asType: 'agent' })), name),
    call: ({ model, input }) => {
      const o = mark(parent.startObservation(agent, { model, input, metadata: { ...metadata, agent } }, { asType: 'generation' }))
      const record = ({ output, inputTokens = 0, outputTokens = 0, cost }: CallResult) => {
        const total = inputTokens + outputTokens
        o.update({
          output,
          usageDetails: { input: inputTokens, output: outputTokens, total },
          // Always set, or Langfuse makes up a cost from its own price list.
          costDetails: { total: cost ?? 0 },
          metadata: { costReported: cost !== undefined },
        })
        if (paidBy) o.otelSpan.setAttributes({ 'brain.job': paidBy, 'brain.tokens': total, 'brain.cost': cost ?? 0 })
      }
      return {
        done: (result) => {
          record(result)
          o.end()
        },
        fail: (error, result = {}) => {
          record(result)
          o.update(problem(error)).end()
        },
      }
    },
    end: (error) => void (error === undefined ? parent : parent.update(problem(error))).end(),
  })
  return wrap(mark(startObservation(name, { metadata }, { asType: 'chain' })), name)
}

const problem = (error: unknown) => {
  // Stopping a run on purpose isn't a failure.
  const stopped = (error as Error)?.name === 'AbortError'
  return { level: stopped ? ('WARNING' as const) : ('ERROR' as const), statusMessage: stopped ? 'Stopped' : error instanceof Error ? error.message : String(error) }
}
