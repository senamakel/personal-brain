import type { Db } from '../db.ts'

/** Off until the user turns it on. The server looks at every request and during every call, so it takes effect at once. */
export const isOn = (db: Db) => (db.prepare('SELECT is_on FROM mcp_switch').get() as { is_on: number } | undefined)?.is_on === 1

export function setOn(db: Db, on: boolean) {
  db.prepare('INSERT OR REPLACE INTO mcp_switch (id, is_on) VALUES (1, ?)').run(Number(on))
  return on
}
