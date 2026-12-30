import { parsePhoneNumberFromString } from 'libphonenumber-js/min'
import { GraphQLError } from 'graphql'
import { clamp, toOffset } from './dashboard.ts'
import type { Db } from './db.ts'
import { parseProps, tagsOf } from './props.ts'

/** For a query on messages: not from a group you tagged #private. Every query that can end up at a model needs it. */
export const openGroup = (groupId: string) =>
  `(${groupId} IS NULL OR ${groupId} NOT IN (SELECT g.id FROM groups g, json_each(g.props, '$.tags') t WHERE t.value = 'private' OR t.value GLOB 'private[^a-z0-9_-]*'))`

export const groupTypes = /* GraphQL */ `
  "A group chat. What is written in one is not addressed to you, and is not contact with whoever wrote it."
  type Group {
    id: ID!
    name: String!
    source: String!
    "Everyone in it, you included. Null if unknown."
    memberCount: Int
    "The members who are in your people. Strangers in big groups are not."
    members: [Person!]!
    messageCount: Int!
    lastMessageAt: String
    "Newest first. Only yours and those of people you know, unless you imported more."
    messages(limit: Int = 50): [Message!]!
    tags: [String!]!
    props: Props!
  }
  type GroupPage {
    "On all pages together"
    total: Int!
    groups: [Group!]!
  }
  extend type Message {
    "Set if it was written in a group. The person is then whoever wrote it."
    group: Group
  }
  extend type Person {
    "The name, or the phone number of somebody without one. For your eyes only: use name for anything a model reads."
    displayName: String!
    "user, contacts, whatsapp-contacts, business, profile, card, none, or null if the source doesn't say"
    nameSource: String
    "Groups you share"
    groups: [Group!]!
    "What they wrote in groups, newest first. Not part of messages."
    groupMessages(limit: Int = 20): [Message!]!
    groupMessageCount: Int!
  }
  extend type Query {
    "Latest message first"
    groups(search: String, scope: String, offset: Int = 0, limit: Int = 50): GroupPage!
    group(id: ID!): Group
  }
  extend type Mutation {
    "Gives somebody a name. No import changes it any more."
    renamePerson(id: ID!, name: String!): Person!
  }
`

type Row = Record<string, any>

/** Nobody knows their name, so the dashboard shows the number they write from. */
export function displayName(p: Row) {
  if (p.name_source !== 'none' || !/^\+\d+$/.test(p.external_id ?? '')) return p.name
  return parsePhoneNumberFromString(p.external_id)?.formatInternational() ?? p.external_id
}

export function groupResolvers(db: Db, MESSAGES: string) {
  const all = (sql: string, ...args: any[]) => db.prepare(sql).all(...args) as Row[]
  const get = (sql: string, ...args: any[]) => db.prepare(sql).get(...args) as Row | undefined
  const GROUPS = `SELECT g.*, (SELECT count(*) FROM messages WHERE group_id = g.id) AS messageCount,
    (SELECT max(sent_at) FROM messages WHERE group_id = g.id) AS lastMessageAt FROM groups g`
  const byId = (id: unknown) => get(`${GROUPS} WHERE g.id = ?`, id)
  return {
    Query: {
      groups: (_: unknown, { search, scope, offset, limit }: Row) => {
        const where = 'WHERE (?1 IS NULL OR instr(lower(g.name), lower(?1)) > 0) AND (?2 IS NULL OR g.source = ?2)'
        const filter = [search || null, scope ?? null]
        return {
          total: get(`SELECT count(*) AS n FROM groups g ${where}`, ...filter)!.n,
          groups: all(`${GROUPS} ${where} ORDER BY lastMessageAt DESC, g.name, g.id LIMIT ?3 OFFSET ?4`, ...filter, clamp(limit), toOffset(offset)),
        }
      },
      group: (_: unknown, { id }: Row) => byId(id),
    },
    Group: {
      props: (g: Row) => parseProps(g.props),
      tags: (g: Row) => tagsOf(parseProps(g.props)),
      memberCount: (g: Row) => g.members,
      members: (g: Row) => all('SELECT p.* FROM people p JOIN group_members ON person_id = p.id WHERE group_id = ? ORDER BY p.name COLLATE NOCASE, p.id', g.id),
      messages: (g: Row, { limit }: Row) => all(`${MESSAGES} WHERE m.group_id = ? ORDER BY m.sent_at DESC, m.id DESC LIMIT ?`, g.id, clamp(limit)),
    },
    Message: { group: (m: Row) => (m.groupId == null ? null : byId(m.groupId)) },
    Person: {
      displayName,
      nameSource: (p: Row) => p.name_source,
      groups: (p: Row) => all(`${GROUPS} JOIN group_members gm ON gm.group_id = g.id WHERE gm.person_id = ? ORDER BY lastMessageAt DESC, g.id`, p.id),
      groupMessages: (p: Row, { limit }: Row) => all(`${MESSAGES} WHERE m.person_id = ? AND m.group_id IS NOT NULL ORDER BY m.sent_at DESC, m.id DESC LIMIT ?`, p.id, clamp(limit)),
      groupMessageCount: (p: Row) => get('SELECT count(*) AS n FROM messages WHERE person_id = ? AND group_id IS NOT NULL', p.id)!.n,
    },
    /** Resolved in schema.ts, where people's documents are rebuilt. */
    rename: (id: string, name: string) => {
      if (!name.trim()) throw new GraphQLError('A name can\'t be empty')
      const person = get("UPDATE people SET name = ?, name_source = 'user' WHERE id = ? AND NOT (source = 'manual' AND external_id IS 'me') RETURNING *", name.trim(), id)
      if (!person) throw new GraphQLError(`No person with id ${id}`)
      return person
    },
  }
}
