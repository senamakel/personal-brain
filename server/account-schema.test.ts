// @vitest-environment node
import { createYoga } from 'graphql-yoga'
import { beforeEach, expect, test } from 'vitest'
import { switchOn } from './ai/fixtures.ts'
import { openDb, type Db } from './db.ts'
import { importBatch, runRules } from './ingest/pipeline.ts'
import { emptyBatch, type Batch } from './ingest/sources/types.ts'
import { buildSchema } from './schema.ts'

let db: Db
beforeEach(() => void (db = switchOn(openDb(':memory:'), 'gmail', 'telegram')))

async function ask(query: string) {
  const res = await createYoga({ schema: buildSchema(db), logging: false, maskedErrors: false }).fetch('http://test/graphql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query }) })
  return (await res.json()) as any
}
const mail = (...ids: [person: string, id: string, at: string][]): Batch => ({
  ...emptyBatch(),
  people: [...new Set(ids.map(([p]) => p))].map((p) => ({ source: 'gmail', id: p, name: p.split('@')[0] })),
  messages: ids.map(([personId, id, sentAt]) => ({ source: 'gmail', id, personId, fromMe: false, body: `Mail ${id}`, sentAt })),
})
const twoAccounts = () => {
  importBatch(db, mail(['ada@a.example', '1', '2026-01-01T00:00:00Z'], ['bo@a.example', '2', '2026-01-02T00:00:00Z']), { account: 'me@orbit.example' })
  importBatch(db, mail(['ada@a.example', '3', '2026-01-03T00:00:00Z']), { account: 'work@orbit.example', accountName: 'Work' })
}

test('every account has its own numbers, and a source with one says so without naming it on each message', async () => {
  importBatch(db, mail(['ada@a.example', '1', '2026-01-01T00:00:00Z'], ['bo@a.example', '2', '2026-01-02T00:00:00Z']), { account: 'me@orbit.example' })
  expect((await ask('{ people(scope: "gmail") { accounts { id } messages { account { id } } } }')).data.people).toEqual(Array(2).fill({ accounts: [], messages: [{ account: null }] }))
  twoAccounts()
  runRules(db)
  db.exec('UPDATE messages SET extracted_at = 1 WHERE id = 1')
  const { data } = await ask(`{ pipelines { source accounts { label handle name people messages cleaned read unread needsHandle } } sources { source addAccount { command } accounts { id } imports { accountId } }
    people(search: "ada") { accounts { label } messages { body account { label messages } } } }`)
  expect(data.pipelines.filter((p: any) => p.accounts.length)).toEqual([{ source: 'gmail', accounts: [
    { label: 'me@orbit.example', handle: 'me@orbit.example', name: null, people: 2, messages: 2, cleaned: 2, read: 1, unread: 1, needsHandle: false },
    { label: 'Work', handle: 'work@orbit.example', name: 'Work', people: 1, messages: 1, cleaned: 1, read: 0, unread: 1, needsHandle: false },
  ] }])
  expect(data.sources.find((s: any) => s.source === 'gmail')).toMatchObject({ addAccount: { command: 'pnpm ingest:google path/to/other-takeout' }, accounts: [{}, {}] })
  expect(data.sources.find((s: any) => s.source === 'contacts').addAccount).toBeNull()
  expect(data.people).toEqual([{ accounts: [{ label: 'me@orbit.example' }, { label: 'Work' }], messages: [{ body: 'Mail 3', account: { label: 'Work', messages: 1 } }, { body: 'Mail 1', account: { label: 'me@orbit.example', messages: 2 } }] }])
})

test('Gmail opens in the account of the message, and for a person in that of the latest one', async () => {
  twoAccounts()
  const { data } = await ask('{ people(scope: "gmail") { name openIn { url } messages { openIn { url } } } }')
  const box = (o: any) => new URL(o.openIn.url).searchParams.get('authuser')
  expect(data.people.map((p: any) => [p.name, box(p), p.messages.map(box)])).toEqual([['ada', 'work@orbit.example', ['work@orbit.example', 'me@orbit.example']], ['bo', 'me@orbit.example', ['me@orbit.example']]])
})

test('people can be listed by account', async () => {
  twoAccounts()
  const { data } = await ask('{ a: peoplePage(account: 1) { total people { name } } b: peoplePage(account: 2) { total people { name } } all: peoplePage { total } }')
  expect(data).toEqual({ a: { total: 2, people: [{ name: 'ada' }, { name: 'bo' }] }, b: { total: 1, people: [{ name: 'ada' }] }, all: { total: 2 } })
})

test('an account is renamed, and named once if nobody knew whose it was', async () => {
  db.exec("INSERT INTO accounts (source) VALUES ('gmail'), ('google-keep'), ('slack')")
  const { data } = await ask('{ accounts { source label needsHandle } }')
  expect(data.accounts).toEqual([{ source: 'gmail', label: 'Account 1', needsHandle: true }, { source: 'google-keep', label: 'Account 1', needsHandle: true }, { source: 'slack', label: 'Account 1', needsHandle: false }])
  expect((await ask('mutation { nameAccount(source: "gmail", handle: "not an address") { id } }')).errors[0].message).toContain('an email address')
  expect((await ask('mutation { nameAccount(source: "google", handle: "Me@orbit.example") { source label } }')).data.nameAccount).toEqual([{ source: 'gmail', label: 'me@orbit.example' }, { source: 'google-keep', label: 'me@orbit.example' }])
  expect((await ask('mutation { nameAccount(source: "gmail", handle: "other@orbit.example") { id } }')).errors[0].message).toContain('handle already')
  expect((await ask('mutation { renameAccount(id: 1, name: "  Private  ") { label } }')).data.renameAccount).toEqual({ label: 'Private' })
  expect((await ask('mutation { renameAccount(id: 1, name: "") { label } }')).data.renameAccount).toEqual({ label: 'me@orbit.example' })
  expect((await ask('mutation { renameAccount(id: 99, name: "x") { label } }')).errors[0].message).toContain('no such account')
})
