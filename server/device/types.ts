import type { Batch, MessageIn } from '../ingest/sources/types.ts'
import { DeviceError } from './snapshot.ts'
import type { AddressBook, Named } from './people.ts'

/** Seconds between 1970 and 2001, where Apple starts counting. */
const APPLE_EPOCH = 978_307_200
export const fromApple = (seconds: number) => new Date((seconds + APPLE_EPOCH) * 1000)

export type Contact = { id: string; name: string; company?: string; role?: string; phones: string[]; emails: string[] }

/** One conversation, so that you can choose which ones to import. */
export type Chat = { id: string; name: string; group: boolean; messages: number; /** You left it out, maybe under another id. */ out?: boolean }

export type Groups = 'none' | 'known' | 'all' | number

export type ReadOptions = {
  home: string
  /** Where private copies go. */
  dir?: string
  /** For phone numbers written without a country code, such as "DE". */
  country?: string
  /** Leave out anything older. ISO 8601. */
  since?: string
  /**
   * Whose group messages to read: nobody's, those of people you know, everybody's, or a number for everybody's
   * in groups with up to that many members. Each app has its own default.
   */
  groups?: Groups
  /** Mail: only with people you wrote to yourself. */
  answered?: boolean
  /** Mail: also shared addresses such as support@, and what looks automatic. */
  wide?: boolean
  /** Ids of chats you left out. */
  without?: Set<string>
  book?: AddressBook
  /** Also finished reminders. */
  completed?: boolean
  /** Notion: also pages that only others wrote in. */
  shared?: boolean
  /** Notion: also people from databases that are contact lists. */
  contacts?: boolean
  /** For events without a time zone. This Mac's own if left out. */
  zone?: string
  now?: number
  /** Names from another app, by phone number or email. For whoever is not in the address book. */
  names?: Map<string, Named>
}

export type DeviceBatch = Batch & {
  chats: Chat[]
  /** Pairs with the same full name and nothing else in common. */
  maybeSame: { id: string; contact: string; name: string }[]
  /** What else to say about it. Counts and dates only. */
  remarks?: string[]
  /** Mail: the addresses that are yours. */
  own?: string[]
}
export const emptyDeviceBatch = (): DeviceBatch => ({ people: [], messages: [], notes: [], events: [], skipped: {}, chats: [], maybeSame: [] })

export type Survey = { people?: number; messages?: number; items?: string; first?: string; last?: string; remark?: string }

export type DeviceSource = {
  /** What you type, and the scope it is stored in. */
  name: string
  label: string
  /** Files and folders it needs, from the home folder. The first one says whether it is there at all. */
  paths: string[]
  survey: (options: ReadOptions) => Survey
  read: (options: ReadOptions) => DeviceBatch
}

const FIRST = Date.UTC(2001, 0, 2)
/** If an update changes how dates are counted, all of them would be wrong in the same way. */
export function checkDates(app: string, messages: { sentAt: string }[], now = Date.now()) {
  const wrong = messages.filter((m) => !(Date.parse(m.sentAt) > FIRST && Date.parse(m.sentAt) < now + 2 * 86_400_000)).length
  if (wrong > messages.length / 100) throw new DeviceError(`${wrong} of ${messages.length} dates from ${app} make no sense. It probably stores them in a new way that this version doesn't know yet, so nothing was read.`)
}

export type { Batch, MessageIn }
