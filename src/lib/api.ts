/** Free-form properties. "tags" is a list of strings; anything else can be any JSON. */
export type Props = Record<string, unknown>
export type Taggable = 'PERSON' | 'INSIGHT' | 'NOTE' | 'GROUP'
export type Scope = { name: string; people: number }
export type Note = { id: string; kind: string; title: string; body: string; done: boolean; props: Props }
/** From another app. Always private, and only for the notes page. */
export type ImportedNote = Note & { scope: string; createdAt: string; copyId: string | null; aiReads: boolean; privateBecause: 'TAG' | 'APP' | 'UNCHECKED' | 'TEXT' | null }
/** In a list, without the whole text */
export type NoteExcerpt = Omit<ImportedNote, 'body'> & { excerpt: string }
export type NameCount = { name: string; count: number }

export type Person = {
  id: string
  /** Ask for "name: displayName", which is a phone number for those without a name. */
  name: string
  company: string | null
  role: string | null
  source: string
  isMe: boolean
}
export type PersonRef = Pick<Person, 'id' | 'name'>
/** Opens their profile or your chat, in the app they are from */
export type OpenIn = { app: string; label: string; url: string }
export type Connection = { source: string; target: string }
export type Message = { id: string; channel: string; fromMe: boolean; body: string; sentAt: string
  /** The account of yours it came through, if the source has several */
  account?: { label: string } | null }
/** One of your own accounts with a source */
export type Account = {
  id: string; source: string; /** Your address, number or id there */ handle: string | null; name: string | null; label: string
  people: number; messages: number; cleaned: number; read: number; unread: number; notes: number; events: number
  lastImportAt: string | null; needsHandle: boolean
}
/** Whoever wrote it, and where if it was in a group */
export type MessageHit = Message & { person: PersonRef & Pick<Person, 'isMe'>; group: Pick<Group, 'id' | 'name'> | null }
export type Group = { id: string; name: string; source: string; memberCount: number | null }
/** Something found by meaning: part of a chat, a person, an insight or a note */
export type DocumentHit = {
  id: string
  kind: 'CONVERSATION' | 'PROFILE' | 'INSIGHT' | 'NOTE'
  /** A source, or 'world' for your own notes */
  scope: string | null
  noteId: string | null
  title: string
  snippet: string
  byMeaning: boolean
  lastAt: string | null
  messageIds: string[]
  person: (PersonRef & Pick<Person, 'source'>) | null
  group: Pick<Group, 'id' | 'name' | 'source'> | null
}
export type Insight = {
  id: string
  title: string
  body: string
  /** 0 to 1 */
  score: number
  createdBy: string
  createdAt: string
  /** When the newest message it is based on was sent */
  evidenceAt: string | null
  messageIds: string[]
  props: Props
  /** Everyone involved, the main person first */
  people: (PersonRef & Pick<Person, 'source'> & { openIn: OpenIn | null })[]
}
export type Fact = { id: string; kind: string; value: string; /** When it was said */ saidAt: string | null; /** Too old to still be likely */ stale: boolean }
export type FactWithPerson = Fact & { /** 0 to 1 */ weight: number; origin: string; person: PersonRef & Pick<Person, 'company' | 'role' | 'source'> & { openIn: OpenIn | null } }
export type Contact = {
  messageCount: number
  lastMessageAt: string | null
  /** You wrote to them */
  talkedTo: boolean
  meetingCount: number
  callCount: number
  /** Message, meeting or call */
  lastContactAt: string | null
}
/** A meeting or a call */
export type BrainEvent = {
  id: string
  kind: 'meeting' | 'call'
  title: string | null
  /** The next time if upcoming, otherwise the latest */
  at: string
  startsAt: string
  endsAt: string | null
  allDay: boolean
  repeats: string | null
  upcoming: boolean
  invited: number
  fromMe: boolean
  missed: boolean
  people: PersonRef[]
}
export type GraphPerson = Person & Contact
/** People with something in common */
export type Topic = { name: string; people: string[] }
export type Activity = { month: string; sent: number; received: number }
export type Stats = {
  people: number
  talkedTo: number
  messages: number
  facts: number
  insights: number
  activity: Activity[]
  factKinds: NameCount[]
}

export const ACCOUNT = 'id source handle name label people messages cleaned read unread notes events lastImportAt needsHandle'
export const INSIGHT = 'id title body score createdBy createdAt evidenceAt messageIds props people { id name: displayName source openIn { app label url } }'
export const FACT = 'id kind value origin saidAt stale weight person { id name: displayName company role source openIn { app label url } }'

type Asked = { query: string; variables?: Record<string, unknown>; alone: boolean; resolve: (answer: Answer) => void; reject: (err: Error) => void }
type Answer = { data: unknown; errors?: { message: string }[] }
/** As in server/index.ts */
const MAX_BATCH = 50
let waiting = new Map<string, { asked: Asked; answer: Promise<Answer> }>()

async function post(body: unknown) {
  const res = await fetch('/graphql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (!res.ok) throw new Error(`API unavailable (HTTP ${res.status})`)
  return res.json()
}

const send = (group: Asked[]) => {
  const [first] = group
  const bodies = group.map(({ query, variables }) => ({ query, variables }))
  post(group.length === 1 ? bodies[0] : bodies).then(
    (answers) => (group.length === 1 ? first.resolve(answers) : group.forEach((a, i) => a.resolve(answers[i]))),
    (err) => group.forEach((a) => a.reject(err)),
  )
}

function flush() {
  const all = [...waiting.values()].map((w) => w.asked)
  waiting = new Map()
  const together = all.filter((a) => !a.alone)
  for (let i = 0; i < together.length; i += MAX_BATCH) send(together.slice(i, i + MAX_BATCH))
  // After the others, because the server answers one at a time.
  for (const asked of all) if (asked.alone) send([asked])
}

/**
 * Everything a page asks for at the same moment goes out as one request, and the same question only once. `alone` is for
 * what takes much longer, which the rest would have to wait for.
 */
export async function gql<T>(query: string, variables?: Record<string, unknown>, alone = false): Promise<T> {
  let answer: Promise<Answer>
  // Every change counts, so two that look the same are two.
  if (/^\s*mutation\b/.test(query)) answer = post({ query, variables })
  else {
    const key = JSON.stringify([query, variables])
    let same = waiting.get(key)
    if (!same) {
      if (!waiting.size) queueMicrotask(flush)
      const asked = { query, variables, alone } as Asked
      same = { asked, answer: new Promise((resolve, reject) => Object.assign(asked, { resolve, reject })) }
      waiting.set(key, same)
    }
    answer = same.answer
  }
  const { data, errors } = await answer
  if (errors?.length) throw new Error(errors[0].message)
  return data as T
}
