import type { Db } from '../db.ts'

// The dashboard and the MCP server are two processes, and in Docker neither can see how the other is published. So the server
// writes down what it was started with.

export type Status = { bind: string; port: number; hosts: string[] }

const BEAT_MS = 20_000
/** Longer than a few beats, because a long import can hold the database. */
const SILENCE_MS = 90_000

/** Says that the server is running, until the function it returns is called. */
export function announce(db: Db, { bind, port, hosts }: Status) {
  const beat = () => {
    try {
      db.prepare('INSERT OR REPLACE INTO mcp_status (id, bind, port, hosts, seen_at) VALUES (1, ?, ?, ?, ?)').run(bind, port, JSON.stringify(hosts), Date.now())
    } catch {
      // The database is busy. The next beat will do.
    }
  }
  beat()
  const timer = setInterval(beat, BEAT_MS).unref()
  return () => {
    clearInterval(timer)
    try {
      db.exec('DELETE FROM mcp_status')
    } catch {
      // Then it counts as gone once it has been silent for a while.
    }
  }
}

/** Null if it isn't running. */
export function readStatus(db: Db, now = Date.now()): Status | null {
  const row = db.prepare('SELECT bind, port, hosts, seen_at AS seenAt FROM mcp_status').get() as { bind: string; port: number; hosts: string; seenAt: number } | undefined
  return row && now - row.seenAt < SILENCE_MS ? { bind: row.bind, port: row.port, hosts: JSON.parse(row.hosts) } : null
}
