import type { Db } from './db.ts'

export const messageTypes = /* GraphQL */ `
  extend type Query {
    "These messages, oldest first, also those from groups: what an insight's messageIds stand for. One that is gone is left out. At most 500."
    messagesById(ids: [ID!]!): [Message!]!
  }
`

const MOST = 500

/** `select` is how schema.ts reads messages. On /graphql/ai the database has only those a model may see. */
export const messageResolvers = (db: Db, select: string) => ({
  Query: {
    messagesById: (_: unknown, { ids }: { ids: string[] }) =>
      db.prepare(`${select} WHERE m.id IN (SELECT CAST(value AS INTEGER) FROM json_each(?)) ORDER BY m.sent_at, m.id`).all(JSON.stringify(ids.slice(0, MOST))),
  },
})
