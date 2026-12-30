// @vitest-environment node
import { createYoga } from 'graphql-yoga'
import { beforeEach, expect, test } from 'vitest'
import { openDb } from './db.ts'
import { buildSchema } from './schema.ts'

let gql: (query: string, variables?: object) => Promise<any>

beforeEach(async () => {
  const yoga = createYoga({ schema: buildSchema(openDb(':memory:')), logging: false })
  gql = async (query, variables) => {
    const res = await yoga.fetch('http://test/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables }),
    })
    return res.json()
  }
  await gql(`mutation {
    a: addPerson(input: { name: "Ada", company: "Orbit" }) { id }
    b: addPerson(input: { name: "Ben" }) { id }
  }`)
})

test('graph returns people and their connections', async () => {
  await gql('mutation { connect(input: { source: 1, target: 2, strength: 2 }) { id } }')
  const { data } = await gql('{ graph { people { name } connections { source target strength } } }')
  expect(data.graph).toEqual({
    people: [{ name: 'Ada' }, { name: 'Ben' }],
    connections: [{ source: '1', target: '2', strength: 2 }],
  })
})

test('people search matches company', async () => {
  const { data } = await gql('{ people(search: "orbit") { name } }')
  expect(data.people).toEqual([{ name: 'Ada' }])
})

test('message search is full-text and tolerates FTS syntax', async () => {
  await gql(`mutation { addMessages(input: [
    { personId: 1, channel: "email", body: "raising a seed round", sentAt: "2026-01-01T00:00:00Z" }
  ]) }`)
  const q = 'query ($q: String!) { searchMessages(query: $q) { fromMe person { name } } }'
  expect((await gql(q, { q: 'seed raising' })).data.searchMessages).toEqual([
    { fromMe: false, person: { name: 'Ada' } },
  ])
  expect((await gql(q, { q: 'seed" OR (' })).errors).toBeUndefined()
  expect((await gql(q, { q: '  ' })).data.searchMessages).toEqual([])
})

test('a failing message batch is rolled back', async () => {
  const res = await gql(`mutation { addMessages(input: [
    { personId: 1, channel: "email", body: "kept?", sentAt: "2026-01-01T00:00:00Z" },
    { personId: 999, channel: "email", body: "no such person", sentAt: "2026-01-01T00:00:00Z" }
  ]) }`)
  expect(res.errors).toHaveLength(1)
  expect((await gql('{ person(id: 1) { messages { id } } }')).data.person.messages).toEqual([])
})

test('insights are ranked by score', async () => {
  await gql(`mutation {
    low: addInsight(input: { title: "low", body: "", score: 0.1 }) { id }
    high: addInsight(input: { personId: 1, title: "high", body: "", score: 0.9 }) { id }
  }`)
  const { data } = await gql('{ insights { title person { name } } }')
  expect(data.insights).toEqual([
    { title: 'high', person: { name: 'Ada' } },
    { title: 'low', person: null },
  ])
})

test('an insight belongs to everyone involved, the main person first', async () => {
  await gql('mutation { addInsight(input: { personId: 2, otherPersonIds: [1, 2], title: "match", body: "" }) { id } }')
  const { data } = await gql('{ insights { person { name } people { name } messageIds } people { name insights { title } } }')
  expect(data.insights).toEqual([{ person: { name: 'Ben' }, people: [{ name: 'Ben' }, { name: 'Ada' }], messageIds: [] }])
  expect(data.people.map((p: any) => p.insights)).toEqual([[{ title: 'match' }], [{ title: 'match' }]])
})

test('jobs are counted by status', async () => {
  const { data } = await gql('{ jobs { status count } }')
  expect(data.jobs).toEqual(['queued', 'running', 'done', 'failed'].map((status) => ({ status, count: 0 })))
})

test('isMe only marks the node the importer creates for you', async () => {
  const db = openDb(':memory:')
  db.exec("INSERT INTO people (name, source, external_id) VALUES ('Me', 'manual', 'me'), ('Me', 'telegram', 'me')")
  const yoga = createYoga({ schema: buildSchema(db), logging: false })
  const res = await yoga.fetch('http://test/graphql?query={people{isMe}}')
  expect((await res.json()).data.people.map((p: { isMe: boolean }) => p.isMe).sort()).toEqual([false, true])
})
