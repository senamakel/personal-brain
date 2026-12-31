// @vitest-environment node
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createExtractor } from './ingest/llm.ts'
import { flushTraces, startTrace, startTracing, type Arrived } from './tracing.ts'

type Span = { name: string; parentSpanId?: string; attributes: Record<string, any> }
let server: Server
let spans: Span[]
let auth: Set<string | undefined>
let status: number
let env: NodeJS.ProcessEnv
/** What the fake model answers. */
let answer: unknown

/** Both Langfuse and the model. */
beforeEach(async () => {
  spans = []
  auth = new Set()
  status = 200
  server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    if (req.url === '/chat/completions') return void res.end(JSON.stringify(answer))
    auth.add(req.headers.authorization)
    for (const { scopeSpans } of JSON.parse(body).resourceSpans)
      for (const s of scopeSpans.flatMap((x: any) => x.spans))
        spans.push({ ...s, attributes: Object.fromEntries(s.attributes.map((a: any) => [a.key, a.value.stringValue ?? a.value.intValue ?? a.value.arrayValue?.values.map((v: any) => v.stringValue)])) })
    res.writeHead(status).end('{}')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  env = { BRAIN_LANGFUSE_PUBLIC_KEY: 'pk', BRAIN_LANGFUSE_SECRET_KEY: 'sk', BRAIN_LANGFUSE_URL: url, LLM_BASE_URL: url }
})
afterEach(async () => {
  await flushTraces(100)
  server.closeAllConnections()
  server.close()
})

const info = { stage: 'agents', source: 'telegram', personId: 7, jobId: 3 } as const
const json = (s: Span, key: string) => JSON.parse(s.attributes[`langfuse.observation.${key}`])
const isCall = (s: Span) => s.attributes['langfuse.observation.type'] === 'generation'

test('a call arrives with its tokens, the cost the provider reported, and what it was for', async () => {
  const arrived: Arrived[] = []
  expect(startTracing({ onArrived: (usage) => void arrived.push(...usage) }, env)).toBe(true)
  const trace = startTrace('matchmaker', info)
  const critic = trace.agent('critic')
  critic.call({ model: 'some/model', input: [{ role: 'user', content: 'Hi' }] }).done({ output: 'Hello', inputTokens: 100, outputTokens: 20, cost: 0.0025 })
  critic.call({ model: 'local', input: [] }).done({ inputTokens: 5, outputTokens: 1 })
  critic.end()
  trace.end()
  expect(arrived).toEqual([])
  await flushTraces()

  expect([...auth]).toEqual([`Basic ${btoa('pk:sk')}`])
  const [priced, unpriced] = spans.filter(isCall)
  expect(priced.name).toBe('critic')
  expect(json(priced, 'usage_details')).toEqual({ input: 100, output: 20, total: 120 })
  expect(json(priced, 'cost_details')).toEqual({ total: 0.0025 })
  expect(priced.attributes).toMatchObject({ 'langfuse.trace.name': 'matchmaker', 'langfuse.trace.tags': ['source:telegram', 'stage:agents'], 'langfuse.observation.model.name': 'some/model' })
  // Zero rather than nothing, or Langfuse would guess a price.
  expect(json(unpriced, 'cost_details')).toEqual({ total: 0 })
  expect(String(unpriced.attributes['langfuse.observation.metadata.costReported'])).toBe('false')
  // One trace: the job, the critic in it, and the calls in that.
  expect(spans.filter((s) => !s.parentSpanId).map((s) => s.name)).toEqual(['matchmaker'])
  expect(arrived).toEqual([{ jobId: 3, tokens: 120, cost: 0.0025 }, { jobId: 3, tokens: 6, cost: 0 }])
})

test('usage does not count as traced when Langfuse turns it down', async () => {
  status = 400
  const onArrived = vi.fn()
  startTracing({ onArrived }, env)
  startTrace('matchmaker', info).call({ model: 'm', input: '' }).done({ inputTokens: 1 })
  await flushTraces()
  expect(spans).toHaveLength(1)
  expect(onArrived).not.toHaveBeenCalled()
})

test('an answer that cannot be used is traced as an error, with what it cost', async () => {
  startTracing({}, env)
  answer = { choices: [{ message: { content: '{"facts": "none"}' } }], usage: { prompt_tokens: 40, completion_tokens: 2, cost: 0.001 } }
  // No waiting between the tries.
  const { setTimeout } = globalThis
  vi.stubGlobal('setTimeout', (fn: () => void, ms: number, ...rest: []) => setTimeout(fn, rest.length ? ms : 0, ...rest))
  const trace = startTrace('fact-extractor', { stage: 'extract', source: 'linkedin', personId: 7 })
  await expect(createExtractor(env)!.extract([{ fromMe: false, sentAt: '2026-01-01', text: 'Hi' }], trace)).rejects.toThrow('no "facts"')
  trace.end()
  vi.unstubAllGlobals()
  await flushTraces()
  const calls = spans.filter(isCall)
  // Every try is paid for, so there are only two.
  expect(calls).toHaveLength(2)
  expect(calls[0].attributes['langfuse.observation.level']).toBe('ERROR')
  expect(json(calls[0], 'cost_details')).toEqual({ total: 0.001 })
})

test('with Langfuse down a run neither fails nor waits long', async () => {
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
  startTracing({}, env)
  const start = Date.now()
  for (let i = 0; i < 200; i++) startTrace('matchmaker', info).call({ model: 'm', input: 'x'.repeat(5000) }).done({})
  expect(Date.now() - start).toBeLessThan(1000)
  await flushTraces(300)
  expect(Date.now() - start).toBeLessThan(1500)
})

test('without Langfuse, or with one elsewhere, nothing is traced', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  expect(startTracing({}, {})).toBe(false)
  expect(warn).not.toHaveBeenCalled()
  expect(startTracing({}, { ...env, BRAIN_LANGFUSE_URL: 'https://cloud.langfuse.com' })).toBe(false)
  expect(warn.mock.calls[0][0]).toContain('cloud.langfuse.com')
  startTrace('matchmaker', info).agent('critic').call({ model: 'm', input: '' }).done({})
  await flushTraces()
  expect(spans).toEqual([])
  warn.mockRestore()
})
