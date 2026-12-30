export type PersonIn = {
  /** Which service this person is from; also used as the channel of their messages. */
  source: string
  /** Stable id within that service. */
  id: string
  name: string
  company?: string
  role?: string
  email?: string
  /** Contact details, stored as facts that the agents never see. Phone numbers as +491701234567. */
  phones?: string[]
  emails?: string[]
  /** Ids this person may have been stored under before. */
  aliases?: string[]
}

/** Something you wrote yourself in another app. Always stored as private. */
export type NoteIn = {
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
}

export type MessageIn = {
  source: string
  id: string
  /** `id` of the other person in the conversation, whoever sent the message. */
  personId: string
  fromMe: boolean
  body: string
  /** ISO 8601 */
  sentAt: string
  /** If it is already stored with another text, replace that: the source knows about edits. */
  replace?: boolean
}

/** A meeting or a call. There is no text in it, so it is no message. The columns are explained in migrations/011_events.sql. */
export type EventIn = {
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
  notes?: NoteIn[]
  events?: EventIn[]
  /** Ids of tasks that are finished or deleted. Those that are stored become done, the others stay out. */
  finished?: { source: string; id: string }[]
  /** This has every event of the source from that moment on, so what is stored after it and not in here was called off. */
  complete?: { source: string; from: string }[]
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
