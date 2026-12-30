// @vitest-environment node
import { createYoga } from 'graphql-yoga'
import { beforeEach, expect, test } from 'vitest'
import { openDb, type Db } from './db.ts'
import { switchOn } from './ai/fixtures.ts'
import { buildSchema } from './schema.ts'

let db: Db
let gql: (query: string, variables?: object) => Promise<any>

/** Ada and Ben are on Telegram, Cat and Dan on LinkedIn. I only wrote to Ada and Cat. Dan has no messages. */
beforeEach(() => {
  db = switchOn(openDb(':memory:'))
  db.exec(`
    INSERT INTO people (id, name, source, external_id, props) VALUES
      (1, 'Me', 'manual', 'me', '{"tags":["vip"]}'), (2, 'Ada', 'telegram', 'a', '{"tags":["vip","seed"]}'),
      (3, 'ben', 'telegram', 'b', '{"tags":["vip"]}'), (4, 'Cat', 'linkedin', 'c', '{"tags":["vip"]}'), (5, 'Dan', 'linkedin', 'd', '{}');
    INSERT INTO messages (id, person_id, channel, from_me, body, sent_at) VALUES
      (1, 2, 'telegram', 0, 'x', '2025-11-30T10:00:00Z'), (2, 2, 'telegram', 1, 'x', '2026-02-01T10:00:00Z'),
      (3, 3, 'telegram', 0, 'x', '2026-02-03T10:00:00Z'), (4, 4, 'linkedin', 1, 'x', '2026-01-05T10:00:00Z');
    INSERT INTO facts (person_id, message_id, kind, value, origin) VALUES
      (2, 1, 'need', 'a designer', 'x'), (3, 3, 'need', 'a lawyer', 'x'), (3, 3, 'offer', 'design', 'x'), (4, 4, 'plan', 'design week', 'x');
    INSERT INTO insights (person_id, title, body, props) VALUES (2, 'open', '', '{}'), (3, 'done', '', '{"status":"done"}'), (4, 'cat', '', '{}');`)
  const yoga = createYoga({ schema: buildSchema(db), logging: false })
  gql = async (query, variables) => {
    const res = await yoga.fetch('http://test/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables }),
    })
    const { data, errors } = (await res.json()) as any
    if (errors) throw new Error(errors[0].message)
    return data
  }
})
const names = (page: { people: { name: string }[] }) => page.people.map((p) => p.name)

test('stats count everything but me, and fill the months without messages', async () => {
  const query = 'query ($scope: String) { stats(scope: $scope) { people talkedTo messages facts insights activity { month sent received } factKinds { name count } } }'
  expect((await gql(query)).stats).toEqual({
    people: 4, talkedTo: 2, messages: 4, facts: 4, insights: 3,
    activity: [
      { month: '2025-11', sent: 0, received: 1 },
      { month: '2025-12', sent: 0, received: 0 },
      { month: '2026-01', sent: 1, received: 0 },
      { month: '2026-02', sent: 1, received: 1 },
    ],
    factKinds: [{ name: 'need', count: 2 }, { name: 'offer', count: 1 }, { name: 'plan', count: 1 }],
  })
  expect((await gql(query, { scope: 'linkedin' })).stats).toEqual({
    people: 2, talkedTo: 1, messages: 1, facts: 1, insights: 1,
    activity: [{ month: '2026-01', sent: 1, received: 0 }],
    factKinds: [{ name: 'plan', count: 1 }],
  })
  expect((await gql(query, { scope: 'manual' })).stats).toMatchObject({ people: 0, activity: [], factKinds: [] })
})

test('a message with a broken date does not break the activity', async () => {
  db.exec("INSERT INTO messages (person_id, channel, body, sent_at) VALUES (5, 'x', '', 'yesterday'), (5, 'x', '', '12')")
  expect((await gql('{ stats(scope: "x") { messages activity { month } } }')).stats).toEqual({ messages: 2, activity: [] })
})

test('peoplePage sorts, filters and counts the whole result', async () => {
  const page = async (args: string) => (await gql(`{ peoplePage(${args}) { total people { name } } }`)).peoplePage
  expect((await gql('{ peoplePage { total people { name messageCount lastMessageAt talkedTo } } }')).peoplePage).toEqual({
    total: 4,
    people: [
      { name: 'ben', messageCount: 1, lastMessageAt: '2026-02-03T10:00:00Z', talkedTo: false },
      { name: 'Ada', messageCount: 2, lastMessageAt: '2026-02-01T10:00:00Z', talkedTo: true },
      { name: 'Cat', messageCount: 1, lastMessageAt: '2026-01-05T10:00:00Z', talkedTo: true },
      { name: 'Dan', messageCount: 0, lastMessageAt: null, talkedTo: false },
    ],
  })
  expect(names(await page('sort: MESSAGES'))).toEqual(['Ada', 'ben', 'Cat', 'Dan'])
  expect(names(await page('sort: NAME'))).toEqual(['Ada', 'ben', 'Cat', 'Dan'])
  expect(await page('sort: NAME, offset: 1, limit: 2')).toEqual({ total: 4, people: [{ name: 'ben' }, { name: 'Cat' }] })
  expect(names(await page('talkedTo: false'))).toEqual(['ben', 'Dan'])
  expect(names(await page('talkedTo: true, scope: "telegram"'))).toEqual(['Ada'])
  expect(await page('tag: "vip", scope: "telegram", limit: 1')).toEqual({ total: 2, people: [{ name: 'ben' }] })
  expect(names(await page('search: "AD"'))).toEqual(['Ada'])
  expect(await page('offset: 10')).toEqual({ total: 4, people: [] })
})

test('people with the same name and date appear on exactly one page', async () => {
  const add = db.prepare("INSERT INTO people (name, source) VALUES ('Twin', 'twins')")
  for (let i = 0; i < 9; i++) add.run()
  for (const sort of ['RECENT', 'MESSAGES', 'NAME']) {
    const ids = []
    for (const offset of [0, 3, 6])
      ids.push(...(await gql(`{ peoplePage(scope: "twins", sort: ${sort}, limit: 3, offset: ${offset}) { people { id } } }`)).peoplePage.people)
    expect(new Set(ids.map((p) => p.id)).size).toBe(9)
  }
})

test('message totals are the same for a person from any query', async () => {
  const { person, none } = await gql('{ person(id: 2) { messageCount lastMessageAt talkedTo } none: person(id: 5) { messageCount lastMessageAt talkedTo } }')
  expect(person).toEqual({ messageCount: 2, lastMessageAt: '2026-02-01T10:00:00Z', talkedTo: true })
  expect(none).toEqual({ messageCount: 0, lastMessageAt: null, talkedTo: false })
})

test('facts and factCount use the same filters', async () => {
  const cases: [string, string[]][] = [
    ['talkedTo: true', ['design week', 'a designer']],
    ['talkedTo: false', ['design', 'a lawyer']],
    ['scope: "telegram", search: "DESIGN"', ['design', 'a designer']],
    ['kinds: ["need"], scope: "telegram"', ['a lawyer', 'a designer']],
    ['scope: "nowhere"', []],
  ]
  for (const [args, values] of cases) {
    const data = await gql(`{ facts(${args}) { value } factCount(${args}) }`)
    expect(data, args).toEqual({ facts: values.map((value) => ({ value })), factCount: values.length })
  }
  expect((await gql('{ facts(offset: 1, limit: 2) { value } factCount }'))).toEqual({
    facts: [{ value: 'a lawyer' }, { value: 'design week' }], factCount: 4,
  })
})

test('insights filter by scope and status', async () => {
  const titles = async (args: string) => (await gql(`{ insights(${args}) { title } }`)).insights.map((i: any) => i.title)
  expect(await titles('status: "open"')).toEqual(['cat', 'open'])
  expect(await titles('status: "done"')).toEqual(['done'])
  expect(await titles('status: "open", scope: "telegram"')).toEqual(['open'])
  expect(await titles('scope: "linkedin"')).toEqual(['cat'])
  expect(await titles('limit: 50')).toHaveLength(3)
})

test('recent jobs come newest first', async () => {
  db.exec(`INSERT INTO jobs (kind, person_id, status, run_at, attempts, error, tokens, cost, updated_at) VALUES
    ('matchmaker', 2, 'failed', 0, 3, 'boom', 10, 0.5, '2026-01-02 00:00:00'), ('follow-up', 2, 'done', 0, 0, NULL, 5, 0, '2026-01-03 00:00:00')`)
  expect((await gql('{ recentJobs { kind person { name } status attempts error tokens cost updatedAt } }')).recentJobs).toEqual([
    { kind: 'follow-up', person: { name: 'Ada' }, status: 'done', attempts: 0, error: null, tokens: 5, cost: 0, updatedAt: '2026-01-03 00:00:00' },
    { kind: 'matchmaker', person: { name: 'Ada' }, status: 'failed', attempts: 3, error: 'boom', tokens: 10, cost: 0.5, updatedAt: '2026-01-02 00:00:00' },
  ])
  expect((await gql('{ recentJobs(source: "telegram") { id } none: recentJobs(source: "linkedin") { id } }'))).toMatchObject({ recentJobs: [{}, {}], none: [] })
  expect((await gql('{ recentJobs(limit: 1) { kind } }')).recentJobs).toEqual([{ kind: 'follow-up' }])
})

test('tags on people are counted per scope, most used first', async () => {
  expect(await gql('{ tags { name count } telegram: tags(scope: "telegram") { name count } }')).toEqual({
    tags: [{ name: 'vip', count: 3 }, { name: 'seed', count: 1 }],
    telegram: [{ name: 'vip', count: 2 }, { name: 'seed', count: 1 }],
  })
})
