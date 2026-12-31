// @vitest-environment node
import { createYoga } from 'graphql-yoga'
import { createRequire } from 'node:module'
import { beforeEach, expect, test, vi } from 'vitest'
import { openDb, type Db } from './db.ts'
import { switchOn } from './ai/fixtures.ts'
import { buildSchema } from './schema.ts'

// Vitest loads a second copy of graphql for our own files, and Yoga hides errors that aren't from its copy.
vi.mock('graphql', () => createRequire(import.meta.url)('graphql'))

let db: Db
let gql: (query: string, variables?: object) => Promise<any>

beforeEach(async () => {
  db = switchOn(openDb(':memory:'))
  const yoga = createYoga({ schema: buildSchema(db), logging: false })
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
    { personId: 1, channel: "manual", body: "raising a seed round", sentAt: "2026-01-01T00:00:00Z" }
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
    { personId: 1, channel: "manual", body: "kept?", sentAt: "2026-01-01T00:00:00Z" },
    { personId: 999, channel: "manual", body: "no such person", sentAt: "2026-01-01T00:00:00Z" }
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
  const db = switchOn(openDb(':memory:'))
  db.exec("INSERT INTO people (name, source, external_id) VALUES ('Me', 'manual', 'me'), ('Me', 'telegram', 'me')")
  const yoga = createYoga({ schema: buildSchema(db), logging: false })
  const res = await yoga.fetch('http://test/graphql?query={people{isMe}}')
  expect((await res.json()).data.people.map((p: { isMe: boolean }) => p.isMe).sort()).toEqual([false, true])
})

const SET = 'mutation ($on: Taggable = PERSON, $id: ID = 1, $props: Props!) { setProps(on: $on, id: $id, props: $props) }'
const setProps = async (props: unknown, rest: object = {}) => {
  const { data, errors } = await gql(SET, { props, ...rest })
  return errors ? errors[0].message : data.setProps
}
const ADD = 'mutation ($input: NoteInput!, $props: Props) { addNote(input: $input, props: $props) { id scope kind title body done tags props } }'

test('scopes count people and messages per source, without me', async () => {
  db.exec(`INSERT INTO people (id, name, source, external_id) VALUES (10, 'Me', 'manual', 'me'), (11, 'Cat', 'telegram', 'c'), (12, 'Dan', 'telegram', 'd'), (13, 'Eve', 'twitter', 'e'), (14, 'Me', 'telegram', 'me');
    INSERT INTO messages (person_id, channel, body, sent_at) VALUES (11, 'telegram', 'x', '2026-01-01'), (11, 'telegram', 'x', '2026-01-01'), (11, 'email', 'x', '2026-01-01')`)
  expect((await gql('{ scopes { name people messages } }')).data.scopes).toEqual([
    { name: 'telegram', people: 3, messages: 2 },
    { name: 'manual', people: 2, messages: 0 },
    { name: 'twitter', people: 1, messages: 0 },
    { name: 'email', people: 0, messages: 1 },
  ])
})

test('a scope limits people, facts, insights and messages', async () => {
  db.exec(`INSERT INTO people (id, name, source) VALUES (11, 'Cat', 'telegram'), (12, 'Dan', 'twitter');
    INSERT INTO messages (id, person_id, channel, body, sent_at) VALUES (1, 11, 'telegram', 'seed cat', '2026-01-01'), (2, 12, 'twitter', 'seed dan', '2026-01-01');
    INSERT INTO facts (person_id, message_id, kind, value, origin) VALUES (11, 1, 'need', 'cat', 'x'), (12, 2, 'need', 'dan', 'x');
    INSERT INTO insights (person_id, title, body) VALUES (11, 'cat', ''), (12, 'dan', ''), (NULL, 'nobody', '')`)
  const query = 'query ($s: String) { people(scope: $s) { name } facts(scope: $s) { value } insights(scope: $s) { title } searchMessages(query: "seed", scope: $s) { body } }'
  expect((await gql(query, { s: 'telegram' })).data).toEqual({
    people: [{ name: 'Cat' }], facts: [{ value: 'cat' }], insights: [{ title: 'cat' }], searchMessages: [{ body: 'seed cat' }],
  })
  const { data } = await gql(query)
  expect(Object.values<any[]>(data).map((rows) => rows.length)).toEqual([4, 2, 3, 2])
})

test('tags are cleaned up, and people can be found by them', async () => {
  expect(await setProps({ tags: ['#Seed Round', 'seed  round', '# Private', '#one #two', 'a, b', ' ', '#', 'C#', 'work/Client'] })).toEqual({
    tags: ['seed-round', 'private', 'one', 'two', 'a', 'b', 'c#', 'work/client'],
  })
  await setProps({ tags: ['seed'] }, { id: 2 })
  const { data } = await gql('{ a: people(tag: "seed-round") { name tags } b: people(tag: "#Seed Round") { name } c: people(tag: "nope") { name } d: people(tag: "SEED", scope: "manual") { name } }')
  expect(data).toMatchObject({ a: [{ name: 'Ada', tags: expect.arrayContaining(['seed-round']) }], b: [{ name: 'Ada' }], c: [], d: [{ name: 'Ben' }] })
})

test('setProps replaces whole keys, removes null ones and keeps the rest', async () => {
  await setProps({ city: 'Rome', address: { street: 'A', zip: 1 }, list: [1, null, { a: null }] })
  expect(await setProps({ address: { street: 'B', floor: null }, city: null, missing: null })).toEqual({
    address: { street: 'B', floor: null }, list: [1, null, { a: null }],
  })
  expect(await setProps({})).toHaveProperty('address')
  expect((await gql('{ person(id: 1) { props } other: person(id: 2) { props } }')).data).toEqual({
    person: { props: { address: { street: 'B', floor: null }, list: [1, null, { a: null }] } }, other: { props: {} },
  })
  await setProps({ tags: ['x'] })
  expect(await setProps({ tags: null })).not.toHaveProperty('tags')
})

test('setProps works on insights too', async () => {
  await gql('mutation { addInsight(input: { title: "x", body: "" }) { id } }')
  await setProps({ tags: ['Later'], status: 'done' }, { on: 'INSIGHT' })
  expect((await gql('{ insights { tags props } }')).data.insights).toEqual([{ tags: ['later'], props: { tags: ['later'], status: 'done' } }])
})

test('odd property names are stored like any other', async () => {
  const odd = JSON.parse('{"__proto__":{"admin":true},"constructor":"x","a.b":1,"$":2,"":3}')
  await setProps(odd)
  const { person } = (await gql('{ person(id: 1) { props tags } }')).data
  expect(JSON.stringify(person.props)).toBe(JSON.stringify(odd))
  expect(person.tags).toEqual([])
  expect(({} as any).admin).toBeUndefined()
})

test('bad properties are refused with a reason, and change nothing', async () => {
  await setProps({ keep: 1 })
  expect(await setProps({ tags: 'private' })).toContain('list')
  expect(await setProps({ tags: [{ a: 1 }] })).toContain('list')
  expect(await setProps({ Tags: ['private'] })).toContain('lower case')
  expect(await setProps(['a'])).toContain('JSON object')
  expect(await setProps('a')).toContain('JSON object')
  expect(await setProps({ a: 1 }, { id: 999 })).toBe('No person with id 999')
  expect(await setProps({ a: 1 }, { id: 'x' })).toBe('No person with id x')
  expect((await gql('mutation { setProps(on: PERSON, id: 1, props: { a: 1 }) }')).errors[0].message).toContain('variable')
  expect((await gql('{ person(id: 1) { props } }')).data.person.props).toEqual({ keep: 1 })
})

test('notes can be added, changed, ticked and deleted', async () => {
  const added = (await gql(ADD, { input: { kind: 'task', title: ' Hire a designer ' }, props: { tags: ['#Team'], due: '2026-02-01' } })).data.addNote
  expect(added).toEqual({
    id: '1', scope: 'world', kind: 'task', title: 'Hire a designer', body: '', done: false, tags: ['team'], props: { tags: ['team'], due: '2026-02-01' },
  })
  await gql(ADD, { input: { title: 'Elsewhere', scope: 'telegram', kind: ' ' } })
  const update = (input: object, id = 1) => gql('mutation ($id: ID!, $input: NoteInput!) { updateNote(id: $id, input: $input) { kind title body done tags } }', { id, input })
  expect((await update({ done: true, body: 'Soon' })).data.updateNote).toEqual({ kind: 'task', title: 'Hire a designer', body: 'Soon', done: true, tags: ['team'] })
  expect((await update({ done: false, body: '' })).data.updateNote).toMatchObject({ body: '', done: false })
  expect((await gql('{ notes { title } null: notes(scope: null) { title } telegram: notes(scope: "telegram") { title kind } }')).data).toEqual({
    notes: [{ title: 'Hire a designer' }], null: [{ title: 'Hire a designer' }], telegram: [{ title: 'Elsewhere', kind: 'note' }],
  })
  expect((await gql('mutation { a: deleteNote(id: 1) b: deleteNote(id: 1) }')).data).toEqual({ a: true, b: false })
  expect((await gql('{ notes { id } }')).data.notes).toEqual([])
})

test('a coding agent can read the notes without the private ones', async () => {
  await gql(ADD, { input: { title: 'Open' } })
  await gql(ADD, { input: { title: 'Hidden' }, props: { tags: ['#Private'] } })
  const { data } = await gql('{ notes { title } open: notes(private: false) { title } hidden: notes(private: true) { title } }')
  expect(data).toEqual({ notes: [{ title: 'Open' }, { title: 'Hidden' }], open: [{ title: 'Open' }], hidden: [{ title: 'Hidden' }] })
})

test('bad notes are refused with a reason, and nothing is stored', async () => {
  for (const input of [{}, { title: '' }, { title: '  ' }, { title: null }])
    expect((await gql(ADD, { input })).errors[0].message).toBe('A note needs a title')
  expect((await gql(ADD, { input: { title: 'x' }, props: { tags: 'private' } })).errors[0].message).toContain('list')
  expect((await gql(ADD, { input: { title: 3 } })).errors).toHaveLength(1)
  expect((await gql('{ notes { id } }')).data.notes).toEqual([])

  await gql(ADD, { input: { title: 'Kept' } })
  expect((await gql('mutation { updateNote(id: 1, input: { title: " ", body: "x" }) { id } }')).errors[0].message).toBe('A note needs a title')
  expect((await gql('mutation { updateNote(id: 99, input: { title: "x" }) { id } }')).errors[0].message).toBe('No note with id 99')
  expect((await gql('{ notes { title body } }')).data.notes).toEqual([{ title: 'Kept', body: '' }])
})

test('insights with the same score start with the newest, going by their messages or else when they were made', async () => {
  const db = switchOn(openDb(':memory:'))
  db.exec(`INSERT INTO people (id, name) VALUES (1, 'Ada');
    INSERT INTO messages (id, person_id, channel, from_me, body, sent_at) VALUES (1, 1, 't', 0, 'new', '2026-12-01T10:00:00Z'), (2, 1, 't', 0, 'old', '2026-01-01T10:00:00Z');
    INSERT INTO insights (id, title, body, score) VALUES (1, 'new', '', 0.7), (2, 'old', '', 0.7), (3, 'none', '', 0.7), (4, 'best', '', 0.9);
    INSERT INTO insight_messages VALUES (1, 1), (2, 2);`)
  const yoga = createYoga({ schema: buildSchema(db), logging: false })
  const res = await yoga.fetch(`http://test/graphql?query=${encodeURIComponent('{ insights { title } }')}`)
  expect(((await res.json()) as any).data.insights.map((i: any) => i.title)).toEqual(['best', 'none', 'new', 'old'])
})

test('facts are ranked by how recent they are and how much I wrote to the person', async () => {
  const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()
  const say = (id: number, kind: string, days: number) => {
    db.prepare("INSERT INTO messages (id, person_id, channel, body, sent_at) VALUES (?, 1, 'x', 'hi', ?)").run(id, at(days))
    db.prepare("INSERT INTO facts (person_id, message_id, kind, value, origin) VALUES (1, ?, ?, ?, 'rule')").run(id, kind, `${kind} ${days}`)
  }
  say(1, 'need', 400)
  say(2, 'need', 60)
  say(3, 'offer', 100)
  say(4, 'plan', 5)
  say(5, 'skill', 4000)
  // Ben offered the same as long ago, and I write to him.
  db.prepare("INSERT INTO messages (id, person_id, channel, from_me, body, sent_at) VALUES (6, 2, 'x', 0, 'hi', ?), (7, 2, 'x', 1, 'hi', ?), (8, 2, 'x', 1, 'hi', ?)").run(at(100), at(99), at(98))
  db.exec("INSERT INTO facts (person_id, message_id, kind, value, origin) VALUES (2, 6, 'offer', 'from Ben', 'rule')")
  const { data } = await gql(`{
    all: facts(kinds: ["need", "offer", "plan"]) { value stale saidAt weight } newest: facts(newestFirst: true) { value }
    fresh: facts(fresh: true) { value } n: factCount(fresh: true) old: factCount(fresh: false) month: facts(days: 30) { value } monthCount: factCount(days: 30)
  }`)
  const values = (facts: { value: string }[]) => facts.map((f) => f.value)
  expect(values(data.all)).toEqual(['from Ben', 'plan 5', 'offer 100', 'need 60', 'need 400'])
  expect(data.all.map((f: any) => f.stale)).toEqual([false, false, false, false, true])
  expect(data.all[0].weight).toBeCloseTo(0.5 ** (100 / 365) * (0.5 + (0.5 * Math.log(3)) / Math.log(64)), 3)
  expect(Date.parse(data.all[1].saidAt)).toBeCloseTo(Date.now() - 5 * 86_400_000, -5)
  expect(values(data.newest)).toEqual(['plan 5', 'need 60', 'from Ben', 'offer 100', 'need 400', 'skill 4000'])
  expect(values(data.fresh)).not.toContain('need 400')
  expect(values(data.month)).toEqual(['plan 5'])
  expect(data.monthCount).toBe(1)
  expect([data.n, data.old]).toEqual([5, 1])
})

test('the graph counts everybody at once instead of asking for each person', async () => {
  for (let i = 0; i < 20; i++) await gql(`mutation { addPerson(input: { name: "P${i}" }) { id } }`)
  await gql('mutation ($m: [MessageInput!]!) { addMessages(input: $m) }', { m: [
    { personId: '1', channel: 'manual', fromMe: true, body: 'Hi', sentAt: '2026-01-02T00:00:00Z' },
    { personId: '1', channel: 'manual', body: 'Hello', sentAt: '2026-01-03T00:00:00Z' },
  ] })
  const get = vi.spyOn(Object.getPrototypeOf(db.prepare('SELECT 1')), 'get')
  const { data } = await gql('{ graph { people { id messageCount lastMessageAt talkedTo meetingCount callCount lastContactAt } } }')
  const asked = get.mock.calls.length
  get.mockRestore()
  expect(asked).toBeLessThan(5)
  const nothing = { messageCount: 0, lastMessageAt: null, talkedTo: false, meetingCount: 0, callCount: 0, lastContactAt: null }
  expect(data.graph.people.slice(0, 2)).toEqual([
    { id: '1', messageCount: 2, lastMessageAt: '2026-01-03T00:00:00.000Z', talkedTo: true, meetingCount: 0, callCount: 0, lastContactAt: '2026-01-03T00:00:00.000Z' },
    { id: '2', ...nothing },
  ])
})

test('messages need a real time and the source of their person, and are stored with one spelling of the time', async () => {
  const add = (sentAt: string, channel = 'manual') => gql('mutation ($m: [MessageInput!]!) { addMessages(input: $m) }', { m: [{ personId: 1, channel, body: 'x', sentAt }] })
  for (const bad of ['yesterday', '', '2026-13-01', '2026-02-30T10:00:00Z', '2026-05-01T25:00:00Z', '1', 'May 1, 2026']) expect((await add(bad)).errors?.[0].message, bad).toContain('sentAt must be')
  expect((await add('2026-05-01', 'telegram')).errors[0].message).toContain('"manual" for person 1')
  expect(db.prepare('SELECT count(*) AS n FROM messages').get()).toEqual({ n: 0 })
  for (const good of ['2026-05-01', '2026-05-01T09:30:00Z', '2026-05-01T09:30:00+02:00', '2026-05-01 09:30', '2028-02-29T00:00:00Z']) expect((await add(good)).errors, good).toBeUndefined()
  expect(db.prepare('SELECT sent_at AS at FROM messages ORDER BY id').all().map((r) => r.at)).toEqual(['2026-05-01T00:00:00.000Z', '2026-05-01T09:30:00.000Z', '2026-05-01T07:30:00.000Z', '2026-05-01T09:30:00.000Z', '2028-02-29T00:00:00.000Z'])
})

test('a person needs a name', async () => {
  expect((await gql('mutation { addPerson(input: { name: "  " }) { id } }')).errors[0].message).toContain('needs a name')
})

test('a note that is private from the start never counts as one taken away', async () => {
  const taken = () => db.prepare('SELECT n FROM ai_restrictions').get()!.n
  const before = taken()
  const add = 'mutation ($p: Props) { addNote(input: { title: "Doctor" }, props: $p) { id tags } }'
  expect((await gql(add, { p: { tags: ['Private'] } })).data.addNote.tags).toEqual(['private'])
  expect(db.prepare('SELECT ai_private AS p FROM notes').get()).toEqual({ p: 1 })
  expect(taken()).toBe(before)
  expect((await gql(add, { p: { Tags: ['private'] } })).errors[0].message).toContain('lower case')
  expect(db.prepare('SELECT count(*) AS n FROM notes').get()).toEqual({ n: 1 })
})

test('making a note of My world private stops what is being sent, once', async () => {
  const taken = () => Number(db.prepare('SELECT n FROM ai_restrictions').get()!.n)
  const { data } = await gql('mutation { addNote(input: { title: "Plan" }) { id } }')
  const before = taken()
  const tag = (tags: string[]) => gql('mutation ($id: ID!, $p: Props!) { setProps(on: NOTE, id: $id, props: $p) }', { id: data.addNote.id, p: { tags } })
  await tag(['work'])
  expect(taken()).toBe(before)
  await tag(['work', 'private'])
  expect(taken()).toBe(before + 1)
  await tag(['private'])
  expect(taken()).toBe(before + 1)
})
