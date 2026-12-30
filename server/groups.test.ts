import { createYoga } from 'graphql-yoga'
import { beforeEach, expect, test } from 'vitest'
import { problemWith } from './agents/insights.ts'
import { countJobs, enqueueExisting, enqueueFor } from './agents/queue.ts'
import { readMessages, readPerson, readWorld, searchFacts, searchMessages } from './agents/read.ts'
import { findFacts, findMessages, findPeople } from './chat/find.ts'
import { readPerson as readForChat, statistics } from './chat/look.ts'
import { switchOn } from './ai/fixtures.ts'
import { openDb, type Db } from './db.ts'
import { buildDocuments } from './documents/build.ts'
import { personMarkdown } from './documents/person.ts'
import { importBatch, runLlm, runRules } from './ingest/pipeline.ts'
import { mergePeople, peopleWriter } from './ingest/people.ts'
import type { MessageIn } from './ingest/sources/types.ts'
import type { ChatLine } from './ingest/llm.ts'
import { setProps } from './props.ts'
import { buildSchema } from './schema.ts'

// Ada and I chat, and share a group with Bo, whom I only know from there.
const message = (id: string, more: Partial<MessageIn>): MessageIn => ({ source: 'w', id, personId: 'ada', fromMe: false, body: 'x', sentAt: '2026-01-01T10:00:00Z', ...more })
const TODAY = new Date('2026-06-01')
let db: Db
let ada: number
let bo: number
beforeEach(() => {
  db = switchOn(openDb(':memory:'), 'w')
  importBatch(db, {
    people: [{ source: 'w', id: 'ada', name: 'Ada', nameSource: 'contacts' }, { source: 'w', id: 'bo', name: 'Bo', nameSource: 'profile' }],
    groups: [{ source: 'w', id: 'g', name: 'Book club', members: 12, people: ['ada', 'bo'] }],
    messages: [
      message('1', { body: 'Shall we have lunch next week?' }),
      message('2', { fromMe: true, body: 'Sure, Tuesday works', sentAt: '2026-01-02T10:00:00Z' }),
      message('3', { groupId: 'g', body: 'Can you send me the reading list?', sentAt: '2026-05-01T10:00:00Z' }),
      message('4', { groupId: 'g', personId: 'bo', body: 'Does anybody know a good carpenter?', sentAt: '2026-05-02T10:00:00Z' }),
      message('5', { groupId: 'g', personId: '', fromMe: true, body: 'I will send the carpenter list tomorrow', sentAt: '2026-05-03T10:00:00Z' }),
    ],
    skipped: {},
  })
  runRules(db)
  ada = idOf('ada')
  bo = idOf('bo')
})
const idOf = (id: string) => (db.prepare("SELECT id FROM people WHERE source = 'w' AND external_id = ?").get(id) as { id: number })?.id
const all = (sql: string) => db.prepare(sql).all()
const messageId = (id: string) => (db.prepare('SELECT id FROM messages WHERE external_id = ?').get(id) as { id: number }).id
const ask = async (query: string, variables = {}) => {
  const res = await createYoga({ schema: buildSchema(db), logging: false }).fetch('http://test/graphql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query, variables }) })
  const { data, errors } = (await res.json()) as any
  if (errors) throw new Error(errors[0].message)
  return data
}
const addFact = (person: number, message: string, kind: string, value: string) =>
  db.prepare("INSERT INTO facts (person_id, message_id, kind, value, origin) VALUES (?, ?, ?, ?, 'model')").run(person, messageId(message), kind, value)

test('a group message is no contact: last contact, counts and who you wrote to ignore it', async () => {
  const fields = 'name messageCount lastMessageAt talkedTo messages { body } groupMessageCount groupMessages { body group { name } } groups { name }'
  const { a, b, peoplePage, stats } = await ask(`{ a: person(id: ${ada}) { ${fields} } b: person(id: ${bo}) { ${fields} }
    peoplePage(talkedTo: true) { people { name lastMessageAt } } stats { messages talkedTo activity { month } } }`)
  expect(a).toMatchObject({ messageCount: 2, lastMessageAt: '2026-01-02T10:00:00Z', talkedTo: true, groupMessageCount: 1, groups: [{ name: 'Book club' }] })
  expect(a.messages.map((m: any) => m.body)).toEqual(['Sure, Tuesday works', 'Shall we have lunch next week?'])
  expect(a.groupMessages).toEqual([{ body: 'Can you send me the reading list?', group: { name: 'Book club' } }])
  expect(b).toMatchObject({ messageCount: 0, lastMessageAt: null, talkedTo: false, messages: [], groupMessageCount: 1 })
  expect(peoplePage.people).toEqual([{ name: 'Ada', lastMessageAt: '2026-01-02T10:00:00Z' }])
  expect(stats).toEqual({ messages: 2, talkedTo: 1, activity: [{ month: '2026-01' }] })
  // The tie to me is as strong as our chat, not as the group is loud.
  expect(all(`SELECT strength FROM connections WHERE target_id = ${bo}`)).toEqual([{ strength: 1 }])
})

test('group messages count neither as contact next to meetings and calls, nor for the tie to you', async () => {
  const tie = (id: number) => (db.prepare('SELECT strength FROM connections WHERE target_id = ?').get(id) as { strength: number }).strength
  const fields = 'lastContactAt lastContactKind meetingCount callCount'
  const contact = () => ask(`{ a: person(id: ${ada}) { ${fields} } b: person(id: ${bo}) { ${fields} } peoplePage(sort: RECENT) { people { name lastContactAt } } }`)
  // Ada's group message of May is later than what we wrote to each other.
  expect(await contact()).toEqual({
    a: { lastContactAt: '2026-01-02T10:00:00Z', lastContactKind: 'message', meetingCount: 0, callCount: 0 }, b: { lastContactAt: null, lastContactKind: null, meetingCount: 0, callCount: 0 },
    peoplePage: { people: [{ name: 'Ada', lastContactAt: '2026-01-02T10:00:00Z' }, { name: 'Bo', lastContactAt: null }] },
  })
  expect(tie(ada)).toBeCloseTo(1 + Math.log10(1 + 2))
  expect(tie(bo)).toBe(1)

  db.prepare("INSERT INTO facts (person_id, kind, value, origin) VALUES (?, 'phone', '+14155550100', 'rule')").run(bo)
  const call = { source: 'calls', id: 'c', kind: 'call' as const, startsAt: '2026-02-01T10:00:00.000Z', others: 1, people: [{ handle: '+14155550100', counts: true }] }
  importBatch(db, { people: [], messages: [], events: [call], skipped: {} })
  expect((await contact()).b).toEqual({ lastContactAt: '2026-02-01T10:00:00.000Z', lastContactKind: 'call', meetingCount: 0, callCount: 1 })
  expect(tie(bo)).toBeCloseTo(1 + Math.log10(1 + 1))
})

test('a group can be found and opened', async () => {
  const { groups } = await ask('{ groups(search: "book") { total groups { id name memberCount messageCount members { name } messages { body fromMe person { name isMe } } } } }')
  expect(groups).toMatchObject({ total: 1, groups: [{ name: 'Book club', memberCount: 12, messageCount: 3, members: [{ name: 'Ada' }, { name: 'Bo' }] }] })
  expect(groups.groups[0].messages[0]).toEqual({ body: 'I will send the carpenter list tomorrow', fromMe: true, person: { name: 'Me', isMe: true } })
  await ask('mutation ($props: Props!) { setProps(on: GROUP, id: 1, props: $props) }', { props: { tags: ['books'], city: 'Lisbon' } })
  expect((await ask('{ group(id: 1) { tags props } }')).group).toEqual({ tags: ['books'], props: { tags: ['books'], city: 'Lisbon' } })
  const { searchMessages } = await ask('{ searchMessages(query: "carpenter") { body group { name } } }')
  expect(searchMessages.every((m: any) => m.group.name === 'Book club')).toBe(true)
})

test('the follow-up agent never sees what was said in a group', () => {
  addFact(ada, '3', 'need', 'The reading list')
  const seen = JSON.stringify([readPerson(db, TODAY, ada), searchMessages(db, TODAY, { words: 'send reading list', person: ada })])
  expect(seen).toContain('lunch')
  expect(seen).not.toMatch(/reading/i)
  const proposal = { personIds: [ada], messageIds: [messageId('3')], title: 'Send Ada the list', body: 'She asked for it.' }
  expect(problemWith(db, { ...proposal, agent: 'follow-up' })).toContain('written to a group')
  expect(problemWith(db, { ...proposal, agent: 'follow-up', messageIds: [messageId('1')] })).toBeNull()
  // There is nothing to follow up with somebody who never wrote to me.
  enqueueExisting(db)
  expect(all('SELECT kind, person_id FROM jobs ORDER BY kind')).toEqual([{ kind: 'follow-up', person_id: ada }, { kind: 'matchmaker', person_id: ada }])
  db.exec('DELETE FROM jobs')
  enqueueFor(db, ada, 'need', 0, true)
  expect(all('SELECT kind FROM jobs')).toEqual([{ kind: 'matchmaker' }])
  expect(countJobs(db).queued).toBe(1)
})

test('where a model may see a group message, it says so', () => {
  addFact(ada, '3', 'need', 'A reading list')
  expect(searchFacts(db, TODAY, { words: 'reading', scope: 'w' })).toMatchObject([{ said_in_a_group: 'Book club' }])
  expect(readPerson(db, TODAY, ada, { groups: true })!.facts).toMatchObject([{ said_in_a_group: 'Book club' }])
  const [shown] = readMessages(db, TODAY, [messageId('3')])
  expect(shown).toMatchObject({ written_to_a_group: 'Book club' })
  expect(shown).not.toHaveProperty('chat_with')
  // The chat with your data.
  const found = findMessages(db, TODAY, { any_of: ['carpenter'], sort: 'oldest' })
  expect(found).toMatchObject({ total: 2, in_chats_with: 0, of_these_in_groups: 2 })
  expect(found.messages[0]).toMatchObject({ written_by: 'Bo', written_to_a_group: 'Book club', next_message: { written_by: 'the user' } })
  expect(findFacts(db, TODAY, {}).facts).toMatchObject([{ said_in_a_group: 'Book club' }])
  expect(findPeople(db, TODAY, { name: 'Bo' }).people).toMatchObject([{ messages: 0, user_wrote_to_them: false, last_contact: null }])
  expect(readForChat(db, TODAY, ada)).toMatchObject({ messages_in_total: 2, last_contact: '2026-01-02' })
  expect(statistics(db, null).messages).toBe(2)
})

test('tagged #private, a group is for you only', () => {
  addFact(ada, '3', 'need', 'A reading list')
  buildDocuments(db)
  const documents = () => JSON.stringify(all('SELECT title, body FROM documents'))
  expect(documents()).toMatch(/Group Book club on W[^]*carpenter/)
  setProps(db, 'GROUP', 1, { tags: ['private'] })
  // At once, before the next build.
  expect(documents()).not.toContain('carpenter')
  buildDocuments(db)
  const models = JSON.stringify([
    documents(), searchFacts(db, TODAY, { words: 'reading', scope: 'w' }), searchMessages(db, TODAY, { words: 'carpenter reading', scope: 'w' }), readMessages(db, TODAY, ['3', '4', '5'].map(messageId)),
    readPerson(db, TODAY, ada, { groups: true }), findMessages(db, TODAY, { any_of: ['carpenter', 'reading'] }), findFacts(db, TODAY, {}), findPeople(db, TODAY, { about: 'reading' }), personMarkdown(db, ada), readWorld(db),
  ])
  expect(models).not.toMatch(/carpenter|reading|Book club/i)
  expect(models).toContain('lunch')
})

test('facts from a group go to whoever wrote the line, and never to me', async () => {
  const requests: ChatLine[][] = []
  await runLlm(db, { model: 'fake', extract: async (lines) => (requests.push(lines), { facts: lines.map((l, line) => ({ kind: 'need', value: l.text, line })), tokens: 0, cost: 0 }) })
  const group = requests.find((r) => r.some((l) => l.writer))!
  expect(group.map((l) => l.writer)).toEqual([1, 2, undefined])
  expect(requests).toHaveLength(2)
  expect(all("SELECT p.name, f.value FROM facts f JOIN people p ON p.id = f.person_id WHERE message_id IN (SELECT id FROM messages WHERE group_id IS NOT NULL)")).toEqual([
    { name: 'Ada', value: 'Can you send me the reading list?' }, { name: 'Bo', value: 'Does anybody know a good carpenter?' },
  ])
  // Bo is no reason for a follow-up, and I never wrote to him.
  expect(all(`SELECT * FROM jobs WHERE person_id = ${bo}`)).toEqual([])
})

test('a private group is not read for facts, and is later if you change your mind', async () => {
  setProps(db, 'GROUP', 1, { tags: ['private'] })
  const texts: string[] = []
  const extractor = { model: 'fake', extract: async (lines: ChatLine[]) => (texts.push(...lines.map((l) => l.text)), { facts: [], tokens: 0, cost: 0 }) }
  await runLlm(db, extractor)
  expect(texts.join()).not.toContain('carpenter')
  setProps(db, 'GROUP', 1, { tags: null })
  await runLlm(db, extractor)
  expect(texts.join()).toContain('carpenter')
})

test('importing again updates the name, size and members of a group, and nothing twice', () => {
  const again = () => importBatch(db, {
    people: [{ source: 'w', id: 'bo', name: 'Bo', nameSource: 'profile' }], groups: [{ source: 'w', id: 'g', name: 'Film club', people: ['bo'] }],
    messages: [message('4', { groupId: 'g', personId: 'bo', body: 'Does anybody know a good carpenter?', replace: true })], skipped: {},
  })
  setProps(db, 'GROUP', 1, { tags: ['private'] })
  expect(again()).toMatchObject({ people: 0, messages: 0 })
  expect(all('SELECT name, members, props FROM groups')).toEqual([{ name: 'Film club', members: 12, props: '{"tags":["private"]}' }])
  expect(all('SELECT person_id FROM group_members')).toEqual([{ person_id: bo }])
})

// Names

const nameOf = (id: string) => db.prepare("SELECT name, name_source FROM people WHERE source = 'w' AND external_id = ?").get(id)
const store = (id: string, name: string, nameSource?: any, aliases?: string[]) => peopleWriter(db)({ source: 'w', id, name, nameSource, aliases })

test('a later import finds better names, never worse ones, and none over yours', async () => {
  db.exec("INSERT INTO people (source, external_id, name) VALUES ('w', '+14155550100', 'Unknown abc123')")
  store('+14155550100', 'Unknown abc123', 'none')
  store('+14155550100', 'Shop', 'business')
  expect(nameOf('+14155550100')).toEqual({ name: 'Shop', name_source: 'business' })
  store('+14155550100', 'xX_cy_Xx', 'profile')
  store('+14155550100', 'Unknown abc123', 'none')
  expect(nameOf('+14155550100')).toEqual({ name: 'Shop', name_source: 'business' })
  store('+14155550100', 'Cy Demo', 'contacts')
  store('+14155550100', 'Cy Demo-Smith', 'contacts')
  expect(nameOf('+14155550100')).toEqual({ name: 'Cy Demo-Smith', name_source: 'contacts' })
  await ask('mutation ($id: ID!) { renamePerson(id: $id, name: "Cousin Cy") { name nameSource } }', { id: idOf('+14155550100') })
  store('+14155550100', 'Cy Demo', 'contacts')
  store('+14155550100', 'Somebody')
  expect(nameOf('+14155550100')).toEqual({ name: 'Cousin Cy', name_source: 'user' })
})

test('somebody without a name shows as their number to you, and to no model', async () => {
  store('+14155550100', 'Unknown abc123', 'none')
  store('lid:77', 'Unknown def456', 'none')
  const { peoplePage } = await ask('{ peoplePage(search: "Unknown") { people { name displayName } } }')
  expect(peoplePage.people).toEqual([{ name: 'Unknown abc123', displayName: '+1 415 555 0100' }, { name: 'Unknown def456', displayName: 'Unknown def456' }])
  expect((await ask('{ peoplePage(search: "4155550100") { total } }')).peoplePage.total).toBe(1)
  importBatch(db, { people: [{ source: 'w', id: '+14155550100', name: 'Unknown abc123', nameSource: 'none', phones: ['+14155550100'] }], messages: [message('9', { personId: '+14155550100', body: 'I can offer you a desk in Lisbon' })], skipped: {} })
  runRules(db)
  buildDocuments(db)
  const id = idOf('+14155550100')
  addFact(id, '9', 'offer', 'A desk')
  const models = JSON.stringify([
    all('SELECT title, body FROM documents'), readPerson(db, TODAY, id), readMessages(db, TODAY, [messageId('9')]), searchFacts(db, TODAY, { words: 'desk', scope: 'w' }),
    findPeople(db, TODAY, {}), findMessages(db, TODAY, { any_of: ['desk'] }), findFacts(db, TODAY, {}), readForChat(db, TODAY, id), personMarkdown(db, id),
  ])
  expect(models).toContain('Unknown abc123')
  expect(models.replace(/\D/g, '')).not.toContain('4155550100')
})

test('two entries that prove to be one person are brought together, and nothing is lost', () => {
  // Stored under a lid first, then under the number, each with things of its own.
  importBatch(db, {
    people: [{ source: 'w', id: 'lid:7', name: 'Cy', nameSource: 'profile', phones: [] }, { source: 'w', id: '+14155550100', name: 'Unknown abc123', nameSource: 'none', phones: ['+14155550100'] }],
    groups: [{ source: 'w', id: 'g', name: 'Book club', people: ['ada', 'bo', 'lid:7'] }],
    messages: [
      message('a', { personId: 'lid:7', body: 'I need a baker' }), message('b', { personId: '+14155550100', body: 'I need a baker, still', fromMe: false }),
      message('c', { personId: 'lid:7', groupId: 'g', body: 'Hello all' }),
    ],
    skipped: {},
  })
  runRules(db)
  buildDocuments(db)
  const [lid, number] = [idOf('lid:7'), idOf('+14155550100')]
  addFact(lid, 'a', 'need', 'A baker')
  addFact(lid, 'a', 'role', 'Chef')
  addFact(number, 'b', 'need', 'a baker')
  setProps(db, 'PERSON', lid, { tags: ['vip', 'food'], city: 'Lisbon' })
  setProps(db, 'PERSON', number, { tags: ['food'], city: 'Porto' })
  db.exec(`UPDATE people SET notes = 'Met in May' WHERE id = ${lid};
    INSERT INTO insights (person_id, message_id, title, body) VALUES (${lid}, ${messageId('a')}, 'Find a baker', 'x'), (${ada}, NULL, 'Introduce', 'y');
    INSERT INTO insight_people VALUES (2, ${lid}), (2, ${number});
    INSERT INTO connections (source_id, target_id, strength) VALUES (${lid}, ${bo}, 4), (${number}, ${bo}, 2), (${lid}, ${number}, 1), (${ada}, ${lid}, 3);
    INSERT INTO jobs (kind, person_id, status, run_at, tokens, cost) VALUES ('follow-up', ${lid}, 'queued', 0, 5, 1), ('follow-up', ${number}, 'done', 0, 7, 2), ('matchmaker', ${lid}, 'done', 0, 1, 1)`)
  const before = all('SELECT count(*) AS n FROM messages')

  const added = importBatch(db, { people: [{ source: 'w', id: '+14155550100', name: 'Cy', nameSource: 'profile', aliases: ['lid:7', 'lid:8'] }], messages: [], skipped: {} })
  expect(added).toMatchObject({ people: 0, messages: 0 })

  expect(idOf('lid:7')).toBeUndefined()
  expect(all('SELECT count(*) AS n FROM messages')).toEqual(before)
  expect(all(`SELECT external_id FROM messages WHERE person_id = ${number} ORDER BY 1`)).toEqual([{ external_id: 'a' }, { external_id: 'b' }, { external_id: 'c' }])
  expect(all(`SELECT kind, lower(value) AS value FROM facts WHERE person_id = ${number} ORDER BY 1`)).toEqual([{ kind: 'need', value: 'a baker' }, { kind: 'phone', value: '+14155550100' }, { kind: 'role', value: 'chef' }])
  expect(all(`SELECT name, name_source, notes, props FROM people WHERE id = ${number}`)).toEqual([{ name: 'Cy', name_source: 'profile', notes: 'Met in May', props: '{"tags":["food","vip"],"city":"Porto"}' }])
  expect(all('SELECT insight_id, person_id FROM insight_people ORDER BY 1, 2')).toEqual([{ insight_id: 1, person_id: number }, { insight_id: 2, person_id: ada }, { insight_id: 2, person_id: number }])
  expect(all('SELECT person_id, message_id FROM insights WHERE id = 1')).toEqual([{ person_id: number, message_id: messageId('a') }])
  expect(all(`SELECT source_id, target_id, strength FROM connections WHERE ${number} IN (source_id, target_id) AND kind = 'knows' AND ${bo} IN (source_id, target_id)`)).toEqual([{ source_id: number, target_id: bo, strength: 4 }])
  expect(all(`SELECT strength FROM connections WHERE source_id = ${ada} AND target_id = ${number}`)).toEqual([{ strength: 3 }])
  expect(all('SELECT kind, status, tokens, cost FROM jobs ORDER BY 1')).toEqual([{ kind: 'follow-up', status: 'queued', tokens: 12, cost: 3 }, { kind: 'matchmaker', status: 'done', tokens: 1, cost: 1 }])
  expect(all(`SELECT count(*) AS n FROM group_members WHERE person_id = ${number}`)).toEqual([{ n: 1 }])
  expect(all('PRAGMA foreign_key_check')).toEqual([])
  buildDocuments(db)
  expect(all("SELECT count(*) AS n FROM documents WHERE body LIKE '%baker, still%' AND body LIKE '%I need a baker\n%'")).toEqual([{ n: 1 }])
  // Doing it again changes nothing.
  const people = all('SELECT * FROM people')
  store('+14155550100', 'Cy', 'profile', ['lid:7', 'lid:8'])
  expect(all('SELECT * FROM people')).toEqual(people)
})

test('two entries that become one keep their meetings and calls, and whether they were contact', () => {
  db.exec(`INSERT INTO events (id, source, external_id, kind, starts_at) VALUES (1, 'calls', 'a', 'call', '2026-01-01T00:00:00.000Z'),
      (2, 'calendar', 'b', 'meeting', '2026-02-01T00:00:00.000Z'), (3, 'calendar', 'c', 'meeting', '2026-03-01T00:00:00.000Z'), (4, 'calendar', 'd', 'meeting', '2026-04-01T00:00:00.000Z');
    -- Both entries were at the second and the third, where only one of them had accepted.
    INSERT INTO event_people VALUES (1, ${bo}, 1), (2, ${bo}, 1), (2, ${ada}, 0), (3, ${bo}, 0), (3, ${ada}, 1), (4, ${bo}, 0);`)
  mergePeople(db, bo, ada)
  expect(all('SELECT * FROM event_people ORDER BY event_id')).toEqual([1, 2, 3, 4].map((event_id) => ({ event_id, person_id: ada, counts: event_id === 4 ? 0 : 1 })))
  expect(all('SELECT event_id FROM contacts ORDER BY 1')).toEqual([{ event_id: 1 }, { event_id: 2 }, { event_id: 3 }])
})
