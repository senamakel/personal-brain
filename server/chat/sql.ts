import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import type { Db } from '../db.ts'

const CHILD = fileURLToPath(new URL('./sql-child.ts', import.meta.url))
const TIMEOUT_MS = 5_000

export type SqlAnswer = { columns: string[]; rows: unknown[][]; cut_off: boolean }

/**
 * Runs one SELECT that a model wrote. SQLite can't be interrupted from JavaScript, so it runs in a process
 * of its own that can be killed. That process gets none of our environment, so no keys either.
 */
export function runSql(db: Db, sql: string, signal?: AbortSignal, timeout = TIMEOUT_MS): Promise<SqlAnswer> {
  const path = db.location()
  if (!path) throw new Error('This only works with a database file')
  return new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [CHILD], { env: {}, timeout, killSignal: 'SIGKILL', maxBuffer: 4_000_000, signal }, (err, stdout) => {
      if (signal?.aborted) return reject(new DOMException('Stopped', 'AbortError'))
      if (err?.killed) return reject(new Error(`The query took longer than ${timeout / 1000} seconds. Make it simpler.`))
      if (err) return reject(new Error('The query could not be run'))
      let answer: SqlAnswer | { error: string }
      try {
        answer = JSON.parse(stdout)
      } catch {
        // It ended without an error, but before it had written everything. Thrown here, nobody would catch it, and it would end the server.
        return reject(new Error('The query could not be run'))
      }
      if ('error' in answer) reject(new Error(answer.error))
      else resolve(answer)
    })
    // It may be gone before it has read everything.
    child.stdin!.on('error', () => {})
    child.stdin!.end(JSON.stringify({ path, sql }))
  })
}
