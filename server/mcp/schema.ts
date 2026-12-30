import { GraphQLError } from 'graphql'
import type { Db } from '../db.ts'
import { thisSide } from '../db-lock.ts'
import { createKey, listKeys, revokeKey } from './keys.ts'
import { readStatus } from './status.ts'
import { isOn, setOn } from './switch.ts'

/** Only for the dashboard: buildSchema leaves this out unless it is told that it is for the dashboard, so /graphql/ai doesn't know it. */
export const mcpTypes = /* GraphQL */ `
  "The server through which an assistant such as Claude can read the brain, see docs/mcp.md"
  type Mcp {
    "Whether it answers at all. Off until the user turns it on."
    on: Boolean!
    "Null if it isn't running"
    server: McpServer
    "Whether the dashboard runs in Docker, where the commands are different"
    docker: Boolean!
    "Newest first"
    keys: [McpKey!]!
  }
  "What it was started with. It can't see what is in front of it, such as Tailscale."
  type McpServer {
    "The address of this computer it is open on: 127.0.0.1 is this computer only, 0.0.0.0 every network"
    bind: String!
    port: Int!
    "Other names it answers to, from MCP_HOSTS"
    hosts: [String!]!
  }
  type McpKey {
    id: ID!
    name: String!
    "Whether it may use the tool that spends money"
    mayAsk: Boolean!
    createdAt: String!
    lastUsedAt: String
    calls: Int!
  }
  type NewMcpKey {
    id: ID!
    "The key itself. It is stored nowhere, so this is the only time it can be read."
    secret: String!
  }
  extend type Query {
    mcp: Mcp!
  }
  extend type Mutation {
    "Only the user decides this, in the dashboard. Off stops everything at once, also calls under way, and keeps the keys."
    setMcpOn(on: Boolean!): Boolean!
    "Only the user may make a key, in the dashboard: whoever has it can read everything that models may see"
    createMcpKey(name: String!, mayAsk: Boolean!): NewMcpKey!
    "Takes effect at once, also on calls under way"
    revokeMcpKey(id: ID!): Boolean!
  }
`

export const mcpResolvers = (db: Db) => ({
  Query: { mcp: () => ({ on: isOn(db), server: readStatus(db), docker: thisSide() === 'docker', keys: listKeys(db) }) },
  Mutation: {
    setMcpOn: (_: unknown, { on }: { on: boolean }) => setOn(db, on),
    createMcpKey: (_: unknown, { name, mayAsk }: { name: string; mayAsk: boolean }) => {
      try {
        return createKey(db, name, mayAsk)
      } catch (err) {
        throw new GraphQLError((err as Error).message)
      }
    },
    revokeMcpKey: (_: unknown, { id }: { id: string }) => revokeKey(db, id),
  },
})
