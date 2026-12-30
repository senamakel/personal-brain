import { crc32, deflateRawSync } from 'node:zlib'

// Made-up people and mails for the tests. Nothing here was copied from a real export.

export const ME = 'me@gmail.com'

/** A mail with the headers a mail program would write. A header set to undefined is left out. */
export function mail(headers: Record<string, string | undefined>, body = 'Hello there', eol = '\r\n') {
  const all: Record<string, string | undefined> = {
    From: 'Ada Example <ada@orbit.example>', To: `Me <${ME}>`, Subject: 'Lunch', Date: 'Tue, 03 Mar 2026 10:00:00 +0000',
    'Content-Type': 'text/plain; charset=utf-8', ...headers,
  }
  all['Message-ID'] ??= `<${crc32(JSON.stringify(all) + body)}@orbit.example>`
  const head = Object.entries(all).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${v}`)
  return Buffer.from([...head, '', ...body.split('\n')].join(eol))
}

/** As Takeout writes it: a separator line, and ">" in front of lines in a mail that look like one. */
export const mbox = (mails: Buffer[], at = 'Tue Mar 03 10:00:05 +0000 2026') =>
  Buffer.concat(mails.flatMap((m, i) => [Buffer.from(`From ${1000 + i}@xxx ${at}\r\n`), Buffer.from(m.toString('latin1').replace(/^(>*From )/gm, '>$1'), 'latin1'), Buffer.from('\r\n\r\n')]))

export type ZipFile = { name: string; data: string | Buffer; /** Lies about its size. */ size?: number; stored?: boolean; crc?: number }
export function zip(files: ZipFile[]) {
  const [parts, index]: [Buffer[], Buffer[]] = [[], []]
  let at = 0
  for (const f of files) {
    const [data, name] = [Buffer.from(f.data), Buffer.from(f.name)]
    const packed = f.stored ? data : deflateRawSync(data)
    const common = Buffer.alloc(26)
    common.writeUInt16LE(20, 0)
    common.writeUInt16LE(0x800, 2)
    common.writeUInt16LE(f.stored ? 0 : 8, 4)
    common.writeUInt32LE(f.crc ?? crc32(data), 10)
    common.writeUInt32LE(packed.length, 14)
    common.writeUInt32LE(f.size ?? data.length, 18)
    common.writeUInt16LE(name.length, 22)
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), common, name, packed)
    const rest = Buffer.alloc(14)
    rest.writeUInt32LE(at, 10)
    index.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), common, rest, name)
    at += 30 + name.length + packed.length
  }
  const list = Buffer.concat(index)
  const end = Buffer.alloc(18)
  end.writeUInt16LE(files.length, 4)
  end.writeUInt16LE(files.length, 6)
  end.writeUInt32LE(list.length, 8)
  end.writeUInt32LE(at, 12)
  return Buffer.concat([...parts, list, Buffer.from('PK\x05\x06', 'latin1'), end])
}

export const vcards = `BEGIN:VCARD
VERSION:3.0
FN:Ada Example
N:Example;Ada;;;
item1.EMAIL;TYPE=INTERNET:Ada@Orbit.example
EMAIL:ada.home@gmail.com
TEL;TYPE=CELL:+1 415-555-0100
ORG:Orbit\\, Inc;Research
TITLE:Founder
NOTE:Secret
PHOTO:https://photos.example/a
CATEGORIES:myContacts
END:VCARD
BEGIN:VCARD
VERSION:3.0
FN:Bo Sample with a name that goes on in the
  next line
TEL:030 5550123
CATEGORIES:myContacts,friends
END:VCARD
BEGIN:VCARD
VERSION:3.0
FN:
EMAIL:somebody@shop.example
END:VCARD
`.replaceAll('\n', '\r\n')

const dm = (name: string, email: string) => ({ name, email, user_type: 'Human' })
const at = 'Tuesday, March 3, 2026 at 5:12:34\u202fPM UTC'
export const chatFiles: ZipFile[] = [
  { name: 'Takeout/Google Chat/Users/User 1/user_info.json', data: JSON.stringify({ user: dm('Me', ME), membership_info: [] }) },
  { name: 'Takeout/Google Chat/Groups/DM a/group_info.json', data: JSON.stringify({ members: [dm('Me', ME), dm('Ada E', 'ada@orbit.example')] }) },
  { name: 'Takeout/Google Chat/Groups/DM a/messages.json', data: JSON.stringify({ messages: [
    { creator: dm('Ada E', 'ada@orbit.example'), created_date: at, text: 'We are hiring', message_id: 'a/1' },
    { creator: dm('Me', ME), created_date: at, text: 'Good to know', message_id: 'a/2' },
    { creator: dm('Ada E', 'ada@orbit.example'), created_date: at, attached_files: [{}], message_id: 'a/3' },
    { creator: dm('Ada E', 'ada@orbit.example'), created_date: at, text: 'Your verification code is 482913', message_id: 'a/4' },
  ] }) },
  { name: 'Takeout/Google Chat/Groups/Space b/group_info.json', data: JSON.stringify({ name: 'Club', members: [] }) },
  { name: 'Takeout/Google Chat/Groups/Space b/messages.json', data: JSON.stringify({ messages: [{ creator: dm('Cy', 'cy@demo.example'), created_date: at, text: 'Hi all', message_id: 'b/1' }] }) },
]
