import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { NameSource } from '../../ingest/sources/types.ts'
import { toBatch, type RawChat, type RawMessage } from '../chats.ts'
import { cleanName, toPhone, type Named } from '../people.ts'
import { columnsOf, openCopy, requireColumns, type Copy } from '../snapshot.ts'
import { fromApple, type DeviceSource, type ReadOptions } from '../types.ts'

const FOLDER = 'Library/Group Containers/group.net.whatsapp.WhatsApp.shared'
const TABLES = {
  ZWACHATSESSION: ['Z_PK', 'ZCONTACTJID', 'ZPARTNERNAME', 'ZSESSIONTYPE', 'ZHIDDEN'],
  ZWAMESSAGE: ['Z_PK', 'ZCHATSESSION', 'ZGROUPMEMBER', 'ZISFROMME', 'ZMESSAGETYPE', 'ZMESSAGEDATE', 'ZTEXT', 'ZSTANZAID', 'ZMEDIAITEM', 'ZTOJID'],
  ZWAGROUPMEMBER: ['Z_PK', 'ZCHATSESSION', 'ZMEMBERJID', 'ZISACTIVE'],
  ZWAMEDIAITEM: ['Z_PK', 'ZTITLE', 'ZVCARDSTRING'],
  ZWAPROFILEPUSHNAME: ['ZJID', 'ZPUSHNAME'],
}
const DIRECT = 0
const GROUPS = [1, 4] // 4 is a group inside a community
/** Plain text and text with a link. Pictures, videos and GIFs can have a caption, which is kept elsewhere. */
const TEXT = [0, 7]
const CAPTION = [1, 2, 11]

type Row = Record<string, string | null>

/** Rows of another of WhatsApp's databases. They only make names better, so one that is missing or changed is no reason to stop. */
function rowsOf(options: ReadOptions, file: string, table: string, columns: string[]): Row[] {
  const path = join(options.home, FOLDER, file)
  if (!existsSync(path)) return []
  const { db, close } = openCopy(path, options)
  try {
    const there = columnsOf(db, table)
    if (columns.some((c) => !there.includes(c))) return []
    return db.prepare(`SELECT ${columns.join(', ')} FROM ${table}`).all() as Row[]
  } finally {
    close()
  }
}

const contactsOf = (options: ReadOptions) => rowsOf(options, 'ContactsV2.sqlite', 'ZWAADDRESSBOOKCONTACT', ['ZLID', 'ZWHATSAPPID', 'ZFULLNAME'])

/** Newer chats use a "@lid", an id that hides the phone number. WhatsApp keeps the numbers it knows next to it. */
function readIds(options: ReadOptions, contacts: Row[]) {
  const phones = new Map<string, string>()
  const add = (lid: string | null, phone: string | null) => {
    const number = toPhone(`+${(phone ?? '').replace(/@.*$/, '').replace(/\D/g, '')}`)
    if (lid && number) phones.set(lid.replace(/@.*$/, ''), number)
  }
  for (const r of contacts) add(r.ZLID, r.ZWHATSAPPID)
  for (const r of rowsOf(options, 'LID.sqlite', 'ZWAZACCOUNT', ['ZIDENTIFIER', 'ZPHONENUMBER'])) add(r.ZIDENTIFIER, r.ZPHONENUMBER)
  /** "491701234567@s.whatsapp.net" -> "+491701234567" */
  const toHandle = (jid: string | null) => {
    const [user, server] = (jid ?? '').replace(/:\d+(?=@)/, '').split('@')
    return server === 's.whatsapp.net' ? toPhone(`+${user}`) : server === 'lid' ? phones.get(user) ?? `lid:${user}` : undefined
  }
  const lidsOf = new Map<string, string[]>()
  for (const [lid, phone] of phones) lidsOf.set(phone, [...(lidsOf.get(phone) ?? []), `lid:${lid}`])
  /** A chat you left out can get another id once WhatsApp knows the number, or lose it again. */
  const sameChats = (chats: Iterable<string>) => new Set([...chats].flatMap((id) => {
    const number = id.startsWith('lid:') ? phones.get(id.slice(4)) : id
    return [id, ...(number ? [number, ...(lidsOf.get(number) ?? [])] : [])]
  }))
  return { toHandle, lidsOf, sameChats, /** Digits alone can be an id or a phone number, and some ids look like one. */
    handlesOf: (digits: string) => [phones.get(digits), `lid:${digits}`, toPhone(`+${digits}`)].filter((h) => h !== undefined) }
}
type Ids = ReturnType<typeof readIds>

/** Contacts that were sent in a chat, with the number WhatsApp put into them. */
function* cards(text: string) {
  for (const card of text.split('END:VCARD')) {
    const name = /\nFN[^:\n]*:(.+)/.exec(card)?.[1]
    if (name) for (const [, number] of card.matchAll(/waid=(\d+)/g)) yield { name: name.replace(/\\(.)/g, '$1'), number: toPhone(`+${number}`) }
  }
}

/**
 * What WhatsApp knows somebody's name to be, the most reliable first: your phone's contacts, the name of a
 * business, what they call themselves, and last what a contact card says that somebody sent. Not used, because
 * they are no names: the "first name" of group members and the "push name" of single messages.
 */
function readNames(db: Copy['db'], options: ReadOptions, contacts: Row[], { toHandle }: Ids) {
  const names = new Map<string, Named>()
  const add = (nameSource: NameSource, handle: string | undefined, raw: string | null) => {
    const name = cleanName(raw)
    if (handle && name && !names.has(handle)) names.set(handle, { name, nameSource })
  }
  for (const r of contacts) for (const jid of [r.ZWHATSAPPID, r.ZLID]) add('whatsapp-contacts', toHandle(jid), r.ZFULLNAME)
  for (const r of rowsOf(options, 'Biz/Biz.sqlite', 'ZWABIZVERIFIEDNAMEDATA', ['ZJID', 'ZPHONENUMBERJID', 'ZNAME']))
    for (const jid of [r.ZPHONENUMBERJID, r.ZJID]) add('business', toHandle(jid), r.ZNAME)
  for (const r of db.prepare('SELECT ZJID AS jid, ZPUSHNAME AS name FROM ZWAPROFILEPUSHNAME').all() as Row[]) add('profile', toHandle(r.jid), r.name)
  for (const r of db.prepare(`SELECT ZCONTACTJID AS jid, ZPARTNERNAME AS name FROM ZWACHATSESSION WHERE ZSESSIONTYPE = ${DIRECT} AND NOT ZHIDDEN`).all() as Row[]) add('profile', toHandle(r.jid), r.name)
  for (const r of db.prepare("SELECT ZVCARDSTRING AS card FROM ZWAMEDIAITEM WHERE ZVCARDSTRING LIKE '%BEGIN:VCARD%'").all() as Row[])
    for (const { name, number } of cards(r.card!)) add('card', number, name)
  return names
}

/** The number of this account: received messages are addressed to it. Undefined if they only have the id WhatsApp uses instead. */
function ownNumber(db: Copy['db'], { toHandle }: Ids) {
  const counts = new Map<string, number>()
  for (const r of db.prepare('SELECT ZTOJID AS jid, count(*) AS n FROM ZWAMESSAGE WHERE ZISFROMME = 0 AND ZTOJID IS NOT NULL GROUP BY 1').all() as { jid: string; n: number }[]) {
    const handle = toHandle(r.jid)
    if (handle?.startsWith('+')) counts.set(handle, (counts.get(handle) ?? 0) + r.n)
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0]
}

function* messages(db: Copy['db'], { toHandle, handlesOf }: Ids, nameOf: (handle: string) => string | undefined, skipped: Record<string, number>): Generator<RawMessage> {
  const count = (reason: string) => (skipped[reason] = (skipped[reason] ?? 0) + 1)
  // Received messages are addressed to you, which is where your own id is.
  const me = new Set((db.prepare('SELECT DISTINCT ZTOJID AS jid FROM ZWAMESSAGE WHERE ZISFROMME = 0 AND ZTOJID IS NOT NULL').all() as Row[]).map((r) => toHandle(r.jid)))
  /** In the text, a mention is "@" and an id or a phone number. */
  const nameMentions = (text: string) =>
    text.replace(/@(\d{6,18})(?!\d)/g, (_, digits) => {
      const handles = handlesOf(digits)
      return handles.some((h) => me.has(h)) ? '@me' : `@${handles.map(nameOf).find(Boolean) ?? 'someone'}`
    })

  const members = new Map<number, string[]>()
  for (const m of db.prepare('SELECT ZCHATSESSION AS chat, ZMEMBERJID AS jid FROM ZWAGROUPMEMBER WHERE ZISACTIVE = 1').all() as { chat: number; jid: string }[])
    members.set(m.chat, [...(members.get(m.chat) ?? []), toHandle(m.jid) ?? 'unknown'])
  const chats = new Map<number, RawChat>()
  for (const c of db.prepare('SELECT Z_PK AS pk, ZCONTACTJID AS jid, ZPARTNERNAME AS name, ZSESSIONTYPE AS type, ZHIDDEN AS hidden FROM ZWACHATSESSION').all() as { pk: number; jid: string; name: string; type: number; hidden: number }[]) {
    const group = GROUPS.includes(c.type)
    const handle = group ? undefined : toHandle(c.jid)
    // Hidden ones are locked with a secret code or not shown in the app at all.
    if (c.hidden || !(group || (c.type === DIRECT && handle && handle !== '+0'))) continue
    // One you left has no members any more.
    const inIt = members.get(c.pk)
    chats.set(c.pk, { id: group ? c.jid : handle!, group, handle, name: c.name, ...(group && inIt && { memberCount: inIt.length, members: inIt }) })
  }
  const rows = db
    .prepare(
      `SELECT m.ZCHATSESSION AS chat, m.ZSTANZAID AS stanza, m.ZISFROMME AS fromMe, m.ZMESSAGETYPE AS type, m.ZMESSAGEDATE AS at, m.ZTEXT AS text, i.ZTITLE AS caption, g.ZMEMBERJID AS sender
       FROM ZWAMESSAGE m LEFT JOIN ZWAMEDIAITEM i ON i.Z_PK = m.ZMEDIAITEM LEFT JOIN ZWAGROUPMEMBER g ON g.Z_PK = m.ZGROUPMEMBER ORDER BY m.Z_PK`,
    )
    .iterate() as Iterable<{ chat: number; stanza: string | null; fromMe: number; type: number; at: number; text: string | null; caption: string | null; sender: string | null }>
  const seen = new Set<string>()
  for (const m of rows) {
    const chat = chats.get(m.chat)
    const body = (TEXT.includes(m.type) ? m.text : CAPTION.includes(m.type) ? m.caption : null)?.replaceAll('\ufffc', '').trim()
    if (!chat) count('in a channel, status, hidden chat or bot')
    else if (!body) count('no text (media, calls, reactions, deleted)')
    else if (!m.stanza) count('no id')
    else {
      // Unique, except for one message sent to several people at once.
      const id = seen.has(m.stanza) ? `${m.stanza}:${chat.id}` : m.stanza
      seen.add(m.stanza)
      yield { id, chat, fromMe: m.fromMe === 1, sender: toHandle(m.sender), body: nameMentions(body), sentAt: fromApple(m.at) }
    }
  }
}

/** Names by phone number, for the other apps. Only what is certain: no contact cards, and nobody without a number. */
export function whatsappNames(options: ReadOptions): Map<string, Named> {
  const path = join(options.home, FOLDER, 'ChatStorage.sqlite')
  if (!existsSync(path)) return new Map()
  const { db, close } = openCopy(path, options)
  try {
    requireColumns(db, 'WhatsApp', TABLES)
    const contacts = contactsOf(options)
    return new Map([...readNames(db, options, contacts, readIds(options, contacts))].filter(([handle, n]) => handle.startsWith('+') && n.nameSource !== 'card'))
  } finally {
    close()
  }
}

export const whatsapp: DeviceSource = {
  name: 'whatsapp',
  label: 'WhatsApp',
  paths: [`${FOLDER}/ChatStorage.sqlite`],
  survey(options) {
    const { db, close } = openCopy(join(options.home, FOLDER, 'ChatStorage.sqlite'), options)
    try {
      requireColumns(db, 'WhatsApp', TABLES)
      const chats = db.prepare('SELECT sum(ZSESSIONTYPE = 0) AS direct, sum(ZSESSIONTYPE IN (1, 4)) AS groups FROM ZWACHATSESSION').get() as { direct: number; groups: number }
      const { n, first, last } = db.prepare('SELECT count(*) AS n, min(ZMESSAGEDATE) AS first, max(ZMESSAGEDATE) AS last FROM ZWAMESSAGE').get() as { n: number; first: number; last: number }
      return { people: chats.direct, messages: n, items: `${chats.groups} groups`, ...(n && { first: fromApple(first).toISOString(), last: fromApple(last).toISOString() }) }
    } finally {
      close()
    }
  },
  read(options) {
    const contacts = contactsOf(options)
    const ids = readIds(options, contacts)
    const { db, close } = openCopy(join(options.home, FOLDER, 'ChatStorage.sqlite'), options)
    try {
      requireColumns(db, 'WhatsApp', TABLES)
      const names = readNames(db, options, contacts, ids)
      const nameOf = (handle: string) => options.book?.find(handle)?.name ?? names.get(handle)?.name
      const skipped = {}
      // Read everything first, so that the counts in "skipped" are complete.
      const found = [...messages(db, ids, nameOf, skipped)]
      const batch = toBatch({ app: 'WhatsApp', source: 'whatsapp', groups: 'known', names, skipped }, found, { ...options, without: options.without && ids.sameChats(options.without) })
      const mine = ownNumber(db, ids)
      if (mine) batch.accounts = [{ source: 'whatsapp', handle: mine }]
      for (const p of batch.people) {
        // They may have been stored under one of these before their number was known.
        const lids = ids.lidsOf.get(p.id)
        if (lids) p.aliases = lids
        if (p.id.startsWith('lid:')) p.phones = []
      }
      return batch
    } finally {
      close()
    }
  },
}
