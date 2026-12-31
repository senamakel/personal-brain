/** See people.name_source in the migration 013_groups.sql */
export type NameSource = 'contacts' | 'whatsapp-contacts' | 'business' | 'profile' | 'card' | 'none'
const NAME_SOURCES: NameSource[] = ['contacts', 'whatsapp-contacts', 'business', 'profile', 'card', 'none']
export const isNameSource = (value: unknown): value is NameSource => NAME_SOURCES.includes(value as NameSource)

/** One of your accounts with a source. */
export type AccountIn = {
  source: string
  /** What the service calls it, and what it keeps being called: your email address, your phone number or your user id. */
  handle: string
  /** Only used as long as you gave it no name yourself */
  name?: string
}
/** The `handle` of the account something came in through. Not needed if a file has only one account for the source. */
type FromAccount = { account?: string }

export type PersonIn = FromAccount & {
  /** Which service this person is from; also used as the channel of their messages. */
  source: string
  /** Stable id within that service. */
  id: string
  name: string
  /** Left out, a new name always replaces the old one. */
  nameSource?: NameSource
  company?: string
  role?: string
  email?: string
  /** Contact details, stored as facts that the agents never see. Phone numbers as +491701234567. */
  phones?: string[]
  emails?: string[]
  /** Other ids of the same person. Whoever is stored under one of them is renamed, or merged with this one. */
  aliases?: string[]
  /** Only add them if nobody in the brain has one of their `emails` yet */
  unlessKnown?: boolean
}

export type GroupIn = FromAccount & {
  source: string
  id: string
  name: string
  /** Everyone in it, you included */
  members?: number
  /** Ids of the members who are among the people */
  people: string[]
}

/** Something you wrote yourself in another app. A model reads it only if its source is switched on and it isn't private. */
export type NoteIn = FromAccount & {
  /** "note", or "task" for a reminder */
  kind?: 'note' | 'task'
  done?: boolean
  /** A day, such as 2026-03-01 */
  due?: string
  /** The scope it is kept in, never "world". */
  source: string
  id: string
  title: string
  body: string
  /** ISO 8601 */
  createdAt: string
  /** ISO 8601. A version that is older than the stored one is ignored. */
  editedAt?: string
  /** Where to open it in the other app, starting with https:// */
  url?: string
  /** What it is in there, such as "Work / Plans" */
  path?: string
  /** Some of its text could not be read. It never replaces a complete one. */
  partial?: boolean
  /** Email addresses in it. Whoever in the brain has exactly this address is linked. */
  mentions?: string[]
  /** Whether you tagged it #private in the other app. Left out if the reader can't tell. #private in the text always counts. */
  private?: boolean
}

export type MessageIn = FromAccount & {
  source: string
  id: string
  /** `id` of the other person in the conversation, whoever sent the message. In a group, whoever wrote it, and '' for you. */
  personId: string
  /** `id` of the group it was written in */
  groupId?: string
  fromMe: boolean
  body: string
  /** ISO 8601 */
  sentAt: string
  /** For a reply in a thread: `sentAt` of the message that started it, so that both are read together */
  threadAt?: string
  /** If it is already stored with another text, replace that: the source knows about edits. */
  replace?: boolean
  /** An older version of the reader cut this text short. If what is stored is only a part of it, replace that, and leave it alone otherwise. */
  repair?: boolean
}

/** A meeting or a call. There is no text in it, so it is no message. The columns are explained in migrations/011_events.sql. */
export type EventIn = FromAccount & {
  source: string
  id: string
  kind: 'meeting' | 'call'
  uid?: string
  title?: string
  startsAt: string
  endsAt?: string
  allDay?: boolean
  repeats?: 'daily' | 'weekly' | 'monthly' | 'yearly'
  lastAt?: string
  nextAt?: string
  /** How many others there were, also those not listed below */
  others: number
  /**
   * Others, by exact email or phone number. Whoever is in the brain with that is linked, whatever their source.
   * Somebody new is only added if they have a name here, and never for a call.
   */
  people: { handle: string; name?: string; counts: boolean }[]
  fromMe?: boolean
  missed?: boolean
  private?: boolean
}

export type Batch = {
  people: PersonIn[]
  messages: MessageIn[]
  groups?: GroupIn[]
  notes?: NoteIn[]
  events?: EventIn[]
  /** Whose data this is. Left out if the file doesn't say. */
  accounts?: AccountIn[]
  /** Ids of tasks that are finished or deleted. Those that are stored become done, the others stay out. */
  finished?: (FromAccount & { source: string; id: string })[]
  /** Every task the app has, also those left out. An open one that is stored and not in here was deleted there, and becomes done. */
  present?: (FromAccount & { source: string; ids: string[] })[]
  /** Ids of notes and tasks that are locked by now, or shared with other people. Those that are stored are kept away from AI, the others stay out. */
  closed?: (FromAccount & { source: string; id: string })[]
  /** This has every event of the source from that moment on, so what is stored after it and not in here was called off. */
  complete?: (FromAccount & { source: string; from: string })[]
  /** Messages left out on purpose, by reason. */
  skipped: Record<string, number>
}

export type ReadOptions = { me?: string }

export type Source = {
  name: string
  detect: (path: string) => boolean
  read: (path: string, options: ReadOptions) => Batch
}

export function emptyBatch(): Batch {
  return { people: [], messages: [], skipped: {} }
}

export function skip(batch: Batch, reason: string, count = 1) {
  batch.skipped[reason] = (batch.skipped[reason] ?? 0) + count
}
