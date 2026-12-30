import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { Db } from '../db.ts'

/** `mayAsk`: whether it may use the tool that spends money. */
export type McpKey = { id: number; name: string; mayAsk: boolean }
export type ShownKey = McpKey & { createdAt: string; lastUsedAt: string | null; calls: number }

const MAX_NAME = 60
const MAX_KEYS = 50
/** With a prefix, so that you and tools that look for leaked keys can tell what it is. */
const FORMAT = /^sb_[\w-]{43}$/

// 256 random bits can't be guessed, so a plain hash is enough: a slow one is for passwords people make up.
const hashOf = (secret: string) => createHash('sha256').update(secret).digest()

/** Makes a key. This is the only time the secret exists outside of whoever uses it. */
export function createKey(db: Db, name: string, mayAsk: boolean) {
  const given = name.replace(/\s+/g, ' ').trim()
  if (!given) throw new Error('Give the key a name, such as where you will use it')
  if (given.length > MAX_NAME) throw new Error(`A name can have ${MAX_NAME} characters at most`)
  if ((db.prepare('SELECT count(*) AS n FROM mcp_keys').get() as { n: number }).n >= MAX_KEYS) throw new Error('Revoke a key that you no longer use first')
  const secret = `sb_${randomBytes(32).toString('base64url')}`
  const { lastInsertRowid } = db.prepare('INSERT INTO mcp_keys (name, hash, may_ask) VALUES (?, ?, ?)').run(given, hashOf(secret), Number(mayAsk))
  return { id: Number(lastInsertRowid), secret }
}

export const listKeys = (db: Db): ShownKey[] =>
  (db.prepare('SELECT id, name, may_ask AS mayAsk, created_at AS createdAt, last_used_at AS lastUsedAt, calls FROM mcp_keys ORDER BY id DESC').all() as (Omit<ShownKey, 'mayAsk'> & { mayAsk: number })[])
    .map((k) => ({ ...k, mayAsk: Boolean(k.mayAsk) }))

export const revokeKey = (db: Db, id: number | string) => db.prepare('DELETE FROM mcp_keys WHERE id = ?').run(id).changes > 0

/** Whose key this is, or null. Takes as long whichever key it is, and whether or not there is one. */
export function findKey(db: Db, secret: string): McpKey | null {
  const hash = hashOf(secret)
  let found: McpKey | null = null
  for (const row of db.prepare('SELECT id, name, may_ask AS mayAsk, hash FROM mcp_keys').all() as { id: number; name: string; mayAsk: number; hash: Uint8Array }[]) {
    if (timingSafeEqual(row.hash, hash)) found = { id: row.id, name: row.name, mayAsk: Boolean(row.mayAsk) }
  }
  return FORMAT.test(secret) ? found : null
}

export const isActive = (db: Db, id: number) => db.prepare('SELECT 1 FROM mcp_keys WHERE id = ?').get(id) !== undefined

export function countUse(db: Db, id: number, calls: number) {
  db.prepare('UPDATE mcp_keys SET last_used_at = CURRENT_TIMESTAMP, calls = calls + ? WHERE id = ?').run(calls, id)
}
