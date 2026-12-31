import { transaction, type Db } from '../db.ts'
import { showChange, type ShownChange } from './changes.ts'
import type { Seen } from './cite.ts'

/** One step of an answer, in the order they happened. */
export type Part =
  | { type: 'text'; text: string }
  | {
      type: 'tool'
      /** The model's id for this call */
      id: string
      name: string
      summary: string
      failed?: boolean
      /**
       * What later questions need: how the search was worded and whom it found, not what it returned. Messages
       * and facts are read again when they are needed, so a chat never becomes a second copy of them.
       */
      args: object
      people: [id: number, name: string][]
    }
  | { type: 'change'; id: number }
/** As the page gets it. */
export type ShownStep = { type: 'tool'; id: string; summary: string; /** If it looked at only one */ source?: string; failed?: boolean; running?: boolean }
export type ShownPart =
  | { type: 'text'; text: string; /** Of the people linked in it, by id */ sources?: Record<string, string>; /** Web addresses that may be opened */ links?: string[] }
  | ShownStep
  | { type: 'change'; change: ShownChange }
export type Status = 'running' | 'done' | 'stopped' | 'failed'
export type ChatMessage = { id: number; role: 'user' | 'assistant'; parts: Part[]; status: Status; note: string | null; cost: number | null; createdAt: number }

const KEPT_PEOPLE = 30
export const keepPeople = (seen: Seen) => [...seen.people].slice(0, KEPT_PEOPLE)

export const textOf = (parts: Part[]) => parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n\n')
const titleOf = (text: string) => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line
}

export const listChats = (db: Db) => db.prepare('SELECT id, title, updated_at AS updatedAt FROM chats ORDER BY updated_at DESC, id DESC').all()
export const findChat = (db: Db, id: unknown) => db.prepare('SELECT id, title, updated_at AS updatedAt FROM chats WHERE id = ?').get(id as number) as { id: number; title: string } | undefined
export function renameChat(db: Db, id: unknown, title: string) {
  const name = titleOf(title)
  if (name) db.prepare('UPDATE chats SET title = ? WHERE id = ?').run(name, id as number)
  return findChat(db, id)
}
export const deleteChat = (db: Db, id: unknown) => db.prepare('DELETE FROM chats WHERE id = ?').run(id as number).changes > 0

export function readMessages(db: Db, chatId: number): ChatMessage[] {
  const rows = db
    .prepare(
      `SELECT m.id, role, parts, status, note, u.cost, m.created_at AS createdAt FROM chat_messages m LEFT JOIN chat_usage u ON u.id = usage_id
       WHERE chat_id = ? ORDER BY m.id`,
    )
    .all(chatId) as (Omit<ChatMessage, 'parts'> & { parts: string })[]
  return rows.map((m) => ({ ...m, parts: JSON.parse(m.parts) }))
}

export function showStep({ id, summary, args, failed }: { id: string; summary: string; args: object; failed?: boolean }): ShownStep {
  const { source } = args as { source?: unknown }
  return { type: 'tool', id, summary, ...(typeof source === 'string' && { source }), ...(failed && { failed }) }
}

function sourcesOf(db: Db, text: string) {
  const ids = [...text.matchAll(/\]\((?:person:|message:\d+-)(\d+)\)/g)].map((m) => m[1])
  return Object.fromEntries((db.prepare('SELECT id, source FROM people WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify(ids)) as { id: number; source: string }[]).map((p) => [p.id, p.source]))
}

const MAX_LINKS = 20
/**
 * Web addresses in an answer that are, letter for letter, in your messages, facts or notes. Only these can be
 * opened: a planted message could make the model write an address with private data in it.
 */
export function knownLinks(db: Db, text: string) {
  const urls = new Set([...text.matchAll(/https?:\/\/[^\s<>"\])]+/gi)].map((m) => m[0].replace(/[.,;:!?'*_]+$/, '')))
  const known = db.prepare(`SELECT EXISTS (SELECT 1 FROM messages WHERE instr(body, ?1) OR instr(clean_body, ?1)) OR EXISTS (SELECT 1 FROM facts WHERE instr(value, ?1))
    OR EXISTS (SELECT 1 FROM notes WHERE instr(body, ?1) OR instr(title, ?1)) AS yes`)
  return [...urls].slice(0, MAX_LINKS).filter((url) => (known.get(url) as { yes: number }).yes)
}

export const showParts = (db: Db, parts: Part[]): ShownPart[] =>
  parts.flatMap((p): ShownPart[] => {
    if (p.type === 'text') return [{ ...p, sources: sourcesOf(db, p.text), links: knownLinks(db, p.text) }]
    if (p.type === 'tool') return [showStep(p)]
    const change = showChange(db, p.id)
    return change ? [{ type: 'change', change }] : []
  })

/** What an answer costs has a row of its own, also one that belongs to no conversation, see mcp/ask.ts. */
export const addUsage = (db: Db, model: string) => Number(db.prepare('INSERT INTO chat_usage (model) VALUES (?)').run(model).lastInsertRowid)
export const saveUsage = (db: Db, id: number, { tokens, cost }: { tokens: number; cost: number }) => void db.prepare('UPDATE chat_usage SET tokens = ?, cost = ? WHERE id = ?').run(tokens, cost, id)

/**
 * Stores a question and an empty answer to it. With `replaceFrom`, that message and everything after it goes
 * first: that is how editing and trying again work.
 */
export function startAnswer(db: Db, question: { chatId: number | null; text: string; replaceFrom: number | null; model: string }) {
  const { text, replaceFrom, model } = question
  return transaction(db, () => {
    const now = Date.now()
    const chatId = question.chatId ?? Number(db.prepare('INSERT INTO chats (title, updated_at) VALUES (?, ?)').run(titleOf(text), now).lastInsertRowid)
    if (replaceFrom !== null) db.prepare('DELETE FROM chat_messages WHERE chat_id = ? AND id >= ?').run(chatId, replaceFrom)
    db.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').run(now, chatId)
    const add = db.prepare('INSERT INTO chat_messages (chat_id, role, parts, status, usage_id, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    const questionId = Number(add.run(chatId, 'user', JSON.stringify([{ type: 'text', text }]), 'done', null, now).lastInsertRowid)
    const usageId = addUsage(db, model)
    const answerId = Number(add.run(chatId, 'assistant', '[]', 'running', usageId, now).lastInsertRowid)
    return { chatId, questionId, answerId, usageId }
  })
}

export function saveAnswer(db: Db, ids: { answerId: number; usageId: number }, answer: { parts: Part[]; status: Status; note: string | null; tokens: number; cost: number }) {
  transaction(db, () => {
    saveUsage(db, ids.usageId, answer)
    // Does nothing if the conversation was deleted meanwhile.
    db.prepare('UPDATE chat_messages SET parts = ?, status = ?, note = ? WHERE id = ?').run(JSON.stringify(answer.parts), answer.status, answer.note, ids.answerId)
  })
}

/** Answers that were being written when the server stopped. */
export const closeUnfinished = (db: Db, before = Date.now()) =>
  db.prepare("UPDATE chat_messages SET status = 'stopped', note = 'The app was restarted before this was finished.' WHERE status = 'running' AND created_at <= ?").run(before)

/** Notes which part of the cost is in Langfuse, see server/usage.ts. */
export function markChatTraced(db: Db, usage: { jobId: number; tokens: number; cost: number }[]) {
  const update = db.prepare('UPDATE chat_usage SET traced_tokens = traced_tokens + ?, traced_cost = traced_cost + ? WHERE id = ?')
  transaction(db, () => usage.forEach((u) => update.run(u.tokens, u.cost, u.jobId)))
}
