// @vitest-environment node
import { AIMessage } from '@langchain/core/messages'
import { fakeModel } from '@langchain/core/testing'
import { beforeEach, expect, test } from 'vitest'
import { setSource } from '../ai/access.ts'
import { switchOn } from '../ai/fixtures.ts'
import { openDb, type Db } from '../db.ts'
import { setProps } from '../props.ts'
import { runJob } from './agents.ts'
import { problemWith, saveInsight, type Proposal } from './insights.ts'
import { readPerson, searchFacts } from './read.ts'

const TODAY = new Date('2026-03-01T12:00:00Z')
const [ADA, ADA_MAIL, BEN, ADA_MEETING] = [2, 3, 4, 5]

let db: Db
/** Ada asked something in one app and was answered in another. Ben, who designs, is only in the other one. */
beforeEach(() => {
  db = openDb(':memory:')
  db.exec(`
    INSERT INTO people (id, name, source, external_id) VALUES (1, 'Me', 'manual', 'me'), (2, 'Ada Berg', 'chat', 'a'), (3, 'ada berg', 'mail', 'a'), (4, 'Ben Holm', 'mail', 'b'), (5, 'Ada Berg', 'agenda', 'a');
    INSERT INTO messages (id, person_id, channel, from_me, body, clean_body, sent_at) VALUES
      (1, 2, 'chat', 0, 'x', 'I need a designer, do you know one?', '2026-02-20T10:00:00Z'),
      (2, 3, 'mail', 1, 'x', 'ANSWERED by mail, call me on +49 30 12345678', '2026-02-21T10:00:00Z'),
      (3, 4, 'mail', 0, 'x', 'I have time for design work', '2026-02-21T10:00:00Z'),
      (4, 4, 'mail', 1, 'x', 'Good to know', '2026-02-22T10:00:00Z'),
      (5, 2, 'chat', 1, 'x', 'Hi', '2026-02-19T10:00:00Z');
    INSERT INTO facts (person_id, message_id, kind, value, origin) VALUES (2, 1, 'need', 'a designer', 'fake'), (4, 3, 'offer', 'design work', 'fake');`)
  switchOn(db, 'chat', 'mail', 'agenda')
})
const ctx = (model: ReturnType<typeof fakeModel>) => ({ db, model, today: TODAY, usage: { tokens: 0, cost: 0 } })
const seen = (model: ReturnType<typeof fakeModel>) => JSON.stringify(model.calls.map((c) => c.messages.map((m) => m.content)))
const match: Proposal = { agent: 'matchmaker', personIds: [ADA, BEN], messageIds: [1, 3], title: 'Introduce Ada to Ben', body: 'She needs a designer, he is one.' }

test('an answer in another app is shown with the chat, without an id to cite or a number to call', async () => {
  const model = fakeModel().respond(new AIMessage('none'))
  await runJob(ctx(model), { kind: 'follow-up', personId: ADA })
  expect(seen(model)).toContain('ANSWERED by mail')
  expect(seen(model)).not.toContain('12345678')
  const { in_other_apps: other } = readPerson(db, TODAY, ADA)!
  expect(other).toMatchObject({ last_date: '2026-02-21', days_ago: 8, messages: [{ app: 'mail', written_by: 'the user' }] })
  expect(JSON.stringify(other)).not.toContain('message_id')
  expect(readPerson(db, TODAY, BEN)).not.toHaveProperty('in_other_apps')
})

test('somebody I only answered in another app gets a follow-up, not a second look', async () => {
  db.exec('DELETE FROM messages WHERE id = 5')
  const model = fakeModel()
    .respondWithTools([{ name: 'propose_insight', args: { message_ids: [1], title: 'Answer Ada', body: 'She asked.' } }])
    .respondWithTools([{ name: 'decide', args: { reason: 'r', finding: 'question_not_answered', score: 0.8 } }])
  expect((await runJob(ctx(model), { kind: 'follow-up', personId: ADA })).approved).toMatchObject([{ agent: 'follow-up' }])
})

test('what is kept away from AI in the other app stays away', () => {
  setSource(db, 'mail', false)
  expect(readPerson(db, TODAY, ADA)).not.toHaveProperty('in_other_apps')
  expect(searchFacts(db, TODAY, { words: 'design', not: [ADA] })).toEqual([])
  expect(problemWith(db, match)).toBe('no such person')
  setSource(db, 'mail', true)
  expect(readPerson(db, TODAY, ADA)).toHaveProperty('in_other_apps')
  db.prepare('UPDATE people SET ai_private = 1 WHERE id = ?').run(ADA_MAIL)
  expect(readPerson(db, TODAY, ADA)).not.toHaveProperty('in_other_apps')
})

test('a meeting in the calendar counts as contact', () => {
  db.exec(`INSERT INTO events (id, kind, source, external_id, title, starts_at) VALUES (1, 'meeting', 'agenda', 'e', 'Lunch', '2026-02-25T10:00:00Z');
    INSERT INTO event_people (event_id, person_id, counts) VALUES (1, ${ADA_MEETING}, 1);`)
  expect(readPerson(db, TODAY, ADA)!.in_other_apps).toMatchObject({ meetings: 1, last_date: '2026-02-25' })
})

test('people from two apps can be introduced, but nobody to themselves, and nobody twice', async () => {
  const model = fakeModel()
    .respondWithTools([{ name: 'propose_insight', args: { other_person_id: BEN, message_ids: [1, 3], title: match.title, body: match.body } }])
    .respond(new AIMessage('done'))
    .respondWithTools([{ name: 'decide', args: { reason: 'r', finding: 'open_need_meets_open_offer', score: 0.8 } }])
  const { approved } = await runJob(ctx(model), { kind: 'matchmaker', personId: ADA })
  expect(seen(model)).toContain('design work')
  expect(approved).toHaveLength(1)
  expect(saveInsight(db, approved[0])).toBe(true)

  // The same two, with Ada as she is in her mails.
  db.exec("INSERT INTO messages (id, person_id, channel, from_me, body, clean_body, sent_at) VALUES (6, 3, 'mail', 0, 'x', 'Still no designer', '2026-02-23T10:00:00Z')")
  expect(problemWith(db, { ...match, personIds: [ADA_MAIL, BEN], messageIds: [6, 3] })).toContain('already recorded')
  expect(problemWith(db, { ...match, personIds: [ADA, ADA_MAIL], messageIds: [1, 6] })).toContain('same person')
})

test('a loose end that the other agent found before is not recorded twice', () => {
  const found = { personIds: [ADA], messageIds: [1], title: 'Ada', body: 'She asked.', score: 0.8 }
  expect(saveInsight(db, { ...found, agent: 'second-look' })).toBe(true)
  expect(saveInsight(db, { ...found, agent: 'follow-up' })).toBe(false)
})

test('what I dismissed in one app is known in the other', async () => {
  saveInsight(db, { agent: 'follow-up', personIds: [ADA], messageIds: [1], title: 'KNOWN already', body: 'b', score: 0.8 })
  setProps(db, 'INSIGHT', 1, { status: 'dismissed' })
  const model = fakeModel().respond(new AIMessage('none'))
  await runJob(ctx(model), { kind: 'follow-up', personId: ADA_MAIL })
  expect(seen(model)).toContain('KNOWN already')
})
