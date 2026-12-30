import { readFileSync } from 'node:fs'
import { createYoga } from 'graphql-yoga'
import { expect, test, vi } from 'vitest'
import { openDb } from './db.ts'
import { buildSchema } from './schema.ts'
import { isNewer, updateChecker, VERSION } from './updates.ts'

const HOUR = 3_600_000
const answer = (tag_name: unknown, status = 200) => vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify({ tag_name, html_url: 'https://evil.example' }), { status }))

test('the version is the one in package.json', () => {
  expect(VERSION).toBe(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version)
})

test('versions are compared by number, and a pre-release or nonsense is never newer', () => {
  expect([['0.0.2', '0.0.1'], ['v0.0.10', '0.0.9'], ['1.0.0', '0.9.9']].every(([a, b]) => isNewer(a, b))).toBe(true)
  expect([['0.0.1', '0.0.1'], ['0.0.9', '0.0.10'], ['0.9.9', '1.0.0'], ['0.2.0-beta.1', '0.0.1'], ['latest', '0.0.1'], ['1.0.0/../x', '0.0.1']].some(([a, b]) => isNewer(a, b))).toBe(false)
})

test('a newer release is found with one question for twelve hours, which says nothing about the user', async () => {
  let now = 1
  const fetch = answer('v0.0.2')
  const check = updateChecker({ fetch, env: {}, now: () => now, current: '0.0.1' })
  const found = { version: '0.0.2', url: 'https://github.com/tinyhumansai/superbrain/releases/tag/v0.0.2' }
  expect(await Promise.all([check(), check()])).toEqual([found, found])
  now += 11 * HOUR
  await check()
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(fetch.mock.calls[0][1]!.headers).toEqual({ accept: 'application/vnd.github+json', 'user-agent': 'superbrain' })
  now += 2 * HOUR
  await check()
  expect(fetch).toHaveBeenCalledTimes(2)
})

test('the same version, no release, no network and a broken answer are all no update', async () => {
  for (const fetch of [answer('v0.0.1'), answer(null, 404), answer('v9.9.9', 500), answer(7), vi.fn(async () => Promise.reject(new Error('offline')))]) {
    expect(await updateChecker({ fetch, env: {}, current: '0.0.1' })()).toBeNull()
  }
})

test('after a failure it asks again an hour later', async () => {
  let now = 1
  const fetch = vi.fn(async (): Promise<Response> => Promise.reject(new Error('offline')))
  const check = updateChecker({ fetch, env: {}, now: () => now, current: '0.0.1' })
  await check()
  await check()
  expect(fetch).toHaveBeenCalledTimes(1)
  fetch.mockImplementation(answer('v0.0.2') as never)
  now += HOUR
  expect(await check()).toMatchObject({ version: '0.0.2' })
})

test('switched off, it asks nobody', async () => {
  const fetch = answer('v9.9.9')
  expect(await updateChecker({ fetch, env: { UPDATE_CHECK: 'off' } })()).toBeNull()
  expect(fetch).not.toHaveBeenCalled()
})

test('only the dashboard can ask, not a model', async () => {
  const db = openDb(':memory:')
  const ask = async (dashboard: boolean, query: string) => {
    const yoga = createYoga({ schema: buildSchema(db, { dashboard }), logging: false })
    return (await yoga.fetch('http://test/graphql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query }) })).json()
  }
  expect(await ask(true, '{ version }')).toEqual({ data: { version: VERSION } })
  expect((await ask(false, '{ update { version } }')).errors[0].message).toMatch(/Cannot query field/)
})
