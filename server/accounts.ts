import type { Db } from './db.ts'
import { SOURCES } from './ingest/catalog.ts'
import { hideSecrets } from './ingest/secrets.ts'
import { canonical } from './mail/mailbox.ts'

// Your accounts with each source, see migrations/020_accounts.sql. Which one an import belongs to is decided in ingest/accounts.ts.

export type Account = { id: number; source: string; handle: string | null; name: string | null; createdAt: string }

const COLUMNS = 'id, source, handle, name, created_at AS createdAt'
export const accountsOf = (db: Db, source?: string) => db.prepare(`SELECT ${COLUMNS} FROM accounts WHERE ?1 IS NULL OR source = ?1 ORDER BY id`).all(source ?? null) as Account[]
const byId = (db: Db, id: number | string) => db.prepare(`SELECT ${COLUMNS} FROM accounts WHERE id = ?`).get(id) as Account | undefined

/** Everything in one Takeout, which is always one Google account. */
export const GOOGLE = ['gmail', 'google-contacts', 'google-chat', 'google-keep', 'google-drive']
const labelOf = (source: string) => (Object.hasOwn(SOURCES, source) ? SOURCES[source].label : source)

/** One spelling, to compare handles with. Gmail ignores dots. */
export const keyOf = (handle: string) => canonical(handle.trim().toLowerCase())
export const findAccount = (db: Db, source: string, handle: string) => accountsOf(db, source).find((a) => a.handle !== null && keyOf(a.handle) === keyOf(handle))

const KINDS: { sources: string[]; test: RegExp; what: string }[] = [
  { sources: [...GOOGLE, 'apple-mail'], test: /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/, what: 'an email address' },
  { sources: ['telegram'], test: /^\d+$/, what: 'your Telegram user id, a number (user_id under personal_information in a full export)' },
  { sources: ['whatsapp'], test: /^\+\d{7,15}$/, what: 'a phone number, such as +491510000000' },
]
/** A handle somebody typed, as it is stored. Throws if it can't be one of this source: with a wrong one, the next import would not find its account. */
export function toHandle(source: string, typed: string) {
  let handle = typed.trim().toLowerCase()
  if (source === 'whatsapp') handle = handle.replace(/[\s()./-]/g, '')
  if (source === 'telegram') handle = handle.replace(/^user(?=\d)/, '')
  const kind = KINDS.find((k) => k.sources.includes(source))
  if (!handle || (kind && !kind.test.test(handle))) throw new Error(`An account of ${labelOf(source)} is known by ${kind?.what ?? 'a name or address that is not empty'}.`)
  return handle
}

export function addAccount(db: Db, source: string, handle: string | null, name: string | null = null) {
  return (db.prepare('INSERT INTO accounts (source, handle, name) VALUES (?, ?, ?) RETURNING id').get(source, handle, toName(name)) as { id: number }).id
}

const MAX_NAME = 80
const toName = (name: string | null | undefined) => hideSecrets(name ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME) || null

/** What you call an account. An empty name goes back to showing the handle. */
export function renameAccount(db: Db, id: number | string, name: string | null) {
  if (!db.prepare('UPDATE accounts SET name = ? WHERE id = ?').run(toName(name), id).changes) throw new Error('There is no such account')
  return byId(db, id)!
}

/** Files from these say themselves which old rows are theirs, so nobody has to know an id that the app never shows. */
export const NAMES_ITSELF = ['slack', 'notion']

/**
 * Says whose data an account without a handle holds. Only once, because from then on imports are matched by it. `from` is the old handle, to correct
 * a mistake. Changes nothing but the account, so nothing is read or paid for again.
 */
export function nameAccount(db: Db, source: string, typed: string, from?: string) {
  const accounts = accountsOf(db, source)
  if (NAMES_ITSELF.includes(source)) throw new Error(`${labelOf(source)} needs no name: its next import finds its own account.`)
  const handle = toHandle(source, typed)
  const account = from === undefined ? accounts.find((a) => a.handle === null) : findAccount(db, source, from)
  const same = findAccount(db, source, handle)
  if (same && same.id !== account?.id) throw new Error(`${labelOf(source)} already has an account with this handle.`)
  if (!account) {
    throw new Error(!accounts.length ? `Nothing from ${labelOf(source)} has been imported yet.`
      : from === undefined ? `Every account of ${labelOf(source)} has a handle already. To correct one, add --account and the old handle.` : `${labelOf(source)} has no account with the handle given with --account.`)
  }
  db.prepare('UPDATE accounts SET handle = ? WHERE id = ?').run(handle, account.id)
  return byId(db, account.id)!
}

/** The same, and for "google" everything from Google Takeout that has no handle yet, or the wrong one. Call it in a transaction. */
export function nameAccounts(db: Db, source: string, typed: string, from?: string) {
  if (source !== 'google') return [nameAccount(db, source, typed, from)]
  const mine = GOOGLE.filter((s) => (from === undefined ? accountsOf(db, s).some((a) => a.handle === null) : findAccount(db, s, from)))
  if (!mine.length) throw new Error(from === undefined ? 'No account from Google is without a handle.' : 'No account from Google has the handle given with --account.')
  return mine.map((s) => nameAccount(db, s, typed, from))
}

/**
 * SQL for a model, which gets no handles: what you call the account of this id, or its number among those of the source.
 * NULL for a source with one account, where it would say nothing.
 */
export const accountLabel = (id: string, accounts = 'ai_accounts') =>
  `(SELECT coalesce(a.name, 'account ' || (SELECT count(*) FROM ${accounts} WHERE source = a.source AND id <= a.id)) FROM ${accounts} AS a
    WHERE a.id = ${id} AND (SELECT count(*) FROM ${accounts} WHERE source = a.source) > 1)`
