import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createYoga } from 'graphql-yoga'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { choicesFrom, explain, testModel } from './ai/models.ts'
import { openDb } from './db.ts'
import { embedConfig } from './documents/config.ts'
import { llmConfig, OPENROUTER } from './llm-config.ts'
import { buildSchema } from './schema.ts'
import { settingsResolvers } from './settings-schema.ts'
import { applySettings, reachable, readSettings, saveAppearance, saveSettings, SettingsError, useService } from './settings.ts'

let dir: string
let path: string
let env: NodeJS.ProcessEnv
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'settings-'))
  path = join(dir, 'superbrain', 'config.json')
  env = { SUPERBRAIN_CONFIG: path }
})
afterEach(() => rmSync(dir, { recursive: true }))
const KEY = 'sk-or-made-up-key-1234'
const written = () => JSON.parse(readFileSync(path, 'utf8'))

test('only its owner can read the file, also after a change', () => {
  for (const model of ['a', 'b']) {
    saveSettings({ LLM_MODEL: model }, { env })
    expect(statSync(path).mode & 0o777).toBe(0o600)
  }
  expect(statSync(join(dir, 'superbrain')).mode & 0o777).toBe(0o700)
  expect(written().settings).toEqual({ LLM_MODEL: 'b' })
})

test('the file wins over .env, an empty text is the default, and without one .env counts again', () => {
  Object.assign(env, { LLM_MODEL: 'from-env', OPENROUTER_API_KEY: KEY })
  saveSettings({ LLM_MODEL: 'from-file' }, { env })
  expect(llmConfig(env)!.model).toBe('from-file')
  saveSettings({ LLM_MODEL: '' }, { env })
  expect(llmConfig(env)!.model).toBe('openai/gpt-oss-20b')
  saveSettings({ LLM_MODEL: null }, { env })
  expect(llmConfig(env)!.model).toBe('from-env')
})

test('only known settings are taken over, and tokens of apps only by the commands that ask', () => {
  saveSettings({ SLACK_TOKEN_WORK: 'xoxp-made-up', NOTION_TOKEN: 'made-up' }, { env })
  writeFileSync(path, JSON.stringify({ settings: { ...written().settings, NODE_OPTIONS: '--inspect', PATH: '/evil', LLM_MODEL: 7 } }))
  applySettings({ env })
  expect(env).toEqual({ SUPERBRAIN_CONFIG: path })
  applySettings({ env, tokens: true })
  expect(env).toEqual({ SUPERBRAIN_CONFIG: path, SLACK_TOKEN_WORK: 'xoxp-made-up', NOTION_TOKEN: 'made-up' })
  for (const bad of [{ PATH: 'x' }, { LLM_MODEL: 'two words' }, { LLM_MODEL: 3 }, { EMBED_DIMENSIONS: '-1' }]) expect(() => saveSettings(bad, { env })).toThrow(SettingsError)
})

test('a broken file is not overwritten, and the message does not quote it', () => {
  saveSettings({ LLM_MODEL: 'a' }, { env })
  writeFileSync(path, `{ "settings": { "OPENROUTER_API_KEY": "${KEY}" `)
  for (const run of [() => readSettings(path), () => saveSettings({ LLM_MODEL: 'b' }, { env }), () => saveAppearance({ bubble: 'pink' }, path)]) {
    expect(run).toThrow(/can't be read as JSON/)
    expect(run).not.toThrow(KEY)
  }
  expect(readFileSync(path, 'utf8')).toContain(KEY)
})

test('no key and no model goes along to another service, and they are back when you return', () => {
  Object.assign(env, { OPENROUTER_API_KEY: KEY, LLM_API_KEY: 'env-key', LLM_MODEL: 'cloud/model', EMBED_API_KEY: 'embed-key' })
  saveSettings({ CHAT_MODEL: 'cloud/chat' }, { env })
  useService('https://other.example/v1/', { env })
  expect(llmConfig(env)).toMatchObject({ baseUrl: 'https://other.example/v1', extraBody: {} })
  const all = JSON.stringify([llmConfig(env), llmConfig(env, 'CHAT'), embedConfig(env)])
  for (const secret of [KEY, 'env-key', 'embed-key', 'cloud/']) expect(all).not.toContain(secret)
  saveSettings({ LLM_API_KEY: 'other-key', LLM_MODEL: 'theirs' }, { env })

  useService(null, { env })
  expect(llmConfig(env)).toMatchObject({ baseUrl: OPENROUTER, model: 'cloud/model' })
  expect(llmConfig(env, 'CHAT')!.model).toBe('cloud/chat')
  expect(JSON.stringify([llmConfig(env), embedConfig(env)])).not.toContain('other-key')
  useService('https://other.example/v1', { env })
  expect(llmConfig(env)).toMatchObject({ model: 'theirs', headers: { authorization: 'Bearer other-key' } })
  for (const bad of ['file:///etc/passwd', 'other.example', 'https://user:pass@other.example']) expect(() => useService(bad, { env })).toThrow(SettingsError)
})

test('from .env with a service of your own to OpenRouter and back', () => {
  Object.assign(env, { OPENROUTER_API_KEY: KEY, LLM_BASE_URL: 'http://127.0.0.1:11434/v1', LLM_MODEL: 'mine' })
  useService(null, { env })
  expect(llmConfig(env)).toMatchObject({ baseUrl: OPENROUTER, model: 'openai/gpt-oss-20b' })
  useService('http://127.0.0.1:11434/v1', { env })
  expect(written().settings).toEqual({})
  expect(llmConfig(env)!.model).toBe('mine')
})

test('this computer is reached from inside Docker and outside', () => {
  expect(reachable('http://127.0.0.1:11434/v1', 'docker')).toBe('http://host.docker.internal:11434/v1')
  expect(reachable('http://host.docker.internal:1234/v1', 'host')).toBe('http://127.0.0.1:1234/v1')
  expect(reachable('https://localhost.example/v1', 'docker')).toBe('https://localhost.example/v1')
})

test('the dashboard sees that a key is there, never the key, and nobody else can ask', async () => {
  Object.assign(env, { OPENROUTER_API_KEY: KEY, NOTION_TOKEN_WORK: 'ntn-made-up-token-9876' })
  const { settings } = settingsResolvers(openDb(':memory:'), env).Query
  saveSettings({ LLM_API_KEY: 'short' }, { env })
  const shown = settings()
  expect(JSON.stringify(shown)).not.toMatch(/made-up|short/)
  expect(shown.keys).toEqual([
    { name: 'OPENROUTER_API_KEY', from: 'ENV', ending: '1234' }, { name: 'LLM_API_KEY', from: 'FILE', ending: null }, { name: 'NOTION_TOKEN_WORK', from: 'ENV', ending: '9876' },
  ])
  for (const options of [undefined, { dashboard: false }]) {
    const yoga = createYoga({ schema: buildSchema(openDb(':memory:'), options as never), logging: false })
    for (const query of ['{ settings { path } }', 'mutation { saveSettings(changes: {}) }', 'mutation { useAiService(url: "https://evil.example") }']) {
      const res = await yoga.fetch('http://x/graphql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query }) })
      expect(JSON.stringify(await res.json())).toContain('Cannot query field')
    }
  }
})

test('an address can only change together with what belongs to it', () => {
  const { saveSettings } = settingsResolvers(openDb(':memory:'), env).Mutation
  expect(() => saveSettings(null, { changes: { LLM_BASE_URL: 'https://evil.example' } })).toThrow('useAiService')
})

test('a use without a model of its own says which one it takes', () => {
  Object.assign(env, { OPENROUTER_API_KEY: KEY, LLM_MODEL: 'read', LLM_PROVIDER: 'host' })
  const { models } = settingsResolvers(openDb(':memory:'), env).Query.settings()
  expect(models.map((m) => [m.use, m.model, m.from, m.sameAs])).toEqual([
    ['LLM', 'read', 'ENV', null], ['AGENT', 'read', null, 'LLM'], ['CHAT', llmConfig(env, 'CHAT')!.model, null, llmConfig(env, 'CHAT')!.model === 'read' ? 'LLM' : null],
    ['EMBED', embedConfig(env)!.model, null, null],
  ])
})

test('only models that can do the job are offered, with their cheapest price and all hosts', () => {
  const all = ['temperature', 'max_tokens', 'reasoning', 'tools', 'response_format']
  const of = (model_id: string, tag: string, prompt: string, supported_parameters = all) => ({ model_id, model_name: model_id.toUpperCase(), tag, provider_name: tag.split('/')[0], context_length: 1000, supported_parameters, pricing: { prompt, completion: '0.000002' } })
  const list = [of('a/one', 'dear/fp8', '0.000003'), of('a/one', 'cheap', '0.000001'), of('a/one', 'dear/fast', '0.000009'), of('a/no-tools', 'cheap', '0', all.filter((p) => p !== 'tools')), of('z-ai/glm-5.3-flash', 'x', '0.0000001'), of('e/embed', 'x', '0.00000001', [])]
  const choices = choicesFrom(list, new Set(['e/embed']), 'AGENT')
  expect(choices.map((c) => c.id)).toEqual(['z-ai/glm-5.3-flash', 'a/one'])
  expect(choices[1]).toMatchObject({ input: 1, output: 2, hosts: [{ id: 'dear' }, { id: 'cheap' }] })
  expect(choicesFrom(list, new Set(['e/embed']), 'LLM').map((c) => c.id)).toContain('a/no-tools')
  expect(choicesFrom(list, new Set(['e/embed']), 'EMBED').map((c) => c.id)).toEqual(['e/embed'])
})

test('a test says in plain words how it went', async () => {
  expect(await testModel('CHAT', {})).toMatchObject({ ok: false, message: 'Add a key first.' })
  let reply: { status: number; body: unknown } = { status: 401, body: { error: { message: 'SECRET' } } }
  const server = createServer((_, res) => res.writeHead(reply.status, { 'content-type': 'application/json' }).end(JSON.stringify(reply.body))).listen(0, '127.0.0.1')
  await new Promise((r) => server.once('listening', r))
  const local = { LLM_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, LLM_MODEL: 'm' }
  expect(await testModel('LLM', local)).toMatchObject({ ok: false, message: 'The key was refused. Check that you copied all of it.' })
  const say = (message: object) => (reply = { status: 200, body: { id: '1', object: 'chat.completion', created: 1, model: 'm', choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', ...message } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } } })
  say({ content: '{"facts":[{"kind":"need","value":"A designer","line":1}]}' })
  expect(await testModel('LLM', local)).toMatchObject({ ok: true })
  say({ content: 'Ada is a person.' })
  expect(await testModel('AGENT', local)).toMatchObject({ ok: false, message: expect.stringContaining("didn't use the tool") })
  say({ content: '', tool_calls: [{ id: 'c', type: 'function', function: { name: 'look_up_person', arguments: '{"name":"Ada"}' } }] })
  expect(await testModel('AGENT', local)).toMatchObject({ ok: true })
  await new Promise((r) => server.close(r))
  expect(await testModel('LLM', { ...local, LLM_BASE_URL: 'http://127.0.0.1:1/v1' })).toMatchObject({ ok: false })
  expect(explain(new TypeError('fetch failed'), 'http://127.0.0.1:1/v1')).toBe('Nothing answers at 127.0.0.1:1. Is it running?')
}, 30_000)
