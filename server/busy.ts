import { setTimeout as sleep } from 'node:timers/promises'

const SQLITE_BUSY = 5
/** Another program is writing, for longer than SQLite waits by itself. The low byte, as there are several kinds of it. */
export const isBusy = (err: unknown) => (((err as { errcode?: number } | null)?.errcode ?? 0) & 0xff) === SQLITE_BUSY

const PAUSE_MS = 250
const PATIENCE_MS = 10 * 60_000

/**
 * Runs `fn`, and again while the database is locked, so that an answer that was paid for isn't lost to a long import. `fn` must be a single statement
 * or transaction, which has changed nothing if it fails.
 */
export async function whenFree<T>(fn: () => T, patience = PATIENCE_MS): Promise<T> {
  const until = Date.now() + patience
  for (;;) {
    try {
      return fn()
    } catch (err) {
      if (!isBusy(err) || Date.now() >= until) throw err
    }
    await sleep(PAUSE_MS)
  }
}
