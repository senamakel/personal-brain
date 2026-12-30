import { createSchema } from 'graphql-yoga'
import { countJobs } from './agents/queue.ts'
import { transaction, type Db } from './db.ts'

const typeDefs = /* GraphQL */ `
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
    messages(limit: Int = 50): [Message!]!
    insights: [Insight!]!
    facts: [Fact!]!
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
  }
  type JobCount {
    "queued, running, done or failed"
    status: String!
    count: Int!
  }
  type Graph {
    people: [Person!]!
    connections: [Connection!]!
  }

  type Query {
    graph: Graph!
    people(search: String): [Person!]!
    person(id: ID!): Person
    "Full-text search; every word must match"
    searchMessages(query: String!, limit: Int = 50): [Message!]!
    insights(limit: Int = 50): [Insight!]!
    "Newest evidence first"
    facts(kinds: [String!], search: String, limit: Int = 50): [Fact!]!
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
    channel: String!
    fromMe: Boolean = false
    body: String!
    "ISO 8601"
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

  type Mutation {
    addPerson(input: PersonInput!): Person!
    connect(input: ConnectionInput!): Connection!
    addMessages(input: [MessageInput!]!): Int!
    addInsight(input: InsightInput!): Insight!
  }
`

type Row = Record<string, any>

const PEOPLE = 'SELECT * FROM people'
const CONNECTIONS = 'SELECT id, source_id AS source, target_id AS target, kind, strength FROM connections'
const MESSAGES = 'SELECT m.id, m.person_id AS personId, m.channel, m.from_me AS fromMe, m.body, m.sent_at AS sentAt FROM messages m'
const INSIGHTS = `SELECT id, person_id AS personId, message_id AS messageId, title, body, score,
  created_by AS createdBy, created_at AS createdAt FROM insights`
const FACTS = `SELECT f.id, f.person_id AS personId, f.message_id AS messageId, f.kind, f.value, f.origin
  FROM facts f LEFT JOIN messages m ON m.id = f.message_id`

/** Quotes each word so user input can't be parsed as FTS5 query syntax. */
const toFtsQuery = (q: string) =>
  q.split(/\s+/).filter(Boolean).map((w) => `"${w.replaceAll('"', '""')}"`).join(' ')

const clamp = (n: number) => Math.min(Math.max(n, 0), 500)

export function buildSchema(db: Db) {
  const all = (sql: string, ...args: any[]) => db.prepare(sql).all(...args) as Row[]
  const get = (sql: string, ...args: any[]) => db.prepare(sql).get(...args) as Row | undefined
  const run = (sql: string, ...args: any[]) => db.prepare(sql).run(...args)
  const personById = (id: unknown) => get(`${PEOPLE} WHERE id = ?`, id)

  return createSchema({
    typeDefs,
    resolvers: {
      Query: {
        graph: () => ({ people: all(PEOPLE), connections: all(CONNECTIONS) }),
        people: (_: unknown, { search }: Row) =>
          search
            ? all(
                `${PEOPLE} WHERE instr(lower(concat_ws(' ', name, company, role, notes)), lower(?)) > 0 ORDER BY name`,
                search,
              )
            : all(`${PEOPLE} ORDER BY name`),
        person: (_: unknown, { id }: Row) => personById(id),
        searchMessages: (_: unknown, { query, limit }: Row) => {
          const fts = toFtsQuery(query)
          if (!fts) return []
          return all(
            `${MESSAGES} JOIN messages_fts f ON f.rowid = m.id WHERE messages_fts MATCH ? ORDER BY f.rank LIMIT ?`,
            fts,
            clamp(limit),
          )
        },
        insights: (_: unknown, { limit }: Row) =>
          all(`${INSIGHTS} ORDER BY score DESC, id DESC LIMIT ?`, clamp(limit)),
        facts: (_: unknown, { kinds, search, limit }: Row) =>
          all(
            `${FACTS} WHERE (?1 IS NULL OR f.kind IN (SELECT value FROM json_each(?1)))
               AND (?2 IS NULL OR instr(lower(f.value), lower(?2)) > 0)
             ORDER BY m.sent_at DESC, f.id DESC LIMIT ?3`,
            kinds ? JSON.stringify(kinds) : null,
            search || null,
            clamp(limit),
          ),
        jobs: () => Object.entries(countJobs(db)).map(([status, count]) => ({ status, count })),
      },
      Person: {
        isMe: (p: Row) => p.source === 'manual' && p.external_id === 'me',
        messages: (p: Row, { limit }: Row) =>
          all(`${MESSAGES} WHERE m.person_id = ? ORDER BY m.sent_at DESC LIMIT ?`, p.id, clamp(limit)),
        insights: (p: Row) => 
          all(`${INSIGHTS} WHERE id IN (SELECT insight_id FROM insight_people WHERE person_id = ?) ORDER BY score DESC`, p.id),
        facts: (p: Row) => all(`${FACTS} WHERE f.person_id = ? ORDER BY f.kind, m.sent_at DESC`, p.id),
      },
      Fact: { person: (f: Row) => personById(f.personId) },
      Message: {
        person: (m: Row) => personById(m.personId),
        fromMe: (m: Row) => Boolean(m.fromMe),
      },
      Insight: {
        person: (i: Row) => (i.personId == null ? null : personById(i.personId)),
        people: (i: Row) =>
          // The main person first.
          all(`${PEOPLE} WHERE id IN (SELECT person_id FROM insight_people WHERE insight_id = ?) ORDER BY id <> ?`, i.id, i.personId),
        messageIds: (i: Row) =>
          all('SELECT message_id AS id FROM insight_messages WHERE insight_id = ?', i.id).map((m) => m.id),
      },
      Mutation: {
        addPerson: (_: unknown, { input: i }: Row) => {
          const { lastInsertRowid } = run(
            'INSERT INTO people (name, company, role, email, source, notes) VALUES (?, ?, ?, ?, ?, ?)',
            i.name, i.company ?? null, i.role ?? null, i.email ?? null, i.source, i.notes ?? null,
          )
          return personById(lastInsertRowid)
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
            for (const m of input)
              run(
                'INSERT INTO messages (person_id, channel, from_me, body, sent_at) VALUES (?, ?, ?, ?, ?)',
                m.personId, m.channel, m.fromMe ? 1 : 0, m.body, m.sentAt,
              )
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
            return lastInsertRowid
          })
          return get(`${INSIGHTS} WHERE id = ?`, id)
        },
      },
    },
  })
}
