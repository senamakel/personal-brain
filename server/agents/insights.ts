import { sameElsewhere } from '../ai/access.ts'
import type { Db } from '../db.ts'
import { rebuild } from '../documents/build.ts'
import { hideContacts } from '../documents/text.ts'
import { isPlanted } from './planted.ts'
import { enqueueMatch, worthMatching, type AgentName } from './queue.ts'

export type Proposal = {
  agent: AgentName
  personIds: number[]
  messageIds: number[]
  title: string
  body: string
}
/** With the critic's score. */
export type Approved = Proposal & { score: number }

/**
 * Also an address without "https://": with a path after it, or with an ending that is hardly ever anything else. Not "Node.js/React" or
 * "ASP.NET". Endings that are also words, such as "in" and "me", only count with a path, because a space after a full stop can be missing.
 */
const NAME = String.raw`(?<![\p{L}\p{N}.-])(?!(?:asp|ado|vb|socket)\.)(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+`
const NOT_A_SITE = 'js|jsx|ts|tsx|mjs|py|rb|rs|go|md|txt|pdf|csv|json|html?|css|php|java|sql|docx?|xlsx?|pptx?'
const SITES = 'com|net|org|io|co|ai|app|dev|info|biz|ly|link|xyz|site|online|shop|store|club|icu|cc|tv|gg|ws|click|cloud|website|tech|top|vip|loan|bank|de|uk|fr|nl|eu|ru|cn|ch'
const LINKS = [/https?:|www\.|\S@\S+\.\w/i, new RegExp(`${NAME}(?!(?:${NOT_A_SITE})/)\\p{L}{2,}/[\\p{L}\\p{N}?#]`, 'iu'), new RegExp(`${NAME}(?:${SITES}|xn--[a-z0-9-]+)(?![\\p{L}\\p{N}-])`, 'iu')]

/**
 * True for insights that count. When looking again at everyone, those the agents found before that time don't, so that they can be
 * found again and get a new score. One you marked as done or dismissed always counts, or it would come back.
 */
export const counts = (insight: string, before: string) => `(${insight}.created_at >= ${before} OR json_extract(${insight}.props, '$.status') IS NOT NULL)`

/** Why a proposal can't be accepted, or null. These rules hold whatever the model was talked into. For `before`, see counts. */
export function problemWith(db: Db, p: Proposal, before = ''): string | null {
  if (!p.title.trim() || !p.body.trim()) return 'title and body must not be empty'
  // A message could try to get a phishing link shown as advice. Real insights don't need any.
  const words = `${p.title}\n${p.body}`
  if (LINKS.some((l) => l.test(words))) return 'leave out links, web addresses and email addresses'
  if (hideContacts(words) !== words) return 'leave out phone numbers and email addresses'
  if (p.agent === 'matchmaker' && new Set(p.personIds).size !== 2) return 'an introduction needs two different people'

  const people = JSON.stringify(p.personIds)
  const found = db
    .prepare(
      `SELECT count(*) AS n FROM ai_people WHERE id IN (SELECT value FROM json_each(?)) AND NOT (source = 'manual' AND external_id IS 'me')`,
    )
    .get(people) as { n: number }
  if (found.n !== new Set(p.personIds).size) return 'no such person'

  if (p.agent === 'matchmaker') {
    if (everywhere(db, p.personIds[0]).includes(p.personIds[1])) return 'both are the same person, in two apps'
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

/** Somebody's ids in all apps */
const everywhere = (db: Db, id: number) => [id, ...sameElsewhere(db, [id]).map((p) => p.id)]

const recorded = (db: Db, p: Proposal, which: string, before: string) =>
  (
    p.agent === 'matchmaker'
      ? db.prepare(
          `SELECT id FROM insights i WHERE created_by = 'matchmaker' AND ${which}
             AND EXISTS (SELECT 1 FROM insight_people WHERE insight_id = i.id AND person_id IN (SELECT value FROM json_each(?1)))
             AND EXISTS (SELECT 1 FROM insight_people WHERE insight_id = i.id AND person_id IN (SELECT value FROM json_each(?3))) ORDER BY id`,
        ).get(JSON.stringify(everywhere(db, p.personIds[0])), before, JSON.stringify(everywhere(db, p.personIds[1])))
      : db.prepare(
          `SELECT id FROM insights i JOIN insight_messages c ON c.insight_id = i.id
           WHERE created_by IN ('follow-up', 'second-look') AND ${which} AND c.message_id IN (SELECT value FROM json_each(?1)) ORDER BY id`,
        ).get(JSON.stringify(p.messageIds), before)
  ) as { id: number } | undefined

/**
 * Stores an approved proposal, unless another worker stored the same thing first. One from before `before` that says the same
 * is brought up to date instead, and keeps its tags. Call it in a transaction.
 */
export function saveInsight(db: Db, p: Approved, before = '') {
  if (problemWith(db, p, before)) return false
  const values = [p.personIds[0], p.messageIds[0], p.title.trim(), p.body.trim(), p.score]
  let id = recorded(db, p, `NOT ${counts('i', '?2')}`, before)?.id
  const isNew = id === undefined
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
  if (isNew && p.agent === 'second-look') enqueueMatch(db, p.personIds[0])
  return true
}
