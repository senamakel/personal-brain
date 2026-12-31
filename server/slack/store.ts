import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writePrivate } from '../device/snapshot.ts'

/** One message, as little of it as is needed. What is left out keeps its reason, for the counts, and never its text. */
export type Stored = {
  /** Slack's id of a message within its conversation, which is also when it was sent: seconds since 1970 */
  ts: string
  user?: string
  text?: string
  /** Instead of the text, in conversations that are not going to be imported */
  chars?: number
  out?: string
  /** A password, key or the like was cut out of the text */
  hidden?: boolean
  /** For a reply: ts of the message it answers */
  thread?: string
  /** For a message with replies */
  replies?: number
  /** ts of the newest reply */
  latest?: string
}
export type History = {
  version: number
  /** Nothing older was asked for. ISO date. */
  since?: string
  /** Whether it has the texts and the replies */
  whole: boolean
  messages: Stored[]
}

/** Raise this after changing what is kept or left out: everything is then read again. Files of version 1 can lack the weeks before a --since. */
const VERSION = 2

/**
 * What was read from Slack, one private file for each conversation. So a run that stops can go on, a dry run
 * isn't wasted, and the next one only asks for what is new. "pnpm ingest:device --clean" deletes it.
 */
export function openStore(dir: string, team: string) {
  const path = (conversation: string) => join(dir, 'slack-cache', safeId(team), `${safeId(conversation)}.json`)
  return {
    read(conversation: string): History | undefined {
      if (!existsSync(path(conversation))) return undefined
      try {
        const history = JSON.parse(readFileSync(path(conversation), 'utf8')) as History
        return Array.isArray(history.messages) && [1, VERSION].includes(history.version) ? history : undefined
      } catch {
        return undefined
      }
    },
    write: (conversation: string, history: Omit<History, 'version'>) => writePrivate(path(conversation), JSON.stringify({ version: VERSION, ...history })),
  }
}
export type Store = ReturnType<typeof openStore>

/** Whether nothing is missing in between. An older file only helps with what Slack doesn't show any more. */
export const isSound = (history: History) => history.version === VERSION

/** Ids become file names. */
export function safeId(id: unknown): string {
  if (typeof id !== 'string' || !/^[A-Z0-9]{2,30}$/.test(id)) throw new Error('not an id from Slack')
  return id
}
