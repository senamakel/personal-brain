import type { Db } from '../db.ts'
import { rebuild } from '../documents/build.ts'
import { isPlanted } from './planted.ts'
import { worthMatching, type AgentName } from './queue.ts'

export type Proposal = {
  agent: AgentName
  personIds: number[]
  messageIds: number[]
  title: string
  body: string
}
/** With the critic's score. */
export type Approved = Proposal & { score: number }

const LINK = /https?:|www\.|\S@\S+\.\w/i

/**
 * True for insights that count. When looking again at everyone, those the agents found before that time don't, so that they can be
 * found again and get a new score. One you marked as done or dismissed always counts, or it would come back.
 */
export const counts = (insight: string, before: string) => `(${insight}.created_at >= ${before} OR json_extract(${insight}.props, '$.status') IS NOT NULL)`

/** Why a proposal can't be accepted, or null. These rules hold whatever the model was talked into. For `before`, see counts. */
export function problemWith(db: Db, p: Proposal, before = ''): string | null {
  if (!p.title.trim() || !p.body.trim()) return 'title and body must not be empty'
  // A message could try to get a phishing link shown as advice. Real insights don't need any.
  if (LINK.test(p.title + p.body)) return 'leave out links and email addresses'
  if (p.agent === 'matchmaker' && new Set(p.personIds).size !== 2) return 'an introduction needs two different people'

  const people = JSON.stringify(p.personIds)
  const found = db
    .prepare(
      `SELECT count(*) AS n, count(DISTINCT source) AS scopes FROM ai_people WHERE id IN (SELECT value FROM json_each(?)) AND NOT (source = 'manual' AND external_id IS 'me')`,
    )
    .get(people) as { n: number; scopes: number }
  if (found.n !== new Set(p.personIds).size) return 'no such person'
  if (found.scopes > 1) return 'the two people are from different sources'

  if (p.agent === 'matchmaker') {
    const known = db.prepare(`SELECT count(*) AS n FROM people p WHERE id IN (SELECT value FROM json_each(?)) AND ${worthMatching('p.id')}`)
    if ((known.get(people) as { n: number }).n !== found.n) return 'the user does not know them both'
  }

  if (p.messageIds.length === 0) return 'cite the message ids that prove it'
  const cite = db.prepare(
    `SELECT m.person_id AS personId, m.from_me AS fromMe, m.clean_body AS text, m.group_id AS groupId FROM ai_messages m JOIN ai_people p ON p.id = m.person_id
     WHERE m.id = ? AND m.clean_body IS NOT NULL AND m.channel = p.source`,
  )
  const spoke = new Set<number>()
  for (const id of p.messageIds) {
    const message = cite.get(id) as { personId: number; fromMe: number; text: string; groupId: number | null } | undefined
    if (!message || !p.personIds.includes(message.personId)) return `message ${id} is not from a chat with the people involved`
    if (p.agent !== 'matchmaker' && message.groupId !== null) return `message ${id} was written to a group, not to the user`
    if (isPlanted(message.text)) return `message ${id} can't be used as evidence`
    if (!message.fromMe) spoke.add(message.personId)
  }
  if (p.agent === 'matchmaker' && spoke.size !== 2) return 'cite at least one message written by each of the two people'

  // Introducing two people is only useful once. A loose end is the same one if it rests on the same message.
  return recorded(db, p, counts('i', '?2'), before) === undefined ? null : 'this is already recorded, look for something else'
}

const recorded = (db: Db, p: Proposal, which: string, before: string) =>
  (
    p.agent === 'matchmaker'
      ? db.prepare(
          `SELECT id FROM insights i WHERE created_by = 'matchmaker' AND ${which}
             AND 2 = (SELECT count(*) FROM insight_people WHERE insight_id = i.id AND person_id IN (SELECT value FROM json_each(?1))) ORDER BY id`,
        ).get(JSON.stringify(p.personIds), before)
      : db.prepare(
          `SELECT id FROM insights i JOIN insight_messages c ON c.insight_id = i.id
           WHERE created_by = ?3 AND ${which} AND c.message_id IN (SELECT value FROM json_each(?1)) ORDER BY id`,
        ).get(JSON.stringify(p.messageIds), before, p.agent)
  ) as { id: number } | undefined

/**
 * Stores an approved proposal, unless another worker stored the same thing first. One from before `before` that says the same
 * is brought up to date instead, and keeps its tags. Call it in a transaction.
 */
export function saveInsight(db: Db, p: Approved, before = '') {
  if (problemWith(db, p, before)) return false
  const values = [p.personIds[0], p.messageIds[0], p.title.trim(), p.body.trim(), p.score]
  let id = recorded(db, p, `NOT ${counts('i', '?2')}`, before)?.id
  if (id === undefined) {
    id = Number(db.prepare('INSERT INTO insights (person_id, message_id, title, body, score, created_by) VALUES (?, ?, ?, ?, ?, ?)').run(...values, p.agent).lastInsertRowid)
  } else {
    db.prepare('UPDATE insights SET person_id = ?, message_id = ?, title = ?, body = ?, score = ?, created_at = CURRENT_TIMESTAMP WHERE id = ?').run(...values, id)
    db.prepare('DELETE FROM insight_people WHERE insight_id = ?').run(id)
    db.prepare('DELETE FROM insight_messages WHERE insight_id = ?').run(id)
  }
  const addPerson = db.prepare('INSERT OR IGNORE INTO insight_people VALUES (?, ?)')
  const addMessage = db.prepare('INSERT OR IGNORE INTO insight_messages VALUES (?, ?)')
  for (const person of p.personIds) addPerson.run(id, person)
  for (const message of p.messageIds) addMessage.run(id, message)
  rebuild(db, 'INSIGHT', id)
  return true
}
