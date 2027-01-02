// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, test, vi } from 'vitest'
import { checkedBy, destinationOf, KeptPrivate, modelFetch, warningAbout } from './model-fetch.ts'

afterEach(() => void vi.unstubAllGlobals())
const body = (fetch: ReturnType<typeof vi.fn>) => JSON.parse((fetch.mock.calls.at(-1) as [string, RequestInit])[1].body as string)

test('nothing in the server makes requests except through modelFetch', () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  // None of these send any text of yours: the price list, whether your own Langfuse is there and what it counted, and Notion
  // and Slack, which are asked for your pages and messages by their ids. GitHub is asked which release is the newest,
  // and an AI service which models it has. The daily import asks Superbrain itself, on this computer, which apps are in it. A test of a model sends its made-up sentence through modelFetch.
  const allowed = ['ai/model-fetch.ts', 'ai/models.ts', 'daily/cli.ts', 'documents/cli.ts', 'notion/api.ts', 'slack/api.ts', 'tracing.ts', 'updates.ts', 'usage.ts']
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
  expect(files.length).toBeGreaterThan(40)
  const read = (f: string) => readFileSync(root + f, 'utf8')
  const requests = /(?<![.\w])fetch\s*\(|globalThis\.fetch|(?:https?|http2|net|tls)\.(?:request|get|connect)\(|from '(?:undici|axios|openai|node:https|node:http2|node:net|node:tls)'/
  expect(files.filter((f) => requests.test(read(f))).sort()).toEqual(allowed)
  expect(read('notion/api.ts').match(/https?:\/\/[^'"`\s/]+/g)).toEqual(['https://api.notion.com'])
  expect(read('daily/cli.ts').match(/https?:\/\/[^'"`\s/]+/g)).toEqual(['http://127.0.0.1:${process.env.API_PORT'])
  expect(read('slack/api.ts').match(/https?:\/\/[^'"`\s/]+/g)).toEqual(['https://slack.com'])
  expect(new Set(read('updates.ts').match(/https?:\/\/[^'"`\s/]+/g))).toEqual(new Set(['https://api.github.com', 'https://github.com']))
  expect(read('updates.ts')).not.toMatch(/body:|method:/)
  // A LangChain model makes its own requests, so there is one place that creates them, with modelFetch.
  const clients = files.filter((f) => /new ChatOpen|initChatModel|from '@langchain\/(?!core)/.test(read(f)))
  expect(clients).toEqual(['agents/model.ts'])
  expect(read('agents/model.ts')).toContain('modelFetch(url')
})

test('every request to OpenRouter allows only hosts that keep nothing, whatever it says itself', async () => {
  const fetch = vi.fn(async () => new Response('{}'))
  vi.stubGlobal('fetch', fetch)
  for (const url of ['https://openrouter.ai/api/v1/chat/completions', 'https://OPENROUTER.ai:443/x', 'https://eu.openrouter.ai/x', 'https://openrouter.ai./x']) {
    await modelFetch(url, { body: JSON.stringify({ model: 'm', provider: { zdr: false, data_collection: 'allow', only: ['x'] } }) })
    expect(body(fetch)).toEqual({ model: 'm', provider: { only: ['x'], zdr: true, data_collection: 'deny' } })
  }
  await modelFetch('https://openrouter.ai/x', { body: '{}' })
  expect(body(fetch).provider).toEqual({ zdr: true, data_collection: 'deny' })
  const before = fetch.mock.calls.length
  await expect(modelFetch('https://openrouter.ai/x', { body: new Uint8Array(1) })).rejects.toThrow('JSON text')
  await expect(modelFetch('https://openrouter.ai/x')).rejects.toThrow('JSON text')
  expect(fetch).toHaveBeenCalledTimes(before)
  await modelFetch('http://localhost:11434/v1/x', { body: '{"model":"m"}' })
  expect(body(fetch)).toEqual({ model: 'm' })
})

test('where the texts go is told from the address', () => {
  for (const url of ['http://localhost:11434/v1', 'http://127.0.0.1:1/v1', 'http://[::1]:1/v1', 'http://host.docker.internal:11434/v1']) {
    expect(destinationOf(url)).toBe('local')
    expect(warningAbout(url)).toBeNull()
  }
  expect(warningAbout('https://openrouter.ai/api/v1')).toBeNull()
  for (const url of ['https://api.example.com/v1', 'https://openrouter.ai.example.com/v1', 'https://notopenrouter.ai', 'http://localhost.example.com', 'http://192.168.1.5/v1', 'nonsense']) {
    expect(destinationOf(url)).toBe('remote')
    expect(warningAbout(url)).toContain('Warning')
  }
})

test('a check that fails stops the request before it goes out', async () => {
  const fetch = vi.fn(async () => new Response('{}'))
  vi.stubGlobal('fetch', fetch)
  let stop = false
  await checkedBy(() => { if (stop) throw new KeptPrivate() }, async () => {
    await modelFetch('http://localhost/x', { body: '{}' })
    stop = true
    await expect(modelFetch('http://localhost/x', { body: '{}' })).rejects.toThrow(KeptPrivate)
  })
  expect(fetch).toHaveBeenCalledTimes(1)
})
