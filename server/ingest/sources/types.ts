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

export type Batch = {
  people: PersonIn[]
  messages: MessageIn[]
  notes?: NoteIn[]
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
