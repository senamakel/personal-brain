import { GraphQLError } from 'graphql'
import { transaction, type Db } from '../db.ts'
import { maySeePerson, onlyNotes, sameElsewhere, setPrivate, setSource, withheld } from './access.ts'
import { destinations, estimateSource } from './estimate.ts'

/** What you decide about AI: which sources it may read, and who is kept away from it. The rule itself is in access.ts. */
export const aiTypes = /* GraphQL */ `
  extend type Person {
    "Kept away from AI by the user"
    aiPrivate: Boolean!
    "Whether a model may see anything of theirs: not private, and their source is on"
    aiReads: Boolean!
    "Facts a model found about them, which are deleted when they are made private"
    modelFacts: Int!
    "Probably the same person in another source, by phone number, email address or full name, and not private yet"
    sameElsewhere: [Person!]!
  }
  type AiSource {
    source: String!
    on: Boolean!
    people: Int!
    messages: Int!
    "Kept away from AI one by one, on or off"
    privatePeople: Int!
    "Theirs, and those of others in groups tagged #private"
    privateMessages: Int!
    "Meetings and calls, of which a model gets dates and counts and never a title"
    events: Int!
    "From a notes app. No model reads them, on or off."
    notes: Int!
    "Messages the fact extractor may read and hasn't yet"
    waiting: Int!
  }
  "What models would get if the source were on, counted on this computer. Without what they have read already."
  type AiEstimate {
    people: Int!
    messages: Int!
    "Meetings and calls with people a model may read about. It sees them only when it looks somebody up, so they cost nothing by themselves."
    events: Int!
    "Messages the fact extractor hasn't read yet, as far as they are worth reading"
    unread: Int!
    readTokens: Int!
    embedTokens: Int!
    tokens: Int!
    "People the agents would look at"
    jobs: Int!
    "In dollars, roughly. Null if the price of a model isn't known."
    cost: Float
  }
  type AiDestination {
    "Finding facts, Search by meaning, Agents or Chat"
    use: String!
    model: String!
    host: String!
    "openrouter (always with zero data retention), local (this computer) or remote (anything else)"
    kind: String!
  }
  type PrivacyChange {
    changed: Int!
    "Who else is probably one of these people, and not private yet"
    sameElsewhere: [Person!]!
  }
  extend type Query {
    aiSources: [AiSource!]!
    aiEstimate(source: String!): AiEstimate!
    "Empty without an API key"
    aiDestinations: [AiDestination!]!
  }
  extend type Mutation {
    "Only for the user, in the dashboard. Takes effect at once, also on work in progress. What was sent before can't be called back."
    setAiPrivate(people: [ID!]!, private: Boolean!): PrivacyChange!
    "Only for the user, in the dashboard. Sends nothing by itself."
    setAiSource(source: String!, on: Boolean!): AiSource!
  }
`

type Row = Record<string, any>
const MAX_PEOPLE = 5_000

export function aiResolvers(db: Db) {
  const sources = () => {
    const waiting = new Map(db.prepare('SELECT channel, count(*) AS n FROM ai_messages WHERE extracted_at IS NULL GROUP BY 1').all().map((r) => [r.channel, r.n]))
    return withheld(db).map(({ off, ...w }) => ({ ...w, on: !off, waiting: waiting.get(w.source) ?? 0 }))
  }
  const peopleById = (ids: number[]) => db.prepare('SELECT * FROM people WHERE id IN (SELECT value FROM json_each(?)) ORDER BY name').all(JSON.stringify(ids))
  const same = (ids: (string | number)[]) => peopleById(sameElsewhere(db, ids).map((p) => p.id))
  return {
    Query: {
      aiSources: sources,
      aiEstimate: (_: unknown, { source }: Row) => estimateSource(db, source),
      aiDestinations: () => destinations(),
    },
    Person: {
      aiPrivate: (p: Row) => Boolean(p.ai_private),
      aiReads: (p: Row) => maySeePerson(db, p.id),
      modelFacts: (p: Row) => (db.prepare("SELECT count(*) AS n FROM facts WHERE person_id = ? AND origin <> 'rule'").get(p.id) as Row).n,
      sameElsewhere: (p: Row) => same([p.id]),
    },
    Mutation: {
      setAiPrivate: (_: unknown, { people, private: on }: Row) => {
        if (people.length > MAX_PEOPLE) throw new GraphQLError(`At most ${MAX_PEOPLE} people at once`)
        const changed = transaction(db, () => setPrivate(db, people, on))
        return { changed, sameElsewhere: on ? same(people) : [] }
      },
      setAiSource: (_: unknown, { source, on }: Row) => {
        const found = sources().find((s) => s.source === source)
        if (!found) throw new GraphQLError(`There is no source "${source}"`)
        if (on && onlyNotes(found)) throw new GraphQLError('Imported notes are never read by a model. Copy one to My world to share it.')
        transaction(db, () => setSource(db, source, on))
        return sources().find((s) => s.source === source)
      },
    },
  }
}
