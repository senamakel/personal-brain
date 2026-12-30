import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { gql } from './api.ts'

const sent: any[] = []
const reply = ({ query }: { query: string }) => (query.includes('bad') ? { errors: [{ message: 'No such field' }] } : { data: { asked: query } })
beforeEach(() => {
  sent.length = 0
  vi.stubGlobal('fetch', async (_: string, { body }: { body: string }) => {
    const asked = JSON.parse(body)
    sent.push(asked)
    return Response.json(Array.isArray(asked) ? asked.map(reply) : reply(asked))
  })
})
afterEach(() => vi.unstubAllGlobals())

test('what is asked at the same moment is one request, and the same question is asked once', async () => {
  const answers = await Promise.all([gql('{ a }'), gql('{ b }', { x: 1 }), gql('{ a }')])
  expect(sent).toEqual([[{ query: '{ a }' }, { query: '{ b }', variables: { x: 1 } }]])
  expect(answers).toEqual([{ asked: '{ a }' }, { asked: '{ b }' }, { asked: '{ a }' }])
  await gql('{ a }')
  expect(sent[1]).toEqual({ query: '{ a }' })
})

test('one that fails does not take the others along', async () => {
  const [good, bad] = await Promise.allSettled([gql('{ a }'), gql('{ bad }')])
  expect(good).toMatchObject({ value: { asked: '{ a }' } })
  expect(bad).toMatchObject({ reason: new Error('No such field') })
})

test('slow ones go on their own after the rest, and every change is sent', async () => {
  await Promise.all([gql('{ slow }', undefined, true), gql('{ a }'), gql('{ b }')])
  expect(sent).toEqual([[{ query: '{ a }' }, { query: '{ b }' }], { query: '{ slow }' }])
  sent.length = 0
  await Promise.all([gql('mutation { add }'), gql('mutation { add }')])
  expect(sent).toEqual([{ query: 'mutation { add }' }, { query: 'mutation { add }' }])
})
