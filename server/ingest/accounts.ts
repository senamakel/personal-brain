import { accountsOf, addAccount, findAccount, GOOGLE, keyOf, NAMES_ITSELF, renameAccount, toHandle, type Account } from '../accounts.ts'
import type { Db } from '../db.ts'
import { SOURCES } from './catalog.ts'
import type { Batch } from './sources/types.ts'

// Which of your accounts an import belongs to, and which ids mean the same thing in two of them.

export type AccountOptions = {
  /** Whose file this is, instead of what it says itself */
  account?: string
  /** What to call that account */
  accountName?: string
}

/** The service counts these for each account, so the same id in another one is something else. */
const COUNTED_PER_ACCOUNT = ['telegram', 'google-keep', 'google-drive']
/**
 * These ids mean the same thing in every account: a mail by its Message-ID, a message in a group both are in, a page. It is stored
 * once, and belongs to the account it came through first. For a source in neither list the times are compared.
 */
const SAME_EVERYWHERE = ['gmail', 'apple-mail', 'google-contacts', 'whatsapp', 'imessage', 'contacts', 'slack', 'notion', 'linkedin', 'calendar', 'calls', 'reminders', 'apple-notes']
/** Their exports normally say whose they are, and several accounts are common. One that doesn't is not taken for the account that is here. */
const USUALLY_SAYS = ['telegram', 'linkedin', ...GOOGLE]

const labelOf = (source: string) => (Object.hasOwn(SOURCES, source) ? SOURCES[source].label : source)
/** No handle or name in here: a coding agent may be reading what the terminal says. */
const nameFirst = (source: string, next = '') => `${labelOf(source)} already has data from an account that nobody has named yet, so it can't be known whether this file is from the same one. Say whose data that is, once:
  docker compose run --rm ingest --name-account ${source} <${GOOGLE.includes(source) || source === 'apple-mail' ? 'address' : source === 'telegram' ? 'user id' : source === 'whatsapp' ? 'phone number' : 'handle'}>
or on the Sources page.${next}`

type Kind = 'messages' | 'groups' | 'notes' | 'events'
const FIND: Record<Kind, string> = {
  messages: 'SELECT account_id AS account, sent_at AS at, body AS text FROM messages WHERE channel = ? AND external_id = ?',
  groups: 'SELECT account_id AS account, NULL AS at, name AS text FROM groups WHERE source = ? AND external_id = ?',
  notes: "SELECT account_id AS account, created_at AS at, title || char(10) || body AS text FROM notes WHERE scope = ? AND props ->> '$.imported_id' = ?",
  events: 'SELECT account_id AS account, starts_at AS at, title AS text FROM events WHERE source = ? AND external_id = ?',
}
type Stored = { account: number | null; at: string | null; text: string | null }

/** Finds or adds the accounts of everything in a batch. Call it in the transaction of the import. */
export function importAccounts(db: Db, batch: Batch, { account, accountName }: AccountOptions = {}) {
  const rows = [...batch.people, ...batch.messages, ...(batch.groups ?? []), ...(batch.notes ?? []), ...(batch.events ?? []), ...(batch.finished ?? []), ...(batch.present ?? []), ...(batch.closed ?? []), ...(batch.complete ?? [])]
  const ids = new Map<string, number>()
  const defaults = new Map<string, number>()
  /** Per source, the account that had no handle until this file proved whose it is, and may have held rows of others too */
  const claimed = new Map<string, number>()
  const find = Object.fromEntries(Object.entries(FIND).map(([kind, sql]) => [kind, db.prepare(sql)])) as unknown as Record<Kind, { get: (source: string, id: string) => unknown }>
  const stored = (kind: Kind, source: string, id: string) => find[kind].get(source, id) as Stored | undefined

  for (const source of new Set(rows.map((r) => r.source))) {
    if (source === 'manual' || source === 'world') continue
    const named = new Map((batch.accounts ?? []).filter((a) => a.source === source).map((a) => [keyOf(a.handle), { handle: a.handle.trim().toLowerCase(), name: a.name }]))
    for (const r of rows) if (r.source === source && r.account && !named.has(keyOf(r.account))) named.set(keyOf(r.account), { handle: r.account.trim().toLowerCase(), name: undefined })
    const here = accountsOf(db, source)
    const unnamed = here.find((a) => a.handle === null)
    let used: number[]

    if (account !== undefined) {
      const handle = toHandle(source, account)
      const known = findAccount(db, source, handle)
      if (!known && unnamed) throw new Error(nameFirst(source, ' Then import this file again.'))
      // The name in the file is only right if the handle is.
      const id = known?.id ?? addAccount(db, source, handle, named.get(keyOf(handle))?.name)
      for (const key of named.keys()) ids.set(`${source}\n${key}`, id)
      defaults.set(source, id)
      used = [id]
    } else if (named.size === 0) {
      const only = here.length === 1 ? here[0] : undefined
      if (here.length > 1 || (only && USUALLY_SAYS.includes(source)) || (only?.handle && !onThisMac(source))) {
        const which = `This file doesn't say which account of ${labelOf(source)} it is from.`
        if (only && unnamed) throw new Error(`${which} ${nameFirst(source)} Then import this file with --account and the same handle, or with another one if it is from another account.`)
        throw new Error(`${which} Import it with --account and the handle of its account, as shown on the Sources page, or a new one if it is from another account.`)
      }
      const id = only?.id ?? addAccount(db, source, null)
      defaults.set(source, id)
      used = [id]
    } else {
      if (unnamed) {
        const owner = provenOwner(source, unnamed)
        if (owner) {
          db.prepare('UPDATE accounts SET handle = ?, name = coalesce(name, ?) WHERE id = ?').run(owner.handle, owner.name ?? null, unnamed.id)
          claimed.set(source, unnamed.id)
        } else if (!NAMES_ITSELF.includes(source) && [...named.values()].some((n) => !findAccount(db, source, n.handle))) throw new Error(nameFirst(source, ' Then import this file again.'))
      }
      used = [...named].map(([key, { handle, name }]) => {
        const known = findAccount(db, source, handle)
        const id = known?.id ?? addAccount(db, source, handle, name)
        if (known && !known.name && name) renameAccount(db, id, name)
        ids.set(`${source}\n${key}`, id)
        return id
      })
      if (used.length === 1) defaults.set(source, used[0])
      if (here.length) for (const id of used) if (!here.some((a) => a.id === id)) refuseTwins(source, id)
      if (source === 'slack') for (const [key] of named) takeTeam(db, key.split(':')[0].toUpperCase(), ids.get(`${source}\n${key}`)!)
    }
    if (accountName !== undefined) {
      if (used.length > 1) throw new Error('This file has several accounts. Give them names on the Sources page instead.')
      renameAccount(db, used[0], accountName)
    }
    for (const id of used) if (here.some((a) => a.id === id)) refuseStrangers(source, id)
  }

  /** An account without a handle belongs to whoever a file proves to have its rows, or to nobody if no file can. */
  function provenOwner(source: string, unnamed: Account) {
    if (!NAMES_ITSELF.includes(source) && source !== 'apple-mail') return undefined
    const counts = new Map<string, number>()
    const mine = (handle: string | undefined) => handle && counts.set(keyOf(handle), (counts.get(keyOf(handle)) ?? 0) + 1)
    const only = (batch.accounts ?? []).filter((a) => a.source === source)
    const fallback = only.length === 1 ? only[0].handle : undefined
    if (source === 'slack') {
      const teams = db.prepare("SELECT substr(external_id, 1, instr(external_id, ':') - 1) AS team, count(*) AS n FROM people JOIN person_accounts ON person_id = id WHERE account_id = ? GROUP BY 1").all(unnamed.id) as { team: string; n: number }[]
      for (const a of only) counts.set(keyOf(a.handle), teams.find((t) => t.team === a.handle.split(':')[0].toUpperCase())?.n ?? 0)
    }
    if (source === 'notion') for (const n of batch.notes ?? []) if (n.source === source && stored('notes', source, n.id)?.account === unnamed.id) mine(n.account ?? fallback)
    if (source === 'apple-mail') for (const m of batch.messages) if (m.source === source && stored('messages', source, m.id)?.account === unnamed.id) mine(m.account ?? fallback)
    const [best] = [...counts].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1])
    if (!best) return undefined
    return only.find((a) => keyOf(a.handle) === best[0]) ?? { handle: best[0], name: undefined }
  }

  /** Two Telegram accounts never have the same message with the same id. So then this is the same account, and one of the two handles is wrong. */
  function refuseTwins(source: string, account: number) {
    if (!COUNTED_PER_ACCOUNT.includes(source)) return
    const [shared, same] = compare(source, account, (found) => found.account !== account)
    if (same * 2 > shared) throw new Error(`This is the same data as in another account of ${labelOf(source)} that is already here, which probably got a wrong handle. Correct it with --name-account ${source} <right handle> --account <wrong handle>. If they really are two accounts, import this again with --account.`)
  }

  /** And the other way round: what has the same id in one account, but another time and text, came from another one. Storing it would lose it. */
  function refuseStrangers(source: string, account: number) {
    if (source !== 'telegram') return
    const [shared, , different] = compare(source, account, (found) => found.account === account)
    if (different * 2 > shared) throw new Error(`This file is from another account of ${labelOf(source)} than the one it would be added to: the same ids stand for other messages. Import it with --account and the handle of its own account.`)
  }

  function compare(source: string, account: number, counts: (found: Stored) => boolean) {
    let [shared, same, different] = [0, 0, 0]
    const check = (kind: Kind, id: string, at: string, text: string) => {
      const found = [stored(kind, source, id), stored(kind, source, `${id}#${account}`)].find((f) => f && counts(f))
      if (!found) return
      shared++
      if (found.text === text && (kind === 'notes' || found.at === at)) same++
      else if (found.text !== text && found.at !== at) different++
    }
    for (const m of batch.messages) if (m.source === source && accountOf(m) === account) check('messages', m.id, m.sentAt, m.body)
    for (const n of batch.notes ?? []) if (n.source === source && accountOf(n) === account) check('notes', n.id, n.createdAt, `${n.title}\n${n.body}`)
    return [shared, same, different]
  }

  /** The account of a row, or null for what you add by hand. Undefined if the file has several and the row doesn't say. */
  function accountOf(row: { source: string; account?: string }): number | null | undefined {
    if (row.source === 'manual' || row.source === 'world') return null
    return row.account ? ids.get(`${row.source}\n${keyOf(row.account)}`) : defaults.get(row.source)
  }

  const several = new Set([...new Set(rows.map((r) => r.source))].filter((s) => accountsOf(db, s).length > 1))
  const all: { source: string; account: number | null }[] = []
  for (const row of rows) {
    const found = accountOf(row)
    if (found !== undefined && !all.some((a) => a.source === row.source && a.account === found)) all.push({ source: row.source, account: found })
  }
  return {
    /** Every account in the file */
    all,
    of: accountOf,
    /** The account a row is stored with. */
    need(row: { source: string; account?: string; id?: string }) {
      const found = accountOf(row)
      if (found === undefined) throw new Error(`This file has several accounts of ${labelOf(row.source)}, but something in it doesn't say which one it is from`)
      return found
    },
    /** The id to store something under, so that two different things never share one, and the same thing is not stored twice. */
    idOf(kind: Kind, row: { source: string; id: string }, account: number | null, at?: string, text?: string) {
      if (!several.has(row.source) || SAME_EVERYWHERE.includes(row.source)) return row.id
      const found = stored(kind, row.source, row.id)
      if (!found || found.account === null || found.account === account) return row.id
      const same = !COUNTED_PER_ACCOUNT.includes(row.source) && (kind === 'groups' ? found.text === text : found.at === at)
      return same ? row.id : `${row.id}#${account}`
    },
    claimed,
    /** A page is in one workspace only, so the file is right about it. A mail can be in two accounts, and stays unless nobody had looked so far. */
    follows: (source: string, from: number | null) => source === 'notion' || (from !== null && claimed.get(source) === from),
  }
}

export type Accounts = ReturnType<typeof importAccounts>

/** One for the whole Mac: the app doesn't say whose, and there is hardly ever a second one. */
const onThisMac = (source: string) => ['contacts', 'apple-notes', 'reminders', 'calendar', 'calls', 'imessage'].includes(source)

/** Slack's ids start with the workspace, so what came in before there were accounts can be sorted for certain. */
function takeTeam(db: Db, team: string, account: number) {
  const other = `account_id <> ?1 AND account_id NOT IN (SELECT id FROM accounts WHERE source = 'slack' AND upper(handle) GLOB ?2 || ':*')`
  db.prepare(`UPDATE messages SET account_id = ?1 WHERE channel = 'slack' AND external_id GLOB ?2 || ':*' AND ${other}`).run(account, team)
  db.prepare(`UPDATE groups SET account_id = ?1 WHERE source = 'slack' AND external_id GLOB ?2 || ':*' AND ${other}`).run(account, team)
  db.prepare(`UPDATE OR REPLACE person_accounts SET account_id = ?1 WHERE person_id IN (SELECT id FROM people WHERE source = 'slack' AND external_id GLOB ?2 || ':*') AND ${other}`).run(account, team)
}
