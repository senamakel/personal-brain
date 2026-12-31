import { join } from 'node:path'
import { toBatch, type RawChat, type RawMessage } from '../chats.ts'
import { toHandle } from '../people.ts'
import { columnsOf, DeviceError, openCopy, requireColumns, type Copy } from '../snapshot.ts'
import { fromApple, type DeviceSource, type ReadOptions } from '../types.ts'

const FILE = 'Library/Messages/chat.db'
const TABLES = {
  message: ['ROWID', 'guid', 'text', 'attributedBody', 'handle_id', 'date', 'is_from_me', 'item_type', 'associated_message_type', 'is_spam'],
  handle: ['ROWID', 'id'],
  chat: ['ROWID', 'guid', 'style', 'chat_identifier', 'display_name', 'is_filtered'],
  chat_message_join: ['chat_id', 'message_id'],
}
const GROUP = 43
/** Dates are in nanoseconds, too big for a JavaScript number, so SQLite turns them into seconds. */
const SECONDS = (column: string) => `${column} / 1e9`

/**
 * Most messages have their text only in attributedBody, an NSAttributedString in Apple's old "typedstream" format.
 * The text is the first NSString in it: its class, a few fixed bytes that end in "+", the length and then UTF-8.
 */
export function textOf(blob: Uint8Array | null): string | undefined {
  if (!blob) return undefined
  const bytes = Buffer.from(blob.buffer, blob.byteOffset, blob.byteLength)
  const name = bytes.indexOf('NSString')
  const plus = name < 0 ? -1 : bytes.indexOf('+', name + 8)
  if (plus < 0 || plus > name + 20 || plus + 5 > bytes.length) return undefined
  let at = plus + 1
  let length = bytes[at++]
  if (length === 0x81) (length = bytes.readUInt16LE(at)), (at += 2)
  else if (length === 0x82) (length = bytes.readUInt32LE(at)), (at += 4)
  else if (length > 0x82) return undefined
  return at + length <= bytes.length ? bytes.toString('utf8', at, at + length) : undefined
}

function* messages(db: Copy['db'], options: ReadOptions, skipped: Record<string, number>): Generator<RawMessage> {
  const count = (reason: string) => (skipped[reason] = (skipped[reason] ?? 0) + 1)
  // Deleted messages are in no chat any more, so joining leaves them out.
  const rows = db
    .prepare(
      `SELECT m.guid, m.text, m.attributedBody AS rich, ${SECONDS('m.date')} AS at, m.is_from_me AS fromMe, m.item_type AS item, m.associated_message_type AS reaction, m.is_spam AS spam, h.id AS sender,
         c.guid AS chat, c.style, c.chat_identifier AS identifier, c.display_name AS name, c.is_filtered AS filtered
       FROM message m JOIN chat_message_join j ON j.message_id = m.ROWID JOIN chat c ON c.ROWID = j.chat_id LEFT JOIN handle h ON h.ROWID = m.handle_id ORDER BY m.ROWID, c.ROWID`,
    )
    .all() as { guid: string; text: string | null; rich: Uint8Array | null; at: number; fromMe: number; item: number; reaction: number; spam: number; sender: string | null; chat: string; style: number; identifier: string; name: string | null; filtered: number }[]
  /** Chats with the same person over iMessage and SMS are one. */
  const key = (r: { style: number; chat: string; identifier: string }) => (r.style === GROUP ? r.chat : toHandle(r.identifier, options.country) ?? r.identifier)
  const answered = new Set(rows.filter((r) => r.fromMe && r.style !== GROUP).map(key))
  const chats = new Map<string, RawChat>()
  // Who is in a group. You are not on the list.
  const members = new Map<string, Set<string>>()
  if (['chat_id', 'handle_id'].every((c) => columnsOf(db, 'chat_handle_join').includes(c)))
    for (const m of db.prepare(`SELECT c.guid AS chat, h.id AS handle FROM chat_handle_join j JOIN chat c ON c.ROWID = j.chat_id JOIN handle h ON h.ROWID = j.handle_id WHERE c.style = ${GROUP}`).all() as { chat: string; handle: string }[])
      members.set(m.chat, (members.get(m.chat) ?? new Set()).add(toHandle(m.handle, options.country) ?? m.handle))
  const seen = new Set<string>()
  let unreadable = 0
  let read = 0
  for (const r of rows) {
    const group = r.style === GROUP
    const id = key(r)
    const handle = group ? undefined : toHandle(r.identifier, options.country)
    if (seen.has(r.guid)) continue
    seen.add(r.guid)
    if (r.item !== 0 || r.reaction !== 0) count('no text (reactions, calls, changes to a group)')
    else if (r.spam) count('spam')
    // Banks, shops and codes write from a name or a short number.
    else if (!group && !handle) count('from a company or short number')
    else if (!group && r.filtered && !answered.has(id) && !options.book?.has(handle!)) count('from an unknown number you never answered')
    else {
      const text = r.text ?? textOf(r.rich)
      if (text === undefined && r.rich) unreadable++
      else read++
      const body = text?.replaceAll('\ufffc', '').trim()
      if (!body) {
        count(text === undefined && r.rich ? 'text that could not be read' : 'no text (media, calls)')
        continue
      }
      if (!chats.has(id)) chats.set(id, { id, group, handle, name: r.name || null, ...(group && members.has(id) && { memberCount: members.get(id)!.size + 1, members: [...members.get(id)!] }) })
      yield { id: r.guid, chat: chats.get(id)!, fromMe: r.fromMe === 1, sender: r.sender ? toHandle(r.sender, options.country) : undefined, body, sentAt: fromApple(r.at) }
    }
  }
  if (unreadable > (read + unreadable) / 20) throw new DeviceError(`The text of ${unreadable} of ${read + unreadable} messages could not be read. Messages probably stores it in a new way that this version doesn't know yet, so nothing was read.`)
}

export const imessage: DeviceSource = {
  name: 'imessage',
  label: 'Messages (iMessage and SMS)',
  paths: [FILE],
  survey(options) {
    const { db, close } = openCopy(join(options.home, FILE), options)
    try {
      requireColumns(db, 'Messages', TABLES)
      const { chats, groups } = db.prepare(`SELECT count(DISTINCT chat_identifier) FILTER (WHERE style <> ${GROUP}) AS chats, sum(style = ${GROUP}) AS groups FROM chat`).get() as { chats: number; groups: number }
      const { n, first, last } = db.prepare(`SELECT count(*) AS n, min(${SECONDS('date')}) AS first, max(${SECONDS('date')}) AS last FROM message`).get() as { n: number; first: number; last: number }
      return { people: chats, messages: n, items: `${groups ?? 0} groups, most senders are companies`, ...(n && { first: fromApple(first).toISOString(), last: fromApple(last).toISOString() }) }
    } finally {
      close()
    }
  },
  read(options) {
    const { db, close } = openCopy(join(options.home, FILE), options)
    try {
      requireColumns(db, 'Messages', TABLES)
      const skipped = {}
      const found = [...messages(db, options, skipped)]
      return toBatch({ app: 'Messages', source: 'imessage', groups: 'none', skipped }, found, options)
    } finally {
      close()
    }
  },
}
