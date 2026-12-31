import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { openDb, type Db } from '../db.ts'
import { importBatch } from '../ingest/pipeline.ts'
import { importFile } from '../ingest/record.ts'
import { scrub } from '../ingest/scrub.ts'
import { detectSource } from '../ingest/sources/index.ts'
import { main } from './cli.ts'
import { readDrive } from './drive.ts'
import { docx, keepNote, para, usec, wordTable, xlsx, zip, type ZipFile } from './fixtures.ts'
import { readKeep } from './keep.ts'
import { namedCredentials } from './notes.ts'
import { openTakeout } from './takeout.ts'

let dir: string
let printed: string[]
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brain-files-'))
  printed = []
  vi.spyOn(console, 'log').mockImplementation((line) => void printed.push(String(line)))
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

const own = new Set(['me@gmail.com'])
const inZip = (files: ZipFile[]) => {
  writeFileSync(join(dir, 'takeout-1.zip'), zip(files))
  return openTakeout(dir)
}
const keep = (...files: ZipFile[][]) => readKeep(inZip(files.flat()).keep, { own })
const file = (name: string, data: string | Buffer): ZipFile => ({ name: `Takeout/Drive/${name}`, data })
const drive = (...files: ZipFile[]) => readDrive(inZip(files).drive, { own })
const bodyOf = (name: string, data: string | Buffer) => drive(file(name, data)).notes![0]?.body
/** Never a real one. */
const KEY = `sk-${'a1b2'.repeat(8)}`

// Google Keep

test('reads notes and lists from Keep, with labels, dates and archived ones', () => {
  const batch = keep(
    keepNote('Trip', { title: 'Trip', textContent: 'Ask ada@orbit.example\n\nand me@gmail.com', labels: [{ name: 'Travel' }, { name: 'Ideas' }], annotations: [{ source: 'WEBLINK', url: 'https://orbit.example/map' }, { url: 'javascript:alert(1)' }], sharees: [{ email: 'Bo@demo.example', isOwner: false }], attachments: [{ filePath: 'a.jpg' }] }),
    keepNote('Shopping', { title: 'Shopping', isArchived: true, createdTimestampUsec: usec('2024-01-01T00:00:00Z'), listContent: [{ text: 'Milk', isChecked: true }, { text: 'Bread', isChecked: false }] }),
    keepNote('2024', { textContent: 'First line\nSecond line', createdTimestampUsec: usec('2023-01-01T00:00:00Z') }),
  )
  const find = (title: string) => batch.notes!.find((n) => n.title === title)
  expect(batch.notes).toHaveLength(3)
  expect(find('Trip')).toMatchObject({ source: 'google-keep', path: 'Travel, Ideas', createdAt: '2025-01-01T10:00:00.000Z', editedAt: '2025-02-01T10:00:00.000Z', mentions: ['bo@demo.example', 'ada@orbit.example'] })
  expect(find('Trip')!.body).toBe('Ask ada@orbit.example\n\nand me@gmail.com\n\n- https://orbit.example/map')
  expect(find('Shopping')).toMatchObject({ body: '- [x] Milk\n- [ ] Bread', path: 'Archive' })
  expect(find('First line')).toMatchObject({ body: 'Second line' })
  expect(batch.remarks![0]).toBe('1 of them are lists, and 1 are archived. 1 pictures and recordings in them are not kept')
})

test('leaves out what is in the trash, empty, broken or no note', () => {
  const batch = keep(
    keepNote('a', { title: 'Gone', isTrashed: true }), keepNote('b', {}), keepNote('c', { title: 'x', createdTimestampUsec: 'soon', userEditedTimestampUsec: 0 }),
    [{ name: 'Takeout/Keep/d.html', data: '' }, { name: 'Takeout/Keep/d.json', data: '{"title":' }, { name: 'Takeout/Keep/e.json', data: 'null' }, { name: 'Takeout/Keep/Labels.txt', data: 'Travel' }],
  )
  expect(batch.notes).toEqual([])
  expect(batch.skipped).toEqual({ 'in the trash': 1, empty: 1, 'not a note, or one that could not be read': 3 })
})

test("finds Keep's folder in another language, and takes no other one for it", () => {
  const german = keepNote('a', { title: 'x' }).map((f) => ({ ...f, name: f.name.replace('/Keep/', '/Google Notizen/') }))
  const other: ZipFile[] = [{ name: 'Takeout/Chrome/History.json', data: '{}' }, { name: 'Takeout/Chrome/Settings.json', data: '{}' }, { name: 'Takeout/Chrome/Bookmarks.html', data: '' }]
  expect(inZip([...german, ...other]).keep.map((e) => e.name)).toEqual(['Takeout/Google Notizen/a.json'])
})

test('two notes of the same moment stay two', () => {
  const batch = keep(keepNote('a', { title: 'One' }), keepNote('b', { title: 'Two' }))
  expect(new Set(batch.notes!.map((n) => n.id)).size).toBe(2)
})

// Google Drive

test('reads headings, lists, links and tables from a Word file, and not what was deleted', () => {
  const body = [
    para('Orbit plan', 'Title'), para('Contents 1', 'TOC1'), para('Goals', 'Heading2'),
    `<w:p><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr><w:tabs><w:tab w:val="left"/></w:tabs></w:pPr><w:r><w:t>Ship &amp; sell</w:t></w:r></w:p>`,
    `<w:p><w:r><w:t xml:space="preserve">See </w:t></w:r><w:hyperlink r:id="r1"><w:r><w:t>the site</w:t></w:r></w:hyperlink><w:r><w:t xml:space="preserve"> or </w:t></w:r><w:hyperlink r:id="r2"><w:r><w:t>Ada</w:t></w:r></w:hyperlink><w:del><w:r><w:t>old words</w:t></w:r></w:del></w:p>`,
    `<mc:AlternateContent><mc:Choice>${para('In a box')}</mc:Choice><mc:Fallback>${para('In a box')}</mc:Fallback></mc:AlternateContent>`,
    wordTable([['Name', 'Role'], ['Ada', 'Founder']]),
  ].join('')
  const batch = drive(file('Work/Plans/Orbit.docx', docx(body, { r1: 'https://orbit.example/a', r2: 'mailto:ada@orbit.example?subject=x' }, [{ name: 'word/comments.xml', data: para('a comment') }])))
  expect(batch.notes).toMatchObject([{ source: 'google-drive', title: 'Orbit', path: 'Work / Plans', mentions: ['ada@orbit.example'] }])
  expect(batch.notes![0].body).toBe('# Orbit plan\n\n## Goals\n\n- Ship & sell\n\nSee [the site](https://orbit.example/a) or Ada (ada@orbit.example)\n\nIn a box\n\n| Name | Role |\n| --- | --- |\n| Ada | Founder |')
})

test('reads tables with dates, and only the head of a big one', () => {
  const rows = Array.from({ length: 80 }, (_, i) => [`Row ${i + 1}`, `<c><v>${i}</v></c>`])
  const body = bodyOf('Budget.xlsx', xlsx({ Costs: [['What', 'When', 'Much'], ['Desk', '<c s="1"><v>46082</v></c>', '<c><v>0.30000000000000004</v></c>'], ['', '<c t="b"><v>1</v></c>', '<c t="inlineStr"><is><t>inline</t></is></c>']], Empty: [], Long: rows }))
  expect(body).toContain('## Costs\n\n| What | When | Much |\n| --- | --- | --- |\n| Desk | 2026-03-01 | 0.3 |\n|  | yes | inline |')
  expect(body).toContain('| Row 50 | 49 |')
  expect(body).not.toContain('Row 51')
  expect(body).toContain('(30 more rows only in the file)')
  expect(body).not.toContain('Empty')
})

test('reads slides, CSV with semicolons, Markdown, web pages and old encodings', () => {
  const slide = (text: string) => `<p:sld><a:p><a:r><a:t>${text}</a:t></a:r><a:fld type="slidenum"><a:t>9</a:t></a:fld></a:p></p:sld>`
  const pptx = zip([{ name: 'ppt/presentation.xml', data: '' }, { name: 'ppt/slides/slide10.xml', data: slide('End') }, { name: 'ppt/slides/slide2.xml', data: slide('Start') }])
  expect(bodyOf('Deck.pptx', pptx)).toBe('## Slide 2\n\nStart\n\n## Slide 10\n\nEnd')
  expect(bodyOf('a.csv', 'Name;Town\nAda;"Bonn; Rhein"\n')).toBe('| Name | Town |\n| --- | --- |\n| Ada | Bonn; Rhein |')
  expect(bodyOf('a.md', '# Hi\n\n| a | b |\n|---|---|\n| 1 | 2 |\n')).toBe('# Hi\n\n| a | b |\n| --- | --- |\n| 1 | 2 |')
  expect(bodyOf('a.html', '<title>t</title><script>evil()</script><p>Hello <b>you</b></p>')).toBe('Hello **you**')
  expect(bodyOf('a.txt', Buffer.from('Gr\xfc\xdfe', 'latin1'))).toBe('Grüße')
  expect(bodyOf('a.txt', Buffer.from('\ufeffHallo', 'utf16le'))).toBe('Hallo')
})

test('takes the date from the export, and never one that is still to come', () => {
  const dates = drive({ ...file('a.txt', 'One'), at: new Date('2019-07-04T15:30:00Z') }, { ...file('b.txt', 'Two'), at: new Date('2090-01-01T00:00:00Z') }).notes!.map((n) => n.editedAt!)
  expect(dates[0]).toBe('2019-07-04T15:30:00.000Z')
  expect(Date.parse(dates[1])).toBeLessThanOrEqual(Date.now())
})

test('says what it left out and why, by count', () => {
  const batch = drive(
    file('a.jpg', 'x'), file('b.mp4', 'x'), file('c.pdf', 'x'), file('d.zip', 'x'), file('e.psd', 'x'), file('f.odt', 'x'), file('g.sql', 'x'), file('h', 'x'),
    file('broken.docx', 'no zip'), file('picture only.docx', docx('<w:p/>')), file('one.txt', 'Same words'), file('two.txt', 'Same words'), file('Trash/old.txt', 'Old'), file('binary.txt', 'a\0b'),
  )
  expect(batch.notes!.map((n) => n.title)).toEqual(['one'])
  expect(batch.skipped).toEqual({
    'picture, video or sound': 2, "PDF, whose text this command can't read": 1, 'archive, which is not opened': 1, 'design file': 1, 'other office format (as .docx, .xlsx or .pptx it can be read)': 1,
    'database, program or code': 1, 'another kind of file': 1, 'damaged, locked with a password, or not what its name says': 2, 'no text in it': 1, 'the same text as another one': 1, 'in the trash': 1,
  })
})

test('a hostile document can neither fill the memory nor write anywhere', () => {
  const bomb = (size?: number) => zip([{ name: 'word/document.xml', data: Buffer.alloc(40 * 1024 * 1024, 'a'), size }])
  const batch = drive(
    file('bomb.docx', bomb()), file('liar.docx', bomb(100)), file('../../../escaped.txt', 'Just a name'), file('deep.docx', docx('<w:tbl><w:tr><w:tc>'.repeat(5000) + para('x'))),
    file('wide.xlsx', zip([{ name: 'xl/workbook.xml', data: '<sheet name="a" r:id="r"/>' }, { name: 'xl/_rels/workbook.xml.rels', data: '<Relationship Id="r" Target="s.xml"/>' }, { name: 'xl/s.xml', data: '<row><c r="ZZZZZZZ1"><v>1</v></c></row>' }])),
  )
  expect(batch.notes!.map((n) => n.title)).toEqual(['escaped'])
  expect(batch.skipped['damaged, locked with a password, or not what its name says']).toBe(2)
  expect(readdirSync(dir)).toEqual(['takeout-1.zip'])
  expect(existsSync(join(dir, '../../../escaped.txt'))).toBe(false)
})

// Secrets

test('files that keep passwords or keys are left out whole, by name or by what is in them', () => {
  for (const name of ['.env', 'server.env.local', 'id_rsa', 'key.pem', 'vault.kdbx', 'Passwords.xlsx', 'Private/my_passwords.txt', 'Chrome Passwords.csv', 'recovery-codes.txt', 'codes.otpauth_migration', 'Seed phrase.docx', 'AWS credentials.csv'])
    expect([name, namedCredentials(name)]).toEqual([name, true])
  for (const name of ['Plan.docx', 'Keynote speech.docx', 'Compass.txt', 'The secret garden.docx', 'Environment.csv', 'Monkey.txt']) expect([name, namedCredentials(name)]).toEqual([name, false])
  const logins = [['Site', 'User', 'Password'], ['orbit.example', 'ada', 'sunshine'], ['demo.example', 'bo', 'rainbow'], ['x.example', 'cy', 'thunder']]
  const batch = drive(
    file('Passwords.txt', 'x'), file('export.csv', logins.map((r) => r.join(',')).join('\n')), file('list.docx', docx(para('For the team') + wordTable(logins))),
    file('settings.txt', ['DB_PASSWORD=sunshine', `API_KEY=${KEY}`, 'AUTH_TOKEN=rainbow1', 'MAIL_SECRET=thunder', 'S3_SECRET=lightning', 'PORT=80'].join('\n')),
    file('note.txt', '-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----'),
  )
  expect(batch.notes).toEqual([])
  expect(batch.skipped).toEqual({ 'named like a file with passwords or keys': 1, 'passwords, keys or codes and hardly anything else': 4 })
  expect(keep(keepNote('a', { title: 'Bank', textContent: 'Backup codes\n12345678\n87654321\n11223344' })).skipped).toEqual({ 'passwords, keys or codes and hardly anything else': 1 })
})

const story = 'We met in Bonn to talk about the new office and who would like to move there next year.'
test('a secret in the middle of a document is cut out, and the rest stays', () => {
  const body = bodyOf('Office.docx', docx(para(story) + wordTable([['Floor', '3'], ['Wifi password', 'sunshine']]) + para(`Use ${KEY} for the demo`) + para('Password') + para('rainbow')))
  expect(body).toBe(`${story}\n\n| Floor | 3 |\n| --- | --- |\n| Wifi password | [secret] |\n\nUse [secret] for the demo\n\nPassword\n\n[secret]`)
  // Without a header, the first row can be one already.
  expect(bodyOf('Rooms.docx', docx(para(story) + wordTable([['Door password', 'thunder'], ['Floor', '3']])))).not.toContain('thunder')
  const sheet = bodyOf('People.xlsx', xlsx({ a: [[story], ['Name', 'Town', 'Password'], ['Ada', 'Bonn', 'sunshine'], ['Bo', 'Rome', 'rainbow']] }))
  expect(sheet).toContain('| Bo | Rome | [secret] |')
  expect(sheet).not.toMatch(/sunshine|rainbow/)
})

// The command, from the export to the database

const folder = (changed = '') => {
  const path = join(dir, 'export')
  mkdirSync(path, { recursive: true })
  writeFileSync(join(path, 'takeout-1.zip'), zip([
    ...keepNote('a', { title: `Trip ${KEY}`, textContent: `Zebra ${story}${changed}`, labels: [{ name: `L ${KEY}` }] }),
    file(`Work ${KEY}/Plan ${KEY}.docx`, docx(para(`${story} Ask ada@orbit.example, not adam@orbit.example. ${KEY}${changed}`))),
    { name: 'Takeout/Google Photos/a/b.json', data: '{}' }, { name: 'Takeout/My Activity/Search/MyActivity.html', data: 'zebra' },
  ]))
  return path
}
const SOURCES = ['google-keep', 'google-drive']
async function run(db: Db, changed = '') {
  const out = join(dir, 'device')
  await main([folder(changed)], dir, out)
  return SOURCES.map((s) => join(out, `${s}.jsonl`)).map((path) => importFile(db, detectSource(path), path, { account: 'me@orbit.example' }).added.notes)
}

test('a label "private" in Keep keeps a note private, also in a file from before labels were looked at', () => {
  const db = openDb(':memory:')
  const read = (...labels: string[]) => keep(keepNote('a', { title: 'Shed', labels: labels.map((name) => ({ name })) }))
  const kept = () => db.prepare('SELECT ai_private AS private FROM notes').all().map((n) => n.private)
  expect(read('Ideas', 'Private').notes![0].private).toBe(true)
  expect(read('Private equity').notes![0].private).toBe(false)
  const mine = { account: 'me@orbit.example' }
  importBatch(db, read('Ideas'), mine)
  expect(kept()).toEqual([0])
  const old = read('Ideas', 'Private')
  importBatch(db, { ...old, notes: old.notes!.map(({ private: _, ...n }) => n) }, mine)
  expect(kept()).toEqual([1])
  importBatch(db, read('Ideas'), mine)
  expect(kept()).toEqual([0])
  db.close()
})

test('a dry run writes nothing and prints nothing private', async () => {
  await main([folder(), '--dry-run'], dir, join(dir, 'device'))
  expect(existsSync(join(dir, 'device'))).toBe(false)
  expect(printed.join('\n')).toMatch(/Google Keep\n {2}1 notes[^]*Google Drive\n {2}1 notes[^]*1 docx/)
  expect(printed.join('\n')).not.toMatch(/zebra|plan|trip|ada|bonn|takeout-1/i)
})

test('imports once, updates on a second time, links by exact address, and no secret is written anywhere', async () => {
  const db = openDb(':memory:')
  importBatch(db, { people: [{ source: 'x', id: '1', name: 'Ada', email: 'ada@orbit.example' }, { source: 'x', id: '2', name: 'Ada Two', email: 'ada2@orbit.example' }], messages: [], skipped: {} })
  expect(await run(db)).toEqual([1, 1])
  const rows = () => db.prepare("SELECT id, scope, title, body, props FROM notes WHERE scope <> 'world' ORDER BY id").all() as { id: number; body: string; props: string }[]
  const first = rows()
  for (const f of readdirSync(join(dir, 'device'))) {
    expect([f, statSync(join(dir, 'device', f)).mode & 0o777]).toEqual([f, 0o600])
    expect(readFileSync(join(dir, 'device', f), 'utf8')).not.toContain(KEY)
  }
  expect(JSON.stringify(first)).not.toContain(KEY)
  expect(db.prepare('SELECT p.name FROM note_people JOIN people p ON p.id = person_id').all()).toEqual([{ name: 'Ada' }])
  expect(first.map((n) => n.props).join()).not.toContain('private')
  // What you change stays, and only the text is new.
  db.exec("UPDATE notes SET props = json_set(props, '$.mine', 1) WHERE scope = 'google-keep'")
  expect(await run(db, ' And more.')).toEqual([0, 0])
  expect(rows().map((n) => n.id)).toEqual(first.map((n) => n.id))
  expect(rows().every((n) => n.body.includes('And more.'))).toBe(true)
  expect(rows()[0].props).toContain('"mine":1')
  // Nothing left for scrub, and ids are not taken for keys.
  expect(scrub(db, true).notes).toBe(0)
  // One stored before a rule existed is cut out.
  const { props } = rows()[1]
  db.prepare("UPDATE notes SET title = ?1, body = ?1, props = json_set(props, '$.path', ?1) WHERE scope = 'google-drive'").run(`Use ${KEY}`)
  expect(scrub(db, true).notes).toBe(1)
  expect(rows()[1]).toMatchObject({ title: 'Use [secret]', body: 'Use [secret]' })
  expect(JSON.parse(rows()[1].props)).toEqual({ ...JSON.parse(props), path: 'Use [secret]' })
  db.close()
})

test('--since leaves out what was not edited since, and an unzipped export works too', async () => {
  const path = join(dir, 'open/Takeout/Keep')
  mkdirSync(path, { recursive: true })
  for (const f of [...keepNote('a', { title: 'New' }), ...keepNote('b', { title: 'Old', userEditedTimestampUsec: usec('2020-01-01T00:00:00Z') })]) writeFileSync(join(path, f.name.split('/').at(-1)!), f.data)
  await main([join(dir, 'open'), '--since', '2025-01-01', '--dry-run'], dir, dir)
  expect(printed.join('\n')).toMatch(/1 notes[^]*left out 1: not edited since --since/)
})

// What the title says about the text

const kept = (title: string, more: object) => { const [n] = keep(keepNote('a', { title, ...more })).notes!; return n && `${n.title}\n${n.body}` }
const list = (...texts: string[]) => ({ listContent: texts.map((text) => ({ text, isChecked: false })) })
test.each([
  ['Wifi password', { textContent: 'hunter22' }, /hunter22/],
  ['', { textContent: 'Netflix password\nsunshine9' }, /sunshine9/],
  ['Passwords', list('netflix sunshine9', 'gmail rainbow7', 'bank thunder3'), /sunshine9|rainbow7|thunder3/],
  ['PIN', { textContent: '4821' }, /4821/],
  ['Bank PIN', { textContent: '4821' }, /4821/],
  ['Backup codes', list('1234 5678', 'ab12-cd34'), /5678|cd34/],
])('Keep: a secret under the title "%s" is never kept', (title, note, secret) => expect(kept(title, note) ?? '').not.toMatch(secret))
test.each([
  ['Password manager comparison', { textContent: 'The first one costs 3 dollars a month and syncs everywhere.\nThe second is free' }],
  ['The key to pasta', { textContent: 'salt' }],
  ['Trip', list('Milk', 'Room 4821')],
])('Keep: "%s" keeps its text', (title, note) => {
  expect(kept(title, note)).not.toContain('[secret]')
  expect(kept(title, note)).toContain(title)
})

test('of two notes with the same text, one private is enough', () => {
  const twins = (first: object, second: object) => keep(keepNote('a', { title: 'Shed', textContent: 'Behind the house', ...first }), keepNote('b', { title: 'Shed', textContent: 'Behind the house', createdTimestampUsec: usec('2024-01-01T00:00:00Z'), ...second })).notes!
  const hidden = { labels: [{ name: 'Private' }] }
  for (const [a, b] of [[hidden, {}], [{}, hidden]]) expect(twins(a, b)).toMatchObject([{ private: true }])
  expect(twins({}, {})).toMatchObject([{ private: false }])
})

test('numbers in a table keep all their digits', () => {
  const body = bodyOf('a.xlsx', xlsx({ One: [['Id', 'Sum'], ['<c><v>1234567890123</v></c>', '<c><v>0.30000000000000004</v></c>'], ['<c><v>123456789012345</v></c>', '<c><v>1234567.891</v></c>']] }))
  expect(body).toContain('| 1234567890123 | 0.3 |')
  expect(body).toContain('| 123456789012345 | 1234567.891 |')
})

test('a key at the end of a long cell is not cut in half', () => {
  const body = bodyOf('a.csv', `Name,Text\nAda,${'word '.repeat(57)}${KEY}\n`)
  expect(body).not.toContain(KEY.slice(0, 10))
})

test('says how many sheets and slides are missing', () => {
  const sheets = Object.fromEntries(Array.from({ length: 23 }, (_, i) => [`S${i + 1}`, [['a', 'b'], ['1', '2']]]))
  expect(bodyOf('a.xlsx', xlsx(sheets))).toContain('(3 more sheets only in the file)')
  const slides = Array.from({ length: 502 }, (_, i) => ({ name: `ppt/slides/slide${i + 1}.xml`, data: '<p:sld><a:p><a:r><a:t>x</a:t></a:r></a:p></p:sld>' }))
  expect(bodyOf('a.pptx', zip([{ name: 'ppt/presentation.xml', data: '' }, ...slides]))).toContain('(2 more slides only in the file)')
})
