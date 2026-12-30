import type { Db } from '../db.ts'
import { buildDocuments } from './build.ts'
import { embedConfig } from './config.ts'
import { countDocuments } from './embed.ts'

/** Brings the documents up to date after an import, and says if any are waiting to be embedded. */
export function updateDocuments(db: Db) {
  const { total } = buildDocuments(db)
  const waiting = countDocuments(db, embedConfig()).reduce((n, c) => n + c.documents - c.vectors, 0)
  console.log(`Documents: ${total}${waiting ? `, ${waiting} waiting. Run "pnpm embed" to make them searchable by meaning.` : ''}`)
}
