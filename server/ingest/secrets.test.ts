// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vitest'
import { openDb, type Db } from '../db.ts'
import { importBatch, runRules } from './pipeline.ts'
import { pack, scrub } from './scrub.ts'
import { hideSecrets } from './secrets.ts'

// Put together here, so that no scanner takes this file for a leak. All of them are made up.
const hex = '4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318'
const long = 'Ab3dEf6hIj9kLmN2pQrStUv5xYz8'
const seed = 'abandon ability able about above absent absorb abstract absurd abuse access accident'

test.each([
  ['sk-' + 'proj-' + long, long], ['ghp_' + long, long], ['xoxb-' + '123456789012-' + long, long], ['AKIA' + 'ABCDEFGHIJKLMNOP', 'ABCDEFGHIJ'],
  ['AIza' + 'SyA' + long + 'abcd', long], ['eyJhbGciOiJIUzI1.eyJzdWIiOiIx' + '.abc', 'eyJzdWI'], ['12345678:AA' + long + 'xyz', long],
  ['https://hooks.slack.com/services/' + 'T00000000/B00000000/' + long, long],
  ['-----BEGIN OPENSSH PRIVATE KEY-----\nabc\ndef\n-----END OPENSSH PRIVATE KEY-----', 'abc'],
  ['-----BEGIN PRIVATE KEY-----\ncut off here', 'cut off'],
  ['here you go ' + hex, hex], ['0x' + hex, hex], ['nsec1' + 'q'.repeat(58), 'qqqq'], ['[' + Array(64).fill('17').join(', ') + ']', '17, 17'],
  [seed, 'absorb'], [seed.split(' ').map((w, i) => `${i + 1}. ${w}`).join('\n'), 'absorb'], ['Seed: ' + seed.toUpperCase(), 'ABSORB'],
  ['password: hunter2', 'hunter2'], ['Password = correct', 'correct'], ['PW: abc', 'abc'], ['pass word is Sommer2024', 'Sommer'], ['the password for the wifi is blue42horse', 'blue42'],
  ['wifi password\nblue42horse', 'blue42'], ['Password:\n  letmein', 'letmein'], ['**Password:** `letmein`', 'letmein'], ['WLAN-Passwort: geheim', 'geheim'], ['contraseña: secreto', 'secreto'],
  ['mot de passe : bonjour', 'bonjour'], ['пароль: привет', 'привет'], ['密码：abc123', 'abc123'],
  ['API key: 12ab', '12ab'], ['client_secret="abcdefg"', 'abcdefg'], ['DATABASE_PASSWORD=abc', '=abc'], ['STRIPE_SECRET_KEY: abcdef', 'abcdef'], ['user/pass: admin/admin', 'admin/admin'],
  ['postgres://app:s3cret@db.test/x', 's3cret'], ['https://a.test/reset?token=abcdef123&x=1', 'abcdef123'], ['https://zoom.test/j/1?pwd=abcdef', 'abcdef'],
  ['door code is 4821', '4821'], ['PIN: 48 21', '48 21'], ['cvv: 123', '123'], ['4242 4242 4242 4242', '4242'], ['Hunter2!xyz', 'Hunter2'], ['my mail is a@b.test\nHunter2!xyz', 'Hunter2'],
  // What people paste into Slack
  ['xoxd-' + 'abcdefghij%2Bklmnop%2F' + long + '%3D%3D', long], ['https://hooks.slack.com/triggers/' + 'T00000000/123/' + long, long], ['<https://share.1password.com/s#' + long + '|the login>', long],
  ['Authorization: Bearer ' + long, long], ['curl -s -u admin:letmein https://a.test', 'letmein'], ['user: ada\npass: hunter2!', 'hunter2'], ['*Login:* ada@orbit.test / `Tulip99!`', 'Tulip99'],
  // Several words, quotes, and nothing in between
  ['Password: correct horse battery staple', 'staple'], ['Passwort: blauer hund', 'hund'], ['password: "abc def ghi"', 'ghi'], ['password is: "blue sky 99"', '99'], ['the password is "blue sky 99", I think', 'sky'], ['Kennwort lautet „blauer Himmel“', 'Himmel'],
  ['Password:\ncorrect horse battery staple\nBye', 'staple'], ['pw hunter2', 'hunter2'], ['password hunter2', 'hunter2'], ['login ada@x.test pw hunter2', 'hunter2'], ['wifi password Tulip!99 for you', 'Tulip'], ['pw 48213377', '48213377'],
  ['https://user:pa/ss@h.test/x', 'ss@'], ['postgres://app:p@ss/w0rd@db.test/x', 'w0rd'],
])('hides the secret in %j', (text, secret) => {
  expect(hideSecrets(text)).not.toContain(secret)
  expect(hideSecrets(text)).toContain('[secret]')
  expect(hideSecrets(hideSecrets(text))).toBe(hideSecrets(text))
})

test('keeps what is written around it', () => {
  expect(hideSecrets('Hi Ada, the wifi password is blue42horse, see you at 8')).toBe('Hi Ada, the wifi password is [secret] see you at 8')
  expect(hideSecrets('password: "abc def ghi", see you')).toBe('password: "[secret]", see you')
  expect(hideSecrets('Password: correct horse battery staple. See you at 8')).toBe('Password: [secret]. See you at 8')
  expect(hideSecrets('https://user:pa/ss@h.test/x')).toBe('https://user:[secret]@h.test/x')
  expect(hideSecrets('https://a.test/x?token=abcdef&page=2')).toBe('https://a.test/x?token=[secret]&page=2')
})

test.each([
  'the password is wrong', 'I forgot my password again, can you reset it?', 'did you change the password to something better?', 'We build passwordless login', 'the key is to be patient', 'our token launches in 2026',
  'the secret to good pasta is salt', 'tokens: we have many', 'Call me at +49 170 1234567', 'IBAN and price: 12,500.00 EUR', 'See https://solscan.io/tx/' + '5'.repeat(20) + 'aB'.repeat(33), 'https://etherscan.io/tx/0x' + hex,
  'tx hash: 0x' + hex, 'My address is 0x52908400098527886E0F7030069857D2E4169EE7', 'I will not be able to come because this is just a very long day and we have to work', 'iPhone15Pro', 'ok!!!', 'order 1234567890123456',
  'Meeting at 10:30 on 2026-12-30', 'https://a.test/watch?v=abcdefg123&t=10', 'a.berg+news@mail.test', 'code review at 4', '#Web3Summit2026!', 'password: ****', '[Sub](https://a.test/6)',
  'Login: Ada / Bruno', 'boarding pass: gate 12', 'pass: Ada and Bo both did', 'bearer of good news and responsibilities', 'user: ada, 12:30 works', 'We use share.1password.com for that', 'basic understanding of accounting', 'Account: Orbit / renewal in May',
  'I use a password manager, LastPass or 1Password', 'my password LastPass made is long', 'the password 1Password made for me', 'password managers are great', 'Send the password ada@x.test asked for', 'the password is "wrong"', 'It said the password is "not long enough"',
  'which password did you use in 2024?', 'password reset by Friday please', 'I changed the pw again', 'see https://a.test:8080/people/ada@x.test', 'https://a.test/@ada:x@b.test', 'version 2 of the password page', 'the passwords in chapter 3 are examples',
])('leaves %j alone', (text) => expect(hideSecrets(text)).toBe(text))

test('is quick on long and hostile text', () => {
  const started = performance.now()
  for (const piece of ['password ', 'a:', 'key=', '1, ', 'able ', 'A_', 'https://', '[1,', '4242 ', 'x'.repeat(9), 'pass: ', 'login: a/', 'curl -u ', 'bearer ', 'sk-', 'a-', 'password is "', 'password: a ', 'pw ', 'a://b:', '"', 'password: "a']) hideSecrets(piece.repeat(20_000))
  expect(performance.now() - started).toBeLessThan(4_000)
})

test('an import never stores a secret, in no table and not in the search index', () => {
  const db = openDb(':memory:')
  importBatch(db, {
    people: [{ source: 'x', id: 'a', name: 'Ada' }], skipped: {},
    messages: [{ source: 'x', id: '1', personId: 'a', fromMe: false, body: 'The password: hunter2, bye', sentAt: '2026-01-01T00:00:00Z' }],
    // A title and the name in an invitation are all the text of a meeting that is kept.
    events: [{ source: 'z', id: 'e', kind: 'meeting', title: 'Demo, password: hunter2', startsAt: '2026-01-01T00:00:00Z', others: 1, people: [{ handle: 'bo@x.test', name: 'Bo, pw: hunter2', counts: true }] }],
    notes: [{ source: 'y', id: '1', title: 'Wifi pw: hunter2', body: 'password: hunter2', createdAt: '2026-01-01T00:00:00Z' }],
  })
  runRules(db)
  expect(JSON.stringify([db.prepare('SELECT * FROM messages').all(), db.prepare('SELECT * FROM notes').all(), db.prepare('SELECT * FROM events').all(), db.prepare('SELECT * FROM people').all()])).not.toContain('hunter2')
  expect(db.prepare("SELECT count(*) AS n FROM messages_fts WHERE messages_fts MATCH 'hunter2'").get()).toEqual({ n: 0 })
  expect(db.prepare('SELECT title FROM events').get()).toEqual({ title: 'Demo, password: [secret]' })
  expect(db.prepare("SELECT email FROM people WHERE source = 'z'").get()).toEqual({ email: 'bo@x.test' })
})

test('a page from Notion: no secret is stored, scrubbing cuts out one that was, and its link, id and people stay', () => {
  const db = openDb(':memory:')
  const id = '0f1e2d3c-4b5a-4968-8776-655443322110'
  const url = `https://www.notion.so/${id.replaceAll('-', '')}`
  const importIt = () => importBatch(db, {
    people: [{ source: 'notion', id: 'ada@x.example', name: 'Ada, pw: hunter2', email: 'ada@x.example', role: 'Role, password: hunter2', company: 'Orbit, password: hunter2' }], messages: [], skipped: {},
    notes: [{ source: 'notion', id, title: 'Wifi, pw: hunter2', body: 'password: hunter2', path: 'Home / Wifi, password: hunter2', url, createdAt: '2026-01-01T00:00:00Z', editedAt: '2026-01-02T00:00:00.000Z', mentions: ['ada@x.example'] }],
  })
  const all = () => ['people', 'notes', 'facts', 'note_people'].map((t) => db.prepare(`SELECT * FROM ${t}`).all())
  expect(importIt().notes).toBe(1)
  const clean = all()
  expect(JSON.stringify(clean)).not.toContain('hunter2')
  expect(JSON.parse((clean[1][0] as any).props)).toEqual({ imported_id: id, edited: '2026-01-02T00:00:00.000Z', url, path: 'Home / Wifi, password: [secret]' })
  expect(clean[3]).toHaveLength(1)
  // As if it had been stored before a rule for it existed.
  db.exec("UPDATE notes SET title = replace(title, '[secret]', 'hunter2'), body = replace(body, '[secret]', 'hunter2'), props = replace(props, '[secret]', 'hunter2')")
  db.exec("UPDATE people SET name = replace(name, '[secret]', 'hunter2'), role = replace(role, '[secret]', 'hunter2'), company = replace(company, '[secret]', 'hunter2')")
  expect(scrub(db, true)).toMatchObject({ notes: 1, people: 1 })
  expect(all()).toEqual(clean)
  expect(importIt().notes).toBe(0)
  expect(all()).toEqual(clean)
})

test('scrubbing covers everything an import from Slack stores', () => {
  const db = openDb(':memory:')
  db.exec(`INSERT INTO people (id, name, source, external_id, role) VALUES (1, 'Ada', 'slack', 'T1:U1', 'pw: hunter2');
    INSERT INTO groups (id, source, external_id, name) VALUES (1, 'slack', 'T1:C1', '#ops password: hunter2 (Orbit)');
    INSERT INTO messages (person_id, channel, external_id, group_id, thread_at, body, clean_body, sent_at) VALUES (1, 'slack', '1', 1, '2026-01-01', 'user: ada\npass: hunter2!', 'pass: hunter2!', '2026-01-01');`)
  scrub(db, true)
  const all = ['people', 'groups', 'messages'].map((t) => db.prepare(`SELECT * FROM ${t}`).all())
  expect(JSON.stringify(all)).not.toContain('hunter2')
  expect(all[2]).toMatchObject([{ external_id: '1', thread_at: '2026-01-01' }])
})

test('scrubbing cleans what was stored before, everywhere, and finds nothing the second time', () => {
  const db = openDb(':memory:')
  db.exec(`INSERT INTO people (id, name, props) VALUES (1, 'Ada', '{"wifi":"password: hunter2","tags":["a"]}');
    INSERT INTO messages (id, person_id, channel, body, clean_body, sent_at) VALUES (1, 1, 'x', 'password: hunter2', 'password: hunter2', '2026-01-01'), (2, 1, 'x', 'all good', 'all good', '2026-01-01');
    INSERT INTO facts (person_id, message_id, kind, value, origin) VALUES (1, 1, 'need', 'pw: hunter2', 'm'), (1, 1, 'need', 'pw: hunter22', 'm');
    INSERT INTO insights (title, body, score) VALUES ('t', 'password: hunter2', 1);
    INSERT INTO events (source, external_id, kind, title, starts_at) VALUES ('z', 'e', 'meeting', 'Demo, password: hunter2', '2026-01-01'), ('z', 'c', 'call', NULL, '2026-01-01');
    INSERT INTO chats VALUES (1, 'password: hunter2', 1);
    INSERT INTO chat_messages (chat_id, role, parts, created_at) VALUES (1, 'user', '[{"type":"text","text":"password: hunter2"}]', 1);`)
  expect(scrub(db, false)).toMatchObject({ messages: 1, facts: 2, events: 1 })
  expect(db.prepare('SELECT body FROM messages WHERE id = 1').get()).toEqual({ body: 'password: hunter2' })
  scrub(db, true)
  const all = ['people', 'messages', 'facts', 'insights', 'chats', 'chat_messages', 'events'].map((t) => db.prepare(`SELECT * FROM ${t}`).all())
  expect(JSON.stringify(all)).not.toContain('hunter2')
  expect(all.map((rows) => rows.length)).toEqual([1, 2, 1, 1, 1, 1, 2])
  expect(JSON.parse((all[0][0] as any).props)).toEqual({ wifi: 'password: [secret]', tags: ['a'] })
  expect(Object.values(scrub(db, false)).every((n) => n === 0)).toBe(true)
})

test('scrubbing leaves nothing in the file next to the database while something else has it open', () => {
  const dir = mkdtempSync(join(tmpdir(), 'brain-'))
  const path = join(dir, 'brain.db')
  const db = new DatabaseSync(path)
  // As outside of Docker, where this matters.
  db.exec('PRAGMA journal_mode = WAL; CREATE VIRTUAL TABLE messages_fts USING fts5(body); CREATE VIRTUAL TABLE documents_fts USING fts5(body); CREATE TABLE t (body TEXT)')
  db.exec("INSERT INTO t VALUES ('hunter2hunter2')")
  const other = new DatabaseSync(path)
  other.prepare('SELECT * FROM t').all()
  db.exec("PRAGMA secure_delete = ON; UPDATE t SET body = '[secret]'")
  const left = () => ['', '-wal'].map((end) => readFileSync(path + end).includes('hunter2hunter2'))
  expect(left()).toContain(true)
  expect(pack(db as Db)).toBe(true)
  expect(left()).toEqual([false, false])
  // One that is still reading an old version holds it back, and then we say so.
  db.exec('PRAGMA busy_timeout = 0')
  const reading = other.prepare('SELECT * FROM t').iterate()
  reading.next()
  db.exec("INSERT INTO t VALUES ('more')")
  expect(pack(db as Db)).toBe(false)
  other.close()
  db.close()
  rmSync(dir, { recursive: true })
})

test('a link found by the rules keeps the whole marker, so scrubbing again finds nothing', () => {
  const db = openDb(':memory:')
  importBatch(db, {
    people: [{ source: 'x', id: 'a', name: 'Ada' }], skipped: {},
    messages: [{ source: 'x', id: '1', personId: 'a', fromMe: false, body: 'see https://a.test/x?token=abcDEF123456&page=2 [and this](https://b.test/y)', sentAt: '2026-01-01T00:00:00Z' }],
  })
  runRules(db)
  const links = db.prepare("SELECT value FROM facts WHERE kind = 'link' ORDER BY value").all().map((r) => r.value)
  expect(links).toEqual(['https://a.test/x?token=[secret]&page=2', 'https://b.test/y'])
  expect(Object.values(scrub(db, false)).every((n) => n === 0)).toBe(true)
})
