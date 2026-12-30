import type { Db } from './db.ts'
import { label } from './documents/text.ts'

// Meetings and calls, see migrations/011_events.sql. A model gets them from the ai_ views, which
// have no title for what you marked private in your calendar.

export const eventTypes = /* GraphQL */ `
  "A meeting or a call. A repeating meeting is one event."
  type Event {
    id: ID!
    "meeting or call"
    kind: String!
    source: String!
    "Null for calls, and for a model also if it is marked private in the calendar"
    title: String
    "The next time if it is coming up, otherwise the latest. Only a day, such as 2026-03-01, if allDay."
    at: String!
    "Of the first time, if it repeats"
    startsAt: String!
    endsAt: String
    allDay: Boolean!
    "daily, weekly, monthly or yearly"
    repeats: String
    upcoming: Boolean!
    "How many others were invited"
    invited: Int!
    "Those of them who are in the brain. Somebody can be there twice, from two sources."
    people: [Person!]!
    "You called, or you invited"
    fromMe: Boolean!
    "A call nobody answered"
    missed: Boolean!
  }
  extend type Person {
    "Small meetings that you both accepted and that have happened. A repeating one counts once."
    meetingCount: Int!
    "Calls that were answered"
    callCount: Int!
    "The latest message, meeting or call"
    lastContactAt: String
    "message, meeting or call"
    lastContactKind: String
    nextMeetingAt: String
    "Newest first, and also what is coming up"
    events(limit: Int = 20): [Event!]!
  }
  extend type Query {
    "Newest first, or soonest first with upcoming: true. The search looks for every word in the title."
    events(search: String, scope: String, upcoming: Boolean, limit: Int = 20): [Event!]!
  }
`

type Row = Record<string, any>

/** Joined to people as "met". Only what has already happened. */
export const MET = `(SELECT person_id AS met_id, count(*) FILTER (WHERE kind = 'meeting') AS meetingCount, count(*) FILTER (WHERE kind = 'call') AS callCount, max(at) AS lastMetAt
  FROM contacts GROUP BY person_id) ON met_id = people.id`

export const lastContact = (message: string | null, met: string | null) => (message && met ? (message > met ? message : met) : (message ?? met))

const TITLES = 5
/** Dates, counts and the latest titles for the agents, or null. */
// For a model only, so from the ai_ views: nothing of a calendar or call list that is switched off, and no title of what is private.
export function contactWith(db: Db, person: number, today: Date) {
  const now = today.toISOString()
  const { meetings, calls, last } = db
    .prepare("SELECT count(*) FILTER (WHERE kind = 'meeting') AS meetings, count(*) FILTER (WHERE kind = 'call') AS calls, max(at) AS last FROM ai_contacts WHERE person_id = ? AND at <= ?")
    .get(person, now) as { meetings: number; calls: number; last: string | null }
  const next = nextMeeting(db, person, now, 'ai_')
  if (!last && !next) return null
  // Those that are coming up first, then the latest. A title can be about anything, so it is cleaned like any other text.
  const titles = (db
    .prepare(
      `SELECT title, at FROM (SELECT e.title, CASE WHEN e.repeats IS NULL THEN e.starts_at WHEN e.next_at > ?2 THEN e.next_at ELSE coalesce(e.next_at, e.last_at, e.starts_at) END AS at
         FROM ai_events e JOIN ai_event_people p ON p.event_id = e.id WHERE p.person_id = ?1 AND e.title <> '') ORDER BY at DESC LIMIT ${TITLES}`,
    )
    .all(person, now) as { title: string; at: string }[]).map((t) => ({ date: t.at.slice(0, 10), title: label(t.title) }))
  return { meetings, calls, last: last?.slice(0, 10) ?? null, next: next?.slice(0, 10) ?? null, ...(titles.length && { titles }) }
}

const nextMeeting = (db: Db, person: number, now: string, only: 'ai_' | '' = '') =>
  (db
    .prepare(
      `SELECT min(coalesce(CASE WHEN e.repeats IS NULL THEN e.starts_at END, e.next_at)) AS at FROM ${only}events e JOIN ${only}event_people p ON p.event_id = e.id
       WHERE p.person_id = ?1 AND (CASE WHEN e.repeats IS NULL THEN e.starts_at ELSE e.next_at END) > ?2`,
    )
    .get(person, now) as { at: string | null }).at

/** Takes ?1, the present. An all-day event of today is still coming up. */
const COMING = `(CASE WHEN repeats IS NULL THEN starts_at ELSE next_at END) >= CASE all_day WHEN 1 THEN substr(?1, 1, 10) ELSE ?1 END`
const EVENTS = `SELECT id, source, kind, title, starts_at AS startsAt, ends_at AS endsAt, all_day AS allDay, repeats, people AS invited, from_me AS fromMe, missed,
  coalesce(${COMING}, 0) AS upcoming, CASE WHEN repeats IS NULL THEN starts_at WHEN ${COMING} THEN next_at ELSE coalesce(CASE WHEN next_at <= ?1 THEN next_at END, last_at, starts_at) END AS at FROM events`

export function eventResolvers(db: Db) {
  const all = (sql: string, ...args: any[]) => db.prepare(sql).all(...args) as Row[]
  const now = () => new Date().toISOString()
  const max = (limit: number | null) => Math.min(Math.max(limit ?? 20, 0), 200)
  const met = db.prepare("SELECT count(*) FILTER (WHERE kind = 'meeting') AS meetingCount, count(*) FILTER (WHERE kind = 'call') AS callCount, max(at) AS lastMetAt FROM contacts WHERE person_id = ?")
  const lastMessage = db.prepare('SELECT max(sent_at) AS at FROM direct_messages WHERE person_id = ?')
  const kindAt = db.prepare('SELECT kind FROM contacts WHERE person_id = ? AND at = ? LIMIT 1')
  /** Asked once for each person, however many of these fields are wanted. */
  const details = (p: Row) => {
    if (p.meetingCount === undefined) Object.assign(p, met.get(p.id))
    if (p.lastMessageAt === undefined) p.lastMessageAt = (lastMessage.get(p.id) as Row).at
    return p
  }
  return {
    Query: {
      events: (_: unknown, { search, scope, upcoming, limit }: Row) => {
        const words = (search ?? '').toLowerCase().split(/\s+/).filter(Boolean)
        return all(
          `SELECT * FROM (${EVENTS}) WHERE (?2 IS NULL OR source = ?2) AND (?3 IS NULL OR upcoming = ?3)
             AND NOT EXISTS (SELECT 1 FROM json_each(?4) AS word WHERE title IS NULL OR instr(lower(title), word.value) = 0)
           ORDER BY CASE ?3 WHEN 1 THEN at END, at DESC, id LIMIT ?5`,
          now(), scope ?? null, upcoming == null ? null : Number(upcoming), JSON.stringify(words), max(limit),
        )
      },
    },
    Event: {
      allDay: (e: Row) => Boolean(e.allDay),
      upcoming: (e: Row) => Boolean(e.upcoming),
      fromMe: (e: Row) => Boolean(e.fromMe),
      missed: (e: Row) => Boolean(e.missed),
      people: (e: Row) => all('SELECT * FROM people WHERE id IN (SELECT person_id FROM event_people WHERE event_id = ?) ORDER BY name COLLATE NOCASE, id', e.id),
    },
    Person: {
      meetingCount: (p: Row) => details(p).meetingCount ?? 0,
      callCount: (p: Row) => details(p).callCount ?? 0,
      lastContactAt: (p: Row) => lastContact(details(p).lastMessageAt, p.lastMetAt),
      lastContactKind: (p: Row) => {
        const at = lastContact(details(p).lastMessageAt, p.lastMetAt)
        return at === null ? null : at === p.lastMessageAt ? 'message' : ((kindAt.get(p.id, at) as Row | undefined)?.kind ?? 'meeting')
      },
      nextMeetingAt: (p: Row) => nextMeeting(db, p.id, now()),
      events: (p: Row, { limit }: Row) =>
        all(`SELECT * FROM (${EVENTS} WHERE id IN (SELECT event_id FROM event_people WHERE person_id = ?2)) ORDER BY upcoming DESC, CASE upcoming WHEN 1 THEN at END, at DESC, id LIMIT ?3`, now(), p.id, max(limit)),
    },
  }
}
