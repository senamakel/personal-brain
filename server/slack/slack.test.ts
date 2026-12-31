// @vitest-environment node
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { setSource } from '../ai/access.ts'
import { openDb, type Db } from '../db.ts'
import { chatList, leftOut, main as device } from '../device/cli.ts'
import { makeContacts } from '../device/fixtures.ts'
import { buildDocuments } from '../documents/build.ts'
import { runLlm, runRules } from '../ingest/pipeline.ts'
import { importFile } from '../ingest/record.ts'
import { detectSource } from '../ingest/sources/index.ts'
import { checkToken } from './api.ts'
import { main, tokensOf } from './cli.ts'
import { comet, fakeSlack, orbit, say, TOKEN, TOKEN_2, ts, type Team } from './fixtures.ts'
import { fromMrkdwn } from './mrkdwn.ts'

let home: string
let dir: string
let db: Db
let printed: string[]
let waited: number
let server: Awaited<ReturnType<typeof fakeSlack>>
let teams: Record<string, Team>
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'brain-slack-'))
  dir = join(home, 'device')
  db = openDb(':memory:')
  printed = []
  waited = 0
  teams = { [TOKEN]: orbit() }
  vi.spyOn(console, 'log').mockImplementation((line) => void printed.push(String(line)))
})
afterEach(async () => {
  vi.restoreAllMocks()
  db.close()
  await server?.close()
  rmSync(home, { recursive: true, force: true })
})

/** Runs the command against a Slack on this computer, with a clock that never waits. */
async function run(args: string[] = [], options: Parameters<typeof fakeSlack>[1] = {}) {
  await server?.close()
  server = await fakeSlack(teams, options)
  let clock = 0
  const sleep = async (ms: number) => void ((clock += ms), (waited += ms))
  const env = Object.fromEntries(Object.keys(teams).map((token, i) => [`SLACK_TOKEN_W${i}`, token]))
  await main(args, { home, dir, env, api: { base: server.base, sleep, now: () => clock } })
}
const rows = () => readFileSync(join(dir, 'slack.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const of = (type: string) => rows().filter((r) => r.type === type)
const load = () => importFile(db, detectSource(join(dir, 'slack.jsonl')), join(dir, 'slack.jsonl')).added
const all = (sql: string) => db.prepare(sql).all() as any[]
const kept = () => readdirSync(join(dir, 'slack-cache/T0ORBIT')).map((f) => readFileSync(join(dir, 'slack-cache/T0ORBIT', f), 'utf8')).join('\n')

test('direct chats, with real names, titles and emails, and contacts found by exact email only', async () => {
  makeContacts(home)
  await run(['--groups', 'none'])
  expect(of('person')).toEqual([
    { type: 'person', source: 'slack', id: 'T0ORBIT:U0ADA', name: 'Ada Example', nameSource: 'contacts', role: 'Head of Design', email: 'ada@home.example', phones: [], emails: ['ada@home.example'] },
    // The same name as a contact is no proof.
    { type: 'person', source: 'slack', id: 'T0ORBIT:U0BO', name: 'Bo Sample', nameSource: 'profile', role: 'Engineer', phones: [], emails: [] },
    { type: 'person', source: 'slack', id: 'T0ORBIT:U0EXT', name: 'Eve Extern', nameSource: 'profile', phones: [], emails: [] },
  ])
  expect(JSON.parse(readFileSync(join(dir, 'slack-maybe-same.json'), 'utf8'))).toMatchObject([{ id: 'T0ORBIT:U0BO', name: 'Bo Sample' }])
  expect(of('message').map((m) => [m.personId, m.fromMe, m.body])).toEqual([
    ['T0ORBIT:U0ADA', false, 'Hi @me, we are hiring a **baker** 🎉'],
    ['T0ORBIT:U0ADA', true, 'Good to know, see [the jobs](https://orbit.example/jobs?team=1&x=2)'],
    ['T0ORBIT:U0ADA', false, 'the staging password is [secret]'], ['T0ORBIT:U0ADA', false, 'Here are the credentials'],
    ['T0ORBIT:U0BO', false, 'Bye everyone'], ['T0ORBIT:U0EXT', false, 'Hello from another company'],
  ])
  expect(of('group')).toEqual([])
  expect(server.calls.some((c) => c.method === 'conversations.history' && /^[CG]/.test(c.params.channel))).toBe(false)
})

const inGroups = () => of('message').filter((m) => m.groupId).map((m) => [m.groupId.split(':')[1], m.personId.split(':')[1] ?? '', m.body])
test('channels: by default those you wrote in, with what people you know wrote there', async () => {
  await run()
  expect(inGroups()).toEqual([
    ['G0GRP', 'U0ADA', 'Just the three of us'], ['G0GRP', '', 'Nice'],
    ['C0GEN', 'U0ADA', 'Who can bake? Ask @Cat Quiet or @someone in #news'], ['C0GEN', '', 'On my way'], ['C0GEN', '', 'I can bake'],
    ['C0THR', 'U0ADA', 'Which oven?'], ['C0THR', '', 'The big one'],
  ])
  expect(of('group')).toEqual([
    { type: 'group', source: 'slack', id: 'T0ORBIT:G0GRP', name: 'Ada Slack, Cat Quiet (Orbit)', members: 3, people: ['T0ORBIT:U0ADA'] },
    { type: 'group', source: 'slack', id: 'T0ORBIT:C0GEN', name: '#general (Orbit)', members: 4, people: ['T0ORBIT:U0ADA', 'T0ORBIT:U0BO'] },
    { type: 'group', source: 'slack', id: 'T0ORBIT:C0THR', name: '#threads (Orbit)', members: 3, people: ['T0ORBIT:U0ADA'] },
  ])
})

test('--groups all and a number bring everybody', async () => {
  await run(['--groups', 'all'])
  expect(inGroups()).toContainEqual(['C0NEWS', 'U0CAT', 'More numbers'])
  await run(['--groups', '2'])
  expect(inGroups()).toContainEqual(['C0NEWS', 'U0CAT', 'More numbers'])
  expect(inGroups()).not.toContainEqual(['C0GEN', 'U0CAT', 'Lunch is ready'])
})

test('bots, notices and secrets stay out, and are never written down', async () => {
  await run()
  const text = printed.join('\n')
  expect(text).toMatch(/left out 1: password, key or token[^]*cut out of 1 messages/)
  expect(text).toContain('left out 1: one-time code or bank message')
  expect(text).toContain('left out 1: joined, left, renamed and other notices')
  expect(text).toContain('left out 1: from a bot or app')
  expect(text).toContain('not read: 2 chats with a bot or app')
  expect(text).toContain('not read: 1 notes to yourself')
  const disk = readFileSync(join(dir, 'slack.jsonl'), 'utf8') + kept()
  // Nor the words from a channel that isn't imported.
  expect(disk).not.toMatch(/hunter22|Tr0ub4dor|482913|xoxp|Quarterly|Build failed|note to self/)
})

test('a password in the message after the one that announces it is left out, and nothing else', async () => {
  teams[TOKEN].messages.D0BO = ['What is the wifi password?', 'hunter22', 'thanks', 'ok2go'].map((text, i) => say(10 + i, 'U0BO', text))
  teams[TOKEN].messages.D0EXT = [say(1, 'U0EXT', 'Pls send the api key'), say(500, 'U0EXT', 'Web3Summit'), say(501, 'U0EXT', '*Password:* `letmein`, <https://a.example/r?token=abcdef123&amp;x=1|reset>')]
  await run(['--groups', 'none'])
  expect(of('message').filter((m) => m.personId !== 'T0ORBIT:U0ADA').map((m) => m.body)).toEqual(['What is the wifi password?', 'thanks', 'ok2go', 'Pls send the api key', 'Web3Summit', expect.stringContaining('[secret]')])
  expect(kept() + readFileSync(join(dir, 'slack.jsonl'), 'utf8')).not.toMatch(/hunter22|letmein|abcdef123/)
})

test('a thread stays with the message that started it, for whatever a model reads', async () => {
  await run(['--groups', 'all'])
  load()
  setSource(db, 'slack', true)
  runRules(db)
  buildDocuments(db)
  expect(all("SELECT body, thread_at FROM messages WHERE body = 'I can bake'")).toEqual([{ body: 'I can bake', thread_at: '2026-03-01T10:21:00.000Z' }])
  const [{ text }] = all("SELECT body AS text FROM documents WHERE title LIKE '%general%'") as { text: string }[]
  const order = ['Who can bake', 'So can I', 'I can bake', 'Lunch is ready', 'On my way'].map((s) => text.indexOf(s))
  expect(order).toEqual([...order].sort((a, b) => a - b))
  expect(order[0]).toBeGreaterThan(-1)
  const seen: string[][] = []
  await runLlm(db, { model: 'fake', extract: async (lines) => (seen.push(lines.map((l) => l.text)), { facts: [], tokens: 0, cost: 0 }) })
  expect(seen.find((lines) => lines[0].startsWith('Who can bake'))?.slice(1, 3)).toEqual(['So can I', 'I can bake'])
})

test('workspaces stay apart, even with the same ids', async () => {
  teams[TOKEN_2] = comet()
  await run()
  expect(printed.join('\n')).toContain('2 workspaces: 4 direct chats')
  expect(of('person').map((p) => [p.id, p.name])).toContainEqual(['T0COMET:U0ADA', 'Somebody Else'])
  expect(of('group').map((g) => g.name)).toEqual(expect.arrayContaining(['#general (Orbit)', '#general (Comet)']))
  expect(load()).toMatchObject({ people: 5 }) // you, and four others
})

test('importing twice adds nothing, and a second run only asks for what is new', async () => {
  await run()
  const { messages } = load()
  const first = server.calls.filter((c) => c.method === 'conversations.replies').length
  expect(first).toBeGreaterThan(0)
  await run()
  expect(load()).toMatchObject({ people: 0, messages: 0 })
  expect(server.calls.filter((c) => c.method === 'conversations.replies')).toEqual([])
  expect(server.calls.find((c) => c.method === 'conversations.history')!.params.oldest).toBeDefined()

  // A new reply, an edit and a deleted message.
  const general = teams[TOKEN].messages.C0GEN
  Object.assign(general.find((m) => m.ts === ts(21))!, { reply_count: 3, latest_reply: ts(400) })
  general.push(say(400, 'U0ADA', 'Then both of you', { thread_ts: ts(21) }))
  teams[TOKEN].messages.D0BO = [say(10, 'U0BO', 'Bye everyone!')]
  await run()
  expect(load()).toMatchObject({ people: 0, messages: 1 })
  expect(all("SELECT count(*) AS n FROM messages WHERE channel = 'slack'")).toEqual([{ n: messages + 1 }])
  expect(all("SELECT body FROM messages WHERE body LIKE 'Bye%'")).toEqual([{ body: 'Bye everyone!' }])
})

test('a dry run writes no export, prints only counts, and says what other choices bring', async () => {
  await run(['--dry-run'])
  expect(existsSync(join(dir, 'slack.jsonl'))).toBe(false)
  const text = printed.join('\n')
  expect(text).toMatch(/3 people, 1 of them you wrote to[^]*1 workspace: 3 direct chats, 1 group chats and 2 channels read/)
  expect(text).toContain('not imported: 1 channels')
  expect(text).toMatch(/--groups none: 3 people, 6 messages, \d+ tokens/)
  expect(text).toMatch(/--groups all: 4 people, 16 messages and up to 1 replies, \d+ tokens/)
  expect(text).toMatch(/would send \d+ messages to a model/)
  expect(text).not.toMatch(/Ada|Orbit|general|bake|@|T0|U0|xox/)
  for (const f of readdirSync(join(dir, 'slack-cache/T0ORBIT'))) expect(statSync(join(dir, 'slack-cache/T0ORBIT', f)).mode & 0o777).toBe(0o600)
  // Choosing more channels afterwards gets the texts that were not kept.
  await run(['--groups', 'all'])
  expect(inGroups()).toContainEqual(['C0NEWS', 'U0CAT', 'Quarterly numbers, do not share'])
  device(['--clean'], home, dir)
  expect(readdirSync(dir)).toEqual([])
})

test('--since and chats you left out', async () => {
  await run(['--since', '2026-03-02'])
  expect(existsSync(join(dir, 'slack.jsonl')) && of('message')).toEqual([])
  await run() // older ones are fetched after all
  expect(of('message').length).toBeGreaterThan(5)
  await run(['--choose'])
  const path = join(dir, 'slack-chats.txt')
  writeFileSync(path, readFileSync(path, 'utf8').replace(/^ (T0ORBIT:(?:U0ADA|C0GEN))/gm, '-$1'))
  expect(leftOut(dir, 'slack')).toEqual(new Set(['T0ORBIT:U0ADA', 'T0ORBIT:C0GEN']))
  await run()
  expect(JSON.stringify(rows())).not.toMatch(/hiring|bake/)
  expect(server.calls.some((c) => ['D0ADA', 'C0GEN'].includes(c.params.channel))).toBe(false)
  await run(['--choose'])
  expect(leftOut(dir, 'slack').size).toBe(2)
})

test('waits as long as Slack says, and goes on after a channel it may not read', async () => {
  await run([], { limitOnce: ['conversations.history', 'users.list'], broken: { C0GEN: 'channel_not_found' } })
  expect(waited).toBeGreaterThan(14_000)
  expect(printed.join('\n')).toContain('not read: 1 conversations Slack doesn\'t let you read')
  expect(of('message').some((m) => m.body === 'Which oven?')).toBe(true)
  // Never faster than Slack allows: 50 a minute for most.
  const history = server.calls.filter((c) => c.method === 'conversations.history').length
  expect(waited).toBeGreaterThanOrEqual((history - 1) * 1200)
})

test('only uses methods that read, and says so when the app may do more', async () => {
  teams[TOKEN].scopes = 'identify,chat:write,channels:history'
  await run(['--check'])
  expect(printed.join('\n')).toMatch(/lacks channels:read[^]*may do 1 things[^]*1 workspace connected/)
  await run()
  expect([...new Set(server.calls.map((c) => c.method))].sort()).toEqual(['auth.test', 'conversations.history', 'conversations.members', 'conversations.replies', 'users.conversations', 'users.info', 'users.list'])
})

test('never uses the session of the Slack app, and never prints a token', async () => {
  expect(['xoxc-1-made-up-token', 'xoxd-made-up-token', 'xoxb-1-made-up-token', 'xoxe.xoxp-1-made-up', 'hello'].map(checkToken).every(Boolean)).toBe(true)
  expect(checkToken(TOKEN)).toBeUndefined()
  expect(() => tokensOf({})).toThrow('--manifest')
  expect(() => tokensOf({ SLACK_TOKEN: 'xoxc-1-made-up-token' })).toThrow(/^(?!.*xoxc-).*signed-in/)
  teams = { 'xoxp-0000000000-unknown': orbit() }
  server = await fakeSlack({})
  await expect(main([], { home, dir, env: { SLACK_TOKEN_A: 'xoxp-0000000000-unknown' }, api: { base: server.base } })).rejects.toThrow(/^Slack token 1 of 1: Slack doesn't accept this token any more \(invalid_auth\)/)
})

test('the manifest asks for reading only', async () => {
  await main(['--manifest'], { home, dir, env: {} })
  const link = printed.join('\n').match(/https:\/\/api\.slack\.com\/apps\?new_app=1&manifest_json=(\S+)/)!
  const { oauth_config, settings } = JSON.parse(decodeURIComponent(link[1]))
  expect(Object.keys(oauth_config.scopes)).toEqual(['user'])
  expect(oauth_config.scopes.user.every((s: string) => /:(?:read|history|read\.email)$/.test(s))).toBe(true)
  expect(settings.token_rotation_enabled).toBe(false)
})

test('a list with a chat that is gone keeps its line', () => {
  mkdirSync(dir)
  writeFileSync(join(dir, 'slack-chats.txt'), chatList([{ id: 'T0ORBIT:C0OLD', name: 'x', group: true, messages: 0 }], new Set(['T0ORBIT:C0OLD'])))
  expect(leftOut(dir, 'slack')).toEqual(new Set(['T0ORBIT:C0OLD']))
})

const find = { user: (id: string) => ({ U0ME: 'me', U0ADA: 'Ada Slack' })[id], channel: (id: string) => ({ C1: 'general' })[id] }
test.each([
  ['<@U0ME> and <@U0ADA|ada> and <@U9>', '@me and @Ada Slack and @someone'],
  ['in <#C1|general>, <#C1|>, <#C1> and <#C9>', 'in #general, #general, #general and #channel'],
  ['<!here> <!channel|@channel> <!subteam^S1|@designers> <!subteam^S1>', '@here @channel @designers @group'],
  ['at <!date^1700000000^{date}|14 Nov 2023>', 'at 14 Nov 2023'],
  ['<https://a.example/x_y_z?a=1&amp;b=2>', 'https://a.example/x_y_z?a=1&b=2'],
  ['<https://a.example/x|a.example/x> <https://a.example/x|the *plan*>', 'https://a.example/x [the *plan*](https://a.example/x)'],
  ['<mailto:ada@home.example|ada@home.example> <tel:+1415|+1 415>', 'ada@home.example +1 415'],
  ['*bold* _it_ ~gone~ 2*3*4 a*b', '**bold** _it_ ~~gone~~ 2*3*4 a*b'],
  ['*see <https://a.example|this>*', '**see [this](https://a.example)**'],
  [':+1::skin-tone-3: :tada: :orbit-logo: 10:30:45', '👍 🎉 :orbit-logo: 10:30:45'],
  ['a &lt;b&gt; &amp;amp; c', 'a <b> &amp; c'],
  ['`*not bold* :tada: &lt;x&gt;` and ```a *b* <https://a.example|a.example>```', '`*not bold* :tada: <x>` and ```a *b* https://a.example```'],
])('mrkdwn: %s', (from, to) => expect(fromMrkdwn(from, find)).toBe(to))

test('every workspace is an account, with its own name, people and channels', async () => {
  teams[TOKEN_2] = comet()
  await run()
  load()
  expect(all('SELECT source, name FROM accounts ORDER BY id')).toEqual([{ source: 'slack', name: 'Orbit' }, { source: 'slack', name: 'Comet' }])
  expect(all("SELECT DISTINCT a.name, substr(external_id, 1, instr(external_id, ':') - 1) = substr(upper(handle), 1, instr(handle, ':') - 1) AS own FROM messages m JOIN accounts a ON a.id = account_id ORDER BY 1")).toEqual([{ name: 'Comet', own: 1 }, { name: 'Orbit', own: 1 }])
  expect(all('SELECT count(*) AS n FROM person_accounts')).toEqual(all("SELECT count(*) AS n FROM people WHERE source = 'slack'"))
  // Only one of them connected the next time: the other keeps what it has.
  delete teams[TOKEN_2]
  await run()
  expect(load()).toMatchObject({ people: 0, messages: 0 })
  expect(all('SELECT count(*) AS n FROM accounts')).toEqual([{ n: 2 }])
})

// What is kept between two runs

const cached = (id: string) => join(dir, `slack-cache/T0ORBIT/${id}.json`)
const texts = () => of('message').map((m) => m.body)
test('a run with --since after one without leaves no gap', async () => {
  const day = 24 * 60
  await run(['--groups', 'none'])
  teams[TOKEN].messages.D0BO.push(say(5 * day, 'U0BO', 'In between'), say(60 * day, 'U0BO', 'Much later'))
  await run(['--groups', 'none', '--since', '2026-04-15'])
  expect(texts()).toEqual(['Much later'])
  await run(['--groups', 'none'])
  expect(texts()).toEqual(expect.arrayContaining(['Bye everyone', 'In between', 'Much later']))
})

test('a file of an older version is read again once, and keeps what Slack no longer shows', async () => {
  await run(['--groups', 'none'])
  // As version 1 left it, without what came in between. Slack has forgotten the first message since.
  writeFileSync(cached('D0BO'), JSON.stringify({ ...JSON.parse(readFileSync(cached('D0BO'), 'utf8')), version: 1 }))
  teams[TOKEN].messages.D0BO = [say(500, 'U0BO', 'In between'), say(90_000, 'U0BO', 'Later')]
  await run(['--groups', 'none'])
  expect(server.calls.find((c) => c.method === 'conversations.history' && c.params.channel === 'D0BO')!.params.oldest).toBeUndefined()
  expect(texts()).toEqual(expect.arrayContaining(['Bye everyone', 'In between', 'Later']))
  await run(['--groups', 'none'])
  expect(server.calls.find((c) => c.method === 'conversations.history' && c.params.channel === 'D0BO')!.params.oldest).toBeDefined()
  expect(texts()).toContain('Bye everyone')
})

test('what was deleted in Slack does not come back from an older file', async () => {
  await run(['--groups', 'none'])
  writeFileSync(cached('D0ADA'), JSON.stringify({ ...JSON.parse(readFileSync(cached('D0ADA'), 'utf8')), version: 1 }))
  teams[TOKEN].messages.D0ADA = teams[TOKEN].messages.D0ADA.filter((m) => m.ts !== ts(2))
  await run(['--groups', 'none'])
  expect(texts().join('\n')).not.toContain('Good to know')
  expect(texts().join('\n')).toContain('we are hiring')
})

test('a broken file is as good as none', async () => {
  await run(['--groups', 'none'])
  for (const data of ['{', '{"version":2}', 'null']) {
    writeFileSync(cached('D0BO'), data)
    await run(['--groups', 'none'])
    expect(texts()).toContain('Bye everyone')
  }
})

test('texts that were not kept are read from the start of the current --since', async () => {
  await run([]) // C0NEWS is not imported, so only its numbers are kept
  await run(['--groups', 'all', '--since', '2026-03-01'])
  await run(['--groups', 'all'])
  expect(texts()).toEqual(expect.arrayContaining(['Quarterly numbers, do not share', 'More numbers']))
  expect(texts()).not.toContain(undefined)
})

test('a reply edited in the last days is read again', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-03-04T00:00:00Z'))
  await run()
  teams[TOKEN].messages.C0GEN.find((m) => m.text === 'I can bake')!.text = 'I can bake bread'
  await run()
  expect(texts()).toContain('I can bake bread')
  expect(texts()).not.toContain('I can bake')
})

test('two tokens for one workspace: says that only one is read', async () => {
  teams[TOKEN_2] = { ...orbit(), user_id: 'U0ADA' }
  await run()
  expect(printed.join('\n')).toContain('Slack token 2 of 2 is left out: another one is for the same workspace')
  expect(printed.join('\n')).not.toMatch(/xoxp/)
})
