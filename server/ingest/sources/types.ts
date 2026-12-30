/** See people.name_source in the migration 013_groups.sql */
export type NameSource = 'contacts' | 'whatsapp-contacts' | 'business' | 'profile' | 'card' | 'none'
const NAME_SOURCES: NameSource[] = ['contacts', 'whatsapp-contacts', 'business', 'profile', 'card', 'none']
export const isNameSource = (value: unknown): value is NameSource => NAME_SOURCES.includes(value as NameSource)

export type PersonIn = {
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
}

export type GroupIn = {
  source: string
  id: string
  name: string
  /** Everyone in it, you included */
  members?: number
  /** Ids of the members who are among the people */
  people: string[]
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
}

export type Batch = {
  people: PersonIn[]
  messages: MessageIn[]
  groups?: GroupIn[]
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
