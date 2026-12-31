import { skip } from '../ingest/sources/types.ts'
import { isSensitive } from '../ingest/sensitive.ts'
import { cleanName, nameFrom, type Named } from './people.ts'
import { checkDates, emptyDeviceBatch, type DeviceBatch, type Groups, type ReadOptions } from './types.ts'

/** What each chat app's reader has to find out. The rules for what is kept are the same for all, and below. */
export type RawChat = {
  id: string
  group: boolean
  name?: string | null
  /** The phone number or email of the other person, in a direct chat. */
  handle?: string
  /** In a group: how many there are, you included, and the handles of those that are known. */
  memberCount?: number
  members?: string[]
}
export type RawMessage = {
  id: string
  chat: RawChat
  fromMe: boolean
  /** Who wrote it, in a group. */
  sender?: string
  body: string
  sentAt: Date
  /** For a reply: when the message that started the thread was sent. */
  threadAt?: Date
}

type Reader = { app: string; source: string; groups: Groups; names?: Map<string, Named>; skipped?: Record<string, number> }

/**
 * Decides who becomes a person: everyone you have a direct chat with, and from groups those who are also among
 * your contacts. A group of 500 is not 500 people you know, so what strangers write there stays out unless you
 * ask for it. Your own messages come along where somebody else's did, because they are half of the conversation.
 */
export function toBatch(reader: Reader, messages: Iterable<RawMessage>, options: ReadOptions): DeviceBatch {
  const { app, source, names } = reader
  const { book, since, without } = options
  const groups = options.groups ?? reader.groups
  const batch = emptyDeviceBatch()
  batch.skipped = { ...reader.skipped }
  const chats = new Map<string, RawChat & { messages: number }>()
  const kept: RawMessage[] = []
  for (const m of messages) {
    const chat = chats.get(m.chat.id) ?? { ...m.chat, messages: 0 }
    chats.set(m.chat.id, chat)
    chat.messages++
    if (without?.has(m.chat.id)) skip(batch, 'in a chat you left out')
    else if (m.chat.group && groups === 'none') skip(batch, 'in a group (see --groups)')
    else if (since && m.sentAt.toISOString() < since) skip(batch, 'older than --since')
    else if (isSensitive(m.body)) skip(batch, 'one-time code or bank message')
    else kept.push(m)
  }

  const direct = new Set([...chats.values()].filter((c) => !c.group && c.handle && !without?.has(c.id)).map((c) => c.handle!))
  const isContact = (handle: string) => book?.has(handle) || names?.get(handle)?.nameSource === 'whatsapp-contacts'
  const mayWrite = (chat: RawChat, handle: string) =>
    groups === 'all' || (typeof groups === 'number' && (chat.memberCount ?? Infinity) <= groups) || direct.has(handle) || isContact(handle)

  const added = new Set<string>()
  const add = (handle: string) => {
    if (added.has(handle)) return
    added.add(handle)
    const contact = book?.find(handle)
    const isEmail = handle.includes('@')
    const named = nameFrom(handle, contact && { name: contact.name, nameSource: 'contacts' }, names?.get(handle), options.names?.get(handle))
    const maybe = contact || named.nameSource === 'none' ? undefined : book?.maybe(named.name)
    if (maybe) batch.maybeSame.push({ id: handle, contact: maybe.id, name: named.name })
    batch.people.push({
      source, id: handle, ...named,
      company: contact?.company, role: contact?.role, email: isEmail ? handle : contact?.emails[0],
      phones: isEmail ? [] : [handle], emails: isEmail ? [handle] : [],
    })
  }
  const talkative = new Set(kept.filter((m) => m.chat.group && !m.fromMe && m.sender && mayWrite(m.chat, m.sender)).map((m) => m.chat.id))
  for (const m of kept.sort((a, b) => Number(a.chat.group) - Number(b.chat.group))) {
    const { group, handle, id: groupId } = m.chat
    const person = group ? (m.fromMe ? '' : m.sender) : handle
    if (person === undefined) skip(batch, 'nobody knows from whom')
    else if (group && m.fromMe && !talkative.has(groupId)) skip(batch, 'my message to a group nobody you know writes in')
    else if (group && !m.fromMe && !mayWrite(m.chat, person)) skip(batch, 'in a group, by somebody you have no chat with')
    else {
      if (person) add(person)
      batch.messages.push({ source, id: m.id, personId: person, ...(group && { groupId }), fromMe: m.fromMe, body: m.body, sentAt: m.sentAt.toISOString(), ...(m.threadAt && { threadAt: m.threadAt.toISOString() }), replace: true })
    }
  }
  // Also groups in which only strangers write: you can still find them and see who you know there.
  const inGroups = new Set(kept.filter((m) => m.chat.group).map((m) => m.chat.id))
  batch.groups = [...chats.values()].filter((c) => inGroups.has(c.id)).map((c) => ({
    source, id: c.id, name: cleanName(c.name) ?? 'Group without a name', members: c.memberCount, people: (c.members ?? []).filter((h) => added.has(h)),
  }))
  batch.chats = [...chats.values()].map((c) => ({
    id: c.id, group: c.group, messages: c.messages, ...(without?.has(c.id) && { out: true }), name: c.group ? c.name || 'Group' : (c.handle && (book?.find(c.handle)?.name ?? names?.get(c.handle)?.name)) || c.name || c.handle || c.id,
  }))
  checkDates(app, batch.messages)
  return batch
}
