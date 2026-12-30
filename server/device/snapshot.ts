import { chmodSync, constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, closeSync, openSync, readdirSync, readSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

/** Where copies and exports go. Gitignored, and only you can read it. */
export const deviceDir = (env = process.env) => env.BRAIN_DEVICE_DIR ?? fileURLToPath(new URL('../../data/device', import.meta.url))

export function privateDir(path = deviceDir()) {
  mkdirSync(path, { recursive: true, mode: 0o700 })
  chmodSync(path, 0o700)
  return path
}

/** Written next to the real name first, so that a half-written file is never imported. */
export function writePrivate(path: string, content: string) {
  privateDir(resolve(path, '..'))
  const temporary = `${path}.writing`
  rmSync(temporary, { force: true })
  writeFileSync(temporary, content, { mode: 0o600, flag: 'wx' })
  chmodSync(temporary, 0o600)
  renameSync(temporary, path)
}

/** A problem to tell the user about in plain words, without a stack trace. */
export class DeviceError extends Error {}
export class NoAccess extends DeviceError {}

const TRIES = 5
const PREFIX = 'copy-'
const copies = new Set<string>()
let watching = false

/** Also when the program is stopped halfway, so that no copy of your messages stays behind. */
function removeOnExit() {
  if (watching) return
  watching = true
  process.once('exit', () => copies.forEach((dir) => rmSync(dir, { recursive: true, force: true })))
  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]] as const) process.once(signal, () => process.exit(code))
}

/** What changes when somebody writes to the database: the file itself, or the start of its write-ahead log. */
function stateOf(path: string) {
  const file = statSync(path)
  const wal = `${path}-wal`
  let header = ''
  if (existsSync(wal)) {
    const fd = openSync(wal, 'r')
    try {
      const bytes = Buffer.alloc(32)
      header = bytes.toString('hex', 0, readSync(fd, bytes, 0, 32, 0))
    } finally {
      closeSync(fd)
    }
  }
  return `${file.ino}:${file.size}:${file.mtimeMs}:${header}`
}
/** Not empty while an app without a write-ahead log is in the middle of a change. */
const busy = (path: string) => existsSync(`${path}-journal`) && statSync(`${path}-journal`).size > 0

const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

/**
 * Opens a private copy of an app's database. The original is only ever read as a file: no SQLite connection, so
 * no lock, no checkpoint and no change to it, whatever its app is doing. If the app moves data from its log to
 * the main file while we copy, the two halves would not fit, so then we copy again.
 */
export function openCopy(path: string, options: { dir?: string; copy?: typeof copyFileSync } = {}) {
  const { dir = deviceDir(), copy = copyFileSync } = options
  removeOnExit()
  const own = mkdtempSync(join(privateDir(dir), PREFIX)) // mkdtemp makes it 0700
  copies.add(own)
  const target = join(own, basename(path))
  const close = () => {
    rmSync(own, { recursive: true, force: true })
    copies.delete(own)
  }
  try {
    for (let attempt = 1; ; attempt++) {
      const before = stateOf(path)
      if (!busy(path)) {
        for (const end of ['', '-wal']) {
          rmSync(target + end, { force: true })
          if (!existsSync(path + end)) continue
          copy(path + end, target + end, constants.COPYFILE_FICLONE)
          chmodSync(target + end, 0o600)
        }
        if (stateOf(path) === before && !busy(path)) break
      }
      if (attempt === TRIES) throw new DeviceError(`${basename(path)} is being changed all the time. Try again in a minute.`)
      pause(200 * attempt)
    }
    const db = new DatabaseSync(target)
    // Only now is the log read, and only in the copy.
    db.exec('PRAGMA temp_store = MEMORY; PRAGMA query_only = ON')
    return { db, close: () => (db.close(), close()) }
  } catch (err) {
    close()
    if (['EPERM', 'EACCES'].includes((err as NodeJS.ErrnoException).code ?? '')) throw new NoAccess(`macOS does not allow reading ${basename(path)}.`)
    throw err
  }
}
export type Copy = ReturnType<typeof openCopy>

/** Copies an earlier run left behind, for example after a power cut. */
export function removeOldCopies(dir = deviceDir()) {
  if (!existsSync(dir)) return 0
  const old = readdirSync(dir).filter((f) => f.startsWith(PREFIX) && !copies.has(join(dir, f)))
  for (const f of old) rmSync(join(dir, f), { recursive: true, force: true })
  return old.length
}

/** Stops with a clear message instead of importing nonsense when an app update has changed its tables. */
export function requireColumns(db: DatabaseSync, app: string, tables: Record<string, string[]>) {
  for (const [table, columns] of Object.entries(tables)) {
    const found = new Set(columnsOf(db, table))
    if (found.size === 0) throw new DeviceError(`${app} has no table ${table}. It probably stores its data in a new way that this version doesn't know yet, so nothing was read.`)
    const missing = columns.filter((c) => !found.has(c))
    if (missing.length) throw new DeviceError(`${app}'s table ${table} has no column ${missing.join(', ')}. It probably stores its data in a new way that this version doesn't know yet, so nothing was read.`)
    const [problem] = db.prepare(`PRAGMA quick_check("${table}")`).all() as { quick_check: string }[]
    if (problem?.quick_check !== 'ok') throw new DeviceError(`The copy of ${app}'s table ${table} is damaged. Try again.`)
  }
}
export const columnsOf = (db: DatabaseSync, table: string) =>
  (db.prepare('SELECT name FROM pragma_table_info(?)').all(table) as { name: string }[]).map((c) => c.name)
