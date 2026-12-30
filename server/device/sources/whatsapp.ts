import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { toBatch, type RawChat, type RawMessage } from '../chats.ts'
import { toPhone } from '../people.ts'
import { columnsOf, openCopy, requireColumns, type Copy } from '../snapshot.ts'
import { fromApple, type DeviceSource, type ReadOptions } from '../types.ts'

const FOLDER = 'Library/Group Containers/group.net.whatsapp.WhatsApp.shared'
const TABLES = {
  ZWACHATSESSION: ['Z_PK', 'ZCONTACTJID', 'ZPARTNERNAME', 'ZSESSIONTYPE', 'ZHIDDEN'],
  ZWAMESSAGE: ['Z_PK', 'ZCHATSESSION', 'ZGROUPMEMBER', 'ZISFROMME', 'ZMESSAGETYPE', 'ZMESSAGEDATE', 'ZTEXT', 'ZSTANZAID', 'ZMEDIAITEM'],
  ZWAGROUPMEMBER: ['Z_PK', 'ZMEMBERJID', 'ZCONTACTNAME'],
  ZWAMEDIAITEM: ['Z_PK', 'ZTITLE'],
  ZWAPROFILEPUSHNAME: ['ZJID', 'ZPUSHNAME'],
}
const DIRECT = 0
const GROUPS = [1, 4] // 4 is a group inside a community
/** Plain text and text with a link. Pictures, videos and GIFs can have a caption, which is kept elsewhere. */
const TEXT = [0, 7]
const CAPTION = [1, 2, 11]

/** Newer chats use a "@lid", an id that hides the phone number. WhatsApp keeps the numbers it knows next to it. */
function phonesByLid(options: ReadOptions) {
  const found = new Map<string, string>()
  const read = (file: string, table: string, lid: string, phone: string) => {
    const path = join(options.home, FOLDER, file)
    if (!existsSync(path)) return
    const { db, close } = openCopy(path, options)
    try {
      const columns = columnsOf(db, table)
      if (!columns.includes(lid) || !columns.includes(phone)) return
      for (const row of db.prepare(`SELECT ${lid} AS lid, ${phone} AS phone FROM ${table} WHERE ${lid} IS NOT NULL AND ${phone} IS NOT NULL`).all() as { lid: string; phone: string }[]) {
        const number = toPhone(`+${row.phone.replace(/@.*$/, '').replace(/\D/g, '')}`)
        if (number) found.set(row.lid.replace(/@.*$/, ''), number)
      }
    } finally {
      close()
    }
  }
  read('ContactsV2.sqlite', 'ZWAADDRESSBOOKCONTACT', 'ZLID', 'ZWHATSAPPID')
  read('LID.sqlite', 'ZWAZACCOUNT', 'ZIDENTIFIER', 'ZPHONENUMBER')
  return found
}

function* messages(db: Copy['db'], lids: Map<string, string>, skipped: Record<string, number>): Generator<RawMessage> {
  /** "491701234567@s.whatsapp.net" -> "+491701234567" */
  const toHandle = (jid: string | null) => {
    const [user, server] = (jid ?? '').replace(/:\d+(?=@)/, '').split('@')
    return server === 's.whatsapp.net' ? toPhone(`+${user}`) : server === 'lid' ? lids.get(user) ?? `lid:${user}` : undefined
  }
  const count = (reason: string) => (skipped[reason] = (skipped[reason] ?? 0) + 1)
  const pushNames = new Map((db.prepare('SELECT ZJID AS jid, ZPUSHNAME AS name FROM ZWAPROFILEPUSHNAME').all() as { jid: string; name: string }[]).map((r) => [toHandle(r.jid), r.name]))
  const chats = new Map<number, RawChat>()
  for (const c of db.prepare('SELECT Z_PK AS pk, ZCONTACTJID AS jid, ZPARTNERNAME AS name, ZSESSIONTYPE AS type, ZHIDDEN AS hidden FROM ZWACHATSESSION').all() as { pk: number; jid: string; name: string; type: number; hidden: number }[]) {
    const group = GROUPS.includes(c.type)
    const handle = group ? undefined : toHandle(c.jid)
    // Hidden ones are locked with a secret code or not shown in the app at all.
    if (c.hidden || !(group || (c.type === DIRECT && handle && handle !== '+0'))) continue
    const named = /\p{L}/u.test(c.name ?? '')
    chats.set(c.pk, { id: group ? c.jid : handle!, group, handle, name: named ? c.name : pushNames.get(handle) ?? null })
  }
  const rows = db
    .prepare(
      `SELECT m.ZCHATSESSION AS chat, m.ZSTANZAID AS stanza, m.ZISFROMME AS fromMe, m.ZMESSAGETYPE AS type, m.ZMESSAGEDATE AS at, m.ZTEXT AS text, i.ZTITLE AS caption, g.ZMEMBERJID AS sender, g.ZCONTACTNAME AS senderName
       FROM ZWAMESSAGE m LEFT JOIN ZWAMEDIAITEM i ON i.Z_PK = m.ZMEDIAITEM LEFT JOIN ZWAGROUPMEMBER g ON g.Z_PK = m.ZGROUPMEMBER ORDER BY m.Z_PK`,
    )
    .iterate() as Iterable<{ chat: number; stanza: string | null; fromMe: number; type: number; at: number; text: string | null; caption: string | null; sender: string | null; senderName: string | null }>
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
      const sender = toHandle(m.sender)
      yield { id, chat, fromMe: m.fromMe === 1, sender: { handle: sender, name: m.senderName || pushNames.get(sender) }, body, sentAt: fromApple(m.at) }
    }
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
    const lids = phonesByLid(options)
    const { db, close } = openCopy(join(options.home, FOLDER, 'ChatStorage.sqlite'), options)
    try {
      requireColumns(db, 'WhatsApp', TABLES)
      const skipped = {}
      // Read everything first, so that the counts in "skipped" are complete.
      const found = [...messages(db, lids, skipped)]
      const batch = toBatch('WhatsApp', 'whatsapp', found, options, skipped)
      for (const p of batch.people) {
        // Their number may become known later, and they must stay the same person then.
        const lid = [...lids].find(([, phone]) => phone === p.id)?.[0]
        if (lid) p.aliases = [`lid:${lid}`]
        if (p.id.startsWith('lid:')) p.phones = []
      }
      return batch
    } finally {
      close()
    }
  },
}
