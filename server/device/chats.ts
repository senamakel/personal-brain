import { skip } from '../ingest/sources/types.ts'
import { isSensitive } from '../ingest/sensitive.ts'
import { nameFrom } from './people.ts'
import { checkDates, emptyDeviceBatch, type DeviceBatch, type ReadOptions } from './types.ts'

/** What each chat app's reader has to find out. The rules for what is kept are the same for all, and below. */
export type RawChat = {
  id: string
  group: boolean
  name?: string | null
  /** The phone number or email of the other person, in a direct chat. */
  handle?: string
}
export type RawMessage = {
  id: string
  chat: RawChat
  fromMe: boolean
  /** Who wrote it, in a group. */
  sender?: { handle?: string; name?: string | null }
  body: string
  sentAt: Date
}

/**
 * Decides who becomes a person: everyone you have a direct chat with. A group of 500 is not 500 people you
 * know, so from groups come only messages by people you have a direct chat with or in your contacts, and only
 * if you ask for groups at all.
 */
export function toBatch(app: string, source: string, messages: Iterable<RawMessage>, options: ReadOptions, skipped: Record<string, number> = {}): DeviceBatch {
  const { book, since, groups, without } = options
  const batch = emptyDeviceBatch()
  batch.skipped = { ...skipped }
  const chats = new Map<string, RawChat & { messages: number }>()
  const kept: RawMessage[] = []
  for (const m of messages) {
    const chat = chats.get(m.chat.id) ?? { ...m.chat, messages: 0 }
    chats.set(m.chat.id, chat)
    chat.messages++
    if (without?.has(m.chat.id)) skip(batch, 'in a chat you left out')
    else if (m.chat.group && !groups) skip(batch, 'in a group (see --groups)')
    else if (since && m.sentAt.toISOString() < since) skip(batch, 'older than --since')
    else if (isSensitive(m.body)) skip(batch, 'one-time code or bank message')
    else kept.push(m)
  }

  const direct = new Set([...chats.values()].filter((c) => !c.group && c.handle && !without?.has(c.id)).map((c) => c.handle!))
  const add = (handle: string, name?: string | null) => {
    const contact = book?.find(handle)
    const isEmail = handle.includes('@')
    const person = {
      source, id: handle, name: nameFrom(handle, contact?.name, name),
      company: contact?.company, role: contact?.role, email: isEmail ? handle : contact?.emails[0],
      phones: isEmail ? [] : [handle], emails: isEmail ? [handle] : [],
    }
    const maybe = contact ? undefined : book?.maybe(person.name)
    if (maybe) batch.maybeSame.push({ id: handle, contact: maybe.id, name: person.name })
    batch.people.push(person)
  }
  const added = new Set<string>()
  // Direct chats first: that is where somebody's own name is.
  for (const m of kept.sort((a, b) => Number(a.chat.group) - Number(b.chat.group))) {
    const { group, handle } = m.chat
    const person = group ? m.sender?.handle : handle
    if (group && m.fromMe) skip(batch, 'my message to a group')
    else if (!person) skip(batch, 'nobody knows from whom')
    else if (group && !direct.has(person) && !book?.has(person)) skip(batch, 'in a group, by somebody you have no chat with')
    else {
      if (!added.has(person)) add(person, group ? m.sender?.name : m.chat.name)
      added.add(person)
      batch.messages.push({ source, id: m.id, personId: person, fromMe: m.fromMe, body: m.body, sentAt: m.sentAt.toISOString(), replace: true })
    }
  }
  batch.chats = [...chats.values()].map((c) => ({ id: c.id, group: c.group, messages: c.messages, name: c.group ? c.name || 'Group' : (c.handle && book?.find(c.handle)?.name) || c.name || c.handle || c.id }))
  checkDates(app, batch.messages)
  return batch
}
