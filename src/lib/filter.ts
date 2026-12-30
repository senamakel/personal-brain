import type { Connection, FactWithPerson, Insight, Person } from '@/lib/api'

export const WORLD = 'world'

export type Network = { people: Person[]; connections: Connection[]; insights: Insight[]; leads: FactWithPerson[] }

/** Only what came from one source. The node that stands for you always stays. */
export function fromSource({ people, connections, insights, leads }: Network, source: string): Network {
  const shown = people.filter((p) => p.isMe || p.source === source)
  const nodes = new Set(shown.map((p) => p.id))
  const theirs = new Set(shown.filter((p) => !p.isMe).map((p) => p.id))
  return {
    people: shown,
    connections: connections.filter((c) => nodes.has(c.source) && nodes.has(c.target)),
    insights: insights
      .filter((i) => i.people.some((p) => theirs.has(p.id)))
      // Clicking an insight opens its first person, who has to be someone on screen.
      .map((i) => ({ ...i, people: i.people.toSorted((a, b) => Number(theirs.has(b.id)) - Number(theirs.has(a.id))) })),
    leads: leads.filter((l) => theirs.has(l.person.id)),
  }
}

export type TagIndex = ReadonlyMap<string, string[]>

/** "#tag" finds people with exactly that tag, a lone "#" anyone with tags, and other text a name, company or role. */
export function matchPeople(people: Person[], search: string, tags: TagIndex) {
  const term = search.trim().toLowerCase()
  if (term.startsWith('#')) {
    const tag = term.slice(1).trim().replace(/\s+/g, '-')
    return people.filter((p) => tags.get(p.id)?.some((t) => !tag || t.toLowerCase() === tag))
  }
  return people.filter((p) => [p.name, p.company, p.role].some((field) => field?.toLowerCase().includes(term)))
}
