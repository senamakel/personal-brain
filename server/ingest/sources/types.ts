export type PersonIn = {
  /** Which service this person is from; also used as the channel of their messages. */
  source: string
  /** Stable id within that service. */
  id: string
  name: string
  company?: string
  role?: string
  email?: string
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
}

export type Batch = {
  people: PersonIn[]
  messages: MessageIn[]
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
