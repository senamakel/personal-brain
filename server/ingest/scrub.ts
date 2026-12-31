import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { openDb, transaction, type Db } from '../db.ts'
import { buildDocuments } from '../documents/build.ts'
import { runRules } from './pipeline.ts'
import { hideSecrets, hideSecretsIn } from './secrets.ts'

const HELP = `Usage: pnpm scrub [--dry-run]

Cuts passwords, keys, recovery phrases and card numbers out of what is already in the database.
New imports never store them. Nothing is sent anywhere, and only totals are printed.`

const TEXTS: [table: string, columns: string[]][] = [
  ['messages', ['body', 'clean_body']], ['notes', ['title', 'body', 'props']], ['facts', ['value']], ['insights', ['title', 'body', 'props']],
  ['people', ['name', 'role', 'company', 'notes', 'props']], ['groups', ['name', 'props']], ['events', ['title']], ['documents', ['body']],
  ['chats', ['title']], ['chat_messages', ['parts']], ['chat_changes', ['args']],
]

/** How many rows of each table have a secret in them, and with `write`, also cuts it out. */
export function scrub(db: Db, write: boolean) {
  const found: Record<string, number> = {}
  // Deleted text would otherwise stay readable in the file.
  if (write) db.exec('PRAGMA secure_delete = ON')
  transaction(db, () => {
    for (const [table, wanted] of TEXTS) {
      const has = new Set((db.prepare('SELECT name FROM pragma_table_info(?)').all(table) as { name: string }[]).map((c) => c.name))
      const columns = wanted.filter((c) => has.has(c))
      if (!columns.length) continue
      const rows = db.prepare(`SELECT id, ${columns.map((c) => `"${c}"`).join(', ')} FROM ${table} WHERE id > ? ORDER BY id LIMIT 2000`)
      const update = db.prepare(`UPDATE OR IGNORE ${table} SET ${columns.map((c) => `"${c}" = ?`).join(', ')} WHERE id = ?`)
      const remove = db.prepare(`DELETE FROM ${table} WHERE id = ?`)
      found[table] = 0
      for (let last = 0; ; ) {
        const batch = rows.all(last) as Record<string, any>[]
        if (!batch.length) break
        last = batch.at(-1)!.id
        for (const row of batch) {
          const clean = columns.map((c) => {
            const text = row[c]
            if (typeof text !== 'string') return text
            // JSON is cleaned value by value, so that it stays JSON.
            return c === 'props' || (table.startsWith('chat_') && /^[[{]/.test(text)) ? JSON.stringify(hideSecretsIn(JSON.parse(text))) : hideSecrets(text)
          })
          const same = columns.every((c, i) => clean[i] === row[c] || (/^[[{]/.test(row[c] ?? '') && clean[i] === JSON.stringify(tryParse(row[c]))))
          if (same) continue
          found[table]++
          if (!write) continue
          // Built again from the clean text. And a fact that is now the same as another isn't needed twice.
          if (table === 'documents' || (!update.run(...clean, row.id).changes && table === 'facts')) remove.run(row.id)
        }
      }
    }
  })
  return found
}
const tryParse = (text: string) => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/**
 * The search index keeps old words until it is packed, and the file keeps old pages until it is written anew. The log next to it has them too,
 * for as long as another program has the database open. Returns whether everything is gone.
 */
export function pack(db: Db) {
  db.exec("INSERT INTO messages_fts(messages_fts) VALUES ('rebuild'); INSERT INTO documents_fts(documents_fts) VALUES ('rebuild'); VACUUM")
  return (db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get() as { busy: number }).busy === 0
}

function main() {
  const { values } = parseArgs({ options: { 'dry-run': { type: 'boolean' }, help: { type: 'boolean', short: 'h' } } })
  if (values.help) return console.log(HELP)
  const db = openDb()
  const found = scrub(db, !values['dry-run'])
  console.log(`Secrets ${values['dry-run'] ? 'found' : 'cut out'}: ${Object.entries(found).map(([table, n]) => `${table} ${n}`).join(', ')}`)
  if (values['dry-run']) return
  runRules(db)
  buildDocuments(db)
  if (!pack(db)) console.log('Something else is using the database, so the file next to it (brain.db-wal) can still have them. Stop the app and run this again.')
  console.log('Done. Backups you made before still have them, and so do requests already recorded in Langfuse.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
