import { llmConfig } from '../llm-config.ts'
import type { Db } from '../db.ts'
import { decide } from './changes.ts'
import { deleteChat, findChat, listChats, readMessages, renameChat, showParts, type ChatMessage } from './store.ts'

/** Everything about conversations but the answers themselves, which are streamed: see chat/http.ts. */
export const chatTypes = /* GraphQL */ `
  type Chat {
    id: ID!
    title: String!
    "In milliseconds since 1970"
    updatedAt: Float!
    messages: [ChatMessage!]!
  }
  type ChatMessage {
    id: ID!
    "user or assistant"
    role: String!
    "Texts, lookups and suggested changes, in order. See ShownPart in server/chat/store.ts."
    parts: [Props!]!
    "running, done, stopped or failed"
    status: String!
    "What went wrong, or which limit was reached"
    note: String
    "In dollars, null for your own messages"
    cost: Float
  }
  type ChatModel {
    "False without an API key"
    ready: Boolean!
    name: String
  }
  extend type Query {
    "Latest first"
    chats: [Chat!]!
    chat(id: ID!): Chat
    chatModel: ChatModel!
  }
  extend type Mutation {
    renameChat(id: ID!, title: String!): Chat
    deleteChat(id: ID!): Boolean!
    "The user's answer to a change the chat suggested. Only they may give it, in the dashboard. Returns the change."
    decideChange(id: ID!, confirm: Boolean!): Props
  }
`

export function chatResolvers(db: Db, env = process.env) {
  return {
    Query: {
      chats: () => listChats(db),
      chat: (_: unknown, { id }: { id: string }) => findChat(db, id),
      chatModel: () => {
        const config = llmConfig(env, 'CHAT')
        return { ready: Boolean(config), name: config?.model }
      },
    },
    Chat: { messages: (c: { id: number }) => readMessages(db, c.id) },
    ChatMessage: { parts: (m: ChatMessage) => showParts(db, m.parts) },
    Mutation: {
      renameChat: (_: unknown, { id, title }: { id: string; title: string }) => renameChat(db, id, title),
      deleteChat: (_: unknown, { id }: { id: string }) => deleteChat(db, id),
      decideChange: (_: unknown, { id, confirm }: { id: string; confirm: boolean }) => decide(db, Number(id), confirm),
    },
  }
}
