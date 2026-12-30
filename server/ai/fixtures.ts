import type { Db } from '../db.ts'
import { setSource } from './access.ts'

/** For tests: a new database lets no model read anything, so most of them switch their sources on first. */
export function switchOn(db: Db, ...sources: string[]) {
  for (const source of sources.length ? sources : ['t', 'u', 'x', 'linkedin', 'telegram', 'twitter', 'whatsapp', 'imessage', 'contacts', 'email']) setSource(db, source, true)
  return db
}
