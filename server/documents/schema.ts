import type { Db } from '../db.ts'
import type { Kind } from './build.ts'
import { embedConfig } from './config.ts'
import { countDocuments } from './embed.ts'
import { personMarkdown } from './person.ts'
import { search } from './search.ts'

export const documentTypes = /* GraphQL */ `
  enum DocumentKind {
    PROFILE
    CONVERSATION
    INSIGHT
    NOTE
  }
  "A short Markdown text made from your data. It never has email addresses or phone numbers in it."
  type DocumentHit {
    id: ID!
    kind: DocumentKind!
    "The source it came from, or 'world' for your notes"
    scope: String
    title: String!
    "The part that fits best, as plain text"
    snippet: String!
    "The whole document, as Markdown"
    body: String!
    "0 to 1. Only for comparing results of the same search."
    score: Float!
    byWords: Boolean!
    byMeaning: Boolean!
    "Null for a group"
    person: Person
    group: Group
    "The note it is, for one of kind NOTE"
    noteId: ID
    "The messages it was made from"
    messageIds: [ID!]!
    firstAt: String
    lastAt: String
  }
  type DocumentCount {
    "A source, 'world' for your notes, or null for insights about nobody"
    scope: String
    documents: Int!
    "How many can be found by meaning, with the model that is configured now"
    vectors: Int!
  }
  extend type Query {
    "Searches chats, people, insights and open notes, best first. By meaning too once 'pnpm embed' has run: the query is then sent to the embedding model."
    search(query: String!, scope: String, person: ID, kinds: [DocumentKind!], limit: Int = 10): [DocumentHit!]!
    documentCounts: [DocumentCount!]!
  }
  extend type Person {
    "Everything about them as one Markdown document, with the ids of their latest messages. Null for you."
    markdown(messages: Int = 100): String
  }
`

type Row = Record<string, any>
const MAX_RESULTS = 50
const MAX_MESSAGES = 2_000

export function documentResolvers(db: Db, groupById: (id: number) => unknown) {
  const personById = db.prepare('SELECT * FROM people WHERE id = ?')
  return {
    DocumentKind: { PROFILE: 'profile', CONVERSATION: 'conversation', INSIGHT: 'insight', NOTE: 'note' } satisfies Record<string, Kind>,
    Query: {
      search: (_: unknown, { query, scope, person, kinds, limit }: Row) =>
        search(db, { query, scope, person, kinds, limit: Math.min(Math.max(limit ?? 10, 0), MAX_RESULTS) }),
      documentCounts: () => countDocuments(db, embedConfig()),
    },
    DocumentHit: {
      person: (d: Row) => (d.personId == null ? null : personById.get(d.personId)),
      group: (d: Row) => (d.groupId == null ? null : groupById(d.groupId)),
    },
    Person: { markdown: (p: Row, { messages }: Row) => personMarkdown(db, p.id, Math.min(messages ?? 100, MAX_MESSAGES)) },
  }
}
