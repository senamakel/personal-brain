import { GraphQLError } from 'graphql'
import { accountsOf, nameAccounts, NAMES_ITSELF, renameAccount, type Account } from './accounts.ts'
import { transaction, type Db } from './db.ts'
import { ACCOUNTS } from './ingest/catalog.ts'

export const accountTypes = /* GraphQL */ `
  "One of your own accounts with a source, such as one of two Gmail addresses"
  type Account {
    id: ID!
    source: String!
    "What the service calls it: your email address, phone number, Telegram user id and so on. Null while nobody has said whose data it is, and always at /graphql/ai."
    handle: String
    "What you call it, if anything"
    name: String
    "The name, or else the handle, or else its number"
    label: String!
    "Whoever this account knows. Somebody known to two accounts counts in both."
    people: Int!
    messages: Int!
    "Messages the rules are done with"
    cleaned: Int!
    "Messages the fact extractor is done with"
    read: Int!
    "Messages waiting for it, without those kept from AI"
    unread: Int!
    notes: Int!
    "Meetings and calls"
    events: Int!
    lastMessageAt: String
    "The last import that worked. Null if none was recorded."
    lastImportAt: String
    "It holds what came in before there were accounts, and its next import needs to know whose that is: see nameAccount"
    needsHandle: Boolean!
  }
  "How to get another account of a source in"
  type AddAccount {
    "Null if it takes more than a command"
    command: String
    help: String!
  }
  extend type Pipeline {
    accounts: [Account!]!
  }
  extend type Source {
    accounts: [Account!]!
    "Null if there is nothing to add, as with the one address book of this Mac"
    addAccount: AddAccount
  }
  extend type Import {
    accountId: ID
  }
  extend type Person {
    "The accounts of yours that know them. Empty if the source has only one."
    accounts: [Account!]!
  }
  extend type Message {
    "The account it came through. Null if the source has only one."
    account: Account
  }
  extend type Query {
    accounts(source: String): [Account!]!
  }
  extend type Mutation {
    "What you call an account. Without a name it goes by its handle."
    renameAccount(id: ID!, name: String): Account!
    "Says once whose data came in before there were accounts. The source can be 'google', for everything from Google Takeout. Reads and sends nothing."
    nameAccount(source: String!, handle: String!): [Account!]!
  }
`

type Row = Record<string, any>
type Counts = { id: number; n: number }

/** Every account with its numbers, oldest first. On a connection from forAi only of what a model may see, and without handles. */
export function accountDetails(db: Db, source?: string) {
  const per = <T extends { id: number } = Counts>(sql: string) => new Map((db.prepare(sql).all() as T[]).map((row) => [row.id, row]))
  const people = per('SELECT account_id AS id, count(*) AS n FROM person_accounts GROUP BY 1')
  const messages = per<Counts & { cleaned: number; read: number; last: string | null }>(
    `SELECT account_id AS id, count(*) AS n, count(clean_body) AS cleaned, count(extracted_at) AS read, max(sent_at) FILTER (WHERE sent_at GLOB '[12][0-9][0-9][0-9]-*') AS last
     FROM messages WHERE account_id IS NOT NULL GROUP BY 1`,
  )
  const unread = per('SELECT account_id AS id, count(*) AS n FROM ai_messages WHERE extracted_at IS NULL AND account_id IS NOT NULL GROUP BY 1')
  const notes = per('SELECT account_id AS id, count(*) AS n FROM notes WHERE account_id IS NOT NULL GROUP BY 1')
  const events = per('SELECT account_id AS id, count(*) AS n FROM events WHERE account_id IS NOT NULL GROUP BY 1')
  const imports = per<{ id: number; at: string }>('SELECT account_id AS id, max(ended_at) AS at FROM imports WHERE error IS NULL AND account_id IS NOT NULL GROUP BY 1')
  return accountsOf(db, source).map((a) => {
    const texts = messages.get(a.id)
    return {
      ...named(db, a),
      people: people.get(a.id)?.n ?? 0,
      messages: texts?.n ?? 0, cleaned: texts?.cleaned ?? 0, read: texts?.read ?? 0, unread: unread.get(a.id)?.n ?? 0,
      notes: notes.get(a.id)?.n ?? 0,
      events: events.get(a.id)?.n ?? 0,
      lastMessageAt: texts?.last ?? null,
      lastImportAt: imports.get(a.id)?.at ?? null,
    }
  })
}

/** Counts once for all of them. */
export function withAccounts<T extends { source: string }>(db: Db, rows: T[]) {
  const all = accountDetails(db)
  return rows.map((row) => ({ ...row, accounts: all.filter((a) => a.source === row.source) }))
}

const NUMBERS = ['people', 'messages', 'cleaned', 'read', 'unread', 'notes', 'events', 'lastMessageAt', 'lastImportAt'] as const
/** The numbers are only counted if somebody asks for them. */
function labelled(db: Db, a: Account) {
  let details: Row | undefined
  const number = (key: string) => () => (details ??= (accountDetails(db, a.source).find((x) => x.id === a.id) as Row | undefined) ?? {})[key]
  return { ...Object.fromEntries(NUMBERS.map((key) => [key, number(key)])), ...named(db, a) }
}
const named = (db: Db, a: Account) => ({
  ...a,
  label: a.name ?? a.handle ?? `Account ${accountsOf(db, a.source).findIndex((x) => x.id === a.id) + 1}`,
  needsHandle: a.handle === null && ACCOUNTS[a.source] !== undefined && !NAMES_ITSELF.includes(a.source),
})

export function accountResolvers(db: Db) {
  const several = db.prepare('SELECT count(*) > 1 AS yes FROM accounts WHERE source = ?')
  const hasSeveral = (source: string) => Boolean((several.get(source) as Row).yes)
  /** Whatever the owner typed was wrong, which is worth telling. */
  const change = <T>(run: () => T) => {
    try {
      return transaction(db, run)
    } catch (err) {
      throw new GraphQLError((err as Error).message)
    }
  }
  return {
    Query: { accounts: (_: unknown, { source }: Row) => accountsOf(db, source ?? undefined).map((a) => labelled(db, a)) },
    Source: { addAccount: (s: Row) => ACCOUNTS[s.source] ?? null },
    Person: {
      accounts: (p: Row) => {
        if (!hasSeveral(p.source)) return []
        const ids = new Set(db.prepare('SELECT account_id AS id FROM person_accounts WHERE person_id = ?').all(p.id).map((r) => r.id))
        return accountsOf(db, p.source).filter((a) => ids.has(a.id)).map((a) => labelled(db, a))
      },
    },
    Message: {
      account: (m: Row) => {
        if (m.accountId == null || !hasSeveral(m.channel)) return null
        const account = accountsOf(db, m.channel).find((a) => a.id === m.accountId)
        return account ? labelled(db, account) : null
      },
    },
    Mutation: {
      renameAccount: (_: unknown, { id, name }: Row) => change(() => labelled(db, renameAccount(db, id, name ?? null))),
      nameAccount: (_: unknown, { source, handle }: Row) => change(() => nameAccounts(db, source, handle).map((a) => labelled(db, a))),
    },
  }
}
