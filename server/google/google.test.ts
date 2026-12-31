import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { openDb, type Db } from '../db.ts'
import { chatList, maybeSameJson } from '../device/cli.ts'
import { emptyDeviceBatch } from '../device/types.ts'
import { addressBook } from '../device/people.ts'
import { importBatch, runRules } from '../ingest/pipeline.ts'
import { importFile } from '../ingest/record.ts'
import { detectSource } from '../ingest/sources/index.ts'
import { readGoogleChat } from './chat.ts'
import { main } from './cli.ts'
import { readCards, readGoogleContacts } from './contacts.ts'
import { chatFiles, mail, mbox, ME, vcards, zip, type ZipFile } from './fixtures.ts'
import { placeOf } from './gmail.ts'
import { canonical, isMachine, isRole, Mailbox, mailId, type MailOptions, type Place } from '../mail/mailbox.ts'
import { readMbox } from './mbox.ts'
import { decodeWords, Mail, parseAddresses } from '../mail/mime.ts'
import { letterText } from '../mail/reply.ts'
import { openTakeout } from './takeout.ts'
import { readZip } from './zip.ts'

let dir: string
let printed: string[]
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brain-google-'))
  printed = []
  vi.spyOn(console, 'log').mockImplementation((line) => void printed.push(String(line)))
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

const inPieces = (bytes: Buffer, size: number) => Array.from({ length: Math.ceil(bytes.length / size) }, (_, i) => bytes.subarray(i * size, (i + 1) * size))
async function split(bytes: Buffer, size = bytes.length, max?: number) {
  const out: string[] = []
  for await (const m of readMbox(inPieces(bytes, size), max)) out.push(m.bytes.toString().trimEnd())
  return out
}
const at = new Date('2026-03-03T10:00:05Z')
function boxOf(...mails: ([Buffer] | [Buffer, Place])[]) {
  const box = new Mailbox()
  for (const [bytes, place = {}] of mails) box.add(new Mail(bytes), at, place)
  return box
}
const batchOf = (mails: ([Buffer] | [Buffer, Place])[], options: MailOptions = {}) => boxOf(...mails).toBatch('Gmail', 'gmail', options)
const sent = (headers: Record<string, string | undefined> = {}, body?: string): [Buffer, Place] => [mail({ From: `Me <${ME}>`, To: 'Ada Example <ada@orbit.example>', ...headers }, body), { sent: true }]
const text = (body: string, headers: Record<string, string> = {}) => letterText(new Mail(mail(headers, body)).body()).text

// The mbox file

test('finds every mail wherever the file is cut into pieces', async () => {
  const mails = [mail({}, 'One\nFrom here on it gets better\n\nFrom Berlin'), mail({}, 'Two'), mail({ Subject: 'Three' }, '')]
  const whole = await split(mbox(mails))
  expect(whole).toHaveLength(3)
  expect(whole[0]).toContain('>From here on')
  for (const size of [1, 7, 64, 401, 1000]) expect(await split(mbox(mails), size)).toEqual(whole)
})
test('a sentence that starts with "From" does not cut a mail, even if nobody escaped it', async () => {
  const bytes = Buffer.concat([Buffer.from('From 1@xxx Tue Mar 03 10:00:05 +0000 2026\n'), mail({}, '\nFrom Tuesday on we are open.\n\nFrom me Tue Mar 03 it is', '\n')])
  expect(await split(bytes)).toHaveLength(1)
})
test('knows when Gmail received a mail, and stops at a file that is something else', async () => {
  for await (const m of readMbox([mbox([mail({})], 'Sun Dec 06 23:30:00 -0500 2020')])) expect(m.receivedAt.toISOString()).toBe('2020-12-07T04:30:00.000Z')
  await expect(split(Buffer.from('PK not mail '.repeat(100)))).rejects.toThrow('mbox')
  await expect(split(Buffer.from('short'))).rejects.toThrow('mbox')
  expect(await split(Buffer.alloc(0))).toEqual([])
})
test('keeps only the start of a mail that is far too long, and still finds the next one', async () => {
  const found = await split(mbox([mail({}, `Start\n${'x'.repeat(70)}\n`.repeat(200)), mail({}, 'After')]), 500, 2_000)
  expect(found).toHaveLength(2)
  expect(found[0].length).toBeLessThan(2_500)
  expect(found[1]).toMatch(/After$/)
})

// MIME

const latin = (body: string, headers: Record<string, string>) => {
  const [head] = mail(headers, '').toString().split('\r\n\r\n')
  return new Mail(Buffer.concat([Buffer.from(`${head}\r\n\r\n`), Buffer.from(body, 'latin1')])).body()
}
test('reads encodings and character sets', () => {
  expect(new Mail(mail({ 'Content-Transfer-Encoding': 'quoted-printable' }, 'Gr=C3=BC=C3=9Fe =\nan alle = 5=')).body().plain).toBe('Grüße an alle = 5')
  expect(new Mail(mail({ 'Content-Transfer-Encoding': 'BASE64' }, 'R3LDvMOf\nZQ==')).body().plain).toBe('Grüße')
  expect(latin('Gr\xfc\xdfe', { 'Content-Type': 'text/plain; charset="ISO-8859-1"' }).plain).toBe('Grüße')
  expect(latin('Gr\xfc\xdfe \x80', { 'Content-Type': 'text/plain' }).plain).toBe('Grüße €') // says nothing, isn't UTF-8
  expect(latin('\xcf\xf0\xe8\xe2\xe5\xf2', { 'Content-Type': 'text/plain; charset=windows-1251' }).plain).toBe('Привет')
  expect(latin('\x1b$B$3$s$K$A$O\x1b(B', { 'Content-Type': 'text/plain; charset=iso-2022-jp' }).plain).toBe('こんにちは')
  expect(latin('Hello', { 'Content-Type': 'text/plain; charset=made-up-1' }).plain).toBe('Hello')
})
test('reads encoded headers', () => {
  expect(decodeWords('=?utf-8?B?R3LDvMM=?= =?utf-8?B?n2U=?= you')).toBe('Grüße you') // a letter split in two
  expect(decodeWords('Re: =?iso-8859-1?Q?Gr=FC=DFe_an?= Ada')).toBe('Re: Grüße an Ada')
  expect(decodeWords('=?nonsense?X?abc?= 5 =? 3')).toBe('=?nonsense?X?abc?= 5 =? 3')
  expect(new Mail(mail({ Subject: 'A long\r\n subject' })).text('subject')).toBe('A long subject')
})
test('reads addresses with commas, comments, groups and nonsense', () => {
  expect(parseAddresses('"Example, Ada" <Ada@Orbit.example>, bo@demo.example (Bo), Team: cy@demo.example, <di@demo.example>;')).toEqual([
    { email: 'ada@orbit.example', name: 'Example, Ada' }, { email: 'bo@demo.example', name: 'Bo' }, { email: 'cy@demo.example' }, { email: 'di@demo.example' },
  ])
  expect(parseAddresses('=?utf-8?Q?Zo=C3=AB?= <zoe@demo.example>')).toEqual([{ email: 'zoe@demo.example', name: 'Zoë' }])
  expect(parseAddresses('undisclosed-recipients:;')).toEqual([])
  expect(parseAddresses('"evil@bank.example" <real@demo.example>')).toEqual([{ email: 'real@demo.example', name: 'evil@bank.example' }])
})

const parts = (type: string, mark: string, ...bodies: string[]) => ({ headers: { 'Content-Type': `${type}; boundary="${mark}"` }, body: `${bodies.map((b) => `--${mark}\n${b}`).join('\n')}\n--${mark}--\nafter` })
test('prefers text over HTML and never decodes an attachment', () => {
  const inner = parts('multipart/alternative', 'in', 'Content-Type: text/plain\n\nPlain one\n', 'Content-Type: text/html\n\n<b>HTML</b>')
  const outer = parts('multipart/mixed', 'in-out', `Content-Type: ${inner.headers['Content-Type']}\n\n${inner.body}`,
    'Content-Type: application/pdf; name="secret plan.pdf"\nContent-Transfer-Encoding: base64\n\nAAAA', 'Content-Type: text/plain\nContent-Disposition: attachment; filename="notes.txt"\n\nDo not read')
  const body = new Mail(mail(outer.headers, outer.body)).body()
  expect(body).toMatchObject({ plain: 'Plain one\n', html: '<b>HTML</b>', attachments: ['application/pdf', 'text/plain'] })
  expect(JSON.stringify([...body.types, body])).not.toMatch(/secret plan|Do not read/)
  expect(letterText(body).text).toBe('Plain one')
  expect(letterText({ ...body, plain: 'Please view this mail in a browser' }).text).toBe('**HTML**')
})
test('gives up on broken or hostile mails without failing', () => {
  const nested = parts('multipart/mixed', 'x', `${'Content-Type: multipart/mixed; boundary="x"\n\n--x\n'.repeat(5_000)}Content-Type: text/plain\n\ndeep`)
  const start = performance.now()
  for (const bytes of [
    Buffer.alloc(0), Buffer.from('\n\n'), Buffer.from('nonsense without a colon'), Buffer.from([0xff, 0xfe, 0, 0]), mail({ 'Content-Type': 'multipart/mixed' }), mail({ 'Content-Type': ';;;=' }), mail(nested.headers, nested.body),
    mail({ 'Content-Type': 'text/html' }, `${'<div class="gmail_quote">'.repeat(20_000)}x`), mail({ 'Content-Type': 'text/html' }, '<a b="'.repeat(50_000)), mail({}, `${'On '.repeat(100_000)}wrote:`), mail({}, '> '.repeat(100_000)),
    mail({ To: '"'.repeat(50_000) }), mail({ 'Content-Transfer-Encoding': 'base64' }, '!!!!'), mail({ Date: 'yesterday' }),
  ]) expect(() => boxOf([bytes]).toBatch('Gmail', 'gmail')).not.toThrow()
  expect(performance.now() - start).toBeLessThan(5_000)
  const cut = mail({ 'Content-Type': 'multipart/mixed; boundary=x' }, '--x\nContent-Type: text/plain\n\nThe end is miss')
  expect(new Mail(cut).body().plain).toBe('The end is miss')
})

// What somebody wrote

test.each([
  ['Sounds good\n\nOn Tue, Mar 3, 2026 at 9:00 AM Me <me@gmail.com> wrote:\n> Lunch?\n>> Earlier', 'Sounds good'],
  ['At 5?\n\nOn Tue, Mar 3, 2026 at 9:00 AM Me <me@gmail.com> wrote:\n> Lunch?', 'At 5?'],
  ['Sounds good\n\nOn Tue, Mar 3, 2026 at 9:00 AM Somebody With A Long Name\n<me@gmail.com> wrote:\n\n> Lunch?', 'Sounds good'],
  ['Am 03.03.2026 um 09:00 schrieb Me <me@gmail.com>:\n> Mittag?\n\nJa, gerne', 'Ja, gerne'],
  ['Oui\n\nLe mar. 3 mars 2026 à 09:00, Me <me@gmail.com> a écrit :\n\nDéjeuner ?', 'Oui'],
  ['好的\n\n于2026年3月3日周二 09:00写道：\n> 午饭？', '好的'],
  ['Igen\n\nMe <me@gmail.com> ezt írta (időpont: 2026. márc. 3.):\n> Ebéd?', 'Igen'],
  ['See below.\n\n-----Original Message-----\nFrom: Me\nSent: Tuesday\nLunch?', 'See below.'],
  ['Fine by me\n\n________________________________\nFrom: Me <me@gmail.com>\nSent: Tuesday, March 3, 2026 9:00 AM\nTo: Ada\nSubject: Lunch\n\nLunch?', 'Fine by me'],
  ['Fine\n\nDate: Tue, 3 Mar 2026\nSubject: Lunch\nFrom: me@gmail.com\nTo: ada@orbit.example\n\nLunch?', 'Fine'],
  ['> Lunch?\nYes\n> Where?\nAt the harbour', 'Yes\nAt the harbour'],
])('leaves out what is quoted: %j', (body, own) => expect(text(body)).toBe(own))

test.each([
  ['See you there\n\n-- \nAda Example\nFounder, Orbit\n+1 415 555 0100', 'See you there'],
  ['See you there\n\nBest regards,\nAda Example\nFounder\nwww.orbit.example', 'See you there'],
  ['Bis dann\n\nViele Grüße\nAda', 'Bis dann'],
  ['Will do\n\nSent from my iPhone', 'Will do'],
  ['The numbers are in.\n\nThis e-mail is confidential and intended only for the recipient. If you received it by mistake, delete it.', 'The numbers are in.'],
  ['Yes\n\nRegards,\nAda\nOrbit Ltd, 1 Example Street\n\nRegistered in Example Town\n\nWe are proud to be the best company that has ever been in this street, ask anybody.', 'Yes'],
  ['Thanks!', 'Thanks!'],
  ['Thanks,\n\nI will send you the numbers for the whole of the last year tomorrow.', 'Thanks,\n\nI will send you the numbers for the whole of the last year tomorrow.'],
  ['Best,\nAda\n\nPS: Can you bring the contract that we talked about on Monday?', 'Best,\nAda\n\nPS: Can you bring the contract that we talked about on Monday?'],
])('leaves out signatures and footers, but nothing that was said: %j', (body, own) => expect(text(body)).toBe(own))

test('drops tracking from links and keeps the short ones', () => {
  expect(text(`Look: https://orbit.example/a?utm_source=x and <https://t.example/${'a1'.repeat(80)}> and https://b.example<https://b.example/>`)).toBe('Look: https://orbit.example/a and [link] and https://b.example')
})
test('reads HTML without quotes, signatures and things nobody sees', () => {
  const html = '<div style="display:none">Preview<div>x</div></div><p>Come at <b>noon</b></p><div class="gmail_signature"><div>Ada</div>Founder</div><div>Bring Bo</div><div class="gmail_quote">On Tue<blockquote>Old<div>er</div></blockquote></div>'
  expect(text(html, { 'Content-Type': 'text/html' })).toBe('Come at **noon**\n\nBring Bo')
  expect(text('<p>Yes</p><hr><div id="divRplyFwdMsg"><b>From:</b> Me</div><p>Old</p>', { 'Content-Type': 'text/html' })).toBe('Yes')
  expect(text('One line that was \nbroken\n-- \nAda', { 'Content-Type': 'text/plain; format=flowed' })).toBe('One line that was broken')
})

// Which mails are from people

test.each([
  ['spam', {}, { leftOut: 'spam' }],
  ['in the trash', {}, { leftOut: 'trash' }],
  ['draft', {}, { leftOut: 'draft' }],
  ['from a mailing list or group address (see --groups)', { 'List-Id': '<club.example>' }],
  ['newsletter or bulk mail', { 'List-Id': '<club.example>', 'Feedback-ID': 'x' }],
  ['newsletter or bulk mail', { 'List-Unsubscribe': '<https://x.example>' }],
  ['newsletter or bulk mail', { Precedence: 'bulk' }],
  ['automatic answer or notification', { 'Auto-Submitted': 'auto-replied' }],
  ['automatic answer or notification', { 'Return-Path': '<>' }],
  ['from an address nobody reads (no-reply)', { From: 'Shop <no-reply@shop.example>' }],
  ['from an address nobody reads (no-reply)', { From: 'Shop <orders+a1b2c3d4e5f6@shop.example>' }],
  ['with a shared address like support@ (see --wide)', { From: 'Shop <support@shop.example>' }],
  ['sorted as promotion, update or the like', {}, { automatic: true }],
  ['looks automatic, and you never wrote to them', { 'Return-Path': '<bounce-9-me=gmail.com@send.example>' }],
  ['calendar invitation', { 'Content-Type': 'text/calendar; method=REQUEST' }],
  ['not addressed to you, by somebody you never wrote to', { To: 'cy@demo.example' }],
  ['to more than ten people (see --groups)', { Cc: Array.from({ length: 12 }, (_, i) => `p${i}@demo.example`).join(', ') }],
  ['security code, bank, health or other sensitive mail', { Subject: 'Reset your password' }],
  ['no readable sender', { From: 'nobody' }],
] as [string, Record<string, string>, Place?][])('leaves out and counts: %s %j', (reason, headers, place = {}) => {
  const batch = batchOf([sent({ To: 'bo@demo.example' }), [mail(headers), place]])
  expect(batch.skipped).toEqual({ [reason]: 1 })
  expect(batch.people.map((p) => p.id)).toEqual(['bo@demo.example'])
})
test('what only looks automatic counts once you wrote to that person, but a newsletter never does', () => {
  const doubtful: [Buffer, Place] = [mail({ 'Return-Path': '<bounce-9-me=gmail.com@send.example>' }), { automatic: true }]
  expect(batchOf([doubtful, sent()]).messages).toHaveLength(2)
  expect(batchOf([[mail({ 'List-Unsubscribe': '<https://x.example>' })], sent()]).messages).toHaveLength(1)
})
test('somebody who always writes the same is a program', () => {
  const orders = [1, 2, 3].map((i): [Buffer] => [mail({ Subject: `Order ${i} shipped` }, `Number ${i}, thank you`)])
  expect(batchOf([sent({ To: 'bo@demo.example' }), ...orders]).skipped).toEqual({ 'looks automatic, and you never wrote to them': 3 })
  expect(batchOf([sent({ To: 'bo@demo.example' }), ...orders.slice(1)]).messages).toHaveLength(3)
  expect(batchOf([sent(), ...orders]).messages).toHaveLength(4)
})
test('so is somebody who only ever starts new conversations', () => {
  const mails = Array.from({ length: 10 }, (_, i): [Buffer] => [mail({ Subject: `Topic ${'abcdefghij'[i]}` }, `${'klmnopqrst'[i]} is what this one is about`)])
  expect(batchOf([sent({ To: 'bo@demo.example' }), ...mails]).messages).toHaveLength(1)
  expect(batchOf([sent({ To: 'bo@demo.example' }), ...mails, [mail({ Subject: 'Re: Topic' }, 'An answer')]]).messages).toHaveLength(12)
})
test('unsubscribing by mail is not writing to somebody', () => {
  const batch = batchOf([sent({ To: 'ada@orbit.example', Subject: 'unsubscribe' }, 'Unsubscribe'), [mail({}), { automatic: true }]])
  expect(batch.skipped).toEqual({ 'from you to an automatic address': 1, 'sorted as promotion, update or the like': 1 })
})
test('tells programs and shared addresses from people', () => {
  for (const a of ['noreply@x.example', 'do-not-reply@x.example', 'jobs-noreply@x.example', 'mailer-daemon@x.example', 'reply+AB12CD34EF56@x.example', 'notifications@x.example']) expect([a, isMachine(a)]).toEqual([a, true])
  for (const a of ['ada@x.example', 'ada.example1990@x.example', 'ada+shop@x.example', 'norepo@x.example', '123456789@x.example', 'a.very.long.name-example@x.example']) expect([a, isMachine(a), isRole(a)]).toEqual([a, false, false])
  expect(['support@x.example', 'Info@x.example', 'billing2@x.example'].map((a) => isRole(a.toLowerCase()))).toEqual([true, true, true])
})
test('reads the labels of Gmail', () => {
  const place = (labels: string) => placeOf(new Mail(mail({ 'X-Gmail-Labels': labels })))
  expect(place('Inbox,Category Personal')).toMatchObject({ automatic: false, sent: false, leftOut: undefined })
  expect(place('Sent,Opened')).toMatchObject({ sent: true })
  expect(place('Spam,Category Promotions')).toMatchObject({ leftOut: 'spam', automatic: true })
  expect(place('=?UTF-8?Q?Gesendet,Entw=C3=BCrfe?=')).toMatchObject({ sent: true, leftOut: 'draft' })
  expect(place('"Sent out",Not spam')).toMatchObject({ sent: false, leftOut: undefined })
})

// Who a mail is a conversation with

test('finds your own addresses on what you sent, and knows Gmail ignores dots', () => {
  const box = boxOf(sent({ From: 'Me <m.e+work@gmail.com>' }), sent({ From: 'me@work.example', Subject: 'x' }), [mail({ From: 'me@work.example', To: ME })])
  expect(box.own()).toEqual(new Set(['me@gmail.com', 'me@work.example']))
  expect(box.toBatch('Gmail', 'gmail').skipped).toEqual({ 'from you to yourself': 1 })
  expect(boxOf([mail({ From: 'me@old.example', To: ME })], sent()).toBatch('Gmail', 'gmail', { me: ['Me@Old.example'] }).skipped).toEqual({ 'from you to yourself': 1 })
  expect(canonical('a.d.a+x@googlemail.com')).toBe('ada@gmail.com')
  expect(canonical('a.d.a+x@orbit.example')).toBe('a.d.a+x@orbit.example')
})
test('gives each mail in a thread to who wrote it, and yours to whom they are for', () => {
  const others = { To: `${ME}, bo@demo.example`, Cc: 'cy@demo.example' }
  const first = mail({ ...others, 'Message-ID': '<first@x>' }, 'Shall we?')
  const batch = batchOf([
    [first],
    [mail({ ...others, From: 'Bo Sample <bo@demo.example>', To: `ada@orbit.example, ${ME}`, Subject: 'Re: Lunch', 'In-Reply-To': '<first@x>' }, 'Yes')],
    sent({ To: 'ada@orbit.example, bo@demo.example', Subject: 'Re: Lunch', 'In-Reply-To': '<first@x>' }, 'Me too'), // answers Ada
    sent({ To: 'bo@demo.example', Cc: 'ada@orbit.example', Subject: 'Plan' }, 'For Bo'),
    sent({ To: 'ada@orbit.example, bo@demo.example', Subject: 'All' }, 'For both'),
  ])
  expect(batch.messages.map((m) => [m.personId, m.fromMe, m.body])).toEqual([
    ['ada@orbit.example', false, 'Subject: Lunch\n(also to 2 others)\n\nShall we?'],
    ['bo@demo.example', false, '(also to 2 others)\n\nYes'],
    ['ada@orbit.example', true, '(also to 1 other person)\n\nMe too'],
    ['bo@demo.example', true, 'Subject: Plan\n(also to 1 other person)\n\nFor Bo'],
  ])
  expect(batch.skipped).toEqual({ 'from you to several people at once': 1 })
  // Cy only got copies.
  expect(batch.people.map((p) => p.id)).toEqual(['ada@orbit.example', 'bo@demo.example'])
})
test('a group address is nobody, and what people you know write to it comes only with --groups', () => {
  const list = (post: string) => ({ 'List-Id': '<x.company.example>', 'List-Post': `<https://groups.example>, <mailto:${post}>`, 'List-Unsubscribe': '<mailto:x>', 'X-Google-Group-Id': '1', Precedence: 'list' })
  const mails = [
    sent(), // Ada is somebody you write to
    sent({ To: 'crew@company.example', Subject: 'Hi crew' }), sent({ To: 'crew@company.example', Cc: 'bo@demo.example', Subject: 'Hi Bo' }),
    [mail({ To: 'crew@company.example', ...list('crew@company.example') }, 'From Ada to the crew')] as [Buffer],
    [mail({ From: 'cy@demo.example', To: 'crew@company.example', ...list('crew@company.example') }, 'From a stranger to the crew')] as [Buffer],
  ]
  const batch = batchOf(mails)
  expect(batch.people.map((p) => p.id)).toEqual(['ada@orbit.example', 'bo@demo.example'])
  expect(batch.skipped).toEqual({ 'from you to a mailing list or group address': 1, 'from a mailing list or group address (see --groups)': 2 })
  expect(batchOf(mails, { groups: 'known' }).messages.map((m) => m.body)).toContainEqual(expect.stringContaining('From Ada to the crew'))
  expect(batchOf(mails, { groups: 'known' }).skipped).toMatchObject({ 'from a mailing list or group address (see --groups)': 1 })
  // Unless the group is one of your own addresses.
  const mine = [...mails, sent({ From: 'crew@company.example', Subject: 'As the crew', 'Delivered-To': 'crew@company.example' })]
  expect(batchOf(mine).messages.map((m) => m.body)).toContainEqual(expect.stringContaining('From a stranger'))
})
test('cuts what somebody ends most mails with, but not what they say', () => {
  const from = (n: number, end: string) => Array.from({ length: n }, (_, i): [Buffer] => [mail({ Subject: `Re: ${i}` }, `Point ${i}\n\n${end}`)])
  const bodies = (mails: [Buffer][]) => batchOf([sent(), ...mails]).messages.slice(1).map((m) => m.body)
  expect(bodies(from(6, 'Ada Example | Orbit\nwww.orbit.example'))).toEqual([0, 1, 2, 3, 4, 5].map((i) => `Point ${i}`))
  expect(bodies(from(4, 'Ada Example | Orbit'))[0]).toBe('Point 0\n\nAda Example | Orbit')
  expect(batchOf([sent(), ...Array.from({ length: 6 }, (_, i): [Buffer] => [mail({ Subject: `Re: ${i}` }, 'Yes')])]).messages.at(-1)!.body).toBe('Yes')
})
test('names people as they call themselves, or as in your contacts if the address is exactly the same', () => {
  const book = addressBook([
    { id: 'c1', name: 'Ada at Orbit', company: 'Orbit', phones: [], emails: ['ada@orbit.example'] },
    { id: 'c2', name: 'Bo Sample', phones: [], emails: ['bo@elsewhere.example'] },
  ])
  const mails: [Buffer, Place?][] = [sent({ To: 'My friend Bo <bo@demo.example>' }), [mail({ From: 'Bo Sample <bo@demo.example>' })], [mail({})], [mail({ From: '+1 415 555 0199 <x@demo.example>' })]]
  const { people, maybeSame } = batchOf(mails as [Buffer][], { book })
  expect(people.map((p) => [p.id, p.name, p.company])).toEqual([['bo@demo.example', 'Bo Sample', undefined], ['ada@orbit.example', 'Ada at Orbit', 'Orbit'], ['x@demo.example', expect.stringMatching(/^Unknown \w{6}$/), undefined]])
  expect(maybeSame).toEqual([{ id: 'bo@demo.example', contact: 'c2', name: 'Bo Sample' }])
})
test('can be narrowed and widened', () => {
  const mails: [Buffer, Place?][] = [sent({ To: 'bo@demo.example', Date: 'Tue, 03 Mar 2026 10:00:00 +0000' }), [mail({})], [mail({ From: 'support@shop.example' })]]
  const ids = (options: MailOptions) => batchOf(mails as [Buffer][], options).people.map((p) => p.id)
  expect(ids({})).toEqual(['bo@demo.example', 'ada@orbit.example'])
  expect(ids({ answered: true })).toEqual(['bo@demo.example'])
  expect(ids({ wide: true })).toEqual(['bo@demo.example', 'ada@orbit.example', 'support@shop.example'])
  expect(ids({ without: new Set(['bo@demo.example']) })).toEqual(['ada@orbit.example'])
  expect(ids({ since: '2026-03-04' })).toEqual([])
})
test('a wrong clock does not move a mail by years', () => {
  expect(batchOf([[mail({ Date: 'Thu, 01 Jan 1970 00:00:00 +0000' })], sent()]).messages[0].sentAt).toBe(at.toISOString())
  expect(batchOf([[mail({ Date: undefined })], sent()]).messages[0].sentAt).toBe(at.toISOString())
})
test('knows the same mail again by its Message-ID, or by its headers if it has none', () => {
  const a = new Mail(mail({ 'Message-ID': '<a@x>' }))
  expect(mailId(a)).toBe(mailId(new Mail(mail({ 'Message-ID': ' <a@x> (added)', Subject: 'Other' }, 'Other'))))
  expect(mailId(a)).toMatch(/^[\w-]{24}$/)
  const none = mail({ 'Message-ID': '' })
  expect(mailId(new Mail(none))).toMatch(/^x-/)
  expect(mailId(new Mail(none))).not.toBe(mailId(new Mail(mail({ 'Message-ID': '', Subject: 'Other' }))))
  expect(batchOf([[mail({})], [mail({})], sent()]).skipped).toEqual({ 'the same mail again': 1 })
})
test('sensitive mail that comes in another way is kept from models too', () => {
  const db = openDb(':memory:')
  const message = (source: string) => ({ source, id: 'm', personId: 'p', fromMe: false, body: 'Here is my payslip for March, with everything on it', sentAt: at.toISOString() })
  importBatch(db, { people: ['gmail', 'telegram'].map((source) => ({ source, id: 'p', name: 'Ada' })), messages: ['gmail', 'telegram'].map(message), skipped: {} })
  runRules(db)
  expect(db.prepare('SELECT channel, clean_body AS text FROM messages ORDER BY 1').all()).toEqual([{ channel: 'gmail', text: '' }, { channel: 'telegram', text: expect.stringContaining('payslip') }])
  db.close()
})

// Zip files

const zipped = (files: ZipFile[], name = 'takeout-1.zip') => {
  const path = join(dir, name)
  writeFileSync(path, zip(files))
  return path
}
test('reads packed and stored files, and streams large ones', async () => {
  const [a, b] = readZip(zipped([{ name: 'folder/', data: '' }, { name: 'a.txt', data: 'one' }, { name: 'ü.txt', data: 'two', stored: true }]))
  expect([a.name, a.read().toString(), b.name, b.read().toString()]).toEqual(['a.txt', 'one', 'ü.txt', 'two'])
  for (const entry of [a, b]) {
    const pieces = []
    for await (const piece of entry.stream()) pieces.push(piece)
    expect(Buffer.concat(pieces)).toEqual(entry.read())
  }
})
test('a hostile zip writes nothing, and can not grow beyond what it says', async () => {
  mkdirSync(join(dir, 'in'))
  const path = zipped([
    { name: '../../escaped.vcf', data: vcards }, { name: '/tmp/escaped.vcf', data: vcards }, { name: 'Takeout/Contacts/../../../x/y.vcf', data: vcards }, { name: 'Takeout/Contacts/All/All.vcf', data: vcards },
    { name: 'Takeout/Drive/passwords.txt', data: 'secret', crc: 1 },
  ], 'in/takeout.zip')
  const before = readdirSync(dir, { recursive: true })
  await main([path, 'google-contacts', '--dry-run'], dir, join(dir, 'device'))
  expect(readdirSync(dir, { recursive: true })).toEqual(before)
  const bomb = (file: ZipFile) => () => readZip(zipped([file]))[0].read()
  expect(bomb({ name: 'a', data: 'x'.repeat(1_000_000), size: 10 })).toThrow('larger than it says')
  expect(bomb({ name: 'a', data: 'x', crc: 5 })).toThrow('damaged')
  expect(() => readZip(zipped([{ name: 'a', data: 'x'.repeat(5_000) }]), 1_000)[0].read()).toThrow('too large')
  const half = join(dir, 'half.zip')
  writeFileSync(half, readFileSync(path).subarray(0, 500))
  expect(() => readZip(half)).toThrow('damaged')
})
test('opens only mail, contacts and chats, also unzipped, and follows no links', () => {
  const found = openTakeout(zipped([{ name: 'Takeout/Drive/a/b.vcf.txt', data: '' }, { name: 'Takeout/Fit/x.json', data: '' }, ...chatFiles, { name: 'Takeout/Contacts/All/All.vcf', data: vcards }]))
  expect([found.mboxes.length, found.contacts.length, found.chat.length]).toEqual([0, 1, 5])
  mkdirSync(join(dir, 'Takeout/Contacts/All'), { recursive: true })
  writeFileSync(join(dir, 'Takeout/Contacts/All/All.vcf'), vcards)
  symlinkSync('/etc/hosts', join(dir, 'Takeout/Contacts/All/link.vcf'))
  rmSync(join(dir, 'takeout-1.zip'))
  expect(openTakeout(dir).contacts.map((e) => e.name)).toEqual(['Takeout/Contacts/All/All.vcf'])
  mkdirSync(join(dir, 'empty'))
  expect(() => openTakeout(join(dir, 'empty'))).toThrow('No mail')
})

// Contacts and Google Chat

const entries = (files: ZipFile[]) => readZip(zipped(files))
test('reads contacts once each, without notes, and leaves out addresses Google saved by itself', () => {
  const files = entries([{ name: 'a.vcf', data: vcards }, { name: 'b.vcf', data: vcards }])
  const { batch } = readGoogleContacts(files, {})
  expect(batch.people).toEqual([
    { source: 'google-contacts', id: 'ada@orbit.example', name: 'Ada Example', nameSource: 'contacts', company: 'Orbit, Inc', role: 'Founder', email: 'ada@orbit.example', phones: ['+14155550100'], emails: ['ada@orbit.example', 'ada.home@gmail.com'], aliases: ['ada.home@gmail.com', '+14155550100', expect.stringMatching(/^name-/)] },
    { source: 'google-contacts', id: expect.stringMatching(/^name-/), name: 'Bo Sample with a name that goes on in the next line', nameSource: 'contacts', phones: [], emails: [], email: undefined, aliases: [] },
  ])
  expect(batch.skipped).toEqual({ 'phone number without a country code (see --country)': 1, 'address Google saved by itself, not you (see --wide)': 1 })
  expect(readCards(files, 'DE').contacts[1].phones).toEqual(['+49305550123'])
  expect(JSON.stringify(batch)).not.toContain('Secret')
})
test('reads direct chats, and groups only with people you chat with', () => {
  const files = entries(chatFiles)
  const batch = readGoogleChat(files, new Set(), { home: dir })
  expect(batch.people).toMatchObject([{ source: 'google-chat', id: 'ada@orbit.example', name: 'Ada E' }])
  expect(batch.messages).toMatchObject([{ id: 'a/1', fromMe: false, sentAt: '2026-03-03T17:12:34.000Z' }, { id: 'a/2', fromMe: true }])
  expect(batch.skipped).toEqual({ 'no text (media, calls)': 1, 'one-time code or bank message': 1, 'in a group (see --groups)': 1 })
  const withGroups = readGoogleChat(entries(chatFiles), new Set(), { home: dir, groups: 'all' })
  expect(withGroups.people).toContainEqual(expect.objectContaining({ id: 'cy@demo.example', name: 'Cy', nameSource: 'profile' }))
  expect(withGroups.messages).toContainEqual(expect.objectContaining({ id: 'b/1', groupId: 'Space b' }))
  expect(withGroups.groups).toMatchObject([{ id: 'Space b', name: 'Club' }])
  const german = [{ ...chatFiles[2], data: String(chatFiles[2].data).replaceAll('Tuesday, March 3, 2026 at', 'Dienstag, 3. März 2026 um') }]
  expect(() => readGoogleChat(entries([chatFiles[0], ...german]), new Set(), { home: dir })).toThrow('not in English')
})

// The command

const takeout = () => {
  const folder = join(dir, 'export')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'All mail Including Spam and Trash-002.mbox'), mbox([
    mail({ 'X-Gmail-Labels': 'Inbox' }, 'We need a designer for Orbit'), mail({ From: `Me <${ME}>`, To: 'ada@orbit.example', 'X-Gmail-Labels': 'Sent' }, 'I know one'),
    mail({ 'X-Gmail-Labels': 'Spam', Subject: 'Win' }),
  ]))
  writeFileSync(join(folder, 'takeout-1.zip'), zip([{ name: 'Takeout/Contacts/All Contacts/All Contacts.vcf', data: vcards }, ...chatFiles]))
  return folder
}
test('a dry run counts and writes nothing, and nothing private is printed', async () => {
  const folder = takeout()
  await main([folder, '--dry-run'], dir, join(dir, 'device'))
  expect(existsSync(join(dir, 'device'))).toBe(false)
  const out = printed.join('\n')
  expect(out).toMatch(/Google Contacts\n {2}2 people[^]*Gmail\n {2}1 people, 1 of them you wrote to\n[^\n]*\n {2}2 messages, 1 from you[^]*left out 1: spam[^]*read 3 mails[^]*Google Chat/)
  expect(out).not.toMatch(/ada|orbit|designer|me@|sample/i)
})
test('two exports of two accounts: each knows whose it is, and neither loses what the other left behind', async () => {
  const out = join(dir, 'device')
  const db = openDb(':memory:')
  const exported = async (name: string, address: string, more: Record<string, string> = {}) => {
    const folder = join(dir, name)
    mkdirSync(folder)
    writeFileSync(join(folder, 'All mail.mbox'), mbox([
      mail({ 'X-Gmail-Labels': 'Inbox', 'Message-ID': '<both@orbit.example>', To: `${ME}, work@orbit.example`, 'Delivered-To': address }, 'To both of you'),
      mail({ 'X-Gmail-Labels': 'Inbox', 'Message-ID': `<${name}@orbit.example>`, To: address, 'Delivered-To': address, ...more }, `Only in ${name}`),
      // Sent from another address, which is not what the account is called.
      ...[1, 2].map((n) => mail({ From: 'Me <me@studio.example>', To: 'ada@orbit.example', 'X-Gmail-Labels': 'Sent', 'Message-ID': `<${name}${n}@x>` }, `Sent ${n} from ${name}`)),
      mail({ From: `Me <${address}>`, To: 'ada@orbit.example', 'X-Gmail-Labels': 'Sent', 'Message-ID': `<${name}3@x>` }, `Sent from ${name}`),
    ]))
    writeFileSync(join(folder, 'takeout-1.zip'), zip([{ name: 'Takeout/Contacts/All Contacts/All Contacts.vcf', data: vcards }]))
    await main([folder], dir, out)
    return ['gmail', 'google-contacts'].map((s) => join(out, `${s}.jsonl`)).map((path) => importFile(db, detectSource(path), path).added.messages)[0]
  }
  expect(await exported('first', ME)).toBe(5)
  expect(await exported('second', 'work@orbit.example')).toBe(4)
  expect(db.prepare("SELECT source, handle FROM accounts ORDER BY id").all().map((r) => Object.values(r))).toEqual([['gmail', ME], ['google-contacts', ME], ['gmail', 'work@orbit.example'], ['google-contacts', 'work@orbit.example']])
  // One Ada, whom both know.
  expect(db.prepare("SELECT count(*) AS n FROM people WHERE source = 'gmail'").get()).toEqual({ n: 1 })
  expect(db.prepare("SELECT count(*) AS n FROM person_accounts JOIN people ON id = person_id WHERE source = 'gmail'").get()).toEqual({ n: 2 })
  // Apple Mail has to leave out the mails of both.
  expect(readFileSync(join(out, 'gmail-ids.txt'), 'utf8').split('\n').filter((l) => l && !l.startsWith('#'))).toHaveLength(10)
  db.close()
})
test('exports privately, imports, and running it again adds nothing', async () => {
  const [folder, out] = [takeout(), join(dir, 'device')]
  const db = openDb(':memory:')
  const run = async () => {
    await main([folder], dir, out)
    return ['google-contacts', 'gmail', 'google-chat'].map((s) => join(out, `${s}.jsonl`)).map((path) => importFile(db, detectSource(path), path).added)
  }
  expect((await run()).map((a) => a.messages)).toEqual([0, 2, 2])
  expect((await run()).map((a) => [a.people, a.messages])).toEqual([[0, 0], [0, 0], [0, 0]])
  for (const f of readdirSync(out)) expect([f, statSync(join(out, f)).mode & 0o777]).toEqual([f, 0o600])
  // And a line that says which account they are from, without its address.
  expect(readFileSync(join(out, 'gmail-ids.txt'), 'utf8').trim().split('\n')).toHaveLength(4)
  expect(readFileSync(join(out, 'gmail-ids.txt'), 'utf8')).not.toContain('@')
  // Three sources, three scopes, one name.
  expect(db.prepare("SELECT source, name, company FROM people WHERE email = 'ada@orbit.example' ORDER BY 1").all()).toEqual(['gmail', 'google-chat', 'google-contacts'].map((source) => ({ source, name: 'Ada Example', company: 'Orbit, Inc' })))
  db.close()
})
test('no key or password gets into a file or the database, and no model may read any of it at first', async () => {
  const key = `sk-${'a1b2'.repeat(8)}`
  const folder = join(dir, 'export')
  mkdirSync(folder)
  writeFileSync(join(folder, 'All mail-002.mbox'), mbox([
    mail({ From: `Ada ${key} <ada@orbit.example>`, Subject: `Use ${key}`, 'X-Gmail-Labels': 'Inbox' }, `The one for the demo is ${key}, have fun`),
    mail({ From: `Me <${ME}>`, To: 'ada@orbit.example', 'X-Gmail-Labels': 'Sent' }, 'Thanks'),
  ]))
  const chat = chatFiles.map((f) => ({ ...f, data: String(f.data).replaceAll('We are hiring', `Try ${key}`) }))
  writeFileSync(join(folder, 'takeout-1.zip'), zip([{ name: 'Takeout/Contacts/All Contacts/All Contacts.vcf', data: String(vcards).replaceAll('Founder', `Founder ${key}`) }, ...chat]))
  const out = join(dir, 'device')
  await main([folder], dir, out)
  const db = openDb(':memory:')
  for (const s of ['google-contacts', 'gmail', 'google-chat']) {
    const path = join(out, `${s}.jsonl`)
    expect(readFileSync(path, 'utf8')).toContain('[secret]')
    importFile(db, detectSource(path), path)
  }
  await main([folder, '--choose'], dir, out)
  for (const f of readdirSync(out)) expect([f, readFileSync(join(out, f), 'utf8').includes(key)]).toEqual([f, false])
  runRules(db)
  const rows = db.prepare("SELECT body || clean_body AS text FROM messages UNION ALL SELECT name || coalesce(role, '') FROM people").all()
  expect(rows.length).toBeGreaterThan(5)
  expect(JSON.stringify(rows)).not.toContain(key)
  expect(db.prepare("SELECT (SELECT count(*) FROM ai_messages) AS messages, (SELECT count(*) FROM ai_people WHERE source <> 'manual') AS people").get()).toEqual({ messages: 0, people: 0 })
  db.close()
})
test('the lists of people to look at hide secrets in names', () => {
  const name = `Ada ghp_${'a1'.repeat(15)}`
  expect(chatList([{ id: 'a', name, group: false, messages: 1 }], new Set())).toContain('\tAda [secret]\n')
  const batch = { ...emptyDeviceBatch(), maybeSame: [{ id: 'a', contact: 'b', name }] }
  expect(JSON.parse(maybeSameJson(batch))).toEqual([{ id: 'a', contact: 'b', name: 'Ada [secret]' }])
})
test('remembers your addresses from every account', async () => {
  const [folder, out] = [takeout(), join(dir, 'device')]
  mkdirSync(out)
  writeFileSync(join(out, 'my-addresses.txt'), '# mine\nAda@orbit.example\n')
  await main([folder, 'gmail'], dir, out)
  expect(printed.join('\n')).toContain('left out 2: from you to yourself')
  expect(readFileSync(join(out, 'my-addresses.txt'), 'utf8').split('\n')).toEqual(expect.arrayContaining(['ada@orbit.example', ME]))
})
test('respects the list of people to leave out', async () => {
  const [folder, out] = [takeout(), join(dir, 'device')]
  await main([folder, 'gmail', '--choose'], dir, out)
  const list = join(out, 'gmail-chats.txt')
  expect(readFileSync(list, 'utf8')).toContain('\n ada@orbit.example\t2\tchat\tAda Example\n')
  chmodSync(list, 0o600)
  writeFileSync(list, readFileSync(list, 'utf8').replace('\n ada', '\n-ada'))
  await main([folder, 'gmail', '--dry-run'], dir, out)
  expect(printed.join('\n')).toContain('left out 2: in a chat you left out')
})
test('explains what is wrong', async () => {
  const folder = takeout()
  await expect(main([folder, 'drive'], dir, dir)).rejects.toThrow('Unknown source')
  await expect(main([folder, '--since', 'May'], dir, dir)).rejects.toThrow('--since')
  await expect(main([join(dir, 'nowhere')], dir, dir)).rejects.toThrow('no such')
  await expect(main([join(folder, 'takeout-1.zip'), 'gmail'], dir, dir)).rejects.toThrow('nothing from Gmail')
})

// Languages, other folders and broken files

const german = (extra: Buffer[] = []) => {
  const folder = join(dir, 'nordic')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'mail.mbox'), mbox([mail({ 'X-Gmail-Labels': 'Innboks' }, 'We need a designer'), mail({ From: `Me <${ME}>`, To: 'ada@orbit.example', 'X-Gmail-Labels': 'Lahetetty' }, 'I know one'), ...extra]))
  return folder
}
test('mail whose labels are in an unknown language is read with --me, and never keeps the rest from being read', async () => {
  const folder = german()
  await expect(main([folder], dir, join(dir, 'device'))).rejects.toThrow('--me')
  writeFileSync(join(folder, 'takeout-1.zip'), zip([{ name: 'Takeout/Contacts/All/All.vcf', data: vcards }]))
  await expect(main([folder, 'gmail'], dir, join(dir, 'device'))).rejects.toThrow('--me')
  await main([folder], dir, join(dir, 'device'))
  expect(printed.join('\n')).toMatch(/Gmail is left out[^]*Google Contacts\n {2}2 people/)
  expect(readdirSync(join(dir, 'device')).filter((f) => f.endsWith('.jsonl'))).toEqual(['google-contacts.jsonl'])
  await main([folder, '--me', ME], dir, join(dir, 'device'))
  const lines = readFileSync(join(dir, 'device/gmail.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  expect(lines.filter((l) => l.type === 'message').map((l) => [l.personId, l.fromMe])).toEqual([['ada@orbit.example', false], ['ada@orbit.example', true]])
  expect(printed.join('\n')).toContain('Drafts and trash may be in here')
})
test.each([['Verzonden', 'sent'], ['Skickat', 'sent'], ['Отправленные', 'sent'], ['送信済み', 'sent'], ['Prullenbak', 'trash'], ['Черновики', 'draft']])('knows the label %s', (label, what) => {
  const place = placeOf(new Mail(mail({ 'X-Gmail-Labels': `=?UTF-8?B?${Buffer.from(label).toString('base64')}?=` })))
  expect(what === 'sent' ? place.sent : place.leftOut).toEqual(what === 'sent' ? true : what === 'trash' ? expect.any(String) : 'draft')
})

const unzip = (root: string, files: ZipFile[]) => {
  for (const f of files) {
    mkdirSync(join(root, f.name, '..'), { recursive: true })
    writeFileSync(join(root, f.name), f.data)
  }
}
test('an unzipped export is read in every language, like a zip', () => {
  const files: ZipFile[] = [
    { name: 'Takeout/Kontakte/Alle/Alle.vcf', data: vcards }, { name: 'Takeout/E-Mail/Alle.mbox', data: '' }, { name: 'Takeout/Google Notizen/a.json', data: '{}' }, { name: 'Takeout/Google Notizen/a.html', data: '' },
    { name: 'Takeout/Google Drive/Deep/er/a.txt', data: 'x' }, { name: 'Takeout/Google Fotos/2024/a.jpg', data: '' }, ...chatFiles,
  ]
  const count = (path: string) => Object.fromEntries(Object.entries(openTakeout(path)).map(([k, list]) => [k, list.length]))
  const all = { mboxes: 1, contacts: 1, chat: 5, keep: 1, drive: 1 }
  expect(count(zipped(files))).toEqual(all)
  unzip(join(dir, 'open'), files)
  expect(count(join(dir, 'open'))).toEqual(all)
  expect(count(join(dir, 'open/Takeout'))).toEqual(all)
  // A second one that a Mac unpacked next to the first.
  unzip(join(dir, 'open/x'), [{ name: 'Takeout/Kontakte/Freunde/Freunde.vcf', data: vcards }])
  renameSync(join(dir, 'open/x/Takeout'), join(dir, 'open/Takeout 2'))
  expect(count(join(dir, 'open'))).toEqual({ ...all, contacts: 2 })
  // Any other folder with folders in it is no export.
  unzip(join(dir, 'home'), [{ name: 'Backup/phone/all.vcf', data: vcards }])
  expect(() => openTakeout(join(dir, 'home'))).toThrow('No mail')
})
test('an empty file that is stored as it is gives an empty stream', async () => {
  const pieces = []
  for await (const piece of readZip(zipped([{ name: 'a.txt', data: '', stored: true }, { name: 'b.txt', data: 'b' }]))[0].stream()) pieces.push(piece)
  expect(pieces).toEqual([])
})

const card = (name: string, ...lines: string[]) => ['BEGIN:VCARD', 'VERSION:3.0', `FN:${name}`, ...lines, 'CATEGORIES:myContacts', 'END:VCARD', ''].join('\r\n')
const stored = (db: Db, data: string, country?: string) => {
  importBatch(db, readGoogleContacts(entries([{ name: 'a.vcf', data }]), { country }).batch, { account: ME })
  return db.prepare("SELECT name, external_id AS id FROM people WHERE source = 'google-contacts' ORDER BY id").all().map((r) => ({ ...r }))
}
test('a contact who gets an address, or a number that can be read, stays one person', () => {
  const db = openDb(':memory:')
  expect(stored(db, card('Bo Sample', 'TEL:030 5550123') + card('Cy Demo'))).toHaveLength(2)
  expect(stored(db, card('Bo Sample', 'TEL:030 5550123') + card('Cy Demo', 'EMAIL:cy@demo.example'), 'DE')).toHaveLength(2)
  expect(stored(db, card('Bo Sample', 'TEL:030 5550123') + card('Cy Demo', 'EMAIL:cy@demo.example'), 'DE')).toHaveLength(2)
  db.close()
})
test('two contacts with the same name are never made one', () => {
  const db = openDb(':memory:')
  expect(stored(db, card('Bo Sample'))).toHaveLength(1)
  expect(stored(db, card('Bo Sample', 'EMAIL:a@demo.example') + card('Bo Sample', 'EMAIL:b@demo.example'))).toHaveLength(3)
  db.close()
})
