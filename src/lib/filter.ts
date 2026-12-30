import type { Connection, GraphPerson, Person } from '@/lib/api'

export type Network = { people: GraphPerson[]; connections: Connection[] }

/** Only what came from one source. The node that stands for you always stays. */
export function fromSource({ people, connections }: Network, source: string): Network {
  const shown = people.filter((p) => p.isMe || p.source === source)
  const ids = new Set(shown.map((p) => p.id))
  return { people: shown, connections: connections.filter((c) => ids.has(c.source) && ids.has(c.target)) }
}

export type TagIndex = ReadonlyMap<string, string[]>

/** What to ask the API for: "#Seed Round" is a tag, anything else a name, company or role. */
export function toFilter(search: string): { search?: string; tag?: string } {
  const text = search.trim()
  return text.startsWith('#') ? { tag: text.replace(/^#+/, '').trim().toLowerCase().replace(/\s+/g, '-') } : { search: text }
}

/** Matches people the way the API does, for lighting them up in the galaxy. */
export function matchPeople(people: Person[], text: string, tags: TagIndex) {
  const { search, tag } = toFilter(text)
  if (search === undefined) return people.filter((p) => tags.get(p.id)?.some((t) => t === tag))
  const term = search.toLowerCase()
  return people.filter((p) => [p.name, p.company, p.role].some((field) => field?.toLowerCase().includes(term)))
}
