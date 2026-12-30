import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writePrivate } from '../device/snapshot.ts'

/** Your addresses in all accounts, so that you don't become a contact of yourself when you write from one to another. */
const FILE = 'my-addresses.txt'

export function myAddresses(dir: string) {
  const path = join(dir, FILE)
  return existsSync(path) ? readFileSync(path, 'utf8').split('\n').map((l) => l.trim().toLowerCase()).filter((l) => l.includes('@') && !l.startsWith('#')) : []
}

/** Returns how many of them were not known yet. */
export function addMyAddresses(dir: string, found: Iterable<string>) {
  const known = myAddresses(dir)
  const more = [...new Set(found)].filter((a) => !known.includes(a))
  if (more.length) writePrivate(join(dir, FILE), `# Your own addresses. Add the ones that are missing.\n${[...known, ...more].join('\n')}\n`)
  return more.length
}
