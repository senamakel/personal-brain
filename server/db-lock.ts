import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isMainThread, Worker } from 'node:worker_threads'

/**
 * SQLite's WAL mode needs shared memory between everyone who has the database open, and that
 * doesn't exist between macOS and Docker's Linux VM: both sides writing at once can corrupt it. File locks
 * don't cross that border either. So every process leaves a file next to the database that it keeps
 * changing, and refuses to open it while a file from the other side is still changing. Any number of
 * processes on the same side is fine: SQLite handles those itself.
 */
export type Side = 'host' | 'docker'

const BEAT_MS = 1_000
/** How long a file must stay the same before its process counts as gone, for example after a crash. */
const SILENCE_MS = 6_000
const LOOK_MS = 250

const thisSide = (): Side => (existsSync('/.dockerenv') ? 'docker' : 'host')
const held = new Set<string>()

export function lockDb(path: string, side = thisSide(), silence = SILENCE_MS) {
  // Worker threads are covered by the main thread, which opens the database first.
  if (!isMainThread || held.has(path)) return
  const dir = `${path}-open`
  mkdirSync(dir, { recursive: true })
  const mine = join(dir, `${side}-${randomUUID()}`)
  // Announce first and look second, so that of two that start together at least one sees the other.
  writeFileSync(mine, '0')
  const released = new Int32Array(new SharedArrayBuffer(4))
  // In a thread of its own, because a long import keeps the main one busy.
  const beat = new Worker(new URL('./db-lock-beat.ts', import.meta.url), { workerData: { file: mine, every: BEAT_MS, released } })
  beat.unref()
  const release = () => {
    Atomics.store(released, 0, 1)
    rmSync(mine, { force: true })
  }
  process.once('exit', release)

  const others = foreign(dir, side)
  if (others.size > 0) {
    console.error(`Checking that nothing in ${side === 'host' ? 'Docker' : 'macOS'} still uses ${path} ...`)
    if (isAlive(dir, side, others, silence)) {
      release()
      process.off('exit', release)
      throw new Error(refusal(path, side))
    }
    for (const file of others.keys()) rmSync(join(dir, file), { force: true })
  }
  held.add(path)
}

const refusal = (path: string, side: Side) =>
  side === 'host'
    ? `${path} is open in Docker. Using it from both sides can corrupt it, so this stops here.\n` +
      'Run it in Docker ("docker compose run --rm worker" or "ingest"), or stop Docker\'s side first with "docker compose stop api".'
    : `${path} is open on the host, outside Docker. Using it from both sides can corrupt it, so this stops here.\n` +
      'Stop "pnpm dev", "pnpm worker" and "pnpm ingest" first, then start this again.'

/** The other side's files and what they say right now. */
function foreign(dir: string, side: Side) {
  const found = new Map<string, string>()
  for (const file of readdirSync(dir)) {
    if (file.startsWith(`${side}-`)) continue
    try {
      found.set(file, readFileSync(join(dir, file), 'utf8'))
    } catch {
      // It was closed just now.
    }
  }
  return found
}

/** Watches instead of comparing timestamps: the two clocks can differ, and a laptop sleeps. */
function isAlive(dir: string, side: Side, before: Map<string, string>, silence: number) {
  const pause = new Int32Array(new SharedArrayBuffer(4))
  for (let waited = 0; waited < silence; waited += LOOK_MS) {
    Atomics.wait(pause, 0, 0, LOOK_MS)
    for (const [file, content] of foreign(dir, side)) if (before.get(file) !== content) return true
  }
  return false
}
