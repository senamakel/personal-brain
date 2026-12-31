import { accountResolvers, accountTypes, withAccounts } from './account-schema.ts'
import { mailboxOf, openInOf } from './open-in.ts'
import { hideSecrets } from './ingest/secrets.ts'
import { freshnessSql, insightWeightSql, STALE_BELOW, weightSql } from './fresh.ts'
import { GraphQLError, GraphQLScalarType } from 'graphql'
import { createSchema } from 'graphql-yoga'
import { countJobs } from './agents/queue.ts'
import { inheritPrivate } from './ai/access.ts'
import { aiResolvers, aiTypes } from './ai/schema.ts'
import { clamp, dashboardResolvers, dashboardTypes, INSIGHT_IN_SCOPE, PEOPLE_FILTER, PEOPLE_WITH_CONTACT, peopleArgs, toFlag, toOffset } from './dashboard.ts'
import { chatResolvers, chatTypes } from './chat/schema.ts'
import { topics } from './topics.ts'
import { transaction, type Db } from './db.ts'
import { messageResolvers, messageTypes } from './messages.ts'
import { eventResolvers, eventTypes } from './events.ts'
import { mcpResolvers, mcpTypes } from './mcp/schema.ts'
import { insertNote, noteResolvers, noteTypes } from './notes.ts'
import { rebuild } from './documents/build.ts'
import { documentResolvers, documentTypes } from './documents/schema.ts'
import { pipelines, pipelineTypes } from './pipelines.ts'
import { sourceTypes, sources, strayImports } from './sources.ts'
import { settingsResolvers, settingsTypes } from './settings-schema.ts'
import { updateResolvers, updateTypes } from './updates.ts'
import { usageResolvers, usageTypes } from './usage.ts'
import { usagePageResolvers, usagePageTypes } from './usage-page.ts'
import { groupResolvers, groupTypes } from './groups.ts'
import { isPrivate, parseProps, setProps, tagsOf, type Props, type Taggable } from './props.ts'

const typeDefs = /* GraphQL */ `
  "A JSON object"
  scalar Props

  type Person {
    id: ID!
    name: String!
    company: String
    role: String
    email: String
    source: String!
    "The node that stands for you"
    isMe: Boolean!
    notes: String
    tags: [String!]!
    "Anything you want to record, tags included"
    props: Props!
    "Where you can go on talking to them, in the app they are from"
    openIn: OpenIn
    "Only the chat with them, newest first. What they wrote in groups is in groupMessages."
    messages(limit: Int = 50): [Message!]!
    insights: [Insight!]!
    facts: [Fact!]!
  }
  "An address that opens somebody's profile or chat. It can belong to an app, such as whatsapp://"
  type OpenIn {
    app: String!
    label: String!
    url: String!
  }
  "Something the ingestion pipeline learned about a person"
  type Fact {
    id: ID!
    person: Person!
    "email, phone, link, role, company, location, skill, interest, need, offer, plan or relationship"
    kind: String!
    value: String!
    "The message this came from"
    messageId: ID
    "'rule', or the name of the model that found it"
    origin: String!
    "When that message was sent"
    saidAt: String
    "From 1 down to 0 as a need, offer or plan gets older. Always 1 for other kinds."
    freshness: Float!
    "What they are ranked by, from 0 to 1: freshness, times how much you wrote to this person"
    weight: Float!
    "It is so old that it has probably passed"
    stale: Boolean!
  }
  type Connection {
    id: ID!
    source: ID!
    target: ID!
    kind: String!
    strength: Float!
  }
  type Message {
    id: ID!
    person: Person!
    channel: String!
    fromMe: Boolean!
    body: String!
    sentAt: String!
    "As of the person, in the account it came through"
    openIn: OpenIn
  }
  type Insight {
    id: ID!
    "The main person"
    person: Person
    "Everyone involved: a match has two people"
    people: [Person!]!
    messageId: ID
    "All the messages that back it up"
    messageIds: [ID!]!
    title: String!
    body: String!
    "0 to 1: how valuable this looks"
    score: Float!
    createdBy: String!
    createdAt: String!
    "When the newest message it is based on was sent"
    evidenceAt: String
    tags: [String!]!
    props: Props!
  }
  "Something you wrote yourself. The 'world' scope is what you are working on now."
  type Note {
    id: ID!
    scope: String!
    "job, goal, task, note, or your own"
    kind: String!
    title: String!
    "Markdown"
    body: String!
    done: Boolean!
    createdAt: String!
    tags: [String!]!
    props: Props!
  }
  "A source your data came from, kept apart from the others"
  type Scope {
    name: String!
    people: Int!
    messages: Int!
  }
  enum Taggable {
    PERSON
    INSIGHT
    NOTE
    GROUP
  }
  type JobCount {
    "queued, running, done or failed"
    status: String!
    count: Int!
  }
  type Graph {
    people: [Person!]!
    connections: [Connection!]!
    "Biggest first. Nobody is in more than one."
    topics: [Topic!]!
  }
  "People with something in common, from their facts or their 'topic' property"
  type Topic {
    name: String!
    people: [ID!]!
  }

  type Query {
    graph: Graph!
    scopes: [Scope!]!
    people(search: String, scope: String, tag: String): [Person!]!
    person(id: ID!): Person
    "Full-text search; every word must match"
    searchMessages(query: String!, scope: String, limit: Int = 50): [Message!]!
    "In a scope, only insights about people from there. The status is props.status; 'open' means none is set."
    insights(scope: String, status: String, limit: Int = 50): [Insight!]!
    "With private: false, without those tagged private. Coding agents should always ask for that."
    notes(scope: String = "world", private: Boolean): [Note!]!
    "Highest weight first, or newest first. With fresh: true, without the stale ones; with days, only what was said in that many last days."
    facts(kinds: [String!], search: String, scope: String, talkedTo: Boolean, fresh: Boolean, days: Int, newestFirst: Boolean = false, offset: Int = 0, limit: Int = 50): [Fact!]!
    "How many facts there are with the same filters"
    factCount(kinds: [String!], search: String, scope: String, talkedTo: Boolean, fresh: Boolean, days: Int): Int!
    "The agents' queue, worked through by pnpm worker"
    jobs: [JobCount!]!
  }

  input PersonInput {
    name: String!
    company: String
    role: String
    email: String
    source: String = "manual"
    notes: String
  }
  input ConnectionInput {
    source: ID!
    target: ID!
    kind: String = "knows"
    strength: Float = 1
  }
  input MessageInput {
    personId: ID!
    "The person's source"
    channel: String!
    fromMe: Boolean = false
    body: String!
    "ISO 8601, such as 2026-05-01T09:30:00Z. In UTC if it names no time zone."
    sentAt: String!
  }
  input InsightInput {
    personId: ID
    "Anyone else involved, such as the other half of a match"
    otherPersonIds: [ID!] = []
    messageId: ID
    title: String!
    body: String!
    score: Float = 0.5
    createdBy: String = "agent"
  }

  input NoteInput {
    scope: String
    kind: String
    title: String
    body: String
    done: Boolean
  }

  type Mutation {
    "Needs a title"
    addNote(input: NoteInput!, props: Props): Note!
    "Changes only the fields you give"
    updateNote(id: ID!, input: NoteInput!): Note!
    deleteNote(id: ID!): Boolean!
    "Replaces only the keys you give; null removes one. Returns all of them."
    setProps(on: Taggable!, id: ID!, props: Props!): Props!
    addPerson(input: PersonInput!): Person!
    connect(input: ConnectionInput!): Connection!
    addMessages(input: [MessageInput!]!): Int!
    addInsight(input: InsightInput!): Insight!
  }
`

type Row = Record<string, any>

const PEOPLE = 'SELECT * FROM people'
const CONNECTIONS = 'SELECT id, source_id AS source, target_id AS target, kind, strength FROM connections'
const MESSAGES = 'SELECT m.id, m.person_id AS personId, m.channel, m.from_me AS fromMe, m.body, m.sent_at AS sentAt, m.group_id AS groupId, m.account_id AS accountId FROM messages m'
const INSIGHTS = `SELECT id, person_id AS personId, message_id AS messageId, title, body, score,
  created_by AS createdBy, created_at AS createdAt, props,
  (SELECT max(m.sent_at) FROM insight_messages c JOIN messages m ON m.id = c.message_id WHERE c.insight_id = insights.id) AS evidenceAt FROM insights`
const NOTES = 'SELECT id, scope, kind, title, body, done, created_at AS createdAt, props FROM notes'
const FRESHNESS = freshnessSql('f.kind', 'm.sent_at')
const FACTS = `SELECT f.id, f.person_id AS personId, f.message_id AS messageId, f.kind, f.value, f.origin, m.sent_at AS saidAt, ${FRESHNESS} AS freshness,
  ${weightSql(FRESHNESS, 'coalesce(mine.n, 0)')} AS weight
  FROM facts f LEFT JOIN messages m ON m.id = f.message_id
  LEFT JOIN (SELECT person_id, count(*) AS n FROM direct_messages WHERE from_me = 1 GROUP BY person_id) mine ON mine.person_id = f.person_id`

/** Takes ?1 kinds, ?2 search, ?3 scope, ?4 talkedTo, ?5 fresh and ?6 days. */
const FACT_FILTER = `(?1 IS NULL OR f.kind IN (SELECT value FROM json_each(?1)))
  AND (?2 IS NULL OR instr(lower(f.value), lower(?2)) > 0)
  AND (?3 IS NULL OR f.person_id IN (SELECT id FROM people WHERE source = ?3))
  AND (?4 IS NULL OR (f.person_id IN (SELECT person_id FROM direct_messages WHERE from_me = 1)) = ?4)
  AND (?5 IS NULL OR (${FRESHNESS} >= ${STALE_BELOW}) = ?5)
  AND (?6 IS NULL OR julianday(m.sent_at) >= julianday('now') - ?6)`
const factArgs = ({ kinds, search, scope, talkedTo, fresh, days }: Row) => [
  kinds ? JSON.stringify(kinds) : null, search || null, scope ?? null, toFlag(talkedTo), toFlag(fresh), days ?? null,
]

const isProps = (value: unknown): value is Props => typeof value === 'object' && value !== null && !Array.isArray(value)
const PropsScalar = new GraphQLScalarType({
  name: 'Props',
  parseValue(value) {
    if (!isProps(value)) throw new GraphQLError('Props must be a JSON object, passed as a variable')
    return value
  },
  parseLiteral() {
    throw new GraphQLError('Pass props as a variable')
  },
})
/** Resolvers for anything with a props column. */
const withProps = {
  props: (row: Row) => parseProps(row.props),
  tags: (row: Row) => tagsOf(parseProps(row.props)),
}

const TIME = /^\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(Z|[+-]\d\d:?\d\d)?)?$/i
/** One spelling for every time, because they are sorted and compared as texts. */
function toTime(text: string) {
  const match = TIME.exec(text.trim())
  const day = text.trim().slice(0, 10)
  const date = new Date(match ? `${text.trim().replace(' ', 'T')}${match[1] || text.trim().length === 10 ? '' : 'Z'}` : NaN)
  // new Date() turns 30 February into 2 March.
  const exists = match && !Number.isNaN(date.getTime()) && new Date(`${day}T00:00:00Z`).toISOString().startsWith(day)
  if (!exists) throw new GraphQLError(`sentAt must be a date and time such as 2026-05-01T09:30:00Z, not ${JSON.stringify(text.slice(0, 40))}`)
  return date.toISOString()
}

/** Quotes each word so user input can't be parsed as FTS5 query syntax. */
const toFtsQuery = (q: string) =>
  q.split(/\s+/).filter(Boolean).map((w) => `"${w.replaceAll('"', '""')}"`).join(' ')

/** `dashboard` adds what only the user may do there: the keys of the MCP server. Never for a schema that a model can reach. */
export function buildSchema(db: Db, { dashboard = false } = {}) {
  const all = (sql: string, ...args: any[]) => db.prepare(sql).all(...args) as Row[]
  const get = (sql: string, ...args: any[]) => db.prepare(sql).get(...args) as Row | undefined
  const run = (sql: string, ...args: any[]) => db.prepare(sql).run(...args)
  const personById = (id: unknown) => get(`${PEOPLE} WHERE id = ?`, id)

  const openPerson = (p: Row, account = p.source === 'gmail' ? mailboxOf(db, p.id) : null) => openInOf(db, p as Parameters<typeof openInOf>[1], account)

  const { rename, ...groups } = groupResolvers(db, MESSAGES)

  return createSchema({
    typeDefs: [typeDefs, accountTypes, dashboardTypes, documentTypes, groupTypes, messageTypes, pipelineTypes, sourceTypes, usageTypes, usagePageTypes, chatTypes, aiTypes, eventTypes, noteTypes, ...(dashboard ? [mcpTypes, updateTypes, settingsTypes] : [])],
    resolvers: [dashboardResolvers(db), documentResolvers(db, (id) => groups.Query.group(null, { id })), usageResolvers(db), usagePageResolvers(db), chatResolvers(db), aiResolvers(db), eventResolvers(db), noteResolvers(db), accountResolvers(db), messageResolvers(db, MESSAGES), groups, ...(dashboard ? [mcpResolvers(db), updateResolvers(), settingsResolvers(db)] : []), {
      Props: PropsScalar,
      Query: {
        scopes: () =>
          all(`SELECT name, sum(p) AS people, sum(m) AS messages FROM (
                 SELECT source AS name, count(*) AS p, 0 AS m FROM people WHERE NOT (source = 'manual' AND external_id IS 'me') GROUP BY 1
                 UNION ALL SELECT channel, 0, count(*) FROM messages GROUP BY 1)
               GROUP BY name ORDER BY people DESC, name`),
        notes: (_: unknown, { scope, private: wanted }: Row) =>
          all(`${NOTES} WHERE scope = ? ORDER BY done, id`, scope ?? 'world').filter(
            (n) => wanted == null || isPrivate({ title: n.title, body: n.body, props: parseProps(n.props) }) === wanted,
          ),
        graph: () => ({
          get people() { return all(PEOPLE_WITH_CONTACT) },
          get connections() { return all(CONNECTIONS) },
          topics: () => topics(db),
        }),
        people: (_: unknown, args: Row) => all(`${PEOPLE} WHERE ${PEOPLE_FILTER} ORDER BY name`, ...peopleArgs(args)),
        person: (_: unknown, { id }: Row) => personById(id),
        searchMessages: (_: unknown, { query, scope, limit }: Row) => {
          const fts = toFtsQuery(query)
          if (!fts) return []
          return all(
            `${MESSAGES} JOIN messages_fts f ON f.rowid = m.id WHERE messages_fts MATCH ?1 AND (?2 IS NULL OR m.channel = ?2)
             ORDER BY f.rank LIMIT ?3`,
            fts,
            scope ?? null,
            clamp(limit),
          )
        },
        insights: (_: unknown, { scope, status, limit }: Row) =>
          all(
            `${INSIGHTS} WHERE ${INSIGHT_IN_SCOPE} AND (?2 IS NULL OR coalesce(props ->> '$.status', 'open') = ?2)
             ORDER BY ${insightWeightSql('score', 'coalesce(evidenceAt, created_at)')} DESC, evidenceAt DESC, id DESC LIMIT ?3`,
            scope ?? null,
            status ?? null,
            clamp(limit),
          ),
        facts: (_: unknown, args: Row) =>
          all(
            `${FACTS} WHERE ${FACT_FILTER} ORDER BY ${args.newestFirst ? '' : 'weight DESC,'} m.sent_at DESC, f.id DESC LIMIT ?7 OFFSET ?8`,
            ...factArgs(args), clamp(args.limit), toOffset(args.offset),
          ),
        factCount: (_: unknown, args: Row) => get(`SELECT count(*) AS n FROM facts f LEFT JOIN messages m ON m.id = f.message_id WHERE ${FACT_FILTER}`, ...factArgs(args))!.n,
        pipelines: () => withAccounts(db, pipelines(db)),
        sources: () => withAccounts(db, sources(db)),
        strayImports: () => strayImports(db),
        jobs: () => Object.entries(countJobs(db)).map(([status, count]) => ({ status, count })),
      },
      Note: { ...withProps, done: (n: Row) => Boolean(n.done) },
      Person: {
        ...withProps,
        isMe: (p: Row) => p.source === 'manual' && p.external_id === 'me',
        openIn: (p: Row) => openPerson(p),
        messages: (p: Row, { limit }: Row) =>
          all(`${MESSAGES} WHERE m.person_id = ? AND m.group_id IS NULL ORDER BY m.sent_at DESC LIMIT ?`, p.id, clamp(limit)),
        insights: (p: Row) =>
          all(`${INSIGHTS} WHERE id IN (SELECT insight_id FROM insight_people WHERE person_id = ?) ORDER BY score DESC`, p.id),
        facts: (p: Row) => all(`${FACTS} WHERE f.person_id = ? ORDER BY f.kind, m.sent_at DESC`, p.id),
      },
      Fact: {
        stale: (f: Row) => (f.freshness as number) < STALE_BELOW,
        person: (f: Row) => personById(f.personId) },
      Message: {
        person: (m: Row) => personById(m.personId),
        fromMe: (m: Row) => Boolean(m.fromMe),
        openIn: (m: Row) => {
          const person = personById(m.personId)
          return person ? openPerson(person, person.source !== 'gmail' ? null : m.accountId == null ? undefined : get('SELECT handle FROM accounts WHERE id = ?', m.accountId)?.handle) : null
        },
      },
      Insight: {
        ...withProps,
        person: (i: Row) => (i.personId == null ? null : personById(i.personId)),
        people: (i: Row) =>
          // The main person first.
          all(`${PEOPLE} WHERE id IN (SELECT person_id FROM insight_people WHERE insight_id = ?) ORDER BY id <> ?`, i.id, i.personId),
        messageIds: (i: Row) =>
          all('SELECT message_id AS id FROM insight_messages WHERE insight_id = ?', i.id).map((m) => m.id),
      },
      Mutation: {
        addNote: (_: unknown, { input: i, props }: Row) => {
          if (!i.title?.trim()) throw new GraphQLError('A note needs a title')
          return transaction(db, () => {
            const id = insertNote(db, { scope: i.scope?.trim() || 'world', kind: i.kind?.trim() || 'note', title: i.title.trim(), body: i.body ?? '', done: Boolean(i.done), props: props ?? {} })
            rebuild(db, 'NOTE', id)
            return get(`${NOTES} WHERE id = ?`, id)
          })
        },
        updateNote: (_: unknown, { id, input: i }: Row) => {
          if (i.title != null && !i.title.trim()) throw new GraphQLError('A note needs a title')
          return transaction(db, () => {
            run(
              `UPDATE notes SET scope = coalesce(?, scope), kind = coalesce(?, kind), title = coalesce(?, title),
                 body = coalesce(?, body), done = coalesce(?, done) WHERE id = ?`,
              i.scope?.trim() || null, i.kind?.trim() || null, i.title?.trim() ?? null, i.body ?? null, i.done == null ? null : Number(i.done), id,
            )
            const note = get(`${NOTES} WHERE id = ?`, id)
            if (!note) throw new GraphQLError(`No note with id ${id}`)
            rebuild(db, 'NOTE', id)
            return note
          })
        },
        deleteNote: (_: unknown, { id }: Row) => run('DELETE FROM notes WHERE id = ?', id).changes > 0,
        setProps: (_: unknown, { on, id, props }: { on: Taggable; id: string; props: Props }) => {
          return transaction(db, () => {
            const all = setProps(db, on, id, props)
            rebuild(db, on, id)
            return all
          })
        },
        renamePerson: (_: unknown, { id, name }: Row) =>
          transaction(db, () => {
            const person = rename(id, name)
            rebuild(db, 'PERSON', id)
            return person
          }),
        addPerson: (_: unknown, { input: i }: Row) => {
          if (!i.name.trim()) throw new GraphQLError('A person needs a name')
          // In one go, so that nobody you keep private is there for a moment without that.
          return transaction(db, () => {
            const { lastInsertRowid } = run(
              'INSERT INTO people (name, company, role, email, source, notes) VALUES (?, ?, ?, ?, ?, ?)',
              i.name, i.company ?? null, i.role ?? null, i.email ?? null, i.source?.trim() || 'manual', i.notes ?? null,
            )
            inheritPrivate(db, Number(lastInsertRowid) - 1)
            rebuild(db, 'PERSON', lastInsertRowid)
            return personById(lastInsertRowid)
          })
        },
        connect: (_: unknown, { input: i }: Row) =>
          get(
            `INSERT INTO connections (source_id, target_id, kind, strength) VALUES (?, ?, ?, ?)
             ON CONFLICT (source_id, target_id, kind) DO UPDATE SET strength = excluded.strength
             RETURNING id, source_id AS source, target_id AS target, kind, strength`,
            i.source, i.target, i.kind, i.strength,
          ),
        addMessages: (_: unknown, { input }: Row) => {
          transaction(db, () => {
            for (const m of input) {
              const person = personById(m.personId)
              if (!person) throw new GraphQLError(`No person with id ${m.personId}`)
              // The built-in agents only look at a person's messages from their own source, so any other would silently be left out.
              if (m.channel !== person.source) throw new GraphQLError(`The channel has to be the person's source, which is "${person.source}" for person ${m.personId}`)
              run(
                'INSERT INTO messages (person_id, channel, from_me, body, sent_at) VALUES (?, ?, ?, ?, ?)',
                m.personId, m.channel, m.fromMe ? 1 : 0, hideSecrets(m.body), toTime(m.sentAt),
              )
            }
          })
          return input.length
        },
        addInsight: (_: unknown, { input: i }: Row) => {
          const id = transaction(db, () => {
            const { lastInsertRowid } = run(
              'INSERT INTO insights (person_id, message_id, title, body, score, created_by) VALUES (?, ?, ?, ?, ?, ?)',
              i.personId ?? null, i.messageId ?? null, i.title, i.body, i.score, i.createdBy,
            )
            for (const other of i.otherPersonIds)
              run('INSERT INTO insight_people VALUES (?, ?) ON CONFLICT DO NOTHING', lastInsertRowid, other)
            rebuild(db, 'INSIGHT', lastInsertRowid)
            return lastInsertRowid
          })
          return get(`${INSIGHTS} WHERE id = ?`, id)
        },
      },
    }],
  })
}
