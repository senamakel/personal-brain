import { hideNames } from '../ai/access.ts'
import type { Db } from '../db.ts'
import { contactWith } from '../events.ts'
import { day, NOT_ME, profiles, READABLE, sourceLabel } from './build.ts'
import { notesAbout } from './notes.ts'
import { label, line, quote, safe } from './text.ts'

type PersonRow = { id: number; name: string; source: string }
type MessageRow = { id: number; fromMe: number; sentAt: string; text: string }
type InsightRow = { title: string; body: string }

/**
 * Everything about one person as Markdown: who they are, what was found, and the titles of the latest meetings,
 * notes that mention them, and the latest messages with their ids, oldest first. Contact details stay out, as in every document. It is made for models, so it is null for anyone
 * they may not read about, as if there were no such person.
 */
export function personMarkdown(db: Db, id: number | string, messages = 100) {
  const person = db.prepare(`SELECT id, name, source FROM ai_people p WHERE id = ? AND ${NOT_ME}`).get(id) as PersonRow | undefined
  if (!person) return null
  const name = label(person.name)
  const [profile] = profiles(db, person.id)
  const insights = db
    .prepare(
      `SELECT title, body FROM ai_insights WHERE id IN (SELECT insight_id FROM insight_people WHERE person_id = ?)
         AND props ->> '$.status' IS NOT 'dismissed' ORDER BY score DESC`,
    )
    .all(person.id) as InsightRow[]
  const from = `FROM ai_direct_messages m JOIN ai_people p ON p.id = m.person_id WHERE p.id = ? AND ${READABLE}`
  const { n: total } = db.prepare(`SELECT count(*) AS n ${from}`).get(person.id) as { n: number }
  const latest = db
    .prepare(`SELECT m.id, m.from_me AS fromMe, m.sent_at AS sentAt, m.clean_body AS text ${from} ORDER BY m.sent_at DESC, m.id DESC LIMIT ?`)
    .all(person.id, Math.max(messages, 0)) as MessageRow[]

  const met = contactWith(db, person.id, new Date())
  const times = met && [
    met.meetings && `${met.meetings} meeting${met.meetings === 1 ? '' : 's'}`, met.calls && `${met.calls} call${met.calls === 1 ? '' : 's'}`,
    met.last && `last on ${met.last}`, met.next && `next meeting on ${met.next}`,
  ].filter(Boolean).join(', ')

  const notes = notesAbout(db, person.id, 5, 600)

  const text = [
    `# ${name}`,
    `Person ${person.id}, from ${sourceLabel(person.source)}`,
    ...(times ? [`Besides messages: ${times}`] : []),
    ...(met?.titles ? [met.titles.map((t) => `- ${t.date}: ${t.title}`).join('\n')] : []),
    ...(profile ? [profile.text] : []),
    ...(insights.length ? ['## Insights', insights.map((i) => `- **${label(i.title)}** ${line(i.body)}`).join('\n')] : []),
    ...(notes.length ? ['## Mentioned in notes', ...notes.map((n) => `**${n.title}** ${n.date}, from ${sourceLabel(n.app)}\n${quote(n.text)}`)] : []),
    ...(latest.length ? [`## Messages (${latest.length < total ? `latest ${latest.length} of ${total}` : total})`] : []),
    ...latest.reverse().map((m) => `**${m.fromMe ? 'Me' : name}** ${day(m.sentAt)}, message ${m.id}\n${quote(safe(m.text))}`),
  ].join('\n\n')
  // Someone you keep private can be mentioned in what others write.
  return hideNames(db)(text)
}

/** Finds people a model may read about, by id or part of their name. */
export const findPeople = (db: Db, who: string) =>
  db
    .prepare(`SELECT id, name, source FROM ai_people p WHERE ${NOT_ME} AND (CAST(id AS TEXT) = ?1 OR instr(lower(name), lower(?1)) > 0) ORDER BY CAST(id AS TEXT) = ?1 DESC, name LIMIT 20`)
    .all(who) as PersonRow[]

