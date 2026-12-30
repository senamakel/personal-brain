import type { Db } from './db.ts'
import { MET } from './events.ts'
import { toTag } from './props.ts'

/** What the dashboard needs on top of the basic queries: totals, pages and the job list. */
export const dashboardTypes = /* GraphQL */ `
  extend type Person {
    messageCount: Int!
    lastMessageAt: String
    "Whether you ever wrote to them"
    talkedTo: Boolean!
  }
  type Stats {
    "Without you"
    people: Int!
    talkedTo: Int!
    "In chats with one person. Groups are not in here, nor in the activity."
    messages: Int!
    facts: Int!
    insights: Int!
    "Every month from the first message to the last, in UTC"
    activity: [Activity!]!
    factKinds: [NameCount!]!
  }
  type Activity {
    "2026-12"
    month: String!
    sent: Int!
    received: Int!
  }
  type NameCount {
    name: String!
    count: Int!
  }
  enum PeopleSort {
    RECENT
    MESSAGES
    NAME
  }
  type PeoplePage {
    "On all pages together"
    total: Int!
    people: [Person!]!
  }
  "One agent's look at one person"
  type Job {
    id: ID!
    "matchmaker or follow-up, which also does the second looks"
    kind: String!
    person: Person!
    "queued, running, done or failed"
    status: String!
    attempts: Int!
    "The last one"
    error: String
    tokens: Int!
    "In dollars"
    cost: Float!
    updatedAt: String!
  }
  extend type Query {
    stats(scope: String): Stats!
    "Everyone but you. With an account, only whoever that one knows."
    peoplePage(search: String, scope: String, account: ID, tag: String, talkedTo: Boolean, aiPrivate: Boolean, sort: PeopleSort = RECENT, offset: Int = 0, limit: Int = 50): PeoplePage!
    "Newest first. The source is the person's."
    recentJobs(source: String, limit: Int = 50): [Job!]!
    "Tags on people, most used first"
    tags(scope: String): [NameCount!]!
  }
`

type Row = Record<string, any>

export const clamp = (n: number | null) => Math.min(Math.max(n ?? 50, 0), 500)
export const toOffset = (n: number | null) => Math.max(n ?? 0, 0)
/** SQLite has no booleans. */
export const toFlag = (b: boolean | null | undefined) => (b == null ? null : Number(b))

/** Takes ?1 search, ?2 scope and ?3 tag. */
export const PEOPLE_FILTER = `(?1 IS NULL OR instr(lower(concat_ws(' ', name, company, role, notes, iif(name_source = 'none', external_id, NULL))), lower(?1)) > 0)
  AND (?2 IS NULL OR source = ?2)
  AND (?3 IS NULL OR EXISTS (SELECT 1 FROM json_each(props, '$.tags') WHERE value = ?3))`
export const peopleArgs = ({ search, scope, tag }: Row) => [search || null, scope ?? null, toTag(tag ?? '') || null]

/** Takes ?1 scope. */
export const INSIGHT_IN_SCOPE = `(?1 IS NULL OR id IN
  (SELECT insight_id FROM insight_people JOIN people p ON p.id = person_id WHERE p.source = ?1))`

const NOT_ME = `NOT (source = 'manual' AND external_id IS 'me')`
const TALKED_TO = 'SELECT person_id FROM direct_messages WHERE from_me = 1'
/** Everyone with their messages, meetings and calls, counted for all of them at once. */
const CONTACT = `FROM people LEFT JOIN
    (SELECT person_id, count(*) AS messageCount, max(sent_at) AS lastMessageAt, max(from_me) AS talkedTo FROM direct_messages GROUP BY person_id)
    ON person_id = people.id LEFT JOIN ${MET}`
const CONTACT_COLUMNS = `people.*, coalesce(messageCount, 0) AS messageCount, lastMessageAt, coalesce(talkedTo, 0) AS talkedTo,
  coalesce(meetingCount, 0) AS meetingCount, coalesce(callCount, 0) AS callCount, lastMetAt`
export const PEOPLE_WITH_CONTACT = `SELECT ${CONTACT_COLUMNS} ${CONTACT}`
const PAGE = `${CONTACT}
  WHERE ${NOT_ME} AND ${PEOPLE_FILTER} AND (?4 IS NULL OR coalesce(talkedTo, 0) = ?4) AND (?5 IS NULL OR ai_private = ?5)
    AND (?6 IS NULL OR id IN (SELECT person_id FROM person_accounts WHERE account_id = ?6))`
// The id last, so that nobody shows up on two pages. NULL sorts below any date.
const SORT = {
  // Whatever kind of contact it was. max() of two values is NULL if one of them is.
  RECENT: 'coalesce(max(lastMessageAt, lastMetAt), lastMessageAt, lastMetAt) DESC, name COLLATE NOCASE, id',
  MESSAGES: 'messageCount DESC, name COLLATE NOCASE, id',
  NAME: 'name COLLATE NOCASE, id',
}

const nextMonth = (month: string) => {
  const [year, m] = month.split('-').map(Number)
  // Date.UTC counts months from 0, so this is already the next one.
  return new Date(Date.UTC(year, m)).toISOString().slice(0, 7)
}

/** Adds the months nobody wrote in. */
function fillMonths(rows: Row[]) {
  const months: Row[] = []
  for (const row of rows) {
    if (months.length)
      for (let m = nextMonth(months.at(-1)!.month); m < row.month; m = nextMonth(m)) months.push({ month: m, sent: 0, received: 0 })
    months.push(row)
  }
  return months
}

export function dashboardResolvers(db: Db) {
  const all = (sql: string, ...args: any[]) => db.prepare(sql).all(...args) as Row[]
  const count = (sql: string, ...args: any[]) => (db.prepare(`SELECT count(*) AS n ${sql}`).get(...args) as { n: number }).n
  const messageCount = db.prepare('SELECT count(*) AS n FROM direct_messages WHERE person_id = ?')
  const lastMessage = db.prepare('SELECT max(sent_at) AS at FROM direct_messages WHERE person_id = ?')
  const talkedTo = db.prepare('SELECT EXISTS (SELECT 1 FROM direct_messages WHERE person_id = ? AND from_me = 1) AS yes')

  return {
    Query: {
      // Getters, so that only what is asked for gets counted.
      stats: (_: unknown, { scope = null }: Row) => ({
        get people() { return count(`FROM people WHERE ${NOT_ME} AND (?1 IS NULL OR source = ?1)`, scope) },
        get talkedTo() { return count(`FROM people WHERE ${NOT_ME} AND (?1 IS NULL OR source = ?1) AND id IN (${TALKED_TO})`, scope) },
        get messages() { return count('FROM direct_messages WHERE ?1 IS NULL OR channel = ?1', scope) },
        get facts() { return count('FROM facts JOIN people p ON p.id = person_id WHERE ?1 IS NULL OR p.source = ?1', scope) },
        get insights() { return count(`FROM insights WHERE ${INSIGHT_IN_SCOPE}`, scope) },
        get activity() { return fillMonths(
          all(
            `SELECT strftime('%Y-%m', sent_at) AS month, sum(from_me) AS sent, sum(NOT from_me) AS received FROM direct_messages
             WHERE (?1 IS NULL OR channel = ?1) GROUP BY 1 HAVING month GLOB '[12][0-9][0-9][0-9]-*' ORDER BY 1`,
            scope,
          ),
        ) },
        get factKinds() { return all(
          `SELECT kind AS name, count(*) AS count FROM facts JOIN people p ON p.id = person_id
           WHERE ?1 IS NULL OR p.source = ?1 GROUP BY kind ORDER BY 2 DESC, 1`,
          scope,
        ) },
      }),
      peoplePage: (_: unknown, args: Row) => {
        const filter = [...peopleArgs(args), toFlag(args.talkedTo), toFlag(args.aiPrivate), args.account ?? null]
        const order = SORT[(args.sort ?? 'RECENT') as keyof typeof SORT]
        return {
          total: count(PAGE, ...filter),
          people: all(
            `SELECT ${CONTACT_COLUMNS} ${PAGE} ORDER BY ${order} LIMIT ?7 OFFSET ?8`,
            ...filter, clamp(args.limit), toOffset(args.offset),
          ),
        }
      },
      recentJobs: (_: unknown, { source, limit }: Row) =>
        all(
          `SELECT id, kind, person_id AS personId, status, attempts, error, tokens, cost, updated_at AS updatedAt
           FROM jobs WHERE ?1 IS NULL OR person_id IN (SELECT id FROM people WHERE source = ?1)
           ORDER BY updated_at DESC, id DESC LIMIT ?2`,
          source ?? null,
          clamp(limit),
        ),
      tags: (_: unknown, { scope }: Row) =>
        all(
          `SELECT tag.value AS name, count(*) AS count FROM people, json_each(props, '$.tags') AS tag
           WHERE ${NOT_ME} AND (?1 IS NULL OR source = ?1) GROUP BY 1 ORDER BY 2 DESC, 1`,
          scope ?? null,
        ),
    },
    // Already there for people that came from a page.
    Person: {
      messageCount: (p: Row) => p.messageCount ?? (messageCount.get(p.id) as Row).n,
      lastMessageAt: (p: Row) => (p.lastMessageAt !== undefined ? p.lastMessageAt : (lastMessage.get(p.id) as Row).at),
      talkedTo: (p: Row) => Boolean(p.talkedTo ?? (talkedTo.get(p.id) as Row).yes),
    },
    Job: { person: (j: Row) => db.prepare('SELECT * FROM people WHERE id = ?').get(j.personId) },
  }
}
