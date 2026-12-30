import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { gzipSync } from 'node:zlib'

// Made-up people in the same tables that the apps use, for the tests. Nothing here was copied from a real database.

type Row = Record<string, string | number | Uint8Array | null>

/** Creates a database file with these tables. A table's columns are those of its first row. */
export function makeDb(path: string, tables: Record<string, Row[]>, keepOpen = false) {
  mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  if (keepOpen) db.exec('PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0')
  for (const [table, rows] of Object.entries(tables)) {
    const columns = Object.keys(rows[0]).map((c) => (c === 'ROWID' ? 'ROWID INTEGER PRIMARY KEY' : `"${c}"`))
    db.exec(`CREATE TABLE "${table}" (${columns.join(', ')})`)
    for (const row of rows) {
      const keys = Object.keys(row)
      db.prepare(`INSERT INTO "${table}" (${keys.map((k) => `"${k}"`).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...Object.values(row))
    }
  }
  if (!keepOpen) db.close()
  return db
}

/** Seconds since 2001. */
export const apple = (iso: string) => Date.parse(iso) / 1000 - 978_307_200

const WHATSAPP = 'Library/Group Containers/group.net.whatsapp.WhatsApp.shared'
const wa = (pk: number, chat: number, text: string | null, more: Row = {}): Row => ({
  Z_PK: pk, ZCHATSESSION: chat, ZGROUPMEMBER: null, ZISFROMME: 0, ZMESSAGETYPE: 0, ZMESSAGEDATE: apple('2026-03-01T10:00:00Z') + pk * 60, ZTEXT: text, ZSTANZAID: `S${pk}`, ZMEDIAITEM: null, ZTOJID: null, ...more,
})
export const whatsappTables = (): Record<string, Row[]> => ({
  ZWACHATSESSION: [
    { Z_PK: 1, ZCONTACTJID: '14155550100@s.whatsapp.net', ZPARTNERNAME: 'Ada E', ZSESSIONTYPE: 0, ZHIDDEN: 0 },
    { Z_PK: 2, ZCONTACTJID: '9001@lid', ZPARTNERNAME: '\u202a+1\u00a0(415)\u00a0555\u20110101\u202c', ZSESSIONTYPE: 0, ZHIDDEN: 0 },
    { Z_PK: 3, ZCONTACTJID: '9009@lid', ZPARTNERNAME: 'Bo Sample', ZSESSIONTYPE: 0, ZHIDDEN: 0 },
    { Z_PK: 4, ZCONTACTJID: '120363@g.us', ZPARTNERNAME: 'Book club', ZSESSIONTYPE: 1, ZHIDDEN: 0 },
    { Z_PK: 5, ZCONTACTJID: '14155550199@s.whatsapp.net', ZPARTNERNAME: 'Hidden', ZSESSIONTYPE: 0, ZHIDDEN: 1 },
    { Z_PK: 6, ZCONTACTJID: '55@newsletter', ZPARTNERNAME: 'News', ZSESSIONTYPE: 5, ZHIDDEN: 0 },
  ],
  ZWAGROUPMEMBER: [
    // The first name is not a name, whatever its column says.
    { Z_PK: 1, ZCHATSESSION: 4, ZMEMBERJID: '14155550100@s.whatsapp.net', ZISACTIVE: 1, ZFIRSTNAME: 'Xq' },
    { Z_PK: 2, ZCHATSESSION: 4, ZMEMBERJID: '14155550188@s.whatsapp.net', ZISACTIVE: 1, ZFIRSTNAME: 'Xr' },
    { Z_PK: 3, ZCHATSESSION: 4, ZMEMBERJID: '9004@lid', ZISACTIVE: 1, ZFIRSTNAME: 'Xs' },
    { Z_PK: 4, ZCHATSESSION: 4, ZMEMBERJID: '900000000001@lid', ZISACTIVE: 1, ZFIRSTNAME: 'Xt' },
    { Z_PK: 5, ZCHATSESSION: 4, ZMEMBERJID: '14155550189@s.whatsapp.net', ZISACTIVE: 0, ZFIRSTNAME: 'Xu' },
  ],
  ZWAMEDIAITEM: [{ Z_PK: 1, ZTITLE: 'The new office', ZVCARDSTRING: null }],
  ZWAPROFILEPUSHNAME: [{ ZJID: '14155550188@s.whatsapp.net', ZPUSHNAME: 'Stranger' }],
  ZWAMESSAGE: [
    wa(1, 1, 'We are hiring', { ZTOJID: '900000000001@lid' }),
    wa(2, 1, 'Good to know', { ZISFROMME: 1 }),
    wa(3, 1, null, { ZMESSAGETYPE: 1, ZMEDIAITEM: 1 }),
    wa(4, 1, null, { ZMESSAGETYPE: 3 }),
    wa(5, 2, 'Hello from a number'),
    wa(6, 2, 'Your verification code is 482913'),
    wa(7, 3, 'No number known'),
    wa(8, 4, 'Ada in the group', { ZGROUPMEMBER: 1 }),
    wa(9, 4, 'A stranger in the group', { ZGROUPMEMBER: 2 }),
    wa(10, 4, 'A contact in the group', { ZGROUPMEMBER: 3 }),
    wa(11, 4, 'Me in the group', { ZISFROMME: 1 }),
    wa(16, 4, 'Ask @14155550100, @14155550101 or @900000000001, not @14155550199', { ZGROUPMEMBER: 1 }),
    wa(12, 5, 'In a hidden chat'),
    wa(13, 6, 'In a channel'),
    // The same message, sent to two people at once.
    wa(14, 1, 'Happy new year', { ZISFROMME: 1, ZSTANZAID: 'B' }),
    wa(15, 3, 'Happy new year', { ZISFROMME: 1, ZSTANZAID: 'B' }),
  ],
})
export function makeWhatsapp(home: string, tables = whatsappTables(), numbers: Row[] = [
  { ZIDENTIFIER: '9001@lid', ZPHONENUMBER: '14155550101' }, { ZIDENTIFIER: '9004@lid', ZPHONENUMBER: '14155550104' },
], keepOpen = false) {
  makeDb(join(home, WHATSAPP, 'LID.sqlite'), { ZWAZACCOUNT: numbers })
  return makeDb(join(home, WHATSAPP, 'ChatStorage.sqlite'), tables, keepOpen)
}
/** What WhatsApp's other databases know about names. */
export function makeWhatsappNames(home: string, found: { contacts?: [jid: string, name: string][]; businesses?: [jid: string, name: string][] }) {
  makeDb(join(home, WHATSAPP, 'ContactsV2.sqlite'), { ZWAADDRESSBOOKCONTACT: [['0@s.whatsapp.net', ''], ...(found.contacts ?? [])].map(([jid, name]) => ({ ZWHATSAPPID: jid, ZLID: null, ZFULLNAME: name })) })
  makeDb(join(home, WHATSAPP, 'Biz/Biz.sqlite'), { ZWABIZVERIFIEDNAMEDATA: [['0@s.whatsapp.net', ''], ...(found.businesses ?? [])].map(([jid, name]) => ({ ZJID: 'x@lid', ZPHONENUMBERJID: jid, ZNAME: name })) })
}
export const whatsappPath = (home: string) => join(home, WHATSAPP, 'ChatStorage.sqlite')

const card = (pk: number, more: Row): Row => ({
  Z_PK: pk, Z_ENT: 22, ZUNIQUEID: `CARD-${pk}:ABPerson`, ZFIRSTNAME: null, ZMIDDLENAME: null, ZLASTNAME: null, ZNICKNAME: null, ZORGANIZATION: null, ZJOBTITLE: null,
  ZCONTAINERWHERECONTACTISME: null, ZBIRTHDAY: 0, ZNOTE: 1, ...more,
})
export function makeContacts(home: string) {
  const folder = join(home, 'Library/Application Support/AddressBook')
  const entities = [{ Z_ENT: 22, Z_NAME: 'ABCDContact' }, { Z_ENT: 19, Z_NAME: 'ABCDGroup' }]
  makeDb(join(folder, 'AddressBook-v22.abcddb'), {
    ZABCDRECORD: [card(1, { ZFIRSTNAME: 'Ada', ZLASTNAME: 'Example' })],
    ZABCDPHONENUMBER: [{ Z_PK: 1, ZOWNER: 1, ZFULLNUMBER: '+1 415 555 0100' }],
    ZABCDEMAILADDRESS: [{ Z_PK: 1, ZOWNER: 1, ZADDRESS: 'ada@home.example' }],
    Z_PRIMARYKEY: entities,
  })
  makeDb(join(folder, 'Sources/ACCOUNT/AddressBook-v22.abcddb'), {
    ZABCDRECORD: [
      card(1, { ZUNIQUEID: 'CLOUD-1:ABPerson', ZFIRSTNAME: 'Ada', ZLASTNAME: 'Example', ZORGANIZATION: 'Orbit', ZJOBTITLE: 'Founder' }),
      card(2, { ZFIRSTNAME: 'Cy', ZLASTNAME: 'Demo' }),
      card(3, { ZFIRSTNAME: 'Bo', ZLASTNAME: 'Sample' }),
      card(4, { ZORGANIZATION: 'Test Bakery' }),
      card(5, { ZFIRSTNAME: 'Me', ZCONTAINERWHERECONTACTISME: 1 }),
      card(6, { ZFIRSTNAME: '555' }),
      card(7, { Z_ENT: 19, ZFIRSTNAME: 'Group' }),
    ],
    ZABCDPHONENUMBER: [
      { Z_PK: 1, ZOWNER: 1, ZFULLNUMBER: '001 (415) 555-0100' }, { Z_PK: 2, ZOWNER: 2, ZFULLNUMBER: '+14155550104' },
      { Z_PK: 3, ZOWNER: 3, ZFULLNUMBER: '030 5550123' }, { Z_PK: 4, ZOWNER: 4, ZFULLNUMBER: '+14155550177' },
    ],
    ZABCDEMAILADDRESS: [{ Z_PK: 1, ZOWNER: 1, ZADDRESS: 'Ada@Work.example' }, { Z_PK: 2, ZOWNER: 2, ZADDRESS: 'cy@demo.example' }],
    Z_PRIMARYKEY: entities,
  })
}

/** The part of Apple's typedstream around the text, as an NSAttributedString has it. */
export function typedstream(text: string) {
  const utf8 = Buffer.from(text)
  const length = utf8.length < 0x80 ? Buffer.from([utf8.length]) : Buffer.from([0x81, utf8.length & 255, utf8.length >> 8])
  const head = Buffer.from('\x04\x0bstreamtyped\x81\xe8\x03\x84\x01@\x84\x84\x84\x12NSAttributedString\x00\x84\x84\x08NSObject\x00\x85\x92\x84\x84\x84\x08NSString\x01\x94\x84\x01+', 'latin1')
  return Buffer.concat([head, length, utf8, Buffer.from('\x86\x84\x02iI\x01', 'latin1')])
}
const im = (id: number, handle: number, text: string | null, more: Row = {}): Row => ({
  ROWID: id, guid: `G${id}`, text, attributedBody: null, handle_id: handle, date: BigInt(Math.round(apple('2026-04-01T10:00:00Z') + id * 60)) * 1_000_000_000n as unknown as number,
  is_from_me: 0, item_type: 0, associated_message_type: 0, is_spam: 0, ...more,
})
export const messagesPath = (home: string) => join(home, 'Library/Messages/chat.db')
export const messagesTables = (): Record<string, Row[]> => ({
  handle: ['+14155550100', 'Cy@Demo.example', 'MYBANK', '72000', '+14155550166', '+14155550155'].map((id, i) => ({ ROWID: i + 1, id })),
  chat: [
    { ROWID: 1, guid: 'iMessage;-;+14155550100', style: 45, chat_identifier: '+14155550100', display_name: '', is_filtered: 0 },
    { ROWID: 2, guid: 'SMS;-;+14155550100', style: 45, chat_identifier: '+14155550100', display_name: '', is_filtered: 0 },
    { ROWID: 3, guid: 'iMessage;-;cy@demo.example', style: 45, chat_identifier: 'Cy@Demo.example', display_name: '', is_filtered: 0 },
    { ROWID: 4, guid: 'SMS;-;MYBANK', style: 45, chat_identifier: 'MYBANK', display_name: '', is_filtered: 1 },
    { ROWID: 5, guid: 'SMS;-;72000', style: 45, chat_identifier: '72000', display_name: '', is_filtered: 0 },
    { ROWID: 6, guid: 'SMS;-;+14155550166', style: 45, chat_identifier: '+14155550166', display_name: '', is_filtered: 1 },
    { ROWID: 7, guid: 'SMS;-;+14155550155', style: 45, chat_identifier: '+14155550155', display_name: '', is_filtered: 1 },
  ],
  message: [
    im(1, 1, 'Hi there'), im(2, 1, null, { attributedBody: typedstream(`Grüße 👋 ${'long '.repeat(60)}`) }), im(3, 1, 'Loved "Hi there"', { associated_message_type: 2000 }),
    im(4, 2, 'By email'), im(5, 3, 'Dear customer'), im(6, 4, 'STOP to end'), im(7, 5, 'Cheap loans'), im(8, 6, 'Is this the plumber?'), im(9, 6, 'Yes', { is_from_me: 1 }), im(10, 1, 'Deleted'), im(11, 1, null),
  ],
  chat_message_join: [[1, 1], [2, 2], [1, 2], [1, 3], [3, 4], [4, 5], [5, 6], [6, 7], [7, 8], [7, 9], [1, 11]].map(([chat_id, message_id]) => ({ chat_id, message_id })),
})
export const makeMessages = (home: string, tables = messagesTables()) => makeDb(messagesPath(home), tables)

const lengthOf = (n: number) => (n < 128 ? [n] : [(n & 127) | 128, n >> 7])
const pb = (field: number, content: Uint8Array) => Buffer.concat([Buffer.from([field * 8 + 2, ...lengthOf(content.length)]), content])
/** A note as Apple stores it, with a number and some formatting around the text. */
export const noteData = (text: string) =>
  gzipSync(pb(2, Buffer.concat([Buffer.from([8, 0]), pb(3, Buffer.concat([pb(2, Buffer.from(text)), pb(5, Buffer.from([8, 1]))]))])))
export const notesPath = (home: string) => join(home, 'Library/Group Containers/group.com.apple.notes/NoteStore.sqlite')
export function notesTables(): Record<string, Row[]> {
  const object = (pk: number, more: Row): Row => ({
    Z_PK: pk, ZIDENTIFIER: `N${pk}`, ZTITLE1: null, ZFOLDER: 1, ZPARENT: null, ZFOLDERTYPE: null, ZNOTEDATA: pk, ZISPASSWORDPROTECTED: 0, ZMARKEDFORDELETION: 0, ZSERVERSHAREDATA: null, ZZONEOWNERNAME: null,
    ZCREATIONDATE3: apple('2025-05-01T10:00:00Z'), ZMODIFICATIONDATE1: apple('2026-05-01T10:00:00Z'), ZALTTEXT: null, ZNOTE1: null, ...more,
  })
  const folder = (pk: number, more: Row = {}) => object(pk, { ZFOLDER: null, ZNOTEDATA: null, ZFOLDERTYPE: 0, ...more })
  return {
    ZICCLOUDSYNCINGOBJECT: [
      folder(1), folder(2, { ZFOLDERTYPE: 1 }), folder(3, { ZPARENT: 2 }),
      object(10, {}), object(11, { ZISPASSWORDPROTECTED: 1 }), object(12, { ZFOLDER: 3 }), object(13, { ZMARKEDFORDELETION: 1 }), object(14, { ZZONEOWNERNAME: '_someone' }),
      object(15, {}), object(16, { ZSERVERSHAREDATA: new Uint8Array(3) }),
    ],
    ZICNOTEDATA: [10, 11, 12, 13, 14, 15, 16].map((pk) => ({ Z_PK: pk, ZDATA: pk === 15 ? null : pk === 11 ? new Uint8Array([1, 2, 3]) : noteData(`Plan ${pk}\nAsk the bank\n\ufffcabout ${'it '.repeat(80)}`) })),
  }
}
/** A tag in a note, which its text doesn't have. */
export const noteTag = (pk: number, note: number, tag: string, more: Row = {}): Row => ({ ...notesTables().ZICCLOUDSYNCINGOBJECT[0], Z_PK: pk, ZIDENTIFIER: `T${pk}`, ZFOLDERTYPE: null, ZALTTEXT: tag, ZNOTE1: note, ...more })
export const makeNotes = (home: string, tables = notesTables()) => makeDb(notesPath(home), tables)

/** Mail's index, and a file for each mail. "urls" are the folder it is in and its Gmail labels. */
export function makeMail(home: string, mails: { id: number; urls: string[]; bytes: Uint8Array | null; partial?: boolean; deleted?: number }[]) {
  const folder = join(home, 'Library/Mail/V10')
  const urls = [...new Set(mails.flatMap((m) => m.urls))]
  const number = (url: string) => urls.indexOf(url) + 1
  makeDb(join(folder, 'MailData/Envelope Index'), {
    messages: mails.map((m) => ({ ROWID: m.id, mailbox: number(m.urls[0]), deleted: m.deleted ?? 0, date_received: Date.parse('2026-03-03T10:00:05Z') / 1000 })),
    mailboxes: urls.map((url) => ({ ROWID: number(url), url })),
    labels: [{ message_id: 0, mailbox_id: 0 }, ...mails.flatMap((m) => m.urls.slice(1).map((url) => ({ message_id: m.id, mailbox_id: number(url) })))],
  })
  const files = join(folder, 'ACCOUNT/All.mbox/X/Data/1/Messages')
  mkdirSync(files, { recursive: true })
  for (const { id, bytes, partial } of mails)
    if (bytes) writeFileSync(join(files, `${id}${partial ? '.partial' : ''}.emlx`), Buffer.concat([Buffer.from(`${bytes.length}   \n`), bytes, Buffer.from('<?xml version="1.0"?><plist>From here on it is not the mail</plist>')]))
  return folder
}

export const ME = 'me@home.example'
export const calendarPath = (home: string) => join(home, 'Library/Group Containers/group.com.apple.calendar/Calendar.sqlitedb')
type Guest = [email: string, status?: number, more?: Row]
type Event = { title?: string; at: string; end?: string; zone?: string | null; calendar?: number; guests?: Guest[]; organizer?: string; repeat?: Row; without?: string[]; of?: number; instead?: string; more?: Row }
/** Events by their row id. You accepted all of them, unless the guests say otherwise. */
export function calendarTables(events: Record<number, Event>): Record<string, Row[]> {
  const items: Row[] = []
  const participants: Row[] = []
  // makeDb needs a first row for the columns, and no event has these ids.
  const recurrences: Row[] = [{ owner_id: -1, frequency: 1, interval: 1, count: 0, end_date: null, specifier: null }]
  const exceptions: Row[] = [{ owner_id: -1, date: 0 }]
  for (const [key, e] of Object.entries(events)) {
    const id = Number(key)
    const guest = (email: string, status: number, type: number, more: Row = {}) =>
      participants.push({ ROWID: participants.length + 1, entity_type: type, type: 1, status, identity_id: null, owner_id: id, email, phone_number: null, is_self: 0, ...more })
    if (e.organizer) guest(e.organizer, 1, 8)
    for (const [email, status = 1, more] of e.guests ?? []) guest(email, status, 7, more)
    if (e.guests && !e.guests.some(([email]) => email === ME)) guest(ME, 1, 7)
    items.push({
      ROWID: id, summary: e.title ?? `Event ${id}`, start_date: apple(e.at), start_tz: e.zone === undefined ? 'Europe/Berlin' : e.zone, end_date: apple(e.end ?? e.at) + (e.end ? 0 : 1800), all_day: 0, calendar_id: e.calendar ?? 1,
      orig_item_id: e.of ?? 0, orig_date: e.instead ? apple(e.instead) : null, organizer_id: null, self_attendee_id: 0, status: 1, privacy_level: 0, unique_identifier: `U${id}`, hidden: 0, entity_type: 2,
      // Must never leave the file.
      description: 'SECRETTEXT', location: 'SECRETPLACE', conference_url: 'https://meet.example/SECRETLINK?pwd=1', ...e.more,
    })
    if (e.repeat) recurrences.push({ owner_id: id, frequency: 2, interval: 1, count: 0, end_date: null, specifier: null, ...e.repeat })
    for (const date of e.without ?? []) exceptions.push({ owner_id: id, date: apple(date) })
  }
  const calendar = (id: number, store: number, self: string | null, owner: string | null): Row => ({ ROWID: id, store_id: store, self_identity_email: self, owner_identity_email: owner, sharing_status: self === owner ? 0 : 2 })
  return {
    CalendarItem: items, Participant: participants, Recurrence: recurrences, ExceptionDate: exceptions,
    Identity: [{ display_name: 'Dee Named' }],
    Calendar: [calendar(1, 1, ME, ME), calendar(2, 1, ME, 'boss@work.example'), calendar(3, 2, null, null), calendar(4, 3, null, null)],
    Store: [{ ROWID: 1, type: 2, disabled: 0 }, { ROWID: 2, type: 4, disabled: 0 }, { ROWID: 3, type: 5, disabled: 0 }],
  }
}
export const makeCalendar = (home: string, events: Record<number, Event>) => makeDb(calendarPath(home), calendarTables(events))

const call = (pk: number, address: string | null, more: Row = {}): Row => ({
  Z_PK: pk, ZDATE: apple('2026-05-01T10:00:00Z') + pk * 3600, ZDURATION: 0, ZORIGINATED: 0, ZANSWERED: 0, ZADDRESS: address, ZISO_COUNTRY_CODE: 'us', ZUNIQUE_ID: `C${pk}`, ...more,
})
export function makeCalls(home: string) {
  const records = [
    call(1, '+14155550100', { ZANSWERED: 1, ZDURATION: 125.4 }), call(2, '(415) 555-0104', { ZORIGINATED: 1, ZDURATION: 60 }), call(3, '+14155550100'), call(4, '+14155550104', { ZORIGINATED: 1 }),
    call(5, '+14155550999', { ZANSWERED: 1, ZDURATION: 30 }), call(6, null, { ZANSWERED: 1 }), call(7, '+14155550100', { ZANSWERED: 1, ZDURATION: 9 }),
  ]
  return makeDb(join(home, 'Library/Application Support/CallHistoryDB/CallHistory.storedata'), {
    ZCALLRECORD: records,
    Z_2REMOTEPARTICIPANTHANDLES: [...records, records[6]].map((r) => ({ Z_2REMOTEPARTICIPANTCALLS: r.Z_PK })),
  })
}

export const remindersPath = (home: string) => join(home, 'Library/Group Containers/group.com.apple.reminders/Container_v1/Stores/Data-1.sqlite')
/** `tags` are pairs of a reminder and its tag. */
export function makeReminders(home: string, tags: [reminder: number, tag: string][] = [[2, 'errand']]) {
  const reminder = (pk: number, more: Row = {}): Row => ({
    Z_PK: pk, ZCKIDENTIFIER: `R${pk}`, ZTITLE: `Reminder ${pk}`, ZNOTES: null, ZCOMPLETED: 0, ZMARKEDFORDELETION: 0, ZCREATIONDATE: apple('2026-02-01T10:00:00Z'), ZLASTMODIFIEDDATE: apple('2026-02-02T10:00:00Z'),
    ZDUEDATE: null, ZALLDAY: 0, ZTIMEZONE: null, ZLIST: 1, ZCKZONEOWNERNAME: '__defaultOwner__', ...more,
  })
  return makeDb(remindersPath(home), {
    ZREMCDREMINDER: [
      reminder(1, { ZNOTES: 'By the door', ZDUEDATE: apple('2026-03-02T01:00:00Z') }), reminder(2, { ZDUEDATE: apple('2026-03-01T00:00:00Z'), ZALLDAY: 1 }),
      reminder(3, { ZCOMPLETED: 1 }), reminder(4, { ZMARKEDFORDELETION: 1 }), reminder(5, { ZLIST: 2 }), reminder(6, { ZTITLE: ' ' }),
    ],
    ZREMCDBASELIST: [1, 2].map((pk) => ({ Z_PK: pk, ZSHARINGSTATUS: pk - 1, ZMARKEDFORDELETION: 0, ZSHAREDOWNERNAME: null })),
    ZREMCDHASHTAGLABEL: tags.map(([, tag], i) => ({ Z_PK: i + 1, ZNAME: tag, ZCANONICALNAME: tag.toLowerCase() })),
    ZREMCDOBJECT: tags.map(([reminder], i) => ({ Z_PK: i + 1, ZHASHTAGLABEL: i + 1, ZREMINDER3: reminder })),
  })
}
