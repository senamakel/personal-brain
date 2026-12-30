import { toBatch, type RawChat, type RawMessage } from '../device/chats.ts'
import type { AddressBook, Named } from '../device/people.ts'
import { cleanName, toEmail } from '../device/people.ts'
import type { DeviceBatch, Groups } from '../device/types.ts'
import { fromMrkdwn } from './mrkdwn.ts'
import { isWanted, type Conversation, type Workspace } from './read.ts'

export type BatchOptions = { groups: Groups; since?: string; without?: Set<string>; book?: AddressBook }

const dateOf = (ts: string) => new Date(Math.floor(Number(ts) * 1000))
const MAX_NAMES = 3
/** You can have two users in one workspace, so the workspace alone is not enough. */
const handleOf = (w: Workspace) => `${w.team}:${w.me}`

/** All workspaces together. Every id starts with that of its workspace, so nothing from two of them is ever mixed up. */
export function toSlackBatch(workspaces: Workspace[], options: BatchOptions): DeviceBatch {
  const { book } = options
  const names = new Map<string, Named>()
  const emails = new Map<string, string>()
  const titles = new Map<string, string>()
  for (const w of workspaces)
    for (const u of w.users.values()) {
      const id = `${w.team}:${u.id}`
      const email = toEmail(u.email ?? '')
      if (u.name) names.set(id, { name: u.name, nameSource: 'profile' })
      if (email) emails.set(id, email)
      if (cleanName(u.title)) titles.set(id, cleanName(u.title)!)
    }
  // Your contacts are looked up by email only. Slack's phone numbers are not even read.
  const byEmail: AddressBook | undefined = book && {
    ...book, has: (id) => emails.has(id) && book.has(emails.get(id)!), find: (id) => (emails.has(id) ? book.find(emails.get(id)!) : undefined),
  }
  const skipped: Record<string, number> = {}
  const messages = workspaces.flatMap((w) => [...rawMessages(w, (id) => byEmail?.find(id)?.name ?? names.get(id)?.name, skipped)])
  const several = workspaces.length > 1
  const accountOf = (id: string) => handleOf(workspaces.find((w) => id.startsWith(`${w.team}:`))!)
  const batch = toBatch({ app: 'Slack', source: 'slack', groups: options.groups, names, skipped }, messages, { home: '', ...options, book: byEmail })
  for (const p of batch.people) {
    const email = emails.get(p.id)
    Object.assign(p, { phones: [], emails: email ? [email] : [], email, role: titles.get(p.id) ?? p.role })
  }
  batch.accounts = workspaces.map((w) => ({ source: 'slack', handle: handleOf(w), name: w.name }))
  if (several) for (const row of [...batch.people, ...batch.messages, ...(batch.groups ?? [])]) row.account = accountOf(row.id)
  // Without a line for them, the next list would bring them back.
  for (const id of options.without ?? []) if (!batch.chats.some((c) => c.id === id)) batch.chats.push({ id, name: names.get(id)?.name ?? 'Left out', group: !names.has(id), messages: 0 })
  return batch
}

function* rawMessages(w: Workspace, nameOf: (id: string) => string | undefined, skipped: Record<string, number>): Generator<RawMessage> {
  const channels = new Map(w.conversations.map((c) => [c.id, c.name]))
  const find = { user: (id: string) => (id === w.me ? 'me' : cleanName(nameOf(`${w.team}:${id}`))), channel: (id: string) => channels.get(id) }
  const groupName = (c: Conversation) => {
    if (c.kind === 'channel') return `#${c.name ?? 'channel'} (${w.name})`
    const others = (c.members ?? []).filter((m) => m !== w.me).map((m) => find.user(m) ?? 'someone')
    const more = others.length - MAX_NAMES
    return `${others.slice(0, MAX_NAMES).join(', ') || 'Group chat'}${more > 0 ? ` and ${more} more` : ''} (${w.name})`
  }
  for (const c of w.conversations) {
    if (!c.wanted) continue
    const chat: RawChat = c.kind === 'im'
      ? { id: `${w.team}:${c.user}`, group: false, handle: `${w.team}:${c.user}` }
      : { id: `${w.team}:${c.id}`, group: true, name: groupName(c), memberCount: c.memberCount, members: c.members?.map((m) => `${w.team}:${m}`) }
    for (const m of c.messages) {
      const out = m.out ?? (w.users.get(m.user!)?.bot ? 'from a bot or app' : undefined)
      if (out || m.text === undefined) skipped[out ?? 'no text (files, calls)'] = (skipped[out ?? 'no text (files, calls)'] ?? 0) + 1
      else
        yield {
          id: `${w.team}:${c.id}:${m.ts}`, chat, fromMe: m.user === w.me, sender: `${w.team}:${m.user}`, body: fromMrkdwn(m.text, find), sentAt: dateOf(m.ts),
          ...(m.thread && { threadAt: dateOf(m.thread) }),
        }
    }
  }
}

/** What another choice for --groups would bring, from the counts that were kept. Replies in channels that were not read are only known by number. */
export function estimate(workspaces: Workspace[], groups: Groups, options: BatchOptions) {
  const chars = new Map<string, number>()
  let replies = 0
  const pretend = workspaces.map((w) => ({
    ...w,
    conversations: w.conversations.filter((c) => isWanted(c, groups)).map((c) => {
      if (!c.wanted) replies += c.messages.reduce((sum, m) => sum + (m.replies ?? 0), 0) - c.messages.filter((m) => m.thread).length
      return { ...c, wanted: true, messages: c.messages.map((m) => (m.out ? m : (chars.set(`${w.team}:${c.id}:${m.ts}`, m.text?.length ?? m.chars ?? 0), { ...m, text: 'x' }))) }
    }),
  }))
  const { people, messages } = toSlackBatch(pretend, { ...options, groups })
  return { people: people.length, messages: messages.length, replies: Math.max(0, replies), tokens: Math.ceil(messages.reduce((sum, m) => sum + (chars.get(m.id) ?? 0) + 25, 0) / 4) }
}
