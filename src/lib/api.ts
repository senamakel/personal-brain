import type { SignalKind } from '@/lib/signals'

/** Free-form properties. "tags" is a list of strings; anything else can be any JSON. */
export type Props = Record<string, unknown>
export type Taggable = 'PERSON' | 'NOTE'
export type Scope = { name: string; people: number }
export type Note = { id: string; kind: string; title: string; body: string; done: boolean; props: Props }

export type Person = {
  id: string
  name: string
  company: string | null
  role: string | null
  source: string
  isMe: boolean
}
export type Connection = { id: string; source: string; target: string; strength: number }
export type Message = { id: string; channel: string; fromMe: boolean; body: string; sentAt: string }
export type MessageHit = Message & { person: { id: string; name: string } }
export type Insight = {
  id: string
  title: string
  body: string
  score: number
  /** Everyone involved, the main person first */
  people: { id: string; name: string }[]
}
export type Fact = { id: string; kind: string; value: string }
export type FactWithPerson = Omit<Fact, 'kind'> & { kind: SignalKind } & { person: { id: string; name: string } }
export type PersonDetail = Person & {
  email: string | null
  notes: string | null
  props: Props
  facts: Fact[]
  messages: Message[]
}

export async function gql<T>(query: string, variables?: Record<string, unknown>): Promise<T> {
  const res = await fetch('/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  })
  if (!res.ok) throw new Error(`API unavailable (HTTP ${res.status})`)
  const { data, errors } = await res.json()
  if (errors?.length) throw new Error(errors[0].message)
  return data
}
